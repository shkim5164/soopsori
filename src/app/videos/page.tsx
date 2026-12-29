"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { formatDate } from "@/lib/constants";
import { VIDEO_LIMIT, type Video, type VideoList } from "@/lib/videos";
import VideoEditor from "./VideoEditor";
import { clock, DeleteVideo, fileSize, kindLabel, selectClass, useVideoData } from "./shared";

// Draw a cover from the video ID so browsing never starts a media request.
function Cover({ video }: { video: Video }) {
  const seed = [...video.id].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const colors = ["bg-neo-yellow", "bg-neo-blue", "bg-neo-green", "bg-neo-pink"];
  return (
    <div className={`relative grid aspect-[2/1] place-items-center overflow-hidden border-b-2 border-black ${colors[seed % colors.length]}`}>
      <svg aria-hidden="true" viewBox="0 0 240 100" className="absolute w-full fill-black">
        {Array.from({ length: 40 }, (_, i) => {
          const height = 6 + 60 * Math.abs(Math.sin((i + seed) * 0.61) * Math.cos(i * 0.24 + seed));
          return <rect key={i} x={i * 6 + 1} y={50 - height / 2} width="4" height={height} />;
        })}
      </svg>
      <span aria-hidden="true" className="relative grid size-16 place-items-center rounded-full border-3 border-black bg-white neo-shadow transition-transform group-hover:scale-110">
        <svg viewBox="0 0 24 24" className="ml-1 size-8 fill-black"><path d="M5 2v20l17-10z" /></svg>
      </span>
      <Badge variant="keyboard" className="absolute top-3 left-3">{kindLabel(video.kind)}</Badge>
      <span className="absolute right-3 bottom-3 bg-black px-2 py-1 font-mono text-xs font-bold text-white">{clock(video.duration)}</span>
    </div>
  );
}

function Storage({ usedBytes, videos, onDeleted }: VideoList & { onDeleted: () => void }) {
  const pending = videos.filter(v => v.status === "PENDING");
  const percent = usedBytes / VIDEO_LIMIT * 100;
  return (
    <section aria-label="영상 저장 공간" className="my-6 space-y-2 border-2 border-black p-4 text-sm font-bold">
      <div className="flex flex-wrap justify-between gap-1">
        <h2>영상 저장 공간</h2>
        <span>{fileSize(usedBytes)} / {fileSize(VIDEO_LIMIT)} 사용 · {Math.floor(percent)}%</span>
      </div>
      <div className="h-3 border-2 border-black bg-gray-100">
        <div className={`h-full ${percent >= 80 ? "bg-neo-pink" : "bg-neo-blue"}`} style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      {percent >= 80 && <p role="status">저장 공간이 {fileSize(Math.max(0, VIDEO_LIMIT - usedBytes))} 남았습니다. 올리기 전에 파일 크기를 확인해 주세요.</p>}
      {pending.length > 0 && (
        <details className="mt-4 border-t-2 border-black pt-3">
          <summary className="cursor-pointer">미완료 업로드 {pending.length}건 · 예약 용량 포함</summary>
          <p className="my-3">정리하면 진행 중인 전송도 중단됩니다. 업로드가 멈춘 파일만 정리하세요.</p>
          {pending.map(video => (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-300 py-3" key={video.id}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{video.title} · {fileSize(video.size)} · {formatDate(video.createdAt)}</span>
              <DeleteVideo video={video} onDeleted={onDeleted} />
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

export default function VideoArchive({ searchParams }: { searchParams: Promise<{ meetingId?: string | string[] }> }) {
  const query = use(searchParams);
  const meetingId = typeof query.meetingId === "string" ? query.meetingId : "";
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const { data, fallback, mutate } = useVideoData<VideoList>("/api/videos", uploading);
  if (!data) return fallback;

  if (uploading && data.isAdmin) {
    return (
      <VideoEditor
        initialMeeting={meetingId}
        remaining={Math.max(0, VIDEO_LIMIT - data.usedBytes)}
        onCancel={() => { setUploading(false); mutate(); }}
      />
    );
  }

  const videos = data.videos.filter(v => v.status === "READY");
  const filtered = meetingId ? videos.filter(v => v.meetingId === meetingId) : videos;
  const meetings = new Map<string, NonNullable<Video["meeting"]>>();
  for (const video of videos) {
    if (video.meetingId && video.meeting) meetings.set(video.meetingId, video.meeting);
  }

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl">공연 영상</h1>
          <Badge variant="outline">회원 전용</Badge>
        </div>
        {data.isAdmin && (
          <Button variant="primary" disabled={data.usedBytes >= VIDEO_LIMIT} onClick={() => setUploading(true)}>+ 영상 올리기</Button>
        )}
      </header>
      {data.isAdmin && <Storage {...data} onDeleted={() => mutate()} />}
      <div className="my-6 flex flex-wrap items-center justify-between gap-3 font-bold">
        <select
          aria-label="모임별 영상 보기"
          value={meetingId}
          className={`${selectClass} sm:max-w-sm`}
          onChange={event => {
            const id = event.target.value;
            router.replace(id ? `/videos?meetingId=${encodeURIComponent(id)}` : "/videos", { scroll: false });
          }}
        >
          <option value="">모든 모임</option>
          {meetingId && !meetings.has(meetingId) && <option value={meetingId}>선택한 모임</option>}
          {Array.from(meetings, ([id, meeting]) => (
            <option key={id} value={id}>{meeting.title} · {formatDate(meeting.date)}</option>
          ))}
        </select>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {meetingId && <Link className="underline underline-offset-4" href={`/meetings/${encodeURIComponent(meetingId)}`}>모임 보기</Link>}
          <span role="status">영상 {filtered.length}개</span>
        </div>
      </div>
      {filtered.length === 0 ? (
        <div className="space-y-4 border-2 border-dashed border-black px-4 py-16 text-center">
          <h2 className="text-xl">{meetingId ? "이 모임에는 아직 영상이 없습니다" : "아직 등록된 공연 영상이 없습니다"}</h2>
          {meetingId && <Link href="/videos" className="font-bold underline underline-offset-4">모든 영상 보기</Link>}
        </div>
      ) : (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map(video => (
            <li key={video.id} className="min-w-0">
              {/* A full navigation lets the playback service worker control the detail page. */}
              <a href={`/videos/${video.id}`} className="group block h-full focus-visible:outline-4">
                <Card className="h-full">
                  <Cover video={video} />
                  <div className="space-y-2 p-4">
                    <h2 className="line-clamp-2 text-xl [overflow-wrap:anywhere]">{video.title}</h2>
                    {video.meeting && <p className="truncate text-sm font-bold">{video.meeting.title}</p>}
                    <p className="text-sm font-bold text-gray-800">
                      {video.meeting ? formatDate(video.meeting.date) : `${formatDate(video.createdAt)} 등록`}
                      {video.chapters.length > 0 && ` · 챕터 ${video.chapters.length}개`}
                    </p>
                  </div>
                </Card>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
