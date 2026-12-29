BEGIN;

CREATE TABLE "PerformanceVideo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('SONG', 'FULL')),
    "meetingId" TEXT,
    "chapters" JSONB NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL CHECK ("duration" > 0),
    "size" BIGINT NOT NULL CHECK ("size" BETWEEN 1 AND 9000000000),
    "uploadId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'READY')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PerformanceVideo_meetingId_fkey" FOREIGN KEY ("meetingId")
        REFERENCES "Meeting" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "PerformanceVideo_meetingId_idx" ON "PerformanceVideo" ("meetingId");

CREATE TABLE "VideoComment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "content" TEXT NOT NULL CHECK (char_length(btrim("content")) BETWEEN 1 AND 1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "videoId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "VideoComment_videoId_fkey" FOREIGN KEY ("videoId")
        REFERENCES "PerformanceVideo" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "VideoComment_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "VideoComment_videoId_createdAt_id_idx" ON "VideoComment" ("videoId", "createdAt", "id");
CREATE INDEX "VideoComment_userId_idx" ON "VideoComment" ("userId");

ALTER TABLE "PerformanceVideo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VideoComment" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PerformanceVideo", "VideoComment" FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "PerformanceVideo", "VideoComment" FROM anon;
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "PerformanceVideo", "VideoComment" FROM authenticated;
    END IF;
END $$;

COMMIT;
