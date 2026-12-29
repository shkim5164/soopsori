import { findVideo, grant, videoRoute, type VideoContext } from "@/lib/video-server";

// Renew a short-lived upload grant for a long concert without restarting it.
export function POST(req: Request, { params }: VideoContext) {
  return videoRoute(req, true, async () => grant(await findVideo((await params).id, true), "upload"));
}
