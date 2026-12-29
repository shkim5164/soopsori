// TEST_VIDEO_DATABASE_URL must point to a disposable local PostgreSQL database.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import ts from "typescript";

const connectionString = process.env.TEST_VIDEO_DATABASE_URL;
const db = connectionString && new URL(connectionString);
if (!db || !["postgres:", "postgresql:"].includes(db.protocol) || db.search ||
    !["127.0.0.1", "localhost", "[::1]"].includes(db.hostname)) {
  throw new Error("TEST_VIDEO_DATABASE_URL에 쿼리 없는 로컬 테스트용 PostgreSQL 주소를 지정해 주세요.");
}
const schema = "video_test_" + randomBytes(12).toString("hex");
const pool = new pg.Pool({ connectionString, options: "-c search_path=" + schema });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
const env = {
  AUTH_URL: "https://club.example", VIDEO_WORKER_URL: "https://videos.example",
  VIDEO_WORKER_SECRET: randomBytes(32).toString("hex"),
};
let actor;
let failAction;
const controls = [];
async function worker(url, options) {
  assert.equal(url, env.VIDEO_WORKER_URL + "/control");
  assert.equal(options.method, "POST");
  assert.ok(options.headers.Authorization === "Bearer " + env.VIDEO_WORKER_SECRET);
  const body = JSON.parse(options.body);
  controls.push(body);
  if (body.action === failAction) return new Response(null, { status: 503 });
  return Response.json(body.action === "create" ? { uploadId: "upload-" + body.id } : { ok: true });
}

const require = createRequire(import.meta.url);
const imports = { "server-only": {}, "@/lib/prisma": { prisma }, "@/auth": { auth: async () => actor } };
async function load(path) {
  const source = await readFile(new URL("../src/" + path + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, require: id => imports[id] ?? require(id), process: { env },
    fetch: worker, URL, Response, Date, Buffer, AbortSignal,
  });
  return exports;
}
imports["@/lib/videos"] = await load("lib/videos");
imports["@/lib/video-config"] = await load("lib/video-config");
imports["@/lib/video-server"] = await load("lib/video-server");
const catalog = await load("app/api/videos/route");
const setlists = await load("app/api/videos/setlists/route");
const detail = await load("app/api/videos/[id]/route");
const complete = await load("app/api/videos/[id]/complete/route");
const upload = await load("app/api/videos/[id]/upload/route");
const playback = await load("app/api/videos/[id]/playback/route");
const comments = await load("app/api/videos/[id]/comments/route");
const commentDetail = await load("app/api/videos/[id]/comments/[commentId]/route");

async function call(route, method, expected, idOrParams, body, origin = env.AUTH_URL) {
  const req = new Request(env.AUTH_URL + "/api/videos", {
    method, headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const params = typeof idOrParams === "object" ? idOrParams : { id: idOrParams };
  const res = await route[method](req, { params: Promise.resolve(params) });
  assert.match(res.headers.get("cache-control"), /no-store/);
  const data = await res.json();
  if (expected) assert.equal(res.status, expected, data.error);
  return expected ? data : res;
}
const list = () => call(catalog, "GET", 200);
const chapter = (meetingSongId, startSeconds) => ({ meetingSongId, startSeconds });
const full = {
  title: "정기 공연", kind: "FULL", size: 20_000_000, duration: 7200, meetingId: "concert",
  chapters: [chapter("a", 0), chapter("b", 3601)],
};
const create = (status, changes = {}) => call(catalog, "POST", status, undefined, { ...full, ...changes });
const parts = [1, 2].map(partNumber => ({ partNumber, etag: "part-" + partNumber }));
const admin = { user: { id: "admin", role: "ADMIN" } };
const member = { user: { id: "member", role: "MEMBER" } };
const listener = { user: { id: "listener", role: "MEMBER" } };
const removeComment = (id, commentId, status, origin) =>
  call(commentDetail, "DELETE", status, { id, commentId }, undefined, origin);

async function checkComments(id) {
  const listComments = async videoId => (await call(comments, "GET", 200, videoId)).comments;
  const post = async content => (await call(comments, "POST", 200, id, { content })).comment;
  for (const [user, status] of [[undefined, 401], [{ user: { id: "guest", role: "GUEST" } }, 403]]) {
    actor = user;
    await call(comments, "GET", status, id);
    await call(comments, "POST", status, id, { content: "응원합니다" });
    await removeComment(id, "missing", status);
  }

  actor = member;
  await call(comments, "GET", 404, "missing");
  await call(comments, "POST", 404, "missing", { content: "응원합니다" });
  await call(comments, "POST", 403, id, { content: "응원합니다" }, "https://other.example");
  for (const content of [undefined, null, 1, "", " \n ", "가\0나", "가".repeat(1001)]) {
    await call(comments, "POST", 400, id, { content });
  }
  assert.deepEqual(await listComments(id), []);
  // The session and the route, never client-supplied IDs, select the author and video.
  const { comment: first } = await call(comments, "POST", 200, id, {
    content: "  멋  ", userId: "admin", videoId: "missing",
  });
  assert.ok(first.id && Number.isFinite(Date.parse(first.createdAt)));
  assert.deepEqual(first, {
    id: first.id, createdAt: first.createdAt, content: "멋", canDelete: true,
    user: { id: "member", name: "연주자", image: "/member.png" },
  });
  await removeComment(id, first.id, 403, "https://other.example");
  actor = listener;
  await removeComment(id, first.id, 403);
  const second = await post("가".repeat(1000));
  assert.deepEqual(second.user, { id: "listener", name: "listener", image: null });
  assert.equal(second.content.length, 1000);
  assert.deepEqual(await listComments(id), [{ ...first, canDelete: false }, second]);

  actor = admin;
  const other = await create(200);
  await call(complete, "POST", 200, other.id, { parts });
  assert.deepEqual(await listComments(other.id), []);
  await removeComment(other.id, first.id, 404);
  assert.deepEqual(await listComments(id), [first, second]);
  await call(detail, "DELETE", 200, other.id);
  await removeComment(id, second.id, 200);
  await removeComment(id, second.id, 404);
  const last = await post("다음 무대도 기대해 주세요.");
  actor = member;
  await removeComment(id, first.id, 200);
  assert.deepEqual(await listComments(id), [{ ...last, canDelete: false }]);

  // Removing the author must leave the other member's comment and video intact.
  actor = listener;
  await post("좋아요");
  await pool.query(`DELETE FROM "User" WHERE id = 'listener'`);
  actor = admin;
  assert.deepEqual(await listComments(id), [last]);
}

await pool.query(`CREATE SCHEMA "${schema}"`);
try {
  await pool.query(`
    CREATE TABLE "User" (id text PRIMARY KEY, username text NOT NULL, name text, image text);
    INSERT INTO "User" VALUES ('admin', 'admin', '관리자', null),
      ('member', 'member', '연주자', '/member.png'), ('listener', 'listener', null, null);
    CREATE TABLE "Meeting" (id text PRIMARY KEY, title text, date timestamp);
    CREATE TABLE "Band" (id text PRIMARY KEY, name text);
    CREATE TABLE "Song" (id text PRIMARY KEY, title text, artist text, "bandId" text);
    CREATE TABLE "MeetingSong" (id text PRIMARY KEY, "meetingId" text, "songId" text, "orderNum" integer DEFAULT 0);
    INSERT INTO "Meeting" VALUES ('concert', '정기 공연', now()), ('other', '다른 모임', now());
    INSERT INTO "Band" VALUES ('band', '숲소리');
    INSERT INTO "Song" VALUES ('1', '첫 곡', '가수', 'band'), ('2', '앵콜', '가수', null);
    INSERT INTO "MeetingSong" VALUES ('a', 'concert', '1'), ('b', 'concert', '2'), ('c', 'other', '1');
  `);
  // The preview must work before R2 activation and before the video table exists.
  const enabled = { ...env };
  env.VIDEO_WORKER_URL = "";
  env.VIDEO_WORKER_SECRET = "";
  await call(setlists, "GET", 401);
  actor = member;
  await call(setlists, "GET", 403);
  await call(catalog, "GET", 503);
  actor = admin;
  const preview = await call(setlists, "GET", 200);
  assert.equal(preview.find(m => m.id === "concert").meetingSongs[0].song.title, "첫 곡");
  await create(503);
  env.VIDEO_WORKER_URL = enabled.VIDEO_WORKER_URL;
  await create(503);
  env.VIDEO_WORKER_SECRET = enabled.VIDEO_WORKER_SECRET;
  env.VIDEO_WORKER_URL = "http://insecure.example";
  await create(503);
  assert.equal(controls.length, 0);
  Object.assign(env, enabled);
  actor = undefined;
  const change = new URL("../prisma/changes/20261229_performance_videos.sql", import.meta.url);
  await pool.query(await readFile(change, "utf8"));
  await call(catalog, "GET", 401);
  await call(playback, "POST", 401, "missing");
  actor = { user: { id: "guest", role: "GUEST" } };
  await call(catalog, "GET", 403);
  actor = member;
  await create(403);
  actor = admin;
  await call(catalog, "POST", 403, undefined, full, "https://other.example");
  await create(413, { kind: "SONG", chapters: [], size: 300_000_001 });
  for (const chapters of [
    [chapter("c", 0)], [chapter("a", 1), chapter("a", 2)],
    [{ ...chapter("c", 0), title: "다른 모임 곡" }],
    [chapter("a", 1), chapter("b", 1)], [chapter("a", full.duration)], [chapter("a", -1)],
  ]) await create(400, { chapters });
  for (const chapters of [
    [{ startSeconds: 0 }], [{ title: "  ", startSeconds: 0 }],
    [{ title: "가".repeat(121), startSeconds: 0 }],
    [{ ...chapter("a", 0), title: "모임 없이 연결한 곡" }],
    [{ title: "소개", startSeconds: 1 }, { title: "연주", startSeconds: 1 }],
  ]) await create(400, { meetingId: null, chapters });
  assert.equal(controls.length, 0);

  failAction = "create";
  await create(502);
  assert.equal((await list()).usedBytes, 0);
  failAction = undefined;
  const { id } = await create(200);
  assert.equal((await list()).videos[0].status, "PENDING");
  await call(upload, "POST", 200, id);
  actor = member;
  assert.deepEqual(await list(), { videos: [], usedBytes: 0, isAdmin: false });
  await call(detail, "GET", 404, id);
  await call(playback, "POST", 404, id);
  await call(comments, "GET", 404, id);
  await call(comments, "POST", 404, id, { content: "준비 중인 영상" });
  await removeComment(id, "missing", 404);
  await call(upload, "POST", 403, id);
  await call(complete, "POST", 403, id, { parts });
  actor = admin;
  await call(complete, "POST", 400, id, { parts: [parts[0]] });
  failAction = "complete";
  await call(complete, "POST", 502, id, { parts });
  assert.equal((await list()).usedBytes, full.size);
  failAction = undefined;
  await call(complete, "POST", 200, id, { parts });
  assert.deepEqual(controls.at(-1), { action: "complete", id, uploadId: "upload-" + id, size: full.size, parts });
  await call(upload, "POST", 409, id);

  actor = member;
  const { video } = await call(detail, "GET", 200, id);
  assert.deepEqual((await list()).videos, [video]);
  assert.equal(video.status, "READY");
  assert.equal("uploadId" in video, false);
  assert.deepEqual(video.chapters.map(c => [c.title, c.band, c.startSeconds]), [["첫 곡", "숲소리", 0], ["앵콜", null, 3601]]);
  const { token } = await call(playback, "POST", 200, id);
  const [data, signature] = token.split(".");
  assert.ok(signature === createHmac("sha256", env.VIDEO_WORKER_SECRET).update(data).digest("base64url"));
  const grant = JSON.parse(Buffer.from(data, "base64url"));
  assert.equal(grant.op, "read");
  assert.equal(grant.id, id);
  assert.ok(grant.exp > Date.now() / 1000 && grant.exp <= Date.now() / 1000 + 45);
  await call(detail, "PATCH", 403, id, full);
  await call(detail, "DELETE", 403, id);
  actor = admin;

  // Editing the video can mix custom labels and linked songs without changing the setlist.
  const linked = { ...chapter("a", 15), title: "첫 곡 라이브", artist: "편곡자", band: "특별 무대" };
  const intro = { title: "인사", startSeconds: 0 };
  const mixed = { ...full, chapters: [intro, linked, chapter("b", 3601)] };
  await call(detail, "PATCH", 200, id, mixed);
  const saved = (await call(detail, "GET", 200, id)).video.chapters;
  assert.deepEqual(saved, [
    { ...intro, meetingSongId: null, artist: "", band: null }, linked, video.chapters[1],
  ]);
  const original = await prisma.meetingSong.findUnique({
    where: { id: "a" },
    select: { meetingId: true, song: { select: { title: true, artist: true, band: { select: { name: true } } } } },
  });
  assert.deepEqual(original, {
    meetingId: "concert", song: { title: "첫 곡", artist: "가수", band: { name: "숲소리" } },
  });
  for (const chapters of [[{ ...linked, title: " " }], [intro, { ...linked, startSeconds: 0 }]]) {
    await call(detail, "PATCH", 400, id, { ...mixed, chapters });
  }
  assert.deepEqual((await call(detail, "GET", 200, id)).video.chapters, saved);
  const edit = { ...full, title: "곡별 영상", kind: "SONG", chapters: [chapter("b", 0)] };
  assert.equal((await call(detail, "PATCH", 200, id, edit)).video.title, edit.title);
  await checkComments(id);
  await call(detail, "DELETE", 200, id);
  assert.equal(await prisma.videoComment.count({ where: { videoId: id } }), 0);
  await call(comments, "GET", 404, id);
  await call(playback, "POST", 404, id);

  // A standalone song can carry several manually entered chapters, even with no meeting.
  const solo = { ...chapter(null, 65), title: "기타 솔로", artist: "가수", band: "숲소리" };
  const song = { kind: "SONG", meetingId: null, chapters: [intro, solo] };
  const { id: songId } = await create(200, song);
  await call(complete, "POST", 200, songId, { parts });
  const standalone = (await call(detail, "GET", 200, songId)).video;
  assert.equal(standalone.meetingId, null);
  assert.equal(standalone.meeting, null);
  assert.deepEqual(standalone.chapters, [saved[0], solo]);
  const revised = { ...solo, title: "곡".repeat(120), startSeconds: 72 };
  const updateSong = chapters => call(detail, "PATCH", 200, songId, { ...song, title: "공연 녹화", chapters });
  await updateSong([revised]);
  assert.deepEqual((await call(detail, "GET", 200, songId)).video.chapters, [revised]);
  await updateSong([]);
  assert.deepEqual((await call(detail, "GET", 200, songId)).video.chapters, []);
  await call(detail, "DELETE", 200, songId);

  // Two simultaneous 5 GB requests must not both reserve the last 9 GB.
  const concurrent = await Promise.all([create(null, { size: 5_000_000_000 }), create(null, { size: 5_000_000_000 })]);
  assert.deepEqual(concurrent.map(res => res.status).sort(), [200, 409]);
  const pending = (await list()).videos[0];
  failAction = "delete";
  await call(detail, "DELETE", 502, pending.id);
  assert.equal((await list()).usedBytes, 5_000_000_000);
  await create(409, { size: 4_000_000_001 });
  failAction = undefined;
  const rest = await create(200, { size: 4_000_000_000 });
  assert.equal((await list()).usedBytes, 9_000_000_000);
  for (const row of [pending, rest]) await call(detail, "DELETE", 200, row.id);
  assert.equal((await list()).usedBytes, 0);
  console.log("공연 영상 권한·세트리스트·자유 챕터·업로드·재생·댓글 권한 및 연쇄 삭제·편집·삭제·실패 복구·9GB 동시 예약 검증 통과");
} finally {
  await prisma.$disconnect();
  await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  await pool.end();
}
