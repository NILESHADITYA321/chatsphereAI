import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AudioLines,
  Ban,
  Bot,
  Check,
  CheckCheck,
  Download,
  FileText,
  Flag,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Settings2,
  Shield,
  Sparkles,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  requestGroupAssistant,
  requestMessageAssist,
  transcribeAudio,
} from '../lib/api';
import {
  exportConversationAsPdf,
  exportConversationAsText,
} from '../lib/documents';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  type ChatConversation,
  type ChatMessage,
  type UserProfile,
} from '../types';
import { VoiceRecorderButton } from './VoiceRecorderButton';

interface MessagingWorkspaceProps {
  initialConversationId?: string | null;
  onClearInitialConversation?: () => void;
}

export function MessagingWorkspace({
  initialConversationId,
  onClearInitialConversation,
}: MessagingWorkspaceProps) {
  const {
    user,
    profile,
    privateInfo,
    socket,
    onlineUsers,
    notifications,
    markNotificationRead,
  } = useAuth();
  const [usersDirectory, setUsersDirectory] = useState<UserProfile[]>([]);
  const [blockedUids, setBlockedUids] = useState<string[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Attachment state
  const [attachment, setAttachment] = useState<{
    name: string;
    type: string;
    dataUrl: string;
  } | null>(null);

  // Edit message state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  // Modals: New Chat / Group, Manage Group, AI Assistant, Report
  const [showNewRoomModal, setShowNewRoomModal] = useState(false);
  const [newRoomType, setNewRoomType] = useState<'private' | 'group'>('private');
  const [newGroupName, setNewGroupName] = useState('');
  const [renameGroupText, setRenameGroupText] = useState('');
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [showGroupAiModal, setShowGroupAiModal] = useState(false);
  const [groupAiPrompt, setGroupAiPrompt] = useState(
    'Summarize this discussion and extract key decisions and action items.',
  );
  const [groupAiLoading, setGroupAiLoading] = useState(false);
  const [assistLoading, setAssistLoading] = useState(false);
  const [assistTargetLang, setAssistTargetLang] = useState('Hindi');
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState('');

  // Voice note recording state
  const [recordingVoiceNote, setRecordingVoiceNote] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [transcribingVoiceNote, setTranscribingVoiceNote] = useState(false);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialConversationId) {
      setActiveConvId(initialConversationId);
      onClearInitialConversation?.();
    }
  }, [initialConversationId, onClearInitialConversation]);

  // Load registered user directory (no PII)
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'users'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setUsersDirectory(snap.docs.map((d) => d.data() as UserProfile));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
    );
    return unsub;
  }, [user]);

  // Load blocked users
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'users', user.uid, 'blocked'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setBlockedUids(snap.docs.map((d) => d.id));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/blocked`),
    );
    return unsub;
  }, [user]);

  // Load conversations where current user is a participant
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'conversations'),
      where('participantIds', 'array-contains', user.uid),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ChatConversation, 'id'>),
          }))
          .sort((a, b) => {
            const ta = (a.lastMessageAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            const tb = (b.lastMessageAt as { toMillis?: () => number } | null)?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setConversations(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'conversations'),
    );
    return unsub;
  }, [user]);

  // Join Socket.io room & listen for typing indicators
  useEffect(() => {
    if (!socket || !activeConvId) return;
    socket.emit('room:join', activeConvId);
    setTypingUsers({});

    const onTyping = (payload: {
      conversationId: string;
      uid: string;
      displayName: string;
      isTyping: boolean;
    }) => {
      if (payload.conversationId !== activeConvId || payload.uid === user?.uid) {
        return;
      }
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (payload.isTyping) {
          next[payload.uid] = payload.displayName;
        } else {
          delete next[payload.uid];
        }
        return next;
      });
    };

    socket.on('typing:update', onTyping);
    return () => {
      socket.emit('room:leave', activeConvId);
      socket.off('typing:update', onTyping);
    };
  }, [socket, activeConvId, user?.uid]);

  // Subscribe to messages in active conversation & mark unread as read
  useEffect(() => {
    if (!user || !activeConvId) {
      setMessages([]);
      return;
    }
    const path = `conversations/${activeConvId}/messages`;
    const q = query(
      collection(db, 'conversations', activeConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ChatMessage, 'id'>),
        }));
        setMessages(list);

        // Update read receipts for messages not yet read by current user
        list.forEach((msg) => {
          if (msg.senderId !== user.uid && !msg.readBy.includes(user.uid)) {
            updateDoc(doc(db, 'conversations', activeConvId, 'messages', msg.id), {
              readBy: arrayUnion(user.uid),
              updatedAt: serverTimestamp(),
            }).catch(() => undefined);
          }
        });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );
    return unsub;
  }, [user, activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const unreadByConv = useMemo(() => {
    const map = new Map<string, number>();
    notifications.forEach((n) => {
      if (!n.read && n.conversationId) {
        map.set(n.conversationId, (map.get(n.conversationId) ?? 0) + 1);
      }
    });
    return map;
  }, [notifications]);

  // Clear unread notifications when viewing a conversation
  useEffect(() => {
    if (!activeConvId) return;
    notifications
      .filter((n) => !n.read && n.conversationId === activeConvId)
      .forEach((n) => {
        markNotificationRead(n.id).catch(() => undefined);
      });
  }, [activeConvId, notifications, markNotificationRead]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  const onlineMap = useMemo(() => {
    const map = new Map<string, 'online' | 'busy'>();
    onlineUsers.forEach((u) => map.set(u.uid, u.status));
    return map;
  }, [onlineUsers]);

  const getUserDisplay = (uid: string) =>
    usersDirectory.find((u) => u.uid === uid)?.displayName || 'User';

  const getConversationTitle = (conv: ChatConversation) => {
    if (conv.type === 'group') return conv.name;
    const otherId = conv.participantIds.find((id) => id !== user?.uid);
    return otherId ? getUserDisplay(otherId) : conv.name;
  };

  const getConversationPresence = (conv: ChatConversation) => {
    if (conv.type === 'group') {
      const onlineCount = conv.participantIds.filter((id) => onlineMap.has(id)).length;
      return `${conv.participantIds.length} members · ${onlineCount} online`;
    }
    const otherId = conv.participantIds.find((id) => id !== user?.uid);
    if (!otherId) return 'Private chat';
    const live = onlineMap.get(otherId);
    if (live === 'busy') return 'Busy';
    if (live === 'online') return 'Online';
    return 'Offline';
  };

  const handleTyping = (val: string) => {
    setInput(val);
    if (!socket || !activeConvId) return;
    socket.emit('typing:start', { conversationId: activeConvId });
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('typing:stop', { conversationId: activeConvId });
    }, 1400);
  };

  const handleAttachmentSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const allowed = [
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/pdf',
      'text/plain',
      'audio/mpeg',
      'audio/wav',
      'audio/webm',
    ];
    if (!allowed.includes(file.type) && !file.name.endsWith('.txt')) {
      setErrorMsg('Supported attachments: PNG, JPG, WebP, PDF, TXT, MP3, WAV.');
      return;
    }
    if (file.size > 190 * 1024) {
      setErrorMsg('For instant real-time sharing, file attachments are capped at 190 KB.');
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl.length > BLUEPRINT_LIMITS.ATTACHMENT_DATA_MAX) {
        setErrorMsg('Encoded attachment exceeds size limit.');
        return;
      }
      setAttachment({
        name: file.name.slice(0, BLUEPRINT_LIMITS.FILE_NAME_MAX),
        type: (file.type || 'application/octet-stream').slice(0, 80),
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    return () => {
      if (voiceTimerRef.current) {
        clearInterval(voiceTimerRef.current);
      }
      if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
        voiceRecorderRef.current.stop();
      }
    };
  }, []);

  const startVoiceNoteRecording = async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
      } catch {
        recorder = new MediaRecorder(stream);
      }
      voiceChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) voiceChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (voiceTimerRef.current) {
          clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(voiceChunksRef.current, { type: mime });
        if (blob.size === 0) return;

        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          if (dataUrl.length > BLUEPRINT_LIMITS.ATTACHMENT_DATA_MAX) {
            setErrorMsg(
              'Voice recording exceeds 190 KB limit. Keep voice clips under 45 seconds.',
            );
            return;
          }
          const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
          setAttachment({
            name: `voice-note-${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.${ext}`,
            type: mime.split(';')[0].slice(0, 80),
            dataUrl,
          });
        };
        reader.readAsDataURL(blob);
      };

      voiceRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoiceNote(true);
      setRecordingSeconds(0);
      voiceTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => {
          if (s >= 44) {
            stopVoiceNoteRecording();
            return 45;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      setErrorMsg('Microphone permission is required to record a voice note.');
    }
  };

  const stopVoiceNoteRecording = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
      voiceRecorderRef.current.stop();
      voiceRecorderRef.current = null;
    }
    setRecordingVoiceNote(false);
  };

  const handleTranscribeAttachment = async () => {
    if (!attachment || !attachment.type.startsWith('audio/') || transcribingVoiceNote) {
      return;
    }
    setTranscribingVoiceNote(true);
    setErrorMsg(null);
    try {
      const base64 = attachment.dataUrl.split(',')[1] || '';
      const transcript = await transcribeAudio(base64, attachment.type);
      if (transcript) {
        handleTyping(input ? `${input} ${transcript}` : transcript);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to transcribe audio.');
    } finally {
      setTranscribingVoiceNote(false);
    }
  };

  const handleSendMessage = async () => {
    if (!user || !activeConv || (!input.trim() && !attachment) || sending) return;
    setSending(true);
    setErrorMsg(null);
    if (socket && activeConvId) {
      socket.emit('typing:stop', { conversationId: activeConvId });
    }

    try {
      const content = input.trim().slice(0, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX);
      const senderName = (
        profile?.displayName ||
        user.displayName ||
        'User'
      ).slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

      const msgRef = await addDoc(
        collection(db, 'conversations', activeConv.id, 'messages'),
        {
          conversationId: activeConv.id,
          senderId: user.uid,
          senderName,
          content: content || (attachment ? `Shared file: ${attachment.name}` : ''),
          messageType: attachment ? 'file' : 'text',
          attachmentName: attachment?.name || '',
          attachmentType: attachment?.type || '',
          attachmentDataUrl: attachment?.dataUrl || '',
          readBy: [user.uid],
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      const preview = (content || `Shared ${attachment?.name || 'file'}`).slice(0, 180);
      await updateDoc(doc(db, 'conversations', activeConv.id), {
        lastMessagePreview: preview,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Notify participants via Socket.io + persistent Notifications
      const others = activeConv.participantIds.filter((id) => id !== user.uid);
      if (socket) {
        socket.emit('message:notify', {
          conversationId: activeConv.id,
          messageId: msgRef.id,
          recipientIds: others,
          preview,
        });
      }

      await Promise.all(
        others.slice(0, 10).map((targetUid) =>
          addDoc(collection(db, 'notifications'), {
            userId: targetUid,
            senderId: user.uid,
            type: activeConv.type === 'group' ? 'group' : 'message',
            title:
              activeConv.type === 'group'
                ? `${activeConv.name} · ${senderName}`
                : `New message from ${senderName}`,
            content: preview.slice(0, 280),
            conversationId: activeConv.id,
            read: false,
            createdAt: serverTimestamp(),
          }).catch(() => undefined),
        ),
      );

      setInput('');
      setAttachment(null);

      // Inline @AI assistant invocation when message starts with @AI
      if (/^@ai\b/i.test(content)) {
        const aiQuery = content.replace(/^@ai\b[:\s]*/i, '').trim() || 'Summarize recent messages.';
        const transcript = [
          ...messages
            .filter((m) => !m.deleted)
            .slice(-30)
            .map((m) => `${m.senderName}: ${m.content}`),
          `${senderName}: ${content}`,
        ].join('\n');

        const aiAnswer = await requestGroupAssistant({
          prompt: aiQuery,
          transcript,
          language:
            privateInfo?.preferredLanguage &&
            privateInfo.preferredLanguage !== 'Auto-detect'
              ? privateInfo.preferredLanguage
              : 'English',
        });

        await addDoc(collection(db, 'conversations', activeConv.id, 'messages'), {
          conversationId: activeConv.id,
          senderId: user.uid,
          senderName: 'ChatSphere AI Assistant',
          content: aiAnswer.slice(0, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX),
          messageType: 'ai_summary',
          attachmentName: '',
          attachmentType: '',
          attachmentDataUrl: '',
          readBy: [user.uid],
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await updateDoc(doc(db, 'conversations', activeConv.id), {
          lastMessagePreview: 'AI Assistant replied in chat',
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (msg: ChatMessage) => {
    if (!activeConv || !editingText.trim()) {
      setEditingMsgId(null);
      return;
    }
    try {
      await updateDoc(
        doc(db, 'conversations', activeConv.id, 'messages', msg.id),
        {
          content: editingText.trim().slice(0, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX),
          edited: true,
          updatedAt: serverTimestamp(),
        },
      );
      setEditingMsgId(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `conversations/${activeConv.id}/messages/${msg.id}`,
      );
    }
  };

  const handleDeleteMessage = async (msg: ChatMessage) => {
    if (!activeConv) return;
    try {
      await updateDoc(
        doc(db, 'conversations', activeConv.id, 'messages', msg.id),
        {
          content: 'This message was deleted.',
          deleted: true,
          updatedAt: serverTimestamp(),
        },
      );
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `conversations/${activeConv.id}/messages/${msg.id}`,
      );
    }
  };

  const handleCreateRoom = async () => {
    if (!user) return;
    setErrorMsg(null);

    if (newRoomType === 'private') {
      const targetId = selectedParticipantIds[0];
      if (!targetId) {
        setErrorMsg('Select a user to start a private conversation.');
        return;
      }
      const existingPrivate = conversations.find(
        (c) =>
          c.type === 'private' &&
          c.participantIds.length === 2 &&
          c.participantIds.includes(user.uid) &&
          c.participantIds.includes(targetId),
      );
      if (existingPrivate) {
        setActiveConvId(existingPrivate.id);
        setShowNewRoomModal(false);
        return;
      }

      const convRef = await addDoc(collection(db, 'conversations'), {
        type: 'private',
        name: getUserDisplay(targetId).slice(0, 100),
        createdBy: user.uid,
        participantIds: [user.uid, targetId],
        adminIds: [user.uid],
        lastMessagePreview: 'Conversation started',
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setActiveConvId(convRef.id);
      setShowNewRoomModal(false);
      setSelectedParticipantIds([]);
      return;
    }

    // Group creation
    const groupTitle = newGroupName.trim().slice(0, 100);
    if (!groupTitle) {
      setErrorMsg('Enter a group name.');
      return;
    }
    const members = Array.from(new Set([user.uid, ...selectedParticipantIds])).slice(
      0,
      BLUEPRINT_LIMITS.PARTICIPANTS_MAX,
    );
    const convRef = await addDoc(collection(db, 'conversations'), {
      type: 'group',
      name: groupTitle,
      createdBy: user.uid,
      participantIds: members,
      adminIds: [user.uid],
      lastMessagePreview: 'Group created',
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setActiveConvId(convRef.id);
    setShowNewRoomModal(false);
    setNewGroupName('');
    setSelectedParticipantIds([]);
  };

  const handleToggleGroupMember = async (targetUid: string) => {
    if (!activeConv || activeConv.type !== 'group' || !user) return;
    if (!activeConv.adminIds.includes(user.uid)) return;

    const exists = activeConv.participantIds.includes(targetUid);
    const nextParticipants = exists
      ? activeConv.participantIds.filter((id) => id !== targetUid)
      : [...activeConv.participantIds, targetUid].slice(
          0,
          BLUEPRINT_LIMITS.PARTICIPANTS_MAX,
        );
    if (nextParticipants.length === 0) return;

    const nextAdmins = activeConv.adminIds.filter((id) =>
      nextParticipants.includes(id),
    );
    if (nextAdmins.length === 0) nextAdmins.push(user.uid);

    await updateDoc(doc(db, 'conversations', activeConv.id), {
      participantIds: nextParticipants,
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  };

  const handleToggleGroupAdmin = async (targetUid: string) => {
    if (!activeConv || activeConv.type !== 'group' || !user) return;
    if (!activeConv.adminIds.includes(user.uid)) return;

    const isTargetAdmin = activeConv.adminIds.includes(targetUid);
    const nextAdmins = isTargetAdmin
      ? activeConv.adminIds.filter((id) => id !== targetUid)
      : [...activeConv.adminIds, targetUid].slice(0, BLUEPRINT_LIMITS.ADMINS_MAX);
    if (nextAdmins.length === 0) return;

    await updateDoc(doc(db, 'conversations', activeConv.id), {
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  };

  const handleMessageAssist = async (
    action: 'professional' | 'grammar' | 'shorter' | 'translate' | 'reply_suggestion' | 'friendly',
  ) => {
    if (assistLoading) return;
    if (action !== 'reply_suggestion' && !input.trim()) {
      setErrorMsg('Type a draft message first to rewrite or translate it.');
      return;
    }
    setAssistLoading(true);
    setErrorMsg(null);
    try {
      const recentContext = messages
        .slice(-8)
        .map((m) => `${m.senderName}: ${m.content}`)
        .join('\n');
      const suggestion = await requestMessageAssist({
        draft: input.trim(),
        action,
        targetLanguage: assistTargetLang,
        recentContext,
      });
      if (suggestion) setInput(suggestion);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Message assist failed.');
    } finally {
      setAssistLoading(false);
    }
  };

  const handleRunGroupAssistant = async () => {
    if (!activeConv || !user || !groupAiPrompt.trim() || groupAiLoading) return;
    setGroupAiLoading(true);
    setErrorMsg(null);
    try {
      const transcript = messages
        .filter((m) => !m.deleted)
        .slice(-40)
        .map((m) => `${m.senderName}: ${m.content}`)
        .join('\n');

      const answer = await requestGroupAssistant({
        prompt: groupAiPrompt.trim(),
        transcript,
        language:
          privateInfo?.preferredLanguage &&
          privateInfo.preferredLanguage !== 'Auto-detect'
            ? privateInfo.preferredLanguage
            : 'English',
      });

      await addDoc(collection(db, 'conversations', activeConv.id, 'messages'), {
        conversationId: activeConv.id,
        senderId: user.uid,
        senderName: 'ChatSphere AI Assistant',
        content: answer.slice(0, BLUEPRINT_LIMITS.CHAT_MESSAGE_MAX),
        messageType: 'ai_summary',
        attachmentName: '',
        attachmentType: '',
        attachmentDataUrl: '',
        readBy: [user.uid],
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'conversations', activeConv.id), {
        lastMessagePreview: 'AI Assistant posted a summary',
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setShowGroupAiModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Group assistant failed.');
    } finally {
      setGroupAiLoading(false);
    }
  };

  const handleBlockUser = async (targetUid: string) => {
    if (!user || targetUid === user.uid) return;
    try {
      await setDoc(doc(db, 'users', user.uid, 'blocked', targetUid), {
        blockedUid: targetUid,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `users/${user.uid}/blocked/${targetUid}`,
      );
    }
  };

  const handleSubmitReport = async () => {
    if (!user || !reportTarget || reportReason.trim().length < 3) return;
    try {
      await addDoc(collection(db, 'reports'), {
        reporterId: user.uid,
        targetUserId: reportTarget.senderId,
        conversationId: reportTarget.conversationId,
        messageId: reportTarget.id,
        reason: reportReason.trim().slice(0, BLUEPRINT_LIMITS.REPORT_REASON_MAX),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReportTarget(null);
      setReportReason('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reports');
    }
  };

  const availableContacts = usersDirectory.filter(
    (u) => u.uid !== user?.uid && !blockedUids.includes(u.uid),
  );
  const typingNames = Object.values(typingUsers);

  return (
    <div className="h-full flex bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Left Conversations & Directory Sidebar */}
      <aside className="w-80 shrink-0 border-r border-slate-200 dark:border-slate-800 flex flex-col bg-slate-50/70 dark:bg-slate-950/50">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Channels & Direct
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {onlineUsers.length} active online
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewRoomType('private');
              setSelectedParticipantIds([]);
              setShowNewRoomModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {conversations.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <Users className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                No conversations yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Start a private message or create a team group room.
              </p>
            </div>
          ) : (
            conversations.map((conv) => {
              const otherId =
                conv.type === 'private'
                  ? conv.participantIds.find((id) => id !== user?.uid)
                  : undefined;
              const liveStatus = otherId ? onlineMap.get(otherId) : undefined;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setActiveConvId(conv.id)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    activeConvId === conv.id
                      ? 'bg-blue-50/80 dark:bg-blue-950/30'
                      : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {conv.type === 'group' ? (
                        <Users className="w-4 h-4 text-blue-600 shrink-0" />
                      ) : (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            liveStatus === 'online'
                              ? 'bg-emerald-500'
                              : liveStatus === 'busy'
                                ? 'bg-amber-500'
                                : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                          aria-label={liveStatus || 'offline'}
                        />
                      )}
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {getConversationTitle(conv)}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 capitalize shrink-0 tabular-nums">
                      {(unreadByConv.get(conv.id) ?? 0) > 0
                        ? `${unreadByConv.get(conv.id)} new`
                        : conv.type}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-1">
                    {conv.lastMessagePreview || 'No messages yet'}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <section className="flex-1 flex flex-col min-w-0">
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <Users className="w-10 h-10 text-slate-400" />
            <div className="space-y-1 max-w-sm">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Real-Time Private & Group Messaging
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Select a conversation on the left or start a new private chat or team group.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewRoomModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Start Conversation</span>
            </button>
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {getConversationTitle(activeConv)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {getConversationPresence(activeConv)}
                  {typingNames.length > 0 && (
                    <span className="text-blue-600 dark:text-blue-400 ml-2">
                      · {typingNames.join(', ')} typing...
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowGroupAiModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  <Bot className="w-3.5 h-3.5 text-blue-600" />
                  <span>AI Assistant</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportConversationAsPdf(
                      getConversationTitle(activeConv),
                      messages.map((m) => ({
                        sender: m.senderName,
                        content: m.content,
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportConversationAsText(
                      getConversationTitle(activeConv),
                      messages.map((m) => ({
                        sender: m.senderName,
                        content: m.content,
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>TXT</span>
                </button>
                {activeConv.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenameGroupText(activeConv.name);
                      setShowGroupSettings(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>Members</span>
                  </button>
                )}
              </div>
            </div>

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
              {messages
                .filter((m) => !blockedUids.includes(m.senderId))
                .map((msg) => {
                  const isMine = msg.senderId === user?.uid;
                  const isAiSummary = msg.messageType === 'ai_summary';
                  const readCount = Math.max(0, msg.readBy.length - 1);

                  return (
                    <div
                      key={msg.id}
                      className={`group flex flex-col ${
                        isMine && !isAiSummary ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {msg.senderName}
                        </span>
                        {msg.edited && !msg.deleted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Edited</span>
                          </>
                        )}
                        {isMine && !isAiSummary && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <CheckCheck
                                className={`w-3.5 h-3.5 ${
                                  readCount > 0 ? 'text-blue-600' : 'text-slate-400'
                                }`}
                              />
                              <span>{readCount > 0 ? 'Read' : 'Sent'}</span>
                            </span>
                          </>
                        )}
                      </div>

                      <div
                        className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                          isAiSummary
                            ? 'bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                            : isMine
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {editingMsgId === msg.id ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm rounded bg-white text-slate-900 border border-slate-300"
                            />
                            <div className="flex items-center gap-2 text-xs">
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(msg)}
                                className="px-2.5 py-1 rounded bg-slate-900 text-white cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingMsgId(null)}
                                className="px-2.5 py-1 rounded bg-slate-200 text-slate-800 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {isAiSummary ? (
                              <div className="prose prose-sm prose-slate dark:prose-invert max-w-none">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                  {msg.content}
                                </ReactMarkdown>
                              </div>
                            ) : (
                              <p
                                className={`whitespace-pre-wrap ${
                                  msg.deleted ? 'italic opacity-70' : ''
                                }`}
                              >
                                {msg.content}
                              </p>
                            )}

                            {!msg.deleted &&
                              msg.attachmentDataUrl &&
                              msg.attachmentDataUrl.startsWith('data:') && (
                              <div className="mt-2 pt-2 border-t border-black/10 dark:border-white/10">
                                {msg.attachmentType.startsWith('image/') ? (
                                  <img
                                    src={msg.attachmentDataUrl}
                                    alt={msg.attachmentName}
                                    className="max-h-56 rounded-lg object-contain"
                                  />
                                ) : msg.attachmentType.startsWith('audio/') ? (
                                  <div className="space-y-1.5">
                                    <audio
                                      controls
                                      src={msg.attachmentDataUrl}
                                      className="h-9 max-w-[260px]"
                                    />
                                    <a
                                      href={msg.attachmentDataUrl}
                                      download={msg.attachmentName}
                                      className="inline-flex items-center gap-1.5 text-xs underline opacity-85"
                                    >
                                      <Download className="w-3 h-3" />
                                      <span>{msg.attachmentName}</span>
                                    </a>
                                  </div>
                                ) : (
                                  <a
                                    href={msg.attachmentDataUrl}
                                    download={msg.attachmentName}
                                    className="inline-flex items-center gap-1.5 text-xs underline"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>{msg.attachmentName}</span>
                                  </a>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {!msg.deleted && !isAiSummary && (
                        <div className="flex items-center gap-2 mt-1 opacity-0 group-hover:opacity-100 transition-opacity text-xs text-slate-400">
                          {isMine ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(msg.id);
                                  setEditingText(msg.content);
                                }}
                                className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteMessage(msg)}
                                className="inline-flex items-center gap-1 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setReportTarget(msg);
                                  setReportReason('');
                                }}
                                className="inline-flex items-center gap-1 hover:text-amber-600 cursor-pointer"
                              >
                                <Flag className="w-3 h-3" />
                                <span>Report</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleBlockUser(msg.senderId)}
                                className="inline-flex items-center gap-1 hover:text-red-600 cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Block</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              <div ref={bottomRef} />
            </div>

            {errorMsg && (
              <div className="mx-5 mb-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* AI Message Assistance Bar & Composer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 mr-1">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  <span>AI Assist:</span>
                </span>
                {(
                  [
                    ['professional', 'Professional'],
                    ['grammar', 'Fix Grammar'],
                    ['shorter', 'Shorter'],
                    ['reply_suggestion', 'Suggest Reply'],
                  ] as const
                ).map(([action, label]) => (
                  <button
                    key={action}
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleMessageAssist(action)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    {label}
                  </button>
                ))}
                <div className="inline-flex items-center gap-1">
                  <select
                    value={assistTargetLang}
                    onChange={(e) => setAssistTargetLang(e.target.value)}
                    aria-label="Target translation language"
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="English">English</option>
                    <option value="Hindi">Hindi</option>
                    <option value="Spanish">Spanish</option>
                    <option value="French">French</option>
                    <option value="German">German</option>
                  </select>
                  <button
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleMessageAssist('translate')}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    Translate
                  </button>
                </div>
                {assistLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />}
              </div>

              {recordingVoiceNote && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <span className="font-medium tabular-nums">
                    Recording voice note · 0:{String(recordingSeconds).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={stopVoiceNoteRecording}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    <span>Stop</span>
                  </button>
                </div>
              )}

              {attachment && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    {attachment.type.startsWith('audio/') ? (
                      <audio controls src={attachment.dataUrl} className="h-8 max-w-[230px]" />
                    ) : null}
                    <span className="truncate">{attachment.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {attachment.type.startsWith('audio/') && (
                      <button
                        type="button"
                        onClick={handleTranscribeAttachment}
                        disabled={transcribingVoiceNote}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        {transcribingVoiceNote && (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        )}
                        <span>Transcribe to text</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAttachment(null)}
                      aria-label="Remove attachment"
                      className="p-0.5 text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-end gap-2">
                <label
                  title="Attach image, PDF, audio, or text file"
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <Paperclip className="w-4 h-4" />
                  <input
                    type="file"
                    accept="image/*,.pdf,.txt,audio/*"
                    onChange={handleAttachmentSelect}
                    className="hidden"
                  />
                </label>
                <VoiceRecorderButton
                  disabled={sending || recordingVoiceNote}
                  onTranscript={(text) =>
                    handleTyping(input ? `${input} ${text}` : text)
                  }
                  onError={(msg) => setErrorMsg(msg)}
                />
                <button
                  type="button"
                  onClick={
                    recordingVoiceNote ? stopVoiceNoteRecording : startVoiceNoteRecording
                  }
                  disabled={sending}
                  title={
                    recordingVoiceNote
                      ? 'Stop recording voice note'
                      : 'Record voice note'
                  }
                  aria-label={
                    recordingVoiceNote
                      ? 'Stop recording voice note'
                      : 'Record voice note'
                  }
                  className={`p-2.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                    recordingVoiceNote
                      ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  } disabled:opacity-50`}
                >
                  {recordingVoiceNote ? (
                    <Square className="w-4 h-4" />
                  ) : (
                    <AudioLines className="w-4 h-4" />
                  )}
                </button>
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => handleTyping(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder={`Message ${getConversationTitle(activeConv)}...`}
                  className="flex-1 resize-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
                <button
                  type="button"
                  onClick={handleSendMessage}
                  disabled={sending || (!input.trim() && !attachment)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Send</span>
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* New Private / Group Modal */}
      {showNewRoomModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Start Conversation
              </h3>
              <button
                type="button"
                onClick={() => setShowNewRoomModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  setNewRoomType('private');
                  setSelectedParticipantIds([]);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  newRoomType === 'private'
                    ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Private Message
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewRoomType('group');
                  setSelectedParticipantIds([]);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  newRoomType === 'group'
                    ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Group Chat
              </button>
            </div>

            {newRoomType === 'group' && (
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name (e.g., Product Engineering)"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            )}

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {availableContacts.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 text-center">
                  No other registered users found yet. Invite team members to sign in, or create a solo group workspace.
                </p>
              ) : (
                availableContacts.map((contact) => {
                  const selected = selectedParticipantIds.includes(contact.uid);
                  const live = onlineMap.get(contact.uid);
                  return (
                    <button
                      key={contact.uid}
                      type="button"
                      onClick={() => {
                        if (newRoomType === 'private') {
                          setSelectedParticipantIds([contact.uid]);
                        } else {
                          setSelectedParticipantIds((prev) =>
                            prev.includes(contact.uid)
                              ? prev.filter((id) => id !== contact.uid)
                              : [...prev, contact.uid],
                          );
                        }
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            live === 'online' ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                        />
                        <span className="text-sm text-slate-900 dark:text-slate-100 truncate">
                          {contact.displayName}
                        </span>
                      </div>
                      {selected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewRoomModal(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateRoom}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
              >
                {newRoomType === 'private' ? 'Open Chat' : 'Create Group'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Group Members & Admin Management Modal */}
      {showGroupSettings && activeConv && activeConv.type === 'group' && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">
                {activeConv.name} · Members
              </h3>
              <button
                type="button"
                onClick={() => setShowGroupSettings(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeConv.adminIds.includes(user?.uid || '') && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={renameGroupText}
                  onChange={(e) => setRenameGroupText(e.target.value)}
                  placeholder="Rename group..."
                  maxLength={100}
                  className="flex-1 px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const nextName = renameGroupText.trim().slice(0, 100);
                    if (!nextName || nextName === activeConv.name) return;
                    await updateDoc(doc(db, 'conversations', activeConv.id), {
                      name: nextName,
                      updatedAt: serverTimestamp(),
                    });
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer shrink-0"
                >
                  Rename
                </button>
              </div>
            )}

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {usersDirectory
                .filter(
                  (u) =>
                    activeConv.participantIds.includes(u.uid) ||
                    activeConv.adminIds.includes(user?.uid || ''),
                )
                .map((member) => {
                  const isMember = activeConv.participantIds.includes(member.uid);
                  const isGroupAdmin = activeConv.adminIds.includes(member.uid);
                  const amIGroupAdmin = activeConv.adminIds.includes(user?.uid || '');

                  return (
                    <div
                      key={member.uid}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {member.displayName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {isGroupAdmin ? 'Group Admin' : isMember ? 'Member' : 'Not in group'}
                        </p>
                      </div>
                      {amIGroupAdmin && member.uid !== user?.uid && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isMember && (
                            <button
                              type="button"
                              onClick={() => handleToggleGroupAdmin(member.uid)}
                              title="Toggle group admin"
                              className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Shield className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggleGroupMember(member.uid)}
                            className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {isMember ? 'Remove' : 'Add'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Group AI Assistant Modal */}
      {showGroupAiModal && activeConv && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-blue-600" />
                <h3 className="font-display text-base font-semibold">
                  Group AI Assistant
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGroupAiModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                'Summarize this discussion and extract key decisions and action items.',
                'List all unresolved questions and owners from recent messages.',
                'Translate the last 10 messages into English.',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setGroupAiPrompt(preset)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={groupAiPrompt}
              onChange={(e) => setGroupAiPrompt(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGroupAiModal(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRunGroupAssistant}
                disabled={groupAiLoading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {groupAiLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Post AI Response to Chat</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report Content Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-semibold">Report Message</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Submit this message for administrator review.
            </p>
            <textarea
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Describe why this message violates guidelines..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitReport}
                disabled={reportReason.trim().length < 3}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                Submit Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
