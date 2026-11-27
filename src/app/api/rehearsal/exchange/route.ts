import { exchangeRehearsalCode, isRehearsalToken, rehearsalJson, rehearsalServiceRequest } from "@/lib/rehearsal";

export function POST(req: Request) {
  return rehearsalServiceRequest(req, async ({ code, verifier }) => {
    if (!isRehearsalToken(code) || !isRehearsalToken(verifier)) return rehearsalJson({ error: "잘못된 요청입니다." }, 400);
    const token = await exchangeRehearsalCode(code, verifier);
    if (!token) return rehearsalJson({ error: "숲소리에서 합주 싱크 연습을 다시 열어 주세요." }, 401);
    return rehearsalJson({ token });
  });
}
