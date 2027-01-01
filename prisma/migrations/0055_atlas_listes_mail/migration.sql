-- Liste de Mail reliée à un segment (VER-323) : ce qu'Atlas y a mis, par SIREN, sans aucune coordonnée. Additive.
CREATE TABLE "atlas_listes_mail" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "segment_id" UUID NOT NULL,
  "liste_id" TEXT NOT NULL,
  "liste_nom" TEXT NOT NULL,
  "user_id" UUID NOT NULL,
  "cree_le" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "maj_le" TIMESTAMPTZ,
  "bilan" JSONB,
  "geste" UUID,
  "geste_depuis" TIMESTAMPTZ,
  CONSTRAINT "atlas_listes_mail_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "atlas_listes_mail_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "atlas_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "atlas_listes_mail_segment_id_key" ON "atlas_listes_mail"("segment_id");
CREATE UNIQUE INDEX "atlas_listes_mail_tenant_id_liste_id_key" ON "atlas_listes_mail"("tenant_id", "liste_id");

CREATE TABLE "atlas_listes_mail_membres" (
  "reliee_id" UUID NOT NULL,
  "siren" TEXT NOT NULL,
  "ajoute_le" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "atlas_listes_mail_membres_pkey" PRIMARY KEY ("reliee_id", "siren"),
  CONSTRAINT "atlas_listes_mail_membres_reliee_id_fkey" FOREIGN KEY ("reliee_id") REFERENCES "atlas_listes_mail"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
