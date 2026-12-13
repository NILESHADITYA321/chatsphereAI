# ChatSphere AI — Firestore Security Specification

## 1. Data Invariants
1. **PII Isolation**: `users/{userId}` holds only public directory attributes (`uid`, `displayName`, `photoURL`, `status`, `createdAt`, `updatedAt`). All PII (`email`) and personalization settings live under `users/{userId}/private/info`, readable and writable only by `isOwner(userId)` or `isAdmin()`.
2. **Ownership & Master Gate**: Every `aiConversations/{convId}/messages/{messageId}` write/read verifies ownership of parent `/aiConversations/{convId}`. Every `documents/{docId}/chunks/{chunkId}` write/read verifies ownership of parent `/documents/{docId}`. Every `conversations/{convId}/messages/{messageId}` write/read verifies `request.auth.uid` is in parent `/conversations/{convId}` `participantIds`.
3. **Immutable Audit & Ownership Fields**: `createdAt`, `userId`, `createdBy`, `senderId`, `reporterId`, and `conversationId`/`documentId` cannot be altered after creation.
4. **Server Timestamps**: All `createdAt` and `updatedAt` fields must equal `request.time`.
5. **Bounded Payloads**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), all strings enforce explicit `.size()` limits, and arrays (`participantIds <= 25`, `adminIds <= 10`, `readBy <= 25`, `embedding <= 3072`) are bounded and type-checked.
6. **Admin Isolation & Terminal State Locking**: Only verified admins (`nileshaditya321@gmail.com` with `email_verified == true` or `admins/{uid}` grant) can read/manage `/admins` or modify `/reports` status. Reports in terminal state `'resolved'` cannot be altered by non-admins.

## 2. The "Dirty Dozen" Payloads (Adversarial Rejections)
1. **Identity Spoofing on AI Conversation**: Authenticated as `userA`, attempt `create` on `/aiConversations/conv1` with `userId: "userB"`. -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on User Profile**: Authenticated as `userA`, attempt `create` on `/users/userA` with extra field `isAdmin: true`. -> `PERMISSION_DENIED`.
3. **Client Timestamp Forgery**: Authenticated as `userA`, attempt `create` on `/aiConversations/conv1` with `createdAt: Timestamp(2020-01-01)`. -> `PERMISSION_DENIED`.
4. **Cross-User PII Access**: Authenticated as `userA`, attempt `get` on `/users/userB/private/info`. -> `PERMISSION_DENIED`.
5. **Path Variable Poisoning**: Authenticated as `userA`, attempt `create` on `/aiConversations/bad$id*with!spaces` -> `PERMISSION_DENIED`.
6. **Orphaned AI Message**: Authenticated as `userA`, attempt `create` on `/aiConversations/nonexistent/messages/m1` -> `PERMISSION_DENIED`.
7. **Unauthorized Group Join**: Authenticated as `userC` (not in `participantIds`), attempt `update` on `/conversations/group1` to append `userC` to `participantIds`. -> `PERMISSION_DENIED`.
8. **Message Content Overwrite by Non-Sender**: Authenticated as `userB` (participant), attempt `update` on `/conversations/c1/messages/m1` owned by `userA` modifying `content`. -> `PERMISSION_DENIED`.
9. **Unbounded Participant Array (Denial of Wallet)**: Authenticated as `userA`, attempt `create` on `/conversations/g1` with 30 `participantIds`. -> `PERMISSION_DENIED`.
10. **Self-Assigned Admin Escalation**: Authenticated as non-admin `userA`, attempt `create` on `/admins/userA`. -> `PERMISSION_DENIED`.
11. **Report Terminal State Bypass**: Authenticated as `userA`, attempt `update` on `/reports/r1` (where `status == 'resolved'`) to change `status` back to `'open'`. -> `PERMISSION_DENIED`.
12. **Blanket List Query Bypass**: Authenticated as `userA`, attempt un-scoped `list` on `/aiConversations` without `where('userId', '==', userA)`. -> `PERMISSION_DENIED`.
