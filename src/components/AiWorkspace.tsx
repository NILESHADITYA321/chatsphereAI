import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Feather,
  FlaskConical,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Pin,
  Search,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  embedTexts,
  generateTtsAudio,
  streamAiChat,
  summarizeConversation,
} from '../lib/api';
import {
  exportConversationAsPdf,
  exportConversationAsText,
  rankChunksByEmbedding,
} from '../lib/documents';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  type AiConversation,
  type AiMessage,
  type AiMode,
  BLUEPRINT_LIMITS,
  type ConversationSummaryResult,
  type DocumentChunk,
  type KnowledgeDocument,
} from '../types';
import { VoiceRecorderButton } from './VoiceRecorderButton';

const AI_MODES: Array<{
  id: AiMode;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  suggestions: string[];
}> = [
  {
    id: 'general',
    label: 'General',
    description: 'Everyday questions, explanations, and multi-step reasoning.',
    icon: Sparkles,
    suggestions: [
      'Explain how cloud computing works with real-world examples',
      'Compare RAM vs ROM and when each is used',
    ],
  },
  {
    id: 'study',
    label: 'Study',
    description: 'Academic concepts, structured study notes, and practice MCQs.',
    icon: BookOpen,
    suggestions: [
      'Explain Object-Oriented Programming in simple language with examples',
      'Create 5 practice MCQs on Newton’s Laws of Motion with answers',
    ],
  },
  {
    id: 'coding',
    label: 'Coding',
    description: 'Code generation, debugging, optimization, and algorithms.',
    icon: Code2,
    suggestions: [
      'Write a clean TypeScript debounce utility with types and example',
      'Explain time complexity differences between QuickSort and MergeSort',
    ],
  },
  {
    id: 'writing',
    label: 'Writing',
    description: 'Emails, project reports, outlines, and editorial prose.',
    icon: Feather,
    suggestions: [
      'Draft a concise project status update email for stakeholders',
      'Outline a technical blog post on real-time web architecture',
    ],
  },
  {
    id: 'research',
    label: 'Research',
    description: 'Document intelligence, synthesis, and structured comparisons.',
    icon: FlaskConical,
    suggestions: [
      'Summarize the methodology and key takeaways of my attached document',
      'Extract critical definitions and action items from the selected file',
    ],
  },
  {
    id: 'creative',
    label: 'Creative',
    description: 'Storytelling, product naming, and campaign ideation.',
    icon: Sparkles,
    suggestions: [
      'Brainstorm 5 concise names for a collaborative knowledge workspace',
      'Write a short opening scene set in an observatory at dawn',
    ],
  },
];

const CATEGORIES = ['All', 'General', 'Study', 'Engineering', 'Writing', 'Research'];

interface AiWorkspaceProps {
  preselectedDocId?: string | null;
  onClearPreselectedDoc?: () => void;
}

export function AiWorkspace({
  preselectedDocId,
  onClearPreselectedDoc,
}: AiWorkspaceProps) {
  const { user, privateInfo } = useAuth();
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [mode, setMode] = useState<AiMode>(privateInfo?.preferredAiMode || 'general');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [input, setInput] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [summaryData, setSummaryData] = useState<ConversationSummaryResult | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [ragSources, setRagSources] = useState<Array<{ fileName: string; score: number }>>([]);
  const [convTextCache, setConvTextCache] = useState<Record<string, string>>({});
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (privateInfo?.preferredAiMode && !activeConvId) {
      setMode(privateInfo.preferredAiMode);
    }
  }, [privateInfo?.preferredAiMode, activeConvId]);

  useEffect(() => {
    if (preselectedDocId) {
      setSelectedDocId(preselectedDocId);
      setMode('research');
      onClearPreselectedDoc?.();
    }
  }, [preselectedDocId, onClearPreselectedDoc]);

  // Load AI conversations
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'aiConversations'),
      where('userId', '==', user.uid),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AiConversation, 'id'>),
          }))
          .sort((a, b) => {
            const ta = (a.updatedAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.updatedAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setConversations(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'aiConversations'),
    );
    return unsub;
  }, [user]);

  // Load user's uploaded documents for RAG
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'documents'),
      where('userId', '==', user.uid),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<KnowledgeDocument, 'id'>),
          }))
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setDocuments(docs);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'documents'),
    );
    return unsub;
  }, [user]);

  // Load messages for active conversation
  useEffect(() => {
    if (!user || !activeConvId) {
      setMessages([]);
      return;
    }
    const path = `aiConversations/${activeConvId}/messages`;
    const q = query(
      collection(db, 'aiConversations', activeConvId, 'messages'),
      where('userId', '==', user.uid),
      limit(100),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const msgs = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AiMessage, 'id'>),
          }))
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return ta - tb;
          });
        setMessages(msgs);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );
    return unsub;
  }, [user, activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  // Lazily index message contents when user enters a search query
  useEffect(() => {
    const q = searchQuery.trim();
    if (!user || q.length < 2 || conversations.length === 0) return;
    let cancelled = false;

    const missing = conversations
      .slice(0, 20)
      .filter((c) => convTextCache[c.id] === undefined);
    if (missing.length === 0) return;

    Promise.all(
      missing.map(async (conv) => {
        try {
          const snap = await getDocs(
            query(
              collection(db, 'aiConversations', conv.id, 'messages'),
              where('userId', '==', user.uid),
              limit(30),
            ),
          );
          const combined = snap.docs
            .map((d) => String((d.data() as { content?: string }).content || ''))
            .join(' ')
            .toLowerCase();
          return [conv.id, combined] as const;
        } catch {
          return [conv.id, ''] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setConvTextCache((prev) => {
        const next = { ...prev };
        for (const [id, text] of entries) {
          next[id] = text;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [user, searchQuery, conversations, convTextCache]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((c) => (categoryFilter === 'All' ? true : c.category === categoryFilter))
      .filter((c) => {
        if (!q) return true;
        const inTitle = c.title.toLowerCase().includes(q) || c.mode.includes(q);
        const inMessages = (convTextCache[c.id] || '').includes(q);
        return inTitle || inMessages;
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [conversations, searchQuery, categoryFilter, convTextCache]);

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setSummaryData(null);
    setRagSources([]);
    setErrorMsg(null);
  };

  const handleRenameConversation = async (convId: string) => {
    const trimmed = editingTitle.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
    setEditingConvId(null);
    if (!trimmed) return;
    try {
      await updateDoc(doc(db, 'aiConversations', convId), {
        title: trimmed,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `aiConversations/${convId}`);
    }
  };

  const handleTogglePin = async (conv: AiConversation) => {
    try {
      await updateDoc(doc(db, 'aiConversations', conv.id), {
        pinned: !conv.pinned,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `aiConversations/${conv.id}`);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!user) return;
    try {
      const msgSnap = await getDocs(
        query(
          collection(db, 'aiConversations', convId, 'messages'),
          where('userId', '==', user.uid),
          limit(100),
        ),
      );
      await Promise.all(msgSnap.docs.map((d) => deleteDoc(d.ref)));
      await deleteDoc(doc(db, 'aiConversations', convId));
      if (activeConvId === convId) {
        startNewChat();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `aiConversations/${convId}`);
    }
  };

  const modeCategoryMap: Record<AiMode, string> = {
    general: 'General',
    study: 'Study',
    coding: 'Engineering',
    writing: 'Writing',
    research: 'Research',
    creative: 'Writing',
  };

  const handleSend = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? input).trim();
    if (!promptText || !user || isGenerating) return;

    setErrorMsg(null);
    setInput('');
    setIsGenerating(true);
    setStreamingText('');
    setRagSources([]);

    try {
      let convId = activeConvId;
      if (!convId) {
        const title = promptText.slice(0, 64) || 'New Conversation';
        const created = await addDoc(collection(db, 'aiConversations'), {
          userId: user.uid,
          title,
          mode,
          category: modeCategoryMap[mode] || 'General',
          pinned: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        convId = created.id;
        setActiveConvId(convId);
      } else if (activeConv && activeConv.mode !== mode) {
        await updateDoc(doc(db, 'aiConversations', convId), {
          mode,
          updatedAt: serverTimestamp(),
        });
      }

      const safeUserContent = promptText.slice(0, BLUEPRINT_LIMITS.AI_MESSAGE_MAX);
      await addDoc(collection(db, 'aiConversations', convId, 'messages'), {
        conversationId: convId,
        userId: user.uid,
        role: 'user',
        content: safeUserContent,
        mode,
        documentId: selectedDocId || '',
        createdAt: serverTimestamp(),
      });

      // Retrieve document chunks if a knowledge document is attached
      let docContext: Array<{ fileName: string; text: string; score: number }> = [];
      if (selectedDocId) {
        const selectedDoc = documents.find((d) => d.id === selectedDocId);
        const chunkSnap = await getDocs(
          query(
            collection(db, 'documents', selectedDocId, 'chunks'),
            where('userId', '==', user.uid),
            limit(50),
          ),
        );
        const chunks = chunkSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DocumentChunk, 'id'>),
          fileName: selectedDoc?.fileName || 'Document',
        }));

        if (chunks.length > 0) {
          const { embeddings } = await embedTexts({ texts: [safeUserContent] });
          const queryVec = embeddings[0] || [];
          docContext = rankChunksByEmbedding(queryVec, chunks, 4);
          setRagSources(
            docContext.map((c) => ({ fileName: c.fileName, score: c.score })),
          );
        }
      }

      const historyPayload = [
        ...messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user' as const, content: safeUserContent },
      ];

      let accumulated = '';
      await streamAiChat({
        messages: historyPayload,
        mode,
        preferences: {
          preferredLanguage: privateInfo?.preferredLanguage || 'Auto-detect',
          responseStyle: privateInfo?.responseStyle || 'balanced',
          personalizationNotes: privateInfo?.personalizationNotes || '',
        },
        documentContext: docContext,
        onDelta: (delta) => {
          accumulated += delta;
          setStreamingText(accumulated);
        },
      });

      const finalResponse = (accumulated || 'No response received.').slice(
        0,
        BLUEPRINT_LIMITS.AI_MESSAGE_MAX,
      );

      await addDoc(collection(db, 'aiConversations', convId, 'messages'), {
        conversationId: convId,
        userId: user.uid,
        role: 'assistant',
        content: finalResponse,
        mode,
        documentId: selectedDocId || '',
        createdAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'aiConversations', convId), {
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete AI response.');
    } finally {
      setStreamingText('');
      setIsGenerating(false);
    }
  };

  const handleCopy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handlePlayTts = async (msg: AiMessage) => {
    if (playingMsgId === msg.id) {
      audioRef.current?.pause();
      setPlayingMsgId(null);
      return;
    }
    setPlayingMsgId(msg.id);
    try {
      const base64 = await generateTtsAudio(msg.content);
      const audio = new Audio(`data:audio/wav;base64,${base64}`);
      audioRef.current = audio;
      audio.onended = () => setPlayingMsgId(null);
      audio.onerror = () => setPlayingMsgId(null);
      await audio.play();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate speech.');
      setPlayingMsgId(null);
    }
  };

  const handleSummarize = async () => {
    if (messages.length === 0 || isSummarizing) return;
    setIsSummarizing(true);
    setErrorMsg(null);
    try {
      const transcript = messages
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
        .join('\n\n');
      const result = await summarizeConversation({
        transcript,
        contextType: 'ai',
        language:
          privateInfo?.preferredLanguage &&
          privateInfo.preferredLanguage !== 'Auto-detect'
            ? privateInfo.preferredLanguage
            : 'English',
      });
      setSummaryData(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to summarize conversation.');
    } finally {
      setIsSummarizing(false);
    }
  };

  const currentModeObj = AI_MODES.find((m) => m.id === mode) ?? AI_MODES[0];

  return (
    <div className="h-full flex bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Left History Sidebar */}
      <aside className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 flex flex-col bg-slate-50/70 dark:bg-slate-950/50">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <button
            type="button"
            onClick={startNewChat}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>New AI Chat</span>
          </button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search conversations..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {filteredConversations.length === 0 ? (
            <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
              No saved conversations match your filter.
            </div>
          ) : (
            filteredConversations.map((conv) => (
              <div
                key={conv.id}
                className={`group px-3.5 py-3 transition-colors cursor-pointer ${
                  activeConvId === conv.id
                    ? 'bg-blue-50/80 dark:bg-blue-950/30'
                    : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                }`}
                onClick={() => {
                  setActiveConvId(conv.id);
                  setMode(conv.mode);
                  setSummaryData(null);
                }}
              >
                {editingConvId === conv.id ? (
                  <div
                    className="flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameConversation(conv.id);
                        if (e.key === 'Escape') setEditingConvId(null);
                      }}
                      autoFocus
                      className="flex-1 px-2 py-1 text-xs rounded border border-blue-500 bg-white dark:bg-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleRenameConversation(conv.id)}
                      className="p-1 text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {conv.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                        <span className="capitalize">{conv.mode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{conv.category}</span>
                        {conv.pinned && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-600 dark:text-blue-400">Pinned</span>
                          </>
                        )}
                      </p>
                    </div>
                    <div
                      className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleTogglePin(conv)}
                        title={conv.pinned ? 'Unpin' : 'Pin'}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingConvId(conv.id);
                          setEditingTitle(conv.title);
                        }}
                        title="Rename"
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConversation(conv.id)}
                        title="Delete"
                        className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Conversation Pane */}
      <section className="flex-1 flex flex-col min-w-0">
        {/* Mode Bar & Actions */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto">
            {AI_MODES.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSummarize}
              disabled={messages.length === 0 || isSummarizing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSummarizing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ListChecks className="w-3.5 h-3.5" />
              )}
              <span>Summarize</span>
            </button>
            <button
              type="button"
              disabled={messages.length === 0}
              onClick={() =>
                exportConversationAsPdf(
                  activeConv?.title || 'AI Conversation',
                  messages.map((m) => ({
                    sender: m.role === 'user' ? 'You' : 'ChatSphere AI',
                    content: m.content,
                  })),
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              disabled={messages.length === 0}
              onClick={() =>
                exportConversationAsText(
                  activeConv?.title || 'AI Conversation',
                  messages.map((m) => ({
                    sender: m.role === 'user' ? 'You' : 'ChatSphere AI',
                    content: m.content,
                  })),
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>TXT</span>
            </button>
          </div>
        </div>

        {/* Summary Panel if active */}
        {summaryData && (
          <div className="mx-5 mt-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                AI Conversation Summary
              </h3>
              <button
                type="button"
                onClick={() => setSummaryData(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {summaryData.overview}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white mb-1">
                  Topics
                </p>
                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                  {(summaryData.topics || []).map((t, i) => (
                    <li key={i}>• {t}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-slate-900 dark:text-white mb-1">
                  Decisions & Takeaways
                </p>
                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                  {(summaryData.decisions || []).map((d, i) => (
                    <li key={i}>• {d}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-slate-900 dark:text-white mb-1">
                  Action Items
                </p>
                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                  {(summaryData.actionItems || []).map((a, i) => (
                    <li key={i}>• {a}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {messages.length === 0 && !streamingText ? (
            <div className="max-w-2xl mx-auto pt-10 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  {currentModeObj.label} Mode · {privateInfo?.preferredLanguage || 'Auto-detect'}
                </p>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white [text-wrap:balance]">
                  How can ChatSphere AI assist you today?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {currentModeObj.description}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {currentModeObj.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => handleSend(suggestion)}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/40 transition-colors cursor-pointer"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {suggestion}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {msg.role === 'user' ? 'You' : 'ChatSphere AI'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{msg.mode}</span>
                  </div>

                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    ) : (
                      <div className="prose prose-sm prose-slate dark:prose-invert max-w-none break-words">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>

                  {msg.role === 'assistant' && (
                    <div className="flex items-center gap-2 mt-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white rounded cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePlayTts(msg)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded cursor-pointer ${
                          playingMsgId === msg.id
                            ? 'text-blue-600 dark:text-blue-400 font-medium'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>{playingMsgId === msg.id ? 'Stop Audio' : 'Listen'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {streamingText && (
                <div className="flex flex-col items-start">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      ChatSphere AI
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Responding</span>
                  </div>
                  <div className="max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
                    <div className="prose prose-sm prose-slate dark:prose-invert max-w-none">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {streamingText}
                      </ReactMarkdown>
                    </div>
                  </div>
                </div>
              )}

              {ragSources.length > 0 && (
                <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                  Retrieved context from {ragSources[0].fileName} ({ragSources.length} matching sections)
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Error Banner */}
        {errorMsg && (
          <div className="mx-6 mb-2 px-3.5 py-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-0.5 hover:opacity-70 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Composer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="max-w-3xl mx-auto space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={selectedDocId}
                  onChange={(e) => setSelectedDocId(e.target.value)}
                  aria-label="Attach knowledge document"
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-xs focus:outline-none"
                >
                  <option value="">No document attached (General knowledge)</option>
                  {documents
                    .filter((d) => d.status === 'ready')
                    .map((docItem) => (
                      <option key={docItem.id} value={docItem.id}>
                        {docItem.fileName} ({docItem.chunkCount} chunks)
                      </option>
                    ))}
                </select>
              </div>
              <span className="text-slate-400 tabular-nums">
                {input.length} / {BLUEPRINT_LIMITS.AI_MESSAGE_MAX}
              </span>
            </div>

            <div className="flex items-end gap-2">
              <VoiceRecorderButton
                disabled={isGenerating}
                onTranscript={(text) =>
                  setInput((prev) => (prev ? `${prev} ${text}` : text))
                }
              />
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={`Ask in ${currentModeObj.label} Mode (supports English, Hindi, or any language)...`}
                className="flex-1 resize-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!input.trim() || isGenerating}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
              >
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
