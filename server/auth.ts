import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, logActivity } from './db.ts';

export type UserRole = 'CEO' | 'ADMIN';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authToken?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7).toISOString();
  db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(nowIso);
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(tokenHash, userId, expiresAt, nowIso);
  return rawToken;
}

export function getAdminUserCount(): number {
  const row = db
    .prepare(`SELECT COUNT(*) as count FROM users WHERE role IN ('CEO', 'ADMIN')`)
    .get() as { count: number };
  return row.count;
}

export function hasEnvPasscode(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

export function getAuthStatusForToken(token: string | undefined) {
  const adminCount = getAdminUserCount();
  const envPasscodeConfigured = hasEnvPasscode();
  const needsBootstrap = adminCount === 0 && !envPasscodeConfigured;

  if (!token) {
    return {
      authenticated: false,
      user: null,
      needsBootstrap,
      hasEnvPasscode: envPasscodeConfigured,
    };
  }

  const user = resolveUserFromToken(token);
  return {
    authenticated: Boolean(user),
    user,
    needsBootstrap,
    hasEnvPasscode: envPasscodeConfigured,
  };
}

export function resolveUserFromToken(token: string): AuthUser | null {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.department, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;

  if (!row) return null;
  if (row.expires_at <= nowIso) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    department: row.department,
  };
}

export function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  const token = header.slice('Bearer '.length).trim();
  return token || undefined;
}

export function bootstrapFirstCeo(params: {
  email: string;
  name: string;
  password: string;
}): { token: string; user: AuthUser } {
  if (hasEnvPasscode()) {
    throw new Error('Bootstrap is disabled because ADMIN_PASSCODE is configured.');
  }
  if (getAdminUserCount() > 0) {
    throw new Error('Executive account has already been claimed. Please sign in.');
  }

  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.name.trim() || 'Aarav Sharma';
  const userId = 'USR-CEO-001';
  const passwordHash = hashPassword(params.password);
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, email, name, role, department, password_hash, created_at)
     VALUES (?, ?, ?, 'CEO', 'Operations & Finance', ?, ?)`
  ).run(userId, cleanEmail, cleanName, passwordHash, createdAt);

  const token = createSession(userId);
  const user: AuthUser = {
    id: userId,
    email: cleanEmail,
    name: cleanName,
    role: 'CEO',
    department: 'Operations & Finance',
  };

  logActivity({
    actorName: cleanName,
    actorRole: 'CEO',
    actionType: 'ACCESS_CLAIMED',
    entityType: 'user',
    entityId: userId,
    summary: `Initialized CEO Command Centre credentials for ${cleanEmail}`,
  });

  return { token, user };
}

export function authenticateLogin(params: {
  email?: string;
  password: string;
}): { token: string; user: AuthUser } | null {
  const password = params.password || '';
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();

  if (envPasscode && safeEqualStrings(password, envPasscode)) {
    let ceo = db
      .prepare(`SELECT id, email, name, role, department FROM users WHERE role = 'CEO' LIMIT 1`)
      .get() as AuthUser | undefined;

    if (!ceo) {
      const createdAt = new Date().toISOString();
      const userId = 'USR-CEO-001';
      const fallbackEmail = (params.email?.trim().toLowerCase()) || 'aarav.sharma@naikutech.in';
      db.prepare(
        `INSERT INTO users (id, email, name, role, department, password_hash, created_at)
         VALUES (?, ?, 'Aarav Sharma', 'CEO', 'Operations & Finance', ?, ?)`
      ).run(userId, fallbackEmail, hashPassword(crypto.randomBytes(24).toString('hex')), createdAt);
      ceo = {
        id: userId,
        email: fallbackEmail,
        name: 'Aarav Sharma',
        role: 'CEO',
        department: 'Operations & Finance',
      };
    }

    const token = createSession(ceo.id);
    logActivity({
      actorName: ceo.name,
      actorRole: ceo.role,
      actionType: 'SESSION_STARTED',
      entityType: 'user',
      entityId: ceo.id,
      summary: `${ceo.name} signed in via Executive Passcode`,
    });
    return { token, user: ceo };
  }

  const email = (params.email || '').trim().toLowerCase();
  if (!email || !password) return null;

  const userRow = db
    .prepare(`SELECT id, email, name, role, department, password_hash FROM users WHERE email = ?`)
    .get(email) as (AuthUser & { password_hash: string }) | undefined;

  if (!userRow) return null;
  if (!verifyPassword(password, userRow.password_hash)) return null;

  const token = createSession(userRow.id);
  const user: AuthUser = {
    id: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    department: userRow.department,
  };

  logActivity({
    actorName: user.name,
    actorRole: user.role,
    actionType: 'SESSION_STARTED',
    entityType: 'user',
    entityId: user.id,
    summary: `${user.name} (${user.role}) signed in to Command Centre`,
  });

  return { token, user };
}

export function createDemoCeoSession(): { token: string; user: AuthUser } {
  const email = 'aarav.sharma@naikutech.in';
  let ceo = db
    .prepare(`SELECT id, email, name, role, department FROM users WHERE email = ? OR role = 'CEO' LIMIT 1`)
    .get(email) as AuthUser | undefined;

  if (!ceo) {
    const userId = 'USR-CEO-001';
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, name, role, department, password_hash, created_at)
       VALUES (?, ?, 'Aarav Sharma', 'CEO', 'Operations & Finance', ?, ?)`
    ).run(userId, email, hashPassword(crypto.randomBytes(24).toString('hex')), createdAt);
    ceo = {
      id: userId,
      email,
      name: 'Aarav Sharma',
      role: 'CEO',
      department: 'Operations & Finance',
    };
  }

  const token = createSession(ceo.id);
  logActivity({
    actorName: ceo.name,
    actorRole: ceo.role,
    actionType: 'DEMO_CEO_LOGIN',
    entityType: 'user',
    entityId: ceo.id,
    summary: `${ceo.name} signed in via Hackathon Demo CEO Login`,
  });

  return { token, user: ceo };
}

export function revokeSession(token: string): void {
  const tokenHash = hashToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in to access private company operations.' });
    return;
  }
  const user = resolveUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
