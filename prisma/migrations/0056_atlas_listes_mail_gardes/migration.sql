-- Sorties d'une liste reliée (VER-323) : pourquoi Mail garde un contact sorti du segment, et le geste qui l'a demandé. Additive.
ALTER TABLE "atlas_listes_mail_membres" ADD COLUMN "garde" TEXT;
ALTER TABLE "atlas_listes_mail_membres" ADD COLUMN "garde_geste" UUID;
