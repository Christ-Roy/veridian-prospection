-- Langue de l'interface, reçue du Hub (claim OIDC `locale`, synchro). Additive : colonne nullable, NULL = pas de choix connu.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locale" TEXT;
