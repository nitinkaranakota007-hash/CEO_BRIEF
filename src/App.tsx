import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  ClipboardCheck,
  FileText,
  GitBranch,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken, setOnUnauthorized } from './api.ts';
import { AuthModal, DemoLoginCard } from './components/AuthModal.tsx';
import { CeoDailyBrief } from './components/CeoDailyBrief.tsx';
import {
  ExecutiveDecisionRegister,
  ProjectDependencyTracker,
} from './components/DecisionsAndDependencies.tsx';
import { OrganisationTimeline, WhatIfSimulator } from './components/SimulatorAndTimeline.tsx';
import { SmartMeetingIntelligence } from './components/SmartMeetingIntelligence.tsx';
import { TeamAndAccess } from './components/TeamAndAccess.tsx';
import { WorkspaceAssistant } from './components/WorkspaceAssistant.tsx';
import type { AuthStatus, AuthUser, DashboardOverview, NavTab } from './types.ts';

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'ceo-brief', label: 'CEO Daily Brief', icon: LayoutDashboard },
  { id: 'workspace-ai', label: 'Ask Workspace AI', icon: Bot },
  { id: 'meeting-intelligence', label: 'Meeting Intelligence', icon: FileText },
  { id: 'decisions', label: 'Decision Register', icon: ClipboardCheck },
  { id: 'dependencies', label: 'Project Dependencies', icon: GitBranch },
  { id: 'simulator', label: 'What-If Simulator', icon: SlidersHorizontal },
  { id: 'timeline', label: 'Activity Timeline', icon: Activity },
  { id: 'team-access', label: 'Team & Access', icon: Users },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('ceo-brief');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    authenticated: false,
    user: null,
    needsBootstrap: false,
    hasEnvPasscode: false,
  });
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [bootingAuth, setBootingAuth] = useState(true);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
    } catch {
      // Ignore transient boot failure
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const data = await apiFetch<DashboardOverview>('/api/dashboard/overview');
      setOverview(data);
    } catch {
      setOverview(null);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setOnUnauthorized(() => {
      setAuthStatus((prev) => ({ ...prev, authenticated: false, user: null }));
      setOverview(null);
      setActiveTab('ceo-brief');
    });

    (async () => {
      try {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/demo-login', {
          method: 'POST',
        });
        if (!active) return;
        setAuthToken(res.token);
        setAuthStatus({
          authenticated: true,
          user: res.user,
          needsBootstrap: false,
          hasEnvPasscode: false,
        });
      } catch {
        if (active) {
          await refreshAuthStatus();
        }
      } finally {
        if (active) {
          setBootingAuth(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [refreshAuthStatus]);

  useEffect(() => {
    if (authStatus.authenticated && authStatus.user) {
      loadOverview();
    } else {
      setOverview(null);
    }
  }, [authStatus.authenticated, authStatus.user, loadOverview]);

  const handleAuthSuccess = (user: AuthUser) => {
    setAuthStatus((prev) => ({
      ...prev,
      authenticated: true,
      user,
      needsBootstrap: false,
    }));
    setAuthModalOpen(false);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Best-effort revocation
    }
    setAuthToken(null);
    setOverview(null);
    setActiveTab('ceo-brief');
    await refreshAuthStatus();
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const user = authStatus.user;

  const renderMainContent = () => {
    if (bootingAuth && !user) {
      return (
        <div className="space-y-6" aria-busy="true" aria-label="Loading CEO Command Centre">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
            ))}
          </div>
          <div className="h-80 animate-pulse rounded-lg border border-[#2A3040] bg-[#181B24]" />
        </div>
      );
    }

    if (!user) {
      return (
        <div className="mx-auto max-w-lg rounded-lg border border-[#2A3040] bg-[#181B24] p-6 sm:p-8 mt-6">
          <div className="mb-5 border-b border-[#2A3040] pb-4">
            <p className="text-xs font-medium text-[#ADC6FF] mb-1">
              Executive Operations Gate · {currentNav.label}
            </p>
            <h1 className="text-xl font-semibold text-[#E2E2EA]">
              Sign In — Naiku CEO Command Centre
            </h1>
            <p className="mt-1 text-sm text-[#949BA8]">
              Click Auto-Login as CEO for immediate full access or sign in with a provisioned RBAC account.
            </p>
          </div>
          <DemoLoginCard
            authStatus={authStatus}
            onSuccess={handleAuthSuccess}
          />
        </div>
      );
    }

    switch (activeTab) {
      case 'ceo-brief':
        return (
          <CeoDailyBrief
            overview={overview}
            loading={loadingOverview}
            user={user}
            onRefresh={loadOverview}
          />
        );
      case 'workspace-ai':
        return <WorkspaceAssistant />;
      case 'meeting-intelligence':
        return (
          <SmartMeetingIntelligence
            user={user}
            onRequestAuth={() => setAuthModalOpen(true)}
            onTaskPromoted={loadOverview}
          />
        );
      case 'decisions':
        return <ExecutiveDecisionRegister user={user} onDataChanged={loadOverview} />;
      case 'dependencies':
        return <ProjectDependencyTracker user={user} onDataChanged={loadOverview} />;
      case 'simulator':
        return (
          <WhatIfSimulator
            user={user}
            workloads={overview?.workloads || []}
            onDataChanged={loadOverview}
          />
        );
      case 'timeline':
        return <OrganisationTimeline />;
      case 'team-access':
        return (
          <TeamAndAccess
            user={user}
            workloads={overview?.workloads || []}
            onRefresh={loadOverview}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-[#111319] text-[#E2E2EA] flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-[#ADC6FF] focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#081B3A]"
      >
        Skip to main content
      </a>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#2A3040] bg-[#141720]">
        <div className="flex h-16 items-center border-b border-[#2A3040] px-6">
          <span className="font-display text-base font-semibold tracking-tight text-[#E2E2EA] whitespace-nowrap">
            Naiku Command Centre
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-4 overflow-y-auto" aria-label="Workspace Navigation">
          <p className="px-3 pb-1.5 text-xs font-medium text-[#949BA8]">
            Executive Operations {user || bootingAuth ? '· Unlocked' : '· Sign In'}
          </p>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#ADC6FF] text-[#081B3A]'
                    : 'text-[#949BA8] hover:bg-[#1C202C] hover:text-[#E2E2EA]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {!user && !bootingAuth && <Lock className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#2A3040] p-4 text-xs text-[#949BA8]">
          {user ? (
            <div className="space-y-2">
              <div>
                <p className="font-medium text-[#E2E2EA] truncate">{user.name}</p>
                <p className="truncate">{user.role} · {user.department}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#2A3040] px-3 py-1.5 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          ) : bootingAuth ? (
            <div className="text-xs text-[#949BA8]">Signing in as CEO...</div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="w-full rounded-md bg-[#ADC6FF] px-3 py-2 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] transition-colors"
            >
              Demo CEO Login
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 w-72 border-r border-[#2A3040] bg-[#141720] p-4 flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-[#2A3040]">
              <span className="font-display text-base font-semibold text-[#E2E2EA]">
                Naiku Command Centre
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#949BA8] hover:text-[#E2E2EA]"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="mt-4 flex-1 space-y-1 overflow-y-auto" aria-label="Mobile Workspace Navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium ${
                      active
                        ? 'bg-[#ADC6FF] text-[#081B3A]'
                        : 'text-[#949BA8] hover:bg-[#1C202C] hover:text-[#E2E2EA]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {item.label}
                    </span>
                    {!user && !bootingAuth && <Lock className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-8 border-b border-[#2A3040] bg-[#111319]/95 px-4 sm:px-8 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-2 text-[#949BA8] hover:bg-[#181B24] hover:text-[#E2E2EA] lg:hidden"
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-[#949BA8] hidden sm:inline">Naiku Technologies</span>
              <span className="text-[#949BA8] hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-medium text-[#E2E2EA] truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-md border border-[#2A3040] bg-[#181B24] px-3.5 py-1.5 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors whitespace-nowrap shrink-0"
              >
                Sign Out ({user.role})
              </button>
            ) : bootingAuth ? null : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-md bg-[#ADC6FF] px-4 py-1.5 text-xs font-semibold text-[#081B3A] hover:bg-[#C4D7FF] transition-colors whitespace-nowrap shrink-0"
              >
                Demo CEO Login
              </button>
            )}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-6 sm:px-8 lg:py-8 max-w-[1400px] w-full mx-auto focus:outline-none">
          {renderMainContent()}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        authStatus={authStatus}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
