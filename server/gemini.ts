import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;

export const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const ttsAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export type AiMode =
  | 'general'
  | 'study'
  | 'coding'
  | 'writing'
  | 'research'
  | 'creative';

export interface UserPreferencesInput {
  preferredLanguage?: string;
  responseStyle?: 'concise' | 'balanced' | 'detailed';
  personalizationNotes?: string;
}

const MODE_INSTRUCTIONS: Record<AiMode, string> = {
  general:
    'You are ChatSphere AI in General Mode. Provide clear, accurate, well-structured answers to everyday knowledge, science, productivity, and multi-step questions.',
  study:
    'You are ChatSphere AI in Study Mode. Explain academic concepts with intuitive analogies, step-by-step breakdowns, structured study notes, and offer practice questions or multiple-choice checks when helpful.',
  coding:
    'You are ChatSphere AI in Coding Mode. Provide clean, idiomatic, production-grade code in C, C++, Java, Python, JavaScript, TypeScript, and SQL. Explain algorithms, identify bugs, and suggest optimizations.',
  writing:
    'You are ChatSphere AI in Writing Mode. Draft crisp emails, executive summaries, project reports, blog articles, and structured outlines tailored to the user’s audience and tone.',
  research:
    'You are ChatSphere AI in Research Mode. Synthesize complex topics systematically, compare methodologies, highlight key findings, and cite provided document excerpts accurately without fabricating sources.',
  creative:
    'You are ChatSphere AI in Creative Mode. Generate original stories, product names, campaign concepts, vivid descriptions, and imaginative problem-solving ideas.',
};

export function buildSystemInstruction(
  mode: AiMode,
  prefs?: UserPreferencesInput,
  documentContext?: Array<{ fileName: string; text: string; score?: number }>,
): string {
  const parts: string[] = [MODE_INSTRUCTIONS[mode] || MODE_INSTRUCTIONS.general];

  if (prefs?.preferredLanguage && prefs.preferredLanguage !== 'Auto-detect') {
    parts.push(
      `Respond in ${prefs.preferredLanguage} unless the user explicitly asks to translate or use another language.`,
    );
  } else {
    parts.push(
      'Detect the language of the user’s message (such as English, Hindi, Spanish, French, etc.) and reply naturally in that language unless asked to translate.',
    );
  }

  if (prefs?.responseStyle === 'concise') {
    parts.push('Keep responses crisp, direct, and concise.');
  } else if (prefs?.responseStyle === 'detailed') {
    parts.push('Provide thorough, comprehensive explanations with clear sections.');
  } else {
    parts.push('Maintain a balanced, readable level of detail using Markdown when helpful.');
  }

  if (prefs?.personalizationNotes?.trim()) {
    parts.push(`User personalization preferences: ${prefs.personalizationNotes.trim()}`);
  }

  if (documentContext && documentContext.length > 0) {
    const contextBlock = documentContext
      .map(
        (chunk, idx) =>
          `[Excerpt ${idx + 1} from "${chunk.fileName}"]\n${chunk.text}`,
      )
      .join('\n\n');
    parts.push(
      `The user attached or selected knowledge documents. Ground your answer in the retrieved excerpts below, and explicitly mention when something is not covered by the document:\n\n${contextBlock}`,
    );
  }

  return parts.join('\n\n');
}

export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: texts,
    config: {
      outputDimensionality: 768,
    },
  });
  return (result.embeddings ?? []).map((e) => e.values ?? []);
}

export async function summarizeText(
  transcript: string,
  contextType: 'ai' | 'group' | 'document',
  language = 'English',
) {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Analyze and summarize this ${contextType} content in ${language}:\n\n${transcript.slice(0, 28000)}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          overview: { type: Type.STRING, description: 'Concise 2-3 sentence summary.' },
          topics: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Main discussion topics or themes.',
          },
          decisions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Key conclusions, facts, or decisions made.',
          },
          actionItems: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Follow-up tasks or next steps.',
          },
          keywords: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Important keywords.',
          },
        },
        required: ['overview', 'topics', 'decisions', 'actionItems', 'keywords'],
      },
    },
  });
  return JSON.parse((response.text ?? '{}').trim());
}

export async function assistMessage(
  draft: string,
  action: 'professional' | 'grammar' | 'shorter' | 'translate' | 'reply_suggestion' | 'friendly',
  targetLanguage = 'English',
  recentContext = '',
) {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const prompts: Record<string, string> = {
    professional: `Rewrite the following message to sound polished and professional while preserving the original meaning:\n\n${draft}`,
    friendly: `Rewrite the following message with a warm, approachable, and clear tone:\n\n${draft}`,
    grammar: `Fix grammar, spelling, and punctuation in the following message without changing its tone:\n\n${draft}`,
    shorter: `Make the following message concise and punchy while keeping all essential information:\n\n${draft}`,
    translate: `Translate the following message naturally into ${targetLanguage}:\n\n${draft}`,
    reply_suggestion: `Based on the recent conversation below, suggest a helpful, ready-to-send reply${draft ? ` incorporating the user's intent "${draft}"` : ''}:\n\n${recentContext}`,
  };

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompts[action] || prompts.professional,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction:
        'Return only the revised or suggested message text with no surrounding quotes or preamble.',
    },
  });

  return (response.text ?? '').trim();
}

export async function generateSpeechWav(text: string, voiceName = 'Kore'): Promise<string> {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const safeVoice = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'].includes(voiceName)
    ? voiceName
    : 'Kore';

  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: text.slice(0, 2500),
            speechMetadata: {
              style: 'Clear, natural, articulate assistant voice',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: safeVoice },
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('No audio generated by TTS model.');
  }
  return base64Audio;
}

export async function transcribeAudioBase64(
  base64Data: string,
  mimeType: string,
): Promise<string> {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: base64Data,
          },
        },
        { text: 'Transcribe this speech accurately into plain text.' },
      ],
    },
  });
  return (response.text ?? '').trim();
}
