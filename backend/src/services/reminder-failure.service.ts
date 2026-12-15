import { Container, Service } from 'typedi';
import prisma from '@/database';
import { namesOfCustomer } from '@/domain/customer-name';
import { FAILURE_ALERT_WINDOW_MS, FailedReminder, reminderFailureAlert, shortTravellerName } from '@/domain/reminder-failure';
import { localDateTime } from '@/domain/time';
import { logger } from '@/utils/logger';
import { PushService } from './push.service';

/**
 * 15/12/2026: the day-before SMS that did not leave are told to the managers (push, browser, bell), once per SMS, by the
 * 15-minute pass of remind-tomorrow. A failure is final when Brevo refused it (no retry) or when the parking's phone
 * gave up on it (`abandoned`: 2 hours without leaving, or refused by the network); a gateway SMS still `failed` is
 * retried and waits. Only for a booking still expected whose drop-off has not passed.
 */
@Service()
export class ReminderFailureService {
  public push = Container.get(PushService);

  public async run(now = new Date()): Promise<{ alerted: number; operators: number }> {
    const rows = await prisma.smsOutbox.findMany({
      where: {
        kind: 'booking_reminder',
        failureAlertedAt: null,
        createdAt: { gte: new Date(now.getTime() - FAILURE_ALERT_WINDOW_MS) },
        OR: [{ status: 'abandoned' }, { status: 'failed', provider: 'brevo' }],
        operator: { status: 'active', suspendedAt: null, archivedAt: null, prospectDemo: false, isDemo: false },
      },
      select: {
        id: true,
        operatorId: true,
        reservation: {
          select: {
            id: true,
            status: true,
            arrivalAt: true,
            customerName: true,
            customerFirstName: true,
            customerLastName: true,
            parking: { select: { timezone: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const byOperator = new Map<string, typeof rows>();
    for (const row of rows) byOperator.set(row.operatorId, [...(byOperator.get(row.operatorId) ?? []), row]);

    let alerted = 0;
    let operators = 0;
    for (const [operatorId, list] of byOperator) {
      // Each SMS considered once, told or not (a passed drop-off is never told later).
      const ids = list.map(row => row.id);
      const { count } = await prisma.smsOutbox.updateMany({ where: { id: { in: ids }, failureAlertedAt: null }, data: { failureAlertedAt: now } });
      if (!count) continue;
      const due = list.filter(row => row.reservation && row.reservation.status === 'upcoming' && row.reservation.arrivalAt > now);
      if (!due.length) continue;
      // One line per booking (a resent SMS that failed again is one booking).
      const seen = new Set<string>();
      const failed: (FailedReminder & { reservationId: string })[] = [];
      for (const row of due) {
        const booking = row.reservation!;
        if (seen.has(booking.id)) continue;
        seen.add(booking.id);
        const { firstName, lastName } = namesOfCustomer(booking);
        failed.push({
          reservationId: booking.id,
          name: shortTravellerName(firstName, lastName),
          arrival: localDateTime(booking.arrivalAt, booking.parking?.timezone ?? 'Europe/Paris').slice(11, 16),
        });
      }
      failed.sort((a, b) => a.arrival.localeCompare(b.arrival));
      await this.push.notifyStaff(operatorId, 'team', reminderFailureAlert(failed), {
        data: { type: 'sms_reminder', event: 'failed', ...(failed.length === 1 ? { reservationId: failed[0].reservationId } : {}) },
        collapseId: `sms-reminder-failed-${operatorId}`,
        ttl: 12 * 3600,
      });
      alerted += failed.length;
      operators += 1;
    }
    if (alerted) logger.warn(`[SMS] ${alerted} failed day-before SMS told to ${operators} operator(s)`);
    return { alerted, operators };
  }
}
