import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: { id: string; /** Langue reçue du Hub (« fr » | « en »), absente si inconnue. */ locale?: string } & DefaultSession["user"];
  }
}
