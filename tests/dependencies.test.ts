/// <reference types="node" />
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naiku-dep-test-'));
process.env.NAIKU_DB_PATH = path.join(tempDir, 'test.db');
process.env.NODE_ENV = 'test';

import type { AuthUser } from '../server/auth.ts';

let dbModule: typeof import('../server/db.ts');
let depModule: typeof import('../server/dependencies.ts');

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

describe('Project Dependency Tracker Engine', () => {
  before(async () => {
    dbModule = await import('../server/db.ts');
    depModule = await import('../server/dependencies.ts');
  });

  after(() => {
    dbModule.db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('rejects self-dependencies, invalid dependency types, and nonexistent tasks', () => {
    assert.throws(
      () =>
        depModule.createTaskDependency(
          { predecessorId: 'TSK-001', successorId: 'TSK-001' },
          CEO_USER
        ),
      /cannot depend on itself/i
    );

    assert.throws(
      () =>
        depModule.createTaskDependency(
          { predecessorId: 'TSK-001', successorId: 'TSK-002', dependencyType: 'Start-to-Start' },
          CEO_USER
        ),
      /Only Finish-to-Start/i
    );

    assert.throws(
      () =>
        depModule.createTaskDependency(
          { predecessorId: 'TSK-9999', successorId: 'TSK-002' },
          CEO_USER
        ),
      /does not exist/i
    );

    assert.throws(
      () =>
        depModule.createTaskDependency(
          { predecessorId: 'TSK-001', successorId: 'TSK-9999' },
          CEO_USER
        ),
      /does not exist/i
    );
  });

  it('creates Finish-to-Start chains, rejects duplicates and multi-hop circular chains, and supports update/delete RBAC', () => {
    // Pick 3 isolated tasks not yet in task_dependencies
    const freeTasks = dbModule.db
      .prepare(
        `SELECT id FROM tasks
         WHERE id NOT IN (SELECT blocker_task_id FROM task_dependencies)
           AND id NOT IN (SELECT blocked_task_id FROM task_dependencies)
         ORDER BY priority ASC LIMIT 3`
      )
      .all() as Array<{ id: string }>;

    assert.equal(freeTasks.length, 3);
    const [taskA, taskB, taskC] = freeTasks.map((t) => t.id);

    const depAB = depModule.createTaskDependency(
      { predecessorId: taskA, successorId: taskB, impactNote: 'Phase A before B' },
      ADMIN_USER
    );
    assert.ok(depAB.id.startsWith('DEP-'));

    // Duplicate check
    assert.throws(
      () => depModule.createTaskDependency({ predecessorId: taskA, successorId: taskB }, CEO_USER),
      /Duplicate dependency rejected/i
    );

    const depBC = depModule.createTaskDependency(
      { predecessorId: taskB, successorId: taskC, impactNote: 'Phase B before C' },
      ADMIN_USER
    );

    // 3-hop circular chain C -> A should be blocked by BFS cycle detector
    assert.throws(
      () => depModule.createTaskDependency({ predecessorId: taskC, successorId: taskA }, CEO_USER),
      /Circular dependency detected/i
    );

    // Update impact note
    const updated = depModule.updateTaskDependency(
      depAB.id,
      { impactNote: 'Updated Phase A handoff' },
      ADMIN_USER
    );
    assert.equal(updated.impact_note, 'Updated Phase A handoff');

    // Admin cannot delete dependencies created by someone else / seeded
    const seededDep = dbModule.db
      .prepare(`SELECT id FROM task_dependencies WHERE created_by != ? LIMIT 1`)
      .get(ADMIN_USER.name) as { id: string } | undefined;
    if (seededDep) {
      assert.throws(
        () => depModule.deleteTaskDependency(seededDep.id, ADMIN_USER),
        /Only the CEO can remove/i
      );
    }

    // Admin can delete their own created link
    depModule.deleteTaskDependency(depBC.id, ADMIN_USER);
    depModule.deleteTaskDependency(depAB.id, CEO_USER);
  });

  it('dynamically recalculates isBlocked when prerequisite completes without mutating successor status', () => {
    const tasks = dbModule.db
      .prepare(
        `SELECT id, status FROM tasks
         WHERE status != 'completed'
           AND id NOT IN (SELECT blocker_task_id FROM task_dependencies)
           AND id NOT IN (SELECT blocked_task_id FROM task_dependencies)
         ORDER BY priority ASC LIMIT 2`
      )
      .all() as Array<{ id: string; status: string }>;

    const [pred, succ] = tasks;
    const originalSuccStatus = succ.status;

    const dep = depModule.createTaskDependency(
      { predecessorId: pred.id, successorId: succ.id },
      CEO_USER
    );

    let overview = depModule.computeDependencyOverview(CEO_USER);
    let succView = overview.tasks.find((t) => t.id === succ.id)!;
    assert.equal(succView.isBlocked, true);
    assert.deepEqual(succView.incompletePredecessorIds, [pred.id]);

    // Complete prerequisite task
    dbModule.db.prepare(`UPDATE tasks SET status = 'completed' WHERE id = ?`).run(pred.id);

    overview = depModule.computeDependencyOverview(CEO_USER);
    succView = overview.tasks.find((t) => t.id === succ.id)!;
    assert.equal(succView.isBlocked, false);
    assert.equal(succView.status, originalSuccStatus);
    assert.deepEqual(succView.incompletePredecessorIds, []);

    // Cleanup
    depModule.deleteTaskDependency(dep.id, CEO_USER);
  });

  it('aggregates project risk metrics and scopes Admin vs CEO visibility accurately', () => {
    const ceoOverview = depModule.computeDependencyOverview(CEO_USER);
    const adminOverview = depModule.computeDependencyOverview(ADMIN_USER);

    assert.equal(ceoOverview.risks.scope, 'organization-wide');
    assert.equal(adminOverview.risks.scope, 'operational');
    assert.ok(ceoOverview.risks.projectBreakdown.length >= adminOverview.risks.projectBreakdown.length);
    assert.equal(
      ceoOverview.risks.summary.multiBlockedProjectsCount,
      ceoOverview.risks.projectsWithMultipleBlocked.length
    );
  });
});
