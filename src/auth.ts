import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { rehearsalAppOrigin } from "@/lib/rehearsal";
import { videoConfig } from "@/lib/video-config";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        username: { label: "아이디", type: "text" },
        password: { label: "비밀번호", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) {
          return null;
        }

        const user = await prisma.user.findUnique({
          where: { username: credentials.username as string },
        });

        if (!user) return null;

        const isValid = await bcrypt.compare(
          credentials.password as string,
          user.password
        );

        if (!isValid) return null;

        return {
          id: user.id,
          name: user.name || user.username,
          email: user.email,
          image: user.image,
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (token?.id) {
        const rehearsalOrigin = rehearsalAppOrigin();
        const dbUser = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: {
            id: true, username: true, name: true, role: true, points: true, position: true, image: true,
            rehearsalGrant: !!rehearsalOrigin && { select: { userId: true } },
          },
        });
        if (dbUser) {
          session.user.id = dbUser.id;
          session.user.name = dbUser.name || dbUser.username;
          session.user.role = dbUser.role;
          session.user.points = dbUser.points;
          session.user.position = dbUser.position;
          session.user.image = dbUser.image;
          session.user.videosEnabled = ["MEMBER", "ADMIN"].includes(dbUser.role) && !!videoConfig();
          if (rehearsalOrigin && dbUser.rehearsalGrant) {
            session.user.rehearsalHref = `${rehearsalOrigin}/api/soopsori/start`;
          }
        }
      }
      return session;
    },
  },
});
