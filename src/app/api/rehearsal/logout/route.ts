import { endRehearsalSession, isRehearsalToken, rehearsalJson, rehearsalServiceRequest } from "@/lib/rehearsal";

export function POST(req: Request) {
  return rehearsalServiceRequest(req, async ({ token }) => {
    if (!isRehearsalToken(token)) return rehearsalJson({ error: "잘못된 요청입니다." }, 400);
    await endRehearsalSession(token);
    return rehearsalJson({ ok: true });
  });
}
