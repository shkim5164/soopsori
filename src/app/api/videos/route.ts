import { prisma } from "@/lib/prisma";
import {
  grant, meetingInfo, publicVideo, reserveVideo, storage, videoDetails, videoRoute,
} from "@/lib/video-server";

export function GET(req: Request) {
  return videoRoute(req, false, async isAdmin => {
    const rows = await prisma.performanceVideo.findMany({
      where: isAdmin ? {} : { status: "READY" }, orderBy: { createdAt: "desc" }, include: meetingInfo,
    });
    const videos = rows.map(publicVideo);
    return { videos, usedBytes: videos.reduce((sum, video) => sum + video.size, 0), isAdmin };
  });
}

export function POST(req: Request) {
  return videoRoute(req, true, async () => {
    const body = await req.json().catch(() => null);
    const details = await videoDetails(body, body?.duration, body?.size);
    const row = await reserveVideo({ ...details, duration: body.duration, size: BigInt(body.size) });
    try {
      const { uploadId } = await storage("create", row);
      const upload = await prisma.performanceVideo.update({ where: { id: row.id }, data: { uploadId } });
      return grant(upload, "upload");
    } catch (error) {
      // No part can be uploaded until the client receives its first grant.
      await prisma.performanceVideo.deleteMany({ where: { id: row.id, uploadId: null } });
      throw error;
    }
  });
}
