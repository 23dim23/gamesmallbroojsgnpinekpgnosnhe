# Security Specification — Helix Jump 3D Leaderboard

## Data Invariants
1. Document ID `{userId}` in `/leaderboard/{userId}` MUST equal `request.auth.uid` and `data.uid` on all writes.
2. Only verified authenticated users (`request.auth != null && request.auth.token.email_verified == true`) can create or update their own leaderboard record.
3. Leaderboard documents MUST NEVER store PII (`email`, `phone`, `address`).
4. `createdAt` and `uid` are immutable after creation; `createdAt` and `updatedAt` MUST match server `request.time`.
5. `bestScore` (`0..10000000`) and `bestLevel` (`1..10000`) are monotonically non-decreasing on updates and strictly validated integers.
6. `displayName` MUST be a string of length `1..24` matching `^[a-zA-Z0-9а-яА-ЯёЁ_ \-.]+$`.

## Dirty Dozen Payloads (Must All Yield PERMISSION_DENIED)
1. Unauthenticated create/update on `/leaderboard/attackerUid`.
2. Verified user creating `/leaderboard/victimUid` with `uid: "victimUid"` (Identity Spoofing).
3. Verified user creating `/leaderboard/myUid` with extra shadow field `isAdmin: true` (Shadow Field Injection).
4. Verified user creating `/leaderboard/myUid` with `email: "user@example.com"` (PII Injection).
5. Verified user creating `/leaderboard/myUid` with `bestScore: -50` or `bestScore: 999999999` (Score Bounds Violation).
6. Verified user creating `/leaderboard/myUid` with `bestScore: "1000"` string instead of integer (Type Poisoning).
7. Verified user updating `/leaderboard/myUid` with `bestScore: 5` when existing `bestScore` is `500` (Score Regression).
8. Verified user updating `/leaderboard/myUid` while mutating `createdAt` or `uid` (Immortal Field Violation).
9. Verified user creating `/leaderboard/myUid` with forged client timestamp `createdAt` != `request.time` (Temporal Forgery).
10. Verified user creating `/leaderboard/myUid` with 5000-char `displayName` or XSS characters `<script>` (Resource/String Poisoning).
11. Unverified auth token (`email_verified: false`) writing `/leaderboard/myUid` (Unverified Write).
12. Path poisoning `/leaderboard/..%2Fadmin` or 1.5KB document ID (Path Variable Hardening).
