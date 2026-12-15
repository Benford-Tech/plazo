import { Container } from 'typedi';
import prisma from '@/database';
import { reminderFailureAlert, shortTravellerName } from '@/domain/reminder-failure';
import { notificationTarget } from '@/domain/staff-notifications';
import { PushService } from '@/services/push.service';
import { ReminderFailureService } from '@/services/reminder-failure.service';
import { resetDatabase, setupOperator } from './utils/helpers';

/**
 * 15/12/2026 (« alerter l'équipe lors d'une erreur d'envoi de SMS de la veille »): a day-before SMS that did not leave is
 * told to the managers once. Fictional data only.
 */

beforeEach(() => resetDatabase());
afterEach(() => jest.restoreAllMocks());
afterAll(() => prisma.$disconnect());

const HOUR = 3_600_000;

async function booking(op: Awaited<ReturnType<typeof setupOperator>>, ref: string, over: Record<string, unknown> = {}) {
  return prisma.reservation.create({
    data: {
      operatorId: op.operator.id,
      parkingId: op.parking.id,
      reference: ref,
      channel: 'phone',
      customerName: 'Camille Exemple',
      customerFirstName: 'Camille',
      customerLastName: 'Exemple',
      customerPhone: '06 12 34 56 78',
      plate: '',
      plateKey: '',
      arrivalAt: new Date(Date.now() + 14 * HOUR),
      returnAt: new Date(Date.now() + 100 * HOUR),
      passengers: 1,
      status: 'upcoming',
      ...over,
    } as never,
  });
}

const outbox = (operatorId: string, reservationId: string, over: Record<string, unknown>) =>
  prisma.smsOutbox.create({
    data: { operatorId, reservationId, kind: 'booking_reminder', to: '+33612345678', bodyHash: 'x', provider: 'gateway', ...over } as never,
  });

describe("alerte d'échec du SMS de la veille", () => {
  it('textes', () => {
    expect(shortTravellerName('camille', 'Exemple')).toBe('C. Exemple');
    expect(reminderFailureAlert([{ name: 'C. Exemple', arrival: '08:00' }])).toEqual({
      title: 'SMS de la veille non envoyé',
      body: "C. Exemple (dépôt 08:00) : le SMS n'est pas parti. Prévenez-le par téléphone.",
    });
    expect(
      reminderFailureAlert([
        { name: 'C. Exemple', arrival: '06:00' },
        { name: 'J. Test', arrival: '07:00' },
        { name: 'A. Essai', arrival: '09:00' },
      ]).body,
    ).toBe("C. Exemple (dépôt 06:00) et 2 autres : le SMS n'est pas parti. Prévenez-les par téléphone.");
    expect(notificationTarget({ type: 'sms_reminder' })).toBe('/reservations/sms-veille');
  });

  it("prévient les gérants une seule fois, seulement pour un échec définitif d'un dépôt à venir", async () => {
    const op = await setupOperator();
    const push = jest.spyOn(Container.get(PushService), 'notifyStaff').mockResolvedValue(1);
    const a = await booking(op, 'PZFAIL01');
    const b = await booking(op, 'PZFAIL02', { customerFirstName: 'Jean', customerLastName: 'Test', arrivalAt: new Date(Date.now() + 10 * HOUR) });
    const c = await booking(op, 'PZFAIL03');
    const d = await booking(op, 'PZFAIL04', { status: 'cancelled' });
    await outbox(op.operator.id, a.id, { status: 'abandoned', lastError: 'sms_not_delivered' });
    await outbox(op.operator.id, b.id, { provider: 'brevo', status: 'failed', lastError: 'brevo_failed' });
    // Still retried by the parking's phone: not yet.
    await outbox(op.operator.id, c.id, { status: 'failed' });
    // A cancelled booking: nobody to call.
    await outbox(op.operator.id, d.id, { status: 'abandoned' });
    // Another kind of SMS: not this alert.
    await outbox(op.operator.id, c.id, { kind: 'booking_confirmed', status: 'abandoned' });

    const service = Container.get(ReminderFailureService);
    expect(await service.run()).toEqual({ alerted: 2, operators: 1 });
    expect(push).toHaveBeenCalledTimes(1);
    const [operatorId, audience, message, options] = push.mock.calls[0];
    expect(operatorId).toBe(op.operator.id);
    expect(audience).toBe('team');
    expect(message.title).toBe('2 SMS de la veille non envoyés');
    expect(message.body.startsWith('J. Test (dépôt')).toBe(true);
    expect(options?.data).toEqual({ type: 'sms_reminder', event: 'failed' });

    expect(await service.run()).toEqual({ alerted: 0, operators: 0 });
    expect(push).toHaveBeenCalledTimes(1);

    // The retried one fails for good later: told then, with its booking.
    await prisma.smsOutbox.updateMany({ where: { reservationId: c.id, kind: 'booking_reminder' }, data: { status: 'abandoned' } });
    expect(await service.run()).toEqual({ alerted: 1, operators: 1 });
    expect(push.mock.calls[1][3]?.data).toEqual({ type: 'sms_reminder', event: 'failed', reservationId: c.id });
  });
});
