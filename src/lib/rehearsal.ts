import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const codeLifetimeMs = 60_000;
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
export const rehearsalHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function rehearsalAppOrigin(): string | null {
  if ((process.env.REHEARSAL_SSO_SECRET?.length ?? 0) < 32) return null;
  try {
    const url = new URL(process.env.REHEARSAL_APP_URL ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function isRehearsalToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const hash = (value: string) => digest(value).toString("base64url");

export async function issueRehearsalCode(userId: string, challenge: string) {
  const code = randomBytes(32).toString("base64url");
  const now = Date.now();
  try {
    await prisma.$transaction([
      prisma.rehearsalCredential.deleteMany({ where: { expiresAt: { lte: new Date(now) } } }),
      prisma.rehearsalGrant.update({
        where: { userId },
        data: {
          credentials: { create: {
            tokenHash: hash(code),
            challenge,
            expiresAt: new Date(now + codeLifetimeMs),
          } },
        },
        select: { userId: true },
      }),
    ]);
    return code;
  } catch (error) {
    // A revoked/deleted grant cannot issue a code.
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2025", "P2003", "P2018"].includes(error.code)) {
      return null;
    }
    throw error;
  }
}

export async function exchangeRehearsalCode(code: string, verifier: string) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  // Rotate both the lookup key and the credential type in one conditional write.
  const { count } = await prisma.rehearsalCredential.updateMany({
    where: { tokenHash: hash(code), challenge: hash(verifier), expiresAt: { gt: new Date(now) } },
    data: { tokenHash: hash(token), challenge: null, expiresAt: new Date(now + sessionLifetimeMs) },
  });
  return count === 1 ? token : null;
}

export async function rehearsalMember(token: string) {
  const credential = await prisma.rehearsalCredential.findFirst({
    where: { tokenHash: hash(token), challenge: null, expiresAt: { gt: new Date() } },
    select: { grant: { select: { user: { select: { id: true, username: true, name: true, role: true } } } } },
  });
  if (!credential) return null;
  const { id, username, name, role } = credential.grant.user;
  return { id, name: name || username, isAdmin: role === "ADMIN" };
}

export async function endRehearsalSession(token: string) {
  await prisma.rehearsalCredential.deleteMany({ where: { tokenHash: hash(token), challenge: null } });
}

export function rehearsalJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: rehearsalHeaders });
}

export async function rehearsalServiceRequest(
  req: Request,
  handle: (body: Record<string, unknown>) => Promise<Response>,
) {
  const secret = process.env.REHEARSAL_SSO_SECRET;
  if (!secret || !rehearsalAppOrigin()) return rehearsalJson({ error: "합주 싱크 연습 연동 설정이 필요합니다." }, 503);
  if (!timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return rehearsalJson({ error: "서비스 인증이 필요합니다." }, 401);
  }
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return rehearsalJson({ error: "요청 형식을 확인해 주세요." }, 400);
  }
  try {
    return await handle(body as Record<string, unknown>);
  } catch {
    return rehearsalJson({ error: "숲소리 회원 정보를 확인할 수 없습니다." }, 503);
  }
}
