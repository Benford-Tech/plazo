import type { Metadata } from "next";
import { fr } from "./fr";
import { formatEuros } from "./money";
import { PRODUCT_NAME } from "./product";
import type { ParkingResponse } from "./types";
import { LOCALE_TAGS, LOCALES, localizedPath } from "./i18n/locales";
import { currentTag, lp } from "./i18n/runtime";

type OpenGraph = NonNullable<Metadata["openGraph"]>;

/** The social card (brand/png/social-card-1200x630.png, copied to public/brand): the default Open Graph image. */
export const SOCIAL_CARD = { url: "/brand/social-card.png", width: 1200, height: 630, alt: PRODUCT_NAME };

/** Open Graph of a page. A page's openGraph replaces the layout's, so the shared fields are repeated here. */
/** Plazo Pro's social card (choice 1A of 28/10/2026, brand/social-card-pro.html rendered by brand/tools/social-card-pro.mjs). */
export const PRO_SOCIAL_CARD = { url: "/brand/social-card-pro.png", width: 1200, height: 630, alt: `${PRODUCT_NAME} Pro · le logiciel des parkings d’aéroport` };

/** Open Graph of a Plazo Pro page: signed « Plazo Pro », with its own card. */
export function proOpenGraph(fields: OpenGraph): OpenGraph {
  return openGraph({ siteName: `${PRODUCT_NAME} Pro`, images: [PRO_SOCIAL_CARD], ...fields });
}

export function openGraph(fields: OpenGraph): OpenGraph {
  return { siteName: PRODUCT_NAME, locale: currentTag().replace("-", "_"), type: "website", images: [SOCIAL_CARD], ...fields };
}

/** Longest meta description search engines show whole. */
const DESCRIPTION_MAX = 160;

/** A parking page's meta description: its own text cut at a word, or a sentence naming it and its airport. */
export function parkingMetaDescription({ airport, parking }: Pick<ParkingResponse, "airport" | "parking">): string {
  const text = parking.description?.replace(/\s+/g, " ").trim();
  if (!text) return fr.meta.parkingDescription(parking.title, airport.name);
  if (text.length <= DESCRIPTION_MAX) return text;
  const head = text.slice(0, DESCRIPTION_MAX - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > DESCRIPTION_MAX / 2 ? head.slice(0, space) : head).replace(/[\s,;:.]+$/, "")}…`;
}

/**
 * SEO (14/12/2026): the meta description of a parking page. Google showed the start of the parking's own presentation,
 * cut at "Il se trouve au 3 avenue…", for searches about prices and long stays; the snippet now says what those
 * searches look for, from the parking's real data only: shuttle or valet, the shuttle's minutes, the cheapest package.
 * The structured data keeps the parking's own text (parkingMetaDescription).
 */
export function parkingSearchSnippet({ airport, parking }: Pick<ParkingResponse, "airport" | "parking">): string {
  const cheapest = [...(parking.pricing?.tiers ?? [])].sort((a, b) => a.priceCents - b.priceCents || a.days - b.days)[0];
  const shuttle = parking.services.includes("shuttle");
  const text = fr.meta.parkingSnippet({
    parking: parking.title,
    airport: airport.name,
    shuttle,
    valet: parking.services.includes("valet"),
    minutes: shuttle && parking.shuttleMinutes ? parking.shuttleMinutes : null,
    fromPrice: cheapest ? formatEuros(cheapest.priceCents) : null,
    fromDays: cheapest?.days ?? null,
  });
  return cut(text);
}

function cut(text: string): string {
  if (text.length <= DESCRIPTION_MAX) return text;
  const head = text.slice(0, DESCRIPTION_MAX - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > DESCRIPTION_MAX / 2 ? head.slice(0, space) : head).replace(/[\s,;:.]+$/, "")}…`;
}

/**
 * Canonical address of a page in the language being rendered, and the same page in every language (hreflang), French
 * being the x-default (13/11/2026).
 */
export function alternatesFor(path: string): { canonical: string; languages: Record<string, string> } {
  const languages: Record<string, string> = Object.fromEntries(LOCALES.map(locale => [LOCALE_TAGS[locale], localizedPath(locale, path)]));
  languages["x-default"] = path;
  return { canonical: lp(path), languages };
}
