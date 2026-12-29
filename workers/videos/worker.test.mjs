import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import test from "node:test";
import worker from "./worker.mjs";

const origin = "https://club.example";
const secret = randomBytes(32).toString("base64url");
const mp4 = Buffer.from("0000ftypisom12345678");
const video = { id: "test-1", size: mp4.length };
const partSize = 16 * 1024 * 1024;
const upload = { op: "upload", uploadId: "pending" };

function token(fields = {}) {
  const data = { ...video, op: "read", exp: Math.floor(Date.now() / 1000) + 60, ...fields };
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `Bearer ${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

async function send(bucket, path, init, overrides) {
  const request = new Request(`https://videos.example${path}`, init);
  const response = await worker.fetch(request, {
    SOOPSORI_ORIGIN: origin, VIDEO_WORKER_SECRET: secret, VIDEOS: bucket, ...overrides,
  });
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  return response;
}

function control(bucket, action, fields = {}, headers = {}) {
  return send(bucket, "/control", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, ...headers },
    body: JSON.stringify({ ...video, action, ...fields }),
  });
}

function read(bucket, range, authorization = token()) {
  const headers = { origin, authorization };
  if (range !== undefined) headers.range = range;
  return send(bucket, "/media", { headers });
}

function object(bytes = mp4) {
  return {
    head: async () => ({ size: bytes.length }),
    get: async (key, { range } = {}) => {
      assert.equal(key, "videos/test-1.mp4");
      const slice = range ? bytes.subarray(range.offset, range.offset + range.length) : bytes;
      const body = new Blob([slice]);
      return { size: bytes.length, body: body.stream(), arrayBuffer: () => body.arrayBuffer() };
    },
  };
}

test("control authenticates the server and limits output to the upload ID", async () => {
  const bucket = {
    createMultipartUpload: async (key) => ({ key, uploadId: "pending" }),
  };
  for (const headers of [{ authorization: token() }, { origin }, { authorization: "" }]) {
    const result = await control(bucket, "create", {}, headers);
    assert.equal(result.status, 401);
    assert.equal(result.headers.has("Access-Control-Allow-Origin"), false);
  }
  assert.equal((await control(bucket, "create", { id: "../video" })).status, 400);
  assert.equal((await control(bucket, "create", { size: 9_000_000_001 })).status, 400);
  assert.deepEqual(await (await control(bucket, "create")).json(), { uploadId: "pending" });
});

test("only the exact app origin may preflight and fetch browser routes", async () => {
  for (const [route, method] of [["/part/1", "PUT"], ["/media", "GET"]]) {
    const headers = { origin, "Access-Control-Request-Method": method };
    const res = await send({}, route, { method: "OPTIONS", headers });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
    assert.equal(res.headers.get("Access-Control-Allow-Methods"), method);
    assert.match(res.headers.get("Access-Control-Allow-Headers"), /Authorization/);
    for (const invalid of [{}, { origin: origin + ".other.example" }, { origin: "null" }]) {
      const failure = await send({}, route, { method, headers: { ...invalid, authorization: token() } });
      assert.equal(failure.status, 403);
      assert.equal(failure.headers.has("Access-Control-Allow-Origin"), false);
    }
  }
  assert.equal((await send({}, "/media", {}, { VIDEO_WORKER_SECRET: "short" })).status, 503);
});

test("requests require a signed, scoped, unexpired grant in the header", async () => {
  const forged = token().replace(/\..{1}/, (segment) => segment === ".A" ? ".B" : ".A");
  for (const authorization of ["", forged, token(upload), token({ exp: 1 }), token({ exp: "later" }),
    token({ id: "bad/path" }), token({ size: 12.5 }), token({ size: 9_000_000_001 })]) {
    const res = await read({}, undefined, authorization);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
  }
  const headers = { origin, authorization: token() };
  assert.equal((await send({}, "/part/1", { method: "PUT", headers })).status, 401);
  assert.equal((await send({}, "/media?token=ignored", { headers })).status, 400);
});

test("multipart upload streams only correctly sized parts with a valid part number", async () => {
  const calls = [];
  const bucket = {
    resumeMultipartUpload: (key, uploadId) => ({
      uploadPart: async (number, stream) => {
        calls.push({ key, uploadId, number, streamed: stream instanceof ReadableStream });
        return { etag: "part-tag", key };
      },
    }),
  };
  const authorization = token({ ...upload, size: partSize + mp4.length });
  const put = (part, body) => send(bucket, `/part/${part}`, {
    method: "PUT", body, headers: { origin, authorization, "Content-Length": String(body.length) },
  });
  assert.equal((await put(0, mp4)).status, 404);
  assert.equal((await put(1, mp4)).status, 400);
  assert.equal((await put(3, mp4)).status, 400);
  assert.equal((await put(1, new Uint8Array(partSize))).status, 200);
  assert.deepEqual(await (await put(2, mp4)).json(), { partNumber: 2, etag: "part-tag" });
  assert.deepEqual(calls, [1, 2].map(number => ({
    key: "videos/test-1.mp4", uploadId: "pending", number, streamed: true,
  })));
});

test("completion validates parts, committed size and MP4 header, including retries", async () => {
  let commits = 0;
  const bucket = {
    ...object(),
    head: async () => commits ? { size: video.size } : null,
    resumeMultipartUpload: () => ({ complete: async () => { commits++; } }),
  };
  const fields = { uploadId: "pending", parts: [{ partNumber: 1, etag: "tag" }] };
  for (const parts of [[], [{ partNumber: 2, etag: "tag" }], [{ partNumber: 1, etag: "" }]]) {
    assert.equal((await control(bucket, "complete", { ...fields, parts })).status, 400);
  }
  assert.equal(commits, 0);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await control(bucket, "complete", fields)).json(), { ok: true });
  }
  assert.equal(commits, 1);
  assert.equal((await control(object(Buffer.alloc(mp4.length)), "complete", fields)).status, 422);
  assert.equal((await control(object(), "complete", { ...fields, size: 999 })).status, 409);
});

test("media supports full, closed, open and suffix reads and rejects invalid ranges", async () => {
  const res = await read(object());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "video/mp4");
  assert.equal(res.headers.get("Accept-Ranges"), "bytes");
  assert.equal(await res.text(), mp4.toString());
  for (const [range, start, end] of [["4-7", 4, 7], ["6-", 6, 19], ["-1", 19, 19], ["0-99", 0, 19]]) {
    const partial = await read(object(), "bytes=" + range);
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("Content-Range"), `bytes ${start}-${end}/20`);
    assert.equal(partial.headers.get("Content-Length"), String(end - start + 1));
    assert.equal(await partial.text(), mp4.subarray(start, end + 1).toString());
  }
  for (const range of ["bytes=20-", "bytes=-0", "bytes=9-4", "bytes=1-2,4-7", "bytes=-"]) {
    const invalid = await read({}, range);
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("Content-Range"), "bytes */20");
  }
  assert.equal((await read({ get: async () => null })).status, 404);
  assert.equal((await read(object(), undefined, token({ size: 1234 }))).status, 409);
});

test("delete tolerates missing multipart uploads and hides provider errors", async () => {
  const deleted = [];
  const bucket = {
    resumeMultipartUpload: () => ({ abort: async () => { throw Error("NoSuchUpload (10024)"); } }),
    delete: async (key) => { deleted.push(key); },
  };
  assert.equal((await control(bucket, "delete", { uploadId: "pending" })).status, 200);
  assert.equal((await control(bucket, "delete")).status, 200);
  assert.deepEqual(deleted, ["videos/test-1.mp4", "videos/test-1.mp4"]);
  const failure = await read({ get: async () => { throw Error("provider details"); } });
  assert.equal(failure.status, 502);
  assert.equal(await failure.text(), "");
  assert.equal(failure.headers.get("Access-Control-Allow-Origin"), origin);
});
