-- (T-022) OAuth 2.1 for AI assistants, part 2: the approval. Purely additive: two defaulted columns on OAuthCode and one new table (the armed window).
-- No existing row is rewritten; ApiToken is not touched. There is no down-migration: before going back to an older core, run
-- `node scripts/oauth-revoke.mjs revoke-all` (docs/SECURITE.md).
ALTER TABLE "OAuthCode" ADD COLUMN "level" TEXT NOT NULL DEFAULT 'read';
ALTER TABLE "OAuthCode" ADD COLUMN "days" INTEGER NOT NULL DEFAULT 90;

-- CreateTable
CREATE TABLE "OAuthArm" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "bindingHash" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "requestId" TEXT,
    "csrfHash" TEXT,
    "clientId" TEXT,
    "redirectUri" TEXT,
    "codeChallenge" TEXT,
    "state" TEXT,
    "resource" TEXT,
    "requestedAt" DATETIME,
    "replaced" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "OAuthArm_bindingHash_key" ON "OAuthArm"("bindingHash");
CREATE UNIQUE INDEX "OAuthArm_requestId_key" ON "OAuthArm"("requestId");
CREATE INDEX "OAuthArm_userId_idx" ON "OAuthArm"("userId");
