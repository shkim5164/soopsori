import { isRehearsalToken, rehearsalJson, rehearsalMember, rehearsalServiceRequest } from "@/lib/rehearsal";

export function POST(req: Request) {
  return rehearsalServiceRequest(req, async ({ token }) => {
    if (!isRehearsalToken(token)) return rehearsalJson({ error: "잘못된 요청입니다." }, 400);
    const member = await rehearsalMember(token);
    if (!member) return rehearsalJson({ error: "연습실 이용 권한이나 세션이 만료되었습니다." }, 401);
    return rehearsalJson(member);
  });
}
