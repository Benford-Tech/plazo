-- 22/12/2026 (« Il faut un sms de confirmation pour les réservations de voiturier »): when a valet booking's confirmation SMS
-- was claimed (sent, or let go: no mobile, the day-before message already left).
ALTER TABLE "reservations" ADD COLUMN "valetConfirmedAt" TIMESTAMP(3);

-- The valet bookings made before this change get none (they are known to their travellers already).
UPDATE "reservations" SET "valetConfirmedAt" = NOW() WHERE "handover" = 'valet';
