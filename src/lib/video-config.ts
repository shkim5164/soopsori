import "server-only";

export function videoConfig() {
  const secret = process.env.VIDEO_WORKER_SECRET;
  const endpoint = process.env.VIDEO_WORKER_URL;
  if (!secret || secret.trim().length < 32 || !endpoint) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.pathname !== "/" || url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) return null;
  return { secret, origin: url.origin };
}
