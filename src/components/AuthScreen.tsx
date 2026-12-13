import { useState } from 'react';
import {
  FileText,
  Layers,
  MessageSquare,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function AuthScreen() {
  const { signInWithGoogle, authError, theme, toggleTheme } = useAuth();
  const [imgFailed, setImgFailed] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          ChatSphere AI
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <a href="#assistant" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
            Assistant
          </a>
          <a href="#messaging" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
            Messaging
          </a>
          <a href="#documents" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
            Documents
          </a>
          <a href="#security" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
            Privacy
          </a>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {signingIn ? 'Connecting...' : 'Sign In'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-2 gap-10 items-stretch">
        <div className="flex flex-col justify-between space-y-8">
          <div className="space-y-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              AI Assistant · Real-Time Rooms · Document Intelligence
            </p>
            <h1 className="font-display text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] [text-wrap:balance]">
              One workspace for intelligent answers and team conversation
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Ask complex technical or study questions across six specialized AI modes,
              query your uploaded PDFs with grounded citations, and collaborate in real-time
              private and group channels.
            </p>
          </div>

          <div className="space-y-4">
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-3 px-6 py-3.5 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
            </button>
            {authError && (
              <p className="text-sm text-red-600 dark:text-red-400">{authError}</p>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verified Google account required · Conversations & preferences sync securely
            </p>
          </div>

          <div
            id="assistant"
            className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200 dark:border-slate-800"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Layers className="w-4 h-4 text-blue-600" />
                <span>Six AI Modes</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                General, Study, Coding, Writing, Research, and Creative modes with voice and multilingual support.
              </p>
            </div>
            <div id="messaging" className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <MessageSquare className="w-4 h-4 text-blue-600" />
                <span>Real-Time Channels</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Private and group messaging with live typing indicators, presence status, and AI summaries.
              </p>
            </div>
            <div id="documents" className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <FileText className="w-4 h-4 text-blue-600" />
                <span>Document Intelligence</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Upload PDF and text files, index semantic chunks, and ask grounded questions directly.
              </p>
            </div>
            <div id="security" className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="w-4 h-4 text-blue-600" />
                <span>Isolated Privacy</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Strict owner-scoped storage, isolated PII, blocking, moderation reports, and PDF exports.
              </p>
            </div>
          </div>
        </div>

        <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 min-h-[340px]">
          {!imgFailed ? (
            <img
              src="/src/assets/images/chatsphere_workspace_hero_1797175874364.jpg"
              alt="Clean architectural ChatSphere AI workspace desk in daylight"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-10 text-center bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-900 dark:to-slate-800">
              <MessageSquare className="w-10 h-10 text-blue-600 mb-3" />
              <p className="font-display text-lg font-semibold">ChatSphere AI Workspace</p>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Unified AI Assistant & Real-Time Communication
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
