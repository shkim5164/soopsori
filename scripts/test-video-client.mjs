import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/video-client.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function fixture(statuses, deleteStatus = 200) {
  const calls = [];
  const exports = {};
  runInNewContext(outputText, {
    exports, require: () => ({ PART_BYTES: 16 }), setTimeout: callback => callback(),
    async fetch(url, { method, body }) {
      calls.push({ url, method, body });
      if (url === "/api/videos") {
        return Response.json({ id: "concert", origin: "https://videos.example", exp: Date.now() });
      }
      if (method === "PUT") return Response.json({ partNumber: 1, etag: "receipt" });
      if (method === "DELETE") return new Response(null, { status: deleteStatus });
      const status = statuses.shift();
      if (!status) throw new TypeError("offline");
      if (status === 200) return Response.json({ ok: true });
      return Response.json({ error: "서버 오류 " + status }, { status });
    },
  });
  const start = () => exports.uploadVideo({}, new Blob(["video"]), 10, () => {}, new AbortController().signal);
  return { calls, start, VideoCompletionError: exports.VideoCompletionError };
}

test("automatic and manual completion retries keep the receipts without reuploading or deleting", async () => {
  const { calls, start, VideoCompletionError } = fixture([503, null, 429, 200]);
  const failure = await start().catch(error => error);
  assert.ok(failure instanceof VideoCompletionError);
  assert.equal(calls.length, 4);
  const again = await failure.retry().catch(error => error);
  assert.ok(again instanceof VideoCompletionError);
  assert.equal(await again.retry(), "concert");
  assert.deepEqual(calls.slice(2), Array(4).fill({
    url: "/api/videos/concert/complete", method: "POST",
    body: JSON.stringify({ parts: [{ partNumber: 1, etag: "receipt" }] }),
  }));
});

test("422 cleans up only the pending upload and preserves the validation message", async () => {
  for (const status of [200, 409]) {
    const { start, calls } = fixture([422], status);
    await assert.rejects(start(), status === 200 ? /^Error: 서버 오류 422$/ : /서버 오류 422.*미완료/);
    assert.equal(calls.length, 4);
    assert.equal(calls.at(-1).method, "DELETE");
    assert.equal(calls.at(-1).url, "/api/videos/concert?pending=1");
  }
});

test("authorization failures never trigger completion retries or cleanup", async () => {
  for (const status of [401, 403]) {
    const { start, calls } = fixture([status]);
    await assert.rejects(start(), { message: "서버 오류 " + status });
    assert.equal(calls.length, 3);
    assert.equal(calls.at(-1).url, "/api/videos/concert/complete");
  }
});

const videos = {};
const videoSource = await readFile(new URL("../src/lib/videos.ts", import.meta.url), "utf8");
runInNewContext(ts.transpileModule(videoSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: videos });

function checkTimestamps(content, duration, expected) {
  const segments = Array.from(videos.commentSegments(content, duration));
  assert.equal(segments.map(segment => segment.text).join(""), content);
  const links = segments.filter(segment => segment.seconds !== null);
  assert.deepEqual(links.map(({ text, seconds }) => [text, seconds]), expected);
}

test("comments preserve prose, line breaks and adjacent Korean or Latin text", () => {
  checkTimestamps("오늘도 멋진 무대였어요!\n다음 공연도 기대합니다.", 300, []);
  checkTimestamps("도입부0:00부터 좋아요!\n(01:05)드럼과 1:23x 기타, 다시 01:05", 300, [
    ["0:00", 0], ["01:05", 65], ["1:23", 83], ["01:05", 65],
  ]);
});

test("long performances accept hour fields and minute counts of 60 or more", () => {
  checkTimestamps("00:00 60:00 1:02:03 01:02:03 123:45", 7500, [
    ["00:00", 0], ["60:00", 3600], ["1:02:03", 3723], ["01:02:03", 3723], ["123:45", 7425],
  ]);
});

test("timestamps must be strictly before the end of the video", () => {
  checkTimestamps("0:00", 0, []);
  checkTimestamps("59:59 60:00 1:00:00 1:00:01 123:45", 3600, [["59:59", 3599]]);
  checkTimestamps("1:23 1:24", 83.5, [["1:23", 83]]);
});

test("malformed colon groups never produce partial timestamp links", () => {
  checkTimestamps("1:65:00 1:02:03:04 1:60 12:3 0:2:03 1:00:99 12345:00", 1_000_000, []);
});

test("URL timestamps stay plain text while nearby times remain clickable", () => {
  checkTimestamps("https://example.com/1:23?t=2:34 3:45\nHTTP://example.com/0:01 www.example.com/1:02:03", 5000, [
    ["3:45", 225],
  ]);
});
