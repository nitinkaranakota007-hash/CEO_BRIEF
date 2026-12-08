/// <reference types="node" />
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naiku-sim-test-'));
process.env.NAIKU_DB_PATH = path.join(tempDir, 'test.db');
process.env.NODE_ENV = 'test';

import type { AuthUser } from '../server/auth.ts';

let dbModule: typeof import('../server/db.ts');
let simModule: typeof import('../server/simulator.ts');

const CEO_USER: AuthUser = {
  id: 'USR-CEO-TEST',
  email: 'ceo.test@naikutech.in',
  name: 'Aarav Sharma',
  role: 'CEO',
  department: 'Operations & Finance',
};

const ADMIN_USER: AuthUser = {
  id: 'USR-ADM-TEST',
  email: 'admin.test@naikutech.in',
  name: 'Riya Kapoor',
  role: 'ADMIN',
  department: 'Engineering',
};

describe('What-If Business Simulator Engine', () => {
  before(async () => {
    dbModule = await import('../server/db.ts');
    simModule = await import('../server/simulator.ts');
  });

  after(() => {
    dbModule.db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('previews all 5 scenario types without modifying live SQLite records', () => {
    const firstEmp = dbModule.db
      .prepare(`SELECT id, name FROM employees WHERE availability = 'available' LIMIT 1`)
      .get() as { id: string; name: string };
    const secondEmp = dbModule.db
      .prepare(`SELECT id, name FROM employees WHERE id != ? LIMIT 1`)
      .get(firstEmp.id) as { id: string; name: string };
    const sampleTask = dbModule.db
      .prepare(`SELECT id, owner, due, hours, priority FROM tasks WHERE owner = ? LIMIT 1`)
      .get(firstEmp.name) as { id: string; owner: string; due: string; hours: number; priority: number };

    const countBefore = (dbModule.db.prepare(`SELECT COUNT(*) as c FROM tasks`).get() as { c: number }).c;

    // 1. Employee unavailability
    const leavePreview = simModule.runSimulationPreview({
      scenarioType: 'employee_unavailability',
      employeeId: firstEmp.id,
      absenceStart: 'Dec 08',
      absenceEnd: 'Dec 15',
      proposedOwner: secondEmp.name,
    });
    assert.equal(leavePreview.scenarioType, 'employee_unavailability');
    assert.ok(leavePreview.reassignmentCandidates.length > 0);
    assert.ok(leavePreview.affectedTasks.length > 0);

    // 2. Task reassignment
    const reassignPreview = simModule.runSimulationPreview({
      scenarioType: 'task_reassignment',
      taskId: sampleTask.id,
      proposedOwner: secondEmp.name,
    });
    assert.equal(reassignPreview.deltas.hoursDelta, 0);
    assert.equal(reassignPreview.affectedTasks[0].ownerAfter, secondEmp.name);

    // 3. Deadline change
    const deadlinePreview = simModule.runSimulationPreview({
      scenarioType: 'deadline_change',
      taskId: sampleTask.id,
      proposedDue: 'Dec 28',
    });
    assert.equal(deadlinePreview.affectedTasks[0].dueAfter, 'Dec 28');

    // 4. New task
    const newTaskPreview = simModule.runSimulationPreview({
      scenarioType: 'new_task',
      targetProject: 'Orion',
      newTaskTitle: 'Simulated Security Audit',
      newTaskHours: 16,
      newTaskDue: 'Dec 20',
      newTaskPriority: 5,
      proposedOwner: firstEmp.name,
    });
    assert.equal(newTaskPreview.deltas.hoursDelta, 16);
    assert.equal(newTaskPreview.proposed.totalTasks, countBefore + 1);

    // 5. Priority change
    const priorityPreview = simModule.runSimulationPreview({
      scenarioType: 'priority_change',
      taskId: sampleTask.id,
      proposedPriority: 1,
    });
    assert.ok(priorityPreview.summary.includes(sampleTask.id));

    // Verify live DB untouched
    const countAfter = (dbModule.db.prepare(`SELECT COUNT(*) as c FROM tasks`).get() as { c: number }).c;
    const taskAfter = dbModule.db
      .prepare(`SELECT owner, due, priority FROM tasks WHERE id = ?`)
      .get(sampleTask.id) as { owner: string; due: string; priority: number };
    assert.equal(countAfter, countBefore);
    assert.equal(taskAfter.owner, sampleTask.owner);
    assert.equal(taskAfter.due, sampleTask.due);
    assert.equal(taskAfter.priority, sampleTask.priority);
  });

  it('detects Finish-to-Start deadline conflicts when predecessor slips past successor due date', () => {
    const dep = dbModule.db
      .prepare(
        `SELECT d.blocker_task_id, d.blocked_task_id, t2.due as succ_due
         FROM task_dependencies d
         JOIN tasks t2 ON t2.id = d.blocked_task_id
         LIMIT 1`
      )
      .get() as { blocker_task_id: string; blocked_task_id: string; succ_due: string };

    const preview = simModule.runSimulationPreview({
      scenarioType: 'deadline_change',
      taskId: dep.blocker_task_id,
      proposedDue: 'Dec 30',
    });

    assert.ok(preview.dependencyImpacts.length >= 1);
    assert.ok(preview.deadlineConflicts.length >= 1);
    assert.ok(preview.deltas.deadlineConflictsCount >= 1);
  });

  it('persists scenarios, compares multiple scenarios side-by-side, enforces confirm + RBAC on apply, and logs audit events', () => {
    const nonApprovalTask = dbModule.db
      .prepare(`SELECT id, owner, due FROM tasks WHERE approval = 0 LIMIT 1`)
      .get() as { id: string; owner: string; due: string };
    const altEmp = dbModule.db
      .prepare(`SELECT name FROM employees WHERE name != ? LIMIT 1`)
      .get(nonApprovalTask.owner) as { name: string };

    const s1 = simModule.saveSimulationScenario(
      {
        name: 'Operational Shift Alpha',
        scenarioType: 'task_reassignment',
        taskId: nonApprovalTask.id,
        proposedOwner: altEmp.name,
      },
      ADMIN_USER
    );

    const s2 = simModule.saveSimulationScenario(
      {
        name: 'Executive New Scope Beta',
        scenarioType: 'new_task',
        targetProject: 'Orion',
        newTaskTitle: 'Zero-Downtime Migration',
        newTaskHours: 12,
        newTaskDue: 'Dec 22',
        newTaskPriority: 4,
        proposedOwner: altEmp.name,
      },
      CEO_USER
    );

    const comparison = simModule.compareScenarios([s1.scenarioId, s2.scenarioId]);
    assert.equal(comparison.scenarios.length, 2);
    assert.equal(comparison.scenarios[1].hoursDelta, 12);

    // Must reject apply without confirm: true
    assert.throws(
      () => simModule.applySavedScenario(s1.scenarioId, false, CEO_USER),
      /requires explicit confirmation/i
    );

    // Admin cannot apply new_task
    assert.throws(
      () => simModule.applySavedScenario(s2.scenarioId, true, ADMIN_USER),
      /Only CEO can apply/i
    );

    // Admin can apply non-approval operational reassignment
    const applied = simModule.applySavedScenario(s1.scenarioId, true, ADMIN_USER);
    assert.equal(applied.status, 'applied');

    const updatedTask = dbModule.db
      .prepare(`SELECT owner FROM tasks WHERE id = ?`)
      .get(nonApprovalTask.id) as { owner: string };
    assert.equal(updatedTask.owner, altEmp.name);

    // Double-apply blocked
    assert.throws(
      () => simModule.applySavedScenario(s1.scenarioId, true, CEO_USER),
      /already been applied/i
    );

    // Audit log persisted
    const audit = dbModule.db
      .prepare(`SELECT action_type FROM activity_logs WHERE entity_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(s1.scenarioId) as { action_type: string } | undefined;
    assert.equal(audit?.action_type, 'SIMULATION_APPLIED');

    // Admin cannot delete CEO-created scenario; CEO can
    assert.throws(
      () => simModule.deleteSavedScenario(s2.scenarioId, ADMIN_USER),
      /Only CEO can delete/i
    );
    simModule.deleteSavedScenario(s2.scenarioId, CEO_USER);
  });
});
