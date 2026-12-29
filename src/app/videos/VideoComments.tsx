"use client";

import Image from "next/image";
import { useSession } from "next-auth/react";
import { type FormEvent, type RefObject, memo, useRef, useState } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/Button";
import { formatDateTime, timeAgo } from "@/lib/constants";
import { commentSegments } from "@/lib/videos";
import { clock, request } from "./shared";

type Props = {
  videoId: string;
  duration: number;
  player: RefObject<HTMLVideoElement | null>;
  onSeek: (seconds: number) => void;
};

type VideoComment = {
  id: string;
  content: string;
  createdAt: string;
  user: { id: string; name: string; image: string | null };
  canDelete: boolean;
};

const limit = 1000;

export default memo(function VideoComments({ videoId, duration, player, onSeek }: Props) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const path = `/api/videos/${encodeURIComponent(videoId)}/comments`;
  const { data, error, mutate } = useSWR<{ comments: VideoComment[] }, Error>(
    userId ? [path, userId] : null, () => request(path), { shouldRetryOnError: false },
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  function insertTime() {
    const field = input.current;
    const media = player.current;
    if (!field || !media?.readyState) {
      setNotice("영상을 불러온 후 다시 시도해 주세요.");
      return;
    }
    // At the end of a whole-second video, point to its last playable second.
    const time = clock(Math.min(Math.floor(media.currentTime), Math.ceil(duration) - 1));
    const { selectionStart: start, selectionEnd: end, value } = field;
    const before = /\S$/.test(value.slice(0, start)) ? " " : "";
    const after = /^\s/.test(value.slice(end)) ? "" : " ";
    const insert = before + time + after;
    if (value.length - (end - start) + insert.length > limit) {
      setNotice("시간을 넣으려면 댓글을 조금 줄여 주세요.");
      return;
    }
    field.setRangeText(insert, start, end, "end");
    setDraft(field.value);
    setNotice("");
    field.focus();
  }

  async function post(event: FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (busy || !content) return;
    setBusy("post");
    setNotice("");
    try {
      const { comment } = await request<{ comment: VideoComment }>(path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }),
      });
      setDraft("");
      await mutate(current => ({ comments: [...(current?.comments ?? []), comment] }));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "댓글을 등록하지 못했습니다.");
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    if (busy || !confirm("댓글을 삭제할까요?")) return;
    setBusy(id);
    setNotice("");
    try {
      await request(`${path}/${encodeURIComponent(id)}`, { method: "DELETE" });
      await mutate(current => ({ comments: (current?.comments ?? []).filter(item => item.id !== id) }));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "댓글을 삭제하지 못했습니다.");
    } finally {
      setBusy("");
    }
  }

  if (!userId) return null;
  if (error) return (
    <div className="mt-8 flex flex-wrap items-center gap-3">
      <p role="alert" className="font-bold">{error.message}</p>
      <Button type="button" size="sm" onClick={() => mutate()}>댓글 다시 불러오기</Button>
    </div>
  );
  if (!data) return <p role="status" className="mt-8 font-bold">댓글을 불러오는 중…</p>;

  return (
    <section aria-label="댓글" className="mt-8 border-t-2 border-black pt-6">
      <h2 className="mb-3 text-xl">댓글 · {data.comments.length}개</h2>
      <form onSubmit={post} className="space-y-3">
        <textarea
          ref={input}
          aria-label="댓글 작성"
          aria-describedby="video-comment-help"
          placeholder="공연에서 기억에 남는 순간을 남겨보세요."
          rows={3}
          maxLength={limit}
          value={draft}
          disabled={busy === "post"}
          onChange={event => { setDraft(event.target.value); setNotice(""); }}
          className="block w-full resize-y border-2 border-black bg-white p-3 font-medium neo-shadow focus:outline-2 focus:outline-offset-2"
        />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-bold text-gray-800">
          <p id="video-comment-help">01:23 또는 1:02:03처럼 시간을 적으면 해당 장면으로 이동할 수 있어요.</p>
          <span className="ml-auto tabular-nums">{draft.length} / {limit}</span>
        </div>
        <div className="flex flex-wrap justify-between gap-3">
          <Button type="button" size="sm" onClick={insertTime} disabled={busy === "post"}>현재 시간 넣기</Button>
          <Button type="submit" size="sm" variant="primary" disabled={!draft.trim() || !!busy}>
            {busy === "post" ? "등록 중…" : "댓글 등록"}
          </Button>
        </div>
      </form>
      {notice && <p className="mt-3 text-sm font-bold" role="alert">{notice}</p>}
      <ol className="mt-4 divide-y-2 divide-gray-200">
        {data.comments.map(({ id, user, content, createdAt, canDelete }) => (
          <li key={id} className="flex gap-3 py-4">
            <div aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-black bg-neo-blue font-black">
              {user.image ? (
                <Image src={user.image} alt="" width={36} height={36} unoptimized referrerPolicy="no-referrer" className="size-full object-cover" />
              ) : user.name[0]}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-h-9 items-center gap-2">
                <strong className="truncate text-sm font-black">{user.name}</strong>
                <time className="shrink-0 text-xs text-gray-800" dateTime={createdAt} title={formatDateTime(createdAt)}>{timeAgo(createdAt)}</time>
                {canDelete && (
                  <Button className="ml-auto" type="button" size="sm" variant="ghost" aria-label="댓글 삭제" disabled={!!busy} onClick={() => remove(id)}>
                    {busy === id ? "삭제 중…" : "삭제"}
                  </Button>
                )}
              </div>
              <p className="whitespace-pre-wrap leading-8 [overflow-wrap:anywhere]">
                {commentSegments(content, duration).map(({ text, seconds }, index) => seconds === null ? text : (
                  <button
                    key={index}
                    type="button"
                    aria-label={`${text}부터 재생`}
                    onClick={() => onSeek(seconds)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border-2 border-black bg-neo-yellow px-2 align-middle font-mono text-sm font-black leading-6 neo-shadow-sm hover:bg-neo-blue focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <span aria-hidden="true" className="text-xs">▶</span>{text}
                  </button>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
});
