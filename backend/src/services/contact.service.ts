import { randomBytes } from 'crypto';
import httpStatus from 'http-status';
import { Container, Service } from 'typedi';
import { PRODUCT_NAME, SUPPORT_EMAIL } from '@/config';
import { contactEmail, isRealSupportEmail } from '@/domain/contact';
import { ContactDto } from '@/dtos/contact.dto';
import prisma from '@/database';
import { HttpException } from '@/utils/httpException';
import { logger } from '@/utils/logger';
import { NotificationService } from './notification.service';

/**
 * The name shown in the Reply-To header: without the characters that build a list of addresses (« , », « ; », « < », « @ »…),
 * so that a name such as « Léa, autre@exemple.fr » can never add a recipient to the support's answer.
 */
export function replyToName(name: string): string {
  return name
    .replace(/[<>()[\]\\,;:@"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The link to the message in Plazo, only when absolute (an email cannot follow a relative one). */
const inboxLink = (url: string) => (/^https?:\/\//.test(url) ? url : null);

/**
 * The site's contact form (footer A, 15/10/2026): each message is emailed to the support address of product.json, Reply-To
 * the visitor, through Brevo, and since 07/12/2026 kept for Plateforme › Messages du site (answered from the support address,
 * ContactInboxService). The logs say only a random id (never the name, the address or the text).
 */
@Service()
export class ContactService {
  public notifications = Container.get(NotificationService);
  /** product.json's support address (a placeholder until the real one is known); tests override it. */
  public settings = { supportEmail: SUPPORT_EMAIL };

  /** A real support address, a Brevo key and a sender. */
  public available(): boolean {
    return isRealSupportEmail(this.settings.supportEmail) && this.notifications.canSendEmail();
  }

  public async send(data: ContactDto, now = new Date()): Promise<{ ok: true }> {
    if (data.website?.trim()) {
      logger.info('[Contact] Honeypot filled: nothing sent');
      return { ok: true };
    }
    if (!this.available()) throw new HttpException(httpStatus.CONFLICT, 'Contact form not available', 'contact_unavailable');

    const saved = await prisma.contactMessage.create({
      data: { name: data.name, email: data.email, reference: data.reference ?? null, message: data.message, createdAt: now },
      select: { id: true },
    });
    const id = `contact ${randomBytes(4).toString('hex')}`;
    const message = contactEmail(
      PRODUCT_NAME,
      { name: data.name, email: data.email, reference: data.reference, message: data.message },
      id,
      now,
      inboxLink(this.notifications.proUrl(`/plateforme/messages-site?message=${saved.id}`)),
    );
    const sent = await this.notifications.emailSupport(
      this.settings.supportEmail,
      { email: data.email, name: replyToName(data.name) },
      'contact_form',
      id,
      message,
    );
    // 07/12/2026: the message is kept in Plazo, so the visitor need not send it again when the email to the support fails.
    if (!sent) logger.warn(`[Contact] Email to the support not sent for ${id}: the message waits in Messages du site`);
    return { ok: true };
  }
}
