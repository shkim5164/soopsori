import { storage, validateParts, VideoError, videoRoute, withLockedVideo, type VideoContext } from "@/lib/video-server";

export function POST(req: Request, { params }: VideoContext) {
  return videoRoute(req, true, async () => {
    const body = await req.json().catch(() => null);
    return withLockedVideo((await params).id, async (row, tx) => {
      if (row.status === "READY") return { ok: true };
      if (!row.uploadId) throw new VideoError("업로드 준비가 끝나지 않았습니다.", 409);
      await storage("complete", row, validateParts(body?.parts, Number(row.size)));
      await tx.performanceVideo.update({ where: { id: row.id }, data: { status: "READY", uploadId: null } });
      return { ok: true };
    });
  });
}
