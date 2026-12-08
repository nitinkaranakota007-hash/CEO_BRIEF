import React, { useEffect, useId, useState } from 'react';
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api.ts';
import type { AuthStatus, AuthUser } from '../types.ts';

const DEMO_CEO_EMAIL = 'aarav.sharma@naikutech.in';

interface DemoLoginCardProps {
  authStatus: AuthStatus;
  onSuccess: (user: AuthUser) => void;
  onStayPublic?: () => void;
  isModal?: boolean;
}

export const DemoLoginCard: React.FC<DemoLoginCardProps> = ({
  authStatus,
  onSuccess,
  onStayPublic,
  isModal = false,
}) => {
  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState(DEMO_CEO_EMAIL);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleDemoAutoLogin = async () => {
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/demo-login', {
        method: 'POST',
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const normalizedEmail = email.trim().toLowerCase();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: normalizedEmail, password }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Hackathon Demo Quick-Access Box */}
      <div className="rounded-md border border-[#ADC6FF]/35 bg-[#111319] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#ADC6FF]">
              Hackathon Demo CEO Account
            </p>
            <p className="mt-1 text-xs text-[#949BA8]">
              Pre-configured with full CEO & Admin permissions across all Naiku modules.
            </p>
          </div>
          <ShieldCheck className="h-5 w-5 text-[#ADC6FF] shrink-0" aria-hidden="true" />
        </div>

        <div className="border-t border-[#2A3040] pt-3 text-xs">
          <span className="text-[#949BA8]">Demo CEO Account: </span>
          <span className="font-mono text-[#E2E2EA]">{DEMO_CEO_EMAIL}</span>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={handleDemoAutoLogin}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-[#ADC6FF] px-4 py-2.5 text-sm font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-60 transition-colors"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Signing In as CEO...
            </>
          ) : (
            'Auto-Login as CEO (Full Access)'
          )}
        </button>
      </div>

      {/* Standard RBAC Credential Form */}
      <form onSubmit={handleFormSubmit} className="space-y-3.5 border-t border-[#2A3040] pt-4">
        <p className="text-xs font-medium text-[#949BA8]">
          Or sign in with a provisioned CEO / Admin RBAC account
        </p>

        {error && (
          <div
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-300"
          >
            {error}
          </div>
        )}

        <div>
          <label htmlFor={emailId} className="block text-xs font-medium text-[#949BA8] mb-1">
            Corporate Email
          </label>
          <input
            id={emailId}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required={!authStatus.hasEnvPasscode}
            className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3.5 py-2 text-sm text-[#E2E2EA] focus:border-[#ADC6FF] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor={passwordId} className="block text-xs font-medium text-[#949BA8] mb-1">
            Password / Executive Passcode
          </label>
          <input
            id={passwordId}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter RBAC password or executive passcode"
            required
            className="w-full rounded-md border border-[#2A3040] bg-[#111319] px-3.5 py-2 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-1">
          {onStayPublic && (
            <button
              type="button"
              onClick={onStayPublic}
              className="rounded-md border border-[#2A3040] px-4 py-2 text-xs font-medium text-[#949BA8] hover:text-[#E2E2EA] transition-colors whitespace-nowrap shrink-0"
            >
              {isModal ? 'Cancel' : 'Back'}
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md border border-[#2A3040] bg-[#1E222E] px-4 py-2 text-xs font-semibold text-[#E2E2EA] hover:border-[#ADC6FF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            Sign In with Credentials
          </button>
        </div>
      </form>
    </div>
  );
};

interface AuthModalProps {
  open: boolean;
  authStatus: AuthStatus;
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, authStatus, onClose, onSuccess }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md border border-[#2A3040] bg-[#181B24] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2A3040] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-[#ADC6FF]" aria-hidden="true" />
            <h2 id="auth-modal-title" className="text-lg font-semibold text-[#E2E2EA]">
              Naiku Executive Demo Login
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[#949BA8] hover:bg-[#232836] hover:text-[#E2E2EA] transition-colors"
            aria-label="Close sign-in dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6">
          <DemoLoginCard
            authStatus={authStatus}
            onSuccess={onSuccess}
            onStayPublic={onClose}
            isModal
          />
        </div>
      </div>
    </div>
  );
};
