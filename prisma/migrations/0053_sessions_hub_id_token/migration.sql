-- id_token du Hub, chiffré, pour la fin de session sans écran (id_token_hint, VER-275). Additive : colonne nullable.
ALTER TABLE "sessions_hub" ADD COLUMN IF NOT EXISTS "id_token" TEXT;
