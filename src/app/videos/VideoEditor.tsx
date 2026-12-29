"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatDate } from "@/lib/constants";
import { uploadVideo, VideoCompletionError } from "@/lib/video-client";
import { SONG_LIMIT, type Video, type VideoInput } from "@/lib/videos";
import VideoSurface from "./VideoSurface";
import Playback, { VideoPlayer } from "./Playback";
import ChapterEditor, { downloadChapters, readChapters, type ChapterDraft, type SetlistSong } from "./ChapterEditor";
import { clock, fileSize, kindLabel, request, selectClass } from "./shared";

type Meeting = {
  id: string;
  title: string;
  date: string;
  meetingSongs: SetlistSong[];
};

type Props =
  | { previewOnly: true; video?: undefined; initialMeeting: string; remaining: number }
  | { previewOnly?: false; video: Video; onSaved: (video: Video) => void; onCancel: () => void }
  | { previewOnly?: false; video?: undefined; initialMeeting: string; remaining: number; onCancel: () => void };

export default function VideoEditor(props: Props) {
  const { video } = props;
  const player = useRef<HTMLVideoElement>(null);
  const controller = useRef<AbortController | null>(null);
  const { data: meetings, error: meetingsError, mutate } = useSWR<Meeting[]>("/api/videos/setlists", request);
  const [title, setTitle] = useState(video?.title ?? "");
  const [kind, setKind] = useState<Video["kind"]>(video?.kind ?? "SONG");
  const [meetingId, setMeetingId] = useState(video ? video.meetingId ?? "" : props.initialMeeting);
  const [drafts, setDrafts] = useState<ChapterDraft[]>(() =>
    video?.chapters.map(({ startSeconds, ...item }, key) => ({ ...item, key, time: clock(startSeconds, true) })) ?? [],
  );
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [duration, setDuration] = useState(video?.duration ?? 0);
  const [fileError, setFileError] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState<VideoInput>();
  const [completion, setCompletion] = useState<VideoCompletionError>();
  const meeting = meetings?.find(m => m.id === meetingId);
  const songs = meeting?.meetingSongs ?? [];
  const size = video?.size ?? file?.size ?? 0;
  const tooLarge = kind === "SONG" && size > SONG_LIMIT;

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!busy || video) return;
    function warn(event: BeforeUnloadEvent) {
      if (!controller.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, video]);

  function chooseFile(next?: File) {
    if (props.video) return;
    setError("");
    setFileError("");
    setDuration(0);
    setPreview("");
    setFile(next);
    if (!next) return;
    if (!/\.mp4$/i.test(next.name) || (next.type && next.type !== "video/mp4") || next.size < 12) {
      setFileError("MP4 영상 파일을 선택해 주세요.");
    } else if (next.size > props.remaining) {
      setFileError("파일 크기가 남은 저장 공간보다 큽니다.");
    } else {
      if (!title.trim()) setTitle(next.name.slice(0, -4).slice(0, 120));
      setPreview(URL.createObjectURL(next));
    }
  }

  function readMetadata(element: HTMLVideoElement) {
    const { videoWidth, videoHeight, duration } = element;
    if (!videoWidth || !videoHeight || !Number.isFinite(duration) || duration <= 0) {
      setFileError("영상의 해상도나 길이를 읽을 수 없습니다.");
    } else if (Math.max(videoWidth, videoHeight) > 1920 || Math.min(videoWidth, videoHeight) > 1080) {
      setFileError("1080p(1920 × 1080) 이하로 변환한 영상을 선택해 주세요.");
    } else {
      setDuration(Math.ceil(duration));
    }
  }

  function getInput(): VideoInput {
    if (!title.trim()) throw new Error("제목을 입력해 주세요.");
    if (meetingId && !meeting) throw new Error("모임을 다시 선택해 주세요.");
    const chapters = readChapters(drafts, duration, songs);
    return { title: title.trim(), kind, meetingId: meetingId || null, chapters };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!completion && (tooLarge || fileError || !duration))) return;
    setError("");
    try {
      if (completion) {
        setBusy(true);
        controller.current = new AbortController();
        const id = await completion.retry();
        controller.current = null;
        window.location.replace(`/videos/${encodeURIComponent(id)}`);
        return;
      }
      const input = getInput();
      player.current?.pause();
      if (props.previewOnly) {
        setSample(input);
        window.scrollTo(0, 0);
        return;
      }
      setBusy(true);
      if (props.video) {
        const updated = await request<{ video: Video }>(`/api/videos/${props.video.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        props.onSaved(updated.video);
      } else if (file) {
        setProgress(0);
        const abort = new AbortController();
        controller.current = abort;
        const id = await uploadVideo(input, file, duration, setProgress, abort.signal);
        // Enter the service worker's /videos/ scope with a new document.
        // Avoid restoring a completed upload form via the browser back button.
        controller.current = null;
        window.location.replace(`/videos/${encodeURIComponent(id)}`);
      }
    } catch (err) {
      setCompletion(err instanceof VideoCompletionError ? err : undefined);
      if (err instanceof Error && err.name === "AbortError") setError("업로드를 취소했습니다.");
      else setError(err instanceof Error ? err.message : "저장하지 못했습니다.");
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  const invalid = !duration || !!fileError || tooLarge || (!!meetingId && !meeting);
  const action = video ? "저장" : props.previewOnly ? "플레이어 미리보기" : completion ? "저장 재시도" : "영상 올리기";

  return (
    <>
      {sample && (
        <section>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" onClick={() => setSample(undefined)}>← 편집으로 돌아가기</Button>
            {sample.chapters.length > 0 && (
              <Button size="sm" variant="secondary" onClick={() => downloadChapters(sample)}>챕터 파일 저장</Button>
            )}
          </div>
          <VideoPlayer video={{ ...sample, localSource: preview }}>
            <p className="mt-5 font-bold">이 기기에서만 재생 중 · {kindLabel(sample.kind)} · {clock(duration)}</p>
            <h1 className="mt-3 text-2xl [overflow-wrap:anywhere] sm:text-3xl">{sample.title}</h1>
          </VideoPlayer>
        </section>
      )}
      <form onSubmit={submit} hidden={!!sample}>
        <h1 className="mb-6 text-3xl">{video ? "공연 영상 수정" : props.previewOnly ? "공연 영상 미리보기" : "공연 영상 올리기"}</h1>
        {props.previewOnly && (
          <p className="mb-5 border-2 border-black bg-neo-yellow p-4 text-sm font-bold">
            영상은 이 기기에서만 재생됩니다. 챕터를 만든 뒤 미리보기에서 챕터 파일을 저장해 두면 나중에 영상을 올릴 때 불러올 수 있습니다.
          </p>
        )}
        <fieldset disabled={busy || !!completion} className="grid min-w-0 gap-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-4 self-start lg:sticky lg:top-28">
            {props.video ? (
              <Playback video={props.video} player={player} />
            ) : (
              <>
                <label className="block border-2 border-dashed border-black p-4 font-bold">
                  MP4 파일
                  <input
                    required
                    type="file"
                    accept=".mp4,video/mp4"
                    className="my-3 block w-full text-sm file:mr-3 file:cursor-pointer file:rounded-full file:border-2 file:border-black file:bg-neo-yellow file:px-3 file:py-2 file:font-bold file:text-black"
                    onChange={event => chooseFile(event.target.files?.[0])}
                  />
                  <span className="block text-sm">1080p 이하 · H.264 영상과 AAC 오디오 권장</span>
                  <span className="block text-sm">곡별 최대 300 MB · {props.previewOnly ? "전체 공연 최대" : "남은 공간"} {fileSize(props.remaining)}</span>
                </label>
                {preview && !sample && (
                  <VideoSurface
                    key={preview}
                    player={player}
                    title="업로드 전 미리보기"
                    src={preview}
                    onMetadata={readMetadata}
                    onError={() => setFileError("재생할 수 없는 파일입니다. MP4 인코딩을 확인해 주세요.")}
                  />
                )}
              </>
            )}
            {!!size && <p className="text-sm font-bold">{fileSize(size)}{duration > 0 && ` · ${clock(duration)}`}</p>}
            {fileError && <p role="alert" className="font-bold">{fileError}</p>}
          </div>
          <div className="min-w-0 space-y-5">
            <label className="block font-black">
              영상 제목
              <Input className="mt-2 w-full" required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} />
            </label>
            <fieldset>
              <legend className="mb-2 font-black">영상 종류</legend>
              <div className="flex gap-3">
                {(["SONG", "FULL"] as const).map(option => (
                  <label key={option} className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-black px-3 py-2 text-sm font-bold has-checked:bg-neo-yellow">
                    <input type="radio" name="kind" className="accent-black" checked={kind === option} onChange={() => { setKind(option); setError(""); }} />
                    {kindLabel(option)}
                  </label>
                ))}
              </div>
              {tooLarge && <p role="alert" className="mt-2 font-bold">곡별 영상은 최대 300 MB입니다.</p>}
            </fieldset>
            <label className="block font-black">
              모임 연결 (선택)
              <select
                className={`${selectClass} mt-2`}
                value={meetingId}
                onChange={event => {
                  setMeetingId(event.target.value);
                  setDrafts(rows => rows.map(row => ({ ...row, meetingSongId: null })));
                  setError("");
                }}
              >
                <option value="">연결 안 함</option>
                {meetingId && !meeting && <option value={meetingId}>{meetings ? "없는 모임" : "모임 불러오는 중…"}</option>}
                {meetings?.map(m => <option key={m.id} value={m.id}>{m.title} · {formatDate(m.date)}</option>)}
              </select>
            </label>
            {meetingsError && (
              <div role="alert" className="font-bold">모임을 불러오지 못했습니다. <button type="button" className="underline" onClick={() => mutate()}>다시 시도</button></div>
            )}
            <ChapterEditor drafts={drafts} songs={songs} player={player} onError={setError}
              onChange={items => { setDrafts(items); setError(""); }} />
          </div>
        </fieldset>
        <footer className="sticky bottom-0 mt-6 space-y-3 border-t-2 border-black bg-white py-4">
          {error && <p role="alert" className="font-bold">{error}</p>}
          {busy && !video && (
            <div role="status" className="space-y-2 text-sm font-bold">
              <p>{progress >= 100 ? "저장 중…" : `업로드 중 ${Math.floor(progress)}%`} · 완료될 때까지 이 화면을 열어 두세요.</p>
              <progress className="block w-full accent-neo-pink" value={progress} max={100} aria-label="업로드 진행률" />
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            {busy && !video ? (
              <Button type="button" disabled={progress >= 100} onClick={() => controller.current?.abort()}>업로드 취소</Button>
            ) : (
              <>
                {props.previewOnly
                  ? <Link className="self-center font-bold underline underline-offset-4" href="/admin">관리자 화면</Link>
                  : <Button type="button" disabled={busy} onClick={props.onCancel}>{completion ? "목록으로" : "취소"}</Button>}
                <Button variant="primary" type="submit" disabled={busy || (!completion && invalid)}>
                  {busy ? "저장 중…" : action}
                </Button>
              </>
            )}
          </div>
        </footer>
      </form>
    </>
  );
}
