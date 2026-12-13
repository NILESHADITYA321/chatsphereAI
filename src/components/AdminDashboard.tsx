import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  ContentReport,
  UserProfile,
} from '../types';

export function AdminDashboard() {
  const { isAdmin, onlineUsers } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [adminUids, setAdminUids] = useState<string[]>([]);
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [aiConvCount, setAiConvCount] = useState(0);
  const [chatConvCount, setChatConvCount] = useState(0);
  const [docCount, setDocCount] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(100)),
      (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => setAdminUids(snap.docs.map((d) => d.id)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins'),
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) =>
        setReports(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ContentReport, 'id'>),
          })),
        ),
      (err) => handleFirestoreError(err, OperationType.LIST, 'reports'),
    );

    const unsubAiConvs = onSnapshot(
      query(collection(db, 'aiConversations'), limit(200)),
      (snap) => setAiConvCount(snap.size),
      () => undefined,
    );

    const unsubChats = onSnapshot(
      query(collection(db, 'conversations'), limit(200)),
      (snap) => setChatConvCount(snap.size),
      () => undefined,
    );

    const unsubDocs = onSnapshot(
      query(collection(db, 'documents'), limit(200)),
      (snap) => setDocCount(snap.size),
      () => undefined,
    );

    return () => {
      unsubUsers();
      unsubAdmins();
      unsubReports();
      unsubAiConvs();
      unsubChats();
      unsubDocs();
    };
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">
        Administrator permissions are required to view this dashboard.
      </div>
    );
  }

  const handleToggleAdmin = async (uid: string) => {
    try {
      if (adminUids.includes(uid)) {
        await deleteDoc(doc(db, 'admins', uid));
      } else {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          grantedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
    }
  };

  const handleReportStatus = async (
    reportId: string,
    status: 'open' | 'reviewed' | 'resolved',
  ) => {
    try {
      await updateDoc(doc(db, 'reports', reportId), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reports/${reportId}`);
    }
  };

  const openReportsCount = reports.filter((r) => r.status === 'open').length;

  return (
    <div className="h-full overflow-y-auto space-y-6 pb-8">
      {/* Usage Statistics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Registered Users', value: users.length },
          { label: 'Online Sessions', value: onlineUsers.length },
          { label: 'AI Conversations', value: aiConvCount },
          { label: 'Messaging Channels', value: chatConvCount },
          { label: 'Indexed Documents', value: docCount },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Reported Content Moderation Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Reported Content Moderation
            </h3>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {openReportsCount} open reports
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Target User</th>
                <th className="px-5 py-3 font-medium">Reason</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Moderation Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {reports.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-6 text-center text-slate-500">
                    No moderation reports submitted.
                  </td>
                </tr>
              ) : (
                reports.map((report) => (
                  <tr
                    key={report.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    <td className="px-5 py-3 font-mono text-slate-700 dark:text-slate-300">
                      {report.targetUserId}
                    </td>
                    <td className="px-5 py-3 text-slate-800 dark:text-slate-200 max-w-md">
                      {report.reason}
                    </td>
                    <td className="px-5 py-3 capitalize font-medium">
                      <span
                        className={
                          report.status === 'resolved'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : report.status === 'reviewed'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {report.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <select
                        value={report.status}
                        onChange={(e) =>
                          handleReportStatus(
                            report.id,
                            e.target.value as 'open' | 'reviewed' | 'resolved',
                          )
                        }
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="open">Open</option>
                        <option value="reviewed">Reviewed</option>
                        <option value="resolved">Resolved</option>
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* User Directory Management */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              User Management
            </h3>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {users.length} accounts
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Display Name</th>
                <th className="px-5 py-3 font-medium">User ID</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Role Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => {
                const granted = adminUids.includes(u.uid);
                const live = onlineUsers.find((o) => o.uid === u.uid);
                return (
                  <tr
                    key={u.uid}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {u.displayName}
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-500">{u.uid}</td>
                    <td className="px-5 py-3 capitalize">
                      <span
                        className={
                          live?.status === 'online'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : live?.status === 'busy'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500'
                        }
                      >
                        {live?.status || u.status || 'offline'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleAdmin(u.uid)}
                        className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {granted ? 'Revoke Admin' : 'Grant Admin'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
