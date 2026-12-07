import { Request, Response } from 'express';
import { Container } from 'typedi';
import { RequestWithStaffSession } from '@/middlewares/staff-auth.middleware';
import { ValidationException } from '@/middlewares/validation.middleware';
import { CONTACT_VIEWS, ContactInboxService, ContactView } from '@/services/contact-inbox.service';
import catchAsync from '@/utils/catchAsync';

const idOf = (req: Request) => {
  const id = String(req.params.id ?? '');
  if (!/^[a-z0-9]{10,40}$/i.test(id)) throw new ValidationException({ id: 'invalid' });
  return id;
};

/** Plateforme › Messages du site (07/12/2026, direction A). */
export class ContactInboxController {
  public inbox = Container.get(ContactInboxService);

  /** GET /internal/platform/contact-messages?view=todo|replied|handled */
  public list = catchAsync(async (req: Request, res: Response) => {
    const view = (typeof req.query.view === 'string' ? req.query.view : 'todo') as ContactView;
    if (!CONTACT_VIEWS.includes(view)) throw new ValidationException({ view: 'invalid' });
    res.set('Cache-Control', 'no-store');
    res.json(await this.inbox.list(view));
  });

  /** GET /internal/platform/contact-messages/count */
  public count = catchAsync(async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json({ unread: await this.inbox.unread() });
  });

  /** GET /internal/platform/contact-messages/:id */
  public get = catchAsync(async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json({ data: await this.inbox.get(idOf(req)) });
  });

  /** POST /internal/platform/contact-messages/:id/reply { text } */
  public reply = catchAsync(async (req: RequestWithStaffSession, res: Response) => {
    res.json({ data: await this.inbox.reply(req.staff, idOf(req), req.body ?? {}) });
  });

  /** POST /internal/platform/contact-messages/:id/handle */
  public handle = catchAsync(async (req: RequestWithStaffSession, res: Response) => {
    res.json({ data: await this.inbox.setHandled(req.staff, idOf(req), true) });
  });

  /** POST /internal/platform/contact-messages/:id/unhandle */
  public unhandle = catchAsync(async (req: RequestWithStaffSession, res: Response) => {
    res.json({ data: await this.inbox.setHandled(req.staff, idOf(req), false) });
  });
}
