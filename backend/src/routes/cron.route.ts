import { Router } from 'express';
import { CronController } from '@/controllers/cron.controller';
import { Routes } from '@/interfaces/routes.interface';
import { CronAuthMiddleware } from '@/middlewares/cron-auth.middleware';

/**
 * @swagger
 * tags:
 *   name: Cron
 *   description: Scheduled jobs, called by Vercel Cron (see the repository's vercel.json)
 */
/**
 * @swagger
 * /internal/cron/remind-tomorrow:
 *   get:
 *     summary: Send the day-before reminders due now (SMS with the parking's text, email, push), once each, then retry the SMS waiting for an operator's phone
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." Each parking chooses its time (« SMS de la veille »,
 *       S-A + S-B, 06/10/2026), so an external scheduler calls this every 15 minutes; Vercel Hobby only
 *       runs it once a day, as a fallback. Nothing leaves between 22:00 and 07:00 (local), and a reminder
 *       never leaves twice, however often this is called.
 *       Also sends the prospecting emails due (Plateforme › Prospection, 18/10/2026) in its own try/catch: their outcome
 *       (`prospecting`) never changes this route's status.
 *     responses:
 *       200:
 *         description: "{ checked, sent, sms: { operators, checked, sent, abandoned }, prospecting: { configured, window, sent, failed, finished, remaining } | { error: true } }"
 * /internal/cron/blog:
 *   get:
 *     summary: "The blog's night job (26/11/2026). ?step=plan plans the coming week's topics; otherwise tomorrow's article is written and the platform admins mailed. Nothing is published."
 *     tags: [Cron]
 * /internal/cron/forum-watch:
 *   get:
 *     summary: Daily forum watch (new discussions mailed to the platform's administrators, nothing posted)
 *     tags: [Cron]
 *     responses:
 *       200:
 *         description: "{ status, searches, found, drafted }"
 * /internal/cron/morning-email:
 *   get:
 *     tags: [Cron]
 *     summary: « Mail du matin » (21/10/2026) due now, once per member and local day (also run by remind-tomorrow)
 *     description: "Requires Authorization: Bearer <CRON_SECRET>."
 *     responses:
 *       200: { description: "{ sent, failed, skipped }" }
 * /internal/cron/prospecting:
 *   get:
 *     summary: Send the prospecting emails due now (Monday to Friday 09:00-18:00 Europe/Paris, within the daily cap)
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." The same pass as the one remind-tomorrow runs every 15 minutes, for
 *       a dedicated job. Each prospect is claimed before its email leaves: two passes never send the same email twice.
 *       500 when every email tried failed.
 *     responses:
 *       200:
 *         description: "{ configured, window, sent, failed, finished, remaining }"
 * /internal/cron/booking-digest:
 *   get:
 *     summary: Send the hourly « Récapitulatif horaire » of the new bookings (every full hour, by an external scheduler)
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." N-A (08/10/2026): for each active operator, one push to the staff
 *       whose booking notification is `hourly`, counting the bookings created since the last digest (any channel) and
 *       the emails waiting in the inbox; nothing when no booking came in. Skipped between 22:00 and 07:00 (local time of
 *       the operator's first parking) without moving the watermark, so the 07:00 digest covers the night; skipped too
 *       when the previous digest is less than 50 minutes old.
 *     responses:
 *       200:
 *         description: "{ operators, sent, skipped }"
 * /internal/cron/purge-expired-tokens:
 *   get:
 *     summary: Delete expired staff tokens, end lapsed arrival signals and shuttle trips, retry or abandon waiting SMS, purge the SMS outbox after 30 days, erase car positions and push phones 2 days after the return, anonymise bookings 12 months after it, expire join requests unanswered for 7 days, delete expired onboarding tokens, join attempts older than 7 days, identities never linked and idle for 30 days (none with a valid onboarding session), used Apple / Google tokens past their expiry, login attempts older than 30 days and prospects 3 years after their last contact (every night)
 *     tags: [Cron]
 *     description: "Requires Authorization: Bearer <CRON_SECRET>."
 *     responses:
 *       200:
 *         description: "{ deleted, arrivalSignalsEnded, shuttleTripsEnded, smsAbandoned, smsPurged, travellerDevicesPurged, carLocationsPurged, inboundEmails, reservationsAnonymized, identityTokensDeleted, joinRequestsExpired, joinAttemptsDeleted, identitiesDeleted, usedIdentityTokensDeleted, loginAttemptsDeleted, prospectsDeleted }"
 * /internal/cron/payouts:
 *   get:
 *     summary: Transfer the operators' shares that are due (every day)
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." Plazo takes each online payment on its own
 *       account, then transfers the operator's share (source_transaction = the charge) when it is due
 *       by the operator's payout schedule, unless the booking was cancelled. An operator whose
 *       account cannot take charges yet keeps its payouts pending until a later run.
 *     responses:
 *       200:
 *         description: "{ transferred, notDue, waitingForAccount, failed, skipped }"
 * /internal/cron/expire-arrival-signals:
 *   get:
 *     summary: End the arrival signals past their 2 hours (or whose booking moved on), erasing their position
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." Tidy-up only: signals are already ended when
 *       read (traveller, planning, live list); the nightly purge-expired-tokens run does it too.
 *     responses:
 *       200:
 *         description: "{ ended, tripsEnded }"
 * /internal/cron/track-return-flights:
 *   get:
 *     summary: Refresh today's return flights at the provider (daily at 03:00 UTC on Vercel Hobby, which only allows daily crons; every 10 minutes 05:00-00:00 on a higher plan; reads refresh lazily too)
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." Asks AeroDataBox (or AirLabs) about the return
 *       flights of the bookings whose vehicle is on site, within 24 h of the landing, skipping those
 *       looked up less than 5 minutes ago and the final ones (landed, cancelled, diverted). On a
 *       landing: push to the staff and SMS to the traveller, once each. Reads refresh lazily with the
 *       same cache, so the block works without this cron (Vercel Hobby: daily crons only). Also
 *       retries the SMS waiting for an operator's phone (sms_outbox).
 *     responses:
 *       200:
 *         description: "{ checked, landed, skipped, sms: { operators, checked, sent, abandoned } }"
 * /internal/cron/expire-payment-holds:
 *   get:
 *     summary: End the lapsed holds of bookings waiting for their online payment
 *     tags: [Cron]
 *     description: >
 *       "Requires Authorization: Bearer <CRON_SECRET>." Tidy-up only: a lapsed hold already stops
 *       counting toward capacity, and is expired by the Stripe webhook and when the booking is read.
 *     responses:
 *       200:
 *         description: "{ expired }"
 */
export class CronRoute implements Routes {
  public router = Router();
  public cron = new CronController();

  constructor() {
    this.router.get('/internal/cron/purge-expired-tokens', CronAuthMiddleware(), this.cron.purgeExpiredTokens);
    this.router.get('/internal/cron/prepare-files', CronAuthMiddleware(), this.cron.prepareFiles);
    this.router.get('/internal/cron/payouts', CronAuthMiddleware(), this.cron.payouts);
    this.router.get('/internal/cron/expire-arrival-signals', CronAuthMiddleware(), this.cron.expireArrivalSignals);
    this.router.get('/internal/cron/expire-payment-holds', CronAuthMiddleware(), this.cron.expirePaymentHolds);
    this.router.get('/internal/cron/track-return-flights', CronAuthMiddleware(), this.cron.trackReturnFlights);
    this.router.get('/internal/cron/remind-tomorrow', CronAuthMiddleware(), this.cron.remindTomorrow);
    this.router.get('/internal/cron/booking-digest', CronAuthMiddleware(), this.cron.bookingDigest);
    this.router.get('/internal/cron/prospecting', CronAuthMiddleware(), this.cron.prospectingDue);
    this.router.get('/internal/cron/morning-email', CronAuthMiddleware(), this.cron.morningEmail);
    this.router.get('/internal/cron/forum-watch', CronAuthMiddleware(), this.cron.forumWatchRun);
    this.router.get('/internal/cron/blog', CronAuthMiddleware(), this.cron.blogRun);
  }
}
