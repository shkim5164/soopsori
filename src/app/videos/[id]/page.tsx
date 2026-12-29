"use client";

import Link from "next/link";
import { use, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/lib/constants";
import type { Video } from "@/lib/videos";
import { VideoPlayer } from "../Playback";
import VideoEditor from "../VideoEditor";
import { clock, DeleteVideo, fileSize, kindLabel, useVideoData } from "../shared";

type Detail = { video: Video; isAdmin: boolean };

export default function VideoDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [editing, setEditing] = useState(false);
  const { data, fallback, mutate } = useVideoData<Detail>(`/api/videos/${encodeURIComponent(id)}`, editing);
  const [notice, setNotice] = useState("");
  if (!data) return <><BackLink />{fallback}</>;

  const { video, isAdmin } = data;
  if (isAdmin && editing) {
    return (
      <VideoEditor
        video={video}
        onCancel={() => setEditing(false)}
        onSaved={updated => {
          mutate({ ...data, video: updated }, { revalidate: false });
          setEditing(false);
          setNotice("영상 정보를 수정했습니다.");
        }}
      />
    );
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <BackLink />
        {isAdmin && (
          <div className="flex gap-3">
            <Button size="sm" onClick={() => { setEditing(true); setNotice(""); }}>수정</Button>
            <DeleteVideo video={video} onDeleted={() => window.location.replace("/videos")} />
          </div>
        )}
      </div>
      <VideoPlayer key={video.id} video={video}>
        {notice && <p className="mt-4 font-bold" role="status">{notice}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-3 text-sm font-bold">
          <Badge variant="outline">{kindLabel(video.kind)}</Badge>
          <span>{clock(video.duration)}</span>
          <span>{formatDate(video.meeting?.date ?? video.createdAt)}{!video.meeting && " 등록"}</span>
          {isAdmin && <span>{fileSize(video.size)}</span>}
        </div>
        <h1 className="mt-3 text-2xl [overflow-wrap:anywhere] sm:text-3xl">{video.title}</h1>
        {video.meeting && video.meetingId && (
          <Link href={`/meetings/${video.meetingId}`} className="mt-2 inline-block font-bold underline underline-offset-4 [overflow-wrap:anywhere]">
            {video.meeting.title} 모임 보기 ↗
          </Link>
        )}
      </VideoPlayer>
    </>
  );
}

function BackLink() {
  return <Link href="/videos" className="text-sm font-black hover:underline">← 공연 영상 목록</Link>;
}
