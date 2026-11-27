export function POST() {
  return Response.json(
    { error: "회원 계정은 관리자만 추가할 수 있습니다." },
    { status: 403 }
  );
}
