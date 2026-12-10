# ATHEER Trading Pro — Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Identity & Email Verification**: Every Firestore read and write requires `request.auth != null`, `request.auth.token.email_verified == true`, and path/ownership binding `userId == request.auth.uid && data.ownerId == request.auth.uid`.
2. **Strict Schema Containment**: Every collection (`preferences`, `workspaces`, `journal`, `backtests`, `glBatches`, `dossiers`) enforces exact required/allowed keys (`hasAll` + `hasOnly` on `create`, `affectedKeys().hasOnly(...)` on `update`), strict primitive types, bounded string lengths, and finite numeric ranges.
3. **Immutable Audit Timestamps & Ownership**: `createdAt` and `ownerId` are immutable after creation; `createdAt == request.time` on `create` and `updatedAt == request.time` on both `create` and `update`.
4. **No Secret Material in Firestore**: Capital.com API keys, passwords, security tokens, and operator passcodes are NEVER stored in Firestore.
5. **Bounded Arrays & Safe IDs**: Document path IDs and embedded IDs must match `^[a-zA-Z0-9_-]+$` and `<= 128` chars; bounded arrays (`widgetIds`) must satisfy `size() >= 1 && size() <= 16`. Double-Entry `GlBatchSummary` documents enforce `totalDebitScaled == totalCreditScaled` and `isBalanced == true`.
6. **Zero Blanket Reads or Client Query Delegation**: Every `allow list` rule explicitly evaluates `resource.data.ownerId == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)

1. **Cross-Tenant Write Spoof**: User `uid-A` attempts `setDoc(/users/uid-B/preferences/default, { ownerId: 'uid-A', ... })`.
2. **Owner Field Spoofing**: User `uid-A` writes to `/users/uid-A/journal/n1` with `ownerId: 'uid-B'`.
3. **Unverified Email Bypass**: User `uid-A` with `email_verified: false` attempts to create a `SavedWorkspaceLayout`.
4. **Shadow / Ghost Field Injection**: User `uid-A` creates `/users/uid-A/preferences/default` with extra field `isAdmin: true`.
5. **Update-Gap / Privilege Escalation**: User `uid-A` updates `/users/uid-A/journal/n1` attempting to modify immutable `ownerId` or `createdAt`.
6. **Client Timestamp Forgery**: User `uid-A` creates `/users/uid-A/backtests/run1` with a hardcoded past `createdAt` timestamp instead of `serverTimestamp()` (`request.time`).
7. **Unbounded Payload / Denial-of-Wallet String**: User `uid-A` writes a `TradeJournalNote` with a 5,000-character `body` (exceeding 2,000-character bound).
8. **ID Poisoning**: User `uid-A` writes to `/users/uid-A/workspaces/bad$id..slash` or a 200-char document ID.
9. **Array Flooding & Element Poisoning**: User `uid-A` creates a workspace with 25 `widgetIds` (limit 16) or non-string element `[123]`.
10. **Cross-User List Scraping**: User `uid-A` attempts `getDocs(collection(db, 'users/uid-B/backtests'))`.
11. **Invalid Enum Injection**: User `uid-A` sets `defaultEnvironment: 'SANDBOX_ADMIN'` on preferences.
12. **Out-of-Range Numeric Poisoning**: User `uid-A` sets `masterVolume: 9999` (limit `0..100`) on preferences or `totalTrades: -5` on backtests.
