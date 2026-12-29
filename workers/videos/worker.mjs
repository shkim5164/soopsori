import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

const PART_SIZE = 16 * 1024 * 1024;
const MAX_SIZE = 9_000_000_000;

function matches(actual, expected) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function validVideo(data) {
  return typeof data?.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(data.id)
    && Number.isSafeInteger(data.size) && data.size >= 12 && data.size <= MAX_SIZE;
}

function validUploadId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 2048;
}

function authenticate(request, secret, op) {
  const authorization = request.headers.get("Authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{1,4096})\.([A-Za-z0-9_-]{43})$/.exec(authorization);
  if (!match) return null;
  const [, payload, signature] = match;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!matches(signature, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!validVideo(data) || data.op !== op || !Number.isSafeInteger(data.exp)
      || data.exp <= Math.floor(Date.now() / 1000)) return null;
    if (op === "upload" && !validUploadId(data.uploadId)) return null;
    return data;
  } catch {
    return null;
  }
}

const keyFor = (id) => `videos/${id}.mp4`;
const empty = (status, headers) => new Response(null, { status, headers });

async function complete(bucket, key, { size, uploadId, parts }) {
  if (!validUploadId(uploadId) || !Array.isArray(parts)
    || parts.length !== Math.ceil(size / PART_SIZE)
    || !parts.every((p, i) => p?.partNumber === i + 1
      && typeof p.etag === "string" && p.etag.length > 0 && p.etag.length <= 256)) {
    return empty(400);
  }

  // A previous call may have committed the object before its response reached Next.
  let object = await bucket.head(key);
  if (!object) {
    try {
      await bucket.resumeMultipartUpload(key, uploadId).complete(parts);
    } catch (error) {
      // Another completion can win between head() and complete().
      if (!error.message?.endsWith("(10024)")) throw error;
    }
    object = await bucket.head(key);
  }
  if (!object || object.size !== size) return empty(409);
  const prefix = await bucket.get(key, { range: { offset: 0, length: 12 } });
  if (!prefix) return empty(404);
  const header = Buffer.from(await prefix.arrayBuffer());
  if (header.length !== 12 || header.toString("latin1", 4, 8) !== "ftyp") return empty(422);
  return Response.json({ ok: true });
}

async function control(request, bucket, secret) {
  if (request.method !== "POST") return empty(405);
  if (request.headers.has("Origin")
    || !matches(request.headers.get("Authorization") ?? "", `Bearer ${secret}`)) {
    return empty(401);
  }
  const data = await request.json().catch(() => null);
  if (!validVideo(data)) return empty(400);
  const key = keyFor(data.id);
  switch (data.action) {
    case "create": {
      const { uploadId } = await bucket.createMultipartUpload(key, {
        httpMetadata: { contentType: "video/mp4", cacheControl: "private, no-store" },
      });
      return Response.json({ uploadId });
    }
    case "complete":
      return complete(bucket, key, data);
    case "delete":
      if (data.uploadId != null) {
        if (!validUploadId(data.uploadId)) return empty(400);
        try {
          await bucket.resumeMultipartUpload(key, data.uploadId).abort();
        } catch (error) {
          // R2 NoSuchUpload includes already completed, aborted and expired uploads.
          if (!error.message?.endsWith("(10024)")) throw error;
        }
      }
      await bucket.delete(key);
      return Response.json({ ok: true });
    default:
      return empty(400);
  }
}

async function upload(request, bucket, { id, size, uploadId }, partNumber) {
  const length = Math.min(PART_SIZE, size - (partNumber - 1) * PART_SIZE);
  if (length <= 0 || !request.body || request.headers.has("Content-Encoding")
    || request.headers.get("Content-Length") !== String(length)) return empty(400);
  const upload = bucket.resumeMultipartUpload(keyFor(id), uploadId);
  const { etag } = await upload.uploadPart(partNumber, request.body);
  return Response.json({ partNumber, etag });
}

// Parse one byte range against the signed size. Never fall back to streaming
// a multi-gigabyte object for malformed or unsatisfiable ranges.
function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (offset > end) return null;
  return { offset, length: end - offset + 1 };
}

async function media(request, bucket, { id, size }) {
  const value = request.headers.get("Range");
  const range = value === null ? undefined : parseRange(value, size);
  if (range === null) return empty(416, { "Content-Range": `bytes */${size}` });
  const object = await bucket.get(keyFor(id), range ? { range } : undefined);
  if (!object) return empty(404);
  if (object.size !== size) {
    await object.body.cancel();
    return empty(409);
  }
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Content-Length": String(range?.length ?? size),
  });
  if (range) {
    const { offset, length } = range;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${size}`);
  }
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

async function route(request, { VIDEOS, SOOPSORI_ORIGIN, VIDEO_WORKER_SECRET }, headers) {
  if (!VIDEOS || !SOOPSORI_ORIGIN || !(VIDEO_WORKER_SECRET?.length >= 32)) return empty(503);
  const url = new URL(request.url);
  if (url.search) return empty(400);
  if (url.pathname === "/control") return control(request, VIDEOS, VIDEO_WORKER_SECRET);
  const part = /^\/part\/([1-9]\d{0,2})$/.exec(url.pathname);
  if (!part && url.pathname !== "/media") return empty(404);
  if (request.headers.get("Origin") !== SOOPSORI_ORIGIN) return empty(403);

  const method = part ? "PUT" : "GET";
  headers.set("Access-Control-Allow-Origin", SOOPSORI_ORIGIN);
  headers.set("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
  if (request.method === "OPTIONS") {
    if (request.headers.get("Access-Control-Request-Method") !== method) return empty(405);
    headers.set("Access-Control-Allow-Methods", method);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Range");
    headers.set("Access-Control-Max-Age", "600");
    return empty(204);
  }
  if (request.method !== method) return empty(405);
  const data = authenticate(request, VIDEO_WORKER_SECRET, part ? "upload" : "read");
  if (!data) return empty(401);
  return part ? upload(request, VIDEOS, data, Number(part[1])) : media(request, VIDEOS, data);
}

const worker = {
  async fetch(request, env) {
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Vary": "Origin",
    });
    // Return an opaque failure even if the provider includes keys in its errors.
    const response = await route(request, env, headers).catch(() => empty(502));
    headers.forEach((value, key) => response.headers.set(key, value));
    return response;
  },
};

export default worker;
