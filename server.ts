import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { type AuthenticatedRequest, requireAuth } from './server/auth.ts';
import {
  ai,
  type AiMode,
  assistMessage,
  buildSystemInstruction,
  generateEmbeddings,
  generateSpeechWav,
  summarizeText,
  transcribeAudioBase64,
} from './server/gemini.ts';
import { attachSocketServer } from './server/socket.ts';

const PORT = 3000;

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Attach authenticated Socket.io real-time layer
  attachSocketServer(httpServer);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'chatsphere-ai' });
  });

  // Streaming AI Assistant Chat (supports modes, personalization, and RAG document context)
  app.post('/api/ai/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        messages,
        mode = 'general',
        preferences,
        documentContext,
      } = req.body as {
        messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
        mode?: AiMode;
        preferences?: {
          preferredLanguage?: string;
          responseStyle?: 'concise' | 'balanced' | 'detailed';
          personalizationNotes?: string;
        };
        documentContext?: Array<{ fileName: string; text: string; score?: number }>;
      };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'Messages array is required.' });
        return;
      }

      const systemInstruction = buildSystemInstruction(mode, preferences, documentContext);
      const contents = messages.slice(-24).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content || '').slice(0, 16000) }],
      }));

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      const stream = await ai.models.generateContentStream({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
        },
      });

      for await (const chunk of stream) {
        const delta = chunk.text ?? '';
        if (delta) {
          res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        }
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI generation failed';
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      } else {
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
        res.end();
      }
    }
  });

  // Generate Embeddings + optional Document Summary for Document Intelligence (RAG)
  app.post('/api/ai/embed', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { texts, summarizeFullText, fileName } = req.body as {
        texts?: string[];
        summarizeFullText?: string;
        fileName?: string;
      };

      if (!Array.isArray(texts) || texts.length === 0 || texts.length > 60) {
        res.status(400).json({ error: 'Provide between 1 and 60 text chunks.' });
        return;
      }

      const sanitizedTexts = texts.map((t) => String(t).slice(0, 4000));
      const embeddings = await generateEmbeddings(sanitizedTexts);

      let summary = '';
      if (summarizeFullText && typeof summarizeFullText === 'string') {
        const summaryRes = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Provide a concise, well-structured summary with key takeaways and keywords for the document "${fileName || 'Uploaded Document'}":\n\n${summarizeFullText.slice(0, 24000)}`,
        });
        summary = (summaryRes.text ?? '').trim();
      }

      res.json({ embeddings, summary });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Embedding generation failed',
      });
    }
  });

  // Conversation / Group Summarization
  app.post('/api/ai/summarize', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { transcript, contextType = 'ai', language = 'English' } = req.body as {
        transcript?: string;
        contextType?: 'ai' | 'group' | 'document';
        language?: string;
      };
      if (!transcript || typeof transcript !== 'string') {
        res.status(400).json({ error: 'Transcript text is required.' });
        return;
      }
      const summary = await summarizeText(transcript, contextType, language);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Summarization failed',
      });
    }
  });

  // AI Message Assistance (rewrite, grammar, shorter, translate, reply suggestion)
  app.post('/api/ai/message-assist', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { draft = '', action, targetLanguage = 'English', recentContext = '' } = req.body as {
        draft?: string;
        action?: 'professional' | 'grammar' | 'shorter' | 'translate' | 'reply_suggestion' | 'friendly';
        targetLanguage?: string;
        recentContext?: string;
      };

      if (!action) {
        res.status(400).json({ error: 'Assist action is required.' });
        return;
      }

      const result = await assistMessage(draft, action, targetLanguage, recentContext);
      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Message assistance failed',
      });
    }
  });

  // Group AI Assistant (summarize, extract action items, translate, Q&A)
  app.post('/api/ai/group-assist', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { prompt, transcript, language = 'English' } = req.body as {
        prompt?: string;
        transcript?: string;
        language?: string;
      };
      if (!prompt || typeof prompt !== 'string') {
        res.status(400).json({ error: 'Prompt is required.' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Group conversation context:\n${(transcript || '').slice(0, 20000)}\n\nGroup member request: ${prompt}`,
        config: {
          systemInstruction: `You are the ChatSphere Group AI Assistant inside a team conversation. Answer helpfully, extract tasks or summaries clearly in Markdown, and respond in ${language} unless asked otherwise.`,
        },
      });
      res.json({ answer: (response.text ?? '').trim() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Group assistant failed',
      });
    }
  });

  // Text-to-Speech via Gemini 3.8 Flash Lite TTS
  app.post('/api/ai/tts', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { text, voiceName = 'Kore' } = req.body as {
        text?: string;
        voiceName?: string;
      };
      if (!text || typeof text !== 'string') {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }
      const audioBase64 = await generateSpeechWav(text, voiceName);
      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Speech generation failed',
      });
    }
  });

  // Audio Transcription via Gemini 3.5 Transcribe
  app.post('/api/ai/transcribe', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { audioBase64, mimeType = 'audio/webm' } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };
      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Audio payload is required.' });
        return;
      }
      const transcript = await transcribeAudioBase64(audioBase64, mimeType);
      res.json({ transcript });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Audio transcription failed',
      });
    }
  });

  // Mount Vite middleware in development or serve static dist in production
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ChatSphere AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ChatSphere AI server:', err);
  process.exit(1);
});
