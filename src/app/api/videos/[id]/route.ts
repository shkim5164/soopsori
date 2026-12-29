import {
  findVideo, meetingInfo, publicVideo, storage, videoDetails, VideoError, videoRoute,
  withLockedVideo, type VideoContext,
} from "@/lib/video-server";

export function GET(req: Request, { params }: VideoContext) {
  return videoRoute(req, false, async isAdmin => {
    const row = await findVideo((await params).id);
    return { video: publicVideo(row), isAdmin };
  });
}

export function PATCH(req: Request, { params }: VideoContext) {
  return videoRoute(req, true, async () => {
    const body = await req.json().catch(() => null);
    return withLockedVideo((await params).id, async (row, tx) => {
      if (row.status !== "READY") throw new VideoError("업로드 완료 후 수정할 수 있습니다.", 409);
      const data = await videoDetails(body, row.duration, Number(row.size), tx);
      const updated = await tx.performanceVideo.update({ where: { id: row.id }, data, include: meetingInfo });
      return { video: publicVideo(updated) };
    });
  });
}

export function DELETE(req: Request, { params }: VideoContext) {
  return videoRoute(req, true, async () => {
    return withLockedVideo((await params).id, async (row, tx) => {
      // Never release the reserved bytes before R2 confirms deletion or abort.
      if (new URL(req.url).searchParams.get("pending") === "1" && row.status !== "PENDING") {
        throw new VideoError("이미 등록된 영상입니다. 목록을 새로고침해 주세요.", 409);
      }
      await storage("delete", row);
      await tx.performanceVideo.delete({ where: { id: row.id } });
      return { ok: true };
    });
  });
}
