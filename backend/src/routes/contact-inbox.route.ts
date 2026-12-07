import { Router } from 'express';
import { ContactInboxController } from '@/controllers/contact-inbox.controller';
import { Routes } from '@/interfaces/routes.interface';
import { PlatformAdminMiddleware } from '@/middlewares/platform-admin.middleware';

/**
 * @swagger
 * /internal/platform/contact-messages:
 *   get:
 *     tags: [Platform]
 *     summary: Plateforme › Messages du site (07/12/2026) — the messages of www.plazo.fr's contact form
 *     description: "view: todo (new) · replied · handled; 300 at most, newest first. { data, counts: { todo, replied, handled } }"
 *     parameters: [{ in: query, name: view, schema: { type: string, enum: [todo, replied, handled] } }]
 *     responses:
 *       200: { description: The list }
 *       400: { description: "fields.view invalid" }
 * /internal/platform/contact-messages/count:
 *   get:
 *     tags: [Platform]
 *     summary: "The new messages, for the rail's badge: { unread }"
 *     responses:
 *       200: { description: The count }
 * /internal/platform/contact-messages/{id}:
 *   get:
 *     tags: [Platform]
 *     summary: One message with its answers, the booking it names (Plazo's reference or a comparator's number) and the sender
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ data }" }
 *       404: { description: not_found }
 * /internal/platform/contact-messages/{id}/reply:
 *   post:
 *     tags: [Platform]
 *     summary: Answers the visitor by email from the support address (contact@plazo.fr), signed with the admin's first name
 *     description: The message becomes « Répondu »; the visitor's answer goes to the support address. Recorded contact_message.replied.
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, required: [text], properties: { text: { type: string, maxLength: 5000 } } } } }
 *     responses:
 *       200: { description: "{ data } the message" }
 *       400: { description: "fields.text required | too_long" }
 *       404: { description: not_found }
 *       409: { description: "email_unavailable (no support address or Brevo) · email_failed (Brevo refused)" }
 * /internal/platform/contact-messages/{id}/handle:
 *   post:
 *     tags: [Platform]
 *     summary: « Marquer comme traité »
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ data }" }
 *       404: { description: not_found }
 * /internal/platform/contact-messages/{id}/unhandle:
 *   post:
 *     tags: [Platform]
 *     summary: Back to « À traiter » (no answer yet) or « Répondus »
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ data }" }
 *       404: { description: not_found }
 */
export class ContactInboxRoute implements Routes {
  public router = Router();
  public inbox = new ContactInboxController();

  constructor() {
    const base = '/internal/platform/contact-messages';
    this.router.get(base, PlatformAdminMiddleware(), this.inbox.list);
    this.router.get(`${base}/count`, PlatformAdminMiddleware(), this.inbox.count);
    this.router.get(`${base}/:id`, PlatformAdminMiddleware(), this.inbox.get);
    this.router.post(`${base}/:id/reply`, PlatformAdminMiddleware(), this.inbox.reply);
    this.router.post(`${base}/:id/handle`, PlatformAdminMiddleware(), this.inbox.handle);
    this.router.post(`${base}/:id/unhandle`, PlatformAdminMiddleware(), this.inbox.unhandle);
  }
}
