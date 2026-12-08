export type UserRole = 'CEO' | 'ADMIN';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department: string;
}

export interface AuthStatus {
  authenticated: boolean;
  user: AuthUser | null;
  needsBootstrap: boolean;
  hasEnvPasscode: boolean;
}

export interface TaskRecord {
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
  approval_status: 'none' | 'pending' | 'approved' | 'rejected';
  priority: number;
}

export interface ProjectSummary {
  project: string;
  total: number;
  overdue: number;
  atRisk: number;
  healthy: number;
  approvalsPending: number;
  totalHours: number;
}

export interface EmployeeWorkload {
  id: string;
  name: string;
  role: string;
  department: string;
  capacity: number;
  email: string;
  availability: 'available' | 'out-of-office';
  delegate_id: string | null;
  assignedHours: number;
  taskCount: number;
  overdueCount: number;
  utilizationPct: number;
}

export interface DashboardOverview {
  kpis: {
    totalTasks: number;
    overdueTasks: number;
    atRiskTasks: number;
    onTrackTasks: number;
    pendingApprovals: number;
    pendingDecisions: number;
    oooCount: number;
    overloadedCount: number;
    totalPlannedHours: number;
  };
  projects: ProjectSummary[];
  priorityActions: TaskRecord[];
  workloads: EmployeeWorkload[];
  aiProviders: {
    groqConfigured: boolean;
    geminiConfigured: boolean;
  };
}

export interface DecisionRecord {
  id: string;
  title: string;
  project: string;
  category: string;
  owner: string;
  status: 'pending' | 'approved' | 'rejected' | 'deferred';
  financial_impact: string;
  rationale: string;
  linked_task_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface DependencyRecord {
  id: string;
  blocker_task_id: string;
  blocked_task_id: string;
  predecessor_task_id: string;
  successor_task_id: string;
  dependency_type: string;
  impact_note: string;
  created_at: string;
  created_by: string;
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

export interface EnrichedDependencyTask extends TaskRecord {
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

export interface DependencyOverviewResponse {
  dependencies: DependencyRecord[];
  tasks: EnrichedDependencyTask[];
  risks: {
    scope: 'organization-wide' | 'operational';
    department: string;
    blockedTasks: Array<{
      id: string;
      title: string;
      project: string;
      owner: string;
      due: string;
      status: string;
      incompletePredecessorIds: string[];
      overduePredecessorIds: string[];
    }>;
    overduePrerequisites: Array<{
      id: string;
      title: string;
      project: string;
      owner: string;
      due: string;
      successorIds: string[];
      downstreamAffectedCount: number;
    }>;
    downstreamAffectedTasks: Array<{
      id: string;
      title: string;
      project: string;
      owner: string;
      due: string;
      status: string;
      delayedByUpstreamIds: string[];
    }>;
    projectsWithMultipleBlocked: ProjectRiskRow[];
    projectBreakdown: ProjectRiskRow[];
    summary: {
      totalDependencies: number;
      activeBlockingLinks: number;
      blockedTaskCount: number;
      overduePrerequisiteCount: number;
      downstreamAffectedCount: number;
      multiBlockedProjectsCount: number;
    };
  };
}

export interface ActivityLogRecord {
  id: string;
  actor_name: string;
  actor_role: string;
  action_type: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

export interface MeetingActionItem {
  task: string;
  owner: string;
  priority: string;
  deadline: string;
}

export interface MeetingAnalysisResult {
  id?: string | null;
  title: string;
  sourceType?: string;
  fileName?: string | null;
  focusLens?: string;
  provider: string;
  executiveSummary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItem[];
  risksAndBlockers: string[];
  participants: string[];
  followUpQuestions: string[];
  sentiment: string;
  createdBy?: string;
  createdAt?: string;
}

export interface PublicMeetingSample {
  id: string;
  title: string;
  focusLens: string;
  content: string;
}

export type ScenarioType =
  | 'employee_unavailability'
  | 'task_reassignment'
  | 'deadline_change'
  | 'new_task'
  | 'priority_change';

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

export interface SimulationEmployeeImpact {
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
  employeeImpacts: SimulationEmployeeImpact[];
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

export interface SavedSimulationScenario {
  id: string;
  name: string;
  scenarioType: ScenarioType;
  description: string;
  createdBy: string;
  createdByRole: UserRole;
  status: 'saved' | 'applied';
  appliedBy: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  targetProject: string;
  parameters: SimulationInput | null;
}

export interface ScenarioComparisonRow {
  id: string;
  name: string;
  scenarioType: ScenarioType;
  status: string;
  createdBy: string;
  summary: string;
  baselineHours: number;
  proposedHours: number;
  hoursDelta: number;
  utilizationBeforePct: number;
  utilizationAfterPct: number;
  maxEmployeeUtilizationPct: number;
  overloadedEmployeesAfter: number;
  affectedTasksCount: number;
  dependencyImpactCount: number;
  deadlineConflictsCount: number;
  projectedSlipDays: number;
  warnings: string[];
}

export interface WorkspaceChatMessage {
  role: 'user' | 'assistant';
  content: string;
  citedEntities?: string[];
  recommendedActions?: string[];
  provider?: string;
}

export type NavTab =
  | 'meeting-intelligence'
  | 'ceo-brief'
  | 'workspace-ai'
  | 'decisions'
  | 'dependencies'
  | 'simulator'
  | 'timeline'
  | 'team-access';
