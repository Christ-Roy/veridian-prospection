-- Entreprises déjà versées à Mail par l'onboarding (segment_vers_mail) : le SIREN seul, pour ne jamais le redonner. Additive.
CREATE TABLE "atlas_verses_mail" (
  "tenant_id" UUID NOT NULL,
  "siren" TEXT NOT NULL,
  "segment_id" UUID NOT NULL,
  "verse_le" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "atlas_verses_mail_pkey" PRIMARY KEY ("tenant_id", "siren")
);
