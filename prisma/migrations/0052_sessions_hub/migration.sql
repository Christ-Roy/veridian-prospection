-- Sessions ouvertes par l'OIDC du Hub (VER-275), pour la déconnexion back-channel. Additive : aucune colonne existante touchée.
CREATE TABLE IF NOT EXISTS "sessions_hub" (
    "sid" UUID NOT NULL,
    "hub_sid" TEXT,
    "user_id" UUID NOT NULL,
    "cree_le" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expire_le" TIMESTAMPTZ NOT NULL,
    "revoquee_le" TIMESTAMPTZ,
    CONSTRAINT "sessions_hub_pkey" PRIMARY KEY ("sid"),
    CONSTRAINT "sessions_hub_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "sessions_hub_hub_sid_idx" ON "sessions_hub"("hub_sid");
CREATE INDEX IF NOT EXISTS "sessions_hub_user_id_idx" ON "sessions_hub"("user_id");
