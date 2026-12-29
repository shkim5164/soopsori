"use client";

import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { VideoChapter } from "@/lib/videos";
import { clock } from "./shared";

type Props = {
  player: RefObject<HTMLVideoElement | null>;
  src: string;
  title: string;
  chapters?: VideoChapter[];
  onTime?: (seconds: number) => void;
  onMetadata?: (media: HTMLVideoElement) => void;
  onError: () => void;
};

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none"
      stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

function Jump({ forward = false }: { forward?: boolean }) {
  return (
    <Icon>
      <path d="M10 2 6 6l4 4M6 6h7a8 8 0 1 1-8 9" transform={forward ? "translate(24 0) scale(-1 1)" : ""} />
      <text x="13" y="17" textAnchor="middle" fill="currentColor" stroke="none" fontSize="8.5" fontWeight="900">10</text>
    </Icon>
  );
}

const tool = "grid size-9 @[300px]:size-10 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-gray-100 active:bg-neo-yellow focus-visible:outline-2 focus-visible:outline-offset-1";
const range = "absolute inset-0 size-full cursor-pointer touch-none opacity-0";

function Speed({ rate, onChange }: { rate: number; onChange: (speed: number) => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <div className="relative shrink-0" onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }} onKeyDown={e => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button type="button" ref={trigger} className="h-9 min-w-14 cursor-pointer rounded-full border-2 border-black px-2 text-sm font-black tabular-nums hover:bg-neo-yellow"
        aria-label={`재생 속도 ${rate}배속`} aria-expanded={open} title="재생 속도"
        onClick={() => setOpen(!open)}>{rate}×</button>
      {open && (
        <div className="absolute right-0 bottom-full z-10 mb-2 max-h-[min(55vh,17rem)] w-24 overflow-auto border-2 border-black bg-white p-1 neo-shadow"
          role="group" aria-label="재생 속도 선택">
          {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(n => (
            <button type="button" key={n} aria-pressed={rate === n}
              className="block h-9 w-full cursor-pointer text-sm font-black hover:bg-gray-100 aria-pressed:bg-neo-yellow"
              onClick={() => { onChange(n); setOpen(false); trigger.current?.focus(); }}>{n}배속</button>
          ))}
        </div>
      )}
    </div>
  );
}

// Dragging previews the requested time. Commit only on release to avoid a
// separate authenticated range request for every pointer movement.
function Timeline({ duration, time, buffered, chapters, onSeek }: {
  duration: number; time: number; buffered: number; chapters: VideoChapter[]; onSeek: (time: number) => void;
}) {
  const dragging = useRef(false);
  const [draft, setDraft] = useState<number>();
  const [hover, setHover] = useState<number>();
  const pos = draft ?? time;
  const tip = draft ?? hover;
  const chapter = tip === undefined ? null : chapters.findLast(item => item.startSeconds <= tip);
  const percent = (seconds: number) => Math.min(100, seconds / (duration || 1) * 100) + "%";
  function endDrag() {
    dragging.current = false;
    setDraft(undefined);
    setHover(undefined);
  }
  return (
    <div className="flex items-center gap-3 font-mono text-xs font-black tabular-nums @[480px]:text-sm">
      <span>{clock(pos)}</span>
      <div className="relative flex h-9 min-w-0 grow items-center rounded-sm focus-within:outline-2 focus-within:outline-offset-2">
        <div className="relative h-3 w-full rounded-full border-2 border-black bg-gray-100">
          <div className="absolute inset-y-0 rounded-full bg-gray-300" style={{ width: percent(buffered) }} />
          <div className="absolute inset-y-0 rounded-full bg-neo-pink" style={{ width: percent(pos) }} />
          {chapters.filter(c => c.startSeconds > 0 && c.startSeconds < duration).map(c =>
            <span key={c.startSeconds} className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-black" style={{ left: percent(c.startSeconds) }} />
          )}
          <div className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black bg-neo-yellow neo-shadow-sm"
            style={{ left: percent(pos) }} />
          {tip !== undefined && duration > 0 && (
            <span aria-hidden="true" className="pointer-events-none absolute bottom-6 z-10 flex max-w-44 -translate-x-1/2 gap-1.5 border-2 border-black bg-neo-yellow px-2 py-1 text-xs whitespace-nowrap neo-shadow-sm"
              style={{ left: `clamp(2.5rem, ${percent(tip)}, 100% - 2.5rem)` }}>
              {clock(tip)} {chapter && <span className="truncate font-sans">{chapter.title}</span>}
            </span>
          )}
        </div>
        <input type="range" min={0} max={duration || 1} step="any" disabled={!duration} value={pos}
          aria-label="재생 위치" aria-valuetext={clock(pos) + " / " + clock(duration)} className={range}
          onPointerMove={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration);
          }}
          onPointerLeave={() => setHover(undefined)}
          onPointerDown={e => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerUp={e => { onSeek(e.currentTarget.valueAsNumber); endDrag(); }}
          onPointerCancel={endDrag}
          onBlur={endDrag}
          onKeyDown={e => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              onSeek(time + (e.key === "ArrowRight" ? 5 : -5));
            }
          }}
          onChange={e => dragging.current ? setDraft(e.currentTarget.valueAsNumber) : onSeek(e.currentTarget.valueAsNumber)} />
      </div>
      <span>{clock(Math.ceil(duration))}</span>
    </div>
  );
}

export default function VideoSurface({ player: externalPlayer, src, title, chapters = [], onMetadata, onTime, onError }: Props) {
  const player = useRef<HTMLVideoElement>(null);
  useImperativeHandle(externalPlayer, () => player.current!, []);
  const box = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const chapter = chapters.findLast(item => item.startSeconds <= time);
  const large = fullscreen || expanded;

  useEffect(() => {
    function sync() { setFullscreen(document.fullscreenElement === box.current); }
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  // Browsers without element fullscreen keep the custom controls in a viewport-sized player.
  useEffect(() => {
    if (!expanded) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function escape(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") setExpanded(false);
    }
    window.addEventListener("keydown", escape);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  async function resize() {
    if (expanded) return setExpanded(false);
    if (document.fullscreenElement === box.current) return document.exitFullscreen();
    if (!document.fullscreenEnabled) return setExpanded(true);
    try {
      await box.current?.requestFullscreen();
    } catch {
      setExpanded(true);
    }
  }

  function toggle() {
    const media = player.current;
    if (!media) return;
    if (!media.paused) return media.pause();
    setMessage("");
    media.play().catch(error => {
      if (error.name !== "AbortError") setMessage("재생 버튼을 다시 눌러 주세요.");
    });
  }

  function seek(seconds: number) {
    if (player.current && duration) player.current.currentTime = Math.max(0, Math.min(seconds, duration));
  }

  function skip(seconds: number) {
    if (player.current) seek(player.current.currentTime + seconds);
  }

  function mute() {
    const media = player.current;
    if (!media) return;
    const silent = media.muted || !media.volume;
    if (!media.volume) media.volume = 1;
    media.muted = !silent;
    setVolume(silent ? media.volume : 0);
  }

  function keyboard(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
    switch (e.key.toLowerCase()) {
      case " ":
        if ((e.target as HTMLElement).closest("button")) return;
        toggle(); break;
      case "k": toggle(); break;
      case "m": mute(); break;
      case "f": void resize(); break;
      case "arrowleft":
      case "arrowright":
        if ((e.target as HTMLElement).matches("input")) return;
        skip(e.key === "ArrowLeft" ? -5 : 5); break;
      default: return;
    }
    e.preventDefault();
  }

  function updateBuffer(media: HTMLVideoElement) {
    const ranges = media.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= media.currentTime && media.currentTime <= ranges.end(i)) {
        setBuffered(ranges.end(i));
        return;
      }
    }
    setBuffered(0);
  }

  const playIcon = playing
    ? <path d="M7 5h3v14H7zM15 5h3v14h-3z" fill="currentColor" strokeWidth="1" />
    : <path d="M7 4 20 12 7 20Z" fill="currentColor" />;
  return (
    <div ref={box} role="group" aria-label="영상 플레이어" onKeyDown={keyboard}
      className={`@container flex flex-col border-2 border-black bg-[#000] text-black neo-shadow ${expanded ? "fixed inset-0 z-[100]" : ""}`}>
      <div className={large ? "relative min-h-0 flex-1" : "relative aspect-video"}>
        <video ref={player} src={src} aria-label={title} playsInline preload="metadata"
          className="absolute inset-0 size-full object-contain"
          onLoadedMetadata={e => {
            const media = e.currentTarget;
            if (Number.isFinite(media.duration)) setDuration(media.duration);
            onMetadata?.(media);
          }}
          onTimeUpdate={e => {
            const media = e.currentTarget;
            setTime(media.currentTime);
            onTime?.(Math.floor(media.currentTime));
          }}
          onProgress={e => updateBuffer(e.currentTarget)}
          onSeeked={e => { updateBuffer(e.currentTarget); setWaiting(false); }}
          onPlay={() => { setPlaying(true); setMessage(""); }}
          onPause={() => { setPlaying(false); setWaiting(false); }}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onRateChange={e => setRate(e.currentTarget.playbackRate)}
          onVolumeChange={e => setVolume(e.currentTarget.muted ? 0 : e.currentTarget.volume)}
          onError={onError} />
        <button type="button" className="absolute inset-0 grid cursor-pointer place-items-center focus-visible:outline-4 focus-visible:-outline-offset-4 focus-visible:outline-neo-yellow"
          aria-label={playing ? "화면에서 일시정지" : "화면에서 재생"} onClick={toggle}>
          {playing && waiting ? (
            <span role="status" aria-label="불러오는 중" className="size-10 animate-spin rounded-full border-4 border-white border-t-neo-pink" />
          ) : !playing && time === 0 && (
            <span className="grid size-14 place-items-center rounded-full border-3 border-black bg-neo-yellow neo-shadow transition-transform hover:scale-105 @[480px]:size-18 [&_svg]:size-7">
              <Icon>{playIcon}</Icon>
            </span>
          )}
          {message && <span role="status" className="absolute bottom-2 bg-white px-2 py-1 text-sm font-bold">{message}</span>}
        </button>
      </div>
      <div className="shrink-0 border-t-2 border-black bg-white px-3 pt-1 pb-3 @[480px]:px-4">
        <Timeline duration={duration} time={time} buffered={buffered} chapters={chapters} onSeek={seek} />
        <div className="flex items-center @[300px]:gap-0.5 @[480px]:gap-2">
          <button type="button" className={tool + " mr-1 border-2 border-black bg-neo-yellow neo-shadow-sm hover:translate-y-px hover:bg-neo-yellow hover:shadow-none"}
            onClick={toggle} aria-label={playing ? "일시정지" : "재생"} title={playing ? "일시정지 (K)" : "재생 (K)"}>
            <Icon>{playIcon}</Icon>
          </button>
          <button type="button" className={tool} onClick={() => skip(-10)} aria-label="10초 전" title="10초 전"><Jump /></button>
          <button type="button" className={tool} onClick={() => skip(10)} aria-label="10초 후" title="10초 후"><Jump forward /></button>
          <div className="min-w-0 grow truncate text-sm font-black">
            {chapter && <span className="hidden @[530px]:inline">{chapter.title}</span>}
          </div>
          <button type="button" className={tool} aria-label={volume ? "음소거" : "음소거 해제"} onClick={mute} title="음소거 전환 (M)">
            <Icon>
              <path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor" />
              {volume ? <path d={volume > 0.5 ? "M16 9q3 3 0 6M19 6q6 6 0 12" : "M16 9q3 3 0 6"} /> : <path d="m16 10 5 5m0-5-5 5" />}
            </Icon>
          </button>
          <div className="relative mr-2 hidden h-9 w-16 shrink-0 items-center focus-within:outline-2 @[420px]:flex">
            <div className="relative h-2 w-full rounded-full border-2 border-black">
              <div className="h-full rounded-full bg-neo-blue" style={{ width: volume * 100 + "%" }} />
              <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black" style={{ left: volume * 100 + "%" }} />
            </div>
            <input aria-label="음량" type="range" className={range} min={0} max={1} step={0.01} value={volume}
              onChange={e => {
                if (!player.current) return;
                player.current.volume = e.currentTarget.valueAsNumber;
                player.current.muted = false;
              }} />
          </div>
          <Speed rate={rate} onChange={value => { if (player.current) player.current.playbackRate = value; }} />
          <button type="button" className={tool} aria-label={large ? "전체 화면 종료" : "전체 화면"} title="전체 화면 전환 (F)" onClick={resize}>
            <Icon><path d={large ? "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6" : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"} /></Icon>
          </button>
        </div>
      </div>
    </div>
  );
}
