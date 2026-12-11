// Auth.js v5 — config complète (Node runtime).
// Inclut l'adapter Prisma. Aucun fournisseur local : l'entrée est l'OIDC du Hub (VER-275, src/app/auth/callback).
//
// NE PAS importer ce fichier depuis le middleware edge — utiliser auth.config.ts
// à la place.
//
// Le user.id est un UUID Postgres (préservé depuis Supabase auth.users.id), pas un cuid.

import NextAuth from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";

import { prisma } from "@/lib/prisma";
import { authConfig } from "./auth.config";
import { applyActiveUser } from "./auth/active-user";
import { oublierSession } from "./liaisons/poignee";
import { fetchHubDiscovery } from "./hub/discovery-client";

export const { auth, handlers, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
  providers: [
    ...authConfig.providers,
  ],
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.authAt = Date.now();
      }
      return token;
    },
    async session({ session, token }) {
      if (token?.uid) {
        return applyActiveUser(
          session,
          token.uid as string,
          token.authAt as number | undefined,
          token.oidc === true && typeof token.sid === "string" ? token.sid : undefined,
        );
      }
      return session;
    },
  },
  events: {
    // La poignée de délégation meurt avec sa session.
    async signOut(message) {
      if ("token" in message) await oublierSession(message.token?.sid).catch(() => undefined);
    },
    // Hub Discovery best-effort : au signIn, on interroge le Hub pour
    // savoir si l'user a d'autres apps. Le résultat est loggé pour
    // observabilité — un consumer applicatif (page dashboard, redirect
    // post-login) pourra le ré-interroger via fetchHubDiscovery côté
    // serveur si besoin. Fire-and-forget : aucun await ne bloque le login.
    async signIn({ user }) {
      if (!user?.email) return;
      void fetchHubDiscovery(user.email).then((result) => {
        if (!result) {
          return;
        }
        if (result.found) {
          const apps = result.workspaces
            .map((w) => `${w.workspace_name}(${w.role}/${w.plan})`)
            .join(",");
          console.log(
            `[hub-discovery:signin] email=${user.email} found=true apps=${apps}`,
          );
        } else {
          console.log(
            `[hub-discovery:signin] email=${user.email} found=false`,
          );
        }
      });
    },
  },
});
