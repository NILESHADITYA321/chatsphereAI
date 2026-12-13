import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import { Check, Loader2, LogOut, RotateCcw, Shield, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AiMode, ResponseStyle, UserPresenceStatus } from '../types';

export function PreferencesPanel() {
  const {
    user,
    profile,
    privateInfo,
    updatePreferences,
    updatePresenceStatus,
    signOut,
  } = useAuth();

  const [language, setLanguage] = useState(
    privateInfo?.preferredLanguage || 'Auto-detect',
  );
  const [aiMode, setAiMode] = useState<AiMode>(
    privateInfo?.preferredAiMode || 'general',
  );
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>(
    privateInfo?.responseStyle || 'balanced',
  );
  const [notes, setNotes] = useState(privateInfo?.personalizationNotes || '');
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [blockedUids, setBlockedUids] = useState<string[]>([]);

  useEffect(() => {
    if (privateInfo) {
      setLanguage(privateInfo.preferredLanguage);
      setAiMode(privateInfo.preferredAiMode);
      setResponseStyle(privateInfo.responseStyle);
      setNotes(privateInfo.personalizationNotes);
    }
  }, [privateInfo]);

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(
      query(collection(db, 'users', user.uid, 'blocked'), limit(100)),
      (snap) => setBlockedUids(snap.docs.map((d) => d.id)),
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/blocked`),
    );
    return unsub;
  }, [user]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updatePreferences({
        preferredLanguage: language,
        preferredAiMode: aiMode,
        responseStyle,
        personalizationNotes: notes,
      });
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleClearPersonalization = async () => {
    setLanguage('Auto-detect');
    setAiMode('general');
    setResponseStyle('balanced');
    setNotes('');
    await updatePreferences({
      preferredLanguage: 'Auto-detect',
      preferredAiMode: 'general',
      responseStyle: 'balanced',
      personalizationNotes: '',
    });
  };

  const handleUnblock = async (blockedUid: string) => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'blocked', blockedUid));
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `users/${user.uid}/blocked/${blockedUid}`,
      );
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto space-y-6 pb-8">
        {/* Account & Presence */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              {profile?.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center font-semibold">
                  {(profile?.displayName || 'U').slice(0, 1)}
                </div>
              )}
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {profile?.displayName || user?.displayName}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {privateInfo?.email || user?.email}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <UserCheck className="w-4 h-4 text-blue-600" />
              <span>Real-Time Presence Status</span>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(['online', 'busy', 'offline'] as UserPresenceStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => updatePresenceStatus(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                    profile?.status === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* AI Personalization Preferences */}
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Personalized AI Assistant
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customize language, default mode, explanation depth, and context preferences.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearPersonalization}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Preferred Language</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              >
                <option value="Auto-detect">Auto-detect</option>
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
                <option value="Spanish">Spanish</option>
                <option value="French">French</option>
                <option value="German">German</option>
                <option value="Japanese">Japanese</option>
                <option value="Arabic">Arabic</option>
              </select>
            </label>

            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Default AI Mode</span>
              <select
                value={aiMode}
                onChange={(e) => setAiMode(e.target.value as AiMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              >
                <option value="general">General</option>
                <option value="study">Study</option>
                <option value="coding">Coding</option>
                <option value="writing">Writing</option>
                <option value="research">Research</option>
                <option value="creative">Creative</option>
              </select>
            </label>

            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Response Style</span>
              <select
                value={responseStyle}
                onChange={(e) => setResponseStyle(e.target.value as ResponseStyle)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              >
                <option value="concise">Concise</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span>Personalization Context (optional, max 400 chars)</span>
            <textarea
              rows={3}
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Example: I am studying computer science; prefer Python and TypeScript examples with step-by-step explanations."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
            />
          </label>

          <div className="flex items-center justify-end gap-3">
            {savedToast && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                <span>Preferences saved</span>
              </span>
            )}
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Preferences</span>
            </button>
          </div>
        </form>

        {/* Privacy & Blocked Contacts */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Privacy & Blocked Contacts
            </h3>
          </div>
          {blockedUids.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              You have not blocked any contacts.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {blockedUids.map((bUid) => (
                <div
                  key={bUid}
                  className="px-4 py-2.5 flex items-center justify-between text-xs"
                >
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {bUid}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleUnblock(bUid)}
                    className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
