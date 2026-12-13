export type AiMode =
  | 'general'
  | 'study'
  | 'coding'
  | 'writing'
  | 'research'
  | 'creative';

export type ResponseStyle = 'concise' | 'balanced' | 'detailed';

export type UserPresenceStatus = 'online' | 'offline' | 'busy';

export const BLUEPRINT_LIMITS = {
  UID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 80,
  TITLE_MAX: 120,
  CATEGORY_MAX: 40,
  AI_MESSAGE_MAX: 32000,
  CHAT_MESSAGE_MAX: 8000,
  FILE_NAME_MAX: 180,
  CHUNK_TEXT_MAX: 4000,
  REPORT_REASON_MAX: 500,
  PARTICIPANTS_MAX: 25,
  ADMINS_MAX: 10,
  ATTACHMENT_DATA_MAX: 280000,
} as const;

export const ADMIN_BOOTSTRAP_EMAIL = 'nileshaditya321@gmail.com';

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  status: UserPresenceStatus;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  preferredLanguage: string;
  preferredAiMode: AiMode;
  responseStyle: ResponseStyle;
  personalizationNotes: string;
  updatedAt: unknown;
}

export interface AiConversation {
  id: string;
  userId: string;
  title: string;
  mode: AiMode;
  category: string;
  pinned: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: AiMode;
  documentId: string;
  createdAt: unknown;
}

export interface KnowledgeDocument {
  id: string;
  userId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  chunkCount: number;
  summary: string;
  status: 'processing' | 'ready';
  createdAt: unknown;
  updatedAt: unknown;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  userId: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  createdAt: unknown;
}

export interface ChatConversation {
  id: string;
  type: 'private' | 'group';
  name: string;
  createdBy: string;
  participantIds: string[];
  adminIds: string[];
  lastMessagePreview: string;
  lastMessageAt: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  content: string;
  messageType: 'text' | 'file' | 'ai_summary' | 'system';
  attachmentName: string;
  attachmentType: string;
  attachmentDataUrl: string;
  readBy: string[];
  edited: boolean;
  deleted: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  senderId: string;
  type: 'message' | 'group' | 'mention' | 'ai' | 'system';
  title: string;
  content: string;
  conversationId: string;
  read: boolean;
  createdAt: unknown;
}

export interface ContentReport {
  id: string;
  reporterId: string;
  targetUserId: string;
  conversationId: string;
  messageId: string;
  reason: string;
  status: 'open' | 'reviewed' | 'resolved';
  createdAt: unknown;
  updatedAt: unknown;
}

export interface OnlinePresenceEntry {
  uid: string;
  displayName: string;
  status: 'online' | 'busy';
}

export interface ConversationSummaryResult {
  overview: string;
  topics: string[];
  decisions: string[];
  actionItems: string[];
  keywords: string[];
}
