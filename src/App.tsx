import { useState } from 'react';
import {
  Bell,
  Bot,
  FileText,
  Loader2,
  MessageSquare,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AiWorkspace } from './components/AiWorkspace';
import { AuthScreen } from './components/AuthScreen';
import { DocumentLibrary } from './components/DocumentLibrary';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MessagingWorkspace } from './components/MessagingWorkspace';
import { PreferencesPanel } from './components/PreferencesPanel';
import { AuthProvider, useAuth } from './context/AuthContext';

type WorkspaceTab = 'ai' | 'messages' | 'documents' | 'preferences' | 'admin';

function DashboardShell() {
  const {
    authReady,
    user,
    profile,
    isAdmin,
    notifications,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
    theme,
    toggleTheme,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('ai');
  const [preselectedDocId, setPreselectedDocId] = useState<string | null>(null);
  const [initialConvId, setInitialConvId] = useState<string | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Loading ChatSphere AI...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'ai', label: 'AI Assistant', icon: Bot },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'documents', label: 'Documents', icon: FileText },
    { id: 'preferences', label: 'Preferences', icon: Settings },
    ...(isAdmin
      ? [{ id: 'admin' as const, label: 'Admin', icon: ShieldCheck }]
      : []),
  ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || 'Workspace';

  return (
    <div className="h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Left Navigation Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between">
        <div className="p-4 space-y-6">
          <div className="px-2 py-1">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              ChatSphere AI
            </span>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('preferences')}
            className="w-full flex items-center gap-2.5 text-left hover:opacity-80 cursor-pointer"
          >
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-semibold shrink-0">
                {(profile?.displayName || 'U').slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {profile?.displayName || user.displayName}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                {profile?.status || 'online'}
              </p>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Actions Right */}
        <header className="h-14 shrink-0 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>Workspace</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-slate-900 dark:text-white">
              {activeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5 relative shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'light' ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              aria-label="Notifications"
              className="relative inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              <span className="tabular-nums">{unreadNotificationCount}</span>
            </button>

            {showNotifs && (
              <div className="absolute right-0 top-12 z-40 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold">Notifications</span>
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-xs text-blue-600 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-xs text-slate-500 text-center">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          markNotificationRead(n.id);
                          if (n.conversationId) {
                            setInitialConvId(n.conversationId);
                            setActiveTab('messages');
                          }
                          setShowNotifs(false);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer ${
                          !n.read ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                        }`}
                      >
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {n.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {n.content}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Active Workspace Viewport */}
        <main className="flex-1 p-5 overflow-hidden">
          {activeTab === 'ai' && (
            <AiWorkspace
              preselectedDocId={preselectedDocId}
              onClearPreselectedDoc={() => setPreselectedDocId(null)}
            />
          )}
          {activeTab === 'messages' && (
            <MessagingWorkspace
              initialConversationId={initialConvId}
              onClearInitialConversation={() => setInitialConvId(null)}
            />
          )}
          {activeTab === 'documents' && (
            <DocumentLibrary
              onAskAiAboutDoc={(docId) => {
                setPreselectedDocId(docId);
                setActiveTab('ai');
              }}
            />
          )}
          {activeTab === 'preferences' && <PreferencesPanel />}
          {activeTab === 'admin' && <AdminDashboard />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <DashboardShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
