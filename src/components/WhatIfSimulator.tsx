import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  GitCompare,
  Play,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import type {
  AuthUser,
  EmployeeWorkload,
  SavedSimulationScenario,
  ScenarioComparisonRow,
  ScenarioType,
  SimulationInput,
  SimulationPreviewResult,
  TaskRecord,
} from '../types.ts';

interface WhatIfSimulatorProps {
  user: AuthUser;
  workloads: EmployeeWorkload[];
  onDataChanged?: () => void;
}

const SCENARIO_TABS: Array<{ id: ScenarioType; label: string; shortDesc: string }> = [
  { id: 'employee_unavailability', label: 'Employee Leave / OOO', shortDesc: 'Simulate absence & coverage handoff' },
  { id: 'task_reassignment', label: 'Task Reassignment', shortDesc: 'Shift task ownership & balance capacity' },
  { id: 'deadline_change', label: 'Deadline Change', shortDesc: 'Test schedule shifts & gate conflicts' },
  { id: 'new_task', label: 'Add New Task', shortDesc: 'Model new scope & capacity overload' },
  { id: 'priority_change', label: 'Priority Reprioritization', shortDesc: 'Assess rank shifts & critical path' },
];

const PROJECTS = ['Orion', 'Nova', 'Atlas', 'Pulse', 'Nexus', 'Vision', 'Sentinel', 'Mercury', 'Horizon', 'Zenith'];

export const WhatIfSimulator: React.FC<WhatIfSimulatorProps> = ({
  user,
  workloads,
  onDataChanged,
}) => {
  const [workspaceTab, setWorkspaceTab] = useState<'simulate' | 'saved' | 'compare'>('simulate');
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [savedScenarios, setSavedScenarios] = useState<SavedSimulationScenario[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);

  // Active simulation inputs
  const [scenarioType, setScenarioType] = useState<ScenarioType>('employee_unavailability');
  const [employeeId, setEmployeeId] = useState('');
  const [absenceStart, setAbsenceStart] = useState('Dec 08');
  const [absenceEnd, setAbsenceEnd] = useState('Dec 15');
  const [taskId, setTaskId] = useState('TSK-001');
  const [proposedOwner, setProposedOwner] = useState('');
  const [proposedDue, setProposedDue] = useState('Dec 18');
  const [proposedPriority, setProposedPriority] = useState(50);
  const [newTaskTitle, setNewTaskTitle] = useState('Emergency API Rate-Limit Hardening');
  const [targetProject, setTargetProject] = useState('Orion');
  const [newTaskHours, setNewTaskHours] = useState(14);
  const [newTaskDue, setNewTaskDue] = useState('Dec 18');
  const [newTaskPriority, setNewTaskPriority] = useState(10);

  // Preview, Save, Compare, Apply state
  const [preview, setPreview] = useState<SimulationPreviewResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scenarioName, setScenarioName] = useState('');
  const [saving, setSaving] = useState(false);

  // Compare state
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [comparisonRows, setComparisonRows] = useState<ScenarioComparisonRow[]>([]);
  const [comparing, setComparing] = useState(false);

  // Apply confirmation modal state
  const [applyModalScenario, setApplyModalScenario] = useState<SavedSimulationScenario | null>(null);
  const [applying, setApplying] = useState(false);

  const previewReqIdRef = useRef(0);
  const initialPreviewDoneRef = useRef(false);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingInit(true);
    try {
      const [tasksRes, scenariosRes] = await Promise.all([
        apiFetch<{ tasks: TaskRecord[] }>('/api/tasks'),
        apiFetch<{ scenarios: SavedSimulationScenario[] }>('/api/simulator/scenarios'),
      ]);
      const loadedTasks = tasksRes.tasks || [];
      setTasks(loadedTasks);
      setSavedScenarios(scenariosRes.scenarios || []);
      if (loadedTasks.length > 0 && !loadedTasks.some((t) => t.id === taskId)) {
        setTaskId(loadedTasks[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace data.');
    } finally {
      setLoadingInit(false);
    }
  }, [taskId]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (workloads.length > 0 && !employeeId) {
      setEmployeeId(workloads[0].id);
    }
  }, [workloads, employeeId]);

  const currentTask = useMemo(
    () => tasks.find((t) => t.id === taskId) || tasks[0] || null,
    [tasks, taskId]
  );

  useEffect(() => {
    if (!currentTask) return;
    if (scenarioType === 'task_reassignment') {
      const alt = workloads.find((w) => w.name !== currentTask.owner && w.availability === 'available');
      if (alt && (!proposedOwner || proposedOwner === currentTask.owner)) {
        setProposedOwner(alt.name);
      }
    } else if (scenarioType === 'new_task' && !proposedOwner && workloads.length > 0) {
      setProposedOwner(workloads[0].name);
    } else if (scenarioType === 'priority_change') {
      setProposedPriority(currentTask.priority > 10 ? 2 : 60);
    }
  }, [scenarioType, currentTask, workloads]);

  const buildCurrentInput = useCallback((): SimulationInput => {
    return {
      scenarioType,
      targetProject: scenarioType === 'new_task' ? targetProject : currentTask?.project || 'all',
      employeeId: scenarioType === 'employee_unavailability' ? employeeId : undefined,
      absenceStart: scenarioType === 'employee_unavailability' ? absenceStart : undefined,
      absenceEnd: scenarioType === 'employee_unavailability' ? absenceEnd : undefined,
      taskId:
        scenarioType === 'task_reassignment' ||
        scenarioType === 'deadline_change' ||
        scenarioType === 'priority_change'
          ? taskId
          : undefined,
      proposedOwner:
        scenarioType === 'employee_unavailability' ||
        scenarioType === 'task_reassignment' ||
        scenarioType === 'new_task'
          ? proposedOwner || undefined
          : undefined,
      proposedDue: scenarioType === 'deadline_change' ? proposedDue : undefined,
      proposedPriority: scenarioType === 'priority_change' ? Number(proposedPriority) : undefined,
      newTaskTitle: scenarioType === 'new_task' ? newTaskTitle : undefined,
      newTaskHours: scenarioType === 'new_task' ? Number(newTaskHours) : undefined,
      newTaskDue: scenarioType === 'new_task' ? newTaskDue : undefined,
      newTaskPriority: scenarioType === 'new_task' ? Number(newTaskPriority) : undefined,
    };
  }, [
    scenarioType,
    targetProject,
    currentTask,
    employeeId,
    absenceStart,
    absenceEnd,
    taskId,
    proposedOwner,
    proposedDue,
    proposedPriority,
    newTaskTitle,
    newTaskHours,
    newTaskDue,
    newTaskPriority,
  ]);

  const runPreview = useCallback(async () => {
    if (scenarioType === 'employee_unavailability' && !employeeId) return;
    if (
      (scenarioType === 'task_reassignment' ||
        scenarioType === 'deadline_change' ||
        scenarioType === 'priority_change') &&
      !taskId
    ) {
      return;
    }
    if (scenarioType === 'task_reassignment' && !proposedOwner) return;
    if (scenarioType === 'new_task' && (!newTaskTitle.trim() || !proposedOwner)) return;

    const reqId = ++previewReqIdRef.current;
    setSimRunning(true);
    setError('');
    try {
      const res = await apiFetch<SimulationPreviewResult>('/api/simulator/preview', {
        method: 'POST',
        body: JSON.stringify(buildCurrentInput()),
      });
      if (reqId === previewReqIdRef.current) {
        setPreview(res);
      }
    } catch (err) {
      if (reqId === previewReqIdRef.current) {
        setError(err instanceof Error ? err.message : 'Simulation preview failed.');
      }
    } finally {
      if (reqId === previewReqIdRef.current) {
        setSimRunning(false);
      }
    }
  }, [scenarioType, employeeId, taskId, proposedOwner, newTaskTitle, buildCurrentInput]);

  useEffect(() => {
    if (loadingInit) return;
    if (!initialPreviewDoneRef.current) {
      initialPreviewDoneRef.current = true;
      runPreview();
      return;
    }
    const timer = window.setTimeout(() => {
      runPreview();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadingInit, runPreview]);

  useEffect(() => {
    if (!applyModalScenario) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        setApplyModalScenario(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyModalScenario, applying]);

  const handleSaveScenario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scenarioName.trim()) {
      setError('Enter a name for this scenario before saving.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const input = buildCurrentInput();
      const res = await apiFetch<{ scenarioId: string }>('/api/simulator/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          name: scenarioName.trim(),
        }),
      });
      setScenarioName('');
      setNotice(`Saved scenario "${scenarioName.trim()}" (${res.scenarioId}) to SQLite without modifying live tasks.`);
      const refreshed = await apiFetch<{ scenarios: SavedSimulationScenario[] }>('/api/simulator/scenarios');
      setSavedScenarios(refreshed.scenarios || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save scenario.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadSaved = (saved: SavedSimulationScenario) => {
    if (!saved.parameters) return;
    const p = saved.parameters;
    setScenarioType(p.scenarioType);
    if (p.employeeId) setEmployeeId(p.employeeId);
    if (p.absenceStart) setAbsenceStart(p.absenceStart);
    if (p.absenceEnd) setAbsenceEnd(p.absenceEnd);
    if (p.taskId) setTaskId(p.taskId);
    setProposedOwner(p.proposedOwner || '');
    if (p.proposedDue) setProposedDue(p.proposedDue);
    if (p.proposedPriority !== undefined) setProposedPriority(p.proposedPriority);
    if (p.newTaskTitle) setNewTaskTitle(p.newTaskTitle);
    if (p.targetProject) setTargetProject(p.targetProject);
    if (p.newTaskHours !== undefined) setNewTaskHours(p.newTaskHours);
    if (p.newTaskDue) setNewTaskDue(p.newTaskDue);
    if (p.newTaskPriority !== undefined) setNewTaskPriority(p.newTaskPriority);
    setWorkspaceTab('simulate');
    setNotice(`Loaded saved scenario "${saved.name}" into simulation sandbox.`);
  };

  const handleCompare = async () => {
    if (selectedCompareIds.length < 2) {
      setError('Select at least 2 saved scenarios to run a side-by-side comparison.');
      return;
    }
    setComparing(true);
    setError('');
    try {
      const res = await apiFetch<{ scenarios: ScenarioComparisonRow[] }>('/api/simulator/compare', {
        method: 'POST',
        body: JSON.stringify({ scenarioIds: selectedCompareIds }),
      });
      setComparisonRows(res.scenarios || []);
      setWorkspaceTab('compare');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    } finally {
      setComparing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!applyModalScenario) return;
    setApplying(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ appliedChanges: string[]; scenarioId: string }>(
        `/api/simulator/scenarios/${applyModalScenario.id}/apply`,
        {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        }
      );
      setNotice(
        `Applied ${res.scenarioId} to live workspace: ${res.appliedChanges.join('; ')}. Audit trail recorded.`
      );
      setApplyModalScenario(null);
      await loadWorkspaceData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply scenario.');
      setApplyModalScenario(null);
    } finally {
      setApplying(false);
    }
  };

  const handleSaveAndOpenApplyModal = async () => {
    setError('');
    setSaving(true);
    try {
      const autoName =
        scenarioName.trim() ||
        `${SCENARIO_TABS.find((t) => t.id === scenarioType)?.label || scenarioType} (${new Date().toLocaleTimeString()})`;
      const res = await apiFetch<{ scenarioId: string }>('/api/simulator/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          ...buildCurrentInput(),
          name: autoName,
        }),
      });
      setScenarioName('');
      const refreshed = await apiFetch<{ scenarios: SavedSimulationScenario[] }>('/api/simulator/scenarios');
      const list = refreshed.scenarios || [];
      setSavedScenarios(list);
      const found = list.find((s) => s.id === res.scenarioId);
      if (found) setApplyModalScenario(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare apply preview.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteScenario = async (id: string) => {
    setError('');
    try {
      await apiFetch(`/api/simulator/scenarios/${id}`, { method: 'DELETE' });
      setSelectedCompareIds((prev) => prev.filter((x) => x !== id));
      setSavedScenarios((prev) => prev.filter((s) => s.id !== id));
      setComparisonRows((prev) => prev.filter((c) => c.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete scenario.');
    }
  };

  const canApplyType = (type: ScenarioType) => {
    if (user.role === 'CEO') return true;
    return type !== 'new_task' && type !== 'priority_change';
  };

  return (
    <div className="space-y-6">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            SIMULATION SANDBOX · Real SQLite Roster ({workloads.length}) & Tasks ({tasks.length}) · Live Data Protected
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            What-If Business Simulator
          </h1>
          <p className="mt-1 text-sm text-[#949BA8]">
            Model absences, reassignments, schedule changes, new tasks, and reprioritizations without altering live operations until explicitly confirmed.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Simulator workspace views"
          className="flex items-center gap-1 rounded-md border border-[#2A3040] bg-[#181B24] p-1 w-fit shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'simulate'}
            onClick={() => setWorkspaceTab('simulate')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              workspaceTab === 'simulate'
                ? 'bg-[#ADC6FF] text-[#081B3A]'
                : 'text-[#949BA8] hover:text-[#E2E2EA]'
            }`}
          >
            Simulate & Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'saved'}
            onClick={() => setWorkspaceTab('saved')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              workspaceTab === 'saved'
                ? 'bg-[#ADC6FF] text-[#081B3A]'
                : 'text-[#949BA8] hover:text-[#E2E2EA]'
            }`}
          >
            Saved Scenarios ({savedScenarios.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'compare'}
            onClick={() => setWorkspaceTab('compare')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              workspaceTab === 'compare'
                ? 'bg-[#ADC6FF] text-[#081B3A]'
                : 'text-[#949BA8] hover:text-[#E2E2EA]'
            }`}
          >
            Compare ({selectedCompareIds.length})
          </button>
        </div>
      </div>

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

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300"
        >
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice('')}
            className="text-emerald-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {workspaceTab === 'simulate' && (
        <>
          {/* 5 Scenario Type Selector */}
          <div
            role="tablist"
            aria-label="Simulation scenario types"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5"
          >
            {SCENARIO_TABS.map((tab) => {
              const active = scenarioType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setScenarioType(tab.id)}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    active
                      ? 'border-[#ADC6FF] bg-[#ADC6FF]/10'
                      : 'border-[#2A3040] bg-[#181B24] hover:border-[#3A4258]'
                  }`}
                >
                  <p className={`text-xs font-semibold ${active ? 'text-[#ADC6FF]' : 'text-[#E2E2EA]'}`}>
                    {tab.label}
                  </p>
                  <p className="mt-1 text-[11px] text-[#949BA8] leading-snug">{tab.shortDesc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
            {/* Left: Scenario Controls & Save/Apply */}
            <div className="xl:col-span-5 space-y-5">
              <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-[#2A3040] pb-3">
                  <h2 className="text-sm font-semibold text-[#E2E2EA]">
                    Scenario Parameters (Draft)
                  </h2>
                  <button
                    type="button"
                    onClick={runPreview}
                    disabled={simRunning}
                    className="inline-flex items-center gap-1 text-xs text-[#ADC6FF] hover:underline"
                  >
                    <Play className="h-3 w-3" />
                    {simRunning ? 'Calculating...' : 'Recalculate'}
                  </button>
                </div>

                {scenarioType === 'employee_unavailability' && (
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="sim-employee" className="block text-xs text-[#949BA8] mb-1">Team Member</label>
                      <select
                        id="sim-employee"
                        value={employeeId}
                        onChange={(e) => setEmployeeId(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {workloads.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.department} · {w.assignedHours}h / {w.capacity}h · {w.taskCount} tasks)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="sim-absence-start" className="block text-xs text-[#949BA8] mb-1">Absence Start</label>
                        <input
                          id="sim-absence-start"
                          type="text"
                          value={absenceStart}
                          onChange={(e) => setAbsenceStart(e.target.value)}
                          placeholder="Dec 08"
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono placeholder-[#848C9B]"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-absence-end" className="block text-xs text-[#949BA8] mb-1">Absence End</label>
                        <input
                          id="sim-absence-end"
                          type="text"
                          value={absenceEnd}
                          onChange={(e) => setAbsenceEnd(e.target.value)}
                          placeholder="Dec 15"
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono placeholder-[#848C9B]"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="sim-delegate" className="block text-xs text-[#949BA8] mb-1">
                        Optional Coverage Delegate (Simulate Handoff)
                      </label>
                      <select
                        id="sim-delegate"
                        value={proposedOwner}
                        onChange={(e) => setProposedOwner(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        <option value="">Leave Unassigned (Inspect Exposure)</option>
                        {workloads
                          .filter((w) => w.id !== employeeId)
                          .map((w) => (
                            <option key={w.id} value={w.name}>
                              {w.name} ({w.department} · {w.utilizationPct}% load)
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}

                {scenarioType === 'task_reassignment' && (
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="sim-reassign-task" className="block text-xs text-[#949BA8] mb-1">Task to Reassign</label>
                      <select
                        id="sim-reassign-task"
                        value={taskId}
                        onChange={(e) => setTaskId(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id} ({t.project} · {t.hours}h · {t.owner}) — {t.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sim-reassign-owner" className="block text-xs text-[#949BA8] mb-1">Proposed New Owner</label>
                      <select
                        id="sim-reassign-owner"
                        value={proposedOwner}
                        onChange={(e) => setProposedOwner(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {workloads
                          .filter((w) => w.name !== currentTask?.owner)
                          .map((w) => (
                            <option key={w.id} value={w.name}>
                              {w.name} ({w.department} · {w.assignedHours}h / {w.capacity}h · {w.utilizationPct}%)
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}

                {scenarioType === 'deadline_change' && (
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="sim-deadline-task" className="block text-xs text-[#949BA8] mb-1">Target Task</label>
                      <select
                        id="sim-deadline-task"
                        value={taskId}
                        onChange={(e) => setTaskId(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id} (Due {t.due} · {t.project}) — {t.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sim-proposed-due" className="block text-xs text-[#949BA8] mb-1">
                        Proposed Delivery Date (MMM DD or YYYY-MM-DD)
                      </label>
                      <input
                        id="sim-proposed-due"
                        type="text"
                        value={proposedDue}
                        onChange={(e) => setProposedDue(e.target.value)}
                        placeholder="Dec 24"
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono placeholder-[#848C9B]"
                      />
                    </div>
                  </div>
                )}

                {scenarioType === 'new_task' && (
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="sim-new-title" className="block text-xs text-[#949BA8] mb-1">New Deliverable Title</label>
                      <input
                        id="sim-new-title"
                        type="text"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="sim-new-project" className="block text-xs text-[#949BA8] mb-1">Initiative</label>
                        <select
                          id="sim-new-project"
                          value={targetProject}
                          onChange={(e) => setTargetProject(e.target.value)}
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                        >
                          {PROJECTS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="sim-new-hours" className="block text-xs text-[#949BA8] mb-1">Estimated Hours</label>
                        <input
                          id="sim-new-hours"
                          type="number"
                          min={1}
                          max={160}
                          value={newTaskHours}
                          onChange={(e) => setNewTaskHours(Number(e.target.value))}
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-new-priority" className="block text-xs text-[#949BA8] mb-1">Priority Rank</label>
                        <input
                          id="sim-new-priority"
                          type="number"
                          min={1}
                          max={999}
                          value={newTaskPriority}
                          onChange={(e) => setNewTaskPriority(Number(e.target.value))}
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-new-due" className="block text-xs text-[#949BA8] mb-1">Target Due Date</label>
                        <input
                          id="sim-new-due"
                          type="text"
                          value={newTaskDue}
                          onChange={(e) => setNewTaskDue(e.target.value)}
                          className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="sim-new-owner" className="block text-xs text-[#949BA8] mb-1">Assigned Owner</label>
                      <select
                        id="sim-new-owner"
                        value={proposedOwner}
                        onChange={(e) => setProposedOwner(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {workloads.map((w) => (
                          <option key={w.id} value={w.name}>
                            {w.name} ({w.assignedHours}h / {w.capacity}h · {w.utilizationPct}%)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {scenarioType === 'priority_change' && (
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="sim-priority-task" className="block text-xs text-[#949BA8] mb-1">Target Task</label>
                      <select
                        id="sim-priority-task"
                        value={taskId}
                        onChange={(e) => setTaskId(e.target.value)}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                      >
                        {tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id} (P{t.priority} · {t.status}) — {t.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sim-proposed-priority" className="block text-xs text-[#949BA8] mb-1">
                        Proposed Priority Rank (1 = Highest Urgency)
                      </label>
                      <input
                        id="sim-proposed-priority"
                        type="number"
                        min={1}
                        max={999}
                        value={proposedPriority}
                        onChange={(e) => setProposedPriority(Number(e.target.value))}
                        className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Save & Apply Controls */}
              <form
                onSubmit={handleSaveScenario}
                className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-[#E2E2EA]">
                  Persist or Apply Scenario
                </h3>
                <label htmlFor="sim-scenario-name" className="sr-only">
                  Scenario Name
                </label>
                <input
                  id="sim-scenario-name"
                  type="text"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="Scenario name (e.g., Dec Leave Coverage Option A)"
                  className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA] placeholder-[#848C9B]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="submit"
                    disabled={saving || !preview}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] disabled:opacity-50"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5 text-[#ADC6FF]" />
                    {saving ? 'Saving...' : 'Save Scenario'}
                  </button>
                  <button
                    type="button"
                    disabled={saving || !preview || !canApplyType(scenarioType)}
                    onClick={handleSaveAndOpenApplyModal}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#ADC6FF] px-3 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Preview & Apply Live
                  </button>
                </div>
                {!canApplyType(scenarioType) && (
                  <p className="text-[11px] text-amber-300">
                    Admin role can preview, save, and compare all scenarios; applying new executive tasks or priority overrides requires CEO approval.
                  </p>
                )}
              </form>
            </div>

            {/* Right: Simulated vs Baseline Comparison Results */}
            <div className="xl:col-span-7 space-y-5">
              {preview && (
                <>
                  {/* Sandbox Callout Banner */}
                  <div className="rounded-lg border border-[#ADC6FF]/40 bg-[#ADC6FF]/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#E2E2EA]">
                      <span className="font-mono text-[#ADC6FF] mr-2">[SIMULATED RESULT]</span>
                      {preview.summary}
                    </span>
                    <span className="font-mono text-[#949BA8] tabular-nums">
                      Live DB untouched
                    </span>
                  </div>

                  {/* 4-Metric Baseline vs Proposed Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
                      <p className="text-xs text-[#949BA8]">Planned Hours</p>
                      <p className="mt-1 font-mono text-xl font-semibold text-[#E2E2EA] tabular-nums">
                        {preview.baseline.totalAssignedHours}h → {preview.proposed.totalAssignedHours}h
                      </p>
                      <p className="mt-1 text-xs font-mono text-[#ADC6FF] tabular-nums">
                        {preview.deltas.hoursDelta >= 0 ? `+${preview.deltas.hoursDelta}h` : `${preview.deltas.hoursDelta}h`} delta
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
                      <p className="text-xs text-[#949BA8]">Peak Utilization</p>
                      <p
                        className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                          preview.proposed.maxUtilizationPct > 100
                            ? 'text-red-400'
                            : preview.proposed.maxUtilizationPct >= 85
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {preview.baseline.maxUtilizationPct}% → {preview.proposed.maxUtilizationPct}%
                      </p>
                      <p className="mt-1 text-xs text-[#949BA8] font-mono tabular-nums">
                        {preview.proposed.overloadedEmployeesCount} overloaded staff
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
                      <p className="text-xs text-[#949BA8]">Dependency Impact</p>
                      <p className="mt-1 font-mono text-xl font-semibold text-amber-400 tabular-nums">
                        {preview.deltas.dependencyImpactCount}
                      </p>
                      <p className="mt-1 text-xs text-[#949BA8] font-mono tabular-nums">
                        {preview.deltas.affectedTasksCount} affected task(s)
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-4">
                      <p className="text-xs text-[#949BA8]">Schedule & Conflicts</p>
                      <p
                        className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                          preview.deltas.deadlineConflictsCount > 0 || preview.deltas.projectedSlipDays > 0
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {preview.deltas.projectedSlipDays >= 0
                          ? `+${preview.deltas.projectedSlipDays}d`
                          : `${preview.deltas.projectedSlipDays}d`}
                      </p>
                      <p className="mt-1 text-xs text-[#949BA8] font-mono tabular-nums">
                        {preview.deltas.deadlineConflictsCount} date conflict(s)
                      </p>
                    </div>
                  </div>

                  {/* Warnings & Conflicts */}
                  {(preview.warnings.length > 0 || preview.deadlineConflicts.length > 0) && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                        <AlertTriangle className="h-4 w-4" />
                        Capacity & Schedule Warnings
                      </div>
                      <ul className="space-y-1 text-xs text-[#E2E2EA]">
                        {preview.warnings.map((w, i) => (
                          <li key={`w-${i}`}>· {w}</li>
                        ))}
                        {preview.deadlineConflicts.map((c, i) => (
                          <li key={`c-${i}`} className="text-red-300">
                            · Conflict ({c.relation}): {c.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Visual Before vs After Employee Workload Comparison */}
                  <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[#E2E2EA]">
                        Workload Comparison (Baseline vs Simulated)
                      </h3>
                      <span className="text-xs text-[#949BA8]">Top affected & highest-load staff</span>
                    </div>
                    <div className="space-y-3">
                      {preview.employeeImpacts.slice(0, 8).map((emp) => {
                        const changed = emp.deltaHours !== 0 || emp.capacityAfter !== emp.capacityBefore;
                        return (
                          <div key={emp.id} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`font-medium truncate ${changed ? 'text-[#ADC6FF]' : 'text-[#E2E2EA]'}`}>
                                  {emp.name}
                                </span>
                                <span className="text-[#949BA8] truncate hidden sm:inline">
                                  · {emp.department}
                                </span>
                              </div>
                              <div className="font-mono tabular-nums shrink-0 flex items-center gap-2">
                                <span className="text-[#949BA8]">
                                  {emp.hoursBefore}h ({emp.utilizationBeforePct}%)
                                </span>
                                <ArrowRight className="h-3 w-3 text-[#949BA8]" />
                                <span
                                  className={
                                    emp.utilizationAfterPct > 100
                                      ? 'text-red-400 font-semibold'
                                      : emp.utilizationAfterPct >= 85
                                        ? 'text-amber-400 font-semibold'
                                        : 'text-emerald-400 font-semibold'
                                  }
                                >
                                  {emp.hoursAfter}h / {emp.capacityAfter}h ({emp.utilizationAfterPct}%)
                                </span>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <div className="h-1.5 rounded bg-[#111319] overflow-hidden" title="Baseline">
                                <div
                                  className="h-full bg-[#606776]"
                                  style={{ width: `${Math.min(100, emp.utilizationBeforePct)}%` }}
                                />
                              </div>
                              <div className="h-1.5 rounded bg-[#111319] overflow-hidden" title="Simulated">
                                <div
                                  className={`h-full ${
                                    emp.utilizationAfterPct > 100
                                      ? 'bg-red-500'
                                      : emp.utilizationAfterPct >= 85
                                        ? 'bg-amber-500'
                                        : 'bg-[#ADC6FF]'
                                  }`}
                                  style={{ width: `${Math.min(100, emp.utilizationAfterPct)}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Suggested Reassignment Candidates (for Employee Unavailability) */}
                  {preview.reassignmentCandidates.length > 0 && (
                    <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-[#E2E2EA]">
                        Recommended Reassignment Candidates (Real Available Capacity)
                      </h3>
                      <div className="divide-y divide-[#2A3040]">
                        {preview.reassignmentCandidates.map((cand) => (
                          <div key={cand.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-medium text-[#E2E2EA]">
                                {cand.name}{' '}
                                <span className="text-[#949BA8] font-normal">
                                  · {cand.role} ({cand.department})
                                  {cand.sameDepartment ? ' · Same Dept' : ''}
                                </span>
                              </p>
                              <p className="font-mono text-[#949BA8] tabular-nums">
                                Current: {cand.currentHours}h ({cand.currentUtilizationPct}%) → With handoff:{' '}
                                <span className={cand.projectedUtilizationPct > 100 ? 'text-red-400' : 'text-emerald-400'}>
                                  {cand.projectedHours}h ({cand.projectedUtilizationPct}%)
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setProposedOwner(cand.name)}
                              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                                proposedOwner === cand.name
                                  ? 'bg-[#ADC6FF] text-[#081B3A]'
                                  : 'border border-[#2A3040] text-[#E2E2EA] hover:border-[#ADC6FF]'
                              }`}
                            >
                              {proposedOwner === cand.name ? 'Selected' : 'Test Handoff'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Affected Tasks & Dependency Ripple */}
                  <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-[#E2E2EA]">
                      Affected Tasks & Downstream Dependency Ripple
                    </h3>
                    {preview.affectedTasks.length === 0 ? (
                      <p className="text-xs text-[#949BA8]">No individual tasks affected under current parameters.</p>
                    ) : (
                      <div className="divide-y divide-[#2A3040]">
                        {preview.affectedTasks.map((t) => (
                          <div key={t.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-medium text-[#E2E2EA]">
                                <span className="font-mono text-[#ADC6FF] mr-2">{t.id}</span>
                                {t.title}
                              </p>
                              <p className="text-[#949BA8] mt-0.5">{t.impactNote}</p>
                            </div>
                            <div className="font-mono text-[#949BA8] tabular-nums shrink-0 text-right">
                              <p>
                                {t.hours}h · {t.dueBefore === t.dueAfter ? t.dueAfter : `${t.dueBefore} → ${t.dueAfter}`}
                              </p>
                              <p>{t.ownerAfter}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {preview.dependencyImpacts.length > 0 && (
                      <div className="border-t border-[#2A3040] pt-3 space-y-2">
                        <p className="text-xs font-semibold text-[#ADC6FF]">
                          Dependency Chain Impacts ({preview.dependencyImpacts.length})
                        </p>
                        {preview.dependencyImpacts.map((d, i) => (
                          <div key={`${d.dependencyId}-${i}`} className="text-xs text-[#E2E2EA]">
                            <span className="font-mono text-amber-400 mr-2">
                              {d.predecessorId} → {d.successorId}
                            </span>
                            <span className="text-[#949BA8]">{d.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}

      {/* Saved Scenarios Tab */}
      {workspaceTab === 'saved' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#949BA8]">
              Select 2 or more saved scenarios to compare outcomes side-by-side, or apply a scenario after preview confirmation.
            </p>
            <button
              type="button"
              disabled={selectedCompareIds.length < 2 || comparing}
              onClick={handleCompare}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#ADC6FF] px-3.5 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-40"
            >
              <GitCompare className="h-3.5 w-3.5" />
              {comparing ? 'Comparing...' : `Compare Selected (${selectedCompareIds.length})`}
            </button>
          </div>

          {savedScenarios.length === 0 ? (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-10 text-center text-sm text-[#949BA8]">
              No saved scenarios yet. Configure a scenario in Simulate & Preview and click Save Scenario.
            </div>
          ) : (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] divide-y divide-[#2A3040]">
              {savedScenarios.map((s) => {
                const checked = selectedCompareIds.includes(s.id);
                const canDelete = user.role === 'CEO' || s.createdBy === user.name;
                return (
                  <div key={s.id} className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedCompareIds((prev) =>
                            e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)
                          );
                        }}
                        aria-label={`Select ${s.name} for comparison`}
                        className="mt-1 accent-[#ADC6FF]"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#949BA8]">
                          <span className="font-mono text-[#ADC6FF]">{s.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{s.scenarioType}</span>
                          <span aria-hidden="true">·</span>
                          <span className={s.status === 'applied' ? 'text-emerald-400 font-semibold' : 'text-[#E2E2EA]'}>
                            {s.status.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>By {s.createdBy} ({s.createdByRole})</span>
                        </div>
                        <h3 className="mt-0.5 text-base font-semibold text-[#E2E2EA]">{s.name}</h3>
                        <p className="mt-0.5 text-xs text-[#949BA8]">{s.description}</p>
                        {s.appliedAt && (
                          <p className="mt-1 text-xs text-emerald-400 font-mono">
                            Applied by {s.appliedBy} on {s.appliedAt.slice(0, 10)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleLoadSaved(s)}
                        className="rounded-md border border-[#2A3040] px-3 py-1.5 text-xs text-[#E2E2EA] hover:border-[#ADC6FF]"
                      >
                        Load in Sandbox
                      </button>
                      {s.status !== 'applied' && canApplyType(s.scenarioType) && (
                        <button
                          type="button"
                          onClick={() => setApplyModalScenario(s)}
                          className="rounded-md bg-[#ADC6FF] px-3 py-1.5 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF]"
                        >
                          Apply Live
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteScenario(s.id)}
                          className="rounded p-1.5 text-[#949BA8] hover:bg-red-500/15 hover:text-red-300"
                          aria-label={`Delete ${s.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Compare Scenarios Tab */}
      {workspaceTab === 'compare' && (
        <div className="space-y-4">
          {comparisonRows.length < 2 ? (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-10 text-center space-y-3">
              <p className="text-sm text-[#949BA8]">
                Select 2 or more scenarios in the Saved Scenarios tab and click Compare Selected.
              </p>
              <button
                type="button"
                onClick={() => setWorkspaceTab('saved')}
                className="rounded-md bg-[#ADC6FF] px-4 py-2 text-xs font-semibold text-[#081B3A]"
              >
                Go to Saved Scenarios
              </button>
            </div>
          ) : (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
                    <th scope="col" className="px-4 py-3 font-medium">Scenario</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Planned Hours</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Avg / Peak Util</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Overloaded</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Affected Tasks</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Dep. Impacts</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">Conflicts / Slip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A3040]/60">
                  {comparisonRows.map((row) => (
                    <tr key={row.id} className="hover:bg-[#1E222E]/50">
                      <td className="px-4 py-3 align-top">
                        <p className="font-semibold text-[#E2E2EA]">{row.name}</p>
                        <p className="text-xs text-[#949BA8] mt-0.5">{row.summary}</p>
                        <p className="text-[11px] font-mono text-[#ADC6FF] mt-0.5">
                          {row.id} · {row.scenarioType} · {row.status}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs">
                        <span className="text-[#E2E2EA]">{row.proposedHours}h</span>
                        <span className="block text-[#949BA8]">
                          ({row.hoursDelta >= 0 ? `+${row.hoursDelta}h` : `${row.hoursDelta}h`})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs">
                        <span className="text-[#E2E2EA]">{row.utilizationAfterPct}% avg</span>
                        <span
                          className={`block ${
                            row.maxEmployeeUtilizationPct > 100 ? 'text-red-400' : 'text-emerald-400'
                          }`}
                        >
                          {row.maxEmployeeUtilizationPct}% peak
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs text-amber-400">
                        {row.overloadedEmployeesAfter}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs text-[#E2E2EA]">
                        {row.affectedTasksCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs text-amber-400">
                        {row.dependencyImpactCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums align-top text-xs">
                        <span className={row.deadlineConflictsCount > 0 ? 'text-red-400' : 'text-emerald-400'}>
                          {row.deadlineConflictsCount} conflict(s)
                        </span>
                        <span className="block text-[#949BA8]">
                          {row.projectedSlipDays >= 0 ? `+${row.projectedSlipDays}d` : `${row.projectedSlipDays}d`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Explicit Confirmation Modal Before Applying Simulation */}
      {applyModalScenario && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="apply-modal-title"
        >
          <div className="w-full max-w-lg rounded-lg border border-[#2A3040] bg-[#181B24] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2A3040] px-6 py-4">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 text-amber-400" />
                <h2 id="apply-modal-title" className="text-base font-semibold text-[#E2E2EA]">
                  Confirm Applying Scenario to Live Workspace
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close confirmation dialog"
                onClick={() => setApplyModalScenario(null)}
                className="rounded p-1 text-[#949BA8] hover:text-[#E2E2EA]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="rounded-md border border-[#2A3040] bg-[#111319] p-4 space-y-1.5">
                <p className="font-mono text-[#ADC6FF]">
                  {applyModalScenario.id} · {applyModalScenario.scenarioType}
                </p>
                <p className="text-sm font-semibold text-[#E2E2EA]">{applyModalScenario.name}</p>
                <p className="text-[#949BA8] leading-relaxed">{applyModalScenario.description}</p>
              </div>

              <p className="text-[#949BA8] leading-relaxed">
                Confirming will permanently update the targeted records in SQLite (<span className="text-[#E2E2EA]">tasks</span> / <span className="text-[#E2E2EA]">employees</span>), mark this scenario as applied, and write an entry to the Organisation Activity Timeline.
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setApplyModalScenario(null)}
                  className="rounded-md border border-[#2A3040] px-4 py-2 text-xs font-medium text-[#949BA8] hover:text-[#E2E2EA]"
                >
                  Cancel (Keep Sandbox Only)
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={handleConfirmApply}
                  className="rounded-md bg-[#ADC6FF] px-4 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-50"
                >
                  {applying ? 'Applying Changes...' : 'Confirm & Apply Live Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
