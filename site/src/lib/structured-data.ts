// schema.org data (JSON-LD) for search engines: it only restates what the page shows.
import { fromPriceUnit, serviceLabel } from "./fr";
import { type FooterConfig, footerConfig } from "./footer";
import { formatEuros } from "./money";
import { hasSupportEmail, PRODUCT_NAME, SUPPORT_EMAIL } from "./product";
import type { AirportResponse, ParkingResponse } from "./types";
import { LOCALE_TAGS, LOCALES } from "./i18n/locales";

export type JsonLdObject = Record<string, unknown>;

const CONTEXT = "https://schema.org";

/** Absolute address of a path of the site ("/" stays the bare origin plus "/"). */
function absolute(base: string, path: string): string {
  return path.startsWith("http") ? path : `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

/**
 * The publisher of the site (home page only). The social accounts and the service client's line of the footer (A,
 * 15/10/2026) are added once product.json gives them.
 */
export function organizationLd(base: string, footer: FooterConfig = footerConfig()): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    "@id": `${base}/#organization`,
    name: PRODUCT_NAME,
    url: `${base}/`,
    logo: `${base}/apple-icon.png`,
    ...(hasSupportEmail() ? { email: SUPPORT_EMAIL } : {}),
    ...(footer.social.length ? { sameAs: footer.social.map(s => s.url) } : {}),
    ...(footer.phone
      ? { contactPoint: { "@type": "ContactPoint", contactType: "customer service", telephone: footer.phone.href.slice("tel:".length), availableLanguage: "fr" } }
      : {}),
  };
}

/** The site itself (home page only). */
export function websiteLd(base: string): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "WebSite",
    "@id": `${base}/#website`,
    name: PRODUCT_NAME,
    url: `${base}/`,
    inLanguage: LOCALES.map(locale => LOCALE_TAGS[locale]),
    publisher: { "@id": `${base}/#organization` },
  };
}

/** The questions and answers shown on the page. */
export function faqLd(faq: [string, string][]): JsonLdObject | null {
  if (faq.length === 0) return null;
  return {
    "@context": CONTEXT,
    "@type": "FAQPage",
    mainEntity: faq.map(([question, answer]) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

/** The airport's partner parkings, in the page's order. Demo parkings are fictional: never described to search engines. */
export function parkingListLd(base: string, { airport, listings }: Pick<AirportResponse, "airport" | "listings">): JsonLdObject | null {
  const real = listings.filter(listing => !listing.isDemo);
  if (real.length === 0) return null;
  return {
    "@context": CONTEXT,
    "@type": "ItemList",
    name: `Parkings à l’aéroport de ${airport.name}`,
    itemListElement: real.map((listing, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: absolute(base, `/${airport.slug}/${listing.slug}`),
      name: listing.title,
    })),
  };
}

/** A guide page (09/10/2026): an article written by the site, with its dates. */
export function articleLd(base: string, page: { title: string; description: string; path: string; published: string; updated: string }): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "Article",
    headline: page.title,
    description: page.description,
    inLanguage: "fr-FR",
    datePublished: page.published,
    dateModified: page.updated,
    mainEntityOfPage: absolute(base, page.path),
    author: { "@type": "Organization", name: PRODUCT_NAME, url: `${base}/` },
    publisher: { "@type": "Organization", name: PRODUCT_NAME, url: `${base}/`, logo: { "@type": "ImageObject", url: `${base}/apple-icon.png` } },
  };
}

export function breadcrumbLd(base: string, items: { name: string; path: string }[]): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({ "@type": "ListItem", position: i + 1, name: item.name, item: absolute(base, item.path) })),
  };
}

/**
 * A French address typed in one line (« 3 avenue Maréchal Juin 69720 Saint-Laurent-de-Mure ») as a schema.org PostalAddress,
 * which Google reads for local results; anything it cannot split stays the plain text.
 */
export function postalAddress(text: string): JsonLdObject | string {
  const line = text.replace(/\s+/g, " ").trim();
  const match = /^(.*?)[,\s]+(\d{5})\s+(.+?)(?:,?\s*france)?$/i.exec(line);
  if (!match || !match[1].trim()) return line;
  const locality = match[3]
    .trim()
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toUpperCase())
    .replace(/-(De|Du|Des|La|Le|Les|Sur|Sous|En|Lès|Lés)-/g, m => m.toLowerCase());
  return {
    "@type": "PostalAddress",
    streetAddress: match[1].replace(/,\s*$/, "").trim(),
    postalCode: match[2],
    addressLocality: locality,
    addressCountry: "FR",
  };
}

/** A parking's page: the place, its services and its lowest price ("dès …"). Null for a demo parking.
 * No link to the airport as a place: these parkings are outside it, at a shuttle's ride. */
export function parkingLd(base: string, { airport, parking }: Pick<ParkingResponse, "airport" | "parking">, description: string): JsonLdObject | null {
  if (parking.isDemo) return null;
  const cheapest = [...parking.pricing.tiers].sort((a, b) => a.priceCents - b.priceCents || a.days - b.days)[0];
  const url = absolute(base, `/${airport.slug}/${parking.slug}`);
  return {
    "@context": CONTEXT,
    "@type": ["ParkingFacility", "LocalBusiness"],
    "@id": `${url}#parking`,
    name: parking.title,
    url,
    description,
    ...(parking.photos.length > 0 ? { image: parking.photos.map(photo => absolute(base, photo)) } : {}),
    ...(parking.address ? { address: postalAddress(parking.address) } : {}),
    ...(parking.location ? { geo: { "@type": "GeoCoordinates", latitude: parking.location.lat, longitude: parking.location.lng } } : {}),
    ...(parking.phone ? { telephone: parking.phone } : {}),
    ...(parking.services.includes("open_24h") ? { openingHours: "Mo-Su 00:00-23:59" } : {}),
    ...(cheapest ? { priceRange: `dès ${formatEuros(cheapest.priceCents)} ${fromPriceUnit(cheapest.days)}`.trim() } : {}),
    ...(parking.services.length > 0
      ? { amenityFeature: parking.services.map(service => ({ "@type": "LocationFeatureSpecification", name: serviceLabel(service), value: true })) }
      : {}),
  };
}

/** The JSON of a <script type="application/ld+json">, safe inside HTML (no "</script>" can close it early). */
export function jsonLdScript(data: JsonLdObject | JsonLdObject[]): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * Plazo Pro, the software sold to the parkings (pro.plazo.fr, 28/10/2026 SEO audit): web, iPhone and Android, with the
 * monthly price range of its plans (excluding VAT, as the pricing page says).
 */
export function proSoftwareLd(home: string, plans: { name: string; monthlyCents: number }[], publisher: string): JsonLdObject {
  const prices = plans.map(p => p.monthlyCents / 100);
  return {
    "@context": CONTEXT,
    "@type": "SoftwareApplication",
    "@id": `${home}#software`,
    name: `${PRODUCT_NAME} Pro`,
    url: home,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Logiciel de gestion de parking d’aéroport",
    operatingSystem: "Web, iOS, Android",
    inLanguage: "fr-FR",
    description:
      "Logiciel pour les parkings d’aéroport avec navette et voiturier : réservations de tous les canaux, plan du parking, navette, contrat et état des lieux.",
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "EUR",
      lowPrice: Math.min(...prices),
      highPrice: Math.max(...prices),
      offerCount: plans.length,
      offers: plans.map(p => ({
        "@type": "Offer",
        name: p.name,
        price: p.monthlyCents / 100,
        priceCurrency: "EUR",
        priceSpecification: { "@type": "UnitPriceSpecification", price: p.monthlyCents / 100, priceCurrency: "EUR", unitCode: "MON", valueAddedTaxIncluded: false },
      })),
    },
    ...(publisher ? { publisher: { "@type": "Organization", name: publisher } } : {}),
    // 06/12/2026: Plazo Pro's LinkedIn page (product.json › social), its official profile for search engines.
    ...(footerConfig().social.length ? { sameAs: footerConfig().social.map(s => s.url) } : {}),
  };
}
