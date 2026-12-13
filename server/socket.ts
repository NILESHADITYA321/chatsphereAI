import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { verifyBearerToken } from './auth.ts';

export interface PresenceRecord {
  uid: string;
  displayName: string;
  status: 'online' | 'busy';
  socketIds: Set<string>;
}

const presenceMap = new Map<string, PresenceRecord>();

function serializePresence() {
  return Array.from(presenceMap.values()).map((entry) => ({
    uid: entry.uid,
    displayName: entry.displayName,
    status: entry.status,
  }));
}

export function attachSocketServer(httpServer: HttpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: true,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token || typeof token !== 'string') {
        return next(new Error('Authentication token required'));
      }
      const decoded = await verifyBearerToken(token);
      if (!decoded.email_verified) {
        return next(new Error('Verified email required'));
      }
      socket.data.uid = decoded.uid;
      socket.data.displayName = decoded.name || decoded.email || 'User';
      next();
    } catch {
      next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    const uid = socket.data.uid as string;
    const displayName = socket.data.displayName as string;

    const existing = presenceMap.get(uid);
    if (existing) {
      existing.socketIds.add(socket.id);
      existing.displayName = displayName;
    } else {
      presenceMap.set(uid, {
        uid,
        displayName,
        status: 'online',
        socketIds: new Set([socket.id]),
      });
    }

    // Personal room for direct notification pushes
    socket.join(`user:${uid}`);
    socket.emit('presence:list', serializePresence());
    io.emit('presence:update', serializePresence());

    socket.on('presence:set_status', (status: 'online' | 'busy') => {
      if (status !== 'online' && status !== 'busy') return;
      const record = presenceMap.get(uid);
      if (record) {
        record.status = status;
        io.emit('presence:update', serializePresence());
      }
    });

    socket.on('room:join', (conversationId: string) => {
      if (typeof conversationId !== 'string' || !conversationId) return;
      socket.join(`conv:${conversationId}`);
    });

    socket.on('room:leave', (conversationId: string) => {
      if (typeof conversationId !== 'string' || !conversationId) return;
      socket.leave(`conv:${conversationId}`);
    });

    socket.on('typing:start', (payload: { conversationId: string }) => {
      if (!payload?.conversationId) return;
      socket.to(`conv:${payload.conversationId}`).emit('typing:update', {
        conversationId: payload.conversationId,
        uid,
        displayName,
        isTyping: true,
      });
    });

    socket.on('typing:stop', (payload: { conversationId: string }) => {
      if (!payload?.conversationId) return;
      socket.to(`conv:${payload.conversationId}`).emit('typing:update', {
        conversationId: payload.conversationId,
        uid,
        displayName,
        isTyping: false,
      });
    });

    socket.on(
      'message:notify',
      (payload: {
        conversationId: string;
        messageId: string;
        recipientIds: string[];
        preview: string;
      }) => {
        if (!payload?.conversationId || !payload?.messageId) return;
        socket.to(`conv:${payload.conversationId}`).emit('message:ping', {
          conversationId: payload.conversationId,
          messageId: payload.messageId,
          senderId: uid,
          senderName: displayName,
          preview: String(payload.preview || '').slice(0, 120),
        });
        if (Array.isArray(payload.recipientIds)) {
          for (const targetUid of payload.recipientIds.slice(0, 25)) {
            if (targetUid && targetUid !== uid) {
              io.to(`user:${targetUid}`).emit('notification:ping', {
                conversationId: payload.conversationId,
                senderId: uid,
                senderName: displayName,
                preview: String(payload.preview || '').slice(0, 120),
              });
            }
          }
        }
      },
    );

    socket.on('disconnect', () => {
      const record = presenceMap.get(uid);
      if (record) {
        record.socketIds.delete(socket.id);
        if (record.socketIds.size === 0) {
          presenceMap.delete(uid);
        }
        io.emit('presence:update', serializePresence());
      }
    });
  });

  return io;
}
