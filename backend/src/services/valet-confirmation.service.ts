import { Container, Service } from 'typedi';
import { valetConfirmationSms } from '@/domain/booking-messages';
import { WITH_LISTING } from '@/domain/booking-view';
import { smsRecipient } from '@/domain/phone';
import { localDateTime } from '@/domain/time';
import { valetMeetingPointOf } from '@/domain/valet';
import prisma from '@/database';
import { logger } from '@/utils/logger';
import { loadParkingValues } from './parking-values';
import { SmsService } from './sms.service';

/** At most so many confirmations per 15-minute pass. */
const PER_PASS = 40;

export type ValetConfirmationOutcome = 'sent' | 'skipped' | 'taken';

/**
 * 22/12/2026 (« Il faut un sms de confirmation pour les réservations de voiturier »): a valet booking typed by the team,
 * imported (mail or file) or moved from the shuttle to the valet gets one confirmation SMS, by SMS alone through the
 * parking's channel (its phone, else Brevo), like the valet day-before message. Not when the drop-off is past, nor when
 * the day-before message already left (booked for today or after the evening's hour: it would make two SMS at once).
 */
@Service()
export class ValetConfirmationService {
  private get sms(): SmsService {
    return Container.get(SmsService);
  }

  /** One booking's confirmation, claimed first so it never leaves twice. Never throws: it never fails its caller. */
  public async sendOnce(id: string, now = new Date()): Promise<ValetConfirmationOutcome> {
    try {
      const booking = await prisma.reservation.findUnique({ where: { id }, include: WITH_LISTING });
      if (!booking || booking.handover !== 'valet' || booking.valetConfirmedAt) return 'skipped';
      if (booking.status !== 'upcoming' || booking.anonymizedAt || booking.arrivalAt <= now) return 'skipped';
      const { count } = await prisma.reservation.updateMany({ where: { id, valetConfirmedAt: null }, data: { valetConfirmedAt: now } });
      if (!count) return 'taken';
      // The day-before message went (or is going) already: one SMS is enough.
      if (booking.reminderSentAt || !smsRecipient(booking.customerPhone)) return 'skipped';
      const tz = booking.parking.timezone;
      const values = await loadParkingValues(booking.parkingId, booking.stopId);
      const text = valetConfirmationSms({
        parkingName: values?.name || booking.parking.listing?.title || booking.parking.name,
        firstName: booking.customerFirstName,
        arrival: localDateTime(booking.arrivalAt, tz),
        returnAt: localDateTime(booking.returnAt, tz),
        meetingPoint: valetMeetingPointOf(booking.parking, booking.parking.listing?.airport.code ?? null),
        link: this.sms.bookingLink(booking),
      });
      const outcome = await this.sms.sendSmsOnly(booking.operatorId, {
        reservationId: booking.id,
        kind: 'valet_confirmed',
        to: booking.customerPhone,
        text,
      });
      return outcome === 'sent' || outcome === 'queued' ? 'sent' : 'skipped';
    } catch (error) {
      logger.warn(`[Valet] Confirmation SMS failed for reservation ${id}: ${error instanceof Error ? error.message : 'unknown error'}`);
      return 'skipped';
    }
  }

  /** The 15-minute pass: the valet bookings no creation path confirmed (a file import, a missed call). */
  public async run(now = new Date()): Promise<{ sent: number; skipped: number }> {
    const due = await prisma.reservation.findMany({
      where: {
        handover: 'valet',
        status: 'upcoming',
        valetConfirmedAt: null,
        anonymizedAt: null,
        arrivalAt: { gt: now },
        operator: { archivedAt: null },
      },
      orderBy: { createdAt: 'asc' },
      take: PER_PASS,
      select: { id: true },
    });
    const result = { sent: 0, skipped: 0 };
    for (const { id } of due) {
      if ((await this.sendOnce(id, now)) === 'sent') result.sent += 1;
      else result.skipped += 1;
    }
    return result;
  }
}
