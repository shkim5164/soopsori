// R2 bills decimal GB. Include incomplete uploads in the same 9 GB budget.
export const VIDEO_LIMIT = 9_000_000_000;
export const SONG_LIMIT = 300_000_000;
export const PART_BYTES = 16 * 1024 * 1024;

export type VideoChapter = {
  meetingSongId: string | null;
  startSeconds: number;
  title: string;
  artist: string;
  band: string | null;
};

export type VideoInput = {
  title: string;
  kind: "SONG" | "FULL";
  meetingId: string | null;
  chapters: VideoChapter[];
};

export type Video = VideoInput & {
  id: string;
  meeting: { title: string; date: string } | null;
  size: number;
  duration: number;
  createdAt: string;
  status: "PENDING" | "READY";
};

export type VideoList = { videos: Video[]; usedBytes: number; isAdmin: boolean };

// Keep URLs and complete colon-delimited values together so a malformed
// timestamp like 1:75:00 cannot accidentally link its last two fields.
export function commentSegments(content: string, duration: number) {
  return content.split(/((?:https?:\/\/|www\.)\S+|\d+(?::\d+)+)/gi).map(text => {
    const match = /^(?:(\d{1,2}):([0-5]\d)|(\d{1,4})):([0-5]\d)$/.exec(text);
    if (!match) return { text, seconds: null };
    const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? match[3]) * 60 + Number(match[4]);
    return { text, seconds: seconds < duration ? seconds : null };
  });
}
