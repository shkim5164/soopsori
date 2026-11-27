import { auth } from "@/auth";
import { isRehearsalToken, issueRehearsalCode, rehearsalAppOrigin, rehearsalHeaders } from "@/lib/rehearsal";

function message(text: string, status: number) {
  return new Response(text, { status, headers: { ...rehearsalHeaders, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(req: Request) {
  const appOrigin = rehearsalAppOrigin();
  if (!appOrigin) return message("합주 싱크 연습 연동 설정이 필요합니다.", 503);

  const challenge = new URL(req.url).searchParams.get("challenge");
  if (!isRehearsalToken(challenge)) return message("합주 싱크 연습 버튼을 다시 눌러 주세요.", 400);
  try {
    const session = await auth();
    if (!session?.user?.id) {
      const location = "/login?rehearsalChallenge=" + encodeURIComponent(challenge);
      return new Response(null, { status: 303, headers: { ...rehearsalHeaders, Location: location } });
    }
    const code = await issueRehearsalCode(session.user.id, challenge);
    if (!code) return message("합주 싱크 연습 이용 권한이 필요합니다. 숲소리 관리자에게 문의해 주세요.", 403);
    const callback = new URL("/api/soopsori/callback", appOrigin);
    callback.searchParams.set("code", code);
    return new Response(null, { status: 303, headers: { ...rehearsalHeaders, Location: callback.href } });
  } catch {
    return message("숲소리 회원 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.", 503);
  }
}
