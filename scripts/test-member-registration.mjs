import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import bcrypt from "bcryptjs";
import ts from "typescript";

const require = createRequire(import.meta.url);
let session = null;
const dbCalls = [];
let stored;
const user = {
  async findUnique() { dbCalls.push("findUnique"); return null; },
  async findFirst() { dbCalls.push("findFirst"); return null; },
  async create({ data, select }) {
    dbCalls.push("create");
    stored = { id: "test-member", points: 0, ...data };
    return Object.fromEntries(Object.entries(stored).filter(([key]) => select[key]));
  },
};

async function loadRoute(relativePath) {
  const filename = new URL(relativePath, import.meta.url);
  const source = await readFile(filename, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename.pathname,
  });
  const mocks = {
    "@/auth": { auth: async () => session },
    "@/lib/prisma": { prisma: { user } },
    "@/lib/rehearsal": { rehearsalAppOrigin: () => null },
  };
  const exports = {};
  runInNewContext(outputText, { exports, require: id => mocks[id] ?? require(id), Response, console }, { filename: filename.pathname });
  return exports;
}

const legacy = await loadRoute("../src/app/api/auth/register/route.ts");
const admin = await loadRoute("../src/app/api/admin/members/route.ts");
const account = { username: "new-member", name: "테스트 회원", password: "local-test-password" };
function post(path, body) {
  return new Request(new URL(path, "http://localhost"), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

const adminPath = "/api/admin/members";
for (const role of [null, "MEMBER", "ADMIN"]) {
  session = role && { user: { id: "test-actor", role } };
  assert.equal((await legacy.POST(post("/api/auth/register", account))).status, 403);
  if (role !== "ADMIN") {
    const response = await admin.POST(post(adminPath, { ...account, role: "ADMIN" }));
    assert.equal(response.status, 403);
  }
  assert.deepEqual(dbCalls, []);
}

const response = await admin.POST(post(adminPath, account));
assert.equal(response.status, 201);
assert.equal(stored.username, account.username);
assert.equal(stored.name, account.name);
assert.equal(stored.role, "MEMBER");
assert.ok(await bcrypt.compare(account.password, stored.password));
const member = await response.json();
assert.equal(member.id, stored.id);
assert.equal(Object.hasOwn(member, "password"), false);
console.log("회원 추가 검증 통과 (공개 가입 차단, 관리자 권한 검사, 계정 생성 및 비밀번호 해시)");
