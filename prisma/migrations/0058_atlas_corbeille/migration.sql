-- Corbeille d'Atlas (02/01/2027) : ce qui est supprimé à l'écran ou par une IA se rétablit pendant 30 jours. Additive.
CREATE TABLE "atlas_corbeille" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "user_id" UUID,
  "auteur" TEXT NOT NULL,
  "nature" TEXT NOT NULL,
  "libelle" TEXT NOT NULL DEFAULT '',
  "nombre" INTEGER NOT NULL,
  "contenu" JSONB NOT NULL,
  "cree_le" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "retabli_le" TIMESTAMPTZ,
  "retabli_par" TEXT,
  CONSTRAINT "atlas_corbeille_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "atlas_corbeille_tenant_id_cree_le_idx" ON "atlas_corbeille"("tenant_id", "cree_le");
CREATE INDEX "atlas_corbeille_cree_le_idx" ON "atlas_corbeille"("cree_le");
