import React, { useEffect, useState } from 'react';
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
import {
  ArrowRight,
  FileText,
  Loader2,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { embedTexts } from '../lib/api';
import {
  chunkText,
  extractTextFromFile,
  rankChunksByEmbedding,
} from '../lib/documents';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  type DocumentChunk,
  type KnowledgeDocument,
} from '../types';

interface DocumentLibraryProps {
  onAskAiAboutDoc: (docId: string) => void;
}

export function DocumentLibrary({ onAskAiAboutDoc }: DocumentLibraryProps) {
  const { user } = useAuth();
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<KnowledgeDocument | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [semanticQuery, setSemanticQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<
    Array<{ fileName: string; text: string; score: number }>
  >([]);

  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'documents'),
      where('userId', '==', user.uid),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<KnowledgeDocument, 'id'>),
          }))
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setDocuments(list);
        if (list.length > 0 && !selectedDoc) {
          setSelectedDoc(list[0]);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'documents'),
    );
    return unsub;
  }, [user, selectedDoc]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    const allowedExt = ['.pdf', '.txt', '.md', '.csv', '.json'];
    const lower = file.name.toLowerCase();
    if (!allowedExt.some((ext) => lower.endsWith(ext))) {
      setErrorMsg('Please upload a PDF, TXT, Markdown, CSV, or JSON document.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('Document size must be 15 MB or smaller.');
      return;
    }

    setErrorMsg(null);
    setUploading(true);
    setUploadStatus('Extracting text from document...');

    try {
      const extractedText = await extractTextFromFile(file);
      if (!extractedText) {
        throw new Error('Could not extract readable text from this file.');
      }

      const chunks = chunkText(extractedText, 1200, 160).slice(0, 40);
      setUploadStatus(`Indexing ${chunks.length} semantic chunks with Gemini...`);

      const { embeddings, summary } = await embedTexts({
        texts: chunks,
        summarizeFullText: extractedText,
        fileName: file.name,
      });

      const docRef = await addDoc(collection(db, 'documents'), {
        userId: user.uid,
        fileName: file.name.slice(0, BLUEPRINT_LIMITS.FILE_NAME_MAX),
        fileType: (file.type || 'text/plain').slice(0, 60),
        fileSize: file.size,
        chunkCount: chunks.length,
        summary: (summary || '').slice(0, 4000),
        status: 'processing',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await Promise.all(
        chunks.map((text, idx) =>
          addDoc(collection(db, 'documents', docRef.id, 'chunks'), {
            documentId: docRef.id,
            userId: user.uid,
            chunkIndex: idx,
            text: text.slice(0, BLUEPRINT_LIMITS.CHUNK_TEXT_MAX),
            embedding: embeddings[idx] || [],
            createdAt: serverTimestamp(),
          }),
        ),
      );

      await updateDoc(doc(db, 'documents', docRef.id), {
        chunkCount: chunks.length,
        summary: (summary || 'Document indexed successfully.').slice(0, 4000),
        status: 'ready',
        updatedAt: serverTimestamp(),
      });

      setUploadStatus('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Document processing failed.');
    } finally {
      setUploading(false);
      setUploadStatus('');
    }
  };

  const handleDeleteDoc = async (docItem: KnowledgeDocument) => {
    if (!user) return;
    try {
      const chunksSnap = await getDocs(
        query(
          collection(db, 'documents', docItem.id, 'chunks'),
          where('userId', '==', user.uid),
          limit(100),
        ),
      );
      await Promise.all(chunksSnap.docs.map((d) => deleteDoc(d.ref)));
      await deleteDoc(doc(db, 'documents', docItem.id));
      if (selectedDoc?.id === docItem.id) {
        setSelectedDoc(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `documents/${docItem.id}`);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !semanticQuery.trim() || documents.length === 0) return;
    setSearching(true);
    setErrorMsg(null);
    try {
      const { embeddings } = await embedTexts({ texts: [semanticQuery.trim()] });
      const queryVec = embeddings[0] || [];

      const allChunks: Array<DocumentChunk & { fileName: string }> = [];
      for (const d of documents.filter((item) => item.status === 'ready').slice(0, 10)) {
        const snap = await getDocs(
          query(
            collection(db, 'documents', d.id, 'chunks'),
            where('userId', '==', user.uid),
            limit(40),
          ),
        );
        for (const c of snap.docs) {
          allChunks.push({
            id: c.id,
            ...(c.data() as Omit<DocumentChunk, 'id'>),
            fileName: d.fileName,
          });
        }
      }

      setSearchResults(rankChunksByEmbedding(queryVec, allChunks, 5));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearching(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-5 overflow-hidden">
      {/* Left Document List & Upload */}
      <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Document Intelligence
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Upload PDF or text files for semantic RAG question answering
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0">
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{uploading ? 'Indexing...' : 'Upload File'}</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,.csv,.json"
                onChange={handleFileUpload}
                disabled={uploading}
                className="hidden"
              />
            </label>
          </div>

          {uploadStatus && (
            <p className="text-xs text-blue-600 dark:text-blue-400">{uploadStatus}</p>
          )}
          {errorMsg && (
            <p className="text-xs text-red-600 dark:text-red-400">{errorMsg}</p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {documents.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                No documents indexed yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload research papers, notes, or specs to summarize and query them with AI.
              </p>
            </div>
          ) : (
            documents.map((docItem) => (
              <div
                key={docItem.id}
                onClick={() => setSelectedDoc(docItem)}
                className={`px-5 py-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                  selectedDoc?.id === docItem.id
                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {docItem.fileName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {formatBytes(docItem.fileSize)} · {docItem.chunkCount} chunks ·{' '}
                    <span
                      className={
                        docItem.status === 'ready'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {docItem.status === 'ready' ? 'Ready' : 'Processing'}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteDoc(docItem);
                  }}
                  title="Delete document"
                  className="p-1.5 rounded text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Summary & Semantic Search */}
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <form onSubmit={handleSemanticSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
                placeholder="Semantic search across all uploaded documents..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !semanticQuery.trim() || documents.length === 0}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {searchResults.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Top Matching Excerpts
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {searchResults.map((res, idx) => (
                  <div key={idx} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {res.fileName}
                      </span>
                      <span className="font-mono tabular-nums">
                        Similarity {(res.score * 100).toFixed(1)}%
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {res.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedDoc ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    {selectedDoc.fileName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {formatBytes(selectedDoc.fileSize)} · {selectedDoc.chunkCount} indexed chunks
                  </p>
                </div>
                <button
                  type="button"
                  disabled={selectedDoc.status !== 'ready'}
                  onClick={() => onAskAiAboutDoc(selectedDoc.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Chat with Document</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  AI Document Summary & Key Takeaways
                </h4>
                <div className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {selectedDoc.summary || 'Processing summary...'}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-sm text-slate-500 dark:text-slate-400">
              Select an uploaded document on the left to inspect its AI summary or ask grounded questions.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
