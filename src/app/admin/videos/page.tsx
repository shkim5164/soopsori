import { redirect } from "next/navigation";
import { auth } from "@/auth";
import VideoEditor from "@/app/videos/VideoEditor";
import { VIDEO_LIMIT } from "@/lib/videos";

export default async function VideoPreviewPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  if (session.user.role !== "ADMIN") redirect("/");

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <VideoEditor previewOnly initialMeeting="" remaining={VIDEO_LIMIT} />
    </div>
  );
}
