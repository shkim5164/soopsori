import { PART_BYTES, type VideoInput } from "./videos";

type UploadGrant = { id: string; origin: string; token: string; exp: number };

class VideoRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class VideoCompletionError extends Error {
  constructor(readonly retry: () => Promise<string>) {
    super("전송은 끝났지만 저장 여부를 확인하지 못했습니다. 파일을 다시 올리지 않고 저장을 재시도할 수 있습니다.");
  }
}

async function post(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new VideoRequestError(response.status, result?.error || "영상 요청을 처리하지 못했습니다.");
  return result;
}

async function sendPart(grant: UploadGrant, part: number, blob: Blob, signal: AbortSignal) {
  // R2 accepts a replacement for the same part number, so a transient error need
  // not restart a multi-gigabyte performance.
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    const response = await fetch(grant.origin + "/part/" + part, {
      method: "PUT", body: blob, signal, credentials: "omit", redirect: "error",
      headers: { Authorization: "Bearer " + grant.token },
    }).catch(() => null);
    signal.throwIfAborted();
    if (response?.ok) return response.json();
    if (response && response.status < 500 && response.status !== 429) break;
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  throw new Error("파일 전송이 중단됐습니다. 네트워크 연결을 확인해 주세요.");
}

async function discardPending(path: string, error: unknown): Promise<never> {
  const removed = await fetch(path + "?pending=1", { method: "DELETE" }).catch(() => null);
  if (!removed?.ok && removed?.status !== 404) {
    const message = error instanceof VideoRequestError ? error.message + " " : "";
    throw new Error(message + "정리가 완료되지 않았습니다. 목록에서 미완료 업로드를 확인해 주세요.");
  }
  throw error;
}

async function completeVideo(id: string, parts: unknown[], autoRetry = true): Promise<string> {
  const path = "/api/videos/" + id;
  try {
    const result = await post(path + "/complete", { parts });
    if (result.ok === true) return id;
  } catch (error) {
    if (error instanceof VideoRequestError) {
      const { status } = error;
      if (status === 422) return discardPending(path, error);
      if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)) throw error;
    }
  }
  // A lost response can mean the video is already published. Retry the same
  // idempotent request, retaining only the reservation ID and part receipts.
  const retry = () => completeVideo(id, parts, false);
  if (!autoRetry) throw new VideoCompletionError(retry);
  await new Promise(resolve => setTimeout(resolve, 1500));
  return retry();
}

export async function uploadVideo(
  input: VideoInput, file: File, duration: number, onProgress: (percent: number) => void, signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  // Receive the reservation ID even if cancel was clicked while creating it.
  let grant: UploadGrant = await post("/api/videos", { ...input, size: file.size, duration });
  const path = "/api/videos/" + grant.id;
  const parts: unknown[] = [];
  try {
    for (let offset = 0; offset < file.size; offset += PART_BYTES) {
      signal.throwIfAborted();
      if (grant.exp * 1000 < Date.now() + 60000) grant = await post(path + "/upload", {}, signal);
      const blob = file.slice(offset, offset + PART_BYTES);
      parts.push(await sendPart(grant, parts.length + 1, blob, signal));
      onProgress(Math.floor((offset + blob.size) * 99 / file.size));
    }
    signal.throwIfAborted();
  } catch (error) {
    return discardPending(path, error);
  }
  onProgress(100);
  return completeVideo(grant.id, parts);
}

export async function playbackSource(id: string) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    throw new Error("안전한 영상 재생을 지원하는 브라우저에서 HTTPS로 접속해 주세요.");
  }
  const sw = navigator.serviceWorker;
  await sw.register("/videos/sw.js", { scope: "/videos/", updateViaCache: "none" });
  // clients.claim() takes control asynchronously on a member's first visit.
  if (!sw.controller) {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        sw.removeEventListener("controllerchange", ready);
        reject(new Error("재생 준비가 지연되고 있습니다. 페이지를 새로고침해 주세요."));
      }, 10000);
      function ready() {
        if (!sw.controller) return;
        window.clearTimeout(timer);
        sw.removeEventListener("controllerchange", ready);
        resolve();
      }
      sw.addEventListener("controllerchange", ready);
      ready();
    });
  }
  return "/videos/media/" + id;
}
