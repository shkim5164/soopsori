"use client";

import { type RefObject, useRef } from "react";
import { Button } from "@/components/ui/Button";
import type { VideoChapter, VideoInput } from "@/lib/videos";
import { clock, selectClass } from "./shared";

export type ChapterDraft = Omit<VideoChapter, "startSeconds"> & { key: number; time: string };
export type SetlistSong = { id: string; song: { title: string; artist: string; band: { name: string } | null } };

type Props = {
  drafts: ChapterDraft[];
  songs: SetlistSong[];
  player: RefObject<HTMLVideoElement | null>;
  onChange: (items: ChapterDraft[]) => void;
  onError: (message: string) => void;
};

export function readChapters(drafts: ChapterDraft[], duration: number, songs: SetlistSong[]): VideoChapter[] {
  const chapters = drafts.map(({ time, title, artist, band, meetingSongId }, index) => {
    const match = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)$/.exec(time.trim());
    if (!title.trim()) throw new Error(`${index + 1}번째 챕터의 제목을 입력해 주세요.`);
    if (!match) throw new Error(`${index + 1}번째 챕터의 시작 시간을 03:25 또는 01:03:25 형식으로 입력해 주세요.`);
    const startSeconds = Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (startSeconds >= duration) throw new Error(`${index + 1}번째 챕터는 영상이 끝나기 전에 시작해야 합니다.`);
    // Keep the text and timing even after a source song or meeting is removed.
    const linked = songs.some(item => item.id === meetingSongId);
    return { title: title.trim(), artist: artist.trim(), band: band?.trim() || null, startSeconds, meetingSongId: linked ? meetingSongId : null };
  }).sort((a, b) => a.startSeconds - b.startSeconds);
  if (chapters.some((ch, i) => ch.startSeconds === chapters[i - 1]?.startSeconds)) {
    throw new Error("챕터마다 서로 다른 시작 시간을 입력해 주세요.");
  }
  return chapters;
}

const field = "min-w-0 w-full border-2 border-black bg-white px-2 py-2 text-sm font-bold focus:bg-neo-yellow";

// Chapter files are portable. They contain no internal IDs or media.
export function downloadChapters({ chapters, title }: VideoInput) {
  const rows = chapters.map(({ startSeconds, title, artist, band }) => ({ startSeconds, title, artist, band }));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }));
  link.download = title.slice(0, 50) + "-chapters.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function ChapterEditor({ drafts, songs, player, onChange, onError }: Props) {
  const nextKey = useRef(drafts.length);
  const picker = useRef<HTMLInputElement>(null);
  const remaining = songs.filter(song => !drafts.some(draft => draft.meetingSongId === song.id));

  async function importChapters(file: File) {
    try {
      if (file.size > 2_000_000) throw new Error();
      const rows: unknown = JSON.parse(await file.text());
      if (!Array.isArray(rows) || !rows.length) throw new Error();
      const items = rows.map(({ title, startSeconds, artist, band }) => {
        if (typeof title !== "string" || !title.trim() || title.length > 120 ||
            typeof artist !== "string" || artist.length > 120 ||
            (band !== null && (typeof band !== "string" || band.length > 120)) ||
            !Number.isSafeInteger(startSeconds) || startSeconds < 0 || startSeconds >= 360000) throw new Error();
        return { key: nextKey.current++, title, artist, band, time: clock(startSeconds, true), meetingSongId: null };
      });
      if (!drafts.length || confirm("현재 챕터를 파일의 챕터로 교체할까요?")) onChange(items);
    } catch {
      onError("미리보기에서 저장한 챕터 파일(.json)을 선택해 주세요.");
    }
  }

  function update(key: number, changes: Partial<ChapterDraft>) {
    onChange(drafts.map(item => item.key === key ? { ...item, ...changes } : item));
  }

  function position() {
    const media = player.current;
    return media?.readyState ? clock(media.currentTime, true) : "";
  }

  function add(items: (SetlistSong | null)[]) {
    if (!items.length) return;
    const time = position() || "00:00:00";
    const timeAvailable = !drafts.some(row => row.time === time);
    const additions = items.map((item, index) => ({
      key: nextKey.current++,
      meetingSongId: item?.id ?? null,
      title: item?.song.title ?? "",
      artist: item?.song.artist ?? "",
      band: item?.song.band?.name ?? null,
      time: index === 0 && timeAvailable ? time : "",
    }));
    onChange([...drafts, ...additions]);
    requestAnimationFrame(() => {
      document.getElementById("chapter-title-" + additions[0].key)?.focus();
    });
  }

  return (
    <fieldset className="min-w-0 space-y-3 border-t-2 border-black pt-3">
      <legend className="pr-2 font-black">챕터 {drafts.length > 0 && `· ${drafts.length}개`}</legend>
      <p className="text-sm font-bold">곡, 멘트, 앵콜 등 원하는 구간에 제목을 붙이세요. 저장하면 시작 시간순으로 정렬됩니다.</p>
      {songs.length > 0 && (
        <div className="space-y-2">
          <select aria-label="세트리스트에서 챕터 불러오기" className={selectClass} value="" disabled={!remaining.length}
            onChange={event => {
              const id = event.target.value;
              if (id) add(id === "all" ? remaining : remaining.filter(song => song.id === id));
            }}>
            <option disabled value="">{remaining.length ? "세트리스트에서 불러오기" : "세트리스트의 모든 곡을 추가했습니다"}</option>
            <option value="all">남은 곡 모두 추가 ({remaining.length}곡)</option>
            {remaining.map(({ id, song }) => <option key={id} value={id}>{song.title} · {song.artist}</option>)}
          </select>
          <p className="text-xs font-bold text-gray-800">불러온 챕터를 수정해도 모임 세트리스트는 그대로 유지됩니다.</p>
        </div>
      )}
      {drafts.map((draft, i) => (
        <div key={draft.key} className="space-y-2 border-2 border-black p-3">
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-black">{String(i + 1).padStart(2, "0")}</span>
            <input id={"chapter-title-" + draft.key} className={field + " scroll-mt-32"} maxLength={120}
              aria-label={`챕터 ${i + 1} 제목`} placeholder="챕터 제목" value={draft.title}
              onChange={e => update(draft.key, { title: e.target.value })} />
            <button type="button" className="shrink-0 cursor-pointer px-1 py-2 text-sm font-bold underline underline-offset-4"
              aria-label={`챕터 ${i + 1} 삭제`} onClick={() => onChange(drafts.filter(row => row.key !== draft.key))}>삭제</button>
          </div>
          <div className="flex items-center gap-2">
            <input className={field + " font-mono"} aria-label={`챕터 ${i + 1} 시작 시간`}
              maxLength={8} placeholder="00:00:00" value={draft.time}
              onChange={e => update(draft.key, { time: e.target.value })} />
            <Button type="button" size="sm" aria-label={`챕터 ${i + 1}에 현재 위치 넣기`}
              onClick={() => {
                const time = position();
                if (time) update(draft.key, { time });
                else onError("영상을 불러온 후 현재 위치를 지정해 주세요.");
              }}>
              현재 위치
            </Button>
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-bold text-gray-800 [overflow-wrap:anywhere]">
              {[draft.artist, draft.band].filter(Boolean).join(" · ") || "아티스트 · 밴드 추가 (선택)"}
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <input aria-label={`챕터 ${i + 1} 아티스트`} placeholder="아티스트" className={field} maxLength={120}
                value={draft.artist} onChange={e => update(draft.key, { artist: e.target.value })} />
              <input aria-label={`챕터 ${i + 1} 밴드`} placeholder="밴드" className={field} maxLength={120}
                value={draft.band ?? ""} onChange={e => update(draft.key, { band: e.target.value })} />
            </div>
          </details>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => add([null])}>+ 챕터 추가</Button>
        <Button type="button" size="sm" onClick={() => picker.current?.click()}>챕터 파일 불러오기</Button>
        <input hidden ref={picker} type="file" accept=".json,application/json" aria-label="챕터 파일"
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importChapters(file);
          }} />
      </div>
    </fieldset>
  );
}
