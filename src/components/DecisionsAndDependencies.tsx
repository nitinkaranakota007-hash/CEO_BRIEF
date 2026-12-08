import React, { useEffect, useState } from 'react';
import { Check, Clock, Plus, Trash2, X } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { AuthUser, DecisionRecord } from '../types.ts';
export { ProjectDependencyTracker } from './ProjectDependencies.tsx';

interface DecisionsViewProps {
  user: AuthUser;
  onDataChanged: () => void;
}

export const ExecutiveDecisionRegister: React.FC<DecisionsViewProps> = ({
  user,
  onDataChanged,
}) => {
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'deferred' | 'rejected'>('all');
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [project, setProject] = useState('Orion');
  const [category, setCategory] = useState('Capital Allocation');
  const [financialImpact, setFinancialImpact] = useState('');
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState('');

  const canDecide = user.role === 'CEO' || user.role === 'ADMIN';
  const canCreate = user.role === 'CEO' || user.role === 'ADMIN';

  const loadDecisions = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ decisions: DecisionRecord[] }>('/api/decisions');
      setDecisions(res.decisions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load decisions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDecisions();
  }, []);

  const handleStatusChange = async (
    id: string,
    status: 'approved' | 'rejected' | 'deferred' | 'pending'
  ) => {
    setError('');
    try {
      await apiFetch(`/api/decisions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadDecisions();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update decision.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/decisions', {
        method: 'POST',
        body: JSON.stringify({
          title,
          project,
          category,
          financial_impact: financialImpact,
          rationale,
        }),
      });
      setTitle('');
      setFinancialImpact('');
      setRationale('');
      setShowForm(false);
      await loadDecisions();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log decision.');
    }
  };

  const visible = decisions.filter((d) => (filter === 'all' ? true : d.status === filter));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            Governance Ledger · {decisions.filter((d) => d.status === 'pending').length} Pending Sign-Off
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Executive Decision Register
          </h1>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 self-start rounded-md bg-[#ADC6FF] px-4 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            {showForm ? 'Cancel' : 'Log Decision'}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#E2E2EA]">New Executive Decision</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="dec-title" className="block text-xs text-[#949BA8] mb-1">Decision Title</label>
              <input
                id="dec-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Authorize Q1 Multi-Region Failover Budget"
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="dec-project" className="block text-xs text-[#949BA8] mb-1">Initiative</label>
              <select
                id="dec-project"
                value={project}
                onChange={(e) => setProject(e.target.value)}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-sm text-[#E2E2EA] focus:border-[#ADC6FF] focus:outline-none"
              >
                {['Orion', 'Nova', 'Atlas', 'Pulse', 'Nexus', 'Vision', 'Sentinel', 'Mercury', 'Horizon', 'Zenith'].map(
                  (p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  )
                )}
              </select>
            </div>
            <div>
              <label htmlFor="dec-category" className="block text-xs text-[#949BA8] mb-1">Category</label>
              <input
                id="dec-category"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-sm text-[#E2E2EA] focus:border-[#ADC6FF] focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="dec-impact" className="block text-xs text-[#949BA8] mb-1">Financial / Strategic Impact</label>
              <input
                id="dec-impact"
                type="text"
                value={financialImpact}
                onChange={(e) => setFinancialImpact(e.target.value)}
                placeholder="e.g., $45,000 Q1 OpEx · Unblocks enterprise SLA"
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label htmlFor="dec-rationale" className="block text-xs text-[#949BA8] mb-1">Executive Rationale</label>
            <textarea
              id="dec-rationale"
              required
              rows={3}
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Summarize options evaluated, downstream impact, and recommended stance..."
              className="w-full rounded-md border border-[#2A3040] bg-[#111319] p-3 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-md bg-[#ADC6FF] px-4 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF]"
            >
              Save to Decision Register
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div
        role="tablist"
        aria-label="Filter decisions by status"
        className="flex flex-wrap items-center gap-1 rounded-md border border-[#2A3040] bg-[#181B24] p-1 w-fit"
      >
        {(['all', 'pending', 'approved', 'deferred', 'rejected'] as const).map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={filter === status}
            onClick={() => setFilter(status)}
            className={`rounded px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
              filter === status
                ? 'bg-[#ADC6FF] text-[#081B3A]'
                : 'text-[#949BA8] hover:text-[#E2E2EA]'
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      {/* Decision List */}
      {loading ? (
        <div className="h-48 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-8 text-center text-sm text-[#949BA8]">
          No decisions match the selected status.
        </div>
      ) : (
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] divide-y divide-[#2A3040]">
          {visible.map((dec) => (
            <div key={dec.id} className="p-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-1.5 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#949BA8]">
                  <span className="font-mono text-[#ADC6FF] tabular-nums">{dec.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{dec.project}</span>
                  <span aria-hidden="true">·</span>
                  <span>{dec.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>Owner: {dec.owner}</span>
                  {dec.linked_task_id && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{dec.linked_task_id}</span>
                    </>
                  )}
                </div>
                <h3 className="text-base font-semibold text-[#E2E2EA]">{dec.title}</h3>
                <p className="text-sm text-[#949BA8] leading-relaxed">{dec.rationale}</p>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                  <span className="text-[#E2E2EA] font-medium">Impact: {dec.financial_impact}</span>
                  <span aria-hidden="true" className="text-[#2A3040]">|</span>
                  <span
                    className={
                      dec.status === 'approved'
                        ? 'text-emerald-400 font-medium'
                        : dec.status === 'rejected'
                          ? 'text-red-400 font-medium'
                          : dec.status === 'deferred'
                            ? 'text-amber-400 font-medium'
                            : 'text-[#ADC6FF] font-medium'
                    }
                  >
                    Status: {dec.status.toUpperCase()}
                  </span>
                  {dec.decided_by && (
                    <span className="text-[#949BA8]">
                      by {dec.decided_by}
                    </span>
                  )}
                </div>
              </div>

              {canDecide && (
                <div className="flex items-center gap-2 shrink-0">
                  {dec.status !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(dec.id, 'approved')}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30 whitespace-nowrap shrink-0"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Approve
                    </button>
                  )}
                  {dec.status !== 'deferred' && (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(dec.id, 'deferred')}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2A3040] px-3 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-400 whitespace-nowrap shrink-0"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Defer
                    </button>
                  )}
                  {dec.status !== 'rejected' && (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(dec.id, 'rejected')}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2A3040] px-3 py-1.5 text-xs font-medium text-red-300 hover:border-red-400 whitespace-nowrap shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
