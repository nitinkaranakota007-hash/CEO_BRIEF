import type { AuthUser } from './auth.ts';
import { db, logActivity, runInTransaction } from './db.ts';
import type { TaskRow } from './dependencies.ts';

export type ScenarioType =
  | 'employee_unavailability'
  | 'task_reassignment'
  | 'deadline_change'
  | 'new_task'
  | 'priority_change';

export class SimulatorError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface SimulationInput {
  name?: string;
  description?: string;
  scenarioType: ScenarioType;
  targetProject?: string;
  employeeId?: string;
  absenceStart?: string;
  absenceEnd?: string;
  absenceDays?: number;
  taskId?: string;
  proposedOwner?: string;
  proposedDue?: string;
  proposedPriority?: number;
  newTaskTitle?: string;
  newTaskHours?: number;
  newTaskDue?: string;
  newTaskPriority?: number;
}

interface EmployeeRow {
  id: string;
  name: string;
  role: string;
  department: string;
  capacity: number;
  email: string;
  availability: 'available' | 'out-of-office';
  delegate_id: string | null;
}

interface DepEdge {
  id: string;
  blocker_task_id: string;
  blocked_task_id: string;
  dependency_type: string;
  impact_note: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseDueDateMs(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // ISO YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    return Date.UTC(year, month, day);
  }

  // "MMM DD" e.g., "Dec 15" or "Jan 05"
  const mmmDdMatch = /^([A-Za-z]{3})\s+(\d{1,2})$/.exec(trimmed);
  if (mmmDdMatch) {
    const month = MONTH_MAP[mmmDdMatch[1].toLowerCase()];
    const day = Number(mmmDdMatch[2]);
    if (month !== undefined && day >= 1 && day <= 31) {
      // Reference sprint calendar: Nov/Dec = 2026, Jan..Oct = 2027
      const year = month >= 10 ? 2026 : 2027;
      return Date.UTC(year, month, day);
    }
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  return null;
}

export function normalizeDueLabel(raw: string | undefined | null): string {
  const ms = parseDueDateMs(raw);
  if (ms === null) {
    throw new SimulatorError(`Invalid deadline format "${raw || ''}". Use MMM DD (e.g. Dec 18) or YYYY-MM-DD.`, 400);
  }
  const d = new Date(ms);
  const mon = MONTH_NAMES[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${mon} ${day}`;
}

function diffDays(laterMs: number, earlierMs: number): number {
  return Math.round((laterMs - earlierMs) / (1000 * 60 * 60 * 24));
}

function getAllEmployees(): EmployeeRow[] {
  return db.prepare(`SELECT * FROM employees ORDER BY id ASC`).all() as unknown as EmployeeRow[];
}

function getAllTasks(): TaskRow[] {
  return db.prepare(`SELECT * FROM tasks ORDER BY priority ASC`).all() as unknown as TaskRow[];
}

function getAllDeps(): DepEdge[] {
  return db
    .prepare(`SELECT id, blocker_task_id, blocked_task_id, dependency_type, impact_note FROM task_dependencies`)
    .all() as unknown as DepEdge[];
}

export interface EmployeeComparisonRow {
  id: string;
  name: string;
  role: string;
  department: string;
  availability: string;
  capacityBefore: number;
  capacityAfter: number;
  hoursBefore: number;
  hoursAfter: number;
  deltaHours: number;
  utilizationBeforePct: number;
  utilizationAfterPct: number;
  taskCountBefore: number;
  taskCountAfter: number;
}

export interface SimulationPreviewResult {
  scenarioType: ScenarioType;
  targetProject: string;
  summary: string;
  baseline: {
    totalTasks: number;
    totalAssignedHours: number;
    totalCapacityHours: number;
    avgUtilizationPct: number;
    overloadedEmployeesCount: number;
    maxUtilizationPct: number;
  };
  proposed: {
    totalTasks: number;
    totalAssignedHours: number;
    totalCapacityHours: number;
    avgUtilizationPct: number;
    overloadedEmployeesCount: number;
    maxUtilizationPct: number;
  };
  deltas: {
    hoursDelta: number;
    utilizationDeltaPct: number;
    affectedTasksCount: number;
    dependencyImpactCount: number;
    deadlineConflictsCount: number;
    projectedSlipDays: number;
  };
  employeeImpacts: EmployeeComparisonRow[];
  affectedTasks: Array<{
    id: string;
    title: string;
    project: string;
    ownerBefore: string;
    ownerAfter: string;
    dueBefore: string;
    dueAfter: string;
    priorityBefore: number;
    priorityAfter: number;
    hours: number;
    status: string;
    impactNote: string;
  }>;
  dependencyImpacts: Array<{
    dependencyId: string;
    predecessorId: string;
    predecessorTitle: string;
    successorId: string;
    successorTitle: string;
    severity: 'conflict' | 'cascading-delay' | 'watch';
    message: string;
  }>;
  deadlineConflicts: Array<{
    taskId: string;
    relatedTaskId: string;
    relation: 'predecessor' | 'successor';
    message: string;
  }>;
  reassignmentCandidates: Array<{
    id: string;
    name: string;
    role: string;
    department: string;
    currentHours: number;
    capacity: number;
    currentUtilizationPct: number;
    projectedHours: number;
    projectedUtilizationPct: number;
    sameDepartment: boolean;
  }>;
  warnings: string[];
  normalizedParameters: SimulationInput;
}

interface PreloadedWorkspace {
  employees: EmployeeRow[];
  tasks: TaskRow[];
  deps: DepEdge[];
}

export function runSimulationPreview(
  input: SimulationInput,
  preloaded?: PreloadedWorkspace
): SimulationPreviewResult {
  const scenarioType = input.scenarioType;
  const validTypes: ScenarioType[] = [
    'employee_unavailability',
    'task_reassignment',
    'deadline_change',
    'new_task',
    'priority_change',
  ];
  if (!validTypes.includes(scenarioType)) {
    throw new SimulatorError(`Unsupported scenario type "${scenarioType}".`, 400);
  }

  const employees = preloaded?.employees || getAllEmployees();
  const tasks = preloaded?.tasks || getAllTasks();
  const deps = preloaded?.deps || getAllDeps();

  const empById = new Map(employees.map((e) => [e.id, e]));
  const empByName = new Map(employees.map((e) => [e.name, e]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const depsByPredecessor = new Map<string, DepEdge[]>();
  const depsBySuccessor = new Map<string, DepEdge[]>();
  for (const dep of deps) {
    const out = depsByPredecessor.get(dep.blocker_task_id);
    if (out) out.push(dep);
    else depsByPredecessor.set(dep.blocker_task_id, [dep]);

    const inc = depsBySuccessor.get(dep.blocked_task_id);
    if (inc) inc.push(dep);
    else depsBySuccessor.set(dep.blocked_task_id, [dep]);
  }

  // Build baseline employee metrics
  const baseHoursByOwner = new Map<string, number>();
  const baseCountByOwner = new Map<string, number>();
  for (const t of tasks) {
    baseHoursByOwner.set(t.owner, (baseHoursByOwner.get(t.owner) || 0) + t.hours);
    baseCountByOwner.set(t.owner, (baseCountByOwner.get(t.owner) || 0) + 1);
  }

  // Clone mutable simulation state (strictly in-memory; never touches SQLite)
  const simTasks = tasks.map((t) => ({ ...t }));
  const simTaskMap = new Map(simTasks.map((t) => [t.id, t]));
  const simCapacityByEmpId = new Map(employees.map((e) => [e.id, e.capacity]));

  const affectedTaskMap = new Map<
    string,
    {
      id: string;
      title: string;
      project: string;
      ownerBefore: string;
      ownerAfter: string;
      dueBefore: string;
      dueAfter: string;
      priorityBefore: number;
      priorityAfter: number;
      hours: number;
      status: string;
      impactNote: string;
    }
  >();
  const dependencyImpacts: SimulationPreviewResult['dependencyImpacts'] = [];
  const deadlineConflicts: SimulationPreviewResult['deadlineConflicts'] = [];
  const reassignmentCandidates: SimulationPreviewResult['reassignmentCandidates'] = [];
  const warnings: string[] = [];

  let projectedSlipDays = 0;
  let summary = '';
  const normalizedParameters: SimulationInput = { ...input };

  if (scenarioType === 'employee_unavailability') {
    const emp =
      (input.employeeId && (empById.get(input.employeeId) || empByName.get(input.employeeId))) ||
      undefined;
    if (!emp) {
      throw new SimulatorError('Select a valid team member to simulate unavailability.', 400);
    }
    normalizedParameters.employeeId = emp.id;

    let absenceDays = Number(input.absenceDays || 0);
    const startMs = parseDueDateMs(input.absenceStart);
    const endMs = parseDueDateMs(input.absenceEnd);
    if (startMs !== null && endMs !== null) {
      if (endMs < startMs) {
        throw new SimulatorError('Absence end date must be on or after the start date.', 400);
      }
      absenceDays = diffDays(endMs, startMs) + 1;
      normalizedParameters.absenceStart = normalizeDueLabel(input.absenceStart);
      normalizedParameters.absenceEnd = normalizeDueLabel(input.absenceEnd);
    }
    if (!absenceDays || absenceDays < 1) {
      absenceDays = 5;
    }
    normalizedParameters.absenceDays = absenceDays;

    const capacityLossRatio = Math.min(1, absenceDays / 5);
    const reducedCap = Math.max(0, Math.round(emp.capacity * (1 - capacityLossRatio)));
    simCapacityByEmpId.set(emp.id, reducedCap);

    const activeEmpTasks = simTasks.filter((t) => t.owner === emp.name && t.status !== 'completed');
    const windowTasks =
      startMs !== null && endMs !== null
        ? activeEmpTasks.filter((t) => {
            const dMs = parseDueDateMs(t.due);
            return dMs === null || (dMs >= startMs && dMs <= endMs) || t.status === 'overdue';
          })
        : activeEmpTasks;

    const impactedList = windowTasks.length > 0 ? windowTasks : activeEmpTasks;
    const totalImpactedHours = impactedList.reduce((acc, t) => acc + t.hours, 0);

    const targetDelegate = input.proposedOwner
      ? empByName.get(input.proposedOwner) || empById.get(input.proposedOwner)
      : undefined;
    if (input.proposedOwner && !targetDelegate) {
      throw new SimulatorError(`Proposed coverage owner "${input.proposedOwner}" not found.`, 400);
    }
    if (targetDelegate && targetDelegate.id === emp.id) {
      throw new SimulatorError('Coverage owner cannot be the unavailable employee.', 400);
    }
    if (targetDelegate) {
      normalizedParameters.proposedOwner = targetDelegate.name;
    }

    for (const t of impactedList) {
      const nextOwner = targetDelegate ? targetDelegate.name : t.owner;
      const beforeOwner = t.owner;
      if (targetDelegate) {
        t.owner = targetDelegate.name;
      }
      affectedTaskMap.set(t.id, {
        id: t.id,
        title: t.title,
        project: t.project,
        ownerBefore: beforeOwner,
        ownerAfter: nextOwner,
        dueBefore: t.due,
        dueAfter: t.due,
        priorityBefore: t.priority,
        priorityAfter: t.priority,
        hours: t.hours,
        status: t.status,
        impactNote: targetDelegate
          ? `Handed off from ${emp.name} to ${targetDelegate.name}`
          : `Uncovered during ${absenceDays}-day absence (${reducedCap}h remaining capacity)`,
      });

      const outgoingDeps = depsByPredecessor.get(t.id) || [];
      for (const dep of outgoingDeps) {
        const succ = taskById.get(dep.blocked_task_id);
        if (succ) {
          dependencyImpacts.push({
            dependencyId: dep.id,
            predecessorId: t.id,
            predecessorTitle: t.title,
            successorId: succ.id,
            successorTitle: succ.title,
            severity: targetDelegate ? 'watch' : 'cascading-delay',
            message: targetDelegate
              ? `${succ.id} depends on ${t.id}; verify ${targetDelegate.name} maintains due date ${t.due}.`
              : `${t.id} exposure puts downstream ${succ.id} (${succ.due}) at risk of delay.`,
          });
        }
      }
    }

    // Rank reassignment candidates from real employee workloads
    const candidatePool = employees
      .filter((other) => other.id !== emp.id && other.availability === 'available')
      .map((other) => {
        const currHours = baseHoursByOwner.get(other.name) || 0;
        const currPct = other.capacity > 0 ? Math.round((currHours / other.capacity) * 100) : 0;
        const projHours = currHours + totalImpactedHours;
        const projPct = other.capacity > 0 ? Math.round((projHours / other.capacity) * 100) : 0;
        return {
          id: other.id,
          name: other.name,
          role: other.role,
          department: other.department,
          currentHours: currHours,
          capacity: other.capacity,
          currentUtilizationPct: currPct,
          projectedHours: projHours,
          projectedUtilizationPct: projPct,
          sameDepartment: other.department === emp.department,
        };
      })
      .sort((a, b) => {
        if (a.sameDepartment !== b.sameDepartment) return a.sameDepartment ? -1 : 1;
        return a.projectedUtilizationPct - b.projectedUtilizationPct;
      });
    reassignmentCandidates.push(...candidatePool.slice(0, 6));

    if (!targetDelegate && totalImpactedHours > reducedCap) {
      warnings.push(
        `${emp.name} has ${totalImpactedHours}h of active work during a ${absenceDays}d absence (capacity drops ${emp.capacity}h -> ${reducedCap}h).`
      );
      projectedSlipDays = Math.max(1, Math.ceil((totalImpactedHours - reducedCap) / 8));
    } else if (targetDelegate) {
      const delegateNewHours = (baseHoursByOwner.get(targetDelegate.name) || 0) + totalImpactedHours;
      const delegatePct = Math.round((delegateNewHours / targetDelegate.capacity) * 100);
      if (delegatePct > 100) {
        warnings.push(
          `Reassigning ${totalImpactedHours}h pushes ${targetDelegate.name} to ${delegatePct}% utilization (${delegateNewHours}h / ${targetDelegate.capacity}h).`
        );
        projectedSlipDays = Math.max(1, Math.ceil((delegateNewHours - targetDelegate.capacity) / 10));
      }
    }

    summary = `${emp.name} absent for ${absenceDays}d: ${impactedList.length} tasks (${totalImpactedHours}h) impacted${
      targetDelegate ? `, coverage routed to ${targetDelegate.name}` : ', awaiting delegation'
    }.`;
  } else if (scenarioType === 'task_reassignment') {
    const task = input.taskId ? simTaskMap.get(input.taskId) : undefined;
    if (!task) {
      throw new SimulatorError('Select a valid task for reassignment.', 400);
    }
    const targetEmp = input.proposedOwner
      ? empByName.get(input.proposedOwner) || empById.get(input.proposedOwner)
      : undefined;
    if (!targetEmp) {
      throw new SimulatorError('Select a valid target employee for reassignment.', 400);
    }
    if (targetEmp.name === task.owner) {
      throw new SimulatorError(`${task.id} is already assigned to ${targetEmp.name}.`, 400);
    }

    normalizedParameters.taskId = task.id;
    normalizedParameters.proposedOwner = targetEmp.name;
    normalizedParameters.targetProject = task.project;

    const prevOwner = task.owner;
    task.owner = targetEmp.name;

    const newOwnerHours = (baseHoursByOwner.get(targetEmp.name) || 0) + task.hours;
    const newOwnerPct = targetEmp.capacity > 0 ? Math.round((newOwnerHours / targetEmp.capacity) * 100) : 0;

    if (targetEmp.availability === 'out-of-office') {
      warnings.push(`${targetEmp.name} is currently marked Out of Office.`);
      projectedSlipDays += 2;
    }
    if (newOwnerPct > 100) {
      warnings.push(
        `${targetEmp.name} becomes overloaded at ${newOwnerPct}% (${newOwnerHours}h / ${targetEmp.capacity}h).`
      );
      projectedSlipDays += Math.max(1, Math.ceil((newOwnerHours - targetEmp.capacity) / 8));
    }

    affectedTaskMap.set(task.id, {
      id: task.id,
      title: task.title,
      project: task.project,
      ownerBefore: prevOwner,
      ownerAfter: targetEmp.name,
      dueBefore: task.due,
      dueAfter: task.due,
      priorityBefore: task.priority,
      priorityAfter: task.priority,
      hours: task.hours,
      status: task.status,
      impactNote: `Ownership shift: ${prevOwner} -> ${targetEmp.name} (${newOwnerPct}% utilization)`,
    });

    for (const dep of depsByPredecessor.get(task.id) || []) {
      const succ = taskById.get(dep.blocked_task_id);
      if (succ) {
        dependencyImpacts.push({
          dependencyId: dep.id,
          predecessorId: task.id,
          predecessorTitle: task.title,
          successorId: succ.id,
          successorTitle: succ.title,
          severity: newOwnerPct > 100 || targetEmp.availability === 'out-of-office' ? 'cascading-delay' : 'watch',
          message: `Downstream ${succ.id} depends on ${task.id} completing under ${targetEmp.name}.`,
        });
      }
    }

    summary = `Reassign ${task.id} (${task.hours}h) from ${prevOwner} to ${targetEmp.name} (${newOwnerPct}% projected load).`;
  } else if (scenarioType === 'deadline_change') {
    const task = input.taskId ? simTaskMap.get(input.taskId) : undefined;
    if (!task) {
      throw new SimulatorError('Select a valid task to simulate a deadline change.', 400);
    }
    const nextDue = normalizeDueLabel(input.proposedDue);
    const nextDueMs = parseDueDateMs(nextDue)!;
    const prevDue = task.due;
    const prevDueMs = parseDueDateMs(prevDue);
    const shiftDays = prevDueMs !== null ? diffDays(nextDueMs, prevDueMs) : 0;

    normalizedParameters.taskId = task.id;
    normalizedParameters.proposedDue = nextDue;
    normalizedParameters.targetProject = task.project;

    task.due = nextDue;

    affectedTaskMap.set(task.id, {
      id: task.id,
      title: task.title,
      project: task.project,
      ownerBefore: task.owner,
      ownerAfter: task.owner,
      dueBefore: prevDue,
      dueAfter: nextDue,
      priorityBefore: task.priority,
      priorityAfter: task.priority,
      hours: task.hours,
      status: task.status,
      impactNote:
        shiftDays === 0
          ? 'No date shift'
          : shiftDays > 0
            ? `Pushed later by +${shiftDays}d`
            : `Pulled earlier by ${Math.abs(shiftDays)}d`,
    });

    // Check predecessor Finish-to-Start conflicts (task cannot finish before incomplete predecessor finishes)
    for (const dep of depsBySuccessor.get(task.id) || []) {
      const pred = taskById.get(dep.blocker_task_id);
      if (pred && pred.status !== 'completed') {
        const predMs = parseDueDateMs(pred.due);
        if (predMs !== null && nextDueMs < predMs) {
          const msg = `${task.id} proposed due (${nextDue}) precedes incomplete prerequisite ${pred.id} (${pred.due}).`;
          deadlineConflicts.push({
            taskId: task.id,
            relatedTaskId: pred.id,
            relation: 'predecessor',
            message: msg,
          });
          dependencyImpacts.push({
            dependencyId: dep.id,
            predecessorId: pred.id,
            predecessorTitle: pred.title,
            successorId: task.id,
            successorTitle: task.title,
            severity: 'conflict',
            message: msg,
          });
        }
      }
    }

    // Check downstream successors recursively for schedule conflicts
    const queue: Array<{ id: string; effectiveEndMs: number }> = [{ id: task.id, effectiveEndMs: nextDueMs }];
    const visitedDownstream = new Set<string>([task.id]);
    let maxCascadingOverrun = 0;

    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const dep of depsByPredecessor.get(curr.id) || []) {
        const succ = simTaskMap.get(dep.blocked_task_id);
        if (!succ) continue;
        const succMs = parseDueDateMs(succ.due);
        if (succMs !== null && curr.effectiveEndMs > succMs) {
          const overrunDays = diffDays(curr.effectiveEndMs, succMs);
          maxCascadingOverrun = Math.max(maxCascadingOverrun, overrunDays);
          const msg = `${curr.id} finishes after downstream ${succ.id} due date (${succ.due}), creating a ${overrunDays}d schedule conflict.`;
          deadlineConflicts.push({
            taskId: curr.id,
            relatedTaskId: succ.id,
            relation: 'successor',
            message: msg,
          });
          dependencyImpacts.push({
            dependencyId: dep.id,
            predecessorId: curr.id,
            predecessorTitle: simTaskMap.get(curr.id)?.title || curr.id,
            successorId: succ.id,
            successorTitle: succ.title,
            severity: 'conflict',
            message: msg,
          });
          if (!affectedTaskMap.has(succ.id)) {
            const shiftedMs = curr.effectiveEndMs + 1000 * 60 * 60 * 24;
            const shiftedD = new Date(shiftedMs);
            const shiftedLabel = `${MONTH_NAMES[shiftedD.getUTCMonth()]} ${String(shiftedD.getUTCDate()).padStart(2, '0')}`;
            affectedTaskMap.set(succ.id, {
              id: succ.id,
              title: succ.title,
              project: succ.project,
              ownerBefore: succ.owner,
              ownerAfter: succ.owner,
              dueBefore: succ.due,
              dueAfter: shiftedLabel,
              priorityBefore: succ.priority,
              priorityAfter: succ.priority,
              hours: succ.hours,
              status: succ.status,
              impactNote: `Cascading downstream slip (+${overrunDays}d conflict)`,
            });
          }
          if (!visitedDownstream.has(succ.id)) {
            visitedDownstream.add(succ.id);
            queue.push({ id: succ.id, effectiveEndMs: curr.effectiveEndMs + 1000 * 60 * 60 * 24 });
          }
        }
      }
    }

    projectedSlipDays = maxCascadingOverrun > 0 ? maxCascadingOverrun : shiftDays;
    if (deadlineConflicts.length > 0) {
      warnings.push(`${deadlineConflicts.length} dependency deadline conflict(s) detected.`);
    }
    summary = `Move ${task.id} deadline from ${prevDue} to ${nextDue} (${
      shiftDays >= 0 ? `+${shiftDays}d` : `${shiftDays}d`
    }; ${deadlineConflicts.length} conflict(s)).`;
  } else if (scenarioType === 'new_task') {
    const title = (input.newTaskTitle || '').trim();
    if (!title) {
      throw new SimulatorError('Enter a task title to simulate adding a new deliverable.', 400);
    }
    const project = (input.targetProject && input.targetProject !== 'all' ? input.targetProject : 'Orion').trim();
    const hours = Math.max(1, Math.round(Number(input.newTaskHours || 8)));
    const priority = Math.max(1, Math.min(999, Math.round(Number(input.newTaskPriority || 15))));
    const dueLabel = normalizeDueLabel(input.newTaskDue || 'Dec 18');
    const ownerEmp = input.proposedOwner
      ? empByName.get(input.proposedOwner) || empById.get(input.proposedOwner)
      : undefined;
    if (!ownerEmp) {
      throw new SimulatorError('Select a valid team member to own the proposed new task.', 400);
    }

    normalizedParameters.newTaskTitle = title;
    normalizedParameters.targetProject = project;
    normalizedParameters.newTaskHours = hours;
    normalizedParameters.newTaskPriority = priority;
    normalizedParameters.newTaskDue = dueLabel;
    normalizedParameters.proposedOwner = ownerEmp.name;

    const virtualId = 'SIM-NEW';
    const virtualTask: TaskRow = {
      id: virtualId,
      title: title.startsWith(project) ? title : `${project} ${title}`,
      project,
      owner: ownerEmp.name,
      due: dueLabel,
      hours,
      status: 'on-track',
      risk: 'Simulated deliverable',
      approval: 0,
      approval_impact: '',
      approval_status: 'none',
      priority,
    };
    simTasks.push(virtualTask);
    simTaskMap.set(virtualId, virtualTask);

    const newOwnerHours = (baseHoursByOwner.get(ownerEmp.name) || 0) + hours;
    const newOwnerPct = ownerEmp.capacity > 0 ? Math.round((newOwnerHours / ownerEmp.capacity) * 100) : 0;

    if (ownerEmp.availability === 'out-of-office') {
      warnings.push(`${ownerEmp.name} is currently Out of Office.`);
      projectedSlipDays += 2;
    }
    if (newOwnerPct > 100) {
      warnings.push(
        `Adding ${hours}h pushes ${ownerEmp.name} to ${newOwnerPct}% utilization (${newOwnerHours}h / ${ownerEmp.capacity}h).`
      );
      projectedSlipDays += Math.max(1, Math.ceil((newOwnerHours - ownerEmp.capacity) / 8));
    }

    affectedTaskMap.set(virtualId, {
      id: virtualId,
      title: virtualTask.title,
      project,
      ownerBefore: '—',
      ownerAfter: ownerEmp.name,
      dueBefore: '—',
      dueAfter: dueLabel,
      priorityBefore: priority,
      priorityAfter: priority,
      hours,
      status: 'proposed',
      impactNote: `New ${hours}h task raises ${ownerEmp.name} to ${newOwnerPct}% capacity`,
    });

    summary = `Add "${virtualTask.title}" (${hours}h, P${priority}, due ${dueLabel}) to ${ownerEmp.name} (${newOwnerPct}% load).`;
  } else if (scenarioType === 'priority_change') {
    const task = input.taskId ? simTaskMap.get(input.taskId) : undefined;
    if (!task) {
      throw new SimulatorError('Select a valid task for priority simulation.', 400);
    }
    const nextPriority = Math.max(1, Math.min(999, Math.round(Number(input.proposedPriority || 1))));
    const prevPriority = task.priority;
    if (nextPriority === prevPriority) {
      throw new SimulatorError(`${task.id} already has priority ${prevPriority}.`, 400);
    }

    normalizedParameters.taskId = task.id;
    normalizedParameters.proposedPriority = nextPriority;
    normalizedParameters.targetProject = task.project;

    const sortedBefore = [...tasks].sort((a, b) => a.priority - b.priority);
    const rankBefore = sortedBefore.findIndex((t) => t.id === task.id) + 1;

    task.priority = nextPriority;
    const sortedAfter = [...simTasks].sort((a, b) => a.priority - b.priority);
    const rankAfter = sortedAfter.findIndex((t) => t.id === task.id) + 1;

    const isDemoted = nextPriority > prevPriority;
    const downstreamDeps = depsByPredecessor.get(task.id) || [];

    affectedTaskMap.set(task.id, {
      id: task.id,
      title: task.title,
      project: task.project,
      ownerBefore: task.owner,
      ownerAfter: task.owner,
      dueBefore: task.due,
      dueAfter: task.due,
      priorityBefore: prevPriority,
      priorityAfter: nextPriority,
      hours: task.hours,
      status: task.status,
      impactNote: `Org queue rank #${rankBefore} -> #${rankAfter}`,
    });

    if (isDemoted && downstreamDeps.length > 0) {
      projectedSlipDays = downstreamDeps.length * 2;
      warnings.push(
        `Demoting ${task.id} (rank #${rankBefore} -> #${rankAfter}) threatens ${downstreamDeps.length} downstream dependent task(s).`
      );
      for (const dep of downstreamDeps) {
        const succ = taskById.get(dep.blocked_task_id);
        if (succ) {
          dependencyImpacts.push({
            dependencyId: dep.id,
            predecessorId: task.id,
            predecessorTitle: task.title,
            successorId: succ.id,
            successorTitle: succ.title,
            severity: 'cascading-delay',
            message: `Demoting prerequisite ${task.id} risks delaying ${succ.id} (${succ.due}).`,
          });
        }
      }
    } else if (!isDemoted) {
      const ownerObj = empByName.get(task.owner);
      const ownerHours = baseHoursByOwner.get(task.owner) || 0;
      if (ownerObj && ownerHours > ownerObj.capacity) {
        warnings.push(
          `Escalating ${task.id} to rank #${rankAfter} while ${task.owner} is at ${Math.round(
            (ownerHours / ownerObj.capacity) * 100
          )}% load displaces lower-priority tasks.`
        );
      }
    }

    summary = `Reprioritize ${task.id} from P${prevPriority} (#${rankBefore}) to P${nextPriority} (#${rankAfter}).`;
  }

  // Compute post-simulation employee workloads & totals
  const simHoursByOwner = new Map<string, number>();
  const simCountByOwner = new Map<string, number>();
  for (const t of simTasks) {
    simHoursByOwner.set(t.owner, (simHoursByOwner.get(t.owner) || 0) + t.hours);
    simCountByOwner.set(t.owner, (simCountByOwner.get(t.owner) || 0) + 1);
  }

  const employeeImpacts: EmployeeComparisonRow[] = employees
    .map((emp) => {
      const hoursBefore = baseHoursByOwner.get(emp.name) || 0;
      const hoursAfter = simHoursByOwner.get(emp.name) || 0;
      const capacityBefore = emp.capacity;
      const capacityAfter = simCapacityByEmpId.get(emp.id) ?? emp.capacity;
      const utilizationBeforePct =
        capacityBefore > 0 ? Math.round((hoursBefore / capacityBefore) * 100) : 0;
      const utilizationAfterPct =
        capacityAfter > 0
          ? Math.round((hoursAfter / capacityAfter) * 100)
          : hoursAfter > 0
            ? 999
            : 0;

      return {
        id: emp.id,
        name: emp.name,
        role: emp.role,
        department: emp.department,
        availability: emp.availability,
        capacityBefore,
        capacityAfter,
        hoursBefore,
        hoursAfter,
        deltaHours: hoursAfter - hoursBefore,
        utilizationBeforePct,
        utilizationAfterPct,
        taskCountBefore: baseCountByOwner.get(emp.name) || 0,
        taskCountAfter: simCountByOwner.get(emp.name) || 0,
      };
    })
    .sort((a, b) => {
      const changedA = a.deltaHours !== 0 || a.capacityAfter !== a.capacityBefore ? 1 : 0;
      const changedB = b.deltaHours !== 0 || b.capacityAfter !== b.capacityBefore ? 1 : 0;
      if (changedA !== changedB) return changedB - changedA;
      return b.utilizationAfterPct - a.utilizationAfterPct;
    });

  const baseTotalHours = tasks.reduce((acc, t) => acc + t.hours, 0);
  const baseTotalCapacity = employees.reduce((acc, e) => acc + e.capacity, 0);
  const baseOverloaded = employeeImpacts.filter((e) => e.utilizationBeforePct > 100).length;
  const baseMaxUtil = Math.max(0, ...employeeImpacts.map((e) => e.utilizationBeforePct));

  const propTotalHours = simTasks.reduce((acc, t) => acc + t.hours, 0);
  const propTotalCapacity = employeeImpacts.reduce((acc, e) => acc + e.capacityAfter, 0);
  const propOverloaded = employeeImpacts.filter((e) => e.utilizationAfterPct > 100).length;
  const propMaxUtil = Math.max(
    0,
    ...employeeImpacts.map((e) => (e.utilizationAfterPct === 999 ? 200 : e.utilizationAfterPct))
  );

  const baseAvgUtil = baseTotalCapacity > 0 ? Math.round((baseTotalHours / baseTotalCapacity) * 100) : 0;
  const propAvgUtil = propTotalCapacity > 0 ? Math.round((propTotalHours / propTotalCapacity) * 100) : 0;

  return {
    scenarioType,
    targetProject: normalizedParameters.targetProject || 'all',
    summary,
    baseline: {
      totalTasks: tasks.length,
      totalAssignedHours: baseTotalHours,
      totalCapacityHours: baseTotalCapacity,
      avgUtilizationPct: baseAvgUtil,
      overloadedEmployeesCount: baseOverloaded,
      maxUtilizationPct: baseMaxUtil,
    },
    proposed: {
      totalTasks: simTasks.length,
      totalAssignedHours: propTotalHours,
      totalCapacityHours: propTotalCapacity,
      avgUtilizationPct: propAvgUtil,
      overloadedEmployeesCount: propOverloaded,
      maxUtilizationPct: propMaxUtil,
    },
    deltas: {
      hoursDelta: propTotalHours - baseTotalHours,
      utilizationDeltaPct: propAvgUtil - baseAvgUtil,
      affectedTasksCount: affectedTaskMap.size,
      dependencyImpactCount: dependencyImpacts.length,
      deadlineConflictsCount: deadlineConflicts.length,
      projectedSlipDays,
    },
    employeeImpacts,
    affectedTasks: Array.from(affectedTaskMap.values()),
    dependencyImpacts,
    deadlineConflicts,
    reassignmentCandidates,
    warnings,
    normalizedParameters,
  };
}

export function saveSimulationScenario(
  input: SimulationInput,
  user: AuthUser
): { scenarioId: string; preview: SimulationPreviewResult } {
  const cleanName = (input.name || '').trim();
  if (!cleanName) {
    throw new SimulatorError('Provide a descriptive scenario name before saving.', 400);
  }

  const preview = runSimulationPreview(input);
  const p = preview.normalizedParameters;

  const scenarioId = `SIM-${Date.now().toString(36).slice(-5).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 4)
    .toUpperCase()}`;
  const paramId = `SPR-${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const snapId = `SNP-${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const now = new Date().toISOString();

  runInTransaction(() => {
    db.prepare(
      `INSERT INTO simulation_scenarios (id, name, scenario_type, description, created_by, created_by_role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'saved', ?, ?)`
    ).run(
      scenarioId,
      cleanName,
      preview.scenarioType,
      (input.description || preview.summary).trim(),
      user.name,
      user.role,
      now,
      now
    );

    db.prepare(
      `INSERT INTO simulation_parameters (
         id, scenario_id, target_project, employee_id, absence_start, absence_end, absence_days,
         task_id, proposed_owner, proposed_due, proposed_priority,
         new_task_title, new_task_hours, new_task_due, new_task_priority, params_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      paramId,
      scenarioId,
      preview.targetProject,
      p.employeeId || null,
      p.absenceStart || null,
      p.absenceEnd || null,
      p.absenceDays ?? null,
      p.taskId || null,
      p.proposedOwner || null,
      p.proposedDue || null,
      p.proposedPriority ?? null,
      p.newTaskTitle || null,
      p.newTaskHours ?? null,
      p.newTaskDue || null,
      p.newTaskPriority ?? null,
      JSON.stringify(p)
    );

    db.prepare(
      `INSERT INTO simulation_snapshots (id, scenario_id, baseline_json, proposed_json, comparison_metrics_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      snapId,
      scenarioId,
      JSON.stringify(preview.baseline),
      JSON.stringify(preview.proposed),
      JSON.stringify({
        deltas: preview.deltas,
        warnings: preview.warnings,
        affectedTasks: preview.affectedTasks,
        dependencyImpacts: preview.dependencyImpacts,
        deadlineConflicts: preview.deadlineConflicts,
        employeeImpacts: preview.employeeImpacts.slice(0, 12),
      }),
      now
    );

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'SIMULATION_SAVED',
      entityType: 'simulation',
      entityId: scenarioId,
      summary: `Saved What-If scenario "${cleanName}" (${preview.scenarioType}): ${preview.summary}`,
    });
  });

  return { scenarioId, preview };
}

export function listSavedScenarios() {
  const rows = db
    .prepare(
      `SELECT s.*, p.params_json, p.target_project, sn.baseline_json, sn.proposed_json, sn.comparison_metrics_json
       FROM simulation_scenarios s
       LEFT JOIN simulation_parameters p ON p.scenario_id = s.id
       LEFT JOIN simulation_snapshots sn ON sn.scenario_id = s.id
       ORDER BY s.created_at DESC`
    )
    .all() as Array<{
    id: string;
    name: string;
    scenario_type: ScenarioType;
    description: string;
    created_by: string;
    created_by_role: string;
    status: string;
    applied_by: string | null;
    applied_at: string | null;
    created_at: string;
    updated_at: string;
    params_json: string | null;
    target_project: string | null;
    baseline_json: string | null;
    proposed_json: string | null;
    comparison_metrics_json: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    scenarioType: r.scenario_type,
    description: r.description,
    createdBy: r.created_by,
    createdByRole: r.created_by_role,
    status: r.status,
    appliedBy: r.applied_by,
    appliedAt: r.applied_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    targetProject: r.target_project || 'all',
    parameters: r.params_json ? JSON.parse(r.params_json) : null,
    baseline: r.baseline_json ? JSON.parse(r.baseline_json) : null,
    proposed: r.proposed_json ? JSON.parse(r.proposed_json) : null,
    snapshotMetrics: r.comparison_metrics_json ? JSON.parse(r.comparison_metrics_json) : null,
  }));
}

export function compareScenarios(scenarioIds: string[]) {
  if (!Array.isArray(scenarioIds) || scenarioIds.length < 2) {
    throw new SimulatorError('Select at least 2 saved scenarios to compare.', 400);
  }

  const uniqueIds = Array.from(new Set(scenarioIds.map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueIds.length < 2) {
    throw new SimulatorError('Select at least 2 distinct saved scenarios to compare.', 400);
  }

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT s.*, p.params_json, p.target_project, sn.baseline_json, sn.proposed_json, sn.comparison_metrics_json
       FROM simulation_scenarios s
       LEFT JOIN simulation_parameters p ON p.scenario_id = s.id
       LEFT JOIN simulation_snapshots sn ON sn.scenario_id = s.id
       WHERE s.id IN (${placeholders})`
    )
    .all(...uniqueIds) as Array<{
    id: string;
    name: string;
    scenario_type: ScenarioType;
    description: string;
    created_by: string;
    status: string;
    params_json: string | null;
    baseline_json: string | null;
    proposed_json: string | null;
    comparison_metrics_json: string | null;
  }>;

  const byId = new Map(rows.map((r) => [r.id, r]));
  const sharedWorkspace: PreloadedWorkspace = {
    employees: getAllEmployees(),
    tasks: getAllTasks(),
    deps: getAllDeps(),
  };

  const results = uniqueIds.map((id) => {
    const item = byId.get(id);
    if (!item) {
      throw new SimulatorError(`Saved scenario "${id}" not found.`, 404);
    }
    const parsedParams = item.params_json ? (JSON.parse(item.params_json) as SimulationInput) : null;
    const parsedBase = item.baseline_json ? JSON.parse(item.baseline_json) : null;
    const parsedProp = item.proposed_json ? JSON.parse(item.proposed_json) : null;
    const parsedSnap = item.comparison_metrics_json ? JSON.parse(item.comparison_metrics_json) : null;

    let livePreview: SimulationPreviewResult | null = null;
    try {
      if (parsedParams) {
        livePreview = runSimulationPreview(parsedParams, sharedWorkspace);
      }
    } catch {
      livePreview = null;
    }

    const base = livePreview?.baseline || parsedBase;
    const prop = livePreview?.proposed || parsedProp;
    const deltas = livePreview?.deltas || parsedSnap?.deltas;

    return {
      id: item.id,
      name: item.name,
      scenarioType: item.scenario_type,
      status: item.status,
      createdBy: item.created_by,
      summary: livePreview?.summary || item.description,
      baselineHours: base?.totalAssignedHours || 0,
      proposedHours: prop?.totalAssignedHours || 0,
      hoursDelta: deltas?.hoursDelta || 0,
      utilizationBeforePct: base?.avgUtilizationPct || 0,
      utilizationAfterPct: prop?.avgUtilizationPct || 0,
      maxEmployeeUtilizationPct: prop?.maxUtilizationPct || 0,
      overloadedEmployeesAfter: prop?.overloadedEmployeesCount || 0,
      affectedTasksCount: deltas?.affectedTasksCount || 0,
      dependencyImpactCount: deltas?.dependencyImpactCount || 0,
      deadlineConflictsCount: deltas?.deadlineConflictsCount || 0,
      projectedSlipDays: deltas?.projectedSlipDays || 0,
      warnings: livePreview?.warnings || parsedSnap?.warnings || [],
    };
  });

  return { scenarios: results };
}

export function applySavedScenario(
  scenarioId: string,
  confirm: boolean,
  user: AuthUser
) {
  if (confirm !== true) {
    throw new SimulatorError(
      'Applying a scenario to the live workspace requires explicit confirmation (confirm: true).',
      400
    );
  }

  return runInTransaction(() => {
    const row = db
      .prepare(
        `SELECT s.*, p.params_json
         FROM simulation_scenarios s
         JOIN simulation_parameters p ON p.scenario_id = s.id
         WHERE s.id = ?`
      )
      .get(scenarioId) as
      | {
          id: string;
          name: string;
          scenario_type: ScenarioType;
          status: string;
          params_json: string;
        }
      | undefined;

    if (!row) {
      throw new SimulatorError(`Saved scenario "${scenarioId}" not found.`, 404);
    }
    if (row.status === 'applied') {
      throw new SimulatorError(`Scenario "${scenarioId}" has already been applied.`, 409);
    }

    const params = JSON.parse(row.params_json) as SimulationInput;

    // Server-side RBAC policy for live apply:
    // CEO can apply all 5 scenario types.
    // ADMIN can apply operational changes (task_reassignment, deadline_change, employee_unavailability) on non-approval tasks,
    // while new_task creation & priority_change or executive-approval tasks require CEO authority.
    if (user.role !== 'CEO') {
      if (row.scenario_type === 'new_task' || row.scenario_type === 'priority_change') {
        throw new SimulatorError(
          `Only CEO can apply "${row.scenario_type}" scenarios to the live executive workspace.`,
          403
        );
      }
      if (params.taskId) {
        const targetTask = db
          .prepare(`SELECT id, approval FROM tasks WHERE id = ?`)
          .get(params.taskId) as { id: string; approval: number } | undefined;
        if (targetTask && targetTask.approval === 1) {
          throw new SimulatorError(
            `Task ${targetTask.id} requires CEO executive sign-off and cannot be altered via Admin apply.`,
            403
          );
        }
      }
    }

    // Re-run simulation against current DB state to verify validity before mutating live data
    const preview = runSimulationPreview(params);
    const p = preview.normalizedParameters;
    const now = new Date().toISOString();
    const appliedChanges: string[] = [];

    if (row.scenario_type === 'employee_unavailability') {
      const emp = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(p.employeeId!) as
        | EmployeeRow
        | undefined;
      if (!emp) {
        throw new SimulatorError(`Employee "${p.employeeId}" no longer exists.`, 404);
      }
      const delegate = p.proposedOwner
        ? (db.prepare(`SELECT * FROM employees WHERE name = ?`).get(p.proposedOwner) as
            | EmployeeRow
            | undefined)
        : undefined;

      db.prepare(`UPDATE employees SET availability = 'out-of-office', delegate_id = ? WHERE id = ?`).run(
        delegate ? delegate.id : emp.delegate_id,
        emp.id
      );
      appliedChanges.push(`${emp.name} marked out-of-office`);

      if (delegate) {
        for (const af of preview.affectedTasks) {
          if (user.role !== 'CEO') {
            const tRow = db.prepare(`SELECT approval FROM tasks WHERE id = ?`).get(af.id) as
              | { approval: number }
              | undefined;
            if (tRow?.approval === 1) {
              throw new SimulatorError(
                `Cannot reassign executive approval-gated task ${af.id} as ADMIN.`,
                403
              );
            }
          }
          db.prepare(`UPDATE tasks SET owner = ? WHERE id = ?`).run(delegate.name, af.id);
        }
        appliedChanges.push(`reassigned ${preview.affectedTasks.length} task(s) to ${delegate.name}`);
      }
    } else if (row.scenario_type === 'task_reassignment') {
      const targetTask = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(p.taskId!) as
        | TaskRow
        | undefined;
      if (!targetTask) {
        throw new SimulatorError(`Task "${p.taskId}" no longer exists.`, 404);
      }
      const nextOwner = db.prepare(`SELECT name FROM employees WHERE name = ?`).get(p.proposedOwner!) as
        | { name: string }
        | undefined;
      if (!nextOwner) {
        throw new SimulatorError(`Employee "${p.proposedOwner}" does not exist.`, 404);
      }
      db.prepare(`UPDATE tasks SET owner = ? WHERE id = ?`).run(nextOwner.name, targetTask.id);
      appliedChanges.push(`${targetTask.id} reassigned ${targetTask.owner} -> ${nextOwner.name}`);
    } else if (row.scenario_type === 'deadline_change') {
      const targetTask = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(p.taskId!) as
        | TaskRow
        | undefined;
      if (!targetTask) {
        throw new SimulatorError(`Task "${p.taskId}" no longer exists.`, 404);
      }
      db.prepare(`UPDATE tasks SET due = ? WHERE id = ?`).run(p.proposedDue!, targetTask.id);
      appliedChanges.push(`${targetTask.id} due date ${targetTask.due} -> ${p.proposedDue}`);
    } else if (row.scenario_type === 'new_task') {
      const idNum = Math.floor(200 + Math.random() * 799);
      let newTaskId = `TSK-${idNum}`;
      while (db.prepare(`SELECT 1 FROM tasks WHERE id = ?`).get(newTaskId)) {
        newTaskId = `TSK-${Math.floor(200 + Math.random() * 799)}`;
      }
      const proj = p.targetProject && p.targetProject !== 'all' ? p.targetProject : 'Orion';
      const fullTitle = p.newTaskTitle!.startsWith(proj)
        ? p.newTaskTitle!
        : `${proj} ${p.newTaskTitle!}`;

      db.prepare(
        `INSERT INTO tasks (id, title, project, owner, due, hours, status, risk, approval, approval_impact, approval_status, priority)
         VALUES (?, ?, ?, ?, ?, ?, 'on-track', 'Created via What-If Simulator', 0, '', 'none', ?)`
      ).run(
        newTaskId,
        fullTitle,
        proj,
        p.proposedOwner!,
        p.newTaskDue!,
        p.newTaskHours!,
        p.newTaskPriority!
      );
      appliedChanges.push(`created ${newTaskId} (${fullTitle}) assigned to ${p.proposedOwner}`);
    } else if (row.scenario_type === 'priority_change') {
      const targetTask = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(p.taskId!) as
        | TaskRow
        | undefined;
      if (!targetTask) {
        throw new SimulatorError(`Task "${p.taskId}" no longer exists.`, 404);
      }
      db.prepare(`UPDATE tasks SET priority = ? WHERE id = ?`).run(
        p.proposedPriority!,
        targetTask.id
      );
      appliedChanges.push(`${targetTask.id} priority P${targetTask.priority} -> P${p.proposedPriority}`);
    }

    db.prepare(
      `UPDATE simulation_scenarios SET status = 'applied', applied_by = ?, applied_at = ?, updated_at = ? WHERE id = ?`
    ).run(user.name, now, now, scenarioId);

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'SIMULATION_APPLIED',
      entityType: 'simulation',
      entityId: scenarioId,
      summary: `Applied scenario "${row.name}" (${scenarioId}): ${appliedChanges.join('; ')}`,
    });

    return {
      scenarioId,
      status: 'applied',
      appliedBy: user.name,
      appliedAt: now,
      appliedChanges,
      preview,
    };
  });
}

export function deleteSavedScenario(scenarioId: string, user: AuthUser): void {
  runInTransaction(() => {
    const row = db
      .prepare(`SELECT id, name, created_by FROM simulation_scenarios WHERE id = ?`)
      .get(scenarioId) as { id: string; name: string; created_by: string } | undefined;
    if (!row) {
      throw new SimulatorError(`Scenario "${scenarioId}" not found.`, 404);
    }
    if (user.role !== 'CEO' && row.created_by !== user.name) {
      throw new SimulatorError(
        'Only CEO can delete scenarios created by other executives.',
        403
      );
    }

    db.prepare(`DELETE FROM simulation_scenarios WHERE id = ?`).run(scenarioId);

    logActivity({
      actorName: user.name,
      actorRole: user.role,
      actionType: 'SIMULATION_DELETED',
      entityType: 'simulation',
      entityId: scenarioId,
      summary: `Deleted saved simulation scenario "${row.name}" (${scenarioId})`,
    });
  });
}
