import { prisma } from "@/lib/prisma";
import { VideoError, videoRoute } from "@/lib/video-server";

type CommentContext = { params: Promise<{ id: string; commentId: string }> };

export function DELETE(req: Request, { params }: CommentContext) {
  return videoRoute(req, false, async (isAdmin, userId) => {
    const { id: videoId, commentId } = await params;
    const scope = { id: commentId, videoId, video: { status: "READY" } };
    const { count } = await prisma.videoComment.deleteMany({
      where: isAdmin ? scope : { ...scope, userId },
    });
    if (count) return { ok: true };
    const exists = await prisma.videoComment.findUnique({ where: scope, select: { id: true } });
    if (!exists) throw new VideoError("댓글을 찾을 수 없습니다.", 404);
    throw new VideoError("작성자와 관리자만 댓글을 삭제할 수 있습니다.", 403);
  });
}
