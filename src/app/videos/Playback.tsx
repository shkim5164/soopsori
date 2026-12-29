"use client";

import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { playbackSource } from "@/lib/video-client";
import type { VideoChapter } from "@/lib/videos";
import { clock } from "./shared";
import VideoSurface from "./VideoSurface";
import VideoComments from "./VideoComments";

type Source = { title: string; chapters: VideoChapter[] } & (
  | { id: string; duration: number; localSource?: never }
  | { id?: never; localSource: string }
);

type Props = {
  video: Source;
  player: RefObject<HTMLVideoElement | null>;
  onTime?: (time: number) => void;
};

export default function Playback({ video, player, onTime }: Props) {
  const [source, setSource] = useState(video.localSource ?? "");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (video.id === undefined) return;
    let active = true;
    playbackSource(video.id).then(
      url => { if (active) setSource(url); },
      err => { if (active) setError(err instanceof Error ? err.message : "재생을 준비하지 못했습니다."); },
    );
    return () => { active = false; };
  }, [video.id, attempt]);

  if (error || !source) {
    return (
      <div className="grid aspect-video place-items-center border-2 border-black bg-gray-100 p-4 text-center font-bold neo-shadow">
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <Button className="mt-4" size="sm" onClick={() => {
              setError("");
              setSource(video.localSource ?? "");
              setAttempt(attempt + 1);
            }} type="button">다시 시도</Button>
          </div>
        ) : <p role="status">재생 준비 중…</p>}
      </div>
    );
  }

  return (
    <VideoSurface
      key={source}
      player={player}
      src={source}
      title={video.title}
      chapters={video.chapters}
      onTime={onTime}
      onError={() => setError(video.localSource
        ? "기기에서 영상 파일을 다시 선택해 주세요."
        : "영상을 재생할 수 없습니다. 로그인 상태와 네트워크를 확인해 주세요.")}
    />
  );
}

export function VideoPlayer({ video, children }: {
  video: Source;
  children: ReactNode;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [notice, setNotice] = useState("");
  const current = video.chapters.findLast(chapter => chapter.startSeconds <= time);

  const seek = useCallback(async (seconds: number) => {
    const media = player.current;
    if (!media) {
      setNotice("영상이 준비된 후 다시 선택해 주세요.");
      return;
    }
    setNotice("");
    const bounds = media.getBoundingClientRect();
    if (bounds.top < 84 || bounds.bottom > window.innerHeight) {
      media.scrollIntoView({ block: "center" });
    }
    try {
      media.currentTime = seconds;
      await media.play();
    } catch (error) {
      // An immediate pause or another seek can interrupt the first play().
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setNotice("플레이어의 재생 버튼을 눌러 주세요.");
      }
    }
  }, []);

  return (
    <>
      <div className={video.chapters.length ? "grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : ""}>
        <div className="min-w-0">
          <Playback video={video} player={player} onTime={setTime} />
          {notice && <p className="mt-4 font-bold" role="status">{notice}</p>}
          {children}
        </div>
        {video.chapters.length > 0 && (
          <section aria-label="챕터" className="min-w-0 self-start border-2 border-black neo-shadow">
            <h2 className="border-b-2 border-black bg-neo-yellow px-4 py-3 text-lg">챕터 · {video.chapters.length}개</h2>
            <ol className="max-h-[48vh] divide-y-2 divide-black overflow-y-auto lg:max-h-[60vh]">
              {video.chapters.map(chapter => (
                <li key={chapter.startSeconds}>
                  <button
                    type="button"
                    onClick={() => seek(chapter.startSeconds)}
                    aria-current={chapter === current ? "true" : undefined}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 p-4 text-left transition-colors hover:bg-gray-100 aria-current:bg-black aria-current:text-white"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong className="block font-black">{chapter === current && <span aria-hidden="true">▶ </span>}{chapter.title}</strong>
                      {(chapter.artist || chapter.band) && <span className="text-sm">{[chapter.artist, chapter.band].filter(Boolean).join(" · ")}</span>}
                    </span>
                    <span className="shrink-0 font-mono text-sm font-bold">{clock(chapter.startSeconds)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      {video.id && <VideoComments key={video.id} videoId={video.id} duration={video.duration} player={player} onSeek={seek} />}
    </>
  );
}
