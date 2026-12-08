import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { AuthUser, EmployeeWorkload, UserRole } from '../types.ts';

interface TeamAndAccessProps {
  user: AuthUser;
  workloads: EmployeeWorkload[];
  onRefresh: () => void;
}

export const TeamAndAccess: React.FC<TeamAndAccessProps> = ({ user, workloads, onRefresh }) => {
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [busyEmpId, setBusyEmpId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [rbacUsers, setRbacUsers] = useState<
    Array<{ id: string; email: string; name: string; role: UserRole; department: string; created_at: string }>
  >([]);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('ADMIN');
  const [newDepartment, setNewDepartment] = useState('Engineering');
  const [newPassword, setNewPassword] = useState('');
  const [rbacError, setRbacError] = useState('');

  const canManageOps = user.role === 'CEO' || user.role === 'ADMIN';
  const isCeo = user.role === 'CEO';
  const isCeoOrAdmin = user.role === 'CEO' || user.role === 'ADMIN';

  const departments = Array.from(new Set(workloads.map((w) => w.department)));

  useEffect(() => {
    if (!isCeoOrAdmin) return;
    apiFetch<{
      users: Array<{
        id: string;
        email: string;
        name: string;
        role: UserRole;
        department: string;
        created_at: string;
      }>;
    }>('/api/admin/users')
      .then((res) => setRbacUsers(res.users || []))
      .catch(() => {});
  }, [isCeoOrAdmin]);

  const updateAvailability = async (
    empId: string,
    payload: {
      availability?: 'available' | 'out-of-office';
      delegate_id?: string | null;
      reassignTasksToDelegate?: boolean;
    }
  ) => {
    setBusyEmpId(empId);
    setStatusMessage('');
    try {
      const res = await apiFetch<{ reassignedCount: number }>(`/api/employees/${empId}/availability`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      if (res.reassignedCount > 0) {
        setStatusMessage(`Reassigned ${res.reassignedCount} priority task(s) to coverage delegate.`);
      }
      onRefresh();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to update coverage.');
    } finally {
      setBusyEmpId(null);
    }
  };

  const handleProvisionUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setRbacError('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          role: newRole,
          department: newDepartment,
          password: newPassword,
        }),
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      const refreshed = await apiFetch<{
        users: Array<{
          id: string;
          email: string;
          name: string;
          role: UserRole;
          department: string;
          created_at: string;
        }>;
      }>('/api/admin/users');
      setRbacUsers(refreshed.users || []);
    } catch (err) {
      setRbacError(err instanceof Error ? err.message : 'Failed to provision user.');
    }
  };

  const visibleEmployees = workloads.filter((w) =>
    departmentFilter === 'all' ? true : w.department === departmentFilter
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            Naiku Roster · {workloads.length} Personnel · Weekly 40h Capacity Baseline
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Team Workload, Absence Coverage & RBAC
          </h1>
        </div>
        <select
          aria-label="Filter employees by department"
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          className="rounded-md border border-[#2A3040] bg-[#181B24] px-3 py-2 text-xs text-[#E2E2EA]"
        >
          <option value="all">All Departments ({workloads.length})</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-[#ADC6FF]/40 bg-[#ADC6FF]/10 px-4 py-2.5 text-xs text-[#ADC6FF]"
        >
          {statusMessage}
        </div>
      )}

      {/* Workload & Coverage Table */}
      <div className="rounded-lg border border-[#2A3040] bg-[#181B24] overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
              <th scope="col" className="px-4 py-3 font-medium">Employee</th>
              <th scope="col" className="px-4 py-3 font-medium">Department</th>
              <th scope="col" className="px-4 py-3 font-medium">Workload Utilization</th>
              <th scope="col" className="px-4 py-3 font-medium">Availability</th>
              <th scope="col" className="px-4 py-3 font-medium">Coverage Delegate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#2A3040]/60">
            {visibleEmployees.map((emp) => (
              <tr key={emp.id} className="hover:bg-[#1E222E]/40">
                <td className="px-4 py-3">
                  <p className="font-medium text-[#E2E2EA]">{emp.name}</p>
                  <p className="text-xs text-[#949BA8]">
                    <span className="font-mono">{emp.id}</span> · {emp.role}
                  </p>
                </td>
                <td className="px-4 py-3 text-xs text-[#949BA8] whitespace-nowrap">
                  {emp.department}
                </td>
                <td className="px-4 py-3 min-w-[190px]">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1">
                    <span
                      className={
                        emp.utilizationPct > 100
                          ? 'text-red-400'
                          : emp.utilizationPct >= 85
                            ? 'text-amber-400'
                            : 'text-[#E2E2EA]'
                      }
                    >
                      {emp.assignedHours}h / {emp.capacity}h ({emp.utilizationPct}%)
                    </span>
                    <span className="text-[#949BA8]">{emp.taskCount} tasks</span>
                  </div>
                  <div className="h-1.5 w-full rounded bg-[#111319] overflow-hidden">
                    <div
                      className={`h-full ${
                        emp.utilizationPct > 100
                          ? 'bg-red-500'
                          : emp.utilizationPct >= 85
                            ? 'bg-amber-500'
                            : 'bg-[#ADC6FF]'
                      }`}
                      style={{ width: `${Math.min(100, emp.utilizationPct)}%` }}
                    />
                  </div>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {canManageOps ? (
                    <button
                      type="button"
                      disabled={busyEmpId === emp.id}
                      aria-pressed={emp.availability === 'out-of-office'}
                      aria-label={`Toggle availability for ${emp.name} (currently ${emp.availability})`}
                      onClick={() =>
                        updateAvailability(emp.id, {
                          availability:
                            emp.availability === 'available' ? 'out-of-office' : 'available',
                        })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        emp.availability === 'out-of-office'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'border border-[#2A3040] text-emerald-300'
                      }`}
                    >
                      {emp.availability === 'out-of-office' ? 'Out of Office' : 'Available'}
                    </button>
                  ) : (
                    <span className="text-xs text-[#949BA8]">{emp.availability}</span>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {emp.availability === 'out-of-office' && canManageOps ? (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Coverage delegate for ${emp.name}`}
                        value={emp.delegate_id || ''}
                        disabled={busyEmpId === emp.id}
                        onChange={(e) =>
                          updateAvailability(emp.id, { delegate_id: e.target.value || null })
                        }
                        className="rounded border border-[#2A3040] bg-[#111319] px-2 py-1 text-xs text-[#E2E2EA]"
                      >
                        <option value="">Select delegate...</option>
                        {workloads
                          .filter((other) => other.id !== emp.id && other.availability === 'available')
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.name} ({other.utilizationPct}%)
                            </option>
                          ))}
                      </select>
                      {emp.delegate_id && emp.overdueCount > 0 && (
                        <button
                          type="button"
                          disabled={busyEmpId === emp.id}
                          onClick={() =>
                            updateAvailability(emp.id, {
                              availability: 'out-of-office',
                              delegate_id: emp.delegate_id,
                              reassignTasksToDelegate: true,
                            })
                          }
                          className="rounded bg-[#ADC6FF] px-2.5 py-1 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF]"
                        >
                          Hand Off Urgent
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-[#949BA8]">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* RBAC Provisioning Panel */}
      {isCeoOrAdmin && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {isCeo ? (
            <form
              onSubmit={handleProvisionUser}
              className="lg:col-span-5 rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3.5"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#ADC6FF]" />
                <h2 className="text-sm font-semibold text-[#E2E2EA]">
                  Provision Executive / Admin Access (RBAC)
                </h2>
              </div>
              {rbacError && (
                <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {rbacError}
                </div>
              )}
              <div>
                <label htmlFor="rbac-new-name" className="sr-only">Full Name</label>
                <input
                  id="rbac-new-name"
                  type="text"
                  required
                  placeholder="Full Name (e.g., Vikram Malhotra)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                />
              </div>
              <div>
                <label htmlFor="rbac-new-email" className="sr-only">Corporate Email</label>
                <input
                  id="rbac-new-email"
                  type="email"
                  required
                  placeholder="Email (e.g., vikram.malhotra@naikutech.in)"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  aria-label="Account Role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                >
                  <option value="ADMIN">ADMIN (Operational Management)</option>
                  <option value="CEO">CEO (Full Executive Control)</option>
                </select>
                <input
                  type="text"
                  aria-label="Department"
                  value={newDepartment}
                  onChange={(e) => setNewDepartment(e.target.value)}
                  placeholder="Department"
                  className="rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                />
              </div>
              <div>
                <label htmlFor="rbac-new-password" className="sr-only">Temporary Password</label>
                <input
                  id="rbac-new-password"
                  type="password"
                  required
                  minLength={8}
                  placeholder="Temporary Password (min 8 chars)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3 py-2 text-xs text-[#E2E2EA]"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-md bg-[#ADC6FF] px-4 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF]"
              >
                Create RBAC Account
              </button>
            </form>
          ) : (
            <div className="lg:col-span-5 rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-2">
              <h2 className="text-sm font-semibold text-[#E2E2EA]">RBAC Account Governance</h2>
              <p className="text-xs text-[#949BA8] leading-relaxed">
                Only the CEO can provision new executive or admin login accounts. Managers and team members remain operational roster records above.
              </p>
            </div>
          )}

          <div className="lg:col-span-7 rounded-lg border border-[#2A3040] bg-[#181B24] p-5">
            <h2 className="text-sm font-semibold text-[#E2E2EA] mb-3">
              Active Command Centre Accounts ({rbacUsers.length})
            </h2>
            <div className="divide-y divide-[#2A3040]">
              {rbacUsers.map((u) => (
                <div key={u.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <p className="font-medium text-[#E2E2EA]">{u.name}</p>
                    <p className="text-[#949BA8]">{u.email}</p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-[#ADC6FF] font-semibold">{u.role}</span>
                    <p className="text-[#949BA8]">{u.department}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
