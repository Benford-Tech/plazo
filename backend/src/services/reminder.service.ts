import { awaitsImportedTime } from '@/domain/booking-import';
import { MessageProof, metaSilent, ProofLevel, proofOf } from '@/domain/delivery-proof';
import { travellerMessages } from '@/domain/traveller-message-log';
import httpStatus from 'http-status';
import { Container, Service } from 'typedi';
import { PRODUCT_NAME, SECRET_KEY } from '@/config';
import prisma, { ReminderSettings, ReservationChannel, SmsMode, SmsOutbox } from '@/database';
import { toPublicBooking, WITH_LISTING } from '@/domain/booking-view';
import {
  BOARD_EVENINGS_AFTER,
  BOARD_EVENINGS_BEFORE,
  DEFAULT_SEND_TIME,
  defaultTemplate,
  EveningRule,
  eveningOf,
  missedEvening,
  NotDueReason,
  reminderDueAt,
  sameDayWording,
  renderTemplate,
  SEND_TIMES,
  shortTemplate,
  TEMPLATE_VARIABLES,
  templateContextOf,
  TemplateValues,
  unknownVariables,
  valuesOf,
} from '@/domain/day-before-sms';
import { greetingName } from '@/domain/customer-name';
import { smsRecipient } from '@/domain/phone';
import { can } from '@/domain/roles';
import { addDays, dayBounds, localDate, localDateTime } from '@/domain/time';
import { AuthenticatedStaff } from '@/interfaces/auth.interface';
import { ValidationException } from '@/middlewares/validation.middleware';
import { HttpException } from '@/utils/httpException';
import { logger } from '@/utils/logger';
import { AuditService } from './audit.service';
import { NotificationService } from './notification.service';
import { PushService } from './push.service';
import { PhoneNow, SmsPhoneService } from './sms-phone.service';
import { renderMetaReminder, SendOutcome, SmsService, SMS_RETRY_WINDOW_MS, withConditions } from './sms.service';
import { loadParkingValues } from './parking-values';

/** What happens to one booking's day-before SMS, as the pro space shows it. */
export type ReminderRowStatus =
  'planned' | 'sent' | 'waiting' | 'failed' | 'excluded' | 'disabled' | 'no_mobile' | 'foreign' | 'no_channel' | 'not_sent' | NotDueReason;

/** A resend by hand waits this long after the last one (30/10/2026). */
export const RESEND_AFTER_MS = 10 * 60 * 1000;

export type ManualReminderRefusal =
  'reminder_not_upcoming' | 'reminder_no_mobile' | 'reminder_no_channel' | 'reminder_quiet_hours' | 'reminder_too_soon';

/** One booking's day-before SMS, on its page (30/10/2026). Local "YYYY-MM-DDTHH:mm" times. */
export interface BookingReminder {
  status: ReminderRowStatus;
  /** When it leaves (planned) or left. */
  at: string | null;
  sentAt: string | null;
  /** The next send is a resend (the SMS alone). */
  resend: boolean;
  canSend: boolean;
  refusal: ManualReminderRefusal | null;
  /** 10/11/2026: it leaves by WhatsApp first (the parking has it on), the SMS only if WhatsApp does not get through. */
  whatsapp: boolean;
  /** 10/11/2026 (« distingue WhatsApp et SMS »): how the last one reached the traveller, null before any. */
  delivery: ReminderDelivery | null;
  /** 13/11/2026: 'import_time' when the file import left it out for want of an arrival time (nobody's choice). */
  excludedReason: 'import_time' | null;
  timezone: string;
}

/**
 * How the last day-before message of a booking went out (10/11/2026): by WhatsApp (sent, delivered, read; `statusAt` local
 * "YYYY-MM-DDTHH:mm" when delivered or read) or by SMS, `whatsappFallback` when WhatsApp did not get through.
 */
export interface ReminderDelivery {
  by: 'whatsapp' | 'sms';
  status: string;
  statusAt: string | null;
  whatsappFallback: boolean;
  /** 11/11/2026 (direction A): what is really known, local "YYYY-MM-DDTHH:mm" times. */
  proof: ReminderProof | null;
}

export interface ReminderProof {
  level: ProofLevel;
  whatsapp: { state: 'accepted' | 'delivered' | 'read' | 'refused'; at: string; statusAt: string | null } | null;
  sms: { state: 'queued' | 'sent' | 'delivered' | 'failed'; at: string; statusAt: string | null } | null;
}

export interface ReminderRow {
  reservationId: string;
  reference: string;
  /** Local "YYYY-MM-DDTHH:mm" of the drop-off. */
  arrivalAt: string;
  customerName: string;
  customerPhone: string;
  channel: ReservationChannel;
  channelDetail: string | null;
  status: ReminderRowStatus;
  /** Local "YYYY-MM-DDTHH:mm": when it leaves (planned) or left (sent, waiting, failed). */
  at: string | null;
  /** First name of the staff member who left it out. */
  excludedBy: string | null;
  /** 13/11/2026: 'import_time' when the file import left it out for want of an arrival time (nobody's choice). */
  excludedReason: 'import_time' | null;
  /** 10/11/2026: by WhatsApp or by SMS, once it left. */
  delivery: ReminderDelivery | null;
  /** 15/11/2026: a « Voiturier au terminal » booking (it gets the valet text when the parking has one). */
  valet: boolean;
  /** 15/12/2026 (« pouvoir renvoyer un sms non remis »): failed or not delivered, and it can leave again by hand now. */
  canResend: boolean;
}

export interface EveningView {
  /** Local date of the evening; its departures are the next day. */
  date: string;
  departuresDate: string;
  when: 'past' | 'tonight' | 'future';
  sendTime: string;
  /** Another time than the usual one, chosen for this evening. */
  timeChanged: boolean;
  paused: boolean;
  /** "Envoyer maintenant": tonight, or yesterday's evening for today's remaining drop-offs. */
  canSendNow: boolean;
  counts: {
    departures: number;
    planned: number;
    sent: number;
    waiting: number;
    failed: number;
    /** 15/12/2026: failed or not delivered, and they can leave again by hand now (« Renvoyer les N non remis »). */
    resendable: number;
    withoutSms: number;
    /** 11/11/2026: of the sent ones, delivered as confirmed by Meta or the network, and those nobody confirmed. */
    confirmed: number;
    unconfirmed: number;
  };
}

export interface ReminderBoard {
  parkingId: string;
  today: string;
  settings: {
    enabled: boolean;
    sendTime: string;
    template: string;
    /** False while the parking uses Plazo's text. */
    custom: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
  };
  defaults: { template: string; short: string };
  /**
   * 15/11/2026 (« voici le message à envoyer pour les réservations de type voiturier »): the valet bookings' own text, sent
   * by SMS alone (never WhatsApp); `template` null while the parking has none (they get the usual message).
   */
  valet: { template: string | null; suggested: string; updatedAt: string | null };
  sendTimes: readonly string[];
  variables: readonly string[];
  channel: { mode: SmsMode; repliesReachParking: boolean };
  /** {lien} gives the booking's page (the parking is on the site). */
  linkAvailable: boolean;
  evenings: EveningView[];
  evening: EveningView & { rows: ReminderRow[] };
  /** Values of the preview: the evening's first planned booking, else an example. */
  sample: { customerName: string; values: TemplateValues };
  can: { edit: boolean; manage: boolean };
  /** 06/11/2026: the gateway phone's last check (the page warns when it is offline), null without one. */
  phone: PhoneNow | null;
  /**
   * 11/11/2026 (choice B): the template approved by Meta the message follows (WhatsApp, and the fallback SMS), its body
   * with the variables' names; null while the parking's own text is used.
   */
  meta: { name: string; text: string; source: 'meta' | 'copy' } | null;
  /** 15/11/2026: whether the day-before message tries WhatsApp first (false: SMS only). */
  whatsapp: boolean;
  /**
   * 11/11/2026 (direction A): Meta has confirmed none of the parking's WhatsApp messages of the last 24 hours (the status
   * webhook does not reach Plazo): the page says so, and why the messages stay « sans confirmation ».
   */
  metaSilent: boolean;
}

export interface UpdateReminderSettingsInput {
  enabled?: boolean;
  sendTime?: string;
  template?: string | null;
  /** 15/11/2026: the valet text; null or empty: none (valet bookings get Plazo's generic valet text). */
  valetTemplate?: string | null;
}

export interface UpdateEveningInput {
  sendTime?: string | null;
  paused?: boolean;
}

/** Statuses kept out of the lists: not a drop-off. */
const HIDDEN_STATUSES = ['pending_payment', 'cancelled'] as const;
/** How far ahead an evening may be changed. */
const EVENING_HORIZON_DAYS = 60;

type Usual = Pick<ReminderSettings, 'enabled' | 'sendTime' | 'template' | 'valetTemplate'>;
const USUAL: Usual = { enabled: true, sendTime: DEFAULT_SEND_TIME, template: null, valetTemplate: null };

/**
 * The day-before SMS (« SMS de la veille », S-A + S-B, 06/10/2026). Each parking chooses the usual
 * time and the text; an evening may be moved or paused, a booking left out. The reminder (SMS, plus
 * the email and the app's push as in B) leaves once per booking, from `dispatchDue`, which an
 * external scheduler calls every 15 minutes (Vercel Hobby only runs a daily cron, kept as a fallback).
 */
@Service()
export class ReminderService {
  public notifications = Container.get(NotificationService);
  public sms = Container.get(SmsService);
  public push = Container.get(PushService);
  public audit = Container.get(AuditService);
  public phone = Container.get(SmsPhoneService);

  // ---- Sending --------------------------------------------------------------------------------

  /** Every reminder due now, once each, at any hour (no quiet hours since 30/11/2026). */
  public async dispatchDue(now = new Date()): Promise<{ checked: number; sent: number; failed: number }> {
    // An archived operator (09/10/2026) is out of the crons: its bookings get no reminder.
    const parkings = await prisma.parking.findMany({
      where: { operator: { archivedAt: null } },
      select: { id: true, timezone: true, reminderSettings: true },
    });
    let checked = 0;
    let sent = 0;
    let failed = 0;
    for (const parking of parkings) {
      const usual = parking.reminderSettings ?? USUAL;
      if (!usual.enabled) continue;
      const today = localDate(now, parking.timezone);
      const rows = await prisma.reservation.findMany({
        where: {
          parkingId: parking.id,
          status: 'upcoming',
          reminderSentAt: null,
          reminderExcludedAt: null,
          arrivalAt: { gt: now, lt: dayBounds(addDays(today, 1), parking.timezone).end },
        },
        select: { id: true, arrivalAt: true, createdAt: true },
      });
      if (!rows.length) continue;
      const rules = await this.rules(parking.id, usual, [addDays(today, -1), today]);
      for (const row of rows) {
        checked += 1;
        const due = reminderDueAt({ ...row, timeZone: parking.timezone, evening: rules.get(eveningOf(row.arrivalAt, parking.timezone))! });
        if (!('at' in due) || now < due.at) continue;
        // 30/11/2026: no quiet hours any more; only an evening missed by the scheduler is skipped on the drop-off day.
        if (!due.early && !due.sameDay && missedEvening(due.at, row.arrivalAt, now, parking.timezone)) continue;
        // An early message that leaves after midnight is read on the drop-off day: worded for the same day.
        const onDropOffDay = localDate(now, parking.timezone) === localDate(row.arrivalAt, parking.timezone);
        const outcome = await this.send(row.id, now, undefined, due.sameDay || (due.early && onDropOffDay));
        if (outcome === 'sent') sent += 1;
        else if (outcome === 'failed') failed += 1;
      }
    }
    return { checked, sent, failed };
  }

  /**
   * 15/11/2026 (« quand c'est réservé le jour même envoi juste après la réservation »): right after a booking is made for
   * today, its message leaves at once instead of waiting for the next 15-minute pass. Never throws.
   */
  public async sendSameDayNow(reservationId: string, now = new Date()): Promise<void> {
    try {
      const row = await prisma.reservation.findUnique({
        where: { id: reservationId },
        select: {
          id: true,
          status: true,
          arrivalAt: true,
          createdAt: true,
          reminderSentAt: true,
          reminderExcludedAt: true,
          parkingId: true,
          parking: { select: { timezone: true, reminderSettings: true, operator: { select: { archivedAt: true } } } },
        },
      });
      if (!row || row.status !== 'upcoming' || row.reminderSentAt || row.reminderExcludedAt || row.parking.operator.archivedAt) return;
      const usual = row.parking.reminderSettings ?? USUAL;
      if (!usual.enabled) return;
      const evening = eveningOf(row.arrivalAt, row.parking.timezone);
      const rules = await this.rules(row.parkingId, usual, [evening]);
      const due = reminderDueAt({ ...row, timeZone: row.parking.timezone, evening: rules.get(evening)! });
      if (!('at' in due) || !(due.sameDay || due.early) || now < due.at) return;
      const onDropOffDay = localDate(now, row.parking.timezone) === localDate(row.arrivalAt, row.parking.timezone);
      await this.send(row.id, now, undefined, Boolean(due.sameDay) || onDropOffDay);
    } catch (error) {
      logger.warn(`[Reminders] Same-day message failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  /**
   * One booking's reminder: claimed first, so it never leaves twice. A failure never fails the caller, but it is
   * reported ('failed'), so that the cron can answer 500 when nothing left at all (08/10/2026: cron-job.org alerts).
   */
  private async send(id: string, now: Date, manual?: { resend: boolean }, sameDay = false): Promise<'sent' | 'failed' | 'taken'> {
    // By hand (30/10/2026), the staff's choice wins over « Ne pas envoyer »; a resend claims a reminder that left at
    // least RESEND_AFTER_MS ago, so that two clicks never send it twice.
    const claim = manual
      ? manual.resend
        ? { reminderSentAt: { lt: new Date(now.getTime() - RESEND_AFTER_MS) } }
        : { reminderSentAt: null }
      : { reminderSentAt: null, reminderExcludedAt: null };
    const { count } = await prisma.reservation.updateMany({
      where: { id, status: 'upcoming', ...claim },
      data: { reminderSentAt: now },
    });
    if (!count) return 'taken';
    const record = await prisma.reservation.findUniqueOrThrow({ where: { id }, include: WITH_LISTING });
    const firstName = greetingName(record);
    const parkingName = record.parking.listing?.title ?? record.parking.name;
    try {
      // 15/11/2026: a valet booking with its parking's valet text gets that text, by SMS alone (from the parking's phone).
      const valet = await this.sms.valetReminderText(record, this.sms.bookingLink(record));
      const sendSms = () =>
        valet !== null
          ? this.sms.sendSmsOnly(record.operatorId, {
              reservationId: record.id,
              kind: 'booking_reminder',
              to: record.customerPhone,
              text: valet,
              whatsapp: null,
            })
          : (async () =>
              this.sms.sendTravellerSms(record.operatorId, {
                reservationId: record.id,
                kind: 'booking_reminder',
                to: record.customerPhone,
                text: await this.sms.reminderText(record, this.sms.bookingLink(record)),
                whatsapp: await this.sms.reminderWhatsapp(record, this.sms.bookingLink(record)),
              }))();
      // A resend is the SMS alone: the mail and the push already left with the first one.
      if (manual?.resend) {
        const outcome = await sendSms();
        return outcome === 'failed' ? 'failed' : 'sent';
      }
      // 15/11/2026: booked for today, the SMS alone, worded for the same day (« À tout à l'heure »): the mail and the
      // push say « À demain ».
      if (sameDay) {
        const outcome = await this.sms.sendTravellerSms(record.operatorId, {
          reservationId: record.id,
          kind: 'booking_reminder',
          to: record.customerPhone,
          text: sameDayWording(await this.sms.reminderText(record, this.sms.bookingLink(record))),
          whatsapp: null,
        });
        return outcome === 'failed' ? 'failed' : 'sent';
      }
      if (record.parking.listing) await this.notifications.bookingReminder(toPublicBooking(record, now), this.sms.bookingLink(record));
      await sendSms();
      await this.push.notifyTravellers(
        [record.id],
        {
          title: `À demain, ${firstName} !`,
          body: `Dépôt prévu ${localDateTime(record.arrivalAt, record.parking.timezone).slice(11)} à ${parkingName}.`,
        },
        { data: { type: 'booking', event: 'reminder', reservationId: record.id }, collapseId: `reminder-${record.id}` },
      );
    } catch (error) {
      logger.warn(`[Reminders] Reminder for ${record.reference} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      return 'failed';
    }
    return 'sent';
  }

  /** "Envoyer maintenant": the evening's bookings not reminded yet, whatever its time or pause. */
  public async sendEveningNow(actor: AuthenticatedStaff, parkingId: string, date: string, now = new Date()): Promise<ReminderBoard> {
    const parking = await this.parkingOf(actor, parkingId);
    const today = localDate(now, parking.timezone);
    if (date !== today && date !== addDays(today, -1))
      throw new HttpException(httpStatus.CONFLICT, 'Only tonight can be sent now', 'reminder_not_tonight');
    const rows = await prisma.reservation.findMany({
      where: {
        parkingId,
        status: 'upcoming',
        reminderSentAt: null,
        reminderExcludedAt: null,
        arrivalAt: { gt: now, ...this.departures(addDays(date, 1), parking.timezone) },
      },
      select: { id: true },
    });
    let sent = 0;
    for (const row of rows) if (await this.send(row.id, now)) sent += 1;
    logger.info(`[Reminders] ${sent} reminders sent now for parking ${parkingId}, evening ${date}`);
    return this.board(actor, parkingId, date, now);
  }

  /**
   * 15/12/2026 (« pouvoir renvoyer un sms non remis », « Par ligne + tous »): « Renvoyer les N non remis » sends again
   * the SMS of every departure of the evening whose day-before SMS failed or was not delivered (the SMS alone, as a
   * resend from the booking's page; same 10-minute guard).
   */
  public async resendFailed(actor: AuthenticatedStaff, parkingId: string, date: string, now = new Date()): Promise<ReminderBoard> {
    const before = await this.board(actor, parkingId, date, now);
    const ids = before.evening.rows.filter(row => row.canResend).map(row => row.reservationId);
    let sent = 0;
    let failed = 0;
    for (const id of ids) {
      const outcome = await this.send(id, now, { resend: true });
      if (outcome === 'taken') continue;
      if (outcome === 'sent') sent += 1;
      else failed += 1;
      await this.audit.record(actor, {
        action: 'sms.reminder_sent',
        entityType: 'reservation',
        entityId: id,
        details: { resend: true, bulk: true, failed: outcome === 'failed' },
      });
    }
    logger.info(`[Reminders] ${sent} undelivered reminders sent again (${failed} failed) for parking ${parkingId}, evening ${date}`);
    return this.board(actor, parkingId, date, now);
  }

  // ---- One booking (30/10/2026, « pouvoir envoyer un SMS de la veille à une réservation donnée ») -------------

  /** GET /internal/reservations/:id/reminder: its day-before SMS (planned, sent, why not) and whether it can leave now. */
  public async forReservation(actor: AuthenticatedStaff, reservationId: string, now = new Date()): Promise<BookingReminder> {
    const r = await this.reservationOf(actor, reservationId);
    const tz = r.parking.timezone;
    const [usualRow, sms, outbox, whatsapp, deliveries] = await Promise.all([
      prisma.reminderSettings.findUnique({ where: { parkingId: r.parkingId } }),
      prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId }, select: { mode: true } }),
      this.latestOutbox([r.id]),
      this.sms.whatsapp.config().reminderByWhatsapp && this.sms.whatsapp.enabledFor(actor.operatorId),
      this.deliveries([r.id], tz),
    ]);
    const usual = usualRow ?? USUAL;
    const evening = eveningOf(r.arrivalAt, tz);
    const rules = await this.rules(r.parkingId, usual, [evening]);
    const mode = sms?.mode ?? 'none';
    const { status, at } = this.statusOf(r, {
      usual,
      rule: rules.get(evening)!,
      mode,
      outbox: outbox.get(r.id) ?? null,
      delivery: deliveries.get(r.id) ?? null,
      now,
      tz,
    });
    const refusal = this.sendRefusal(r, mode, now);
    return {
      status,
      at: at ? localDateTime(at, tz) : null,
      sentAt: r.reminderSentAt ? localDateTime(r.reminderSentAt, tz) : null,
      resend: !!r.reminderSentAt,
      canSend: !refusal,
      refusal,
      // A valet booking's text (the parking's, else Plazo's generic one) leaves by SMS alone.
      whatsapp: whatsapp && r.handover !== 'valet',
      delivery: deliveries.get(r.id) ?? null,
      excludedReason: status === 'excluded' && awaitsImportedTime(r) ? 'import_time' : null,
      timezone: tz,
    };
  }

  /** POST /internal/reservations/:id/reminder/send: the reminder now, or again (`resend`, the SMS alone). */
  public async sendOne(actor: AuthenticatedStaff, reservationId: string, now = new Date()): Promise<BookingReminder> {
    const r = await this.reservationOf(actor, reservationId);
    const sms = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId }, select: { mode: true } });
    const refusal = this.sendRefusal(r, sms?.mode ?? 'none', now);
    if (refusal) throw new HttpException(httpStatus.CONFLICT, `The reminder cannot leave now (${refusal})`, refusal);
    const resend = !!r.reminderSentAt;
    const outcome = await this.send(r.id, now, { resend });
    if (outcome === 'taken') throw new HttpException(httpStatus.CONFLICT, 'The reminder just left', 'reminder_too_soon');
    await this.audit.record(actor, {
      action: 'sms.reminder_sent',
      entityType: 'reservation',
      entityId: r.id,
      details: { resend, failed: outcome === 'failed' },
    });
    logger.info(`[Reminders] Reminder ${resend ? 'sent again' : 'sent'} by hand for ${r.reference} (${outcome})`);
    return this.forReservation(actor, reservationId, now);
  }

  private async reservationOf(actor: AuthenticatedStaff, reservationId: string) {
    const r = await prisma.reservation.findFirst({
      where: { id: reservationId, operatorId: actor.operatorId },
      include: { parking: { select: { timezone: true } } },
    });
    if (!r) throw new HttpException(httpStatus.NOT_FOUND, 'Reservation not found', 'not_found');
    return r;
  }

  /** Why the reminder cannot leave by hand now, or null. */
  private sendRefusal(
    r: { status: string; arrivalAt: Date; customerPhone: string; reminderSentAt: Date | null },
    mode: SmsMode,
    now: Date,
  ): ManualReminderRefusal | null {
    if (r.status !== 'upcoming' || r.arrivalAt <= now) return 'reminder_not_upcoming';
    if (!smsRecipient(r.customerPhone)) return 'reminder_no_mobile';
    if (mode === 'none') return 'reminder_no_channel';
    // 31/10/2026 (« enlève les plages d'envoi des SMS pour que je puisse en envoyer quand je veux »): a send by hand
    // leaves at any hour; only the automatic sends keep the quiet hours (dispatchDue).
    if (r.reminderSentAt && now.getTime() - r.reminderSentAt.getTime() < RESEND_AFTER_MS) return 'reminder_too_soon';
    return null;
  }

  // ---- The pro space --------------------------------------------------------------------------

  public async board(actor: AuthenticatedStaff, parkingId: string, eveningDate?: string, now = new Date()): Promise<ReminderBoard> {
    const parking = await this.parkingOf(actor, parkingId);
    const tz = parking.timezone;
    const today = localDate(now, tz);
    const first = addDays(today, -BOARD_EVENINGS_BEFORE);
    const dates = Array.from({ length: BOARD_EVENINGS_BEFORE + 1 + BOARD_EVENINGS_AFTER }, (_, i) => addDays(first, i));
    const selected = eveningDate ?? today;
    if (!dates.includes(selected)) dates.push(selected);

    const [usualRow, sms] = await Promise.all([
      prisma.reminderSettings.findUnique({ where: { parkingId } }),
      prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId }, select: { mode: true } }),
    ]);
    const usual = usualRow ?? USUAL;
    const rules = await this.rules(parkingId, usual, dates);
    const mode = sms?.mode ?? 'none';
    const reservations = await prisma.reservation.findMany({
      where: {
        parkingId,
        status: { notIn: [...HIDDEN_STATUSES] },
        OR: [...new Set(dates)].map(date => ({ arrivalAt: this.departures(addDays(date, 1), tz) })),
      },
      orderBy: { arrivalAt: 'asc' },
    });
    const outbox = await this.latestOutbox(reservations.map(r => r.id));
    const deliveries = await this.deliveries(
      reservations.map(r => r.id),
      tz,
    );
    const excluders = await this.firstNames(reservations.map(r => r.reminderExcludedById).filter((id): id is string => !!id));

    const rowsByEvening = new Map<string, ReminderRow[]>();
    for (const r of reservations) {
      const date = eveningOf(r.arrivalAt, tz);
      const { status, at } = this.statusOf(r, {
        usual,
        rule: rules.get(date)!,
        mode,
        outbox: outbox.get(r.id) ?? null,
        delivery: deliveries.get(r.id) ?? null,
        now,
        tz,
      });
      const row: ReminderRow = {
        reservationId: r.id,
        reference: r.reference,
        arrivalAt: localDateTime(r.arrivalAt, tz),
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        channel: r.channel,
        channelDetail: r.channelDetail,
        status,
        at: at ? localDateTime(at, tz) : null,
        excludedBy: r.reminderExcludedById ? (excluders.get(r.reminderExcludedById) ?? null) : null,
        excludedReason: status === 'excluded' && awaitsImportedTime(r) ? 'import_time' : null,
        delivery: deliveries.get(r.id) ?? null,
        valet: r.handover === 'valet',
        canResend: status === 'failed' && !this.sendRefusal(r, mode, now),
      };
      rowsByEvening.set(date, [...(rowsByEvening.get(date) ?? []), row]);
    }
    const eveningView = (date: string): EveningView => {
      const rule = rules.get(date)!;
      const rows = rowsByEvening.get(date) ?? [];
      const count = (...statuses: ReminderRowStatus[]) => rows.filter(row => statuses.includes(row.status)).length;
      const pendingNow = reservations.some(
        r => eveningOf(r.arrivalAt, tz) === date && r.status === 'upcoming' && !r.reminderSentAt && !r.reminderExcludedAt && r.arrivalAt > now,
      );
      return {
        date,
        departuresDate: addDays(date, 1),
        when: date < today ? 'past' : date === today ? 'tonight' : 'future',
        sendTime: rule.sendTime,
        timeChanged: rule.sendTime !== usual.sendTime,
        paused: rule.paused,
        canSendNow: (date === today || date === addDays(today, -1)) && pendingNow,
        counts: {
          departures: rows.length,
          planned: count('planned'),
          sent: count('sent'),
          waiting: count('waiting'),
          failed: count('failed'),
          resendable: rows.filter(row => row.canResend).length,
          withoutSms: rows.length - count('planned', 'sent', 'waiting', 'failed'),
          confirmed: rows.filter(row => row.status === 'sent' && row.delivery?.proof?.level === 'confirmed').length,
          unconfirmed: rows.filter(row => row.status === 'sent' && row.delivery?.proof?.level !== 'confirmed').length,
        },
      };
    };

    const context = templateContextOf(PRODUCT_NAME, { ...parking, listing: parking.listing }, mode === 'gateway');
    const defaults = { template: defaultTemplate(context), short: shortTemplate(context) };
    const linkAvailable = !!SECRET_KEY && !!parking.listing && !!this.notifications.appLinkUrl({ id: 'x', reference: 'R', manageTokenVersion: 0 });
    const selectedRows = rowsByEvening.get(selected) ?? [];
    const example = selectedRows.find(row => row.status === 'planned') ?? null;
    const exampleRecord = example ? reservations.find(r => r.id === example.reservationId)! : null;
    const sampleSource = exampleRecord ?? {
      customerName: 'Camille Martin',
      customerFirstName: 'Camille',
      customerLastName: 'Martin',
      arrivalAt: new Date(`${addDays(selected, 1)}T08:30:00Z`),
      plate: 'AB-123-CD',
      reference: 'R7KQ2M',
    };
    // 11/11/2026 (« le lien n'est pas bon dans le test ») : the example's link is the real link of the evening's departure
    // (it opens its booking), else the site's « Ma réservation » page; never a made-up code that leads nowhere.
    const sampleLink = !linkAvailable
      ? null
      : ((exampleRecord ? this.notifications.appLinkUrl(exampleRecord) : null) ??
        `${this.notifications.settings.publicSiteUrl.replace(/\/+$/, '')}/ma-reservation`);
    // The example's 08:30 is written in UTC so that it reads 08:30 whatever the parking's zone.
    const parkingValues = (await loadParkingValues(parkingId)) ?? undefined;
    const sampleValues = exampleRecord
      ? valuesOf(exampleRecord, tz, sampleLink, parkingValues)
      : valuesOf(
          { ...sampleSource, returnAt: new Date(`${addDays(selected, 8)}T18:00:00Z`), returnFlight: 'TO 3627' },
          'UTC',
          sampleLink,
          parkingValues,
        );
    const updatedBy = usualRow?.updatedById ? ((await this.firstNames([usualRow.updatedById])).get(usualRow.updatedById) ?? null) : null;

    return {
      parkingId,
      today,
      settings: {
        enabled: usual.enabled,
        sendTime: usual.sendTime,
        template: usual.template ?? defaults.template,
        custom: usual.template !== null,
        updatedAt: usualRow ? usualRow.updatedAt.toISOString() : null,
        updatedBy,
      },
      defaults,
      valet: {
        template: usual.valetTemplate,
        // 25/11/2026: Plazo's generic valet text, sent as long as the parking has not written its own.
        suggested: await this.sms.valetDefault(parking.operatorId, parkingId, parkingValues ?? null),
        updatedAt: usualRow?.valetTemplate ? usualRow.updatedAt.toISOString() : null,
      },
      sendTimes: SEND_TIMES,
      variables: TEMPLATE_VARIABLES,
      channel: { mode, repliesReachParking: mode === 'gateway' },
      linkAvailable,
      evenings: dates.slice(0, BOARD_EVENINGS_BEFORE + 1 + BOARD_EVENINGS_AFTER).map(eveningView),
      evening: { ...eveningView(selected), rows: selectedRows },
      sample: { customerName: sampleSource.customerName, values: sampleValues },
      can: { edit: can(actor.role, 'parking:manage'), manage: can(actor.role, 'reservations:manage') },
      phone: mode === 'gateway' ? await this.phone.now(actor.operatorId, tz, now) : null,
      metaSilent: metaSilent(
        await prisma.whatsappMessage.findMany({
          where: { operatorId: actor.operatorId, createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
          select: { status: true, waMessageId: true, errorCode: true, createdAt: true },
        }),
        now,
      ),
      meta: (await this.sms.usesMetaReminder(actor.operatorId)) ? await this.sms.metaReminder() : null,
      // 15/11/2026: false: the day-before message leaves by SMS only.
      whatsapp: this.sms.whatsapp.config().reminderByWhatsapp,
    };
  }

  public async updateSettings(actor: AuthenticatedStaff, parkingId: string, input: UpdateReminderSettingsInput): Promise<ReminderBoard> {
    const parking = await this.parkingOf(actor, parkingId);
    const data: Partial<Usual> = {};
    if (input.enabled !== undefined) data.enabled = input.enabled;
    if (input.sendTime !== undefined) data.sendTime = input.sendTime;
    if (input.template !== undefined) {
      const template = input.template?.trim() ?? '';
      if (template && unknownVariables(template).length) throw new ValidationException({ template: 'unknown_variable' });
      const sms = await prisma.operatorSmsSettings.findUnique({ where: { operatorId: actor.operatorId }, select: { mode: true } });
      const plazoText = defaultTemplate(templateContextOf(PRODUCT_NAME, parking, sms?.mode === 'gateway'));
      // Plazo's text, or nothing: back to Plazo's (it follows the parking's details).
      data.template = !template || template === plazoText ? null : template;
    }
    if (input.valetTemplate !== undefined) {
      const valet = input.valetTemplate?.trim() ?? '';
      if (valet && unknownVariables(valet).length) throw new ValidationException({ valetTemplate: 'unknown_variable' });
      data.valetTemplate = valet || null;
    }
    await prisma.reminderSettings.upsert({
      where: { parkingId },
      create: { parkingId, ...data, updatedById: actor.id },
      update: { ...data, updatedById: actor.id },
    });
    return this.board(actor, parkingId);
  }

  public async updateEvening(actor: AuthenticatedStaff, parkingId: string, date: string, input: UpdateEveningInput, now = new Date()) {
    const parking = await this.parkingOf(actor, parkingId);
    const today = localDate(now, parking.timezone);
    if (date < today || date > addDays(today, EVENING_HORIZON_DAYS)) throw new ValidationException({ date: 'out_of_range' });
    const usual = (await prisma.reminderSettings.findUnique({ where: { parkingId } })) ?? USUAL;
    const current = await prisma.reminderEvening.findUnique({ where: { parkingId_date: { parkingId, date } } });
    const sendTime = input.sendTime !== undefined ? input.sendTime : (current?.sendTime ?? null);
    const paused = input.paused ?? current?.paused ?? false;
    const differs = (sendTime !== null && sendTime !== usual.sendTime) || paused;
    if (!differs) await prisma.reminderEvening.deleteMany({ where: { parkingId, date } });
    else {
      const data = { sendTime: sendTime === usual.sendTime ? null : sendTime, paused, updatedById: actor.id };
      await prisma.reminderEvening.upsert({ where: { parkingId_date: { parkingId, date } }, create: { parkingId, date, ...data }, update: data });
    }
    return this.board(actor, parkingId, date, now);
  }

  /** "Ne pas envoyer" / "Rétablir" on one booking, before its reminder left. */
  public async setExcluded(actor: AuthenticatedStaff, reservationId: string, excluded: boolean): Promise<{ excluded: boolean }> {
    const reservation = await prisma.reservation.findFirst({ where: { id: reservationId, operatorId: actor.operatorId } });
    if (!reservation) throw new HttpException(httpStatus.NOT_FOUND, 'Reservation not found', 'not_found');
    if (reservation.reminderSentAt) throw new HttpException(httpStatus.CONFLICT, 'The reminder already left', 'reminder_already_sent');
    await prisma.reservation.update({
      where: { id: reservationId },
      data: excluded ? { reminderExcludedAt: new Date(), reminderExcludedById: actor.id } : { reminderExcludedAt: null, reminderExcludedById: null },
    });
    return { excluded };
  }

  /** 15/11/2026: the valet text (being written, else saved, else suggested), by SMS alone, as a valet booking gets it. */
  private async sendValetTest(
    actor: AuthenticatedStaff,
    board: ReminderBoard,
    input: { to?: string; template?: string },
  ): Promise<{ outcome: SendOutcome; to: string }> {
    const template = input.template?.trim() || board.valet.template || board.valet.suggested;
    if (unknownVariables(template).length) throw new ValidationException({ template: 'unknown_variable' });
    const to = smsRecipient(input.to ?? actor.phone ?? '');
    if (!to) throw new ValidationException({ to: input.to ? 'invalid_phone' : 'required' });
    if (board.channel.mode === 'none') throw new HttpException(httpStatus.CONFLICT, 'SMS not configured', 'sms_not_configured');
    const outcome = await this.sms.sendSmsOnly(actor.operatorId, {
      reservationId: null,
      kind: 'reminder_test',
      to,
      text: renderTemplate(template, board.sample.values),
      whatsapp: null,
    });
    if (outcome === 'failed') throw new HttpException(httpStatus.BAD_GATEWAY, 'Test SMS failed', 'sms_gateway_error');
    return { outcome, to };
  }

  /** "M'envoyer un test": the text (saved, or being written) with the preview's values, to the staff member's phone. */
  public async sendTest(
    actor: AuthenticatedStaff,
    parkingId: string,
    input: { to?: string; template?: string; channel?: 'whatsapp' | 'sms'; valet?: boolean },
  ): Promise<{ outcome: SendOutcome; to: string }> {
    const board = await this.board(actor, parkingId);
    if (input.valet) return this.sendValetTest(actor, board, input);
    const template = input.template?.trim() || board.settings.template;
    if (!board.meta && unknownVariables(template).length) throw new ValidationException({ template: 'unknown_variable' });
    const to = smsRecipient(input.to ?? actor.phone ?? '');
    if (!to) throw new ValidationException({ to: input.to ? 'invalid_phone' : 'required' });
    if (board.channel.mode === 'none') throw new HttpException(httpStatus.CONFLICT, 'SMS not configured', 'sms_not_configured');
    const sms = {
      reservationId: null,
      kind: 'reminder_test' as const,
      to,
      text: withConditions(
        board.meta ? renderMetaReminder(board.sample.values, board.meta.text) : renderTemplate(template, board.sample.values),
        board.sample.values.conditions,
      ),
    };
    // 14/11/2026 (« Pouvoir envoyer le test du message de la veille par sms »): the SMS fallback alone, as a traveller would get it.
    const outcome =
      input.channel === 'sms' || !this.sms.whatsapp.config().reminderByWhatsapp
        ? await this.sms.sendSmsOnly(actor.operatorId, { ...sms, whatsapp: null })
        : await this.sms.sendTravellerSms(actor.operatorId, {
            ...sms,
            whatsapp: board.meta ? await this.sms.reminderTestWhatsapp(parkingId, board.sample.values) : null,
          });
    if (outcome === 'failed') throw new HttpException(httpStatus.BAD_GATEWAY, 'Test SMS failed', 'sms_gateway_error');
    return { outcome, to };
  }

  // ---- Helpers --------------------------------------------------------------------------------

  /** The rule of each evening: the usual time, unless the evening was moved or paused. */
  private async rules(parkingId: string, usual: Usual, dates: string[]): Promise<Map<string, EveningRule>> {
    const evenings = await prisma.reminderEvening.findMany({ where: { parkingId, date: { in: dates } } });
    const byDate = new Map(evenings.map(e => [e.date, e]));
    return new Map(
      dates.map(date => {
        const evening = byDate.get(date);
        return [date, { sendTime: evening?.sendTime ?? usual.sendTime, paused: evening?.paused ?? false }];
      }),
    );
  }

  private statusOf(
    r: { status: string; customerPhone: string; arrivalAt: Date; createdAt: Date; reminderSentAt: Date | null; reminderExcludedAt: Date | null },
    ctx: {
      usual: Usual;
      rule: EveningRule;
      mode: SmsMode;
      outbox: SmsOutbox | null;
      delivery?: ReminderDelivery | null;
      now: Date;
      tz: string;
    },
  ): { status: ReminderRowStatus; at: Date | null } {
    const phoneIssue = (): ReminderRowStatus | null => {
      if (smsRecipient(r.customerPhone)) return null;
      const digits = r.customerPhone.replace(/[\s.()-]/g, '');
      return /^(\+|00)(?!33)/.test(digits) ? 'foreign' : 'no_mobile';
    };
    if (r.reminderSentAt) {
      const row = ctx.outbox;
      // 11/11/2026 (direction A): what is really known decides; « failed » only when every channel failed.
      const proof = ctx.delivery?.proof;
      if (proof) {
        if (proof.level === 'failed') return { status: 'failed', at: r.reminderSentAt };
        if (proof.level === 'pending') return { status: 'waiting', at: r.reminderSentAt };
        return { status: 'sent', at: r.reminderSentAt };
      }
      // 11/11/2026 (« Non envoyé » next to « WhatsApp »): a day-before message that left by WhatsApp has no SMS row; it is
      // sent once Meta took it, waiting while its SMS fallback may still leave.
      if (!row && ctx.delivery?.by === 'whatsapp') {
        return { status: ctx.delivery.status === 'failed' ? 'waiting' : 'sent', at: r.reminderSentAt };
      }
      if (row) {
        if (row.status === 'sent' || row.status === 'delivered') return { status: 'sent', at: r.reminderSentAt };
        if (row.status === 'abandoned') return { status: 'failed', at: r.reminderSentAt };
        if (row.status === 'failed' && (row.provider !== 'gateway' || ctx.now.getTime() - row.createdAt.getTime() > SMS_RETRY_WINDOW_MS))
          return { status: 'failed', at: r.reminderSentAt };
        return { status: 'waiting', at: r.reminderSentAt };
      }
      return { status: phoneIssue() ?? (ctx.mode === 'none' ? 'no_channel' : 'not_sent'), at: null };
    }
    if (r.reminderExcludedAt) return { status: 'excluded', at: null };
    const issue = phoneIssue();
    if (issue) return { status: issue, at: null };
    if (ctx.mode === 'none') return { status: 'no_channel', at: null };
    if (!ctx.usual.enabled) return { status: 'disabled', at: null };
    const due = reminderDueAt({ arrivalAt: r.arrivalAt, createdAt: r.createdAt, timeZone: ctx.tz, evening: ctx.rule });
    if ('reason' in due) return { status: due.reason, at: null };
    if (r.status !== 'upcoming' || r.arrivalAt <= ctx.now || (!due.early && missedEvening(due.at, r.arrivalAt, ctx.now, ctx.tz)))
      return { status: 'not_sent', at: null };
    return { status: 'planned', at: due.at };
  }

  /** The channel of each booking's last day-before message (WhatsApp, or the SMS in its place), from the 30-day logs. */
  private async deliveries(reservationIds: string[], tz: string): Promise<Map<string, ReminderDelivery>> {
    if (!reservationIds.length) return new Map();
    const where = { reservationId: { in: reservationIds }, kind: 'booking_reminder' };
    const [whatsapp, sms] = await Promise.all([
      prisma.whatsappMessage.findMany({
        where,
        select: { id: true, reservationId: true, kind: true, status: true, waMessageId: true, errorCode: true, createdAt: true, updatedAt: true },
      }),
      prisma.smsOutbox.findMany({
        where,
        select: { id: true, reservationId: true, kind: true, status: true, createdAt: true, updatedAt: true },
      }),
    ]);
    const out = new Map<string, ReminderDelivery>();
    for (const id of reservationIds) {
      const [last] = travellerMessages(
        whatsapp.filter(w => w.reservationId === id),
        sms.filter(m => m.reservationId === id),
      );
      if (!last) continue;
      out.set(id, {
        by: last.channel,
        status: last.status,
        statusAt: last.statusAt ? localDateTime(new Date(last.statusAt), tz) : null,
        whatsappFallback: last.whatsappFallback,
        proof: proofView(
          proofOf(
            whatsapp.filter(w => w.reservationId === id),
            sms.filter(m => m.reservationId === id),
          ),
          tz,
        ),
      });
    }
    return out;
  }

  private async latestOutbox(reservationIds: string[]): Promise<Map<string, SmsOutbox>> {
    if (!reservationIds.length) return new Map();
    const rows = await prisma.smsOutbox.findMany({
      where: { reservationId: { in: reservationIds }, kind: 'booking_reminder' },
      orderBy: { createdAt: 'desc' },
    });
    const latest = new Map<string, SmsOutbox>();
    for (const row of rows) if (row.reservationId && !latest.has(row.reservationId)) latest.set(row.reservationId, row);
    return latest;
  }

  private async firstNames(staffIds: string[]): Promise<Map<string, string>> {
    if (!staffIds.length) return new Map();
    const staff = await prisma.staff.findMany({ where: { id: { in: [...new Set(staffIds)] } }, select: { id: true, firstName: true, name: true } });
    return new Map(staff.map(s => [s.id, s.firstName || s.name.split(' ')[0]]));
  }

  /** The drop-offs of a local day, as a Prisma range. */
  private departures(day: string, timeZone: string) {
    const { start, end } = dayBounds(day, timeZone);
    return { gte: start, lt: end };
  }

  private async parkingOf(actor: AuthenticatedStaff, parkingId: string) {
    const parking = await prisma.parking.findFirst({
      where: { id: parkingId, operatorId: actor.operatorId },
      include: { listing: { select: { title: true, contactPhone: true, shuttleMinutes: true, airport: { select: { code: true } } } } },
    });
    if (!parking) throw new HttpException(httpStatus.NOT_FOUND, 'Parking not found', 'not_found');
    return parking;
  }
}

/** The proof with local times, for the page and the booking. */
function proofView(proof: MessageProof | null, tz: string): ReminderProof | null {
  if (!proof) return null;
  const local = (d: Date | null) => (d ? localDateTime(d, tz) : null);
  return {
    level: proof.level,
    whatsapp: proof.whatsapp ? { state: proof.whatsapp.state, at: local(proof.whatsapp.at)!, statusAt: local(proof.whatsapp.statusAt) } : null,
    sms: proof.sms ? { state: proof.sms.state, at: local(proof.sms.at)!, statusAt: local(proof.sms.statusAt) } : null,
  };
}
