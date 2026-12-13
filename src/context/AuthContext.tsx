import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { io, type Socket } from 'socket.io-client';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  type AiMode,
  type AppNotification,
  BLUEPRINT_LIMITS,
  type OnlinePresenceEntry,
  type ResponseStyle,
  type UserPresenceStatus,
  type UserPrivateInfo,
  type UserProfile,
} from '../types';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  isAdmin: boolean;
  socket: Socket | null;
  onlineUsers: OnlinePresenceEntry[];
  notifications: AppNotification[];
  unreadNotificationCount: number;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  updatePreferences: (updates: {
    preferredLanguage?: string;
    preferredAiMode?: AiMode;
    responseStyle?: ResponseStyle;
    personalizationNotes?: string;
  }) => Promise<void>;
  updatePresenceStatus: (status: UserPresenceStatus) => Promise<void>;
  markNotificationRead: (notifId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  authError: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<OnlinePresenceEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const socketRef = useRef<Socket | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('chatsphere_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('chatsphere_theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        setNotifications([]);
        setOnlineUsers([]);
        if (socketRef.current) {
          socketRef.current.disconnect();
          socketRef.current = null;
          setSocket(null);
        }
        setAuthReady(true);
        return;
      }

      const uid = nextUser.uid;
      const safeName = (
        nextUser.displayName ||
        nextUser.email?.split('@')[0] ||
        'ChatSphere User'
      ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
      const safePhoto = (nextUser.photoURL || '').slice(0, 500);
      const safeEmail = (nextUser.email || '').slice(0, 160);

      try {
        const userRef = doc(db, 'users', uid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            uid,
            displayName: safeName,
            photoURL: safePhoto,
            status: 'online',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(userRef, {
            displayName: safeName,
            photoURL: safePhoto,
            status: 'online',
            updatedAt: serverTimestamp(),
          });
        }

        const privRef = doc(db, 'users', uid, 'private', 'info');
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid,
            email: safeEmail,
            preferredLanguage: 'Auto-detect',
            preferredAiMode: 'general',
            responseStyle: 'balanced',
            personalizationNotes: '',
            updatedAt: serverTimestamp(),
          });
        }

        const isBootstrapAdmin =
          nextUser.emailVerified && nextUser.email === ADMIN_BOOTSTRAP_EMAIL;
        if (isBootstrapAdmin) {
          setIsAdmin(true);
        } else {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', uid));
            setIsAdmin(adminSnap.exists());
          } catch {
            setIsAdmin(false);
          }
        }

        const token = await nextUser.getIdToken();
        if (socketRef.current) {
          socketRef.current.disconnect();
        }
        const sock = io({
          auth: { token },
          transports: ['websocket', 'polling'],
        });
        sock.on('presence:list', (list: OnlinePresenceEntry[]) => {
          setOnlineUsers(list);
        });
        sock.on('presence:update', (list: OnlinePresenceEntry[]) => {
          setOnlineUsers(list);
        });
        socketRef.current = sock;
        setSocket(sock);
      } catch (err) {
        console.error('Initialization error after auth:', err);
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  // Subscribe to profile, private preferences, and notifications once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;

    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`),
    );

    const unsubPrivate = onSnapshot(
      doc(db, 'users', uid, 'private', 'info'),
      (snap) => {
        if (snap.exists()) {
          setPrivateInfo(snap.data() as UserPrivateInfo);
        }
      },
      (err) =>
        handleFirestoreError(err, OperationType.GET, `users/${uid}/private/info`),
    );

    const notifQuery = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      limit(30),
    );
    const unsubNotifs = onSnapshot(
      notifQuery,
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setNotifications(items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );

    return () => {
      unsubProfile();
      unsubPrivate();
      unsubNotifs();
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed';
      setAuthError(msg);
    }
  }, []);

  const signOut = useCallback(async () => {
    if (user) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          status: 'offline',
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore offline update failures on sign out
      }
    }
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
      setSocket(null);
    }
    await firebaseSignOut(auth);
  }, [user]);

  const updatePreferences = useCallback(
    async (updates: {
      preferredLanguage?: string;
      preferredAiMode?: AiMode;
      responseStyle?: ResponseStyle;
      personalizationNotes?: string;
    }) => {
      if (!user) return;
      const path = `users/${user.uid}/private/info`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'private', 'info'), {
          ...updates,
          personalizationNotes:
            updates.personalizationNotes !== undefined
              ? updates.personalizationNotes.slice(0, 400)
              : privateInfo?.personalizationNotes ?? '',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, privateInfo],
  );

  const updatePresenceStatus = useCallback(
    async (status: UserPresenceStatus) => {
      if (!user) return;
      const path = `users/${user.uid}`;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          status,
          updatedAt: serverTimestamp(),
        });
        if (socketRef.current && (status === 'online' || status === 'busy')) {
          socketRef.current.emit('presence:set_status', status);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user],
  );

  const markNotificationRead = useCallback(async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'notifications', notifId), { read: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notifId}`);
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const unread = notifications.filter((n) => !n.read);
    await Promise.all(
      unread.map((n) =>
        updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => undefined),
      ),
    );
  }, [notifications]);

  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        profile,
        privateInfo,
        isAdmin,
        socket,
        onlineUsers,
        notifications,
        unreadNotificationCount,
        theme,
        toggleTheme,
        signInWithGoogle,
        signOut,
        updatePreferences,
        updatePresenceStatus,
        markNotificationRead,
        markAllNotificationsRead,
        authError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
