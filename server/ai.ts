import { GoogleGenAI, Type } from '@google/genai';

export interface MeetingActionItem {
  task: string;
  owner: string;
  priority: string;
  deadline: string;
}

export interface MeetingAnalysisResult {
  title: string;
  executiveSummary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItem[];
  risksAndBlockers: string[];
  participants: string[];
  followUpQuestions: string[];
  sentiment: string;
  provider: string;
}

export interface WorkspaceChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface WorkspaceAskResult {
  answer: string;
  citedEntities: string[];
  recommendedActions: string[];
  provider: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGroqKey(): string | null {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key || key === 'MY_GROQ_API_KEY') return null;
  return key;
}

export function getAiProviderStatus() {
  return {
    groqConfigured: Boolean(getGroqKey()),
    geminiConfigured: Boolean(getGeminiClient()),
  };
}

async function callGroqJson<T>(systemPrompt: string, userPrompt: string): Promise<{ data: T; provider: string }> {
  const groqKey = getGroqKey();
  if (!groqKey) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(25000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${groqKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Groq API returned an empty response.');
  }

  return {
    data: JSON.parse(content) as T,
    provider: 'Groq (Llama 3.3 70B)',
  };
}

const GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

function isTransientCapacityError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
}

function formatAiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // Not raw JSON
  }
  return raw;
}

async function generateGeminiJson<T>(
  ai: GoogleGenAI,
  params: {
    contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
    systemInstruction: string;
    responseSchema: Record<string, unknown>;
  }
): Promise<{ data: T; provider: string }> {
  let lastError: unknown;

  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        });
        const rawText = (response.text ?? '{}').trim();
        const data = JSON.parse(rawText) as T;
        return {
          data,
          provider: model === 'gemini-4-hydrogen' ? 'Gemini 4 Hydrogen' : 'Gemini 3.1 Flash Lite',
        };
      } catch (err) {
        lastError = err;
        if (!isTransientCapacityError(err)) {
          throw new Error(formatAiError(err));
        }
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
  }

  throw new Error(formatAiError(lastError));
}

export async function analyzeMeetingOrDocument(params: {
  contentText?: string;
  fileBuffer?: Buffer;
  fileMimeType?: string;
  fileName?: string;
  focusLens: string;
  mode: 'public-demo' | 'private';
}): Promise<MeetingAnalysisResult> {
  const { contentText, fileBuffer, fileMimeType, fileName, focusLens, mode } = params;

  const isBinaryDocument = Boolean(
    fileBuffer &&
      fileMimeType &&
      !fileMimeType.startsWith('text/') &&
      fileMimeType !== 'application/json' &&
      fileMimeType !== 'application/csv'
  );

  const decodedText =
    contentText?.trim() ||
    (!isBinaryDocument && fileBuffer ? fileBuffer.toString('utf-8').trim() : '');

  if (!decodedText && !isBinaryDocument) {
    throw new Error('Please provide meeting notes, a transcript, or upload a supported document.');
  }

  const systemInstruction = `You are an executive chief-of-staff AI analyzing a ${
    mode === 'public-demo' ? 'user-submitted' : 'Naiku Technologies'
  } meeting transcript or strategic document.
Focus lens requested by user: "${focusLens}".
Extract concrete, non-generic insights strictly grounded in the provided document or transcript.
Return valid JSON matching the exact schema requested. For any missing deadlines or owners, use "Unassigned" or "TBD" rather than fabricating names.`;

  const jsonContractInstruction = `Respond strictly as JSON with keys:
- title (string: concise 5-9 word executive title)
- executiveSummary (string: 2-4 crisp sentences summarizing core outcomes and stakes)
- keyDecisions (array of strings)
- actionItems (array of objects: { task, owner, priority ("P0"|"P1"|"P2"), deadline })
- risksAndBlockers (array of strings)
- participants (array of strings: names or roles mentioned)
- followUpQuestions (array of strings: 2-3 high-leverage executive follow-up questions)
- sentiment (string: e.g. "Aligned / Confident", "Urgent / Escalated", "Cautious / Mixed")`;

  if (!isBinaryDocument && getGroqKey()) {
    try {
      const userPrompt = `${jsonContractInstruction}\n\nDocument/Transcript (${fileName || 'Pasted Input'}):\n"""\n${decodedText.slice(0, 32000)}\n"""`;
      const { data, provider } = await callGroqJson<Omit<MeetingAnalysisResult, 'provider'>>(
        systemInstruction,
        userPrompt
      );
      return normalizeAnalysisResult(data, provider);
    } catch (groqErr) {
      if (!getGeminiClient()) {
        throw groqErr;
      }
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'AI provider key is not configured on the server. Set GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.'
    );
  }

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (isBinaryDocument && fileBuffer && fileMimeType) {
    parts.push({
      inlineData: {
        mimeType: fileMimeType,
        data: fileBuffer.toString('base64'),
      },
    });
    parts.push({
      text: `Analyze the attached file "${fileName || 'document'}" using the focus lens "${focusLens}". ${
        decodedText ? `Additional context from user:\n${decodedText}` : ''
      }`,
    });
  } else {
    parts.push({
      text: `Analyze this ${fileName ? `file ("${fileName}")` : 'meeting transcript / document'} using the focus lens "${focusLens}":\n\n${decodedText.slice(0, 60000)}`,
    });
  }

  const { data, provider } = await generateGeminiJson<Omit<MeetingAnalysisResult, 'provider'>>(ai, {
    contents: { parts },
    systemInstruction,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        executiveSummary: { type: Type.STRING },
        keyDecisions: { type: Type.ARRAY, items: { type: Type.STRING } },
        actionItems: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              task: { type: Type.STRING },
              owner: { type: Type.STRING },
              priority: { type: Type.STRING },
              deadline: { type: Type.STRING },
            },
            required: ['task', 'owner', 'priority', 'deadline'],
          },
        },
        risksAndBlockers: { type: Type.ARRAY, items: { type: Type.STRING } },
        participants: { type: Type.ARRAY, items: { type: Type.STRING } },
        followUpQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        sentiment: { type: Type.STRING },
      },
      required: [
        'title',
        'executiveSummary',
        'keyDecisions',
        'actionItems',
        'risksAndBlockers',
        'participants',
        'followUpQuestions',
        'sentiment',
      ],
    },
  });

  return normalizeAnalysisResult(data, provider);
}

function normalizeAnalysisResult(
  raw: Partial<Omit<MeetingAnalysisResult, 'provider'>>,
  provider: string
): MeetingAnalysisResult {
  return {
    title: raw.title || 'Executive Document & Meeting Summary',
    executiveSummary: raw.executiveSummary || 'Summary generated.',
    keyDecisions: Array.isArray(raw.keyDecisions) ? raw.keyDecisions : [],
    actionItems: Array.isArray(raw.actionItems) ? raw.actionItems : [],
    risksAndBlockers: Array.isArray(raw.risksAndBlockers) ? raw.risksAndBlockers : [],
    participants: Array.isArray(raw.participants) ? raw.participants : [],
    followUpQuestions: Array.isArray(raw.followUpQuestions) ? raw.followUpQuestions : [],
    sentiment: raw.sentiment || 'Analytical',
    provider,
  };
}

export async function answerWorkspaceQuestion(params: {
  question: string;
  history: WorkspaceChatMessage[];
  workspaceContext: string;
}): Promise<WorkspaceAskResult> {
  const { question, history, workspaceContext } = params;

  const systemInstruction = `You are the Naiku Technologies Workspace AI Assistant serving the CEO and executive team.
You have direct access to Naiku Technologies' live operational database snapshot below.
Rules:
1. Ground every claim in exact IDs, employee names, task IDs (TSK-*), decision IDs (DEC-*), hours, and statuses from the snapshot.
2. Never invent tasks, people, budgets, or statuses not present in the snapshot.
3. Provide crisp, executive-ready answers with clear priority rankings when asked about risks, workload, or blockers.
4. Respond strictly as JSON matching:
{
  "answer": "markdown-free or clean concise multi-paragraph executive response",
  "citedEntities": ["TSK-001", "EMP-012", "DEC-001"],
  "recommendedActions": ["concise action 1", "concise action 2"]
}

LIVE WORKSPACE SNAPSHOT:
${workspaceContext}`;

  const historyText = history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Executive' : 'Workspace AI'}: ${m.content}`)
    .join('\n');

  const combinedPrompt = `${historyText ? `Recent conversation:\n${historyText}\n\n` : ''}Current Executive Question: ${question}`;

  if (getGroqKey()) {
    try {
      const { data, provider } = await callGroqJson<Omit<WorkspaceAskResult, 'provider'>>(
        systemInstruction,
        combinedPrompt
      );
      return {
        answer: data.answer || 'No response generated.',
        citedEntities: Array.isArray(data.citedEntities) ? data.citedEntities : [],
        recommendedActions: Array.isArray(data.recommendedActions) ? data.recommendedActions : [],
        provider,
      };
    } catch (groqErr) {
      if (!getGeminiClient()) {
        throw groqErr;
      }
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'AI provider key is not configured on the server. Set GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.'
    );
  }

  const { data, provider } = await generateGeminiJson<Omit<WorkspaceAskResult, 'provider'>>(ai, {
    contents: combinedPrompt,
    systemInstruction,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: { type: Type.STRING },
        citedEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['answer', 'citedEntities', 'recommendedActions'],
    },
  });

  return {
    answer: data.answer || 'No response generated.',
    citedEntities: Array.isArray(data.citedEntities) ? data.citedEntities : [],
    recommendedActions: Array.isArray(data.recommendedActions) ? data.recommendedActions : [],
    provider,
  };
}
