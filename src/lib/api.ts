import { auth } from './firebase';
import type { AiMode, ConversationSummaryResult, ResponseStyle } from '../types';

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  return user.getIdToken();
}

export async function streamAiChat(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  mode: AiMode;
  preferences?: {
    preferredLanguage?: string;
    responseStyle?: ResponseStyle;
    personalizationNotes?: string;
  };
  documentContext?: Array<{ fileName: string; text: string; score?: number }>;
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      messages: params.messages,
      mode: params.mode,
      preferences: params.preferences,
      documentContext: params.documentContext,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `AI request failed (${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming not supported by response.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload) continue;
      const parsed = JSON.parse(payload) as {
        delta?: string;
        done?: boolean;
        error?: string;
      };
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      if (parsed.delta) {
        fullText += parsed.delta;
        params.onDelta(parsed.delta);
      }
    }
  }

  return fullText;
}

export async function embedTexts(params: {
  texts: string[];
  summarizeFullText?: string;
  fileName?: string;
}): Promise<{ embeddings: number[][]; summary: string }> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/embed', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to generate document embeddings');
  }
  return res.json();
}

export async function summarizeConversation(params: {
  transcript: string;
  contextType: 'ai' | 'group' | 'document';
  language?: string;
}): Promise<ConversationSummaryResult> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/summarize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to summarize conversation');
  }
  return res.json();
}

export async function requestMessageAssist(params: {
  draft: string;
  action: 'professional' | 'grammar' | 'shorter' | 'translate' | 'reply_suggestion' | 'friendly';
  targetLanguage?: string;
  recentContext?: string;
}): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/message-assist', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Message assistance failed');
  }
  const data = (await res.json()) as { result: string };
  return data.result;
}

export async function requestGroupAssistant(params: {
  prompt: string;
  transcript: string;
  language?: string;
}): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/group-assist', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Group assistant request failed');
  }
  const data = (await res.json()) as { answer: string };
  return data.answer;
}

export async function generateTtsAudio(text: string, voiceName = 'Kore'): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text, voiceName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Text-to-speech failed');
  }
  const data = (await res.json()) as { audioBase64: string };
  return data.audioBase64;
}

export async function transcribeAudio(audioBase64: string, mimeType: string): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ audioBase64, mimeType }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Transcription failed');
  }
  const data = (await res.json()) as { transcript: string };
  return data.transcript;
}
