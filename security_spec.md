# Security Specification — Helix Prism

## 1. Data Invariants
1. **Identity Integrity**: Every document in `/leaderboard/{userId}` and `/users/{userId}` must have `userId == request.auth.uid` and `data.uid == request.auth.uid` on writes.
2. **Verified Email Requirement**: All writes require `request.auth.token.email_verified == true`.
3. **Monotonic Leaderboard Progress**: Updates to `/leaderboard/{userId}` cannot decrease `bestScore`, `maxLevel`, `maxCombo`, or `gamesPlayed`.
4. **PII Isolation**: `/users/{userId}` (which may hold `email`) is strictly owner-readable (`allow get: if request.auth.uid == userId`, `allow list: if false`). `/leaderboard/{userId}` contains zero PII.
5. **Immutable Audit Fields & Server Time**: `uid` and `createdAt` cannot change after creation; `createdAt` and `updatedAt` must equal `request.time`.
6. **Strict Schema & Bounds**: Unknown/ghost fields are blocked via `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`; all strings and numbers are strictly bounded.

## 2. Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Write**: Create `/leaderboard/user1` with `auth: null`.
2. **Unverified Email Write**: Create `/leaderboard/user1` with `email_verified: false`.
3. **UID Spoofing**: Authenticated as `userA`, write `/leaderboard/userB` or set `data.uid = "userB"`.
4. **Shadow/Ghost Field Injection**: Create `/leaderboard/userA` with extra field `isAdmin: true`.
5. **PII Leak Attempt**: Authenticated as `userA`, `get` `/users/userB`.
6. **User Collection Enumeration**: Authenticated as `userA`, `list` `/users`.
7. **Score Inflation / Out-of-Bounds**: Update `/leaderboard/userA` with `bestScore: 999999999999` or negative `bestScore: -10`.
8. **Score Regression / Tampering**: Update `/leaderboard/userA` with `bestScore` lower than existing.
9. **Client Timestamp Forgery**: Create `/leaderboard/userA` with client-forged `createdAt` != `request.time`.
10. **Immutable Field Mutation**: Update `/leaderboard/userA` changing `createdAt` or `uid`.
11. **Malformed Document ID Poisoning**: Create `/leaderboard/invalid$id!with/slashes` or >128 chars.
12. **Type Poisoning**: Update `/leaderboard/userA` with `displayName: 12345` or 500-char string.
