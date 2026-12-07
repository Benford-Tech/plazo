import { Container } from 'typedi';
import prisma from '@/database';
import { contactReplyEmail } from '@/domain/contact';
import { ContactInboxService } from '@/services/contact-inbox.service';
import { ContactService } from '@/services/contact.service';
import { NotificationService } from '@/services/notification.service';
import { api, resetDatabase, setupOperator } from './utils/helpers';

// Plateforme › Messages du site (07/12/2026, direction A): the contact form's messages kept and answered from contact@plazo.fr.

const BREVO_EMAIL = 'https://api.brevo.com/v3/smtp/email';
const notifications = Container.get(NotificationService);
const contactService = Container.get(ContactService);
const defaultNotifications = { ...notifications.settings };
const defaultContact = { ...contactService.settings };

let fetchMock: jest.SpyInstance;
const sent = (tag: string) =>
  fetchMock.mock.calls
    .filter(([u]) => String(u) === BREVO_EMAIL)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, any>)
    .filter(m => (m.tags ?? []).includes(tag));

let ip = 0;
const send = (body: Record<string, unknown>) =>
  api()
    .post('/api/public/contact')
    .set('X-Forwarded-For', `198.51.100.${++ip}`)
    .send({
      name: 'Camille Martin',
      email: 'camille@example.com',
      message: 'Bonjour, je n’ai pas reçu ma confirmation de réservation.',
      ...body,
    });

beforeEach(async () => {
  await resetDatabase();
  Object.assign(notifications.settings, defaultNotifications, {
    apiKey: 'test-brevo-key',
    emailFrom: 'Plazo <bonjour@plazo.test>',
    publicSiteUrl: 'https://site.example',
    proSpaceUrl: 'https://pro.site.example',
  });
  contactService.settings.supportEmail = 'contact@plazo.test';
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ messageId: 'm1' }), { status: 201 }));
});
afterEach(() => {
  fetchMock.mockRestore();
  Object.assign(notifications.settings, defaultNotifications);
  Object.assign(contactService.settings, defaultContact);
  delete process.env.PLATFORM_ADMIN_EMAILS;
});
afterAll(() => prisma.$disconnect());

async function admin() {
  const created = await setupOperator('Plazo (tests)');
  process.env.PLATFORM_ADMIN_EMAILS = created.manager.email;
  return created;
}

describe('Messages du site', () => {
  it('garde le message du formulaire et donne son lien dans le mail au service client', async () => {
    expect((await send({ reference: 'r7kq2m' })).status).toBe(202);
    const row = await prisma.contactMessage.findFirstOrThrow();
    expect(row).toMatchObject({ name: 'Camille Martin', email: 'camille@example.com', reference: 'r7kq2m', status: 'new' });
    const mail = sent('contact_form')[0];
    expect(mail.htmlContent).toContain(`https://pro.site.example/pro/plateforme/messages-site?message=${row.id}`);
  });

  it('liste, ouvre, répond depuis contact@plazo.fr, puis marque comme traité', async () => {
    const { token, manager } = await admin();
    await send({});
    await send({ name: 'Thomas Petit', email: 'thomas@example.com' });
    const auth = { Authorization: `Bearer ${token}` };

    let list = await api().get('/api/internal/platform/contact-messages?view=todo').set(auth);
    expect(list.status).toBe(200);
    expect(list.body.counts).toEqual({ todo: 2, replied: 0, handled: 0 });
    expect((await api().get('/api/internal/platform/contact-messages/count').set(auth)).body).toEqual({ unread: 2 });
    const id = list.body.data.find((m: any) => m.name === 'Camille Martin').id;

    const opened = await api().get(`/api/internal/platform/contact-messages/${id}`).set(auth);
    expect(opened.body.data).toMatchObject({
      message: expect.stringContaining('confirmation'),
      canReply: true,
      from: 'Plazo <contact@plazo.test>',
      replies: [],
    });

    const reply = await api()
      .post(`/api/internal/platform/contact-messages/${id}/reply`)
      .set(auth)
      .send({ text: 'Bonjour Camille,\nje vous la renvoie à l’instant.' });
    expect(reply.status).toBe(200);
    expect(reply.body.data.status).toBe('replied');
    expect(reply.body.data.replies).toEqual([
      expect.objectContaining({ body: 'Bonjour Camille,\nje vous la renvoie à l’instant.', sentByName: manager.firstName }),
    ]);
    const mail = sent('contact_reply')[0];
    expect(mail.sender.email).toBe('contact@plazo.test');
    expect(mail.to[0].email).toBe('camille@example.com');
    expect(mail.subject).toBe('Re: votre message à Plazo');
    expect(mail.textContent).toContain('> Bonjour, je n’ai pas reçu');

    list = await api().get('/api/internal/platform/contact-messages?view=replied').set(auth);
    expect(list.body.counts).toEqual({ todo: 1, replied: 1, handled: 0 });
    expect(list.body.data.map((m: any) => m.id)).toEqual([id]);

    expect((await api().post(`/api/internal/platform/contact-messages/${id}/handle`).set(auth)).body.data.status).toBe('handled');
    expect((await api().post(`/api/internal/platform/contact-messages/${id}/unhandle`).set(auth)).body.data.status).toBe('replied');
    expect(await prisma.auditLog.count({ where: { action: 'contact_message.replied', entityId: id } })).toBe(1);
  });

  it('refus : texte vide ou trop long, Brevo qui refuse (409), loueur ordinaire (403)', async () => {
    const { token } = await admin();
    const other = await setupOperator('Parking Lac');
    await send({});
    const id = (await prisma.contactMessage.findFirstOrThrow()).id;
    const auth = { Authorization: `Bearer ${token}` };
    let res = await api().post(`/api/internal/platform/contact-messages/${id}/reply`).set(auth).send({ text: '  ' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual({ text: 'required' });
    res = await api()
      .post(`/api/internal/platform/contact-messages/${id}/reply`)
      .set(auth)
      .send({ text: 'x'.repeat(5001) });
    expect(res.body.fields).toEqual({ text: 'too_long' });
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 400 }));
    res = await api().post(`/api/internal/platform/contact-messages/${id}/reply`).set(auth).send({ text: 'Bonjour' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('email_failed');
    expect((await prisma.contactMessage.findUniqueOrThrow({ where: { id } })).status).toBe('new');
    res = await api().get('/api/internal/platform/contact-messages').set('Authorization', `Bearer ${other.token}`);
    expect(res.status).toBe(403);
    res = await api().get('/api/internal/platform/contact-messages/clxxxxxxxxxxxxxxxxxxxxxxx').set(auth);
    expect(res.status).toBe(404);
  });

  it('retrouve la réservation nommée (référence Plazo ou numéro du comparateur)', async () => {
    const { token, parking, operator } = await admin();
    await prisma.reservation.create({
      data: {
        operatorId: operator.id,
        parkingId: parking.id,
        reference: 'R7KQ2M',
        externalReference: 'AL-884880719',
        channel: 'aggregator',
        customerName: 'Camille Martin',
        customerFirstName: 'Camille',
        customerLastName: 'Martin',
        customerPhone: '0612345678',
        plate: 'AB-123-CD',
        passengers: 1,
        plateKey: 'AB123CD',
        arrivalAt: new Date('2026-12-20T08:00:00Z'),
        returnAt: new Date('2026-12-27T18:00:00Z'),
      } as any,
    });
    await send({ reference: '# al 884880719' });
    const id = (await prisma.contactMessage.findFirstOrThrow()).id;
    const res = await api().get(`/api/internal/platform/contact-messages/${id}`).set('Authorization', `Bearer ${token}`);
    expect(res.body.data.booking).toEqual({ reference: 'R7KQ2M', parking: parking.name, operatorId: operator.id });
  });

  it('efface 12 mois après la dernière activité', async () => {
    await send({});
    await prisma.$executeRaw`UPDATE contact_messages SET "updatedAt" = now() - interval '366 days'`;
    await send({ name: 'Thomas Petit' });
    expect(await Container.get(ContactInboxService).purge()).toBe(1);
    expect(await prisma.contactMessage.count()).toBe(1);
  });

  it('le mail de réponse échappe le texte et cite le message du visiteur', () => {
    const mail = contactReplyEmail('Plazo', {
      name: 'Camille',
      reference: 'R7KQ2M',
      reply: 'Bonjour <b>Camille</b>',
      signature: 'Joanny',
      original: 'Mon message',
      originalAt: new Date('2026-12-07T08:42:00Z'),
    });
    expect(mail.subject).toBe('Re: votre message à Plazo · R7KQ2M');
    expect(mail.html).toContain('Bonjour &lt;b&gt;Camille&lt;/b&gt;');
    expect(mail.html).toContain('Votre message du lundi 7 décembre 2026 à 09:42');
  });
});
