import { lp } from "@/lib/i18n/runtime";
import { fr } from "@/lib/fr";
import type { ParkingSiteInfo, SiteDestination } from "@/lib/types";

/**
 * A parking's site with several pages (24/11/2026, choix B): one page per destination (the airport, each stop of the
 * shuttle), then the questions, the contact and the legal notice. The home page is the page with no name.
 */
export const FIXED_PAGES = ["tarifs", "questions", "contact", "mentions-legales"] as const;
export type FixedPage = (typeof FIXED_PAGES)[number];

/** The address of one of the site's pages (the home page without a name), in the visitor's language. */
export function sitePath(site: ParkingSiteInfo, page?: string | null, hash = ""): string {
  const base = site.links?.base ?? `/s/${site.slug}`;
  return `${lp(`${base}${page ? `/${page}` : ""}` || "/")}${site.links?.query ?? ""}${hash}`;
}

/** The preview key the site's links carry, for the contact form of a preview. */
export const previewKeyOf = (site: ParkingSiteInfo) => new URLSearchParams(site.links?.query ?? "").get("apercu");

/** Every look but the sober one: bands across the page, the booking brought up under the title. */
export const isRich = (site: ParkingSiteInfo) => (site.theme ?? "simple") !== "simple";

export const hasPages = (site: ParkingSiteInfo) => (site.pages?.length ?? 0) > 0;

/** What a page name opens: a destination, a fixed page, or nothing (404). */
export function pageOf(site: ParkingSiteInfo, name: string): { kind: "destination"; destination: SiteDestination } | { kind: FixedPage } | null {
  if (!site.pages?.includes(name)) return null;
  const destination = site.destinations?.find(d => d.slug === name);
  if (destination) return { kind: "destination", destination };
  return (FIXED_PAGES as readonly string[]).includes(name) ? { kind: name as FixedPage } : null;
}

/** The block kinds each page shows, in its own order; the home page shows the manager's order. */
export const PAGE_BLOCKS = {
  destination: ["booking", "steps", "pricing", "faq", "contact"],
  tarifs: ["pricing", "booking", "services", "conditions"],
  questions: ["faq", "contact"],
  contact: ["contact", "access"],
  "mentions-legales": [],
} as const;

/** How far ahead the « Comparatif » look warns of full nights (02/12/2026). */
export const FULL_NIGHTS_AHEAD = 14;

/**
 * « Comparatif » (02/12/2026, after parkingorly.fr): the full nights of the next two weeks, as the warning band says them
 * (« sam. 20 déc., dim. 21 déc. »); null when every night has room. Four named at most, then « … ».
 */
export function fullNightsLabel(full: string[], today: string): string | null {
  const start = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(start)) return null;
  const end = start + FULL_NIGHTS_AHEAD * 86_400_000;
  const nights = [...new Set(full)]
    .map(day => ({ day, at: Date.parse(`${day}T00:00:00Z`) }))
    .filter(n => !Number.isNaN(n.at) && n.at >= start && n.at < end)
    .sort((a, b) => a.at - b.at);
  if (nights.length === 0) return null;
  const d = fr.dates;
  const named = nights.slice(0, 4).map(({ at }) => {
    const date = new Date(at);
    return d.day(d.weekdays[date.getUTCDay()]!, date.getUTCDate(), d.months[date.getUTCMonth()]!);
  });
  return nights.length > 4 ? `${named.join(", ")}…` : named.join(", ");
}
