import React, { useState } from 'react';
import { Bot, Loader2, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { WorkspaceChatMessage } from '../types.ts';

const STARTER_PROMPTS = [
  'Which projects have overdue tasks blocking downstream launches, and who owns them?',
  'Summarize pending CEO approvals and their financial or compliance impact.',
  'Who is currently overloaded or out-of-office, and how should I rebalance work?',
  'If Orion slips 3 days, what critical path dependencies are affected?',
];

export const WorkspaceAssistant: React.FC = () => {
  const [messages, setMessages] = useState<WorkspaceChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    setError('');
    const nextHistory: WorkspaceChatMessage[] = [
      ...messages,
      { role: 'user', content: trimmed },
    ];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await apiFetch<{
        answer: string;
        citedEntities: string[];
        recommendedActions: string[];
        provider: string;
      }>('/api/ai/workspace-ask', {
        method: 'POST',
        body: JSON.stringify({
          question: trimmed,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      setMessages([
        ...nextHistory,
        {
          role: 'assistant',
          content: res.answer,
          citedEntities: res.citedEntities,
          recommendedActions: res.recommendedActions,
          provider: res.provider,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace AI request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-[#2A3040] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] mb-1">
            Live SQLite Grounding · 120 Tasks · 40 Team Members · Decisions & Dependencies
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Ask Your Workspace AI
          </h1>
          <p className="mt-1 text-sm text-[#949BA8]">
            Query live project bottlenecks, pending approvals, employee capacity, and dependency risks across Naiku Technologies.
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setError('');
            }}
            className="inline-flex items-center gap-1.5 self-start rounded-md border border-[#2A3040] bg-[#181B24] px-3 py-2 text-xs font-medium text-[#949BA8] hover:text-[#E2E2EA] transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            New Thread
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Starter Executive Prompts */}
        <div className="lg:col-span-4 rounded-lg border border-[#2A3040] bg-[#181B24] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#E2E2EA]">Executive Brief Starters</h2>
          <p className="text-xs text-[#949BA8]">
            Run an instant diagnostic grounded in the current SQLite operations state.
          </p>
          <div className="space-y-2 pt-1">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={loading}
                onClick={() => sendQuestion(prompt)}
                className="w-full rounded-md border border-[#2A3040] bg-[#111319] p-3 text-left text-xs text-[#E2E2EA] hover:border-[#ADC6FF] hover:text-[#ADC6FF] disabled:opacity-50 transition-colors leading-relaxed"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Interactive Conversation Thread */}
        <div className="lg:col-span-8 flex flex-col rounded-lg border border-[#2A3040] bg-[#181B24]">
          <div
            role="log"
            aria-live="polite"
            aria-label="Workspace AI conversation"
            className="min-h-[420px] max-h-[560px] overflow-y-auto p-6 space-y-5"
          >
            {messages.length === 0 ? (
              <div className="flex h-80 flex-col items-center justify-center text-center">
                <Bot className="h-9 w-9 text-[#ADC6FF] mb-3" />
                <h3 className="text-base font-semibold text-[#E2E2EA]">
                  Naiku Workspace AI Ready
                </h3>
                <p className="mt-1.5 max-w-md text-sm text-[#949BA8]">
                  Ask a question below or pick a starter prompt to inspect live blockers, owner workloads, and executive approvals.
                </p>
              </div>
            ) : (
              messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`rounded-lg p-4 ${
                    msg.role === 'user'
                      ? 'ml-8 border border-[#2A3040] bg-[#111319]'
                      : 'mr-4 border border-[#2A3040] bg-[#1E222E]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-[#949BA8] mb-2">
                    <span className="font-semibold text-[#E2E2EA]">
                      {msg.role === 'user' ? 'Executive Query' : 'Workspace AI'}
                    </span>
                    {msg.provider && <span>{msg.provider}</span>}
                  </div>
                  <div className="whitespace-pre-wrap text-sm text-[#E2E2EA] leading-relaxed">
                    {msg.content}
                  </div>

                  {msg.citedEntities && msg.citedEntities.length > 0 && (
                    <div className="mt-3 border-t border-[#2A3040] pt-2.5 text-xs text-[#949BA8]">
                      Cited records:{' '}
                      <span className="font-mono text-[#ADC6FF]">
                        {msg.citedEntities.join(' · ')}
                      </span>
                    </div>
                  )}

                  {msg.recommendedActions && msg.recommendedActions.length > 0 && (
                    <div className="mt-3 border-t border-[#2A3040] pt-2.5">
                      <p className="text-xs font-semibold text-[#E2E2EA] mb-1.5">
                        Recommended Next Actions
                      </p>
                      <ul className="space-y-1 text-xs text-[#949BA8]">
                        {msg.recommendedActions.map((act, i) => (
                          <li key={i}>
                            <span className="font-mono text-[#ADC6FF] mr-1.5">{i + 1}.</span>
                            {act}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="flex items-center gap-2.5 rounded-lg border border-[#2A3040] bg-[#1E222E] p-4 text-sm text-[#949BA8]">
                <Loader2 className="h-4 w-4 animate-spin text-[#ADC6FF]" />
                Querying SQLite workspace state and synthesizing executive response...
              </div>
            )}
          </div>

          {error && (
            <div role="alert" className="mx-6 mb-3 rounded-md border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="flex items-center gap-3 border-t border-[#2A3040] p-4"
          >
            <label htmlFor="workspace-ai-input" className="sr-only">
              Ask Workspace AI
            </label>
            <input
              id="workspace-ai-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about overdue tasks, approvals, employee workload, or project risks..."
              className="flex-1 rounded-md border border-[#2A3040] bg-[#111319] px-3.5 py-2.5 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center gap-2 rounded-md bg-[#ADC6FF] px-4 py-2.5 text-sm font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Ask AI
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
