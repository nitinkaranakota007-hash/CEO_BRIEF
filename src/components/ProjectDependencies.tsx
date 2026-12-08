import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Edit3,
  GitBranch,
  Link2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import type {
  AuthUser,
  DependencyOverviewResponse,
  DependencyRecord,
  EnrichedDependencyTask,
} from '../types.ts';

interface ProjectDependenciesProps {
  user: AuthUser;
  onDataChanged?: () => void;
}

const NODE_W = 224;
const NODE_H = 84;
const COL_GAP = 86;
const ROW_GAP = 24;
const PAD_X = 24;
const PAD_Y = 24;

export const ProjectDependencyTracker: React.FC<ProjectDependenciesProps> = ({
  user,
  onDataChanged,
}) => {
  const [data, setData] = useState<DependencyOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Form state (create / edit)
  const [editingDepId, setEditingDepId] = useState<string | null>(null);
  const [predecessorId, setPredecessorId] = useState('TSK-001');
  const [successorId, setSuccessorId] = useState('TSK-012');
  const [dependencyType] = useState('Finish-to-Start');
  const [impactNote, setImpactNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Filters & view state
  const [viewMode, setViewMode] = useState<'graph' | 'table' | 'risks'>('graph');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [stateFilter, setStateFilter] = useState<
    'connected' | 'blocked' | 'overdue-blocker' | 'at-risk' | 'completed' | 'all'
  >('connected');
  const [search, setSearch] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<DependencyOverviewResponse>('/api/dependencies');
      setData(res);
      setSelectedTaskId((prev) => {
        if (prev && res.tasks.some((t) => t.id === prev)) return prev;
        const firstBlocked = res.tasks.find((t) => t.isBlocked);
        if (firstBlocked) return firstBlocked.id;
        const firstDep = res.dependencies[0];
        return firstDep ? firstDep.predecessor_task_id : res.tasks[0]?.id || null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dependencies.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const tasksById = useMemo(() => {
    const map = new Map<string, EnrichedDependencyTask>();
    for (const t of data?.tasks || []) {
      map.set(t.id, t);
    }
    return map;
  }, [data?.tasks]);

  const projectNames = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.tasks.map((t) => t.project))).sort();
  }, [data]);

  const filteredTasks = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.tasks.filter((t) => {
      if (projectFilter !== 'all' && t.project !== projectFilter) return false;
      if (stateFilter === 'connected' && t.predecessorIds.length === 0 && t.successorIds.length === 0) {
        return false;
      }
      if (stateFilter === 'blocked' && !t.isBlocked) return false;
      if (stateFilter === 'overdue-blocker' && !(t.status === 'overdue' && t.successorIds.length > 0)) {
        return false;
      }
      if (stateFilter === 'at-risk' && t.status !== 'at-risk') return false;
      if (stateFilter === 'completed' && t.status !== 'completed') return false;
      if (q) {
        return (
          t.id.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.owner.toLowerCase().includes(q) ||
          t.project.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, projectFilter, stateFilter, search]);

  const filteredDependencies = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.dependencies.filter((d) => {
      if (
        projectFilter !== 'all' &&
        d.blocker_project !== projectFilter &&
        d.blocked_project !== projectFilter
      ) {
        return false;
      }
      if (q) {
        return (
          d.id.toLowerCase().includes(q) ||
          d.blocker_task_id.toLowerCase().includes(q) ||
          d.blocked_task_id.toLowerCase().includes(q) ||
          d.blocker_title.toLowerCase().includes(q) ||
          d.blocked_title.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, projectFilter, search]);

  // Compute topological graph layout for visible tasks
  const graphLayout = useMemo(() => {
    const visibleIds = new Set(filteredTasks.map((t) => t.id));
    const visibleEdges = (data?.dependencies || []).filter(
      (d) => visibleIds.has(d.blocker_task_id) && visibleIds.has(d.blocked_task_id)
    );

    const inDegree = new Map<string, number>();
    const outEdges = new Map<string, string[]>();
    for (const t of filteredTasks) {
      inDegree.set(t.id, 0);
      outEdges.set(t.id, []);
    }
    for (const e of visibleEdges) {
      outEdges.get(e.blocker_task_id)?.push(e.blocked_task_id);
      inDegree.set(e.blocked_task_id, (inDegree.get(e.blocked_task_id) || 0) + 1);
    }

    const layerMap = new Map<string, number>();
    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) {
        layerMap.set(id, 0);
        queue.push(id);
      }
    }

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currLayer = layerMap.get(curr) || 0;
      for (const nxt of outEdges.get(curr) || []) {
        layerMap.set(nxt, Math.max(layerMap.get(nxt) || 0, currLayer + 1));
        const nextDeg = (inDegree.get(nxt) || 1) - 1;
        inDegree.set(nxt, nextDeg);
        if (nextDeg <= 0) queue.push(nxt);
      }
    }

    // Group into columns by layer, capped reasonably at 48 visible graph nodes for clarity
    const cappedTasks = filteredTasks.slice(0, 48);
    const cappedSet = new Set(cappedTasks.map((t) => t.id));
    const columns = new Map<number, EnrichedDependencyTask[]>();
    for (const t of cappedTasks) {
      const col = layerMap.get(t.id) || 0;
      const list = columns.get(col) || [];
      list.push(t);
      columns.set(col, list);
    }

    const sortedColIndices = Array.from(columns.keys()).sort((a, b) => a - b);
    const positions = new Map<string, { x: number; y: number }>();
    let maxRows = 1;

    sortedColIndices.forEach((colIdx, displayCol) => {
      const colTasks = columns.get(colIdx) || [];
      // Sort within column by project then priority for clean visual grouping
      colTasks.sort((a, b) => a.project.localeCompare(b.project) || a.priority - b.priority);
      maxRows = Math.max(maxRows, colTasks.length);
      colTasks.forEach((t, rowIdx) => {
        positions.set(t.id, {
          x: PAD_X + displayCol * (NODE_W + COL_GAP),
          y: PAD_Y + rowIdx * (NODE_H + ROW_GAP),
        });
      });
    });

    const edges = visibleEdges.filter(
      (e) => cappedSet.has(e.blocker_task_id) && cappedSet.has(e.blocked_task_id)
    );

    const width = Math.max(640, PAD_X * 2 + Math.max(1, sortedColIndices.length) * (NODE_W + COL_GAP) - COL_GAP);
    const height = Math.max(260, PAD_Y * 2 + maxRows * (NODE_H + ROW_GAP) - ROW_GAP);

    return { nodes: cappedTasks, edges, positions, width, height, truncated: filteredTasks.length > 48 };
  }, [filteredTasks, data?.dependencies]);

  const selectedTask = selectedTaskId ? tasksById.get(selectedTaskId) || null : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      if (editingDepId) {
        await apiFetch(`/api/dependencies/${editingDepId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            predecessor_task_id: predecessorId,
            successor_task_id: successorId,
            dependency_type: dependencyType,
            impact_note: impactNote,
          }),
        });
        setSuccessMsg(`Updated dependency ${editingDepId} (${predecessorId} -> ${successorId}).`);
        setEditingDepId(null);
      } else {
        const res = await apiFetch<{ id: string }>('/api/dependencies', {
          method: 'POST',
          body: JSON.stringify({
            predecessor_task_id: predecessorId,
            successor_task_id: successorId,
            dependency_type: dependencyType,
            impact_note: impactNote,
          }),
        });
        setSuccessMsg(`Created Finish-to-Start dependency ${res.id} (${predecessorId} -> ${successorId}).`);
      }
      setImpactNote('');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save dependency.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditStart = (dep: DependencyRecord) => {
    setError('');
    setSuccessMsg('');
    setEditingDepId(dep.id);
    setPredecessorId(dep.blocker_task_id);
    setSuccessorId(dep.blocked_task_id);
    setImpactNote(dep.impact_note);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleRemove = async (id: string) => {
    setError('');
    setSuccessMsg('');
    try {
      await apiFetch(`/api/dependencies/${id}`, { method: 'DELETE' });
      if (editingDepId === id) {
        setEditingDepId(null);
        setImpactNote('');
      }
      setSuccessMsg(`Removed dependency ${id}.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove dependency.');
    }
  };

  const handleTaskStatusUpdate = async (
    taskId: string,
    status: 'completed' | 'on-track' | 'at-risk' | 'overdue'
  ) => {
    setBusyTaskId(taskId);
    setError('');
    setSuccessMsg('');
    try {
      await apiFetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setSuccessMsg(
        status === 'completed'
          ? `${taskId} marked completed. Dependent tasks recalculated dynamically.`
          : `${taskId} updated to ${status}.`
      );
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update task status.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const getStateColors = (task: EnrichedDependencyTask) => {
    if (task.status === 'completed') {
      return {
        border: 'border-emerald-500/50',
        labelClass: 'text-emerald-400',
        labelText: 'Completed',
      };
    }
    if (task.isBlocked) {
      return {
        border: task.status === 'overdue' ? 'border-red-500/70' : 'border-[#ADC6FF]/70',
        labelClass: 'text-[#ADC6FF]',
        labelText: `Blocked (${task.incompletePredecessorIds.length})`,
      };
    }
    if (task.status === 'overdue') {
      return {
        border: 'border-red-500/60',
        labelClass: 'text-red-400',
        labelText: 'Overdue',
      };
    }
    if (task.status === 'at-risk') {
      return {
        border: 'border-amber-500/60',
        labelClass: 'text-amber-400',
        labelText: 'At Risk',
      };
    }
    return {
      border: 'border-[#2A3040]',
      labelClass: 'text-emerald-300',
      labelText: 'On Track',
    };
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
      </div>
    );
  }

  const risks = data?.risks;
  const allTasks = data?.tasks || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            {risks?.scope === 'organization-wide'
              ? 'Organization-Wide Critical Path (CEO View)'
              : `Operational Dependencies (${user.department} Scope · Admin View)`}{' '}
            · {data?.dependencies.length || 0} Finish-to-Start Links
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Project Dependency Tracker
          </h1>
          <p className="mt-1 text-sm text-[#949BA8]">
            Connect predecessor and successor deliverables, prevent circular chains, and trace downstream delays when prerequisites slip or complete.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Dependency tracker views"
          className="flex items-center gap-1 rounded-md border border-[#2A3040] bg-[#181B24] p-1 w-fit shrink-0"
        >
          {(
            [
              ['graph', 'Dependency Graph'],
              ['table', `Links (${filteredDependencies.length})`],
              ['risks', `Project Risks (${risks?.summary.multiBlockedProjectsCount || 0} Critical)`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={viewMode === key}
              onClick={() => setViewMode(key)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === key
                  ? 'bg-[#ADC6FF] text-[#081B3A]'
                  : 'text-[#949BA8] hover:text-[#E2E2EA]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 4-Column Risk Summary */}
      {risks && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
            <p className="text-xs text-[#949BA8]">Blocked Tasks (Dynamic)</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-[#ADC6FF] tabular-nums">
              {risks.summary.blockedTaskCount}
            </p>
            <p className="mt-1 text-xs text-[#949BA8]">
              Waiting on incomplete prerequisites
            </p>
          </div>
          <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
            <p className="text-xs text-[#949BA8]">Overdue Prerequisites</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-red-400 tabular-nums">
              {risks.summary.overduePrerequisiteCount}
            </p>
            <p className="mt-1 text-xs text-[#949BA8]">
              Late upstream blockers with dependents
            </p>
          </div>
          <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
            <p className="text-xs text-[#949BA8]">Downstream Affected</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-amber-400 tabular-nums">
              {risks.summary.downstreamAffectedCount}
            </p>
            <p className="mt-1 text-xs text-[#949BA8]">
              Tasks exposed to upstream slippage
            </p>
          </div>
          <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
            <p className="text-xs text-[#949BA8]">Multi-Blocked Projects</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-[#E2E2EA] tabular-nums">
              {risks.summary.multiBlockedProjectsCount}
            </p>
            <p className="mt-1 text-xs text-[#949BA8] truncate">
              {risks.projectsWithMultipleBlocked.length > 0
                ? risks.projectsWithMultipleBlocked.map((p) => p.project).join(', ')
                : 'No project with 2+ blocked tasks'}
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error message"
            onClick={() => setError('')}
            className="text-red-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300"
        >
          <span>{successMsg}</span>
          <button
            type="button"
            aria-label="Dismiss success message"
            onClick={() => setSuccessMsg('')}
            className="text-emerald-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Create / Edit Dependency Form */}
      {allTasks.length > 0 && (
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#ADC6FF]" />
              <h2 className="text-sm font-semibold text-[#E2E2EA]">
                {editingDepId
                  ? `Edit Dependency ${editingDepId}`
                  : 'Create Finish-to-Start Task Dependency'}
              </h2>
            </div>
            {editingDepId && (
              <button
                type="button"
                onClick={() => {
                  setEditingDepId(null);
                  setImpactNote('');
                }}
                className="text-xs text-[#949BA8] hover:text-[#E2E2EA]"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <label htmlFor="dep-predecessor" className="block text-xs text-[#949BA8] mb-1">
                Predecessor Task (Must Complete First)
              </label>
              <select
                id="dep-predecessor"
                value={predecessorId}
                onChange={(e) => setPredecessorId(e.target.value)}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
              >
                {allTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id} ({t.project} · {t.status}) — {t.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-4">
              <label htmlFor="dep-successor" className="block text-xs text-[#949BA8] mb-1">
                Successor Task (Dependent / Blocked)
              </label>
              <select
                id="dep-successor"
                value={successorId}
                onChange={(e) => setSuccessorId(e.target.value)}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
              >
                {allTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id} ({t.project} · {t.status}) — {t.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="dep-type" className="block text-xs text-[#949BA8] mb-1">Dependency Type</label>
              <input
                id="dep-type"
                type="text"
                readOnly
                value={dependencyType}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#ADC6FF] font-medium"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-md bg-[#ADC6FF] px-3 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-50 whitespace-nowrap"
              >
                {submitting ? 'Saving...' : editingDepId ? 'Save Changes' : 'Link Tasks'}
              </button>
            </div>
            <div className="md:col-span-12">
              <label htmlFor="dep-impact-note" className="sr-only">Dependency note</label>
              <input
                id="dep-impact-note"
                type="text"
                value={impactNote}
                onChange={(e) => setImpactNote(e.target.value)}
                placeholder="Dependency note (e.g., Frontend build requires approved API contract)"
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] placeholder-[#848C9B]"
              />
            </div>
          </div>
        </form>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter dependencies by project"
            className="rounded-md border border-[#2A3040] bg-[#181B24] px-3 py-1.5 text-xs text-[#E2E2EA]"
          >
            <option value="all">All Initiatives ({allTasks.length} tasks)</option>
            {projectNames.map((proj) => {
              const pRisk = risks?.projectBreakdown.find((p) => p.project === proj);
              return (
                <option key={proj} value={proj}>
                  {proj}
                  {pRisk && pRisk.blockedCount > 0 ? ` (${pRisk.blockedCount} blocked)` : ''}
                </option>
              );
            })}
          </select>

          <div
            role="tablist"
            aria-label="Filter dependency nodes by status"
            className="flex flex-wrap items-center gap-1 rounded-md border border-[#2A3040] bg-[#181B24] p-1"
          >
            {(
              [
                ['connected', 'Connected Graph'],
                ['blocked', 'Blocked'],
                ['overdue-blocker', 'Overdue Prereqs'],
                ['at-risk', 'At Risk'],
                ['completed', 'Completed'],
                ['all', 'All Tasks'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={stateFilter === k}
                onClick={() => setStateFilter(k)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  stateFilter === k
                    ? 'bg-[#ADC6FF] text-[#081B3A]'
                    : 'text-[#949BA8] hover:text-[#E2E2EA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-[#949BA8]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search dependency tasks by ID, title, or owner"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search task ID, title, or owner..."
            className="w-full rounded-md border border-[#2A3040] bg-[#181B24] pl-8 pr-3 py-1.5 text-xs text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
          />
        </div>
      </div>

      {/* Main Content Area by View Mode */}
      {viewMode === 'graph' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
          {/* Interactive Dependency Graph */}
          <div className="xl:col-span-8 rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A3040] pb-3">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#ADC6FF]" />
                <h2 className="text-sm font-semibold text-[#E2E2EA]">
                  Interactive Dependency Graph ({graphLayout.nodes.length} nodes · {graphLayout.edges.length} edges)
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#949BA8]">
                <span className="text-[#ADC6FF]">Blocked</span>
                <span aria-hidden="true">·</span>
                <span className="text-red-400">Overdue</span>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400">At Risk</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400">Completed</span>
              </div>
            </div>

            {graphLayout.truncated && (
              <p className="text-xs text-amber-300">
                Showing first 48 matching tasks. Filter by project or search to inspect specific deliverables.
              </p>
            )}

            {graphLayout.nodes.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#949BA8]">
                No tasks match the current project or state filter.
              </div>
            ) : (
              <div
                role="region"
                aria-label={`Interactive project dependency graph showing ${graphLayout.nodes.length} tasks and ${graphLayout.edges.length} Finish-to-Start edges`}
                className="overflow-auto rounded-md border border-[#2A3040] bg-[#111319]"
              >
                <div
                  className="relative"
                  style={{ width: graphLayout.width, height: graphLayout.height }}
                >
                  <svg
                    width={graphLayout.width}
                    height={graphLayout.height}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                  >
                    <defs>
                      <marker
                        id="arrow-active"
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill="#F87171" />
                      </marker>
                      <marker
                        id="arrow-watch"
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill="#ADC6FF" />
                      </marker>
                      <marker
                        id="arrow-done"
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill="#34D399" />
                      </marker>
                    </defs>
                    {graphLayout.edges.map((edge) => {
                      const fromPos = graphLayout.positions.get(edge.blocker_task_id);
                      const toPos = graphLayout.positions.get(edge.blocked_task_id);
                      if (!fromPos || !toPos) return null;
                      const x1 = fromPos.x + NODE_W;
                      const y1 = fromPos.y + NODE_H / 2;
                      const x2 = toPos.x;
                      const y2 = toPos.y + NODE_H / 2;
                      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
                      const dPath = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                      const pred = tasksById.get(edge.blocker_task_id);
                      const isDone = pred?.status === 'completed';
                      const isOverdue = pred?.status === 'overdue';
                      const isHighlighted =
                        selectedTaskId === edge.blocker_task_id ||
                        selectedTaskId === edge.blocked_task_id;

                      const stroke = isDone
                        ? '#34D399'
                        : isOverdue
                          ? '#F87171'
                          : '#ADC6FF';
                      const marker = isDone
                        ? 'url(#arrow-done)'
                        : isOverdue
                          ? 'url(#arrow-active)'
                          : 'url(#arrow-watch)';

                      return (
                        <path
                          key={edge.id}
                          d={dPath}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isHighlighted ? 2.5 : 1.5}
                          strokeDasharray={isDone ? '5 4' : undefined}
                          opacity={selectedTaskId && !isHighlighted ? 0.35 : 0.9}
                          markerEnd={marker}
                        />
                      );
                    })}
                  </svg>

                  {graphLayout.nodes.map((task) => {
                    const pos = graphLayout.positions.get(task.id);
                    if (!pos) return null;
                    const colors = getStateColors(task);
                    const isSelected = selectedTaskId === task.id;
                    return (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => setSelectedTaskId(task.id)}
                        style={{
                          left: pos.x,
                          top: pos.y,
                          width: NODE_W,
                          height: NODE_H,
                        }}
                        className={`absolute rounded-md border bg-[#181B24] p-2.5 text-left transition-all flex flex-col justify-between ${
                          isSelected
                            ? 'border-[#ADC6FF] ring-1 ring-[#ADC6FF]'
                            : `${colors.border} hover:border-[#ADC6FF]/80`
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="font-mono font-semibold text-[#E2E2EA] tabular-nums">
                            {task.id} · {task.project}
                          </span>
                          <span className={`font-medium ${colors.labelClass}`}>
                            {colors.labelText}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-[#E2E2EA] line-clamp-2 leading-snug">
                          {task.title}
                        </p>
                        <div className="flex items-center justify-between text-[11px] text-[#949BA8] font-mono tabular-nums">
                          <span className="truncate max-w-[130px]">{task.owner}</span>
                          <span>{task.due}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Task Details Panel */}
          <div className="xl:col-span-4 rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#E2E2EA] border-b border-[#2A3040] pb-3">
              Task Dependency Details
            </h2>

            {!selectedTask ? (
              <p className="text-xs text-[#949BA8] py-8 text-center">
                Select any task node in the dependency graph to inspect prerequisites, downstream tasks, and risk status.
              </p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#949BA8] mb-1">
                    <span className="font-mono text-[#ADC6FF] font-semibold">{selectedTask.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedTask.project}</span>
                    <span aria-hidden="true">·</span>
                    <span>Due {selectedTask.due}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selectedTask.hours}h</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#E2E2EA]">{selectedTask.title}</h3>
                  <p className="mt-1 text-xs text-[#949BA8]">
                    Owner: <span className="text-[#E2E2EA]">{selectedTask.owner}</span> · Priority{' '}
                    <span className="font-mono text-[#E2E2EA] tabular-nums">P{selectedTask.priority}</span>
                  </p>
                </div>

                {/* Actual vs Calculated Blocked State */}
                <div className="rounded-md border border-[#2A3040] bg-[#111319] p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#949BA8]">Actual Task Status</span>
                    <span className="font-mono font-semibold text-[#E2E2EA] uppercase">
                      {selectedTask.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#949BA8]">Calculated Dependency State</span>
                    <span
                      className={`font-semibold ${
                        selectedTask.status === 'completed'
                          ? 'text-emerald-400'
                          : selectedTask.isBlocked
                            ? 'text-[#ADC6FF]'
                            : 'text-emerald-300'
                      }`}
                    >
                      {selectedTask.status === 'completed'
                        ? 'Completed'
                        : selectedTask.isBlocked
                          ? `Blocked by ${selectedTask.incompletePredecessorIds.length} prerequisite(s)`
                          : 'Unblocked'}
                    </span>
                  </div>
                </div>

                {/* Task Completion Action */}
                <div className="flex flex-wrap gap-2">
                  {selectedTask.status !== 'completed' ? (
                    <button
                      type="button"
                      disabled={busyTaskId === selectedTask.id}
                      onClick={() => handleTaskStatusUpdate(selectedTask.id, 'completed')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Prerequisite Completed
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyTaskId === selectedTask.id}
                      onClick={() => handleTaskStatusUpdate(selectedTask.id, 'on-track')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#2A3040] px-3 py-1.5 text-xs text-[#E2E2EA] hover:border-[#ADC6FF]"
                    >
                      Reopen as On Track
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPredecessorId(selectedTask.id);
                      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className="rounded-md border border-[#2A3040] px-3 py-1.5 text-xs text-[#949BA8] hover:border-[#ADC6FF] hover:text-[#E2E2EA]"
                  >
                    Use as Predecessor
                  </button>
                </div>

                {/* Predecessors */}
                <div>
                  <h4 className="text-xs font-semibold text-[#E2E2EA] mb-2">
                    Prerequisites ({selectedTask.predecessorIds.length})
                  </h4>
                  {selectedTask.predecessorIds.length === 0 ? (
                    <p className="text-xs text-[#949BA8]">No upstream prerequisites.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedTask.predecessorIds.map((pid) => {
                        const pred = tasksById.get(pid);
                        if (!pred) return null;
                        return (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => setSelectedTaskId(pid)}
                            className="w-full rounded border border-[#2A3040] bg-[#111319] p-2.5 text-left hover:border-[#ADC6FF] transition-colors"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-mono text-[#ADC6FF]">{pred.id}</span>
                              <span
                                className={
                                  pred.status === 'completed'
                                    ? 'text-emerald-400'
                                    : pred.status === 'overdue'
                                      ? 'text-red-400'
                                      : 'text-amber-400'
                                }
                              >
                                {pred.status}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#E2E2EA] truncate">{pred.title}</p>
                            <p className="text-[11px] text-[#949BA8]">
                              {pred.owner} · Due {pred.due}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Successors */}
                <div>
                  <h4 className="text-xs font-semibold text-[#E2E2EA] mb-2">
                    Downstream Successors ({selectedTask.successorIds.length})
                  </h4>
                  {selectedTask.successorIds.length === 0 ? (
                    <p className="text-xs text-[#949BA8]">No downstream tasks depend on this item.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedTask.successorIds.map((sid) => {
                        const succ = tasksById.get(sid);
                        if (!succ) return null;
                        return (
                          <button
                            key={sid}
                            type="button"
                            onClick={() => setSelectedTaskId(sid)}
                            className="w-full rounded border border-[#2A3040] bg-[#111319] p-2.5 text-left hover:border-[#ADC6FF] transition-colors"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-mono text-[#ADC6FF]">{succ.id}</span>
                              <span className="text-[#949BA8]">
                                {succ.isBlocked ? 'Blocked' : succ.status}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#E2E2EA] truncate">{succ.title}</p>
                            <p className="text-[11px] text-[#949BA8]">
                              {succ.owner} · Due {succ.due}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dependency Table View */}
      {viewMode === 'table' && (
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] overflow-x-auto">
          {filteredDependencies.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#949BA8]">
              No dependency links match the active filters.
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
                  <th scope="col" className="px-4 py-3 font-medium">ID & Meta</th>
                  <th scope="col" className="px-4 py-3 font-medium">Predecessor Task</th>
                  <th scope="col" className="px-4 py-3 font-medium">Successor Task</th>
                  <th scope="col" className="px-4 py-3 font-medium">Type & Rationale</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A3040]/70">
                {filteredDependencies.map((d) => {
                  const succTask = tasksById.get(d.blocked_task_id);
                  return (
                    <tr key={d.id} className="hover:bg-[#1E222E]/50">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <p className="font-mono text-xs text-[#ADC6FF] tabular-nums">{d.id}</p>
                        <p className="mt-0.5 text-[11px] text-[#949BA8]">By {d.created_by}</p>
                        <p className="text-[11px] font-mono text-[#949BA8] tabular-nums">
                          {d.created_at.slice(0, 10)}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTaskId(d.blocker_task_id);
                              setViewMode('graph');
                            }}
                            className="font-mono text-[#E2E2EA] hover:text-[#ADC6FF] underline-offset-2 hover:underline"
                          >
                            {d.blocker_task_id}
                          </button>
                          <span aria-hidden="true" className="text-[#949BA8]">·</span>
                          <span
                            className={
                              d.blocker_status === 'completed'
                                ? 'text-emerald-400 font-medium'
                                : d.blocker_status === 'overdue'
                                  ? 'text-red-400 font-medium'
                                  : d.blocker_status === 'at-risk'
                                    ? 'text-amber-400 font-medium'
                                    : 'text-[#ADC6FF] font-medium'
                            }
                          >
                            {d.blocker_status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-sm font-medium text-[#E2E2EA]">{d.blocker_title}</p>
                        <p className="text-xs text-[#949BA8]">
                          {d.blocker_project} · {d.blocker_owner} · Due {d.blocker_due}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-2 text-xs">
                          <ArrowRight className="h-3.5 w-3.5 text-[#949BA8]" />
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTaskId(d.blocked_task_id);
                              setViewMode('graph');
                            }}
                            className="font-mono text-[#E2E2EA] hover:text-[#ADC6FF] underline-offset-2 hover:underline"
                          >
                            {d.blocked_task_id}
                          </button>
                          <span aria-hidden="true" className="text-[#949BA8]">·</span>
                          <span className={succTask?.isBlocked ? 'text-[#ADC6FF] font-medium' : 'text-emerald-400'}>
                            {succTask?.isBlocked ? 'Blocked' : d.blocked_status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-sm text-[#E2E2EA]">{d.blocked_title}</p>
                        <p className="text-xs text-[#949BA8]">
                          {d.blocked_project} · {d.blocked_owner} · Due {d.blocked_due}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top max-w-xs">
                        <p className="text-xs font-semibold text-[#ADC6FF]">{d.dependency_type}</p>
                        <p className="mt-0.5 text-xs text-[#949BA8] leading-relaxed">{d.impact_note}</p>
                      </td>
                      <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {d.can_edit && (
                            <button
                              type="button"
                              onClick={() => handleEditStart(d)}
                              className="rounded p-1.5 text-[#949BA8] hover:bg-[#232836] hover:text-[#ADC6FF] transition-colors"
                              aria-label={`Edit ${d.id}`}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {d.can_delete && (
                            <button
                              type="button"
                              onClick={() => handleRemove(d.id)}
                              className="rounded p-1.5 text-[#949BA8] hover:bg-red-500/15 hover:text-red-300 transition-colors"
                              aria-label={`Remove ${d.id}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Project Risk Matrix View */}
      {viewMode === 'risks' && risks && (
        <div className="space-y-6">
          <div className="rounded-lg border border-[#2A3040] bg-[#181B24] overflow-x-auto">
            <div className="border-b border-[#2A3040] px-5 py-4">
              <h2 className="text-sm font-semibold text-[#E2E2EA]">
                Project Dependency Risk Breakdown ({risks.scope === 'organization-wide' ? 'All Initiatives' : `${risks.department} Initiatives`})
              </h2>
            </div>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
                  <th scope="col" className="px-4 py-3 font-medium">Project</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Blocked Tasks</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Overdue Prereqs</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Downstream Exposed</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Completed</th>
                  <th scope="col" className="px-4 py-3 font-medium">Risk Assessment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A3040]/60">
                {risks.projectBreakdown.map((proj) => (
                  <tr key={proj.project} className="hover:bg-[#1E222E]/50">
                    <td className="px-4 py-3 font-medium text-[#E2E2EA]">
                      <button
                        type="button"
                        onClick={() => {
                          setProjectFilter(proj.project);
                          setStateFilter('connected');
                          setViewMode('graph');
                        }}
                        className="hover:text-[#ADC6FF]"
                      >
                        {proj.project}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#ADC6FF]">
                      {proj.blockedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-red-400">
                      {proj.overduePrereqCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-400">
                      {proj.downstreamAffectedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-400">
                      {proj.completedCount}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={
                          proj.riskLevel === 'critical'
                            ? 'text-red-400 font-semibold'
                            : proj.riskLevel === 'elevated'
                              ? 'text-amber-400 font-medium'
                              : 'text-emerald-400'
                        }
                      >
                        {proj.hasMultipleBlocked
                          ? 'Multiple Blocked Tasks'
                          : proj.riskLevel.toUpperCase()}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <h3 className="text-sm font-semibold text-[#E2E2EA]">
                  Overdue Prerequisite Blockers ({risks.overduePrerequisites.length})
                </h3>
              </div>
              {risks.overduePrerequisites.length === 0 ? (
                <p className="text-xs text-[#949BA8]">No overdue prerequisites currently blocking dependents.</p>
              ) : (
                <div className="divide-y divide-[#2A3040]">
                  {risks.overduePrerequisites.map((p) => (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="text-[#E2E2EA] font-medium truncate">
                          <span className="font-mono text-red-400 mr-2">{p.id}</span>
                          {p.title}
                        </p>
                        <p className="text-[#949BA8]">
                          {p.project} · {p.owner} · Due {p.due}
                        </p>
                      </div>
                      <span className="font-mono text-amber-400 shrink-0 tabular-nums">
                        {p.downstreamAffectedCount} affected
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#E2E2EA]">
                Blocked Deliverables Queue ({risks.blockedTasks.length})
              </h3>
              {risks.blockedTasks.length === 0 ? (
                <p className="text-xs text-[#949BA8]">All prerequisite chains are currently clear.</p>
              ) : (
                <div className="divide-y divide-[#2A3040]">
                  {risks.blockedTasks.map((b) => (
                    <div key={b.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="text-[#E2E2EA] font-medium truncate">
                          <span className="font-mono text-[#ADC6FF] mr-2">{b.id}</span>
                          {b.title}
                        </p>
                        <p className="text-[#949BA8]">
                          Waiting on: {b.incompletePredecessorIds.join(', ')}
                        </p>
                      </div>
                      <span className="font-mono text-[#949BA8] shrink-0 tabular-nums">
                        {b.due}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
