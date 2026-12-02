-- 02/12/2026 (« mettre une date de début au contrat »): the day the Plazo contracts take effect, set by the platform.
ALTER TABLE "operators" ADD COLUMN "agreementsStartOn" TEXT;
ALTER TABLE "operators" ADD CONSTRAINT "operators_agreements_start_on"
  CHECK ("agreementsStartOn" IS NULL OR "agreementsStartOn" ~ '^\d{4}-\d{2}-\d{2}$');
