import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { rehearsalAppOrigin } from "@/lib/rehearsal";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  // Next may build req.url from its internal listener behind a reverse proxy.
  const authUrl = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
  const protocol = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.slice(0, -1);
  const publicOrigin = authUrl ? new URL(authUrl).origin : `${protocol}://${req.headers.get("host")}`;
  if (req.headers.get("origin") !== publicOrigin || req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "숲소리 회원 관리에서 다시 시도해 주세요." }, { status: 403 });
  }
  const session = await auth();
  if (!session?.user.id) return Response.json({ error: "로그인이 필요합니다." }, { status: 401 });
  if (session.user.role !== "ADMIN") {
    return Response.json({ error: "관리자만 연습실 권한을 변경할 수 있습니다." }, { status: 403 });
  }
  if (!rehearsalAppOrigin()) {
    return Response.json({ error: "합주 싱크 연습 연결 설정을 확인해 주세요." }, { status: 503 });
  }
  const body = await req.json().catch(() => null);
  if (typeof body?.allowed !== "boolean") {
    return Response.json({ error: "권한 설정을 확인해 주세요." }, { status: 400 });
  }
  const { id: userId } = await params;
  try {
    const member = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!member) return Response.json({ error: "회원을 찾을 수 없습니다." }, { status: 404 });
    if (body.allowed) {
      await prisma.rehearsalGrant.createMany({ data: [{ userId }], skipDuplicates: true });
    } else {
      await prisma.rehearsalGrant.deleteMany({ where: { userId } });
    }
    return Response.json({ allowed: body.allowed });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      return Response.json({ error: "회원을 찾을 수 없습니다." }, { status: 404 });
    }
    return Response.json({ error: "연습실 권한을 변경하지 못했습니다." }, { status: 500 });
  }
}
