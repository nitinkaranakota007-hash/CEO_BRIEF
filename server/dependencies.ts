import type { AuthUser } from './auth.ts';
import { db, logActivity, runInTransaction } from './db.ts';

export class DependencyValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface TaskRow {
  id: string;
  title: string;
  project: string;
  owner: string;
  due: string;
  hours: number;
  status: 'overdue' | 'at-risk' | 'on-track' | 'completed';
  risk: string;
  approval: number;
  approval_impact: string;
  approval_status: string;
  priority: number;
}

export interface RawDependencyRow {
  id: string;
  blocker_task_id: string;
  blocked_task_id: string;
  dependency_type: string;
  impact_note: string;
  created_at: string;
  created_by: string;
}

export interface EnrichedDependency extends RawDependencyRow {
  predecessor_task_id: string;
  successor_task_id: string;
  blocker_title: string;
  blocker_project: string;
  blocker_owner: string;
  blocker_status: string;
  blocker_due: string;
  blocked_title: string;
  blocked_project: string;
  blocked_owner: string;
  blocked_status: string;
  blocked_due: string;
  is_blocking_active: boolean;
  can_edit: boolean;
  can_delete: boolean;
}

export interface EnrichedDependencyTask extends TaskRow {
  isBlocked: boolean;
  calculatedState: 'completed' | 'blocked' | 'overdue' | 'at-risk' | 'on-track';
  predecessorIds: string[];
  successorIds: string[];
  incompletePredecessorIds: string[];
  overduePredecessorIds: string[];
  downstreamAffectedIds: string[];
  delayedByUpstreamIds: string[];
  riskScore: number;
}

export interface ProjectRiskRow {
  project: string;
  totalTasks: number;
  connectedTasks: number;
  blockedCount: number;
  overduePrereqCount: number;
  downstreamAffectedCount: number;
  completedCount: number;
  hasMultipleBlocked: boolean;
  riskLevel: 'critical' | 'elevated' | 'moderate' | 'healthy';
}

export function detectCycle(
  predecessorId: string,
  successorId: string,
  excludeDepId?: string
): string[] | null {
  if (predecessorId === successorId) {
    return [predecessorId, successorId];
  }

  const rows = db
    .prepare(`SELECT id, blocker_task_id, blocked_task_id FROM task_dependencies`)
    .all() as Array<{ id: string; blocker_task_id: string; blocked_task_id: string }>;

  const adjacency = new Map<string, string[]>();
  for (const row of rows) {
    if (excludeDepId && row.id === excludeDepId) continue;
    const list = adjacency.get(row.blocker_task_id) || [];
    list.push(row.blocked_task_id);
    adjacency.set(row.blocker_task_id, list);
  }

  // BFS from successorId: if we can reach predecessorId, adding predecessorId -> successorId forms a cycle
  const visited = new Set<string>([successorId]);
  const parent = new Map<string, string>();
  const queue: string[] = [successorId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adjacency.get(current) || [];
    for (const next of neighbors) {
      if (next === predecessorId) {
        // Reconstruct path predecessorId -> successorId -> ... -> predecessorId
        const pathBack: string[] = [predecessorId];
        let trace: string | undefined = current;
        while (trace) {
          pathBack.push(trace);
          trace = parent.get(trace);
        }
        pathBack.push(predecessorId);
        return pathBack.reverse();
      }
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, current);
        queue.push(next);
      }
    }
  }

  return null;
}

function getProjectsForDepartment(department: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT DISTINCT t.project
       FROM tasks t
       JOIN employees e ON e.name = t.owner
       WHERE LOWER(e.department) = LOWER(?)`
    )
    .all(department) as Array<{ project: string }>;
  return new Set(rows.map((r) => r.project));
}

export function computeDependencyOverview(user: AuthUser) {
  const rawTasks = db.prepare(`SELECT * FROM tasks ORDER BY priority ASC`).all() as unknown as TaskRow[];
  const taskMap = new Map<string, TaskRow>(rawTasks.map((t) => [t.id, t]));

  const rawDeps = db
    .prepare(`SELECT * FROM task_dependencies ORDER BY created_at DESC, id ASC`)
    .all() as unknown as RawDependencyRow[];

  const predsMap = new Map<string, string[]>();
  const succsMap = new Map<string, string[]>();

  for (const dep of rawDeps) {
    if (!taskMap.has(dep.blocker_task_id) || !taskMap.has(dep.blocked_task_id)) continue;
    const sList = succsMap.get(dep.blocker_task_id) || [];
    sList.push(dep.blocked_task_id);
    succsMap.set(dep.blocker_task_id, sList);

    const pList = predsMap.get(dep.blocked_task_id) || [];
    pList.push(dep.blocker_task_id);
    predsMap.set(dep.blocked_task_id, pList);
  }

  const getReachable = (startId: string, graph: Map<string, string[]>): string[] => {
    const visited = new Set<string>();
    const queue = [...(graph.get(startId) || [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const nxt of graph.get(curr) || []) {
        if (!visited.has(nxt)) queue.push(nxt);
      }
    }
    return Array.from(visited);
  };

  const enrichedTasks: EnrichedDependencyTask[] = rawTasks.map((t) => {
    const predecessorIds = predsMap.get(t.id) || [];
    const successorIds = succsMap.get(t.id) || [];

    const incompletePredecessorIds = predecessorIds.filter((pid) => {
      const p = taskMap.get(pid);
      return p ? p.status !== 'completed' : false;
    });

    const overduePredecessorIds = predecessorIds.filter((pid) => {
      const p = taskMap.get(pid);
      return p ? p.status === 'overdue' : false;
    });

    const upstreamAncestors = getReachable(t.id, predsMap);
    const delayedByUpstreamIds = upstreamAncestors.filter((aid) => {
      const a = taskMap.get(aid);
      return a ? a.status === 'overdue' || a.status === 'at-risk' : false;
    });

    const downstreamAll = getReachable(t.id, succsMap);
    const downstreamAffectedIds =
      t.status === 'overdue' || t.status === 'at-risk'
        ? downstreamAll.filter((sid) => {
            const s = taskMap.get(sid);
            return s ? s.status !== 'completed' : false;
          })
        : [];

    // Dynamically computed blocked state; does NOT modify task.status in DB
    const isBlocked = t.status !== 'completed' && incompletePredecessorIds.length > 0;

    let calculatedState: EnrichedDependencyTask['calculatedState'] = t.status;
    if (t.status === 'completed') {
      calculatedState = 'completed';
    } else if (isBlocked) {
      calculatedState = 'blocked';
    }

    const riskScore =
      (t.status === 'overdue' ? 3 : t.status === 'at-risk' ? 2 : 0) +
      (isBlocked ? 3 : 0) +
      overduePredecessorIds.length * 2 +
      downstreamAffectedIds.length * 2;

    return {
      ...t,
      isBlocked,
      calculatedState,
      predecessorIds,
      successorIds,
      incompletePredecessorIds,
      overduePredecessorIds,
      downstreamAffectedIds,
      delayedByUpstreamIds,
      riskScore,
    };
  });

  const enrichedTaskMap = new Map(enrichedTasks.map((t) => [t.id, t]));

  const dependencies: EnrichedDependency[] = rawDeps
    .filter((d) => taskMap.has(d.blocker_task_id) && taskMap.has(d.blocked_task_id))
    .map((d) => {
      const pred = taskMap.get(d.blocker_task_id)!;
      const succ = taskMap.get(d.blocked_task_id)!;
      const isCeo = user.role === 'CEO';
      const isOperationalTask = pred.approval === 0 && succ.approval === 0;
      const canEdit = isCeo || isOperationalTask || d.created_by === user.name;
      const canDelete = isCeo || d.created_by === user.name;

      return {
        ...d,
        predecessor_task_id: d.blocker_task_id,
        successor_task_id: d.blocked_task_id,
        blocker_title: pred.title,
        blocker_project: pred.project,
        blocker_owner: pred.owner,
        blocker_status: pred.status,
        blocker_due: pred.due,
        blocked_title: succ.title,
        blocked_project: succ.project,
        blocked_owner: succ.owner,
        blocked_status: succ.status,
        blocked_due: succ.due,
        is_blocking_active: pred.status !== 'completed' && succ.status !== 'completed',
        can_edit: canEdit,
        can_delete: canDelete,
      };
    });

  // Sort dependencies: overdue blockers first, then at-risk, then active, then cleared
  dependencies.sort((a, b) => {
    const rank = (s: string) => (s === 'overdue' ? 0 : s === 'at-risk' ? 1 : s === 'on-track' ? 2 : 3);
    const diff = rank(a.blocker_status) - rank(b.blocker_status);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  // Role-based risk visibility: CEO sees organization-wide risks; ADMIN sees department-relevant operational risks
  const isCeo = user.role === 'CEO';
  const relevantProjects =
    isCeo || user.department === 'Operations & Finance'
      ? null
      : getProjectsForDepartment(user.department);

  const scopedTasks = relevantProjects
    ? enrichedTasks.filter((t) => relevantProjects.has(t.project))
    : enrichedTasks;

  const tasksByProject = new Map<string, EnrichedDependencyTask[]>();
  for (const t of scopedTasks) {
    const bucket = tasksByProject.get(t.project);
    if (bucket) {
      bucket.push(t);
    } else {
      tasksByProject.set(t.project, [t]);
    }
  }

  const projectBreakdown: ProjectRiskRow[] = Array.from(tasksByProject.entries())
    .map(([project, pTasks]) => {
      let blockedCount = 0;
      let overduePrereqCount = 0;
      let downstreamAffectedCount = 0;
      let connectedTasks = 0;
      let completedCount = 0;
      for (const t of pTasks) {
        if (t.isBlocked) blockedCount++;
        if (t.status === 'overdue' && t.successorIds.length > 0) overduePrereqCount++;
        if (t.delayedByUpstreamIds.length > 0 && t.status !== 'completed') downstreamAffectedCount++;
        if (t.predecessorIds.length > 0 || t.successorIds.length > 0) connectedTasks++;
        if (t.status === 'completed') completedCount++;
      }
      const hasMultipleBlocked = blockedCount >= 2;
      const riskLevel: ProjectRiskRow['riskLevel'] =
        hasMultipleBlocked || overduePrereqCount >= 2
          ? 'critical'
          : blockedCount >= 1 || overduePrereqCount >= 1
            ? 'elevated'
            : downstreamAffectedCount > 0
              ? 'moderate'
              : 'healthy';

      return {
        project,
        totalTasks: pTasks.length,
        connectedTasks,
        blockedCount,
        overduePrereqCount,
        downstreamAffectedCount,
        completedCount,
        hasMultipleBlocked,
        riskLevel,
      };
    })
    .sort((a, b) => b.blockedCount - a.blockedCount || b.overduePrereqCount - a.overduePrereqCount);

  const blockedTasks = scopedTasks.filter((t) => t.isBlocked);
  const overduePrerequisites = scopedTasks.filter(
    (t) => t.status === 'overdue' && t.successorIds.length > 0
  );
  const downstreamAffectedTasks = scopedTasks.filter(
    (t) => t.delayedByUpstreamIds.length > 0 && t.status !== 'completed'
  );
  const projectsWithMultipleBlocked = projectBreakdown.filter((p) => p.hasMultipleBlocked);

  return {
    dependencies,
    tasks: enrichedTasks,
    risks: {
      scope: isCeo ? 'organization-wide' : 'operational',
      department: user.department,
      blockedTasks: blockedTasks.map((t) => ({
        id: t.id,
        title: t.title,
        project: t.project,
        owner: t.owner,
        due: t.due,
        status: t.status,
        incompletePredecessorIds: t.incompletePredecessorIds,
        overduePredecessorIds: t.overduePredecessorIds,
      })),
      overduePrerequisites: overduePrerequisites.map((t) => ({
        id: t.id,
        title: t.title,
        project: t.project,
        owner: t.owner,
        due: t.due,
        successorIds: t.successorIds,
        downstreamAffectedCount: t.downstreamAffectedIds.length,
      })),
      downstreamAffectedTasks: downstreamAffectedTasks.map((t) => ({
        id: t.id,
        title: t.title,
        project: t.project,
        owner: t.owner,
        due: t.due,
        status: t.status,
        delayedByUpstreamIds: t.delayedByUpstreamIds,
      })),
      projectsWithMultipleBlocked,
      projectBreakdown,
      summary: {
        totalDependencies: dependencies.length,
        activeBlockingLinks: dependencies.filter((d) => d.is_blocking_active).length,
        blockedTaskCount: blockedTasks.length,
        overduePrerequisiteCount: overduePrerequisites.length,
        downstreamAffectedCount: downstreamAffectedTasks.length,
        multiBlockedProjectsCount: projectsWithMultipleBlocked.length,
      },
    },
    stats: {
      taskCount: enrichedTaskMap.size,
    },
  };
}

export function createTaskDependency(
  input: {
    predecessorId: string;
    successorId: string;
    dependencyType?: string;
    impactNote?: string;
  },
  user: AuthUser
): { id: string } {
  const predecessorId = (input.predecessorId || '').trim();
  const successorId = (input.successorId || '').trim();
  const dependencyType = (input.dependencyType || 'Finish-to-Start').trim();
  const impactNote = (input.impactNote || '').trim() || 'Downstream finish-to-start dependency';

  if (!predecessorId || !successorId) {
    throw new DependencyValidationError('Both predecessor and successor task IDs are required.', 400);
  }
  if (predecessorId === successorId) {
    throw new DependencyValidationError('A task cannot depend on itself.', 400);
  }
  if (dependencyType !== 'Finish-to-Start') {
    throw new DependencyValidationError(
      'Only Finish-to-Start dependencies are currently supported in Phase 2.',
      400
    );
  }

  return runInTransaction(() => {
    const predTask = db.prepare(`SELECT id, title, approval FROM tasks WHERE id = ?`).get(predecessorId) as
      | { id: string; title: string; approval: number }
      | undefined;
    const succTask = db.prepare(`SELECT id, title, approval FROM tasks WHERE id = ?`).get(successorId) as
      | { id: string; title: string; approval: number }
      | undefined;

    if (!predTask) {
      throw new DependencyValidationError(`Predecessor task "${predecessorId}" does not exist.`, 404);
    }
    if (!succTask) {
      throw new DependencyValidationError(`Successor task "${successorId}" does not exist.`, 404);
    }

    const existing = db
      .prepare(`SELECT id FROM task_dependencies WHERE blocker_task_id = ? AND blocked_task_id = ?`)
      .get(predecessorId, successorId) as { id: string } | undefined;
    if (existing) {
      throw new DependencyValidationError(
        `Duplicate dependency rejected: ${predecessorId} -> ${successorId} already exists (${existing.id}).`,
        409
      );
    }

    const cycle = detectCycle(predecessorId, successorId);
    if (cycle) {
      throw new DependencyValidationError(
        `Circular dependency detected: ${cycle.join(' -> ')}.`,
        400
      );
    }

    const id = `DEP-${Date.now().toString(36).slice(-4).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 4)
      .toUpperCase()}`;
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO task_dependencies (id, blocker_task_id, blocked_task_id, dependency_type, impact_note, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, predecessorId, successorId, dependencyType, impactNote, createdAt, user.name);

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'DEPENDENCY_ADDED',
      entityType: 'dependency',
      entityId: id,
      summary: `Created ${dependencyType} dependency: ${predecessorId} -> ${successorId}`,
    });

    return { id };
  });
}

export function updateTaskDependency(
  depId: string,
  input: {
    predecessorId?: string;
    successorId?: string;
    dependencyType?: string;
    impactNote?: string;
  },
  user: AuthUser
): RawDependencyRow {
  return runInTransaction(() => {
    const existing = db.prepare(`SELECT * FROM task_dependencies WHERE id = ?`).get(depId) as
      | RawDependencyRow
      | undefined;
    if (!existing) {
      throw new DependencyValidationError(`Dependency "${depId}" not found.`, 404);
    }

    const nextPred = (input.predecessorId || existing.blocker_task_id).trim();
    const nextSucc = (input.successorId || existing.blocked_task_id).trim();
    const nextType = (input.dependencyType || existing.dependency_type || 'Finish-to-Start').trim();
    const nextNote =
      input.impactNote !== undefined ? input.impactNote.trim() : existing.impact_note;

    if (nextPred === nextSucc) {
      throw new DependencyValidationError('A task cannot depend on itself.', 400);
    }
    if (nextType !== 'Finish-to-Start') {
      throw new DependencyValidationError(
        'Only Finish-to-Start dependencies are currently supported in Phase 2.',
        400
      );
    }

    const predTask = db.prepare(`SELECT id, approval FROM tasks WHERE id = ?`).get(nextPred) as
      | { id: string; approval: number }
      | undefined;
    const succTask = db.prepare(`SELECT id, approval FROM tasks WHERE id = ?`).get(nextSucc) as
      | { id: string; approval: number }
      | undefined;

    if (!predTask) {
      throw new DependencyValidationError(`Predecessor task "${nextPred}" does not exist.`, 404);
    }
    if (!succTask) {
      throw new DependencyValidationError(`Successor task "${nextSucc}" does not exist.`, 404);
    }

    if (
      user.role !== 'CEO' &&
      existing.created_by !== user.name &&
      (predTask.approval === 1 || succTask.approval === 1)
    ) {
      throw new DependencyValidationError(
        'Only CEO can modify dependencies attached to executive approval-gated deliverables.',
        403
      );
    }

    const duplicate = db
      .prepare(
        `SELECT id FROM task_dependencies WHERE blocker_task_id = ? AND blocked_task_id = ? AND id != ?`
      )
      .get(nextPred, nextSucc, depId) as { id: string } | undefined;
    if (duplicate) {
      throw new DependencyValidationError(
        `Duplicate dependency rejected: ${nextPred} -> ${nextSucc} already exists (${duplicate.id}).`,
        409
      );
    }

    const cycle = detectCycle(nextPred, nextSucc, depId);
    if (cycle) {
      throw new DependencyValidationError(
        `Circular dependency detected: ${cycle.join(' -> ')}.`,
        400
      );
    }

    db.prepare(
      `UPDATE task_dependencies
       SET blocker_task_id = ?, blocked_task_id = ?, dependency_type = ?, impact_note = ?
       WHERE id = ?`
    ).run(nextPred, nextSucc, nextType, nextNote, depId);

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'DEPENDENCY_UPDATED',
      entityType: 'dependency',
      entityId: depId,
      summary: `Updated dependency ${depId}: ${nextPred} -> ${nextSucc}`,
    });

    return db.prepare(`SELECT * FROM task_dependencies WHERE id = ?`).get(depId) as unknown as RawDependencyRow;
  });
}

export function deleteTaskDependency(depId: string, user: AuthUser): void {
  runInTransaction(() => {
    const existing = db.prepare(`SELECT * FROM task_dependencies WHERE id = ?`).get(depId) as
      | RawDependencyRow
      | undefined;
    if (!existing) {
      throw new DependencyValidationError(`Dependency "${depId}" not found.`, 404);
    }

    if (user.role !== 'CEO' && existing.created_by !== user.name) {
      throw new DependencyValidationError(
        'Only the CEO can remove organization-wide or system-seeded dependencies. Admins may remove operational dependencies they created.',
        403
      );
    }

    db.prepare(`DELETE FROM task_dependencies WHERE id = ?`).run(depId);

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'DEPENDENCY_REMOVED',
      entityType: 'dependency',
      entityId: depId,
      summary: `Removed dependency ${depId} (${existing.blocker_task_id} -> ${existing.blocked_task_id})`,
    });
  });
}
