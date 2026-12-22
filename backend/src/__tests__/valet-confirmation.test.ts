import { Container } from 'typedi';
import prisma from '@/database';
import { valetConfirmationSms } from '@/domain/booking-messages';
import { addDays, localDate } from '@/domain/time';
import { NotificationService } from '@/services/notification.service';
import { ValetConfirmationService } from '@/services/valet-confirmation.service';
import { api, resetDatabase, setupOperator, useBrevoSms } from './utils/helpers';

/** 22/12/2026 (« Il faut un sms de confirmation pour les réservations de voiturier »). */

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const inDays = (days: number, time: string) => `${addDays(localDate(new Date(), 'Europe/Paris'), days)}T${time}`;

const booking = (overrides: Record<string, unknown> = {}) => ({
  channel: 'phone',
  arrivalAt: inDays(3, '08:00'),
  returnAt: inDays(10, '18:30'),
  passengers: 2,
  customerFirstName: 'Camille',
  customerLastName: 'Martin',
  customerPhone: '06 12 34 56 78',
  plate: 'gk318px',
  handover: 'valet',
  ...overrides,
});

const valetSms = (reservationId: string) => prisma.smsOutbox.findMany({ where: { reservationId, kind: 'valet_confirmed' } });

let sms: jest.SpyInstance;
beforeEach(async () => {
  await resetDatabase();
  sms = jest.spyOn(Container.get(NotificationService), 'smsViaBrevo').mockResolvedValue(true);
});
afterEach(() => sms.mockRestore());
afterAll(() => prisma.$disconnect());

async function setup() {
  const op = await setupOperator();
  await useBrevoSms(op.operator.id);
  return op;
}

describe('texte', () => {
  it('dit le dépôt, le point de rendez-vous, le retour et le lien', () => {
    const text = valetConfirmationSms({
      parkingName: 'Aéroport Parking Lyon',
      firstName: 'Camille',
      arrival: '2026-12-23T08:00',
      returnAt: '2026-12-30T18:30',
      meetingPoint: 'Terminal 1 · dépose-minute',
      link: 'https://www.plazo.fr/a/R7KQ2M-abcd1234',
    });
    expect(text).toBe(
      'Aéroport Parking Lyon : bonjour Camille, votre service voiturier est confirmé. Dépôt le 23/12 à 08:00 au point de ' +
        'rendez-vous : Terminal 1 · dépose-minute. Retour le 30/12 à 18:30. Merci de nous prévenir 10 min avant votre arrivée. ' +
        'Votre réservation : https://www.plazo.fr/a/R7KQ2M-abcd1234',
    );
    expect(
      valetConfirmationSms({
        parkingName: 'P',
        firstName: ' ',
        arrival: '2026-12-23T08:00',
        returnAt: '2026-12-30T18:30',
        meetingPoint: 'T1',
        link: null,
      }),
    ).toMatch(/^P : bonjour, votre service voiturier est confirmé\..*arrivée\.$/);
  });
});

describe('envoi', () => {
  it('confirme une réservation voiturier saisie par l’équipe, une seule fois', async () => {
    const op = await setup();
    const res = await api().post('/api/internal/reservations').set(auth(op.token)).send(booking());
    expect(res.status).toBe(201);
    const id = res.body.data.id as string;
    const rows = await valetSms(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain('bonjour Camille, votre service voiturier est confirmé.');
    expect(rows[0].body).toContain(`Dépôt le ${inDays(3, '').slice(8, 10)}/${inDays(3, '').slice(5, 7)} à 08:00`);
    expect(rows[0].body).toContain('Retour le');
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).valetConfirmedAt).not.toBeNull();

    await Container.get(ValetConfirmationService).sendOnce(id);
    await Container.get(ValetConfirmationService).run();
    expect(await valetSms(id)).toHaveLength(1);
  });

  it('ne confirme pas une réservation navette, puis la confirme quand elle passe en voiturier', async () => {
    const op = await setup();
    const res = await api()
      .post('/api/internal/reservations')
      .set(auth(op.token))
      .send(booking({ handover: 'shuttle' }));
    const id = res.body.data.id as string;
    expect(await valetSms(id)).toHaveLength(0);
    const patched = await api().patch(`/api/internal/reservations/${id}`).set(auth(op.token)).send({ handover: 'valet' });
    expect(patched.status).toBe(200);
    expect(await valetSms(id)).toHaveLength(1);
  });

  it('n’envoie rien de plus quand le message de la veille part tout de suite (réservé pour aujourd’hui)', async () => {
    const op = await setup();
    const soon = new Date(Date.now() + 3 * 3600000);
    const res = await api().post('/api/internal/reservations').set(auth(op.token)).send(booking());
    const id = res.body.data.id as string;
    await prisma.smsOutbox.deleteMany({ where: { reservationId: id } });
    await prisma.reservation.update({ where: { id }, data: { arrivalAt: soon, valetConfirmedAt: null, reminderSentAt: new Date() } });
    expect(await Container.get(ValetConfirmationService).sendOnce(id)).toBe('skipped');
    expect(await valetSms(id)).toHaveLength(0);
  });

  it('le passage de 15 minutes confirme une réservation qu’aucune création n’a confirmée (import d’un fichier)', async () => {
    const op = await setup();
    const res = await api()
      .post('/api/internal/reservations')
      .set(auth(op.token))
      .send(booking({ handover: 'shuttle' }));
    const id = res.body.data.id as string;
    await prisma.reservation.update({ where: { id }, data: { handover: 'valet' } });
    expect(await Container.get(ValetConfirmationService).run()).toEqual({ sent: 1, skipped: 0 });
    expect(await valetSms(id)).toHaveLength(1);
  });

  it('ni pour un dépôt passé, ni sans mobile', async () => {
    const op = await setup();
    const res = await api()
      .post('/api/internal/reservations')
      .set(auth(op.token))
      .send(booking({ customerPhone: '04 72 00 00 00' }));
    const id = res.body.data.id as string;
    expect(await valetSms(id)).toHaveLength(0);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).valetConfirmedAt).not.toBeNull();
    const other = await api()
      .post('/api/internal/reservations')
      .set(auth(op.token))
      .send(booking({ handover: 'shuttle', plate: 'ab123cd' }));
    await prisma.reservation.update({ where: { id: other.body.data.id }, data: { handover: 'valet', arrivalAt: new Date(Date.now() - 3600000) } });
    expect(await Container.get(ValetConfirmationService).run()).toEqual({ sent: 0, skipped: 0 });
  });
});
