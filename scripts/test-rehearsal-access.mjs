// Run against a disposable local PostgreSQL using TEST_REHEARSAL_DATABASE_URL.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import ts from "typescript";

const connectionString = process.env.TEST_REHEARSAL_DATABASE_URL;
if (!connectionString || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname)) {
  throw new Error("TEST_REHEARSAL_DATABASE_URL에 로컬 테스트용 PostgreSQL 주소를 지정해 주세요.");
}
const schema = "rehearsal_test_" + randomBytes(12).toString("hex");
const pool = new pg.Pool({ connectionString, options: "-c search_path=" + schema });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema }) });
const require = createRequire(import.meta.url);
const clubOrigin = "https://club.example";
const env = { AUTH_URL: clubOrigin, REHEARSAL_APP_URL: "https://rehearsal.example", REHEARSAL_SSO_SECRET: randomBytes(32).toString("hex") };
async function loadModule(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, require: id => imports[id] ?? require(id), process: { env }, URL, Response, Date,
  });
  return exports;
}
const issuer = await loadModule("../src/lib/rehearsal.ts", { "@/lib/prisma": { prisma } });
const sessionRoute = await loadModule("../src/app/api/rehearsal/session/route.ts", { "@/lib/rehearsal": issuer });
const songsRoute = await loadModule("../src/app/api/rehearsal/songs/route.ts", {
  "@/lib/prisma": { prisma }, "@/lib/rehearsal": issuer,
});
let actor;
const admin = await loadModule("../src/app/api/admin/members/[id]/rehearsal/route.ts", {
  "@/lib/prisma": { prisma }, "@/lib/rehearsal": issuer, "@/auth": { auth: async () => actor },
});
const hash = value => createHash("sha256").update(value).digest("base64url");
const verifier = randomBytes(32).toString("base64url");
const challenge = hash(verifier);
const userId = "club-member";
const issue = () => issuer.issueRehearsalCode(userId, challenge);
async function setAccess(allowed, origin = clubOrigin) {
  const request = new Request("http://internal:3000/api/admin/members/club-member/rehearsal", {
    method: "PUT", headers: { Origin: origin }, body: JSON.stringify({ allowed }),
  });
  return (await admin.PUT(request, { params: Promise.resolve({ id: userId }) })).status;
}
const grant = async () => assert.equal(await setAccess(true), 200);
const revoke = async () => assert.equal(await setAccess(false), 200);
const expire = token => prisma.rehearsalCredential.update({
  where: { tokenHash: hash(token) }, data: { expiresAt: new Date(0) },
});

await pool.query(`CREATE SCHEMA "${schema}"`);
try {
  // PGlite ignores the connection startup options for its shared session.
  await pool.query(`SET search_path TO "${schema}"`);
  await pool.query('CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "name" TEXT, "username" TEXT NOT NULL, "role" TEXT NOT NULL)');
  const change = await readFile(new URL("../prisma/changes/20261127_rehearsal_access.sql", import.meta.url), "utf8");
  await pool.query(change);
  await pool.query('INSERT INTO "User" ("id", "username", "role") VALUES ($1, $2, $3)', [userId, "member-one", "MEMBER"]);

  assert.equal(await issue(), null);
  assert.equal(await setAccess(true), 401);
  actor = { user: { id: userId, role: "MEMBER" } };
  assert.equal(await setAccess(true), 403);
  actor = { user: { id: "admin", role: "ADMIN" } };
  assert.equal(await setAccess(true, "https://other.example"), 403);
  await grant();
  await grant();
  const code = await issue();
  assert.equal(await issuer.rehearsalMember(code), null);
  assert.equal(await issuer.exchangeRehearsalCode(code, randomBytes(32).toString("base64url")), null);
  const exchanges = await Promise.all([issuer.exchangeRehearsalCode(code, verifier), issuer.exchangeRehearsalCode(code, verifier)]);
  const tokens = exchanges.filter(Boolean);
  assert.equal(tokens.length, 1);
  const [token] = tokens;
  const songs = (body = {}, authorization = "Bearer " + env.REHEARSAL_SSO_SECRET) =>
    songsRoute.POST(new Request(clubOrigin + "/api/rehearsal/songs", {
      method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ token, ...body }),
    }));
  assert.equal((await songs({}, "")).status, 401);
  assert.equal((await songs({ token: null })).status, 400);
  assert.equal((await songs({ songId: { not: null } })).status, 400);
  assert.equal((await songs({ token: code })).status, 401);
  assert.equal((await songs()).status, 503); // Catalog tables unavailable.
  await pool.query(`
    CREATE TABLE "Band" (id text PRIMARY KEY, name text);
    CREATE TABLE "Song" (id text PRIMARY KEY, title text, artist text, "youtubeUrl" text,
      "bandId" text, "createdAt" timestamp, "userId" text);
    CREATE TABLE "SongSession" (id text PRIMARY KEY, "songId" text, position text, description text, "userId" text);
    INSERT INTO "Song" VALUES ('old', '첫 곡', '가수', NULL, NULL, '2026-01-01', 'other');
  `);
  const general = { id: "old", title: "첫 곡", artist: "가수", youtubeUrl: null, bandName: null, sessions: [] };
  assert.deepEqual(await (await songs()).json(), { songs: [general] });
  await pool.query(`
    INSERT INTO "Band" VALUES ('band', '밴드');
    INSERT INTO "Song" VALUES ('new', '새 곡', '가수', 'https://youtu.be/test', 'band', '2026-01-02', 'other');
    INSERT INTO "SongSession" VALUES ('2', 'new', '기타', NULL, 'other'), ('1', 'new', '기타', '메인', NULL);
  `);
  const bandSong = {
    id: "new", title: "새 곡", artist: "가수", youtubeUrl: "https://youtu.be/test", bandName: "밴드",
    sessions: [{ position: "기타", description: "메인" }, { position: "기타", description: null }],
  };
  const catalog = await songs();
  assert.equal(catalog.headers.get("cache-control"), "no-store");
  assert.deepEqual(await catalog.json(), { songs: [bandSong, general] });
  assert.deepEqual(await (await songs({ songId: "new" })).json(), { songs: [bandSong] });
  assert.deepEqual(await (await songs({ songId: "missing" })).json(), { songs: [] });
  const sessionRequest = (authorization) => sessionRoute.POST(new Request(clubOrigin + "/api/rehearsal/session", {
    method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }));
  assert.equal((await sessionRequest("")).status, 401);
  async function assertRole(isAdmin) {
    const result = await sessionRequest("Bearer " + env.REHEARSAL_SSO_SECRET);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { id: userId, name: "member-one", isAdmin });
  }
  await assertRole(false);
  await pool.query('UPDATE "User" SET "role" = $1 WHERE "id" = $2', ["ADMIN", userId]);
  await assertRole(true);
  await pool.query('UPDATE "User" SET "role" = $1 WHERE "id" = $2', ["MEMBER", userId]);
  await assertRole(false);

  const expiredCode = await issue();
  await expire(expiredCode);
  assert.equal(await issuer.exchangeRehearsalCode(expiredCode, verifier), null);
  const pendingCode = await issue();
  await revoke();
  assert.equal((await songs()).status, 401);
  await grant();
  assert.equal(await issuer.rehearsalMember(token), null);
  assert.equal(await issuer.exchangeRehearsalCode(pendingCode, verifier), null);

  const newToken = await issuer.exchangeRehearsalCode(await issue(), verifier);
  await issuer.endRehearsalSession(newToken);
  await issuer.endRehearsalSession(newToken);
  assert.equal(await issuer.rehearsalMember(newToken), null);
  const expiredToken = await issuer.exchangeRehearsalCode(await issue(), verifier);
  await expire(expiredToken);
  assert.equal(await issuer.rehearsalMember(expiredToken), null);

  const lastToken = await issuer.exchangeRehearsalCode(await issue(), verifier);
  await pool.query('DELETE FROM "User" WHERE "id" = $1', [userId]);
  assert.equal(await issuer.rehearsalMember(lastToken), null);
  console.log("합주 싱크 연습 곡 조회·코드 교환·동시 재사용·만료·로그아웃·권한 회수 및 재부여·회원 삭제 검증 통과");
} finally {
  await prisma.$disconnect();
  await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  await pool.end();
}
