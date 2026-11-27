BEGIN;

CREATE TABLE "RehearsalGrant" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    CONSTRAINT "RehearsalGrant_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "RehearsalCredential" (
    "tokenHash" TEXT NOT NULL PRIMARY KEY,
    "challenge" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "RehearsalCredential_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "RehearsalGrant" ("userId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "RehearsalCredential_expiresAt_idx" ON "RehearsalCredential" ("expiresAt");
CREATE INDEX "RehearsalCredential_userId_idx" ON "RehearsalCredential" ("userId");

-- Only the club's server connection can issue credentials or change grants.
ALTER TABLE "RehearsalGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RehearsalCredential" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "RehearsalGrant", "RehearsalCredential" FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "RehearsalGrant", "RehearsalCredential" FROM anon;
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "RehearsalGrant", "RehearsalCredential" FROM authenticated;
    END IF;
END $$;

COMMIT;
