import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api.ts';
import type { ActivityLogRecord } from '../types.ts';
export { WhatIfSimulator } from './WhatIfSimulator.tsx';

export const OrganisationTimeline: React.FC = () => {
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('all');

  useEffect(() => {
    apiFetch<{ logs: ActivityLogRecord[] }>('/api/activity')
      .then((res) => setLogs(res.logs || []))
      .finally(() => setLoading(false));
  }, []);

  const filtered = logs.filter((l) => {
    if (filterType === 'all') return true;
    return l.entity_type === filterType;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            Immutable SQLite Audit Feed · {logs.length} Recent Events
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Organisation Activity Timeline
          </h1>
        </div>
        <div
          role="tablist"
          aria-label="Filter timeline events by category"
          className="flex flex-wrap items-center gap-1 rounded-md border border-[#2A3040] bg-[#181B24] p-1 w-fit"
        >
          {(['all', 'dependency', 'simulation', 'decision', 'task', 'employee', 'meeting', 'ai'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={filterType === t}
              onClick={() => setFilterType(t)}
              className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                filterType === t
                  ? 'bg-[#ADC6FF] text-[#081B3A]'
                  : 'text-[#949BA8] hover:text-[#E2E2EA]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-64 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-8 text-center text-sm text-[#949BA8]">
          No activity records match this category.
        </div>
      ) : (
        <div className="rounded-lg border border-[#2A3040] bg-[#181B24] divide-y divide-[#2A3040]">
          {filtered.map((ev) => (
            <div key={ev.id} className="p-4 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#949BA8]">
                  <span className="font-mono text-[#ADC6FF]">{ev.action_type}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E2E2EA] font-medium">{ev.actor_name}</span>
                  <span>({ev.actor_role})</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{ev.entity_id}</span>
                </div>
                <p className="mt-1 text-sm text-[#E2E2EA]">{ev.summary}</p>
              </div>
              <span className="font-mono text-xs text-[#949BA8] tabular-nums shrink-0">
                {new Date(ev.created_at).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
