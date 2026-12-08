import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  analyzeMeetingOrDocument,
  answerWorkspaceQuestion,
  getAiProviderStatus,
  type WorkspaceChatMessage,
} from './server/ai.ts';
import {
  authenticateLogin,
  bootstrapFirstCeo,
  createDemoCeoSession,
  extractBearerToken,
  getAuthStatusForToken,
  hashPassword,
  requireAuth,
  requireRole,
  revokeSession,
  type AuthenticatedRequest,
  type UserRole,
} from './server/auth.ts';
import { db, logActivity } from './server/db.ts';
import {
  computeDependencyOverview,
  createTaskDependency,
  deleteTaskDependency,
  DependencyValidationError,
  updateTaskDependency,
} from './server/dependencies.ts';
import {
  applySavedScenario,
  compareScenarios,
  deleteSavedScenario,
  listSavedScenarios,
  runSimulationPreview,
  saveSimulationScenario,
  SimulatorError,
  type SimulationInput,
} from './server/simulator.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
export const app = express();

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '4mb' }));

function createRateLimiter(windowMs: number, maxRequests: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: express.NextFunction) => {
    if (process.env.NODE_ENV === 'test') {
      next();
      return;
    }
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      if (buckets.size > 500) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (current.count >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    current.count += 1;
    next();
  };
}

const authRateLimiter = createRateLimiter(60_000, 40);
const aiRateLimiter = createRateLimiter(60_000, 30);

app.use('/api/auth', authRateLimiter);
app.use('/api/ai', aiRateLimiter);
app.use('/api/public', aiRateLimiter);
app.use('/api/meeting-intelligence/analyze', aiRateLimiter);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExt = new Set(['.txt', '.md', '.csv', '.json', '.pdf', '.log', '.tsv']);
    const allowedMime = new Set([
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/json',
      'application/pdf',
      'application/octet-stream',
    ]);
    if (allowedExt.has(ext) || allowedMime.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Upload .txt, .md, .csv, .json, or .pdf files.'));
    }
  },
});

const PUBLIC_MEETING_SAMPLES = [
  {
    id: 'sample-arch',
    title: 'Q1 Platform Scaling & AI Latency Review',
    focusLens: 'Technical Risks & Action Items',
    content: `Meeting: Q1 Platform Scaling & AI Latency Review
Date: December 8, 2026
Attendees: Elena Vance (VP Infra), Marcus Chen (Principal ML Engineer), Priya Nair (Product Lead), David Kim (SRE)

Elena: Our p95 embedding pipeline latency crossed 1,450ms yesterday during peak enterprise ingestion. Customers on Tier-1 SLAs are noticing search staleness.
Marcus: Two GPU worker nodes are memory-throttled on batch sizes above 64. If we authorize a temporary burst pool of 4x A100 instances ($42k/quarter), latency drops back under 320ms within 24 hours.
Priya: Before we spend $42k, can we defer the analytics export UI revamp by two weeks so David's team can focus on shard rebalancing?
David: Yes. Also, our cross-region replica setup is still blocked by a Terraform state lock on the staging VPC. I need 48 hours of clean runway before Friday's cutover window.
Elena: Decision locked: Priya pauses analytics export revamp until Dec 22. Marcus submits the $42k burst GPU request for CFO approval today. David clears the Terraform state lock by tomorrow 5 PM and runs the failover drill Thursday.`,
  },
  {
    id: 'sample-security',
    title: 'SOC2 Type II Readiness & Vendor Audit Sync',
    focusLens: 'Compliance & Executive Sign-Offs',
    content: `Meeting: SOC2 Type II Readiness & Vendor Audit Sync
Attendees: Jordan Alvarez (CISO), Hannah Park (Legal Counsel), Sam Patel (DevOps Lead)

Jordan: Our external auditor flagged 14 wildcard IAM policies in legacy sandbox accounts and high false-positive noise on the container scanner.
Sam: Twelve of those IAM policies belong to deprecated CI runners. We can prune them by Wednesday, and I'll tune the Trivy base-image policy so critical CVEs surface cleanly.
Hannah: Two enterprise contracts worth $280k ARR are contingent on delivering the clean SOC2 evidence package by Dec 20.
Jordan: Let's establish a hard freeze on new IAM role exemptions starting Monday. Sam owns IAM remediation by Dec 11; Hannah prepares the customer compliance addendum by Dec 13; I'll review the auditor pre-check on Dec 15.`,
  },
  {
    id: 'sample-gtm',
    title: 'Q1 Enterprise Launch & GTM Budget Alignment',
    focusLens: 'Budget & Go-To-Market',
    content: `Document: Q1 Enterprise Launch Proposal Summary
Prepared by: Growth & Revenue Operations

Executive Context:
Following beta validation across 18 mid-market accounts, customer onboarding time dropped from 14 days to 4.5 days. However, inbound pipeline velocity slowed 11% in November due to paused paid search campaigns and incomplete case-study collateral.

Proposed Decisions:
1. Allocate $85,000 for Q1 Enterprise Paid Acquisition (targeted LinkedIn ABM + technical buyer search), gated on maintaining CAC payback under 9 months.
2. Require Product Marketing to publish two audited customer ROI case studies prior to Jan 5 launch.
3. Defer self-serve SMB billing tier to Q2 so Solutions Engineering stays focused on enterprise deployments.

Open Risks:
- Voiceover localization for launch demo video is running 4 days behind schedule.
- CRM contact deduplication false-positive rate (6.2%) must be reduced under 1.5% before outbound sequences scale.`,
  },
];

// ============================================================================
// PUBLIC ROUTES (No authentication required; no private Naiku DB data exposed)
// ============================================================================

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    ai: getAiProviderStatus(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  res.json(getAuthStatusForToken(token));
});

app.post('/api/auth/bootstrap', (req: Request, res: Response) => {
  try {
    const { email, name, password } = req.body as {
      email?: string;
      name?: string;
      password?: string;
    };
    if (!email || !password || password.length < 8) {
      res.status(400).json({ error: 'Valid executive email and a password of at least 8 characters are required.' });
      return;
    }
    const result = bootstrapFirstCeo({ email, name: name || 'Aarav Sharma', password });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to initialize executive account.' });
  }
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!password) {
    res.status(400).json({ error: 'Password or executive passcode is required.' });
    return;
  }
  const result = authenticateLogin({ email, password });
  if (!result) {
    res.status(401).json({ error: 'Invalid credentials or executive passcode.' });
    return;
  }
  res.json(result);
});

app.post('/api/auth/demo-login', (_req: Request, res: Response) => {
  const result = createDemoCeoSession();
  res.json(result);
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    revokeSession(token);
  }
  res.json({ ok: true });
});

app.get('/api/public/meeting-intelligence/samples', (_req: Request, res: Response) => {
  res.json({ samples: PUBLIC_MEETING_SAMPLES });
});

app.post(
  '/api/public/meeting-intelligence/analyze',
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      const contentText = typeof req.body?.content === 'string' ? req.body.content : '';
      const focusLens =
        typeof req.body?.focusLens === 'string' && req.body.focusLens.trim()
          ? req.body.focusLens.trim()
          : 'Executive Brief';
      const file = req.file;

      const result = await analyzeMeetingOrDocument({
        contentText,
        fileBuffer: file?.buffer,
        fileMimeType: file?.mimetype,
        fileName: file?.originalname,
        focusLens,
        mode: 'public-demo',
      });

      res.json({
        mode: 'public-demo',
        fileName: file?.originalname || null,
        focusLens,
        analysis: result,
        analyzedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to analyze meeting or document.',
      });
    }
  }
);

// ============================================================================
// PROTECTED PRIVATE COMPANY ROUTES (Authenticated RBAC)
// ============================================================================

function computeEmployeeWorkloads() {
  const employees = db.prepare(`SELECT * FROM employees ORDER BY id ASC`).all() as Array<{
    id: string;
    name: string;
    role: string;
    department: string;
    capacity: number;
    email: string;
    availability: string;
    delegate_id: string | null;
  }>;

  const taskHours = db
    .prepare(
      `SELECT owner, SUM(hours) as total_hours, COUNT(*) as task_count,
              SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) as overdue_count
       FROM tasks GROUP BY owner`
    )
    .all() as Array<{
    owner: string;
    total_hours: number;
    task_count: number;
    overdue_count: number;
  }>;

  const hoursMap = new Map(taskHours.map((r) => [r.owner, r]));
  return employees.map((emp) => {
    const stats = hoursMap.get(emp.name);
    const assignedHours = stats?.total_hours || 0;
    const utilizationPct = emp.capacity > 0 ? Math.round((assignedHours / emp.capacity) * 100) : 0;
    return {
      ...emp,
      assignedHours,
      taskCount: stats?.task_count || 0,
      overdueCount: stats?.overdue_count || 0,
      utilizationPct,
    };
  });
}

function buildWorkspaceSnapshotText(): string {
  const projectRows = db
    .prepare(
      `SELECT project,
              COUNT(*) as total,
              SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) as overdue,
              SUM(CASE WHEN status = 'at-risk' THEN 1 ELSE 0 END) as at_risk,
              SUM(CASE WHEN status = 'on-track' THEN 1 ELSE 0 END) as on_track,
              SUM(CASE WHEN approval_status = 'pending' THEN 1 ELSE 0 END) as pending_approvals,
              SUM(hours) as total_hours
       FROM tasks GROUP BY project ORDER BY overdue DESC, at_risk DESC`
    )
    .all();

  const urgentTasks = db
    .prepare(
      `SELECT id, title, project, owner, due, hours, status, risk, approval_status, approval_impact
       FROM tasks
       WHERE status IN ('overdue', 'at-risk') OR approval_status = 'pending'
       ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'at-risk' THEN 2 ELSE 3 END, priority ASC
       LIMIT 35`
    )
    .all();

  const decisions = db
    .prepare(`SELECT id, title, project, category, owner, status, financial_impact, rationale FROM decisions ORDER BY id ASC`)
    .all();

  const dependencies = db
    .prepare(
      `SELECT d.id, d.blocker_task_id, t1.title as blocker_title, t1.status as blocker_status,
              d.blocked_task_id, t2.title as blocked_title, d.dependency_type, d.impact_note
       FROM task_dependencies d
       JOIN tasks t1 ON t1.id = d.blocker_task_id
       JOIN tasks t2 ON t2.id = d.blocked_task_id`
    )
    .all();

  const workloads = computeEmployeeWorkloads().filter(
    (e) => e.availability === 'out-of-office' || e.utilizationPct >= 90 || e.overdueCount > 0
  );

  const meetings = db
    .prepare(`SELECT id, title, summary, sentiment, created_at FROM meeting_analyses ORDER BY created_at DESC LIMIT 4`)
    .all();

  return JSON.stringify(
    {
      projectsSummary: projectRows,
      urgentAndApprovalTasks: urgentTasks,
      executiveDecisions: decisions,
      criticalDependencies: dependencies,
      constrainedOrOooEmployees: workloads.map((w) => ({
        id: w.id,
        name: w.name,
        role: w.role,
        department: w.department,
        availability: w.availability,
        delegate_id: w.delegate_id,
        assignedHours: w.assignedHours,
        capacity: w.capacity,
        utilizationPct: w.utilizationPct,
        overdueCount: w.overdueCount,
      })),
      recentMeetings: meetings,
    },
    null,
    2
  );
}

app.get('/api/dashboard/overview', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const totals = db
    .prepare(
      `SELECT COUNT(*) as totalTasks,
              SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) as overdueTasks,
              SUM(CASE WHEN status = 'at-risk' THEN 1 ELSE 0 END) as atRiskTasks,
              SUM(CASE WHEN status = 'on-track' THEN 1 ELSE 0 END) as onTrackTasks,
              SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completedTasks,
              SUM(CASE WHEN approval_status = 'pending' THEN 1 ELSE 0 END) as pendingApprovals,
              SUM(hours) as totalPlannedHours
       FROM tasks`
    )
    .get() as Record<string, number>;

  const projects = db
    .prepare(
      `SELECT project,
              COUNT(*) as total,
              SUM(CASE WHEN status = 'overdue' THEN 1 ELSE 0 END) as overdue,
              SUM(CASE WHEN status = 'at-risk' THEN 1 ELSE 0 END) as atRisk,
              SUM(CASE WHEN status = 'on-track' OR status = 'completed' THEN 1 ELSE 0 END) as healthy,
              SUM(CASE WHEN approval_status = 'pending' THEN 1 ELSE 0 END) as approvalsPending,
              SUM(hours) as totalHours
       FROM tasks
       GROUP BY project
       ORDER BY overdue DESC, atRisk DESC, project ASC`
    )
    .all();

  const priorityActions = db
    .prepare(
      `SELECT * FROM tasks
       WHERE status IN ('overdue', 'at-risk') OR approval_status = 'pending'
       ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'at-risk' THEN 2 ELSE 3 END, priority ASC
       LIMIT 24`
    )
    .all();

  const workloads = computeEmployeeWorkloads();
  const oooEmployees = workloads.filter((e) => e.availability === 'out-of-office');
  const overloadedEmployees = workloads.filter((e) => e.utilizationPct > 100);
  const pendingDecisions = db
    .prepare(`SELECT COUNT(*) as count FROM decisions WHERE status = 'pending'`)
    .get() as { count: number };

  res.json({
    kpis: {
      totalTasks: totals.totalTasks || 0,
      overdueTasks: totals.overdueTasks || 0,
      atRiskTasks: totals.atRiskTasks || 0,
      onTrackTasks: totals.onTrackTasks || 0,
      pendingApprovals: totals.pendingApprovals || 0,
      pendingDecisions: pendingDecisions.count || 0,
      oooCount: oooEmployees.length,
      overloadedCount: overloadedEmployees.length,
      totalPlannedHours: totals.totalPlannedHours || 0,
    },
    projects,
    priorityActions,
    workloads,
    aiProviders: getAiProviderStatus(),
  });
});

app.get('/api/tasks', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const project = typeof req.query.project === 'string' ? req.query.project : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (status && status !== 'all') {
    if (status === 'approval') {
      clauses.push(`approval_status = 'pending'`);
    } else {
      clauses.push(`status = ?`);
      params.push(status);
    }
  }
  if (project && project !== 'all') {
    clauses.push(`project = ?`);
    params.push(project);
  }
  if (search) {
    clauses.push(`(LOWER(title) LIKE ? OR LOWER(owner) LIKE ? OR LOWER(id) LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const tasks = db.prepare(`SELECT * FROM tasks ${whereSql} ORDER BY priority ASC`).all(...params);
  res.json({ tasks });
});

app.patch(
  '/api/tasks/:id',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    const taskId = req.params.id;
    const existing = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId) as
      | {
          id: string;
          title: string;
          owner: string;
          status: string;
          approval_status: string;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const { owner, status, approval_status } = req.body as {
      owner?: string;
      status?: string;
      approval_status?: string;
    };

    const allowedTaskStatuses = new Set(['overdue', 'at-risk', 'on-track', 'completed']);
    const allowedApprovalStatuses = new Set(['none', 'pending', 'approved', 'rejected']);

    const trimmedOwner = typeof owner === 'string' ? owner.trim() : undefined;
    if (trimmedOwner !== undefined && (trimmedOwner.length === 0 || trimmedOwner.length > 120)) {
      res.status(400).json({ error: 'Owner must be between 1 and 120 characters.' });
      return;
    }

    const trimmedStatus = typeof status === 'string' ? status.trim() : undefined;
    if (trimmedStatus !== undefined && !allowedTaskStatuses.has(trimmedStatus)) {
      res.status(400).json({ error: 'Invalid task status. Allowed: overdue, at-risk, on-track, completed.' });
      return;
    }

    const trimmedApproval = typeof approval_status === 'string' ? approval_status.trim() : undefined;
    if (trimmedApproval !== undefined && !allowedApprovalStatuses.has(trimmedApproval)) {
      res.status(400).json({ error: 'Invalid approval_status. Allowed: none, pending, approved, rejected.' });
      return;
    }

    const nextOwner = trimmedOwner || existing.owner;
    const nextStatus = trimmedStatus || existing.status;
    const nextApprovalStatus = trimmedApproval || existing.approval_status;

    db.prepare(`UPDATE tasks SET owner = ?, status = ?, approval_status = ? WHERE id = ?`).run(
      nextOwner,
      nextStatus,
      nextApprovalStatus,
      taskId
    );

    if (nextApprovalStatus === 'approved' || nextApprovalStatus === 'rejected') {
      db.prepare(
        `UPDATE decisions SET status = ?, decided_by = ?, decided_at = ? WHERE linked_task_id = ? AND status = 'pending'`
      ).run(nextApprovalStatus, req.authUser!.name, new Date().toISOString(), taskId);
    }

    const changes: string[] = [];
    if (nextOwner !== existing.owner) changes.push(`reassigned owner to ${nextOwner}`);
    if (nextStatus !== existing.status) changes.push(`status -> ${nextStatus}`);
    if (nextApprovalStatus !== existing.approval_status) changes.push(`approval -> ${nextApprovalStatus}`);

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: 'TASK_UPDATED',
      entityType: 'task',
      entityId: taskId,
      summary: `${taskId} (${existing.title}): ${changes.join(', ') || 'updated'}`,
    });

    const updated = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId);
    res.json({ task: updated });
  }
);

app.get('/api/employees', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  res.json({ employees: computeEmployeeWorkloads() });
});

app.patch(
  '/api/employees/:id/availability',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    const empId = req.params.id;
    const existing = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(empId) as
      | { id: string; name: string; availability: string; delegate_id: string | null }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const { availability, delegate_id, reassignTasksToDelegate } = req.body as {
      availability?: 'available' | 'out-of-office';
      delegate_id?: string | null;
      reassignTasksToDelegate?: boolean;
    };

    if (availability !== undefined && availability !== 'available' && availability !== 'out-of-office') {
      res.status(400).json({ error: 'Availability must be available or out-of-office.' });
      return;
    }

    const nextAvailability = availability || existing.availability;
    const nextDelegateId = delegate_id === undefined ? existing.delegate_id : delegate_id;

    db.prepare(`UPDATE employees SET availability = ?, delegate_id = ? WHERE id = ?`).run(
      nextAvailability,
      nextAvailability === 'available' ? null : nextDelegateId,
      empId
    );

    let reassignedCount = 0;
    if (reassignTasksToDelegate && nextAvailability === 'out-of-office' && nextDelegateId) {
      const delegate = db.prepare(`SELECT name FROM employees WHERE id = ?`).get(nextDelegateId) as
        | { name: string }
        | undefined;
      if (delegate) {
        const result = db
          .prepare(`UPDATE tasks SET owner = ? WHERE owner = ? AND status IN ('overdue', 'at-risk')`)
          .run(delegate.name, existing.name);
        reassignedCount = Number(result.changes || 0);
      }
    }

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: 'COVERAGE_UPDATED',
      entityType: 'employee',
      entityId: empId,
      summary: `${existing.name} marked ${nextAvailability}${
        nextDelegateId ? ` (delegate: ${nextDelegateId})` : ''
      }${reassignedCount > 0 ? ` · ${reassignedCount} priority tasks reassigned` : ''}`,
    });

    res.json({
      employees: computeEmployeeWorkloads(),
      reassignedCount,
    });
  }
);

app.get('/api/decisions', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const decisions = db.prepare(`SELECT * FROM decisions ORDER BY CASE status WHEN 'pending' THEN 1 ELSE 2 END, id ASC`).all();
  res.json({ decisions });
});

app.post(
  '/api/decisions',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    const { title, project, category, owner, financial_impact, rationale, linked_task_id } = req.body as {
      title?: string;
      project?: string;
      category?: string;
      owner?: string;
      financial_impact?: string;
      rationale?: string;
      linked_task_id?: string;
    };

    if (!title?.trim() || !project?.trim() || !rationale?.trim()) {
      res.status(400).json({ error: 'Title, project, and rationale are required.' });
      return;
    }

    const id = `DEC-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO decisions (id, title, project, category, owner, status, financial_impact, rationale, linked_task_id, decided_by, decided_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL, NULL, ?)`
    ).run(
      id,
      title.trim(),
      project.trim(),
      category?.trim() || 'Executive Governance',
      owner?.trim() || req.authUser!.name,
      financial_impact?.trim() || 'Operational Impact',
      rationale.trim(),
      linked_task_id?.trim() || null,
      createdAt
    );

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: 'DECISION_LOGGED',
      entityType: 'decision',
      entityId: id,
      summary: `Logged executive decision ${id}: ${title.trim()}`,
    });

    const created = db.prepare(`SELECT * FROM decisions WHERE id = ?`).get(id);
    res.status(201).json({ decision: created });
  }
);

app.patch(
  '/api/decisions/:id',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    const decId = req.params.id;
    const existing = db.prepare(`SELECT * FROM decisions WHERE id = ?`).get(decId) as
      | { id: string; title: string; linked_task_id: string | null }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Decision not found.' });
      return;
    }

    const { status } = req.body as { status?: 'pending' | 'approved' | 'rejected' | 'deferred' };
    if (!status || !['pending', 'approved', 'rejected', 'deferred'].includes(status)) {
      res.status(400).json({ error: 'Valid status (pending, approved, rejected, deferred) required.' });
      return;
    }

    const decidedAt = status === 'pending' ? null : new Date().toISOString();
    const decidedBy = status === 'pending' ? null : req.authUser!.name;

    db.prepare(`UPDATE decisions SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?`).run(
      status,
      decidedBy,
      decidedAt,
      decId
    );

    if (existing.linked_task_id && (status === 'approved' || status === 'rejected')) {
      db.prepare(`UPDATE tasks SET approval_status = ? WHERE id = ?`).run(status, existing.linked_task_id);
    }

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: `DECISION_${status.toUpperCase()}`,
      entityType: 'decision',
      entityId: decId,
      summary: `${decId} (${existing.title}) marked ${status}`,
    });

    const updated = db.prepare(`SELECT * FROM decisions WHERE id = ?`).get(decId);
    res.json({ decision: updated });
  }
);

app.get('/api/activity', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const logs = db.prepare(`SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 80`).all();
  res.json({ logs });
});

app.get(
  '/api/dependencies',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    res.json(computeDependencyOverview(req.authUser!));
  }
);

app.post(
  '/api/dependencies',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as {
        predecessor_task_id?: string;
        successor_task_id?: string;
        blocker_task_id?: string;
        blocked_task_id?: string;
        dependency_type?: string;
        impact_note?: string;
      };
      const result = createTaskDependency(
        {
          predecessorId: body.predecessor_task_id || body.blocker_task_id || '',
          successorId: body.successor_task_id || body.blocked_task_id || '',
          dependencyType: body.dependency_type,
          impactNote: body.impact_note,
        },
        req.authUser!
      );
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof DependencyValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create dependency.' });
    }
  }
);

app.patch(
  '/api/dependencies/:id',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as {
        predecessor_task_id?: string;
        successor_task_id?: string;
        blocker_task_id?: string;
        blocked_task_id?: string;
        dependency_type?: string;
        impact_note?: string;
      };
      const updated = updateTaskDependency(
        req.params.id,
        {
          predecessorId: body.predecessor_task_id || body.blocker_task_id,
          successorId: body.successor_task_id || body.blocked_task_id,
          dependencyType: body.dependency_type,
          impactNote: body.impact_note,
        },
        req.authUser!
      );
      res.json({ dependency: updated });
    } catch (err) {
      if (err instanceof DependencyValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update dependency.' });
    }
  }
);

app.delete(
  '/api/dependencies/:id',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      deleteTaskDependency(req.params.id, req.authUser!);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof DependencyValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to remove dependency.' });
    }
  }
);

app.post(
  '/api/simulator/preview',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const preview = runSimulationPreview(req.body as SimulationInput);
      res.json(preview);
    } catch (err) {
      if (err instanceof SimulatorError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Simulation failed.' });
    }
  }
);

app.get(
  '/api/simulator/scenarios',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (_req: AuthenticatedRequest, res: Response) => {
    res.json({ scenarios: listSavedScenarios() });
  }
);

app.post(
  '/api/simulator/scenarios',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const saved = saveSimulationScenario(req.body as SimulationInput, req.authUser!);
      res.status(201).json(saved);
    } catch (err) {
      if (err instanceof SimulatorError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save scenario.' });
    }
  }
);

app.post(
  '/api/simulator/compare',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const { scenarioIds } = req.body as { scenarioIds?: string[] };
      res.json(compareScenarios(scenarioIds || []));
    } catch (err) {
      if (err instanceof SimulatorError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to compare scenarios.' });
    }
  }
);

app.post(
  '/api/simulator/scenarios/:id/apply',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = applySavedScenario(
        req.params.id,
        req.body?.confirm === true,
        req.authUser!
      );
      res.json(result);
    } catch (err) {
      if (err instanceof SimulatorError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to apply scenario.' });
    }
  }
);

app.delete(
  '/api/simulator/scenarios/:id',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    try {
      deleteSavedScenario(req.params.id, req.authUser!);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SimulatorError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete scenario.' });
    }
  }
);

app.post('/api/simulator/run', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const {
    focusProject = 'all',
    capacityShiftPct = 0,
    absentEmployeeId = '',
    deferLowPriority = false,
    budgetBoostK = 0,
  } = req.body as {
    focusProject?: string;
    capacityShiftPct?: number;
    absentEmployeeId?: string;
    deferLowPriority?: boolean;
    budgetBoostK?: number;
  };

  const allTasks = db.prepare(`SELECT * FROM tasks`).all() as Array<{
    id: string;
    title: string;
    project: string;
    owner: string;
    due: string;
    hours: number;
    status: string;
    priority: number;
  }>;

  const workloads = computeEmployeeWorkloads();
  const deps = db.prepare(`SELECT * FROM task_dependencies`).all() as Array<{
    blocker_task_id: string;
    blocked_task_id: string;
  }>;

  const scopedTasks =
    focusProject === 'all' ? allTasks : allTasks.filter((t) => t.project === focusProject);

  const deferredTasks = deferLowPriority
    ? scopedTasks.filter((t) => t.status === 'on-track' && t.priority % 12 >= 9)
    : [];
  const deferredIds = new Set(deferredTasks.map((t) => t.id));
  const freedHours = deferredTasks.reduce((acc, t) => acc + t.hours, 0);

  const absentEmp = workloads.find((e) => e.id === absentEmployeeId);
  const absentTasks = absentEmp
    ? scopedTasks.filter((t) => t.owner === absentEmp.name && !deferredIds.has(t.id))
    : [];
  const displacedHours = absentTasks.reduce((acc, t) => acc + t.hours, 0);

  const effectiveCapacityMultiplier = Math.max(0.5, 1 + capacityShiftPct / 100);
  const totalDemandHours = scopedTasks
    .filter((t) => !deferredIds.has(t.id))
    .reduce((acc, t) => acc + t.hours, 0);

  const involvedOwners = new Set(scopedTasks.map((t) => t.owner));
  const baseCapacityHours = workloads
    .filter((w) => involvedOwners.has(w.name) && w.id !== absentEmployeeId)
    .reduce((acc, w) => acc + w.capacity, 0);

  const simulatedCapacityHours = Math.round(
    baseCapacityHours * effectiveCapacityMultiplier + budgetBoostK * 1.6
  );
  const utilizationAfterPct =
    simulatedCapacityHours > 0 ? Math.round((totalDemandHours / simulatedCapacityHours) * 100) : 999;

  const cascadingBlockedCount = absentTasks.reduce((acc, t) => {
    const down = deps.filter((d) => d.blocker_task_id === t.id).length;
    return acc + down;
  }, 0);

  const overdueBase = scopedTasks.filter((t) => t.status === 'overdue').length;
  const riskDeltaDays = Math.max(
    -5,
    Math.round(
      (displacedHours - freedHours) / 16 - capacityShiftPct / 10 - budgetBoostK / 25 + cascadingBlockedCount * 1.5
    )
  );

  res.json({
    scenario: {
      focusProject,
      capacityShiftPct,
      absentEmployeeName: absentEmp?.name || null,
      deferLowPriority,
      budgetBoostK,
    },
    metrics: {
      scopedTaskCount: scopedTasks.length,
      totalDemandHours,
      simulatedCapacityHours,
      utilizationAfterPct,
      freedHours,
      displacedHours,
      cascadingBlockedCount,
      overdueBase,
      projectedSlipDays: riskDeltaDays,
    },
    impactedTasks: absentTasks.slice(0, 8),
    deferredSample: deferredTasks.slice(0, 6),
  });
});

app.post('/api/ai/workspace-ask', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { question, history = [] } = req.body as {
      question?: string;
      history?: WorkspaceChatMessage[];
    };

    if (!question || !question.trim()) {
      res.status(400).json({ error: 'Please enter a question for Workspace AI.' });
      return;
    }

    const workspaceContext = buildWorkspaceSnapshotText();
    const result = await answerWorkspaceQuestion({
      question: question.trim(),
      history: Array.isArray(history) ? history : [],
      workspaceContext,
    });

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: 'WORKSPACE_AI_QUERY',
      entityType: 'ai',
      entityId: 'ASK-AI',
      summary: `Asked Workspace AI (${result.provider}): "${question.trim().slice(0, 80)}"`,
    });

    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Workspace AI failed to process your request.',
    });
  }
});

app.get('/api/meeting-intelligence', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db.prepare(`SELECT * FROM meeting_analyses ORDER BY created_at DESC LIMIT 25`).all() as Array<{
    id: string;
    title: string;
    source_type: string;
    file_name: string | null;
    focus_lens: string;
    provider: string;
    summary: string;
    key_decisions_json: string;
    action_items_json: string;
    risks_json: string;
    participants_json: string;
    follow_ups_json: string;
    sentiment: string;
    created_by: string;
    created_at: string;
  }>;

  const analyses = rows.map((r) => ({
    id: r.id,
    title: r.title,
    sourceType: r.source_type,
    fileName: r.file_name,
    focusLens: r.focus_lens,
    provider: r.provider,
    executiveSummary: r.summary,
    keyDecisions: JSON.parse(r.key_decisions_json),
    actionItems: JSON.parse(r.action_items_json),
    risksAndBlockers: JSON.parse(r.risks_json),
    participants: JSON.parse(r.participants_json),
    followUpQuestions: JSON.parse(r.follow_ups_json),
    sentiment: r.sentiment,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));

  res.json({ analyses });
});

app.post(
  '/api/meeting-intelligence/analyze',
  requireAuth,
  upload.single('file'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const contentText = typeof req.body?.content === 'string' ? req.body.content : '';
      const focusLens =
        typeof req.body?.focusLens === 'string' && req.body.focusLens.trim()
          ? req.body.focusLens.trim()
          : 'Executive Brief';
      const saveToArchive = req.body?.save !== 'false';
      const file = req.file;

      const analysis = await analyzeMeetingOrDocument({
        contentText,
        fileBuffer: file?.buffer,
        fileMimeType: file?.mimetype,
        fileName: file?.originalname,
        focusLens,
        mode: 'private',
      });

      let savedId: string | null = null;
      const createdAt = new Date().toISOString();

      if (saveToArchive) {
        savedId = `MTG-${Date.now().toString(36).slice(-5).toUpperCase()}`;
        db.prepare(
          `INSERT INTO meeting_analyses (id, title, source_type, file_name, focus_lens, provider, summary, key_decisions_json, action_items_json, risks_json, participants_json, follow_ups_json, sentiment, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          savedId,
          analysis.title,
          file ? 'document' : 'transcript',
          file?.originalname || null,
          focusLens,
          analysis.provider,
          analysis.executiveSummary,
          JSON.stringify(analysis.keyDecisions),
          JSON.stringify(analysis.actionItems),
          JSON.stringify(analysis.risksAndBlockers),
          JSON.stringify(analysis.participants),
          JSON.stringify(analysis.followUpQuestions),
          analysis.sentiment,
          req.authUser!.name,
          createdAt
        );

        logActivity({
          actorName: req.authUser!.name,
          actorRole: req.authUser!.role,
          actionType: 'MEETING_ANALYZED',
          entityType: 'meeting',
          entityId: savedId,
          summary: `Analyzed ${file ? `document "${file.originalname}"` : 'meeting transcript'}: ${analysis.title}`,
        });
      }

      res.json({
        mode: 'private',
        id: savedId,
        fileName: file?.originalname || null,
        focusLens,
        analysis,
        analyzedAt: createdAt,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to analyze meeting or document.',
      });
    }
  }
);

app.post(
  '/api/meeting-intelligence/:id/promote-task',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (req: AuthenticatedRequest, res: Response) => {
    const { title, owner, due, project } = req.body as {
      title?: string;
      owner?: string;
      due?: string;
      project?: string;
    };
    if (!title?.trim()) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }

    const id = `TSK-${Math.floor(200 + Math.random() * 799)}`;
    const chosenProject = project?.trim() || 'Orion';
    const fullTitle = title.trim().startsWith(chosenProject)
      ? title.trim()
      : `${chosenProject} ${title.trim()}`;

    db.prepare(
      `INSERT INTO tasks (id, title, project, owner, due, hours, status, risk, approval, approval_impact, approval_status, priority)
       VALUES (?, ?, ?, ?, ?, 8, 'at-risk', 'Promoted from Meeting Intelligence', 0, '', 'none', 150)`
    ).run(id, fullTitle, chosenProject, owner?.trim() || 'Vikram Malhotra', due?.trim() || 'Dec 15');

    logActivity({
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      actionType: 'TASK_PROMOTED',
      entityType: 'task',
      entityId: id,
      summary: `Promoted meeting action item from ${req.params.id} to ${id}`,
    });

    res.status(201).json({ id, title: fullTitle });
  }
);

app.get(
  '/api/admin/users',
  requireAuth,
  requireRole(['CEO', 'ADMIN']),
  (_req: AuthenticatedRequest, res: Response) => {
    const users = db
      .prepare(`SELECT id, email, name, role, department, created_at FROM users ORDER BY created_at ASC`)
      .all();
    res.json({ users });
  }
);

app.post(
  '/api/admin/users',
  requireAuth,
  requireRole(['CEO']),
  (req: AuthenticatedRequest, res: Response) => {
    const { email, name, role, department, password } = req.body as {
      email?: string;
      name?: string;
      role?: UserRole;
      department?: string;
      password?: string;
    };

    if (!email?.trim() || !name?.trim() || !password || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Name, email, and an 8-128 character password are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail.length > 180 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid corporate email address.' });
      return;
    }
    if (name.trim().length > 120 || (department && department.trim().length > 120)) {
      res.status(400).json({ error: 'Name and department must be 120 characters or fewer.' });
      return;
    }

    if (role && role !== 'CEO' && role !== 'ADMIN') {
      res.status(400).json({ error: 'Only CEO and ADMIN roles are supported.' });
      return;
    }
    const cleanRole: UserRole = role === 'CEO' ? 'CEO' : 'ADMIN';
    const id = `USR-${Date.now().toString(36).slice(-5).toUpperCase()}`;

    try {
      db.prepare(
        `INSERT INTO users (id, email, name, role, department, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        cleanEmail,
        name.trim(),
        cleanRole,
        department?.trim() || 'Operations & Finance',
        hashPassword(password),
        new Date().toISOString()
      );

      logActivity({
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        actionType: 'RBAC_USER_CREATED',
        entityType: 'user',
        entityId: id,
        summary: `Provisioned ${cleanRole} access for ${name.trim()} (${cleanEmail})`,
      });

      res.status(201).json({
        user: {
          id,
          email: cleanEmail,
          name: name.trim(),
          role: cleanRole,
          department: department?.trim() || 'Operations & Finance',
        },
      });
    } catch {
      res.status(409).json({ error: 'A user with that email already exists.' });
    }
  }
);

app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  res.status(400).json({ error: err.message || 'Request failed.' });
});

export async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Naiku CEO Command Centre listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NAIKU_SKIP_LISTEN !== '1') {
  startServer();
}
