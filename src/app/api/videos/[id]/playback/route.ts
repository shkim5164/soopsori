import { findVideo, grant, videoRoute, type VideoContext } from "@/lib/video-server";

export function POST(req: Request, { params }: VideoContext) {
  return videoRoute(req, false, async () => grant(await findVideo((await params).id), "read"));
}
