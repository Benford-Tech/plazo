import { Container } from 'typedi';
import prisma from '@/database';
import {
  conditionsLabel,
  oneLineConditions,
  defaultTemplate,
  reminderDueAt,
  sameDayWording,
  renderTemplate,
  shortTemplate,
  smsLength,
  unknownVariables,
  valuesOf,
} from '@/domain/day-before-sms';
import { addDays, localDate, parseInstant } from '@/domain/time';
import { NotificationService } from '@/services/notification.service';
import { ReminderService } from '@/services/reminder.service';
import { addStaff, api, resetDatabase, setupOperator, useBrevoSms } from './utils/helpers';

/**
 * « SMS de la veille » (S-A + S-B, 06/10/2026): the parking's time and text, an evening moved or
 * paused, a booking left out, the quiet hours, the late bookings, the test and "Envoyer maintenant".
 */

const TZ = 'Europe/Paris';
const BREVO_SMS = 'https://api.brevo.com/v3/transactionalSMS/send';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const at = (local: string) => parseInstant(local, TZ)!;
const VALUES = {
  prénom: 'Camille',
  nom: 'Martin',
  date: '15/06/2027',
  heure: '08:30',
  plaque: 'AB-123-CD',
  référence: 'R7KQ2M',
  lien: '',
  retour: '',
  vol: '',
  parking: '',
  adresse: '',
  téléphone: '',
  'rendez-vous': '',
  consignes: '',
  navette: '',
  services: '',
  horaires: '',
  gps: '',
  conditions: '',
  chauffeur: '',
};

let fetchMock: jest.SpyInstance;
const smsSent = () =>
  fetchMock.mock.calls
    .filter(([u]) => String(u) === BREVO_SMS)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string) as { content: string; tag: string });

beforeEach(async () => {
  await resetDatabase();
  Object.assign(Container.get(NotificationService).settings, { apiKey: 'test-brevo-key', publicSiteUrl: 'https://site.example' });
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ messageId: 'm1' }), { status: 200 }));
});
afterEach(() => {
  fetchMock.mockRestore();
  Container.get(NotificationService).settings.apiKey = '';
});
afterAll(() => prisma.$disconnect());

let seq = 0;
async function booking(
  op: Awaited<ReturnType<typeof setupOperator>>,
  arrivalLocal: string,
  extra: { phone?: string; name?: string; createdAt?: Date; valet?: boolean } = {},
) {
  seq += 1;
  const arrivalAt = at(arrivalLocal);
  return prisma.reservation.create({
    data: {
      reference: `RT${String(seq).padStart(4, '0')}`,
      operatorId: op.operator.id,
      parkingId: op.parking.id,
      channel: 'phone',
      status: 'upcoming',
      arrivalAt,
      returnAt: new Date(arrivalAt.getTime() + 3 * 86400000),
      passengers: 1,
      customerName: extra.name ?? 'Camille Martin',
      customerPhone: extra.phone ?? '06 12 34 56 78',
      plate: 'AB-123-CD',
      plateKey: 'AB123CD',
      ...(extra.createdAt ? { createdAt: extra.createdAt } : {}),
      ...(extra.valet ? { handover: 'valet' as const } : {}),
    },
  });
}

describe('les règles du SMS de la veille', () => {
  it('remplace les variables, accents facultatifs, et repère les inconnues', () => {
    expect(renderTemplate('Bonjour {prénom} {nom}, dépôt le {date} à {heure} ({plaque}, {reference}). {lien}', VALUES)).toBe(
      'Bonjour Camille Martin, dépôt le 15/06/2027 à 08:30 (AB-123-CD, R7KQ2M).',
    );
    expect(renderTemplate('{Prenom} : {heure}\n{lien}\nÀ demain', VALUES)).toBe('Camille : 08:30\n\nÀ demain');
    expect(unknownVariables('Bonjour {prénom}, {ville} et {ville} ! {lien}')).toEqual(['{ville}']);
    expect(
      valuesOf({ customerName: ' Camille  Martin ', arrivalAt: at('2027-06-15T08:30'), plate: 'AB-123-CD', reference: 'R7KQ2M' }, TZ, null),
    ).toEqual(VALUES);
    // 09/10/2026: the stored first and last name, not a guess from the display name.
    expect(
      valuesOf(
        {
          customerName: 'Marie Claire de La Tour',
          customerFirstName: 'Marie Claire',
          customerLastName: 'de La Tour',
          arrivalAt: at('2027-06-15T08:30'),
          plate: 'AB-123-CD',
          reference: 'R7KQ2M',
        },
        TZ,
        null,
      ),
    ).toMatchObject({ prénom: 'Marie Claire', nom: 'de La Tour' });
  });

  it('les doubles accolades (09/11/2026) : {{prénom}} vaut {prénom}, {{inconnue}} est refusée', () => {
    expect(renderTemplate('Bonsoir {{prénom}}, dépôt le {{ date }} à {heure}.', VALUES)).toBe('Bonsoir Camille, dépôt le 15/06/2027 à 08:30.');
    expect(unknownVariables('Bonjour {{client}}')).toEqual(['{{client}}']);
  });

  it('compte les SMS : 160 / 153 caractères en GSM-7, 70 / 67 dès un émoji ou un â', () => {
    expect(smsLength('a'.repeat(160))).toEqual({ encoding: 'gsm7', characters: 160, segments: 1 });
    expect(smsLength('a'.repeat(161))).toEqual({ encoding: 'gsm7', characters: 161, segments: 2 });
    expect(smsLength('Tarif : 10 €')).toEqual({ encoding: 'gsm7', characters: 13, segments: 1 });
    expect(smsLength('Bâtiment').encoding).toBe('unicode');
    expect(smsLength('📍'.repeat(36))).toEqual({ encoding: 'unicode', characters: 72, segments: 2 });
  });

  it('le texte de Plazo et la version courte', () => {
    const ctx = {
      productName: 'Plazo',
      parkingName: 'APL Parking Lyon',
      address: '3 avenue Maréchal Juin',
      phone: '04 72 00 00 00',
      shuttleMinutes: 5,
    };
    expect(defaultTemplate({ ...ctx, repliesReachParking: false })).toBe(
      "Plazo : à demain ! Dépôt le {date} à {heure} à APL Parking Lyon, 3 avenue Maréchal Juin. Navette 5 min jusqu'au terminal. Parking : 04 72 00 00 00. {lien}",
    );
    expect(shortTemplate({ ...ctx, repliesReachParking: true })).toBe(
      'APL Parking Lyon : bonjour {prénom}, à demain {heure} ! 3 avenue Maréchal Juin. Infos pratiques et retour : {lien} Une modification ? Répondez à ce SMS.',
    );
    expect(shortTemplate({ ...ctx, repliesReachParking: false })).toContain('Une question ? 04 72 00 00 00.');
  });

  it("l'heure d'envoi : celle du soir, ou tout de suite pour une réservation plus tardive, à toute heure (30/11/2026)", () => {
    const evening = { sendTime: '18:00', paused: false };
    const arrivalAt = at('2027-06-15T10:00');
    const due = (createdAt: Date, rule = evening, arrival = arrivalAt) =>
      reminderDueAt({ arrivalAt: arrival, createdAt, timeZone: TZ, evening: rule });
    expect(due(at('2027-06-01T12:00'))).toEqual({ at: at('2027-06-14T18:00') });
    expect(due(at('2027-06-01T12:00'), { sendTime: '20:30', paused: false })).toEqual({ at: at('2027-06-14T20:30') });
    expect(due(at('2027-06-14T20:12'))).toEqual({ at: at('2027-06-14T20:12'), early: true });
    // 30/11/2026 (« enlève les pauses dans les envois de message »): no more 07:00 the next morning.
    expect(due(at('2027-06-14T23:00'))).toEqual({ at: at('2027-06-14T23:00'), early: true });
    expect(due(at('2027-06-14T23:00'), evening, at('2027-06-15T06:30'))).toEqual({ at: at('2027-06-14T23:00'), early: true });
    expect(due(at('2027-06-01T12:00'), { sendTime: '18:00', paused: false }, at('2027-06-15T04:00'))).toEqual({ at: at('2027-06-14T18:00') });
    // 15/11/2026 (« quand c'est réservé le jour même envoi juste après la réservation »): right away, quiet hours or not.
    expect(due(at('2027-06-15T00:30'))).toEqual({ at: at('2027-06-15T00:30'), sameDay: true });
    expect(due(at('2027-06-15T10:30'))).toEqual({ reason: 'too_late' });
    expect(sameDayWording('Bonsoir Léa,\nÀ demain,\nParking : à demain 09:00 !')).toBe(
      "Bonjour Léa,\nÀ tout à l'heure,\nParking : à tout à l'heure 09:00 !",
    );
    expect(due(at('2027-06-01T12:00'), { sendTime: '18:00', paused: true })).toEqual({ reason: 'paused' });
  });
});

describe('les conditions du parking dans le message (12/11/2026)', () => {
  const list =
    '* Retard de plus de 30 minutes : supplément de 10 € (service sur rendez-vous)\n* Prise en charge ou restitution effectuée entre 22h et 6h : supplément de 10 €\n* Service de dépannage (batterie, etc.) : 5 €';
  const expected =
    'Retard de plus de 30 minutes : supplément de 10 € (service sur rendez-vous) ; Prise en charge ou restitution effectuée entre 22h et 6h : supplément de 10 € ; Service de dépannage (batterie, etc.) : 5 €';

  it('une liste à puces devient une ligne, sans astérisque', () => {
    expect(oneLineConditions(list)).toBe(expected);
    // Pasted into a one-line field: the line breaks are gone, the « * » stay.
    expect(oneLineConditions(list.replace(/\n/g, ''))).toBe(expected);
    expect(oneLineConditions('  \n * ')).toBeNull();
  });

  it('les frais de nuit que le parking écrit lui-même ne sont pas répétés', () => {
    const night = { start: '22:00', end: '06:00', arrivalFeeCents: 1000, returnFeeCents: 1000 };
    expect(conditionsLabel(night, expected)).toBe(expected);
    expect(conditionsLabel(night, 'Dépannage : 5 €')).toBe('Prise en charge ou restitution entre 22h et 6h : supplément de 10 € ; Dépannage : 5 €');
  });
});

describe('le SMS de la veille dans l’espace pro', () => {
  it('montre la soirée, ses départs et ce que devient chaque SMS', async () => {
    // An evening three weeks ahead (an evening can be changed up to 60 days ahead).
    const E = addDays(localDate(new Date(), TZ), 20);
    const D = addDays(E, 1);
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const camille = await booking(op, `${D}T08:30`);
    await booking(op, `${D}T09:00`, { name: 'Julie Roux', phone: '04 72 00 00 31' });
    await booking(op, `${D}T14:20`, { name: 'Lou Peeters', phone: '+32 470 12 34 56' });
    const board = await api().get(`/api/internal/parkings/${op.parking.id}/reminders?evening=${E}`).set(auth(op.token));
    expect(board.status).toBe(200);
    expect(board.body.settings).toMatchObject({ enabled: true, sendTime: '18:00', custom: false });
    expect(board.body.settings.template).toContain('Dépôt le {date} à {heure}');
    expect(board.body.evenings).toHaveLength(7);
    expect(board.body.evening).toMatchObject({ date: E, departuresDate: D, when: 'future', sendTime: '18:00', paused: false });
    expect(board.body.evening.counts).toEqual({
      departures: 3,
      planned: 2,
      sent: 0,
      waiting: 0,
      failed: 0,
      resendable: 0,
      withoutSms: 1,
      confirmed: 0,
      unconfirmed: 0,
    });
    expect(board.body.evening.rows.map((r: { customerName: string; status: string; at: string | null }) => [r.customerName, r.status, r.at])).toEqual(
      [
        ['Camille Martin', 'planned', `${E}T18:00`],
        ['Julie Roux', 'no_mobile', null],
        // 14/11/2026: a foreign number with its country code gets its SMS too.
        ['Lou Peeters', 'planned', `${E}T18:00`],
      ],
    );
    expect(board.body.sample).toMatchObject({ customerName: 'Camille Martin', values: { prénom: 'Camille', heure: '08:30' } });
    expect(board.body.can).toEqual({ edit: true, manage: true });

    // "Ne pas envoyer", then the evening moved to 20:00, then paused.
    const left = await api().put(`/api/internal/reservations/${camille.id}/reminder`).set(auth(op.token)).send({ excluded: true });
    expect(left.body).toEqual({ excluded: true });
    let rows = (await api().get(`/api/internal/parkings/${op.parking.id}/reminders?evening=${E}`).set(auth(op.token))).body.evening.rows;
    expect(rows[0]).toMatchObject({ status: 'excluded', excludedBy: 'Gérant' });
    await api().put(`/api/internal/reservations/${camille.id}/reminder`).set(auth(op.token)).send({ excluded: false });
    const moved = await api().put(`/api/internal/parkings/${op.parking.id}/reminders/evenings/${E}`).set(auth(op.token)).send({ sendTime: '20:00' });
    expect(moved.body.evening).toMatchObject({ sendTime: '20:00', timeChanged: true });
    expect(moved.body.evening.rows[0]).toMatchObject({ status: 'planned', at: `${E}T20:00` });
    const paused = await api().put(`/api/internal/parkings/${op.parking.id}/reminders/evenings/${E}`).set(auth(op.token)).send({ paused: true });
    expect(paused.body.evening).toMatchObject({ sendTime: '20:00', paused: true });
    expect(paused.body.evening.rows[0].status).toBe('paused');
    // Back to the usual rule: the evening's row goes.
    await api().put(`/api/internal/parkings/${op.parking.id}/reminders/evenings/${E}`).set(auth(op.token)).send({ sendTime: null, paused: false });
    expect(await prisma.reminderEvening.count()).toBe(0);
    rows = (await api().get(`/api/internal/parkings/${op.parking.id}/reminders?evening=${E}`).set(auth(op.token))).body.evening.rows;
    expect(rows[0]).toMatchObject({ status: 'planned', at: `${E}T18:00` });
  });

  it('le texte du parking : variables vérifiées, retour au texte de Plazo, réservé aux gérants', async () => {
    const op = await setupOperator();
    const url = `/api/internal/parkings/${op.parking.id}/reminders`;
    const unknown = await api().put(url).set(auth(op.token)).send({ template: 'Bonjour {prénom}, rendez-vous {ville}.' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.fields).toEqual({ template: 'unknown_variable' });
    expect((await api().put(url).set(auth(op.token)).send({ sendTime: '15:00' })).body.fields).toEqual({ sendTime: 'invalid_time' });
    const saved = await api().put(url).set(auth(op.token)).send({ template: 'Bonjour {prenom}, à demain {heure} !', sendTime: '19:30' });
    expect(saved.status).toBe(200);
    expect(saved.body.settings).toMatchObject({
      custom: true,
      sendTime: '19:30',
      template: 'Bonjour {prenom}, à demain {heure} !',
      updatedBy: 'Gérant',
    });
    const back = await api().put(url).set(auth(op.token)).send({ template: saved.body.defaults.template });
    expect(back.body.settings.custom).toBe(false);
    const driver = await addStaff(op.token, 'driver');
    expect((await api().put(url).set(auth(driver.token)).send({ enabled: false })).status).toBe(403);
    const seen = await api().get(url).set(auth(driver.token));
    expect(seen.status).toBe(200);
    expect(seen.body.can).toEqual({ edit: false, manage: false });
  });

  it('envoie le texte du parking à son heure, une seule fois, sauf soirée en pause, réservation exclue ou envoi coupé', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    await api()
      .put(`/api/internal/parkings/${op.parking.id}/reminders`)
      .set(auth(op.token))
      .send({ template: 'Bonjour {prénom}, dépôt le {date} à {heure}. Plaque {plaque}. Réf. {référence}.', sendTime: '19:00' });
    const camille = await booking(op, '2027-06-15T08:30');
    const left = await booking(op, '2027-06-15T09:00', { name: 'Nadia Haddad', phone: '06 11 22 33 44' });
    await api().put(`/api/internal/reservations/${left.id}/reminder`).set(auth(op.token)).send({ excluded: true });
    const reminders = Container.get(ReminderService);

    expect(await reminders.dispatchDue(at('2027-06-14T18:55'))).toEqual({ checked: 1, sent: 0, failed: 0 });
    expect(await reminders.dispatchDue(at('2027-06-14T19:05'))).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(smsSent().map(s => [s.tag, s.content])).toEqual([
      ['booking_reminder', `Bonjour Camille, dépôt le 15/06/2027 à 08:30. Plaque AB-123-CD. Réf. ${camille.reference}.`],
    ]);
    expect(await reminders.dispatchDue(at('2027-06-14T19:20'))).toEqual({ checked: 0, sent: 0, failed: 0 });
    const board = await api().get(`/api/internal/parkings/${op.parking.id}/reminders?evening=2027-06-14`).set(auth(op.token));
    expect(board.body.evening.rows.map((r: { status: string }) => r.status)).toEqual(['sent', 'excluded']);
    expect(board.body.evening.counts).toMatchObject({ sent: 1, withoutSms: 1 });
    // Too late to leave it out.
    const late = await api().put(`/api/internal/reservations/${camille.id}/reminder`).set(auth(op.token)).send({ excluded: true });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('reminder_already_sent');

    // A paused evening, then the whole thing switched off.
    await booking(op, '2027-06-16T08:30', { name: 'Karim Benali' });
    await prisma.reminderEvening.create({ data: { parkingId: op.parking.id, date: '2027-06-15', paused: true } });
    expect(await reminders.dispatchDue(at('2027-06-15T19:05'))).toEqual({ checked: 1, sent: 0, failed: 0 });
    await prisma.reminderEvening.deleteMany();
    await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ enabled: false });
    expect(await reminders.dispatchDue(at('2027-06-15T19:05'))).toEqual({ checked: 0, sent: 0, failed: 0 });
    await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ enabled: true });
    // An archived operator (09/10/2026) is out of the crons: nothing is checked, nothing leaves.
    await prisma.operator.update({ where: { id: op.operator.id }, data: { status: 'suspended', suspendedAt: new Date(), archivedAt: new Date() } });
    expect(await reminders.dispatchDue(at('2027-06-15T19:05'))).toEqual({ checked: 0, sent: 0, failed: 0 });
    await prisma.operator.update({ where: { id: op.operator.id }, data: { status: 'active', suspendedAt: null, archivedAt: null } });
    expect((await reminders.dispatchDue(at('2027-06-15T19:05'))).sent).toBe(1);
  });

  it('le texte voiturier (15/11/2026, générique le 25/11/2026) : seulement pour les réservations voiturier, par SMS seul, tel quel', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const board = await api().get(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token));
    expect(board.body.valet.template).toBeNull();
    expect(board.body.valet.suggested).toContain('Nous vous confirmons votre service voiturier prévu le {date} à {heure}.');
    const bad = await api()
      .put(`/api/internal/parkings/${op.parking.id}/reminders`)
      .set(auth(op.token))
      .send({ valetTemplate: 'Bonjour {inconnue}' });
    expect(bad.status).toBe(400);
    expect(bad.body.fields).toEqual({ valetTemplate: 'unknown_variable' });

    // 25/11/2026: without its own valet text, a valet booking gets Plazo's generic valet text, never the usual message.
    expect(board.body.valet.suggested).toContain('📍 Point de rendez-vous : ');
    expect(board.body.valet.suggested).toContain('Cordialement,\n{parking}');
    const early = await booking(op, '2027-06-15T07:00', { name: 'Paul Roux', valet: true });
    const reminders = Container.get(ReminderService);
    await reminders.dispatchDue(at('2027-06-14T18:05'));
    const generic = smsSent()[0].content;
    expect(generic).toContain('Bonjour Paul,\nNous vous confirmons votre service voiturier prévu le 15/06/2027 à 07:00.');
    expect(generic).toContain('🔑 Restitution du véhicule');
    expect(generic).not.toContain('à demain');
    expect(generic).not.toMatch(/\{[^}]+\}/);
    // Nothing the parking has not set: neither conditions nor services.
    expect(generic).not.toContain('Conditions :');
    expect(generic).not.toContain('Services sur demande');
    fetchMock.mockClear();

    const saved = await api()
      .put(`/api/internal/parkings/${op.parking.id}/reminders`)
      .set(auth(op.token))
      .send({ valetTemplate: '🚨 Bonjour {prénom}, voiturier le {date} à {heure}.\nCordialement' });
    expect(saved.body.valet.template).toBe('🚨 Bonjour {prénom}, voiturier le {date} à {heure}.\nCordialement');
    await booking(op, '2027-06-16T08:30', { name: 'Camille Martin', valet: true });
    await booking(op, '2027-06-16T09:00', { name: 'Nadia Haddad', phone: '06 11 22 33 44' });
    expect(await reminders.dispatchDue(at('2027-06-15T18:05'))).toMatchObject({ sent: 2 });
    const contents = smsSent().map(s => s.content);
    expect(contents).toContain('🚨 Bonjour Camille, voiturier le 16/06/2027 à 08:30.\nCordialement');
    expect(contents.find(c => c.includes('Nadia') || c.includes('à demain'))).toContain('à demain');
    const rows = (await api().get(`/api/internal/parkings/${op.parking.id}/reminders?evening=2027-06-15`).set(auth(op.token))).body.evening.rows;
    expect(rows.map((r: { valet: boolean }) => r.valet)).toEqual([true, false]);
    expect(early.id).toBeTruthy();

    // The test: the valet text with the example's values, by SMS.
    fetchMock.mockClear();
    const test = await api()
      .post(`/api/internal/parkings/${op.parking.id}/reminders/test`)
      .set(auth(op.token))
      .send({ valet: true, to: '+33612345678' });
    expect(test.status).toBe(200);
    expect(smsSent().map(s => [s.tag, s.content.startsWith('🚨 Bonjour')])).toEqual([['reminder_test', true]]);

    // Emptied: back to Plazo's generic valet text.
    const cleared = await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ valetTemplate: '' });
    expect(cleared.body.valet.template).toBeNull();
  });

  it('les variables du parking (09/11/2026) : un même texte pour tous les parkings, un détail absent reste vide', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    await prisma.parking.update({
      where: { id: op.parking.id },
      data: {
        name: 'Parking Exemple',
        address: '3 avenue Exemple, 69000 Lyon',
        shuttleTravelMinutes: 8,
        returnMeetingLabel: 'Parking pro P0',
        returnMeetingInstructions: 'Rue Exemple, devant la barrière',
      },
    });
    await prisma.parkingExtra.createMany({
      data: [
        { parkingId: op.parking.id, kind: 'interior_wash', label: 'Lavage intérieur', priceCents: 5000, enabled: true, position: 0 },
        { parkingId: op.parking.id, kind: 'hybrid_charge', label: 'Recharge hybride', priceCents: 1550, enabled: true, position: 1 },
        { parkingId: op.parking.id, kind: 'ev_charge', label: 'Recharge électrique', priceCents: 3000, enabled: false, position: 2 },
      ],
    });
    const text =
      '{parking}, {adresse}. Retour le {retour}, vol {vol}. Rendez-vous : {rendez-vous} ({consignes}). Navette {navette}. Services : {services}. Tél. {telephone}.';
    const put = await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ template: text });
    expect(put.status).toBe(200);
    expect(put.body.variables).toEqual(
      expect.arrayContaining(['parking', 'adresse', 'téléphone', 'rendez-vous', 'consignes', 'navette', 'services', 'retour', 'vol']),
    );
    expect(put.body.sample.values).toMatchObject({ parking: 'Parking Exemple', services: 'Lavage intérieur : 50 €, Recharge hybride : 15,50 €' });
    await booking(op, '2027-06-15T08:30');
    expect((await Container.get(ReminderService).dispatchDue(at('2027-06-14T18:05'))).sent).toBe(1);
    expect(smsSent()[0].content).toBe(
      'Parking Exemple, 3 avenue Exemple, 69000 Lyon. Retour le 18/06/2027 à 08:30, vol . Rendez-vous : Parking pro P0 (Rue Exemple, devant la barrière). Navette 8 min. Services : Lavage intérieur : 50 €, Recharge hybride : 15,50 €. Tél. .',
    );
  });

  it('horaires, GPS, conditions (frais de nuit compris) et téléphone du chauffeur (11/11/2026)', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const settings = await api().patch(`/api/internal/parkings/${op.parking.id}`).set(auth(op.token)).send({
      name: op.parking.name,
      totalCapacity: 50,
      safetyMarginPct: 0,
      shuttleTravelMinutes: 8,
      terminalLeadMinutes: 120,
      landingDelayMinutes: 30,
      driverPhone: ' 07 44 44 35 79 ',
      travellerConditions: 'Retard de plus de 30 minutes : 10 €.\nDépannage (batterie) : 5 €.',
    });
    expect(settings.status).toBe(200);
    await prisma.parking.update({
      where: { id: op.parking.id },
      data: { nightFeeEnabled: true, nightStart: '22:00', nightEnd: '06:00', nightArrivalFeeCents: 1000, nightReturnFeeCents: 1000 },
    });
    await prisma.$executeRaw`UPDATE parkings SET "returnMeetingPoint" = ST_SetSRID(ST_MakePoint(5.07674, 45.71984), 4326) WHERE id = ${op.parking.id}`;
    const text = 'GPS {gps}. Conditions : {conditions}. Chauffeur {chauffeur}. Accès {horaires}.';
    const put = await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ template: text });
    expect(put.status).toBe(200);
    expect(put.body.sample.values).toMatchObject({
      gps: '45.71984 N, 5.07674 E',
      conditions:
        'Prise en charge ou restitution entre 22h et 6h : supplément de 10 € ; Retard de plus de 30 minutes : 10 € ; Dépannage (batterie) : 5 €',
      chauffeur: '07 44 44 35 79',
      horaires: '',
    });
  });

  it("sans téléphone sur la fiche, {téléphone} est le téléphone d'envoi des SMS du parking (11/11/2026)", async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    await prisma.operatorSmsSettings.update({ where: { operatorId: op.operator.id }, data: { senderPhone: '+33744443579' } });
    const put = await api().put(`/api/internal/parkings/${op.parking.id}/reminders`).set(auth(op.token)).send({ template: 'Parking : {téléphone}' });
    expect(put.status).toBe(200);
    expect(put.body.sample.values.téléphone).toBe('07 44 44 35 79');
  });

  it('plus de pause la nuit (30/11/2026) : une réservation prise à 23:00 pour demain part tout de suite', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    await booking(op, '2027-06-15T10:00', { createdAt: at('2027-06-14T23:00') });
    await booking(op, '2027-06-15T18:00', { name: 'Pierre Lefèvre', createdAt: at('2027-06-15T08:00') });
    const reminders = Container.get(ReminderService);
    expect(await reminders.dispatchDue(at('2027-06-14T23:05'))).toEqual({ checked: 2, sent: 1, failed: 0 });
    expect(smsSent()).toHaveLength(1);
    expect(smsSent()[0].content).toContain('Dépôt le 15/06/2027 à 10:00');
    expect((await reminders.dispatchDue(at('2027-06-15T07:05'))).sent).toBe(0);
  });

  // 15/11/2026 (« quand c'est réservé le jour même envoi juste après la réservation »).
  it('réservée le jour même : le SMS part juste après, même la nuit, une seule fois, avec « à tout à l’heure »', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const morning = await booking(op, '2027-06-15T18:00', { createdAt: at('2027-06-15T08:00') });
    const night = await booking(op, '2027-06-15T23:50', { name: 'Pierre Lefèvre', createdAt: at('2027-06-15T23:00') });
    const reminders = Container.get(ReminderService);
    await reminders.sendSameDayNow(morning.id, at('2027-06-15T08:00'));
    expect(smsSent()).toHaveLength(1);
    expect(smsSent()[0].content).toContain("à tout à l'heure");
    expect(smsSent()[0].content).not.toMatch(/à demain/i);
    // The 15-minute pass does not send it again; the night booking leaves even in the quiet hours.
    expect(await reminders.dispatchDue(at('2027-06-15T23:05'))).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(smsSent()).toHaveLength(2);
    await reminders.sendSameDayNow(night.id, at('2027-06-15T23:06'));
    expect(smsSent()).toHaveLength(2);
  });

  // 17/11/2026 (« pk trop tard » : dépôt à 04:00, réservé la veille au soir après 22:00).
  it('dépôt avant 07:00 réservé la veille après 22:00 : le SMS part tout de suite, « à tout à l’heure » après minuit', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const evening = await booking(op, '2027-06-15T04:00', { createdAt: at('2027-06-14T23:00') });
    await booking(op, '2027-06-15T05:00', { name: 'Pierre Lefèvre', createdAt: at('2027-06-14T23:55') });
    const reminders = Container.get(ReminderService);
    await reminders.sendSameDayNow(evening.id, at('2027-06-14T23:00'));
    expect(smsSent()).toHaveLength(1);
    expect(smsSent()[0].content).toMatch(/demain/i);
    expect(await reminders.dispatchDue(at('2027-06-15T00:05'))).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(smsSent()).toHaveLength(2);
    expect(smsSent()[1].content).toContain("à tout à l'heure");
  });

  it('un envoi de la veille manqué (planificateur arrêté) ne part pas le jour du dépôt', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    await booking(op, '2027-06-15T15:00');
    const reminders = Container.get(ReminderService);
    expect(await reminders.dispatchDue(at('2027-06-15T07:05'))).toEqual({ checked: 1, sent: 0, failed: 0 });
    expect(smsSent()).toHaveLength(0);
  });

  it('« Envoyer maintenant » pour ce soir, et le test sur le téléphone du gérant', async () => {
    const op = await setupOperator();
    const url = `/api/internal/parkings/${op.parking.id}/reminders`;
    // No SMS channel yet: the test says so.
    const noChannel = await api().post(`${url}/test`).set(auth(op.token)).send({ to: '+33612345678' });
    expect(noChannel.status).toBe(409);
    expect(noChannel.body.code).toBe('sms_not_configured');
    await useBrevoSms(op.operator.id);
    const test = await api().post(`${url}/test`).set(auth(op.token)).send({ to: '+33612345678', template: 'Essai {prénom} à {heure}' });
    expect(test.status).toBe(200);
    expect(test.body).toEqual({ outcome: 'sent', to: '+33612345678' });
    expect(smsSent().map(s => [s.tag, s.content])).toEqual([['reminder_test', 'Essai Camille à 08:30']]);
    expect((await api().post(`${url}/test`).set(auth(op.token)).send({})).body.fields).toEqual({ to: 'required' });

    const today = localDate(new Date(), TZ);
    await booking(op, `${addDays(today, 1)}T12:00`, { name: 'Sophie Martin' });
    const later = await api()
      .post(`${url}/evenings/${addDays(today, 1)}/send`)
      .set(auth(op.token));
    expect(later.status).toBe(409);
    expect(later.body.code).toBe('reminder_not_tonight');
    const now = await api().post(`${url}/evenings/${today}/send`).set(auth(op.token));
    expect(now.status).toBe(200);
    expect(now.body.evening.rows.map((r: { customerName: string; status: string }) => [r.customerName, r.status])).toEqual([
      ['Sophie Martin', 'sent'],
    ]);
    expect(now.body.evening.canSendNow).toBe(false);
    expect(smsSent().filter(s => s.tag === 'booking_reminder')).toHaveLength(1);
  });
});

describe('en consultation (« Ouvrir son espace », 10/10/2026)', () => {
  it('le super admin règle le SMS de la veille, une soirée, un départ exclu, fait le test et envoie, tracés à son nom', async () => {
    const admin = await setupOperator('Plazo (plateforme)');
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    process.env.PLATFORM_ADMIN_EMAILS = admin.manager.email;
    try {
      const view = await api().post(`/api/internal/platform/operators/${op.operator.id}/view-as`).set(auth(admin.token));
      expect(view.status).toBe(201);
      const token = view.body.access.token as string;
      const url = `/api/internal/parkings/${op.parking.id}/reminders`;
      const today = localDate(new Date(), TZ);

      const settings = await api().put(url).set(auth(token)).send({ sendTime: '19:30', template: 'Bonjour {prénom}, dépôt demain à {heure}.' });
      expect([settings.status, settings.body.settings.sendTime, settings.body.settings.custom]).toEqual([200, '19:30', true]);
      const evening = await api()
        .put(`${url}/evenings/${addDays(today, 2)}`)
        .set(auth(token))
        .send({ paused: true });
      expect(evening.status).toBe(200);
      const kept = await booking(op, `${addDays(today, 1)}T12:00`, { name: 'Sophie Martin' });
      const left = await booking(op, `${addDays(today, 1)}T14:00`, { name: 'Paul Durand' });
      const excluded = await api().put(`/api/internal/reservations/${left.id}/reminder`).set(auth(token)).send({ excluded: true });
      expect([excluded.status, excluded.body]).toEqual([200, { excluded: true }]);
      // « M'envoyer un test »: to the number typed (the admin's own phone otherwise).
      const test = await api().post(`${url}/test`).set(auth(token)).send({ to: '+33612345678' });
      expect([test.status, test.body]).toEqual([200, { outcome: 'sent', to: '+33612345678' }]);
      const now = await api().post(`${url}/evenings/${today}/send`).set(auth(token));
      expect(now.status).toBe(200);
      expect(smsSent().map(s => s.tag)).toEqual(['reminder_test', 'booking_reminder']);
      expect(smsSent()[1].content).toBe('Bonjour Sophie, dépôt demain à 12:00.');

      expect(await prisma.reminderSettings.findUniqueOrThrow({ where: { parkingId: op.parking.id } })).toMatchObject({
        sendTime: '19:30',
        updatedById: admin.manager.id,
      });
      expect(await prisma.reminderEvening.findFirstOrThrow({ where: { parkingId: op.parking.id } })).toMatchObject({
        date: addDays(today, 2),
        paused: true,
        updatedById: admin.manager.id,
      });
      expect(await prisma.reservation.findUniqueOrThrow({ where: { id: left.id } })).toMatchObject({
        reminderExcludedById: admin.manager.id,
        reminderSentAt: null,
      });
      expect((await prisma.reservation.findUniqueOrThrow({ where: { id: kept.id } })).reminderSentAt).not.toBeNull();
      const writes = await prisma.auditLog.findMany({
        where: { operatorId: op.operator.id, staffId: admin.manager.id, action: 'view_as.write' },
        orderBy: { createdAt: 'asc' },
      });
      expect(writes.map(e => (e.details as { path: string }).path)).toEqual([
        url,
        `${url}/evenings/${addDays(today, 2)}`,
        `/api/internal/reservations/${left.id}/reminder`,
        `${url}/test`,
        `${url}/evenings/${today}/send`,
      ]);
    } finally {
      delete process.env.PLATFORM_ADMIN_EMAILS;
    }
  });
});

describe('le SMS de la veille d’une réservation donnée (30/10/2026)', () => {
  it('part à la main depuis sa fiche, se renvoie (le SMS seul) après 10 minutes, même la nuit', async () => {
    const op = await setupOperator();
    const reminders = Container.get(ReminderService);
    const actor = await prisma.staff.findUniqueOrThrow({ where: { id: op.manager.id } });
    const staff = { ...actor, operatorName: op.operator.name };
    const r = await booking(op, '2027-06-16T08:30', { createdAt: at('2027-06-01T10:00') });

    // No SMS channel yet: nothing can leave.
    expect((await reminders.forReservation(staff, r.id, at('2027-06-14T10:00'))).refusal).toBe('reminder_no_channel');
    await useBrevoSms(op.operator.id);
    const before = await reminders.forReservation(staff, r.id, at('2027-06-14T10:00'));
    expect(before).toMatchObject({
      status: 'planned',
      at: '2027-06-15T18:00',
      sentAt: null,
      resend: false,
      canSend: true,
      refusal: null,
      whatsapp: false,
    });

    // At night too (31/10/2026): only the automatic sends keep the quiet hours.
    expect((await reminders.forReservation(staff, r.id, at('2027-06-14T23:00'))).refusal).toBeNull();

    // « Ne pas envoyer » does not stop a send by hand.
    await prisma.reservation.update({ where: { id: r.id }, data: { reminderExcludedAt: new Date() } });
    const sent = await reminders.sendOne(staff, r.id, at('2027-06-14T10:00'));
    expect(sent).toMatchObject({ status: 'sent', sentAt: '2027-06-14T10:00', resend: true, canSend: false, refusal: 'reminder_too_soon' });
    expect(smsSent().filter(s => s.tag === 'booking_reminder')).toHaveLength(1);
    await expect(reminders.sendOne(staff, r.id, at('2027-06-14T10:05'))).rejects.toMatchObject({ code: 'reminder_too_soon' });

    // Ten minutes later: sent again, the SMS alone.
    const again = await reminders.sendOne(staff, r.id, at('2027-06-14T10:11'));
    expect(again.sentAt).toBe('2027-06-14T10:11');
    expect(smsSent().filter(s => s.tag === 'booking_reminder')).toHaveLength(2);
    // The cron never sends it a third time.
    expect((await reminders.dispatchDue(at('2027-06-15T18:05'))).sent).toBe(0);

    const history = await prisma.auditLog.findMany({ where: { entityId: r.id, action: 'sms.reminder_sent' }, orderBy: { createdAt: 'asc' } });
    expect(history.map(h => (h.details as { resend: boolean }).resend)).toEqual([false, true]);

    // A booking already dropped off: no reminder any more.
    await prisma.reservation.update({ where: { id: r.id }, data: { status: 'arrived' } });
    expect((await reminders.forReservation(staff, r.id, at('2027-06-14T12:00'))).refusal).toBe('reminder_not_upcoming');
  });

  it('se lit et s’envoie par l’API, jamais pour la réservation d’un autre loueur', async () => {
    const op = await setupOperator();
    const other = await setupOperator('Autre');
    const r = await booking(op, `${addDays(localDate(new Date(), TZ), 5)}T08:30`);
    const get = await api().get(`/api/internal/reservations/${r.id}/reminder`).set(auth(op.token));
    expect(get.status).toBe(200);
    expect(get.body).toMatchObject({ status: 'no_channel', refusal: 'reminder_no_channel', timezone: TZ });
    expect((await api().get(`/api/internal/reservations/${r.id}/reminder`).set(auth(other.token))).status).toBe(404);
    expect((await api().post(`/api/internal/reservations/${r.id}/reminder/send`).set(auth(other.token))).status).toBe(404);
    const refused = await api().post(`/api/internal/reservations/${r.id}/reminder/send`).set(auth(op.token));
    expect([refused.status, refused.body.code]).toEqual([409, 'reminder_no_channel']);
    const driver = await addStaff(op.token, 'driver');
    expect((await api().post(`/api/internal/reservations/${r.id}/reminder/send`).set(auth(driver.token))).status).toBe(403);
  });
});

describe('renvoyer un SMS de la veille non remis (15/12/2026)', () => {
  it('« Renvoyer » sur chaque ligne non remise et « Renvoyer les N non remis » pour la soirée', async () => {
    const op = await setupOperator();
    await useBrevoSms(op.operator.id);
    const reminders = Container.get(ReminderService);
    const actor = await prisma.staff.findUniqueOrThrow({ where: { id: op.manager.id } });
    const staff = { ...actor, operatorName: op.operator.name };
    const sentAt = at('2027-06-15T18:00');
    const failed = await booking(op, '2027-06-16T08:30', { createdAt: at('2027-06-01T10:00') });
    const undelivered = await booking(op, '2027-06-16T09:00', { createdAt: at('2027-06-01T10:00'), name: 'Jean Test' });
    const delivered = await booking(op, '2027-06-16T10:00', { createdAt: at('2027-06-01T10:00'), name: 'Anne Essai' });
    for (const [r, status, lastError] of [
      [failed, 'abandoned', 'sms_gateway_error'],
      [undelivered, 'abandoned', 'sms_not_delivered'],
      [delivered, 'delivered', null],
    ] as const) {
      await prisma.reservation.update({ where: { id: r.id }, data: { reminderSentAt: sentAt } });
      await prisma.smsOutbox.create({
        data: {
          operatorId: op.operator.id,
          reservationId: r.id,
          kind: 'booking_reminder',
          to: '+33612345678',
          bodyHash: 'x',
          provider: 'brevo',
          status,
          lastError,
          createdAt: sentAt,
        },
      });
    }

    const board = await reminders.board(staff, op.parking.id, '2027-06-15', at('2027-06-15T20:30'));
    const byRef = new Map(board.evening.rows.map(row => [row.reservationId, row]));
    expect(byRef.get(failed.id)).toMatchObject({ status: 'failed', canResend: true });
    expect(byRef.get(undelivered.id)).toMatchObject({ status: 'failed', canResend: true });
    expect(byRef.get(delivered.id)).toMatchObject({ status: 'sent', canResend: false });
    expect(board.evening.counts.resendable).toBe(2);

    // By the API: the evening's undelivered ones, the SMS alone, once (the 10-minute guard stops a second click).
    const url = `/api/internal/parkings/${op.parking.id}/reminders/evenings/2027-06-15/resend`;
    const before = smsSent().filter(s => s.tag === 'booking_reminder').length;
    const after = await reminders.resendFailed(staff, op.parking.id, '2027-06-15', at('2027-06-15T20:30'));
    expect(smsSent().filter(s => s.tag === 'booking_reminder').length - before).toBe(2);
    expect(after.evening.counts.resendable).toBe(0);
    await reminders.resendFailed(staff, op.parking.id, '2027-06-15', at('2027-06-15T20:31'));
    expect(smsSent().filter(s => s.tag === 'booking_reminder').length - before).toBe(2);
    const logs = await prisma.auditLog.findMany({ where: { action: 'sms.reminder_sent' } });
    expect(logs.map(l => l.entityId).sort()).toEqual([failed.id, undelivered.id].sort());

    const driver = await addStaff(op.token, 'driver');
    expect((await api().post(url).set(auth(driver.token))).status).toBe(403);
    expect((await api().post(url).set(auth(op.token))).status).toBe(200);
  });
});
