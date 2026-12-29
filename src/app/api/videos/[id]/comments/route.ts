import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { VideoError, videoRoute, withLockedVideo, type VideoContext } from "@/lib/video-server";

const commentFields = {
  id: true, content: true, createdAt: true,
  user: { select: { id: true, name: true, username: true, image: true } },
} as const;

type CommentRow = Prisma.VideoCommentGetPayload<{ select: typeof commentFields }>;

function publicComment({ id, content, createdAt, user }: CommentRow, isAdmin: boolean, userId: string) {
  return {
    id, content, createdAt,
    user: { id: user.id, name: user.name || user.username, image: user.image },
    canDelete: isAdmin || user.id === userId,
  };
}

export function GET(req: Request, { params }: VideoContext) {
  return videoRoute(req, false, async (isAdmin, userId) => {
    const video = await prisma.performanceVideo.findUnique({
      where: { id: (await params).id, status: "READY" },
      select: { comments: { select: commentFields, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    });
    if (!video) throw new VideoError("영상을 찾을 수 없습니다.", 404);
    return { comments: video.comments.map(comment => publicComment(comment, isAdmin, userId)) };
  });
}

export function POST(req: Request, { params }: VideoContext) {
  return videoRoute(req, false, async (isAdmin, userId) => {
    const body = await req.json().catch(() => null);
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!content || content.length > 1000 || content.includes("\0")) {
      throw new VideoError("댓글을 1~1,000자로 입력해 주세요.");
    }
    return withLockedVideo((await params).id, async (video, tx) => {
      if (video.status !== "READY") throw new VideoError("영상을 찾을 수 없습니다.", 404);
      const comment = await tx.videoComment.create({
        data: { content, videoId: video.id, userId },
        select: commentFields,
      });
      return { comment: publicComment(comment, isAdmin, userId) };
    });
  });
}
