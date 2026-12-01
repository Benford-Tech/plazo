-- 01/12/2026 (« pouvoir inviter à signer un contrat », choice B): the platform invites the managers by email to sign the
-- Plazo contracts, with one automatic reminder 7 days later if nothing is signed.
ALTER TABLE "operators" ADD COLUMN "agreementsInvitedAt" TIMESTAMP(3);
ALTER TABLE "operators" ADD COLUMN "agreementsInvitedTo" INTEGER;
ALTER TABLE "operators" ADD COLUMN "agreementsReminderAt" TIMESTAMP(3);
ALTER TABLE "operators" ADD COLUMN "agreementsRemindedAt" TIMESTAMP(3);
CREATE INDEX "operators_agreementsReminderAt_idx" ON "operators"("agreementsReminderAt");
