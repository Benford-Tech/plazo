import httpStatus from 'http-status';
import { Container, Service } from 'typedi';
import { PRODUCT_NAME } from '@/config';
import prisma from '@/database';
import { CONTACT_KEEP_MS, CONTACT_REPLY_MAX, contactReplyEmail, isRealSupportEmail } from '@/domain/contact';
import { AuthenticatedStaff } from '@/interfaces/auth.interface';
import { ValidationException } from '@/middlewares/validation.middleware';
import { HttpException } from '@/utils/httpException';
import { logger } from '@/utils/logger';
import { AuditService } from './audit.service';
import { ContactService } from './contact.service';
import { NotificationService } from './notification.service';

export type ContactView = 'todo' | 'replied' | 'handled';
export const CONTACT_VIEWS: ContactView[] = ['todo', 'replied', 'handled'];
const VIEW_STATUS: Record<ContactView, string> = { todo: 'new', replied: 'replied', handled: 'handled' };

/** The booking a message names (Plazo's reference or a comparator's number), when it is a real one. */
type LinkedBooking = { reference: string; parking: string; operatorId: string } | null;

/** « R7KQ2M », « #5908369 », « AL-884880719 »: case, spaces and « # » ignored, as « Ma réservation » does. */
const normalise = (reference: string) => reference.replace(/[\s#.-]/g, '').toUpperCase();

/**
 * Plateforme › Messages du site (07/12/2026, direction A): the messages of www.plazo.fr's contact form, answered by email
 * from the support address (contact@plazo.fr). The visitor's answer goes to that address, so to the support's mailbox.
 * Reserved to the platform administrators (route); the logs never say a name, an address or a text.
 */
@Service()
export class ContactInboxService {
  public notifications = Container.get(NotificationService);
  public audit = Container.get(AuditService);

  private supportEmail(): string {
    return Container.get(ContactService).settings.supportEmail;
  }

  public async list(view: ContactView) {
    const [rows, grouped] = await Promise.all([
      prisma.contactMessage.findMany({
        where: { status: VIEW_STATUS[view] },
        orderBy: { createdAt: 'desc' },
        take: 300,
        include: { _count: { select: { replies: true } } },
      }),
      prisma.contactMessage.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const count = (status: string) => grouped.find(g => g.status === status)?._count._all ?? 0;
    return {
      data: rows.map(row => ({
        id: row.id,
        name: row.name,
        email: row.email,
        reference: row.reference,
        preview: row.message.slice(0, 160),
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        repliedAt: row.repliedAt?.toISOString() ?? null,
        replies: row._count.replies,
      })),
      counts: { todo: count('new'), replied: count('replied'), handled: count('handled') },
    };
  }

  /** The new messages, for the rail's badge. */
  public async unread(): Promise<number> {
    return prisma.contactMessage.count({ where: { status: 'new' } });
  }

  public async get(id: string) {
    const row = await prisma.contactMessage.findUnique({ where: { id }, include: { replies: { orderBy: { createdAt: 'asc' } } } });
    if (!row) throw new HttpException(httpStatus.NOT_FOUND, 'Message not found', 'not_found');
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      reference: row.reference,
      message: row.message,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      repliedAt: row.repliedAt?.toISOString() ?? null,
      handledAt: row.handledAt?.toISOString() ?? null,
      booking: await this.booking(row.reference),
      replies: row.replies.map(reply => ({
        id: reply.id,
        body: reply.body,
        sentByName: reply.sentByName,
        createdAt: reply.createdAt.toISOString(),
      })),
      from: this.sender(),
      canReply: this.canReply(),
    };
  }

  /** Plazo's reference first, then a comparator's number; nothing when it names no booking, or several. */
  private async booking(reference: string | null): Promise<LinkedBooking> {
    if (!reference) return null;
    const number = normalise(reference);
    if (number.length < 4) return null;
    const select = { reference: true, operatorId: true, parking: { select: { name: true } } } as const;
    const own = await prisma.reservation.findFirst({ where: { reference: number }, select });
    let found = own;
    if (!found) {
      const ids = await prisma.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "reservations"
        WHERE "deletedAt" IS NULL AND "externalReference" IS NOT NULL
          AND upper(regexp_replace("externalReference", '[[:space:]#.-]', '', 'g')) = ${number}
        LIMIT 2`;
      if (ids.length === 1) found = await prisma.reservation.findUnique({ where: { id: ids[0].id }, select });
    }
    return found ? { reference: found.reference, parking: found.parking.name, operatorId: found.operatorId } : null;
  }

  /** « Plazo <contact@plazo.fr> »: the support address of product.json, the sender of every answer. */
  private sender(): string | null {
    const email = this.supportEmail();
    return isRealSupportEmail(email) ? `${PRODUCT_NAME} <${email}>` : null;
  }

  private canReply(): boolean {
    return !!this.sender() && this.notifications.canSendEmail();
  }

  public async reply(actor: AuthenticatedStaff, id: string, input: { text?: unknown }) {
    const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
    if (!text) throw new ValidationException({ text: 'required' });
    if (text.length > CONTACT_REPLY_MAX) throw new ValidationException({ text: 'too_long' });
    const row = await prisma.contactMessage.findUnique({ where: { id } });
    if (!row) throw new HttpException(httpStatus.NOT_FOUND, 'Message not found', 'not_found');
    const from = this.sender();
    if (!from || !this.notifications.canSendEmail()) {
      throw new HttpException(httpStatus.CONFLICT, 'Replies cannot be sent', 'email_unavailable');
    }
    const signature = actor.firstName?.trim() || actor.name?.trim() || PRODUCT_NAME;
    const message = contactReplyEmail(PRODUCT_NAME, {
      name: row.name,
      reference: row.reference,
      reply: text,
      signature,
      original: row.message,
      originalAt: row.createdAt,
    });
    const sent = await this.notifications.emailTraveller(
      { email: row.email, name: row.name },
      'contact_reply',
      `contact ${row.id}`,
      message,
      [],
      {},
      from,
    );
    // 409 rather than 502: Cloudflare replaces a 502's body, and the admin must read why.
    if (!sent) throw new HttpException(httpStatus.CONFLICT, 'The answer could not be sent', 'email_failed');
    const now = new Date();
    await prisma.$transaction([
      prisma.contactReply.create({ data: { messageId: row.id, body: text, sentById: actor.id, sentByName: signature } }),
      prisma.contactMessage.update({ where: { id: row.id }, data: { status: 'replied', repliedAt: now, handledAt: null } }),
    ]);
    await this.record(actor, 'contact_message.replied', row.id);
    return this.get(row.id);
  }

  /** « Marquer comme traité », and back (« À traiter » when nobody answered yet, « Répondus » otherwise). */
  public async setHandled(actor: AuthenticatedStaff, id: string, handled: boolean) {
    const row = await prisma.contactMessage.findUnique({ where: { id }, select: { id: true, repliedAt: true } });
    if (!row) throw new HttpException(httpStatus.NOT_FOUND, 'Message not found', 'not_found');
    await prisma.contactMessage.update({
      where: { id },
      data: handled ? { status: 'handled', handledAt: new Date() } : { status: row.repliedAt ? 'replied' : 'new', handledAt: null },
    });
    await this.record(actor, handled ? 'contact_message.handled' : 'contact_message.reopened', id);
    return this.get(id);
  }

  /** 12 months after the last activity (privacy policy); the replies go with their message. */
  public async purge(now = new Date()): Promise<number> {
    try {
      const { count } = await prisma.contactMessage.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - CONTACT_KEEP_MS) } } });
      return count;
    } catch (error) {
      logger.error(`[Contact] Purge failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      return 0;
    }
  }

  private record(actor: AuthenticatedStaff, action: string, id: string) {
    // The admin's own operator journal, like the platform's other writes; never a name, an address or a text.
    return this.audit.record(
      { id: actor.id, operatorId: actor.actingAs?.realOperatorId ?? actor.operatorId },
      { action, entityType: 'contact_message', entityId: id },
    );
  }
}
