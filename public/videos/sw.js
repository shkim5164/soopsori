// Native <video> cannot set Authorization. Intercept only local player requests,
// authorize each seek through the club session, then stream R2 directly.
// Neither the public URL nor browser history contains a playback credential.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.destination !== "video") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const match = /^\/videos\/media\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
  if (match) event.respondWith(stream(match[1], request));
});

async function stream(id, request) {
  const ticket = await fetch("/api/videos/" + id + "/playback", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: request.signal,
  });
  if (!ticket.ok) return new Response(null, { status: ticket.status });
  const { origin, token } = await ticket.json();
  const headers = new Headers({ Authorization: "Bearer " + token });
  const range = request.headers.get("Range");
  if (range) headers.set("Range", range);
  const media = await fetch(origin + "/media", {
    headers, credentials: "omit", redirect: "error", cache: "no-store", signal: request.signal,
  });
  return new Response(media.body, { status: media.status, headers: media.headers });
}
