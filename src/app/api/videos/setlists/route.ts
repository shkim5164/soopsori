import { prisma } from "@/lib/prisma";
import { videoRoute } from "@/lib/video-server";

export function GET(req: Request) {
  return videoRoute(req, true, () => prisma.meeting.findMany({
    orderBy: { date: "desc" },
    select: {
      id: true, title: true, date: true,
      meetingSongs: {
        orderBy: [{ orderNum: "asc" }, { id: "asc" }],
        select: { id: true, song: { select: { title: true, artist: true, band: { select: { name: true } } } } },
      },
    },
  }), { requiresStorage: false });
}
