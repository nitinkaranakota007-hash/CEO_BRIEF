import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  FolderPlus,
  History,
  Loader2,
  Paperclip,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import type {
  AuthUser,
  MeetingAnalysisResult,
  PublicMeetingSample,
} from '../types.ts';

interface SmartMeetingIntelligenceProps {
  user: AuthUser | null;
  onRequestAuth: () => void;
  onTaskPromoted?: () => void;
}

const FOCUS_LENSES = [
  'Executive Brief',
  'Technical Risks & Action Items',
  'Compliance & Executive Sign-Offs',
  'Budget & Go-To-Market',
];

export const SmartMeetingIntelligence: React.FC<SmartMeetingIntelligenceProps> = ({
  user,
  onRequestAuth,
  onTaskPromoted,
}) => {
  const [samples, setSamples] = useState<PublicMeetingSample[]>([]);
  const [content, setContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [focusLens, setFocusLens] = useState(FOCUS_LENSES[0]);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<MeetingAnalysisResult | null>(null);
  const [savedBriefs, setSavedBriefs] = useState<MeetingAnalysisResult[]>([]);
  const [copied, setCopied] = useState(false);
  const [promotedKeys, setPromotedKeys] = useState<Record<string, string>>({});
  const [promotingKey, setPromotingKey] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    apiFetch<{ samples: PublicMeetingSample[] }>('/api/public/meeting-intelligence/samples')
      .then((res) => {
        setSamples(res.samples || []);
        if (res.samples?.length && !content) {
          setContent(res.samples[0].content);
          setFocusLens(res.samples[0].focusLens);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) {
      setSavedBriefs([]);
      return;
    }
    apiFetch<{ analyses: MeetingAnalysisResult[] }>('/api/meeting-intelligence')
      .then((res) => {
        setSavedBriefs(res.analyses || []);
        if (!result && res.analyses?.length) {
          setResult(res.analyses[0]);
        }
      })
      .catch(() => {});
  }, [user]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    setError('');
    setSelectedFile(file);
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!content.trim() && !selectedFile) {
      setError('Paste a meeting transcript/document or upload a file to analyze.');
      return;
    }

    setError('');
    setAnalyzing(true);
    setPromotedKeys({});

    try {
      const formData = new FormData();
      formData.append('content', content);
      formData.append('focusLens', focusLens);
      if (selectedFile) {
        formData.append('file', selectedFile);
      }

      const endpoint = user
        ? '/api/meeting-intelligence/analyze'
        : '/api/public/meeting-intelligence/analyze';

      const res = await apiFetch<{
        id?: string | null;
        analysis: MeetingAnalysisResult;
        analyzedAt: string;
        fileName?: string | null;
      }>(endpoint, {
        method: 'POST',
        body: formData,
      });

      const enriched: MeetingAnalysisResult = {
        ...res.analysis,
        id: res.id || null,
        fileName: res.fileName || selectedFile?.name || null,
        focusLens,
        createdAt: res.analyzedAt,
      };
      setResult(enriched);

      if (user) {
        const archive = await apiFetch<{ analyses: MeetingAnalysisResult[] }>(
          '/api/meeting-intelligence'
        );
        setSavedBriefs(archive.analyses || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to summarize document.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCopyMarkdown = () => {
    if (!result) return;
    const lines = [
      `# ${result.title}`,
      `Engine: ${result.provider} | Sentiment: ${result.sentiment}`,
      '',
      '## Executive Summary',
      result.executiveSummary,
      '',
      '## Key Decisions',
      ...(result.keyDecisions.length ? result.keyDecisions.map((d) => `- ${d}`) : ['- None recorded']),
      '',
      '## Action Items',
      ...(result.actionItems.length
        ? result.actionItems.map((a) => `- [${a.priority}] ${a.task} — Owner: ${a.owner} (Due: ${a.deadline})`)
        : ['- None recorded']),
      '',
      '## Risks & Blockers',
      ...(result.risksAndBlockers.length
        ? result.risksAndBlockers.map((r) => `- ${r}`)
        : ['- None flagged']),
    ];
    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const handlePromoteTask = async (idx: number, task: string, owner: string, deadline: string) => {
    if (!user || !result?.id) return;
    const key = `${result.id}-${idx}`;
    setPromotingKey(key);
    try {
      const res = await apiFetch<{ id: string }>(
        `/api/meeting-intelligence/${result.id}/promote-task`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: task,
            owner: owner === 'Unassigned' ? 'Vikram Malhotra' : owner,
            due: deadline === 'TBD' ? 'Dec 15' : deadline,
            project: 'Orion',
          }),
        }
      );
      setPromotedKeys((prev) => ({ ...prev, [key]: res.id }));
      onTaskPromoted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not promote action item.');
    } finally {
      setPromotingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section Lead Banner */}
      <div className="flex flex-col gap-4 border-b border-[#2A3040] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium text-[#ADC6FF] tracking-wide mb-1">
            Executive Workspace · Saved to SQLite Archive
          </p>
          <h1 className="text-2xl font-semibold text-[#E2E2EA] tracking-tight">
            Smart Meeting Intelligence & AI Document Summarizer
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#949BA8] leading-relaxed">
            Upload a document (.txt, .md, .csv, .json, .pdf) or paste a meeting transcript to extract executive decisions, action items, owners, deadlines, and operational risks.
          </p>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Left: Input & Document Uploader */}
        <form
          onSubmit={handleAnalyze}
          className="xl:col-span-5 space-y-4 rounded-lg border border-[#2A3040] bg-[#181B24] p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#E2E2EA]">Source Transcript or Document</h2>
            <button
              type="button"
              onClick={() => {
                setContent('');
                setSelectedFile(null);
                setError('');
              }}
              className="inline-flex items-center gap-1 text-xs text-[#949BA8] hover:text-[#E2E2EA] transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>

          {/* Sample Transcript Starters */}
          {samples.length > 0 && (
            <div>
              <span className="block text-xs text-[#949BA8] mb-2">Load Sample Scenario</span>
              <div className="flex flex-wrap gap-1.5">
                {samples.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setContent(s.content);
                      setFocusLens(s.focusLens);
                      setSelectedFile(null);
                      setError('');
                    }}
                    className="rounded-md border border-[#2A3040] bg-[#111319] px-3 py-1.5 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] hover:text-[#ADC6FF] transition-colors whitespace-nowrap"
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* File Dropzone */}
          <div
            role="button"
            tabIndex={0}
            aria-label={selectedFile ? `Selected file ${selectedFile.name}. Press Enter to replace file.` : 'Drop document here or press Enter to browse files'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFilePick(f);
            }}
            className={`rounded-md border border-dashed p-4 transition-colors ${
              isDragging
                ? 'border-[#ADC6FF] bg-[#ADC6FF]/10'
                : 'border-[#2A3040] bg-[#111319]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Upload transcript or document file"
              accept=".txt,.md,.csv,.json,.pdf,.log,.tsv"
              onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
              className="hidden"
            />
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Paperclip className="h-4 w-4 text-[#ADC6FF] shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#E2E2EA]">{selectedFile.name}</p>
                    <p className="font-mono text-xs text-[#949BA8] tabular-nums">
                      {(selectedFile.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="text-xs text-red-400 hover:text-red-300 whitespace-nowrap shrink-0"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Upload className="h-4 w-4 text-[#949BA8] shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-[#E2E2EA]">
                      Drop document here or browse
                    </p>
                    <p className="text-xs text-[#949BA8]">
                      Supports PDF, TXT, Markdown, CSV, JSON (max 10 MB)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-md border border-[#2A3040] bg-[#181B24] px-3 py-1.5 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors whitespace-nowrap shrink-0"
                >
                  Choose File
                </button>
              </div>
            )}
          </div>

          {/* Textarea */}
          <div>
            <label htmlFor="meeting-text" className="block text-xs text-[#949BA8] mb-1.5">
              Transcript / Meeting Notes / Document Text
            </label>
            <textarea
              id="meeting-text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={10}
              placeholder="Paste meeting notes, board memos, or additional instructions for the uploaded document..."
              className="w-full rounded-md border border-[#2A3040] bg-[#111319] p-3.5 text-sm text-[#E2E2EA] placeholder-[#848C9B] focus:border-[#ADC6FF] focus:outline-none leading-relaxed"
            />
          </div>

          {/* Focus Lens Segmented Selector */}
          <div>
            <span id="focus-lens-label" className="block text-xs text-[#949BA8] mb-1.5">Analysis Focus Lens</span>
            <div
              role="radiogroup"
              aria-labelledby="focus-lens-label"
              className="grid grid-cols-2 gap-1.5"
            >
              {FOCUS_LENSES.map((lens) => (
                <button
                  key={lens}
                  type="button"
                  role="radio"
                  aria-checked={focusLens === lens}
                  onClick={() => setFocusLens(lens)}
                  className={`rounded-md px-3 py-2 text-left text-xs font-medium transition-colors truncate ${
                    focusLens === lens
                      ? 'bg-[#ADC6FF] text-[#081B3A]'
                      : 'border border-[#2A3040] bg-[#111319] text-[#949BA8] hover:text-[#E2E2EA]'
                  }`}
                >
                  {lens}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={analyzing}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-[#ADC6FF] px-4 py-2.5 text-sm font-semibold text-[#081B3A] hover:bg-[#C4D7FF] disabled:opacity-60 transition-colors"
          >
            {analyzing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Summarizing with AI...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Generate Executive Summary
              </>
            )}
          </button>
        </form>

        {/* Right: Structured AI Output */}
        <div className="xl:col-span-7 space-y-5">
          {!result && !analyzing && (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-10 text-center">
              <FileText className="mx-auto h-9 w-9 text-[#949BA8] mb-3" />
              <h3 className="text-base font-semibold text-[#E2E2EA]">
                Ready to Summarize Meetings & Documents
              </h3>
              <p className="mt-1.5 mx-auto max-w-md text-sm text-[#949BA8]">
                Click Generate Executive Summary on the sample transcript or upload your own PDF, Markdown, CSV, or text file.
              </p>
            </div>
          )}

          {analyzing && (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-8 space-y-4">
              <div className="h-5 w-2/3 animate-pulse rounded bg-[#232836]" />
              <div className="h-4 w-full animate-pulse rounded bg-[#232836]" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-[#232836]" />
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div className="h-24 animate-pulse rounded bg-[#232836]" />
                <div className="h-24 animate-pulse rounded bg-[#232836]" />
              </div>
            </div>
          )}

          {result && !analyzing && (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] divide-y divide-[#2A3040]">
              {/* Header & Metadata (zero pills, unboxed text with middot separators) */}
              <div className="p-6 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#949BA8] mb-1.5">
                      <span>{result.provider}</span>
                      <span aria-hidden="true">·</span>
                      <span>{result.sentiment}</span>
                      {result.fileName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{result.fileName}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-xl font-semibold text-[#E2E2EA]">{result.title}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyMarkdown}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#2A3040] bg-[#111319] px-3 py-1.5 text-xs font-medium text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors whitespace-nowrap shrink-0"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied Markdown' : 'Copy Markdown'}
                  </button>
                </div>
                <p className="text-sm text-[#E2E2EA]/90 leading-relaxed pt-1">
                  {result.executiveSummary}
                </p>
                {result.participants.length > 0 && (
                  <p className="text-xs text-[#949BA8] pt-1">
                    Participants: {result.participants.join(' · ')}
                  </p>
                )}
              </div>

              {/* Decisions & Risks */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#2A3040]">
                <div className="p-6">
                  <h3 className="text-sm font-semibold text-[#E2E2EA] mb-3">
                    Key Decisions ({result.keyDecisions.length})
                  </h3>
                  {result.keyDecisions.length === 0 ? (
                    <p className="text-xs text-[#949BA8]">No explicit decisions captured.</p>
                  ) : (
                    <ul className="space-y-2.5 text-sm text-[#E2E2EA]/90">
                      {result.keyDecisions.map((dec, i) => (
                        <li key={i} className="flex gap-2.5">
                          <span className="font-mono text-xs text-[#ADC6FF] pt-0.5 tabular-nums">
                            {String(i + 1).padStart(2, '0')}.
                          </span>
                          <span>{dec}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-6">
                  <h3 className="text-sm font-semibold text-[#E2E2EA] mb-3">
                    Risks & Blockers ({result.risksAndBlockers.length})
                  </h3>
                  {result.risksAndBlockers.length === 0 ? (
                    <p className="text-xs text-[#949BA8]">No risks flagged.</p>
                  ) : (
                    <ul className="space-y-2.5 text-sm text-[#E2E2EA]/90">
                      {result.risksAndBlockers.map((risk, i) => (
                        <li key={i} className="flex gap-2.5">
                          <span className="font-mono text-xs text-amber-400 pt-0.5 tabular-nums">
                            R{i + 1}
                          </span>
                          <span>{risk}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Action Items Table */}
              <div className="p-6">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-[#E2E2EA]">
                    Action Items ({result.actionItems.length})
                  </h3>
                  {!user && result.actionItems.length > 0 && (
                    <span className="text-xs text-[#949BA8]">
                      Sign in to promote items into Naiku Tasks
                    </span>
                  )}
                </div>

                {result.actionItems.length === 0 ? (
                  <p className="text-xs text-[#949BA8]">No action items extracted.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[#2A3040] text-xs text-[#949BA8]">
                          <th scope="col" className="py-2 pr-3 font-medium">Priority</th>
                          <th scope="col" className="py-2 pr-3 font-medium">Task</th>
                          <th scope="col" className="py-2 pr-3 font-medium">Owner</th>
                          <th scope="col" className="py-2 pr-3 font-medium text-right">Due</th>
                          {user && result.id && <th scope="col" className="py-2 pl-3 font-medium text-right">Workspace</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2A3040]/60">
                        {result.actionItems.map((item, idx) => {
                          const key = `${result.id}-${idx}`;
                          const promotedId = promotedKeys[key];
                          return (
                            <tr key={idx} className="hover:bg-[#1E222E]/60">
                              <td className="py-2.5 pr-3 font-mono text-xs font-semibold tabular-nums text-[#ADC6FF]">
                                {item.priority}
                              </td>
                              <td className="py-2.5 pr-3 text-[#E2E2EA]">{item.task}</td>
                              <td className="py-2.5 pr-3 text-[#949BA8] whitespace-nowrap">{item.owner}</td>
                              <td className="py-2.5 pr-3 text-right font-mono text-xs text-[#949BA8] tabular-nums whitespace-nowrap">
                                {item.deadline}
                              </td>
                              {user && result.id && (
                                <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                                  {promotedId ? (
                                    <span className="font-mono text-xs text-emerald-400">
                                      Added {promotedId}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={promotingKey === key}
                                      onClick={() =>
                                        handlePromoteTask(idx, item.task, item.owner, item.deadline)
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-[#2A3040] px-2.5 py-1 text-xs text-[#E2E2EA] hover:border-[#ADC6FF] transition-colors"
                                    >
                                      <FolderPlus className="h-3 w-3" />
                                      Promote
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Follow-up Questions */}
              {result.followUpQuestions.length > 0 && (
                <div className="p-6">
                  <h3 className="text-sm font-semibold text-[#E2E2EA] mb-2.5">
                    Executive Follow-Up Questions
                  </h3>
                  <ul className="space-y-1.5 text-sm text-[#949BA8]">
                    {result.followUpQuestions.map((q, i) => (
                      <li key={i}>
                        <span className="font-mono text-xs text-[#ADC6FF] mr-2">?</span>
                        {q}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Private Saved Briefs History (Authenticated Users Only) */}
          {user && savedBriefs.length > 0 && (
            <div className="rounded-lg border border-[#2A3040] bg-[#181B24] p-5">
              <div className="flex items-center gap-2 mb-3">
                <History className="h-4 w-4 text-[#ADC6FF]" />
                <h3 className="text-sm font-semibold text-[#E2E2EA]">
                  Saved Workspace Meeting Briefs ({savedBriefs.length})
                </h3>
              </div>
              <div className="divide-y divide-[#2A3040]">
                {savedBriefs.map((brief) => (
                  <button
                    key={brief.id || brief.title}
                    type="button"
                    onClick={() => setResult(brief)}
                    className="flex w-full items-center justify-between gap-4 py-2.5 text-left hover:bg-[#1E222E]/60 px-2 rounded transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#E2E2EA]">{brief.title}</p>
                      <p className="text-xs text-[#949BA8] truncate">
                        {brief.provider} · {brief.sentiment} · {brief.createdBy || 'Executive'}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#949BA8] tabular-nums shrink-0">
                      {brief.createdAt ? brief.createdAt.slice(0, 10) : ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
