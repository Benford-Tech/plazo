import { createHash } from 'crypto';
import { isPublicHttpsUrl } from '@/domain/public-url';
import httpStatus from 'http-status';
import { Container, Service } from 'typedi';
import { isProspectDemoOperator, isSilentOperator } from './demo-guard';
import { PRODUCT_NAME, PUBLIC_SITE_URL, SMS_DAILY_LIMIT, smsGatewayEncryptionKey } from '@/config';
import prisma, { OperatorSmsSettings, SmsMode, SmsOutbox } from '@/database';
import { confirmationSms } from '@/domain/booking-messages';
import { BookingRecord, toPublicBooking, WITH_LISTING } from '@/domain/booking-view';
import {
  defaultTemplate,
  ParkingValues,
  renderTemplate,
  TemplateValues,
  templateContextOf,
  valetDefaultTemplate,
  valuesOf,
} from '@/domain/day-before-sms';
import { valetMeetingPointOf } from '@/domain/valet';
import { loadParkingValues } from './parking-values';
import { reminderImage, reminderTemplateParams, reminderTemplateText } from '@/domain/whatsapp';
import { smsRecipient } from '@/domain/phone';
import { landedSms } from '@/domain/return-messages';
import {
  operatorOfSmsWebhookToken,
  parseReceivedSms,
  isGatewayEvent,
  parseSmsWebhook,
  SMS_REGISTERED_EVENTS,
  smsWebhookId,
  smsWebhookToken,
} from '@/domain/sms-webhook';
import { AuthenticatedStaff } from '@/interfaces/auth.interface';
import { ValidationException } from '@/middlewares/validation.middleware';
import { HttpException } from '@/utils/httpException';
import { logger } from '@/utils/logger';
import { decryptSecret, encryptSecret, SecretBoxError } from '@/utils/secret-box';
import { isWhatsappKind } from '@/domain/whatsapp';
import { AuditService } from './audit.service';
import { NotificationService } from './notification.service';
import { WhatsappService } from './whatsapp.service';
import { GatewayCredentials, GatewayError, GatewayState, SMS_GATEWAY_CLOUD_URL, SmsGatewayClient } from './sms-gateway.service';

/** An SMS is retried (and kept waiting at the gateway) for this long, then abandoned. */
export const SMS_RETRY_WINDOW_MS = 2 * 60 * 60 * 1000;
/** A queued SMS older than this means the phone is not picking them up: the planning warns. */
export const SMS_STALE_AFTER_MS = 10 * 60 * 1000;
/** Outbox rows (recipient number, no text) are purged after this many days. */
export const SMS_OUTBOX_RETENTION_DAYS = 30;
/** The queue of an operator is checked at the gateway at most this often when read lazily. */
const QUEUE_CHECK_EVERY_MS = 60 * 1000;
/** Gateway calls per queue refresh (one serverless invocation). */
const MAX_GATEWAY_CALLS_PER_RUN = 25;
const MAX_ATTEMPTS = 6;
/** Abandoned or failed SMS are read again at the gateway for this long (09/11/2026). */
const RECONCILE_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_RECONCILE_PER_RUN = 15;
/**
 * 25/11/2026 (« SMS envoyé · pas de confirmation » next to « remis » ones of the same evening): an SMS the phone sent
 * but whose delivery report never reached Plazo (the `sms:delivered` webhook lost, or no pass at that moment) is read
 * again at the gateway for a day, from 10 minutes after it was handed over, so its « remis » shows when the network gave it.
 */
const DELIVERY_RECHECK_AFTER_MS = 10 * 60 * 1000;
const DELIVERY_RECHECK_WINDOW_MS = 24 * 60 * 60 * 1000;

// 13/11/2026: 'staff_message', a message the team writes from Plazo Pro (« Écrire au client »).
// 24/11/2026: 'app_invite', the invitation to install the app, from the parking's own phone.
// 22/12/2026: 'valet_confirmed', the confirmation SMS of a valet booking (ValetConfirmationService).
export const SMS_KINDS = [
  'booking_confirmed',
  'booking_reminder',
  'flight_landed',
  'test',
  'reminder_test',
  'staff_message',
  'app_invite',
  'valet_confirmed',
] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

export interface TravellerSms {
  reservationId: string | null;
  kind: SmsKind;
  /** The traveller's number as typed; only French mobiles get an SMS (see domain/phone.ts). */
  to: string;
  text: string;
  /**
   * 09/11/2026: the day-before message's own WhatsApp template (16 values and the meeting point's photo), used when
   * WHATSAPP_REMINDER_TEMPLATE is set; `text` stays the SMS of the fallback.
   */
  whatsapp?: { params: string[]; image: string } | null;
  /**
   * 15/11/2026: a reply to someone who wrote to the parking's phone (the « Messages » inbox). It leaves even from the
   * test parking, whose silence is for its fictional travellers: this person is real, they wrote first.
   */
  answersSender?: boolean;
}

export type SendOutcome = 'sent' | 'queued' | 'failed' | 'skipped';

/** Per parking and rolling 24 hours, SMS sent through Plazo's Brevo account (security pass of 15/11/2026). */
export const OPERATOR_BREVO_SMS_PER_DAY = 150;
export const OPERATOR_BREVO_TESTS_PER_DAY = 20;

export interface SmsSettingsView {
  mode: SmsMode;
  /** The "Plazo envoie pour moi" channel exists only while Brevo is configured server-side. */
  brevoAvailable: boolean;
  gateway: { baseUrl: string | null; login: string; senderPhone: string | null; linkedAt: string | null } | null;
}

export interface SmsStatusView {
  mode: SmsMode;
  brevoAvailable: boolean;
  linkedAt: string | null;
  lastSentAt: string | null;
  senderPhone: string | null;
  month: { sent: number; failed: number };
  /** SMS handed to the phone and not sent yet (or waiting for a retry). */
  pending: number;
  /** A pending SMS older than 10 minutes: the phone is off or offline. */
  pendingStale: boolean;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface UpdateSmsSettingsInput {
  mode: SmsMode;
  login?: string;
  password?: string;
  senderPhone?: string;
  baseUrl?: string | null;
}

const monthKeyOf = (date: Date) => date.toISOString().slice(0, 7);
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The SMS to travellers, routed per operator: their own Android phone ("SMS Gateway for Android",
 * free), Brevo through the platform, or none. Gateway sends go through sms_outbox (no text, only
 * its hash) and are retried for 2 hours when the phone is offline. Logs carry ids and codes only.
 */
@Service()
export class SmsService {
  public gateway = Container.get(SmsGatewayClient);
  public notifications = Container.get(NotificationService);
  public audit = Container.get(AuditService);
  public whatsapp = Container.get(WhatsappService);

  // ---- Routing ------------------------------------------------------------------------------------

  /**
   * Every message to a traveller goes through here. Never throws: a notification never fails the action. 03/11/2026
   * (« Plazo envoie par WhatsApp », SMS en repli): the confirmation, day-before and landing messages go first by WhatsApp
   * when the parking turned it on; the SMS below is then the fallback (WhatsappService).
   */
  public async sendTravellerSms(operatorId: string, sms: TravellerSms): Promise<SendOutcome> {
    // 11/11/2026 (« je ne reçois pas le message WhatsApp ») : the test of the day-before message goes by WhatsApp too, with
    // the template's values, like the real one.
    // 15/11/2026 (« utilise l'envoi sms maintenant pour les sms de la veille »): the day-before message by SMS only, unless
    // WHATSAPP_REMINDER=on (reminderByWhatsapp).
    const reminder = sms.kind === 'booking_reminder' || sms.kind === 'reminder_test';
    if (reminder && !this.whatsapp.config().reminderByWhatsapp) return this.sendSmsOnly(operatorId, sms);
    if (isWhatsappKind(sms.kind) || (sms.kind === 'reminder_test' && sms.whatsapp)) {
      try {
        const recipient = smsRecipient(sms.to);
        if (recipient && !(await this.silentFor(operatorId, sms)) && (await this.whatsapp.enabledFor(operatorId))) {
          const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId }, select: { mode: true } });
          if (await this.whatsapp.trySend(operatorId, sms, recipient, (settings?.mode ?? 'none') !== 'none')) return 'sent';
        }
      } catch (error) {
        logger.error(`[WhatsApp] ${sms.kind} failed for operator ${operatorId}: ${error instanceof Error ? error.name : 'unknown error'}`);
      }
    }
    return this.sendSmsOnly(operatorId, sms);
  }

  /**
   * Whether this message must not leave (21/10 and 13/11/2026). 14/11/2026 (« Je ne reçois plus les sms ») : on the test
   * parking, the tests a member sends to their own phone (« M'envoyer un test ») still leave; only messages to its
   * (fictional) travellers are held. The prospects' demo sends nothing at all.
   */
  private async silentFor(operatorId: string, sms: Pick<TravellerSms, 'kind' | 'answersSender'>): Promise<boolean> {
    if (!(await isSilentOperator(operatorId))) return false;
    const { kind } = sms;
    if (sms.answersSender) return isProspectDemoOperator(operatorId);
    if (kind === 'test' || kind === 'reminder_test') return isProspectDemoOperator(operatorId);
    return true;
  }

  /** The SMS alone, through the parking's channel: also the fallback of a WhatsApp message that was not delivered. */
  public async sendSmsOnly(operatorId: string, sms: TravellerSms): Promise<SendOutcome> {
    const about = sms.reservationId ? `reservation ${sms.reservationId}` : `operator ${operatorId}`;
    try {
      // 21/10/2026: the prospects' demo never sends anything; nor the test parking since 13/11/2026.
      if (await this.silentFor(operatorId, sms)) {
        logger.info(`[SMS] Demo operator: ${sms.kind} simulated for ${about}`);
        return 'skipped';
      }
      const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId } });
      const mode = settings?.mode ?? 'none';
      if (mode === 'none') {
        logger.info(`[SMS] No SMS channel for operator ${operatorId}: ${sms.kind} not sent for ${about}`);
        return 'skipped';
      }
      const recipient = smsRecipient(sms.to);
      if (!recipient) {
        logger.info(`[SMS] No mobile number: ${sms.kind} not sent for ${about}`);
        return 'skipped';
      }
      if (mode === 'brevo') return this.sendViaBrevo(operatorId, sms, recipient, about);
      const row = await prisma.smsOutbox.create({
        data: {
          operatorId,
          reservationId: sms.reservationId,
          kind: sms.kind,
          to: recipient,
          bodyHash: hash(sms.text),
          body: keptBody(sms.text),
          provider: 'gateway',
        },
      });
      return this.attemptGateway(settings!, row, sms.text);
    } catch (error) {
      logger.error(`[SMS] ${sms.kind} failed for ${about}: ${error instanceof Error ? error.name : 'unknown error'}`);
      return 'failed';
    }
  }

  /**
   * A one-time signature code (19/10/2026): through the parking's own phone when it sends its SMS (15/11/2026), else
   * Plazo's Brevo account. The outbox keeps the recipient and the text's hash, never the code
   * in clear. Returns whether Brevo accepted it.
   */
  public async sendSignatureCode(operatorId: string, reservationId: string | null, recipient: string, text: string): Promise<boolean> {
    const about = `reservation ${reservationId}`;
    // 21/10/2026: the prospects' demo never sends anything (the code cannot be typed: the signature waits). The test parking
    // does (15/11/2026, « La demande de code ne fonctionne pas »): a code is asked for by the person who signs, on a booking
    // typed for a trial; the fictional bookings of the continuous feed carry 06 39 98 numbers, which smsRecipient refuses.
    if (await isProspectDemoOperator(operatorId)) return false;
    // 15/11/2026 (« Je ne reçois pas le code », « fais partir le code par le téléphone du parking ») : Brevo accepted the
    // codes but they never reached the phone; a parking whose own phone sends its SMS sends the code from it. The outbox
    // keeps the hash only (never retried: the text is not stored, and a code lasts 10 minutes). Brevo otherwise.
    const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId } });
    if (settings?.mode === 'gateway') {
      const row = await prisma.smsOutbox.create({
        data: { operatorId, reservationId, kind: 'signature_code', to: recipient, bodyHash: hash(text), provider: 'gateway' },
      });
      const outcome = await this.attemptGateway(settings, row, text);
      if (outcome === 'sent' || outcome === 'queued') return true;
      logger.warn(`[SMS] signature_code: the parking's phone failed for ${about}, sent by Brevo`);
    }
    const ok = await this.notifications.smsViaBrevo(recipient, 'signature_code', about, text);
    await prisma.smsOutbox.create({
      data: {
        operatorId,
        reservationId,
        kind: 'signature_code',
        to: recipient,
        bodyHash: hash(text),
        provider: 'brevo',
        status: ok ? 'sent' : 'failed',
        attempts: 1,
        lastError: ok ? null : 'brevo_failed',
      },
    });
    return ok;
  }

  private async sendViaBrevo(operatorId: string, sms: TravellerSms, recipient: string, about: string): Promise<SendOutcome> {
    const counted = sms.kind === 'booking_confirmed' || sms.kind === 'booking_reminder' || sms.kind === 'valet_confirmed';
    if (counted && !(await this.brevoBudgetLeft(about))) return 'skipped';
    if (!(await this.operatorBrevoBudgetLeft(operatorId, sms.kind))) {
      logger.warn(`[SMS] Brevo budget of operator ${operatorId} spent: ${sms.kind} not sent for ${about}`);
      return 'skipped';
    }
    const ok = await this.notifications.smsViaBrevo(recipient, sms.kind, about, sms.text);
    await prisma.smsOutbox.create({
      data: {
        operatorId,
        reservationId: sms.reservationId,
        kind: sms.kind,
        to: recipient,
        bodyHash: hash(sms.text),
        body: keptBody(sms.text),
        provider: 'brevo',
        status: ok ? 'sent' : 'failed',
        attempts: 1,
        lastError: ok ? null : 'brevo_failed',
      },
    });
    await this.bumpMonth(
      operatorId,
      ok ? 'monthSent' : 'monthFailed',
      ok ? { lastSentAt: new Date() } : { lastError: 'brevo_failed', lastErrorAt: new Date() },
    );
    return ok ? 'sent' : 'failed';
  }

  /**
   * Security pass of 15/11/2026 (SMS pumping): Plazo pays every SMS sent through its Brevo account, and any parking that
   * signs up may choose it. Per parking and rolling 24 hours: 20 test SMS (« M'envoyer un test ») and 150 SMS in all, so
   * no parking can run up the bill nor spend the shared budget of the others.
   */
  private async operatorBrevoBudgetLeft(operatorId: string, kind: SmsKind): Promise<boolean> {
    const since = new Date(Date.now() - 86400000);
    if (kind === 'test' || kind === 'reminder_test') {
      const tests = await prisma.smsOutbox.count({
        where: { operatorId, provider: 'brevo', kind: { in: ['test', 'reminder_test'] }, createdAt: { gt: since } },
      });
      if (tests >= OPERATOR_BREVO_TESTS_PER_DAY) return false;
    }
    const all = await prisma.smsOutbox.count({ where: { operatorId, provider: 'brevo', createdAt: { gt: since } } });
    return all < OPERATOR_BREVO_SMS_PER_DAY;
  }

  /** Confirmation SMS through Brevo per rolling 24 hours at most (bookings are free to make: a cap on the bill). */
  private async brevoBudgetLeft(about: string): Promise<boolean> {
    const today = await prisma.smsOutbox.count({
      where: {
        provider: 'brevo',
        kind: { in: ['booking_confirmed', 'booking_reminder', 'valet_confirmed'] },
        createdAt: { gt: new Date(Date.now() - 86400000) },
      },
    });
    if (today < SMS_DAILY_LIMIT) return true;
    logger.warn(`[SMS] Daily Brevo SMS budget (${SMS_DAILY_LIMIT}) reached: booking_confirmed not sent for ${about}`);
    return false;
  }

  // ---- Gateway sends and retries ------------------------------------------------------------------

  public credentials(settings: OperatorSmsSettings): GatewayCredentials {
    if (!settings.gatewayLogin || !settings.gatewayPasswordEncrypted)
      throw new HttpException(httpStatus.CONFLICT, 'SMS not configured', 'sms_not_configured');
    try {
      return {
        baseUrl: settings.gatewayBaseUrl,
        login: settings.gatewayLogin,
        password: decryptSecret(settings.gatewayPasswordEncrypted, smsGatewayEncryptionKey()),
      };
    } catch (error) {
      const code = error instanceof SecretBoxError && error.code === 'key_missing' ? 'sms_encryption_key_missing' : 'sms_password_unreadable';
      throw new HttpException(httpStatus.SERVICE_UNAVAILABLE, 'SMS gateway password cannot be read', code);
    }
  }

  /**
   * One POST to the gateway for an outbox row. Updates the row and the operator's counters; returns the outcome.
   * `claimed`: the attempt was already counted by the caller's claim (a retry), so it is not counted twice.
   */
  private async attemptGateway(settings: OperatorSmsSettings, row: SmsOutbox, text: string, claimed = false): Promise<SendOutcome> {
    const ttl = Math.max(5, Math.floor((row.createdAt.getTime() + SMS_RETRY_WINDOW_MS - Date.now()) / 1000));
    const attempts = claimed ? undefined : { increment: 1 };
    try {
      const credentials = this.credentials(settings);
      const message = await this.gateway.send(credentials, row.to, text, ttl);
      const sentNow = message.state === 'Sent' || message.state === 'Delivered';
      await prisma.smsOutbox.update({
        where: { id: row.id },
        data: {
          providerMessageId: message.id,
          attempts,
          status: sentNow ? this.statusOf(message.state) : 'queued',
          lastError: null,
        },
      });
      if (sentNow) await this.bumpMonth(settings.operatorId, 'monthSent', { lastSentAt: new Date(), lastError: null, lastErrorAt: null });
      else await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { lastError: null, lastErrorAt: null } });
      logger.info(`[SMS] ${row.kind} handed to the gateway for outbox ${row.id} (${message.state})`);
      return sentNow ? 'sent' : 'queued';
    } catch (error) {
      const code = error instanceof GatewayError ? error.code : error instanceof HttpException && error.code ? error.code : 'sms_gateway_error';
      await prisma.smsOutbox.update({ where: { id: row.id }, data: { attempts, status: 'failed', lastError: code } });
      await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { lastError: code, lastErrorAt: new Date() } });
      logger.warn(`[SMS] ${row.kind} failed at the gateway for outbox ${row.id}: ${code}`);
      return 'failed';
    }
  }

  private statusOf(state: GatewayState): SmsOutbox['status'] {
    if (state === 'Delivered') return 'delivered';
    if (state === 'Sent') return 'sent';
    if (state === 'Failed' || state === 'Cancelled' || state === 'Cancelling') return 'failed';
    return 'queued';
  }

  /**
   * Checks the operator's waiting SMS at the gateway and retries the failed ones (the text is
   * rebuilt from the booking: it is never stored). Throttled to once a minute unless forced.
   */
  public async refreshQueue(operatorId: string, options: { force?: boolean } = {}): Promise<{ checked: number; sent: number; abandoned: number }> {
    const result = { checked: 0, sent: 0, abandoned: 0 };
    const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId } });
    const now = new Date();
    if (!options.force && settings?.queueCheckedAt && now.getTime() - settings.queueCheckedAt.getTime() < QUEUE_CHECK_EVERY_MS) return result;
    if (settings) await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { queueCheckedAt: now } });

    // 09/11/2026: before giving up on an SMS, ask the gateway what really happened to it (the phone may have sent
    // it while no pass was checking): the old ones handed to the gateway first, then the recent abandoned ones.
    if (settings && settings.mode === 'gateway') await this.reconcile(settings, now, result);

    // Too old: abandoned, whatever their state (the gateway's TTL drops them too).
    const tooOld = await prisma.smsOutbox.findMany({
      where: {
        operatorId,
        provider: 'gateway',
        status: { in: ['queued', 'failed'] },
        createdAt: { lt: new Date(now.getTime() - SMS_RETRY_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (tooOld.length) {
      await prisma.smsOutbox.updateMany({ where: { id: { in: tooOld.map(r => r.id) } }, data: { status: 'abandoned' } });
      for (let i = 0; i < tooOld.length; i += 1) await this.bumpMonth(operatorId, 'monthFailed');
      result.abandoned = tooOld.length;
      logger.warn(`[SMS] ${tooOld.length} SMS abandoned after 2 h for operator ${operatorId}`);
    }
    if (!settings || settings.mode !== 'gateway') return result;

    const rows = await prisma.smsOutbox.findMany({
      where: { operatorId, provider: 'gateway', status: { in: ['queued', 'failed'] } },
      orderBy: { createdAt: 'asc' },
      take: MAX_GATEWAY_CALLS_PER_RUN,
    });
    for (const row of rows) {
      result.checked += 1;
      if (row.status === 'queued' && row.providerMessageId) {
        const outcome = await this.pollGateway(settings, row);
        if (outcome === 'sent') result.sent += 1;
      } else if (row.attempts < MAX_ATTEMPTS) {
        // Claim the retry (the attempt counter is the lock): two overlapping runs, e.g. the Vercel cron and
        // cron-job.org at 19:00, never hand the same SMS to the gateway twice (08/10/2026).
        const { count } = await prisma.smsOutbox.updateMany({
          where: { id: row.id, status: row.status, attempts: row.attempts },
          data: { attempts: { increment: 1 } },
        });
        if (!count) continue;
        const text = await this.renderBody(row);
        if (text === null) {
          await prisma.smsOutbox.update({ where: { id: row.id }, data: { status: 'abandoned', lastError: 'sms_body_unavailable' } });
          await this.bumpMonth(operatorId, 'monthFailed');
          result.abandoned += 1;
          continue;
        }
        if ((await this.attemptGateway(settings, row, text, true)) === 'sent') result.sent += 1;
      }
    }
    return result;
  }

  /**
   * The SMS about to be abandoned (queued more than 2 h ago with a gateway id) and those abandoned or failed in the
   * last 48 h are read again at the gateway: one the phone did send becomes « sent » (the month counts follow). Those
   * sent in the last day without a delivery report are read again too: a delivered one becomes « delivered ».
   */
  private async reconcile(settings: OperatorSmsSettings, now: Date, result: { sent: number }): Promise<void> {
    const rows = await prisma.smsOutbox.findMany({
      where: {
        operatorId: settings.operatorId,
        provider: 'gateway',
        providerMessageId: { not: null },
        OR: [
          { status: 'queued', createdAt: { lt: new Date(now.getTime() - SMS_RETRY_WINDOW_MS) } },
          { status: { in: ['abandoned', 'failed'] }, createdAt: { gte: new Date(now.getTime() - RECONCILE_WINDOW_MS) } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_RECONCILE_PER_RUN,
    });
    // Sent without a delivery report yet: their own budget, so that they never crowd out the ones about to be abandoned.
    const unconfirmed = await prisma.smsOutbox.findMany({
      where: {
        operatorId: settings.operatorId,
        provider: 'gateway',
        providerMessageId: { not: null },
        status: 'sent',
        createdAt: { gte: new Date(now.getTime() - DELIVERY_RECHECK_WINDOW_MS), lt: new Date(now.getTime() - DELIVERY_RECHECK_AFTER_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_RECONCILE_PER_RUN,
    });
    for (const row of [...rows, ...unconfirmed]) {
      let state: GatewayState;
      try {
        state = (await this.gateway.state(this.credentials(settings), row.providerMessageId!)).state;
      } catch {
        return; // the gateway does not answer: nothing is changed, the next pass tries again
      }
      if (state === 'Failed' && row.status === 'sent') {
        await this.settle(settings, row, state);
        continue;
      }
      if (state !== 'Sent' && state !== 'Delivered') continue;
      if ((await this.settle(settings, row, state)) === 'sent') result.sent += 1;
    }
  }

  /**
   * Applies the gateway's state to an outbox row (09/11/2026), once: the update is conditional on the status read, so a
   * webhook and a pass arriving together count the SMS once. Sent or delivered: the row (queued, failed or abandoned) is
   * sent, the month counts follow; failed: only a queued row (it is retried by the next pass). Returns 'sent' when the
   * SMS is counted sent now, 'failed', or null when nothing changed.
   */
  private async settle(settings: OperatorSmsSettings, row: SmsOutbox, state: GatewayState): Promise<'sent' | 'failed' | null> {
    const status = this.statusOf(state);
    if (status === 'sent' || status === 'delivered') {
      if (row.status === 'delivered' || (row.status === 'sent' && status === 'sent')) return null;
      const { count } = await prisma.smsOutbox.updateMany({ where: { id: row.id, status: row.status }, data: { status, lastError: null } });
      if (!count || row.status === 'sent') return null;
      if (row.status === 'abandoned') await this.unbumpFailed(settings.operatorId);
      await this.bumpMonth(settings.operatorId, 'monthSent', { lastSentAt: new Date() });
      logger.info(`[SMS] ${row.kind} outbox ${row.id} found ${state} at the gateway (was ${row.status})`);
      return 'sent';
    }
    if (status === 'failed' && row.status === 'sent') return (await this.markUndelivered(settings, row)) ? 'failed' : null;
    if (status === 'failed' && row.status === 'queued') {
      const { count } = await prisma.smsOutbox.updateMany({
        where: { id: row.id, status: 'queued' },
        data: { status: 'failed', lastError: 'sms_gateway_failed' },
      });
      if (!count) return null;
      await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { lastError: 'sms_gateway_failed', lastErrorAt: new Date() } });
      return 'failed';
    }
    return null;
  }

  /**
   * 25/11/2026: the phone sent the SMS but the network did not deliver it: the row is abandoned (never resent on its
   * own: the same refusal would come back), counted failed instead of sent, with `sms_not_delivered`.
   */
  private async markUndelivered(settings: OperatorSmsSettings, row: SmsOutbox): Promise<boolean> {
    const { count } = await prisma.smsOutbox.updateMany({
      where: { id: row.id, status: 'sent' },
      data: { status: 'abandoned', lastError: 'sms_not_delivered' },
    });
    if (!count) return false;
    await prisma.operatorSmsSettings.updateMany({ where: { id: settings.id, monthSent: { gt: 0 } }, data: { monthSent: { decrement: 1 } } });
    await prisma.operatorSmsSettings.update({
      where: { id: settings.id },
      data: { monthFailed: { increment: 1 }, lastError: 'sms_not_delivered', lastErrorAt: new Date() },
    });
    logger.warn(`[SMS] ${row.kind} outbox ${row.id} not delivered by the network`);
    return true;
  }

  /** The site's public address (the API is under /api); a property so that tests can set it. */
  public siteUrl = PUBLIC_SITE_URL;

  /** The address the operator's SMS app calls back (null without the site's public address or SECRET_KEY). */
  public webhookUrl(operatorId: string): string | null {
    const key = process.env.SECRET_KEY || '';
    if (!this.siteUrl || !key) return null;
    return `${this.siteUrl}/api/public/sms-gateway/webhook/${smsWebhookToken(operatorId, key)}`;
  }

  /**
   * 09/11/2026 (« faudrait communiquer avec sms gateway »): asks the operator's SMS app to call Plazo back when an SMS
   * is sent, delivered or failed. Once per linked login (phoneWebhooksSetAt); never fails the caller.
   */
  public async ensureWebhooks(settings: OperatorSmsSettings, now = new Date()): Promise<boolean> {
    if (settings.mode !== 'gateway' || settings.phoneWebhooksSetAt) return false;
    const url = this.webhookUrl(settings.operatorId);
    if (!url) return false;
    try {
      const credentials = this.credentials(settings);
      for (const event of SMS_REGISTERED_EVENTS) await this.gateway.registerWebhook(credentials, smsWebhookId(event), url, event);
      await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { phoneWebhooksSetAt: now } });
      logger.info(`[SMS] webhooks registered at the gateway for operator ${settings.operatorId}`);
      return true;
    } catch (error) {
      logger.warn(`[SMS] webhooks not registered for operator ${settings.operatorId}: ${error instanceof Error ? error.name : 'unknown error'}`);
      return false;
    }
  }

  /**
   * POST /public/sms-gateway/webhook/:token: the phone says an SMS was sent, delivered or failed. The state is read
   * again at the gateway (the Cloud server does not sign its deliveries); the event's own state is used only when the
   * gateway does not answer, the address being secret. 404 for an address that is not one of ours.
   */
  public async handleGatewayWebhook(token: string, body: unknown): Promise<{ ok: true; applied: boolean }> {
    const operatorId = operatorOfSmsWebhookToken(token, process.env.SECRET_KEY || '');
    if (!operatorId) throw new HttpException(httpStatus.NOT_FOUND, 'Not found', 'not_found');
    // 14/11/2026 (« souvent le téléphone est marqué comme hors ligne alors que non »): any call from the phone (a ping,
    // an SMS sent, delivered, failed or received) proves it is alive, whatever the gateway's lastSeen says.
    if (isGatewayEvent(body))
      await prisma.operatorSmsSettings.updateMany({ where: { operatorId, mode: 'gateway' }, data: { phoneSignalAt: new Date() } });
    // 14/11/2026: an SMS the parking's phone received goes to its « Messages » (loaded here: the inbox sends by SMS).
    const received = parseReceivedSms(body);
    if (received) {
      const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId }, select: { mode: true } });
      if (settings?.mode !== 'gateway') return { ok: true, applied: false };
      const { WhatsappInboxService } = await import('./whatsapp-inbox.service');
      return { ok: true, applied: await Container.get(WhatsappInboxService).receiveSms(operatorId, received) };
    }
    const delivery = parseSmsWebhook(body);
    if (!delivery) return { ok: true, applied: false };
    const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId } });
    if (!settings || settings.mode !== 'gateway') return { ok: true, applied: false };
    const row = await prisma.smsOutbox.findFirst({ where: { operatorId, provider: 'gateway', providerMessageId: delivery.messageId } });
    if (!row) return { ok: true, applied: false };
    let state: GatewayState;
    try {
      state = (await this.gateway.state(this.credentials(settings), delivery.messageId)).state;
    } catch {
      state = delivery.event === 'sms:delivered' ? 'Delivered' : delivery.event === 'sms:sent' ? 'Sent' : 'Failed';
    }
    return { ok: true, applied: (await this.settle(settings, row, state)) !== null };
  }

  /** An abandoned SMS turned out sent: it no longer counts as failed this month. */
  private async unbumpFailed(operatorId: string) {
    await prisma.operatorSmsSettings.updateMany({
      where: { operatorId, monthKey: monthKeyOf(new Date()), monthFailed: { gt: 0 } },
      data: { monthFailed: { decrement: 1 } },
    });
  }

  private async pollGateway(settings: OperatorSmsSettings, row: SmsOutbox): Promise<SendOutcome> {
    try {
      const message = await this.gateway.state(this.credentials(settings), row.providerMessageId!);
      const status = this.statusOf(message.state);
      if (status === 'queued') return 'queued';
      await prisma.smsOutbox.update({ where: { id: row.id }, data: { status, lastError: status === 'failed' ? 'sms_gateway_failed' : null } });
      if (status === 'failed') {
        await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { lastError: 'sms_gateway_failed', lastErrorAt: new Date() } });
        return 'failed';
      }
      await this.bumpMonth(settings.operatorId, 'monthSent', { lastSentAt: new Date(), lastError: null, lastErrorAt: null });
      return 'sent';
    } catch (error) {
      const code = error instanceof GatewayError ? error.code : error instanceof HttpException && error.code ? error.code : 'sms_gateway_error';
      await prisma.operatorSmsSettings.update({ where: { id: settings.id }, data: { lastError: code, lastErrorAt: new Date() } });
      return 'queued';
    }
  }

  /** The text of an SMS to retry, rebuilt from the booking (texts are never stored). Null when it cannot be. */
  private async renderBody(row: SmsOutbox): Promise<string | null> {
    if (row.kind === 'test') return this.testText();
    if (row.kind === 'signature_code') return null; // never stored, never resent: a new code is asked for instead
    if (row.kind === 'app_invite' || row.kind === 'valet_confirmed') return row.body; // the text is kept with the row
    if (!row.reservationId) return null;
    const booking = await prisma.reservation.findUnique({ where: { id: row.reservationId }, include: WITH_LISTING });
    if (!booking || booking.status === 'cancelled') return null;
    // The day-before SMS exists without a listing (the parking's own text).
    if (row.kind === 'booking_reminder') return this.reminderText(booking, this.bookingLink(booking));
    if (!booking.parking.listing) return null;
    const publicBooking = toPublicBooking(booking);
    const url = this.bookingLink(booking);
    if (row.kind === 'booking_confirmed') return confirmationSms(PRODUCT_NAME, publicBooking, url);
    if (row.kind === 'flight_landed') {
      const [point] = await prisma.$queryRaw<{ label: string | null; instructions: string | null }[]>`
        SELECT "returnMeetingLabel" AS label, "returnMeetingInstructions" AS instructions FROM parkings WHERE id = ${booking.parkingId}`;
      return landedSms({
        productName: PRODUCT_NAME,
        parkingName: booking.parking.listing.title,
        meetingLabel: point?.label ?? booking.parking.listing.airport.name,
        instructions: point?.instructions ?? null,
        phone: booking.parking.listing.contactPhone,
        manageUrl: url,
      });
    }
    return null;
  }

  /** The traveller's manage link, when the site can show the booking (its parking is listed). */
  public bookingLink(booking: BookingRecord): string | null {
    if (!booking.parking.listing) return null;
    return this.notifications.appLinkUrl(booking);
  }

  /** The day-before SMS of a booking (S-A + S-B, 06/10/2026): the parking's own text, else Plazo's. */
  /**
   * 09/11/2026 (« la photo du point de rendez-vous »): the day-before WhatsApp template's values, or null when the parking
   * has no photo at an https address (its image header cannot be left out: the generic template goes). 10/11/2026: the
   * photo of the parking, where the car is left tomorrow, before the one of the return meeting point (`reminderImage`).
   */
  public async reminderWhatsapp(booking: BookingRecord, link: string | null): Promise<{ params: string[]; image: string } | null> {
    const image = reminderImage(booking.parking.listing?.photos, booking.parking.returnMeetingPhotoUrl);
    if (!image) return null;
    const parking = (await loadParkingValues(booking.parkingId, booking.stopId)) ?? undefined;
    return {
      params: reminderTemplateParams(valuesOf(booking, booking.parking.timezone, link, parking), this.whatsapp.config().reminderTemplate),
      image,
    };
  }

  /** The day-before template's values for a test of the parking's message (« M'envoyer un test »), or null without a photo. */
  public async reminderTestWhatsapp(parkingId: string, values: TemplateValues): Promise<{ params: string[]; image: string } | null> {
    const parking = await prisma.parking.findUnique({
      where: { id: parkingId },
      select: { returnMeetingPhotoUrl: true, listing: { select: { photos: true } } },
    });
    const image = reminderImage(parking?.listing?.photos, parking?.returnMeetingPhotoUrl ?? null);
    if (!image) return null;
    return { params: reminderTemplateParams(values, this.whatsapp.config().reminderTemplate), image };
  }

  /**
   * 11/11/2026 (choice B): the day-before message follows the template approved by Meta when WhatsApp carries it (the
   * template is set and the parking has WhatsApp on); the parking's own text otherwise.
   */
  public async usesMetaReminder(operatorId: string): Promise<boolean> {
    return !!this.whatsapp.config().reminderTemplate && (await this.whatsapp.enabledFor(operatorId));
  }

  /** 11/11/2026 (« importe le modèle dans Plazo »): the day-before template's text read at Meta, else Plazo's copy. */
  public async metaReminder(): Promise<{ name: string; text: string; source: 'meta' | 'copy' }> {
    const name = this.whatsapp.config().reminderTemplate;
    const body = await this.whatsapp.templateBody(name);
    return { name, text: reminderTemplateText(body, name), source: body ? 'meta' : 'copy' };
  }

  /**
   * A valet booking's day-before text; null for any other booking (the usual message). Sent by SMS alone, as written:
   * its own conditions, nothing added. 15/11/2026: the parking's own valet text; 25/11/2026 (« À rendre générique, et à
   * envoyer pour les résa voiturier »): without one, Plazo's generic valet text, for every parking.
   */
  public async valetReminderText(booking: BookingRecord, link: string | null): Promise<string | null> {
    if (booking.handover !== 'valet') return null;
    const [settings, values] = await Promise.all([
      prisma.reminderSettings.findUnique({ where: { parkingId: booking.parkingId }, select: { valetTemplate: true } }),
      loadParkingValues(booking.parkingId, booking.stopId),
    ]);
    const template = settings?.valetTemplate ?? (await this.valetDefault(booking.operatorId, booking.parkingId, values));
    return renderTemplate(template, valuesOf(booking, booking.parking.timezone, link, values ?? undefined));
  }

  /** Plazo's generic valet text for a parking: its valet meeting point, and only the details it has set. */
  public async valetDefault(operatorId: string, parkingId: string, values?: ParkingValues | null): Promise<string> {
    const [parking, sms, known] = await Promise.all([
      prisma.parking.findUnique({
        where: { id: parkingId },
        select: { valetMeetingPoint: true, listing: { select: { airport: { select: { code: true } } } } },
      }),
      prisma.operatorSmsSettings.findUnique({ where: { operatorId }, select: { mode: true } }),
      values === undefined ? loadParkingValues(parkingId) : values,
    ]);
    return valetDefaultTemplate({
      meetingPoint: valetMeetingPointOf({ valetMeetingPoint: parking?.valetMeetingPoint ?? null }, parking?.listing?.airport?.code ?? null),
      conditions: !!known?.conditions,
      services: !!known?.services.length,
      phone: !!known?.phone,
      repliesReachParking: sms?.mode === 'gateway',
    });
  }

  public async reminderText(booking: BookingRecord, link: string | null): Promise<string> {
    const valet = await this.valetReminderText(booking, link);
    if (valet !== null) return valet;
    if (await this.usesMetaReminder(booking.operatorId)) {
      const parking = (await loadParkingValues(booking.parkingId, booking.stopId)) ?? undefined;
      const values = valuesOf(booking, booking.parking.timezone, link, parking);
      return withConditions(renderMetaReminder(values, (await this.metaReminder()).text), values.conditions);
    }
    const [settings, sms] = await Promise.all([
      prisma.reminderSettings.findUnique({ where: { parkingId: booking.parkingId }, select: { template: true } }),
      prisma.operatorSmsSettings.findUnique({ where: { operatorId: booking.operatorId }, select: { mode: true } }),
    ]);
    const template = settings?.template ?? defaultTemplate(templateContextOf(PRODUCT_NAME, booking.parking, sms?.mode === 'gateway'));
    const parking = (await loadParkingValues(booking.parkingId, booking.stopId)) ?? undefined;
    const values = valuesOf(booking, booking.parking.timezone, link, parking);
    return withConditions(renderTemplate(template, values), values.conditions);
  }

  private testText(): string {
    return `${PRODUCT_NAME} : SMS de test. Votre téléphone est bien relié, les voyageurs recevront vos SMS depuis ce numéro.`;
  }

  /** Every operator's queue, for the crons. */
  public async refreshAll(): Promise<{ operators: number; checked: number; sent: number; abandoned: number }> {
    const operators = await prisma.smsOutbox.findMany({
      where: {
        provider: 'gateway',
        OR: [
          { status: { in: ['queued', 'failed'] } },
          // Recently abandoned: read again at the gateway (reconcile), in case the phone did send them.
          { status: 'abandoned', providerMessageId: { not: null }, createdAt: { gte: new Date(Date.now() - RECONCILE_WINDOW_MS) } },
          // Sent without a delivery report yet (25/11/2026): read again in case the report was lost.
          {
            status: 'sent',
            providerMessageId: { not: null },
            createdAt: { gte: new Date(Date.now() - DELIVERY_RECHECK_WINDOW_MS), lt: new Date(Date.now() - DELIVERY_RECHECK_AFTER_MS) },
          },
        ],
      },
      distinct: ['operatorId'],
      select: { operatorId: true },
    });
    const total = { operators: operators.length, checked: 0, sent: 0, abandoned: 0 };
    for (const { operatorId } of operators) {
      const r = await this.refreshQueue(operatorId, { force: true });
      total.checked += r.checked;
      total.sent += r.sent;
      total.abandoned += r.abandoned;
    }
    return total;
  }

  /** Retention of the recipients' numbers: outbox rows older than 30 days are deleted (nightly). */
  public async purgeOld(): Promise<number> {
    const { count } = await prisma.smsOutbox.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - SMS_OUTBOX_RETENTION_DAYS * 86400000) } },
    });
    return count;
  }

  /** Whether the planning should warn: a gateway SMS waiting for more than 10 minutes. */
  public async pendingWarning(operatorId: string): Promise<{ pending: number } | null> {
    const stale = await prisma.smsOutbox.count({
      where: { operatorId, provider: 'gateway', status: { in: ['queued', 'failed'] }, createdAt: { lt: new Date(Date.now() - SMS_STALE_AFTER_MS) } },
    });
    if (!stale) return null;
    const pending = await prisma.smsOutbox.count({ where: { operatorId, provider: 'gateway', status: { in: ['queued', 'failed'] } } });
    return { pending };
  }

  private async bumpMonth(
    operatorId: string,
    field: 'monthSent' | 'monthFailed',
    extra: Partial<Pick<OperatorSmsSettings, 'lastSentAt' | 'lastError' | 'lastErrorAt'>> = {},
  ) {
    const key = monthKeyOf(new Date());
    const current = await prisma.operatorSmsSettings.findUnique({ where: { operatorId }, select: { id: true, monthKey: true } });
    if (!current) return;
    const reset = current.monthKey !== key;
    await prisma.operatorSmsSettings.update({
      where: { id: current.id },
      data: reset
        ? { monthKey: key, monthSent: field === 'monthSent' ? 1 : 0, monthFailed: field === 'monthFailed' ? 1 : 0, ...extra }
        : { [field]: { increment: 1 }, ...extra },
    });
  }

  // ---- Settings (pro space, manager) ------------------------------------------------------------------

  private brevoAvailable(): boolean {
    return !!this.notifications.settings.apiKey;
  }

  private view(settings: OperatorSmsSettings | null): SmsSettingsView {
    const linked = settings?.mode === 'gateway' && !!settings.gatewayLogin;
    return {
      mode: settings?.mode ?? 'none',
      brevoAvailable: this.brevoAvailable(),
      gateway: linked
        ? {
            baseUrl: settings!.gatewayBaseUrl,
            login: settings!.gatewayLogin!,
            senderPhone: settings!.senderPhone,
            linkedAt: settings!.linkedAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  public async settings(actor: AuthenticatedStaff): Promise<SmsSettingsView> {
    return this.view(await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId } }));
  }

  public async update(actor: AuthenticatedStaff, input: UpdateSmsSettingsInput): Promise<SmsSettingsView> {
    const existing = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId } });
    let data: Partial<OperatorSmsSettings>;
    if (input.mode === 'gateway') {
      const login = input.login?.trim() ?? '';
      const senderPhone = input.senderPhone?.trim() ?? '';
      const password = input.password ?? '';
      const fields: Record<string, string> = {};
      if (!login) fields.login = 'required';
      if (!senderPhone) fields.senderPhone = 'required';
      if (!password && !(existing?.gatewayLogin === login && existing.gatewayPasswordEncrypted)) fields.password = 'required';
      if (Object.keys(fields).length) throw new ValidationException(fields);
      const key = smsGatewayEncryptionKey();
      if (!key) throw new HttpException(httpStatus.SERVICE_UNAVAILABLE, 'SMS_GATEWAY_ENCRYPTION_KEY is not set', 'sms_encryption_key_missing');
      let encrypted = existing?.gatewayPasswordEncrypted ?? null;
      if (password) {
        try {
          encrypted = encryptSecret(password, key);
        } catch {
          throw new HttpException(httpStatus.SERVICE_UNAVAILABLE, 'SMS_GATEWAY_ENCRYPTION_KEY is invalid', 'sms_encryption_key_invalid');
        }
      }
      const baseUrl = input.baseUrl?.trim().replace(/\/+$/, '') || null;
      if (baseUrl && !isPublicHttpsUrl(baseUrl)) throw new ValidationException({ baseUrl: 'invalid_url' });
      data = {
        mode: 'gateway',
        gatewayBaseUrl: baseUrl === SMS_GATEWAY_CLOUD_URL ? null : baseUrl,
        gatewayLogin: login,
        gatewayPasswordEncrypted: encrypted,
        senderPhone,
        linkedAt: existing?.mode === 'gateway' && existing.linkedAt ? existing.linkedAt : new Date(),
        // 06/11/2026: another login is another app, whose ping Plazo sets again.
        ...(existing?.gatewayLogin !== login || existing?.gatewayBaseUrl !== (baseUrl === SMS_GATEWAY_CLOUD_URL ? null : baseUrl)
          ? { phonePingSetAt: null, phoneSpacingSetAt: null, phoneWebhooksSetAt: null, phoneOfflineAlertedAt: null, phoneSignalAt: null }
          : {}),
        lastError: null,
        lastErrorAt: null,
      };
    } else {
      if (input.mode === 'brevo' && !this.brevoAvailable())
        throw new HttpException(httpStatus.CONFLICT, 'Brevo is not configured', 'brevo_unavailable');
      // Leaving the gateway: its credentials are not kept.
      data = {
        mode: input.mode,
        gatewayBaseUrl: null,
        gatewayLogin: null,
        gatewayPasswordEncrypted: null,
        senderPhone: null,
        linkedAt: null,
        phonePingSetAt: null,
        phoneSpacingSetAt: null,
        phoneWebhooksSetAt: null,
        phoneSignalAt: null,
        phoneOfflineAlertedAt: null,
        lastError: null,
        lastErrorAt: null,
      };
    }
    const saved = await prisma.operatorSmsSettings.upsert({
      where: { operatorId: actor.operatorId },
      create: { operatorId: actor.operatorId, ...data },
      update: data,
    });
    await this.audit.record(actor, { action: 'sms.settings', entityType: 'operator', entityId: actor.operatorId, details: { mode: saved.mode } });
    // The app calls Plazo back on each SMS from now on (best effort: the 15-minute phone check tries again).
    if (saved.mode === 'gateway') await this.ensureWebhooks(saved);
    return this.view(saved);
  }

  public async disable(actor: AuthenticatedStaff): Promise<SmsSettingsView> {
    return this.update(actor, { mode: 'none' });
  }

  /** A test SMS through the operator's channel. Throws the gateway's code when it refuses it. */
  public async test(actor: AuthenticatedStaff, to: string): Promise<{ outcome: SendOutcome }> {
    const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId } });
    if (!settings || settings.mode === 'none') throw new HttpException(httpStatus.CONFLICT, 'SMS not configured', 'sms_not_configured');
    const recipient = smsRecipient(to);
    if (!recipient) throw new ValidationException({ to: 'invalid_phone' });
    if (settings.mode === 'gateway') this.credentials(settings); // key and password readable, before anything is queued
    const outcome = await this.sendTravellerSms(actor.operatorId, { reservationId: null, kind: 'test', to: recipient, text: this.testText() });
    if (outcome === 'failed') {
      const fresh = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId }, select: { lastError: true } });
      throw new HttpException(httpStatus.BAD_GATEWAY, 'Test SMS failed', fresh?.lastError ?? 'sms_gateway_error');
    }
    return { outcome };
  }

  public async status(actor: AuthenticatedStaff): Promise<SmsStatusView> {
    await this.refreshQueue(actor.operatorId).catch(error =>
      logger.warn(`[SMS] Queue refresh failed for operator ${actor.operatorId}: ${error?.name ?? 'error'}`),
    );
    const settings = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId } });
    const pending = await prisma.smsOutbox.count({
      where: { operatorId: actor.operatorId, provider: 'gateway', status: { in: ['queued', 'failed'] } },
    });
    const stale = pending ? (await this.pendingWarning(actor.operatorId)) !== null : false;
    const sameMonth = settings?.monthKey === monthKeyOf(new Date());
    return {
      mode: settings?.mode ?? 'none',
      brevoAvailable: this.brevoAvailable(),
      linkedAt: settings?.linkedAt?.toISOString() ?? null,
      lastSentAt: settings?.lastSentAt?.toISOString() ?? null,
      senderPhone: settings?.mode === 'gateway' ? (settings.senderPhone ?? null) : null,
      month: { sent: sameMonth ? settings!.monthSent : 0, failed: sameMonth ? settings!.monthFailed : 0 },
      pending,
      pendingStale: stale,
      lastError: settings?.lastError ?? null,
      lastErrorAt: settings?.lastErrorAt?.toISOString() ?? null,
    };
  }
}

/**
 * 14/11/2026 (« Ajoute les pénalités dans le sms »): the day-before SMS ends with the parking's supplements and conditions
 * (« Suppléments et conditions », {conditions}) when it has some and the text does not say them already.
 */
/** 15/11/2026: the text kept for « Messages » (30 days with the row), cut to the column's 4 096 characters. */
export function keptBody(text: string): string {
  return text.slice(0, 4096);
}

export function withConditions(text: string, conditions: string | null | undefined): string {
  const said = conditions?.trim();
  if (!said || text.includes(said)) return text;
  return `${text.trimEnd()}\nÀ savoir : ${said}`;
}

/** The Meta template's text with a booking's values; an empty value reads « - » as in WhatsApp (« (vol -) »). */
export function renderMetaReminder(values: TemplateValues, text: string = reminderTemplateText()): string {
  const filled = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v ?? '').trim() ? v : '-'])) as TemplateValues;
  return renderTemplate(text, filled);
}
