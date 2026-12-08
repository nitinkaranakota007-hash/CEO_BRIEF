/// <reference types="node" />
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naiku-api-test-'));
process.env.NAIKU_DB_PATH = path.join(tempDir, 'test.db');
process.env.NAIKU_SKIP_LISTEN = '1';
process.env.NODE_ENV = 'test';

let server: http.Server;
let baseUrl: string;
let dbModule: typeof import('../server/db.ts');

async function apiJson<T = Record<string, unknown>>(
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, headers: res.headers, data };
}

describe('Naiku Command Centre API Integration', () => {
  before(async () => {
    dbModule = await import('../server/db.ts');
    const serverMod = await import('../server.ts');
    await new Promise<void>((resolve) => {
      server = serverMod.app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    dbModule.db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('serves health endpoint with security headers and enforces 401 on protected routes', async () => {
    const health = await apiJson<{ ok: boolean }>('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-powered-by'), null);

    const unauthDash = await apiJson('/api/dashboard/overview');
    assert.equal(unauthDash.status, 401);

    const unauthDeps = await apiJson('/api/dependencies');
    assert.equal(unauthDeps.status, 401);

    const unauthSim = await apiJson('/api/simulator/scenarios');
    assert.equal(unauthSim.status, 401);
  });

  it('supports Demo CEO login, RBAC user provisioning (CEO/ADMIN only), and Admin role boundaries', async () => {
    const demo = await apiJson<{ token: string; user: { role: string; name: string } }>(
      '/api/auth/demo-login',
      { method: 'POST' }
    );
    assert.equal(demo.status, 200);
    assert.equal(demo.data.user.role, 'CEO');
    const ceoToken = demo.data.token;

    // Reject unsupported role
    const badRole = await apiJson<{ error: string }>('/api/admin/users', {
      method: 'POST',
      token: ceoToken,
      body: {
        name: 'Blocked Manager Role',
        email: 'mgr@naikutech.in',
        role: 'MANAGER',
        department: 'Engineering',
        password: 'StrongPassword123',
      },
    });
    assert.equal(badRole.status, 400);

    // Reject invalid email format
    const badEmail = await apiJson<{ error: string }>('/api/admin/users', {
      method: 'POST',
      token: ceoToken,
      body: {
        name: 'Bad Email User',
        email: 'not-an-email',
        role: 'ADMIN',
        department: 'Engineering',
        password: 'StrongPassword123',
      },
    });
    assert.equal(badEmail.status, 400);

    // Provision valid ADMIN user
    const createAdmin = await apiJson<{ user: { id: string; email: string; role: string } }>(
      '/api/admin/users',
      {
        method: 'POST',
        token: ceoToken,
        body: {
          name: 'Riya Kapoor',
          email: 'riya.admin@naikutech.in',
          role: 'ADMIN',
          department: 'Engineering',
          password: 'AdminPassword2026',
        },
      }
    );
    assert.equal(createAdmin.status, 201);
    assert.equal(createAdmin.data.user.role, 'ADMIN');

    // Login as Admin
    const adminLogin = await apiJson<{ token: string; user: { role: string } }>('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'riya.admin@naikutech.in',
        password: 'AdminPassword2026',
      },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'ADMIN');
    const adminToken = adminLogin.data.token;

    // Admin cannot provision new RBAC accounts
    const adminProvisionAttempt = await apiJson('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Unauthorized',
        email: 'unauth@naikutech.in',
        role: 'ADMIN',
        password: 'StrongPassword123',
      },
    });
    assert.equal(adminProvisionAttempt.status, 403);
  });

  it('validates task PATCH inputs and executes full dependency, decision, and simulator HTTP flows', async () => {
    const demo = await apiJson<{ token: string }>('/api/auth/demo-login', { method: 'POST' });
    const token = demo.data.token;

    // Invalid task status rejected
    const badTaskPatch = await apiJson('/api/tasks/TSK-001', {
      method: 'PATCH',
      token,
      body: { status: 'invalid-state' },
    });
    assert.equal(badTaskPatch.status, 400);

    // Dashboard overview
    const dash = await apiJson<{ kpis: { totalTasks: number }; workloads: unknown[] }>(
      '/api/dashboard/overview',
      { token }
    );
    assert.equal(dash.status, 200);
    assert.equal(dash.data.kpis.totalTasks, 120);
    assert.equal(dash.data.workloads.length, 40);

    // Log and approve decision
    const createDec = await apiJson<{ decision: { id: string; status: string } }>('/api/decisions', {
      method: 'POST',
      token,
      body: {
        title: 'Approve Q1 Security Hardening Sprint',
        project: 'Sentinel',
        category: 'Security',
        financial_impact: '$18k Audit Compliance',
        rationale: 'Unblocks enterprise SOC2 closing timeline',
      },
    });
    assert.equal(createDec.status, 201);

    const approveDec = await apiJson<{ decision: { status: string } }>(
      `/api/decisions/${createDec.data.decision.id}`,
      {
        method: 'PATCH',
        token,
        body: { status: 'approved' },
      }
    );
    assert.equal(approveDec.status, 200);
    assert.equal(approveDec.data.decision.status, 'approved');

    // Dependency endpoint self-link returns 400
    const selfDep = await apiJson('/api/dependencies', {
      method: 'POST',
      token,
      body: { predecessor_task_id: 'TSK-001', successor_task_id: 'TSK-001' },
    });
    assert.equal(selfDep.status, 400);

    // Simulator preview + save + apply flow
    const simSave = await apiJson<{ scenarioId: string }>('/api/simulator/scenarios', {
      method: 'POST',
      token,
      body: {
        name: 'API Integration Test Scenario',
        scenarioType: 'priority_change',
        taskId: 'TSK-002',
        proposedPriority: 3,
      },
    });
    assert.equal(simSave.status, 201);

    const applyNoConfirm = await apiJson(`/api/simulator/scenarios/${simSave.data.scenarioId}/apply`, {
      method: 'POST',
      token,
      body: { confirm: false },
    });
    assert.equal(applyNoConfirm.status, 400);

    const applyConfirmed = await apiJson<{ status: string }>(
      `/api/simulator/scenarios/${simSave.data.scenarioId}/apply`,
      {
        method: 'POST',
        token,
        body: { confirm: true },
      }
    );
    assert.equal(applyConfirmed.status, 200);
    assert.equal(applyConfirmed.data.status, 'applied');

    const activity = await apiJson<{ logs: Array<{ entity_id: string }> }>('/api/activity', { token });
    assert.equal(activity.status, 200);
    assert.ok(activity.data.logs.some((l) => l.entity_id === simSave.data.scenarioId));
  });
});
