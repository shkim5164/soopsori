import { prisma } from "@/lib/prisma";
import { isRehearsalToken, rehearsalJson, rehearsalMember, rehearsalServiceRequest } from "@/lib/rehearsal";

export function POST(req: Request) {
  return rehearsalServiceRequest(req, async ({ token, songId }) => {
    if (!isRehearsalToken(token) ||
        (songId !== undefined && (typeof songId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(songId)))) {
      return rehearsalJson({ error: "잘못된 요청입니다." }, 400);
    }
    if (!(await rehearsalMember(token))) {
      return rehearsalJson({ error: "연습실 이용 권한이나 세션이 만료되었습니다." }, 401);
    }

    // Like /api/songs, the club catalog includes both general and band songs.
    const songs = await prisma.song.findMany({
      where: songId === undefined ? undefined : { id: songId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true, title: true, artist: true, youtubeUrl: true,
        band: { select: { name: true } },
        sessions: { orderBy: { id: "asc" }, select: { position: true, description: true } },
      },
    });
    return rehearsalJson({
      songs: songs.map(({ band, ...song }) => ({ ...song, bandName: band?.name ?? null })),
    });
  });
}
