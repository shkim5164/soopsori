import "server-only";
import { createHmac } from "node:crypto";
import type { PerformanceVideo, Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { videoConfig } from "@/lib/video-config";
import { PART_BYTES, SONG_LIMIT, VIDEO_LIMIT, type Video, type VideoChapter } from "@/lib/videos";

export type VideoContext = { params: Promise<{ id: string }> };
export const meetingInfo = { meeting: { select: { title: true, date: true } } } as const;

export class VideoError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function config() {
  const settings = videoConfig();
  if (!settings) throw new VideoError("공연 영상 저장소가 아직 연결되지 않았습니다.", 503);
  return settings;
}

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function videoRoute(
  req: Request, adminOnly: boolean, run: (isAdmin: boolean, userId: string) => Promise<unknown>,
  { requiresStorage = true } = {},
) {
  try {
    const user = (await auth())?.user;
    if (!user?.id) throw new VideoError("로그인이 필요합니다.", 401);
    const admin = user.role === "ADMIN";
    if (!admin && (adminOnly || user.role !== "MEMBER")) throw new VideoError("권한이 없습니다.", 403);
    if (req.method !== "GET") {
      const authUrl = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
      const protocol = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.slice(0, -1);
      const origin = authUrl ? new URL(authUrl).origin : protocol + "://" + req.headers.get("host");
      if (req.headers.get("origin") !== origin || req.headers.get("sec-fetch-site") === "cross-site") {
        throw new VideoError("숲소리에서 다시 시도해 주세요.", 403);
      }
    }
    if (requiresStorage) config();
    return Response.json(await run(admin, user.id), { headers });
  } catch (error) {
    const known = error instanceof VideoError;
    return Response.json(
      { error: known ? error.message : "공연 영상 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." },
      { status: known ? error.status : 503, headers },
    );
  }
}

// Only return whitelisted metadata. In particular, upload IDs never appear in the catalog.
export function publicVideo(row: PerformanceVideo & { meeting: { title: string; date: Date } | null }): Video {
  return {
    id: row.id, title: row.title, kind: row.kind as Video["kind"], status: row.status as Video["status"],
    duration: row.duration, size: Number(row.size), createdAt: row.createdAt.toISOString(),
    meetingId: row.meetingId, meeting: row.meeting && { title: row.meeting.title, date: row.meeting.date.toISOString() },
    chapters: row.chapters as VideoChapter[],
  };
}

export async function findVideo(id: string, showPending = false) {
  const row = await prisma.performanceVideo.findUnique({ where: { id }, include: meetingInfo });
  if (!row || (!showPending && row.status !== "READY")) throw new VideoError("영상을 찾을 수 없습니다.", 404);
  return row;
}

export async function videoDetails(
  body: Record<string, unknown> | null, duration: number, size: number,
  db: Prisma.TransactionClient = prisma,
) {
  const { title, kind, meetingId = null, chapters } = body ?? {};
  if (typeof title !== "string" || !title.trim() || title.trim().length > 120 ||
      (kind !== "FULL" && kind !== "SONG") ||
      (meetingId !== null && (typeof meetingId !== "string" || !meetingId)) ||
      !Array.isArray(chapters)) {
    throw new VideoError("제목, 영상 종류와 모임 정보를 확인해 주세요.");
  }
  if (!Number.isSafeInteger(size) || size < 12 || size > VIDEO_LIMIT || (kind === "SONG" && size > SONG_LIMIT)) {
    throw new VideoError("파일 용량을 확인해 주세요. 곡별 영상은 최대 300MB입니다.", 413);
  }
  if (!Number.isFinite(duration) || duration <= 0) throw new VideoError("영상 길이를 확인해 주세요.");
  const meeting = meetingId && await db.meeting.findUnique({
    where: { id: meetingId },
    select: { meetingSongs: { select: {
      id: true, song: { select: { title: true, artist: true, band: { select: { name: true } } } },
    } } },
  });
  if (meetingId && !meeting) throw new VideoError("연결할 모임이 없습니다.", 404);

  const songs = new Map(meeting ? meeting.meetingSongs.map(item => [item.id, item.song]) : []);
  const saved: VideoChapter[] = [];
  for (const entry of chapters) {
    const { meetingSongId = null, startSeconds } = entry ?? {};
    if (!Number.isSafeInteger(startSeconds) || startSeconds < 0 || startSeconds >= duration ||
        startSeconds <= (saved.at(-1)?.startSeconds ?? -1)) {
      throw new VideoError("챕터마다 영상 길이 안에서 서로 다른 시작 시간을 순서대로 지정해 주세요.");
    }
    const song = meetingSongId === null ? undefined : songs.get(meetingSongId);
    if (meetingSongId !== null && !song) {
      throw new VideoError("모임의 세트리스트가 바뀌었습니다. 목록을 다시 확인해 주세요.");
    }
    songs.delete(meetingSongId);
    // Imported titles are initial values only. Editing a chapter never edits a Song.
    const { title: name = song?.title, artist = song?.artist ?? "", band = song?.band?.name ?? null } = entry;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
        typeof artist !== "string" || artist.trim().length > 120 ||
        (band !== null && (typeof band !== "string" || band.trim().length > 120))) {
      throw new VideoError("챕터 제목은 필수이며 제목, 아티스트, 밴드명은 각각 120자까지 입력할 수 있습니다.");
    }
    saved.push({ meetingSongId, startSeconds, title: name.trim(), artist: artist.trim(), band: band?.trim() || null });
  }
  return { title: title.trim(), kind, meetingId, chapters: saved };
}

export async function reserveVideo(data: Prisma.PerformanceVideoUncheckedCreateInput) {
  return prisma.$transaction(async tx => {
    // All reservations (including concurrent administrators) read the sum after taking this lock.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(735104, 9)`;
    const { _sum } = await tx.performanceVideo.aggregate({ _sum: { size: true } });
    if (Number(_sum.size ?? 0) + Number(data.size) > VIDEO_LIMIT) {
      throw new VideoError("업로드 중인 파일을 포함해 9GB를 초과합니다. 남은 공간을 확인해 주세요.", 409);
    }
    return tx.performanceVideo.create({ data });
  }, { isolationLevel: "ReadCommitted" });
}

// Complete and delete must not race each other. Only lock this video, never the whole catalog.
export async function withLockedVideo<T>(
  id: string, run: (row: PerformanceVideo, tx: Prisma.TransactionClient) => Promise<T>,
) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "PerformanceVideo" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.performanceVideo.findUnique({ where: { id } });
    if (!row) throw new VideoError("영상을 찾을 수 없습니다.", 404);
    return run(row, tx);
  }, { timeout: 20000 });
}

type Part = { partNumber: number; etag: string };

export function validateParts(parts: unknown, size: number): Part[] {
  if (!Array.isArray(parts) || parts.length !== Math.ceil(size / PART_BYTES) ||
      !parts.every((part, i) => part?.partNumber === i + 1 && typeof part.etag === "string" &&
        part.etag.length > 0 && part.etag.length <= 256)) {
    throw new VideoError("전송되지 않은 영상 조각이 있습니다.");
  }
  return parts.map(({ partNumber, etag }) => ({ partNumber, etag }));
}

export async function storage(action: "create" | "complete" | "delete", row: PerformanceVideo, parts?: Part[]) {
  const { origin, secret } = config();
  const response = await fetch(origin + "/control", {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    body: JSON.stringify({ action, id: row.id, size: Number(row.size), uploadId: row.uploadId ?? undefined, parts }),
  });
  const result = await response.json().catch(() => null);
  if (response.ok && (action === "create" ? typeof result?.uploadId === "string" && result.uploadId : result?.ok === true)) {
    return result;
  }
  if (action === "complete" && [400, 415, 422].includes(response.status)) {
    throw new VideoError("업로드한 MP4 영상의 형식과 용량을 확인해 주세요.", 422);
  }
  throw new VideoError("영상 저장소 요청에 실패했습니다. 잠시 후 다시 시도해 주세요.", 502);
}

export function grant(row: PerformanceVideo, op: "read" | "upload") {
  const { origin, secret } = config();
  if (op === "upload" && (row.status !== "PENDING" || !row.uploadId)) {
    throw new VideoError("업로드 대기 중인 영상이 아닙니다.", 409);
  }
  const exp = Math.floor(Date.now() / 1000) + (op === "read" ? 45 : 600);
  const data = Buffer.from(JSON.stringify({
    op, id: row.id, size: Number(row.size), exp, uploadId: op === "upload" ? row.uploadId : undefined,
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(data).digest("base64url");
  return { id: row.id, origin, token: data + "." + signature, exp };
}
