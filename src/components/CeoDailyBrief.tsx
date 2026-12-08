import React, { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { AuthUser, DashboardOverview, TaskRecord } from '../types.ts';

interface CeoDailyBriefProps {
  overview: DashboardOverview | null;
  loading: boolean;
  user: AuthUser;
  onRefresh: () => void;
}

export const CeoDailyBrief: React.FC<CeoDailyBriefProps> = ({
  overview,
  loading,
  user,
  onRefresh,
}) => {
  const [selectedProject, setSelectedProject] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'priority' | 'overdue' | 'approval' | 'at-risk'>(
    'priority'
  );
  const [search, setSearch] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  const canMutate = user.role === 'CEO' || user.role === 'ADMIN';

  const filteredTasks = useMemo(() => {
    if (!overview) return [];
    return overview.priorityActions.filter((t) => {
      if (selectedProject !== 'all' && t.project !== selectedProject) return false;
      if (statusFilter === 'overdue' && t.status !== 'overdue') return false;
      if (statusFilter === 'at-risk' && t.status !== 'at-risk') return false;
      if (statusFilter === 'approval' && t.approval_status !== 'pending') return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          t.id.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.owner.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview, selectedProject, statusFilter, search]);

  const handleTaskAction = async (
    taskId: string,
    payload: { owner?: string; status?: string; approval_status?: string }
  ) => {
    setBusyTaskId(taskId);
    setFeedback('');
    try {
      await apiFetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to update task.');
    } finally {
      setBusyTaskId(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
      </div>
    );
  }

  if (!overview) return null;

  const { kpis, projects, workloads } = overview;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-[#2A3040] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            Naiku Technologies · {kpis.totalTasks} Active Deliverables · {kpis.totalPlannedHours} Planned Hours
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            CEO Daily Operations Brief
          </h1>
        </div>
        <div className="text-xs text-[#949BA8]">
          Signed in as <span className="text-[#E2E2EA] font-medium">{user.name}</span> ({user.role})
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
          <p className="text-xs text-[#949BA8]">Overdue Deliverables</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-red-400 tabular-nums">
            {kpis.overdueTasks}
          </p>
          <p className="mt-1 text-xs text-[#949BA8]">Immediate escalation required</p>
        </div>
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
          <p className="text-xs text-[#949BA8]">CEO Approvals Waiting</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#ADC6FF] tabular-nums">
            {kpis.pendingApprovals}
          </p>
          <p className="mt-1 text-xs text-[#949BA8]">
            {kpis.pendingDecisions} open executive decisions
          </p>
        </div>
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
          <p className="text-xs text-[#949BA8]">At-Risk Watchlist</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-amber-400 tabular-nums">
            {kpis.atRiskTasks}
          </p>
          <p className="mt-1 text-xs text-[#949BA8]">{kpis.onTrackTasks} tasks on track</p>
        </div>
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
          <p className="text-xs text-[#949BA8]">Capacity & OOO Alerts</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-[#E2E2EA] tabular-nums">
            {kpis.overloadedCount} / {kpis.oooCount}
          </p>
          <p className="mt-1 text-xs text-[#949BA8]">Overloaded · Out of office</p>
        </div>
      </div>

      {/* Initiative Health Matrix */}
      <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-base font-semibold text-[#E2E2EA]">
            Initiative Portfolio Health ({projects.length} Programs)
          </h2>
          {selectedProject !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedProject('all')}
              className="text-xs text-[#ADC6FF] hover:underline"
            >
              Show All Projects
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {projects.map((p) => {
            const active = selectedProject === p.project;
            return (
              <button
                key={p.project}
                type="button"
                onClick={() => setSelectedProject(active ? 'all' : p.project)}
                className={`rounded-md border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-[#ADC6FF] bg-[#ADC6FF]/10'
                    : 'border-[#2A3040] bg-[#111319] hover:border-[#3A4258]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#E2E2EA]">{p.project}</span>
                  <span className="font-mono text-xs text-[#949BA8] tabular-nums">
                    {p.totalHours}h
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs font-mono tabular-nums">
                  <span className="text-red-400">{p.overdue} late</span>
                  <span className="text-[#949BA8]">·</span>
                  <span className="text-amber-400">{p.atRisk} risk</span>
                </div>
                <div className="mt-1 text-xs text-[#949BA8]">
                  {p.approvalsPending > 0 ? `${p.approvalsPending} approval waiting` : 'No pending sign-off'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Priority Queue & Sign-Off Table */}
      <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="tablist"
            aria-label="Filter priority deliverables"
            className="flex flex-wrap items-center gap-1 rounded-md bg-[#111319] p-1 border border-[#2A3040]"
          >
            {(
              [
                ['priority', 'All Priority'],
                ['overdue', 'Overdue'],
                ['approval', 'Pending Approvals'],
                ['at-risk', 'At Risk'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={statusFilter === key}
                onClick={() => setStatusFilter(key)}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === key
                    ? 'bg-[#ADC6FF] text-[#081B3A]'
                    : 'text-[#949BA8] hover:text-[#E2E2EA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#949BA8]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter tasks by ID, title, or owner"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter task ID, title, or owner..."
              className="w-full rounded-md border border-[#2A3040] bg-[#111319] pl-9 pr-3 py-2 text-xs text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
            />
          </div>
        </div>

        {feedback && (
          <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {feedback}
          </div>
        )}

        {filteredTasks.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#949BA8]">
            No priority tasks match the active filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
                  <th scope="col" className="py-2.5 pr-3 font-medium">ID</th>
                  <th scope="col" className="py-2.5 pr-3 font-medium">Deliverable & Risk</th>
                  <th scope="col" className="py-2.5 pr-3 font-medium">Owner</th>
                  <th scope="col" className="py-2.5 pr-3 font-medium">State</th>
                  <th scope="col" className="py-2.5 pr-3 font-medium text-right">Due / Est.</th>
                  <th scope="col" className="py-2.5 pl-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A3040]/60">
                {filteredTasks.map((task: TaskRecord) => (
                  <tr key={task.id} className="hover:bg-[#1E222E]/50">
                    <td className="py-3 pr-3 font-mono text-xs text-[#ADC6FF] tabular-nums whitespace-nowrap align-top">
                      {task.id}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <p className="font-medium text-[#E2E2EA]">{task.title}</p>
                      {(task.risk || task.approval_impact) && (
                        <p className="mt-0.5 text-xs text-[#949BA8]">
                          {[task.risk, task.approval_impact].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top whitespace-nowrap">
                      {canMutate ? (
                        <select
                          aria-label={`Reassign owner for ${task.id}`}
                          value={task.owner}
                          disabled={busyTaskId === task.id}
                          onChange={(e) => handleTaskAction(task.id, { owner: e.target.value })}
                          className="rounded border border-[#2A3040] bg-[#111319] px-2 py-1 text-xs text-[#E2E2EA] focus:border-[#ADC6FF] focus:outline-none"
                        >
                          {workloads.map((w) => (
                            <option key={w.id} value={w.name}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs text-[#E2E2EA]">{task.owner}</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top whitespace-nowrap text-xs">
                      <span
                        className={
                          task.status === 'overdue'
                            ? 'text-red-400 font-medium'
                            : task.status === 'at-risk'
                              ? 'text-amber-400 font-medium'
                              : 'text-emerald-400 font-medium'
                        }
                      >
                        {task.status === 'overdue'
                          ? 'Overdue'
                          : task.status === 'at-risk'
                            ? 'At Risk'
                            : 'On Track'}
                      </span>
                      {task.approval_status === 'pending' && (
                        <span className="block text-[#ADC6FF] mt-0.5">Approval Pending</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-xs text-[#949BA8] tabular-nums whitespace-nowrap align-top">
                      {task.due} · {task.hours}h
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap align-top">
                      {task.approval_status === 'pending' && canMutate ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() =>
                              handleTaskAction(task.id, {
                                approval_status: 'approved',
                                status: 'on-track',
                              })
                            }
                            className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 transition-colors"
                          >
                            <Check className="h-3 w-3" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            aria-label={`Reject ${task.id}`}
                            onClick={() =>
                              handleTaskAction(task.id, { approval_status: 'rejected' })
                            }
                            className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-1 text-xs font-medium text-red-300 hover:bg-red-500/25 transition-colors"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      ) : task.status === 'overdue' && canMutate ? (
                        <button
                          type="button"
                          disabled={busyTaskId === task.id}
                          onClick={() => handleTaskAction(task.id, { status: 'on-track' })}
                          className="rounded border border-[#2A3040] px-2.5 py-1 text-xs text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors"
                        >
                          Mark Resolved
                        </button>
                      ) : (
                        <span className="text-xs text-[#949BA8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
