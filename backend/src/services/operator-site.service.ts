import { randomBytes } from 'crypto';
import httpStatus from 'http-status';
import { Container, Service } from 'typedi';
import { PUBLIC_SITE_URL, SECRET_KEY } from '@/config';
import prisma from '@/database';
import { accentInk, DEFAULT_BOOKING_PAGE_ACCENT, isReservedSlug, readAccent, readSlug, slugFrom } from '@/domain/booking-page';
import { sniffImage } from '@/domain/inspection';
import {
  blocksOf,
  FIXED_SITE_PAGES,
  readBlocks,
  readRating,
  readTheme,
  SITE_ADDON_PRICE_CENTS,
  siteDestinations,
  sitePreviewKey,
  siteUrl,
} from '@/domain/operator-site';
import { AuthenticatedStaff } from '@/interfaces/auth.interface';
import { ValidationException } from '@/middlewares/validation.middleware';
import { HttpException } from '@/utils/httpException';
import { dnsRecordFor, readDomain } from '@/domain/site-domain';
import { contactEmail } from '@/domain/contact';
import { SiteContactDto } from '@/dtos/contact.dto';
import { logger } from '@/utils/logger';
import { isTestOperatorName } from '@/domain/test-feed';
import { AuditService } from './audit.service';
import { replyToName } from './contact.service';
import { NotificationService } from './notification.service';
import { WhatsappInboxService } from './whatsapp-inbox.service';
import { PhotoStorageService, StoredPhoto } from './photo-storage.service';
import { SiteDomainHostService } from './site-domain-host.service';

/** A pending domain is checked again when the page is read, at most this often. */
const DOMAIN_RECHECK_MS = 60_000;

/** The photo behind the site's title: the pro space sends a JPEG of 1 600 px at most. */
export const MAX_SITE_PHOTO_BYTES = 3 * 1024 * 1024;
const SITE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const SITE_PHOTO_FILE = /^[0-9a-f]{18}\.(jpeg|png|webp)$/;

/** The site's own photos, each in its column. */
export type SitePhotoKind = 'hero' | 'team';
const PHOTO_COLUMNS = { hero: 'heroPhotoKey', team: 'teamPhotoKey' } as const;
const fileOf = (key: string) => key.split('/').pop()!;

const notFound = () => new HttpException(httpStatus.NOT_FOUND, 'Site not found', 'not_found');

/**
 * « Mon site » (22/11/2026): the parking's own site, plazo.fr/s/<slug>, made of blocks. Its address and colour are the
 * booking page's (one identity for both); it is a paid extra the platform switches on, and it goes online only with
 * the extra and a published listing. Publishing also opens the booking page, which the « Réserver » block uses.
 */
@Service()
export class OperatorSiteService {
  public audit = Container.get(AuditService);
  public hosts = Container.get(SiteDomainHostService);
  public storage = Container.get(PhotoStorageService);
  public notifications = Container.get(NotificationService);
  public inbox = Container.get(WhatsappInboxService);
  public settings = { siteUrl: PUBLIC_SITE_URL, secret: SECRET_KEY ?? '' };

  private async listingOf(operatorId: string) {
    return prisma.listing.findFirst({
      where: { parking: { operatorId } },
      orderBy: { createdAt: 'asc' },
      select: { slug: true, status: true, title: true, airport: { select: { slug: true, name: true } } },
    });
  }

  private async state(operatorId: string) {
    const [operator, listing] = await Promise.all([
      prisma.operator.findUniqueOrThrow({
        where: { id: operatorId },
        select: { name: true, bookingPageSlug: true, bookingPageAccent: true, bookingPageEnabledAt: true, logoUpdatedAt: true, site: true },
      }),
      this.listingOf(operatorId),
    ]);
    return { operator, listing };
  }

  private toView(operatorId: string, { operator, listing }: Awaited<ReturnType<OperatorSiteService['state']>>) {
    const slug = operator.bookingPageSlug ?? slugFrom(listing?.title || operator.name);
    const site = this.settings.siteUrl;
    const url = site && slug ? siteUrl(site, slug) : null;
    const listingOnline = listing?.status === 'published';
    return {
      slug,
      saved: !!operator.bookingPageSlug,
      accent: operator.bookingPageAccent ?? DEFAULT_BOOKING_PAGE_ACCENT,
      blocks: blocksOf(operator.site?.blocks),
      theme: readTheme(operator.site?.theme) ?? 'simple',
      accent2: operator.site?.accent2 ?? null,
      heroPhotoUrl: operator.site?.heroPhotoKey && slug ? this.photoPath(slug, 'hero', operator.site.heroPhotoKey) : null,
      teamPhotoUrl: operator.site?.teamPhotoKey && slug ? this.photoPath(slug, 'team', operator.site.teamPhotoKey) : null,
      showLogo: !!operator.site?.showLogo,
      hasLogo: !!operator.logoUpdatedAt,
      rating: operator.site?.ratingTenths ? { value: operator.site.ratingTenths / 10, count: operator.site.ratingCount ?? null } : null,
      pages: !!operator.site?.pages,
      published: !!operator.site?.publishedAt,
      listingOnline,
      listingTitle: listing?.title ?? null,
      url,
      // The preview needs a saved address and the listing online (the site reads the public listing).
      previewUrl: url && operator.bookingPageSlug && listingOnline ? `${url}?apercu=${sitePreviewKey(operatorId, this.settings.secret)}` : null,
      addon: {
        active: !!operator.site?.addonAt,
        requestedAt: operator.site?.addonRequestedAt ?? null,
        priceCents: SITE_ADDON_PRICE_CENTS,
      },
      domain: this.domainView(operator.site),
    };
  }

  private photoPath(slug: string, kind: SitePhotoKind, key: string) {
    return `/api/public/sites/${slug}/${kind}/${fileOf(key)}`;
  }

  /**
   * POST /internal/site/hero-photo · team-photo (the image's bytes): the photo behind the title, and (24/11/2026,
   * « ajoute la photo de l'équipe pour Maison ») the photo of the team shown beside the title in the « home » look.
   */
  public async setPhoto(actor: AuthenticatedStaff, kind: SitePhotoKind, body: unknown) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new ValidationException({ photo: 'required' });
    if (body.length > MAX_SITE_PHOTO_BYTES) throw new ValidationException({ photo: 'too_large' });
    const contentType = sniffImage(body);
    if (!contentType || !SITE_PHOTO_TYPES.includes(contentType)) throw new ValidationException({ photo: 'not_an_image' });
    const column = PHOTO_COLUMNS[kind];
    const previous = await prisma.operatorSite.findUnique({
      where: { operatorId: actor.operatorId },
      select: { heroPhotoKey: true, teamPhotoKey: true },
    });
    const key = `operators/${actor.operatorId}/site-${kind}/${randomBytes(9).toString('hex')}.${contentType.split('/')[1]}`;
    await this.storage.put(key, body, contentType);
    await prisma.operatorSite.upsert({
      where: { operatorId: actor.operatorId },
      create: { operatorId: actor.operatorId, [column]: key },
      update: { [column]: key },
    });
    if (previous?.[column]) await this.storage.remove([previous[column]]);
    await this.audit.record(actor, { action: `site.${kind}_photo_set`, entityType: 'operator', entityId: actor.operatorId });
    return this.view(actor);
  }

  /** DELETE /internal/site/hero-photo · team-photo */
  public async removePhoto(actor: AuthenticatedStaff, kind: SitePhotoKind) {
    const column = PHOTO_COLUMNS[kind];
    const current = await prisma.operatorSite.findUnique({
      where: { operatorId: actor.operatorId },
      select: { heroPhotoKey: true, teamPhotoKey: true },
    });
    const key = current?.[column];
    if (key) {
      await prisma.operatorSite.update({ where: { operatorId: actor.operatorId }, data: { [column]: null } });
      await this.storage.remove([key]);
      await this.audit.record(actor, { action: `site.${kind}_photo_removed`, entityType: 'operator', entityId: actor.operatorId });
    }
    return this.view(actor);
  }

  /** GET /public/sites/:slug/hero|team/:file — only the photo in use, by its own file name (a new name at each upload). */
  public async photo(slug: string, kind: SitePhotoKind, file: string): Promise<StoredPhoto> {
    if (!SITE_PHOTO_FILE.test(file)) throw notFound();
    const operator = await prisma.operator.findUnique({
      where: { bookingPageSlug: slug },
      select: { site: { select: { heroPhotoKey: true, teamPhotoKey: true } } },
    });
    const key = operator?.site?.[PHOTO_COLUMNS[kind]];
    const photo = key && fileOf(key) === file ? await this.storage.get(key) : null;
    if (!photo) throw notFound();
    return photo;
  }

  /** GET /public/sites/:slug/logo — the parking's logo, only for a site that chose to show it. */
  public async logo(slug: string): Promise<StoredPhoto> {
    const operator = await prisma.operator.findUnique({
      where: { bookingPageSlug: slug },
      select: { logoKey: true, site: { select: { showLogo: true } } },
    });
    const logo = operator?.logoKey && operator.site?.showLogo ? await this.storage.get(operator.logoKey) : null;
    if (!logo) throw notFound();
    return logo;
  }

  /**
   * GET /public/sites/:slug/icon — the browser tab's icon of the parking's site (25/11/2026, « le favicon prend le logo du
   * client »): the parking's logo, whether or not the site shows it in its header; null without a logo.
   */
  public async icon(slug: string): Promise<StoredPhoto | null> {
    const operator = await prisma.operator.findUnique({ where: { bookingPageSlug: slug }, select: { logoKey: true } });
    return operator?.logoKey ? await this.storage.get(operator.logoKey) : null;
  }

  /** The site's photo, erased with the operator. */
  public async blobKeysOf(operatorId: string): Promise<string[]> {
    const site = await prisma.operatorSite.findUnique({ where: { operatorId }, select: { heroPhotoKey: true, teamPhotoKey: true } });
    return [site?.heroPhotoKey, site?.teamPhotoKey].filter((key): key is string => !!key);
  }

  /** The parking's own domain: the record to create, and where it stands (waiting for its DNS, for its attachment, active). */
  private domainView(site: { domain: string | null; domainActiveAt: Date | null; domainCheckedAt: Date | null; domainIssue: string | null } | null) {
    if (!site?.domain) return null;
    return {
      name: site.domain,
      record: dnsRecordFor(site.domain),
      active: !!site.domainActiveAt,
      issue: site.domainActiveAt ? null : (site.domainIssue ?? 'dns_missing'),
      checkedAt: site.domainCheckedAt,
      // Without the hosting's token, Plazo's team attaches the name once its DNS is in place.
      automatic: this.hosts.automatic,
    };
  }

  /** PUT /internal/site/domain { domain }: set the parking's own domain (null or empty removes it). Not part of the paid
   * option (23/11/2026, « le nom de domaine ne fait pas partie de l'option »): any manager sets it; it opens the site once
   * the site is online, which still needs the option. */
  public async setDomain(actor: AuthenticatedStaff, value: unknown) {
    const { operator } = await this.state(actor.operatorId);
    const previous = operator.site?.domain ?? null;
    if (value === null || value === '' || value === undefined) {
      if (previous) {
        await prisma.operatorSite.update({
          where: { operatorId: actor.operatorId },
          data: { domain: null, domainSetAt: null, domainActiveAt: null, domainCheckedAt: null, domainIssue: null },
        });
        await this.hosts.detach(previous);
        await this.audit.record(actor, { action: 'site.domain_removed', entityType: 'operator', entityId: actor.operatorId });
      }
      return this.view(actor);
    }
    const domain = readDomain(value);
    if (!domain) throw new ValidationException({ domain: 'invalid' });
    if (domain !== previous) {
      const taken = await prisma.operatorSite.findFirst({ where: { domain, NOT: { operatorId: actor.operatorId } }, select: { id: true } });
      if (taken) throw new ValidationException({ domain: 'taken' });
      const data = { domain, domainSetAt: new Date(), domainActiveAt: null, domainCheckedAt: null, domainIssue: 'dns_missing' };
      await prisma.operatorSite.upsert({ where: { operatorId: actor.operatorId }, create: { operatorId: actor.operatorId, ...data }, update: data });
      if (previous) await this.hosts.detach(previous);
      await this.audit.record(actor, { action: 'site.domain_set', entityType: 'operator', entityId: actor.operatorId });
    }
    return this.checkDomain(actor);
  }

  /** POST /internal/site/domain/check: read the DNS again, attach the name when Plazo can, and say where it stands. */
  public async checkDomain(actor: AuthenticatedStaff) {
    await this.refreshDomain(actor.operatorId);
    return this.view(actor);
  }

  private async refreshDomain(operatorId: string) {
    const site = await prisma.operatorSite.findUnique({ where: { operatorId }, select: { domain: true, domainActiveAt: true } });
    if (!site?.domain) return;
    const now = new Date();
    const dnsState = await this.hosts.dns(site.domain);
    if (dnsState !== 'ok') {
      // The DNS no longer points here: the name stops opening the site until it is back.
      await prisma.operatorSite.update({ where: { operatorId }, data: { domainCheckedAt: now, domainIssue: dnsState, domainActiveAt: null } });
      return;
    }
    if (!this.hosts.automatic) {
      // The DNS is right; the platform attaches the name by hand and marks it (setDomainActive).
      await prisma.operatorSite.update({
        where: { operatorId },
        data: { domainCheckedAt: now, domainIssue: site.domainActiveAt ? null : 'not_attached' },
      });
      return;
    }
    const attached = await this.hosts.attach(site.domain);
    await prisma.operatorSite.update({
      where: { operatorId },
      data: {
        domainCheckedAt: now,
        domainIssue: attached === 'active' ? null : attached,
        domainActiveAt: attached === 'active' ? (site.domainActiveAt ?? now) : null,
      },
    });
  }

  /** Plateforme: the name is attached at the hosting (by hand, without the token) or taken off. */
  public async setDomainActive(actor: AuthenticatedStaff, operatorId: string, active: unknown) {
    if (typeof active !== 'boolean') throw new ValidationException({ active: 'invalid' });
    const site = await prisma.operatorSite.findUnique({ where: { operatorId }, select: { domain: true, domainActiveAt: true } });
    if (!site?.domain) throw new HttpException(httpStatus.CONFLICT, 'No domain set', 'no_domain');
    await prisma.operatorSite.update({
      where: { operatorId },
      data: { domainActiveAt: active ? (site.domainActiveAt ?? new Date()) : null, domainIssue: active ? null : 'not_attached' },
    });
    await this.audit.record(actor, { action: 'site.domain_marked', entityType: 'operator', entityId: operatorId, details: { active } });
    return this.platformView(operatorId);
  }

  /** GET /public/site-domains/:host: the site a parking's own host opens (online, name active), for the site's router. */
  public async byDomain(host: string) {
    const domain = readDomain(host);
    if (!domain) throw notFound();
    const site = await prisma.operatorSite.findUnique({
      where: { domain },
      select: {
        domainActiveAt: true,
        publishedAt: true,
        pages: true,
        operatorId: true,
        operator: { select: { bookingPageSlug: true, status: true, archivedAt: true } },
      },
    });
    if (
      !site?.domainActiveAt ||
      !site.publishedAt ||
      !site.operator.bookingPageSlug ||
      site.operator.status !== 'active' ||
      site.operator.archivedAt
    ) {
      throw notFound();
    }
    // The pages the host answers besides its home page; every other path is Plazo's own.
    return { slug: site.operator.bookingPageSlug, pages: site.pages ? await this.pageSlugs(site.operatorId) : [] };
  }

  /**
   * GET /public/sites (25/11/2026, SEO « A »): the sites online, for the sitemaps. A site with its own domain is listed
   * with it (plazo.fr/s/<slug> sends there); demo and test operators stay out (their pages are not indexed).
   */
  public async listOnline() {
    const sites = await prisma.operatorSite.findMany({
      where: {
        publishedAt: { not: null },
        operator: { status: 'active', archivedAt: null, isDemo: false, prospectDemo: false, bookingPageSlug: { not: null } },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        operatorId: true,
        pages: true,
        domain: true,
        domainActiveAt: true,
        updatedAt: true,
        operator: { select: { name: true, bookingPageSlug: true } },
      },
    });
    const out: { slug: string; domain: string | null; pages: string[]; updatedAt: Date }[] = [];
    for (const site of sites) {
      if (isTestOperatorName(site.operator.name)) continue;
      // The site shows nothing without a published listing.
      const listed = await prisma.listing.count({ where: { status: 'published', parking: { operatorId: site.operatorId } } });
      if (!listed) continue;
      out.push({
        slug: site.operator.bookingPageSlug!,
        domain: site.domainActiveAt ? site.domain : null,
        // The legal notice is not indexed.
        pages: site.pages ? (await this.pageSlugs(site.operatorId)).filter(p => p !== 'mentions-legales') : [],
        updatedAt: site.updatedAt,
      });
    }
    return out;
  }

  public async view(actor: AuthenticatedStaff) {
    const state = await this.state(actor.operatorId);
    const site = state.operator.site;
    // A domain still waiting is checked again when the manager looks (he has just set his DNS).
    if (site?.domain && !site.domainActiveAt && (!site.domainCheckedAt || Date.now() - site.domainCheckedAt.getTime() > DOMAIN_RECHECK_MS)) {
      await this.refreshDomain(actor.operatorId);
      return this.toView(actor.operatorId, await this.state(actor.operatorId));
    }
    return this.toView(actor.operatorId, state);
  }

  /**
   * PUT /internal/site { blocks?, slug?, accent?, published?, theme?, accent2?, showLogo?, rating?, pages? }: absent
   * fields unchanged; accent2 and rating null clear them.
   */
  public async update(
    actor: AuthenticatedStaff,
    body: {
      blocks?: unknown;
      slug?: unknown;
      accent?: unknown;
      published?: unknown;
      theme?: unknown;
      accent2?: unknown;
      showLogo?: unknown;
      rating?: unknown;
      pages?: unknown;
    },
  ) {
    const state = await this.state(actor.operatorId);
    const current = this.toView(actor.operatorId, state);
    const fields: Record<string, string> = {};
    const slug = body.slug === undefined ? current.slug : readSlug(body.slug);
    if (!slug) fields.slug = 'invalid';
    else if (isReservedSlug(slug)) fields.slug = 'reserved';
    const accent = body.accent === undefined ? current.accent : readAccent(body.accent);
    if (!accent) fields.accent = 'invalid';
    const read = body.blocks === undefined ? { blocks: current.blocks } : readBlocks(body.blocks);
    if ('error' in read) fields.blocks = read.error;
    const theme = body.theme === undefined ? current.theme : readTheme(body.theme);
    if (!theme) fields.theme = 'invalid';
    const accent2 = body.accent2 === undefined ? current.accent2 : body.accent2 === null || body.accent2 === '' ? null : readAccent(body.accent2);
    if (body.accent2 && !accent2) fields.accent2 = 'invalid';
    const rating =
      body.rating === undefined
        ? { tenths: state.operator.site?.ratingTenths ?? null, count: state.operator.site?.ratingCount ?? null }
        : readRating(body.rating);
    if ('error' in rating) fields[rating.error] = 'invalid';
    const look = {
      theme: theme ?? 'simple',
      accent2,
      showLogo: body.showLogo === undefined ? current.showLogo : body.showLogo === true,
      ratingTenths: 'error' in rating ? null : rating.tenths,
      ratingCount: 'error' in rating ? null : rating.count,
      pages: body.pages === undefined ? current.pages : body.pages === true,
    };
    const published = body.published === undefined ? current.published : body.published === true;
    if (published && !current.addon.active) fields.published = 'addon_required';
    else if (published && !current.listingOnline) fields.published = 'listing_offline';
    if (Object.keys(fields).length) throw new ValidationException(fields);

    const taken = await prisma.operator.findFirst({ where: { bookingPageSlug: slug!, NOT: { id: actor.operatorId } }, select: { id: true } });
    if (taken) throw new ValidationException({ slug: 'taken' });
    const blocks = 'blocks' in read ? read.blocks : current.blocks;
    const publishedAt = published ? (state.operator.site?.publishedAt ?? new Date()) : null;
    await prisma.$transaction([
      prisma.operator.update({
        where: { id: actor.operatorId },
        data: {
          bookingPageSlug: slug,
          bookingPageAccent: accent,
          // The « Réserver » block books through the booking page: an online site opens it.
          ...(published && !state.operator.bookingPageEnabledAt ? { bookingPageEnabledAt: new Date() } : {}),
        },
      }),
      prisma.operatorSite.upsert({
        where: { operatorId: actor.operatorId },
        create: { operatorId: actor.operatorId, blocks: blocks as object[], ...look },
        update: { blocks: blocks as object[], ...look },
      }),
      // Apart from the upsert: Postgres checks « online needs the extra » on the row an upsert would insert, even when
      // the row exists and is only updated.
      prisma.operatorSite.updateMany({ where: { operatorId: actor.operatorId }, data: { publishedAt } }),
    ]);
    await this.audit.record(actor, {
      action: 'site.updated',
      entityType: 'operator',
      entityId: actor.operatorId,
      details: { slug, accent, published, theme: look.theme, pages: look.pages, blocks: blocks.filter(b => b.enabled).map(b => b.kind) },
    });
    return this.view(actor);
  }

  /** « Demander mon site »: the manager asks for the extra; the platform sees it in « À traiter ». */
  public async request(actor: AuthenticatedStaff) {
    const now = new Date();
    await prisma.operatorSite.upsert({
      where: { operatorId: actor.operatorId },
      create: { operatorId: actor.operatorId, addonRequestedAt: now },
      update: { addonRequestedAt: now },
    });
    await this.audit.record(actor, { action: 'site.addon_requested', entityType: 'operator', entityId: actor.operatorId });
    return this.view(actor);
  }

  /** Plateforme › loueur: the extra's state. */
  public async platformView(operatorId: string) {
    const operator = await prisma.operator.findUnique({ where: { id: operatorId }, select: { id: true } });
    if (!operator) throw notFound();
    const view = this.toView(operatorId, await this.state(operatorId));
    return { addon: view.addon, published: view.published, url: view.saved ? view.url : null, domain: view.domain };
  }

  /** The platform switches the extra on or off; off takes the site offline (the blocks stay). */
  public async setAddon(actor: AuthenticatedStaff, operatorId: string, active: unknown) {
    if (typeof active !== 'boolean') throw new ValidationException({ active: 'invalid' });
    const operator = await prisma.operator.findUnique({ where: { id: operatorId }, select: { id: true, site: { select: { addonAt: true } } } });
    if (!operator) throw notFound();
    const addonAt = active ? (operator.site?.addonAt ?? new Date()) : null;
    await prisma.operatorSite.upsert({
      where: { operatorId },
      create: { operatorId, addonAt },
      update: { addonAt, addonRequestedAt: active ? null : undefined, ...(active ? {} : { publishedAt: null }) },
    });
    await this.audit.record(actor, { action: 'site.addon_set', entityType: 'operator', entityId: operatorId, details: { active } });
    return this.platformView(operatorId);
  }

  private async destinationsOf(parkingId: string, airportName: string) {
    const stops = await prisma.shuttleStop.findMany({
      where: { parkingId },
      select: { name: true, kind: true, instructions: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return siteDestinations(airportName, stops);
  }

  private async pageSlugs(operatorId: string): Promise<string[]> {
    const listing = await prisma.listing.findFirst({
      where: { status: 'published', parking: { operatorId } },
      orderBy: { createdAt: 'asc' },
      select: { parkingId: true, airport: { select: { name: true } } },
    });
    if (!listing) return [];
    return [...(await this.destinationsOf(listing.parkingId, listing.airport.name)).map(d => d.slug), ...FIXED_SITE_PAGES];
  }

  /**
   * What a slug opens for the site: the listing it shows and its enabled blocks. Offline, only the manager's preview
   * key opens it. 404 for anything else (unknown slug, operator not active, listing not published).
   */
  public async publicSite(slug: string, previewKey?: string) {
    const clean = readSlug(slug);
    if (!clean || clean !== slug) throw notFound();
    const operator = await prisma.operator.findUnique({
      where: { bookingPageSlug: clean },
      select: {
        id: true,
        bookingPageAccent: true,
        bookingPageEnabledAt: true,
        status: true,
        archivedAt: true,
        logoUpdatedAt: true,
        billingLegalName: true,
        billingAddress: true,
        billingSiret: true,
        billingVatNumber: true,
        site: true,
      },
    });
    if (!operator || operator.status !== 'active' || operator.archivedAt) throw notFound();
    const online = !!operator.site?.publishedAt;
    // 03/12/2026 (« l'aperçu ne se met pas à jour directement »): the key opens the preview of a site online too, so that
    // « Mon site » can draw its changes before « Enregistrer » (the page without the key stays the site as saved).
    const preview = !!previewKey && previewKey === sitePreviewKey(operator.id, this.settings.secret);
    if (!online && !preview) throw notFound();
    const listing = await prisma.listing.findFirst({
      where: { status: 'published', parking: { operatorId: operator.id } },
      orderBy: { createdAt: 'asc' },
      select: { slug: true, title: true, parkingId: true, airport: { select: { slug: true, name: true } } },
    });
    if (!listing) throw notFound();
    const accent = operator.bookingPageAccent ?? DEFAULT_BOOKING_PAGE_ACCENT;
    const site = operator.site;
    const destinations = await this.destinationsOf(listing.parkingId, listing.airport.name);
    const accent2 = site?.accent2 ?? null;
    return {
      slug: clean,
      title: listing.title,
      airport: listing.airport.slug,
      airportName: listing.airport.name,
      parking: listing.slug,
      accent,
      accentInk: accentInk(accent),
      blocks: blocksOf(operator.site?.blocks).filter(b => b.enabled),
      theme: readTheme(site?.theme) ?? 'simple',
      accent2,
      accent2Ink: accent2 ? accentInk(accent2) : null,
      heroPhotoUrl: site?.heroPhotoKey ? this.photoPath(clean, 'hero', site.heroPhotoKey) : null,
      teamPhotoUrl: site?.teamPhotoKey ? this.photoPath(clean, 'team', site.teamPhotoKey) : null,
      logoUrl: site?.showLogo && operator.logoUpdatedAt ? `/api/public/sites/${clean}/logo?v=${operator.logoUpdatedAt.getTime()}` : null,
      // 25/11/2026: the tab's icon is the parking's logo when it has one (Plazo's otherwise).
      iconUrl: operator.logoUpdatedAt ? `/api/public/sites/${clean}/icon?v=${operator.logoUpdatedAt.getTime()}` : null,
      rating: site?.ratingTenths ? { value: site.ratingTenths / 10, count: site.ratingCount ?? null } : null,
      destinations,
      // Several pages: one per destination, then the questions, the contact and the legal notice.
      pages: site?.pages ? [...destinations.map(d => d.slug), ...FIXED_SITE_PAGES] : [],
      // Who runs the site, for its legal notice: what the parking typed for its invoices.
      legal: {
        name: operator.billingLegalName,
        address: operator.billingAddress,
        siret: operator.billingSiret,
        vatNumber: operator.billingVatNumber,
      },
      // The booking block takes bookings only once the booking page is open (always, for a site online).
      bookable: !!operator.bookingPageEnabledAt,
      preview,
      online,
      // The parking's own host, once it serves the site: the site's one address (plazo.fr/s/<slug> sends there).
      domain: online && operator.site?.domainActiveAt ? operator.site.domain : null,
    };
  }

  /**
   * POST /public/sites/:slug/contact (24/11/2026, « tout »): the contact form of the parking's own site. The message goes
   * into « Messages » (a `site:` conversation, pushed to the team) and by e-mail to the managers, Reply-To the visitor.
   * Only a site online, or its preview with the manager's key. The honeypot answers the same and keeps nothing.
   */
  public async contact(slug: string, data: SiteContactDto, previewKey?: string, now = new Date()) {
    const clean = slug.trim().toLowerCase();
    const operator = await prisma.operator.findUnique({
      where: { bookingPageSlug: clean },
      select: { id: true, status: true, archivedAt: true, site: { select: { publishedAt: true } } },
    });
    if (!operator || operator.status !== 'active' || operator.archivedAt) throw notFound();
    const online = !!operator.site?.publishedAt;
    const preview = !!previewKey && previewKey === sitePreviewKey(operator.id, this.settings.secret);
    if (!online && !preview) throw notFound();
    if (data.website?.trim()) return { ok: true as const };
    const listing = await prisma.listing.findFirst({
      where: { parking: { operatorId: operator.id } },
      orderBy: { createdAt: 'asc' },
      select: { title: true },
    });
    const visitor = { name: data.name, email: data.email, phone: data.phone ?? null, reference: data.reference ?? null, message: data.message };
    await this.inbox.siteWrite(operator.id, visitor, now);
    const managers = await prisma.staff.findMany({
      where: { operatorId: operator.id, role: 'manager', isActive: true, NOT: { email: { endsWith: '.invalid' } } },
      select: { email: true },
      take: 5,
    });
    const id = `site contact ${randomBytes(4).toString('hex')}`;
    const message = contactEmail(
      listing?.title ?? 'votre parking',
      {
        name: data.name,
        email: data.email,
        reference: data.reference,
        message: data.phone ? `Téléphone : ${data.phone}\n\n${data.message}` : data.message,
      },
      id,
      now,
    );
    for (const manager of managers) {
      const sent = await this.notifications.emailSupport(
        manager.email,
        { email: data.email, name: replyToName(data.name) },
        'site_contact',
        id,
        message,
      );
      if (!sent) logger.warn(`[Site] ${id}: e-mail to a manager not sent`);
    }
    return { ok: true as const };
  }
}
