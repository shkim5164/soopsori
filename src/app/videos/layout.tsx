import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";

export default async function VideoLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user.id || !["MEMBER", "ADMIN"].includes(session.user.role)) redirect("/login");
  if (!session.user.videosEnabled) notFound();

  return <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">{children}</div>;
}
