"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useState } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/Button";
import type { Video } from "@/lib/videos";

export function clock(seconds: number, showHours = false) {
  const hours = Math.floor(seconds / 3600);
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  if (hours || showHours) parts.unshift(hours);
  return parts.map(n => String(n).padStart(2, "0")).join(":");
}

export function fileSize(bytes: number) {
  return bytes >= 1_000_000_000
    ? `${Number((bytes / 1_000_000_000).toFixed(2))} GB`
    : `${Math.ceil(bytes / 1_000_000)} MB`;
}

export function kindLabel(kind: Video["kind"]) {
  return kind === "SONG" ? "곡별 영상" : "전체 공연";
}

export const selectClass = "w-full min-w-0 truncate border-2 border-black bg-white px-3 py-2.5 font-bold text-black focus:bg-neo-yellow";

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const result = await fetch(path, { ...options, cache: "no-store" });
  const body = await result.json().catch(() => null);
  if (!result.ok || !body) throw new Error(body?.error || "요청을 처리하지 못했습니다. 다시 시도해 주세요.");
  return body;
}

export function useVideoData<T>(path: string, editing: boolean) {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const { data, error, mutate } = useSWR<T, Error>(
    userId ? [path, userId] : null,
    () => request<T>(path),
    { shouldRetryOnError: false, revalidateOnFocus: !editing, revalidateOnReconnect: !editing },
  );

  const failure = status !== "loading" && !userId ? "로그인이 필요합니다." : error?.message;
  const fallback = failure ? (
    <div className="space-y-4 py-12 text-center">
      <p role="alert" className="font-bold">{failure}</p>
      {userId ? <Button onClick={() => mutate()}>다시 시도</Button> : <Link className="underline" href="/login">로그인</Link>}
    </div>
  ) : (
    <div className="skeleton grid h-48 place-items-center font-bold" role="status">영상을 불러오는 중…</div>
  );
  return { data: failure ? undefined : data, mutate, fallback };
}

export function DeleteVideo({ video, onDeleted }: { video: Video; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = video.status === "PENDING";

  async function remove() {
    const warning = pending
      ? "다른 관리자가 업로드 중이라면 전송이 중단됩니다. 미완료 파일과 예약 용량을 정리할까요?"
      : "영상과 챕터가 영구 삭제됩니다. 삭제할까요?";
    if (!confirm(`「${video.title}」\n${warning}`)) return;
    setBusy(true);
    setError("");
    try {
      await request(`/api/videos/${video.id}${pending ? "?pending=1" : ""}`, { method: "DELETE" });
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "삭제하지 못했습니다.");
      setBusy(false);
    }
  }

  return (
    <div>
      <Button type="button" size="sm" disabled={busy} onClick={remove}>
        {busy ? "처리 중…" : pending ? "업로드 정리" : "삭제"}
      </Button>
      {error && <p className="mt-2 text-sm font-bold" role="alert">{error}</p>}
    </div>
  );
}
