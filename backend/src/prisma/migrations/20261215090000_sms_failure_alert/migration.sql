-- 15/12/2026 (« alerter l'équipe lors d'une erreur d'envoi de SMS de la veille »): when the team was told.
ALTER TABLE "sms_outbox" ADD COLUMN "failureAlertedAt" TIMESTAMP(3);

-- The failures before this change are not told (they are past).
UPDATE "sms_outbox" SET "failureAlertedAt" = NOW() WHERE "kind" = 'booking_reminder' AND "status" IN ('failed', 'abandoned');
