import { fr } from "../fr";
import { GUIDE_TOPICS } from "../guides/topics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatEuros } from "../money";
import { parkingMetaDescription, parkingSearchSnippet, parkingSearchTitle } from "../seo";
import { articleLd, breadcrumbLd, faqLd, jsonLdScript, organizationLd, parkingListLd, parkingLd, postalAddress, websiteLd } from "../structured-data";
import { COMPANY } from "../product";
import type { AirportResponse, ParkingResponse } from "../types";

const BASE = "https://www.plazo.test";
const airport = { code: "LYS", name: "Lyon Saint-Exupéry", city: "Lyon", slug: "lyon-saint-exupery", timezone: "Europe/Paris" };

const listing = (over: Partial<AirportResponse["listings"][number]>): AirportResponse["listings"][number] => ({
  slug: "parkair",
  title: "Parkair",
  services: ["shuttle"],
  shuttleMinutes: 8,
  distanceKm: 4,
  openingHours: null,
  cancellationPolicy: "free_24h",
  photo: null,
  fromPriceCents: 1500,
  fromDays: 1,
  ...over,
});

const parking = (over: Partial<ParkingResponse["parking"]> = {}): Pick<ParkingResponse, "airport" | "parking"> => ({
  airport,
  parking: {
    ...listing({}),
    description: "Parking clos à Colombier-Saugnieu, navette gratuite vers les terminaux.",
    photos: ["/photos/a.jpg", "https://cdn.example.com/b.jpg"],
    address: "12 route de Lyon, 69124 Colombier-Saugnieu",
    phone: "+33 4 00 00 00 00",
    location: { lat: 45.72, lng: 5.08 },
    services: ["shuttle", "open_24h", "fenced"],
    pricing: { tiers: [{ days: 8, priceCents: 4500 }, { days: 1, priceCents: 1500 }], extraDayPriceCents: 500 },
    ...over,
  },
});

describe("structured data (schema.org)", () => {
  it("describes the publisher and the site on the home page", () => {
    expect(organizationLd(BASE)).toMatchObject({ "@type": "Organization", "@id": `${BASE}/#organization`, url: `${BASE}/`, logo: `${BASE}/apple-icon.png` });
    expect(websiteLd(BASE)).toMatchObject({ "@type": "WebSite", url: `${BASE}/`, inLanguage: ["fr-FR", "en-GB", "de-DE", "es-ES", "pt-PT", "pl-PL", "ro-RO", "ru-RU", "uk-UA"], publisher: { "@id": `${BASE}/#organization` } });
  });

  it("adds the footer's social accounts and service line once product.json gives them (A, 15/10/2026)", () => {
    const none = { phone: null, contactForm: null, social: [], newsletter: false, company: COMPANY };
    expect(organizationLd(BASE, none)).not.toHaveProperty("sameAs");
    expect(organizationLd(BASE, none)).not.toHaveProperty("contactPoint");
    const given = {
      ...none,
      phone: { display: "04 78 00 00 00", href: "tel:0478000000", hours: null },
      social: [{ network: "instagram" as const, label: "Instagram", url: "https://www.instagram.com/plazo" }],
    };
    expect(organizationLd(BASE, given)).toMatchObject({
      sameAs: ["https://www.instagram.com/plazo"],
      contactPoint: { "@type": "ContactPoint", contactType: "customer service", telephone: "0478000000", availableLanguage: "fr" },
    });
  });

  it("restates the questions shown on the page", () => {
    expect(faqLd([])).toBeNull();
    expect(faqLd([["Puis-je annuler ?", "Oui."]])).toEqual({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [{ "@type": "Question", name: "Puis-je annuler ?", acceptedAnswer: { "@type": "Answer", text: "Oui." } }],
    });
  });

  it("lists the real partner parkings only: a demo parking is never described", () => {
    const list = parkingListLd(BASE, { airport, listings: [listing({ slug: "demo", title: "Démo", isDemo: true }), listing({})] });
    expect(list).toMatchObject({
      "@type": "ItemList",
      itemListElement: [{ "@type": "ListItem", position: 1, url: `${BASE}/lyon-saint-exupery/parkair`, name: "Parkair" }],
    });
    expect(parkingListLd(BASE, { airport, listings: [listing({ isDemo: true })] })).toBeNull();
  });

  it("describes a parking: place, contact, services and lowest price; nothing for a demo parking", () => {
    const data = parkingLd(BASE, parking(), "Texte");
    expect(data).toMatchObject({
      "@type": ["ParkingFacility", "LocalBusiness"],
      "@id": `${BASE}/lyon-saint-exupery/parkair#parking`,
      name: "Parkair",
      url: `${BASE}/lyon-saint-exupery/parkair`,
      description: "Texte",
      image: [`${BASE}/photos/a.jpg`, "https://cdn.example.com/b.jpg"],
      address: {
        "@type": "PostalAddress",
        streetAddress: "12 route de Lyon",
        postalCode: "69124",
        addressLocality: "Colombier-Saugnieu",
        addressCountry: "FR",
      },
      geo: { "@type": "GeoCoordinates", latitude: 45.72, longitude: 5.08 },
      telephone: "+33 4 00 00 00 00",
      openingHours: "Mo-Su 00:00-23:59",
      priceRange: `dès ${formatEuros(1500)} la journée`,
    });
    expect((data?.amenityFeature as { name: string }[]).map(f => f.name)).toHaveLength(3);
    // Outside the airport: never presented as a part of it.
    expect(data).not.toHaveProperty("containedInPlace");

    const bare = parkingLd(BASE, parking({ photos: [], address: null, phone: null, location: null, services: [], pricing: { tiers: [], extraDayPriceCents: null } }), "Texte");
    expect(Object.keys(bare ?? {})).toEqual(["@context", "@type", "@id", "name", "url", "description"]);
    expect(parkingLd(BASE, parking({ isDemo: true }), "Texte")).toBeNull();
  });

  it("splits a one-line French address, and keeps the text it cannot split", () => {
    expect(postalAddress("3 avenue Maréchal Juin 69720 Saint-Laurent-de-mure")).toEqual({
      "@type": "PostalAddress",
      streetAddress: "3 avenue Maréchal Juin",
      postalCode: "69720",
      addressLocality: "Saint-Laurent-de-Mure",
      addressCountry: "FR",
    });
    expect(postalAddress("Rue de Finlande, 69124  COLOMBIER-SAUGNIEU, France")).toMatchObject({
      streetAddress: "Rue de Finlande",
      addressLocality: "Colombier-Saugnieu",
    });
    expect(postalAddress("Près du Terminal 1")).toBe("Près du Terminal 1");
    expect(postalAddress("69720 Saint-Laurent-de-Mure")).toBe("69720 Saint-Laurent-de-Mure");
  });

  it("gives the breadcrumb absolute addresses", () => {
    expect(breadcrumbLd(BASE, [{ name: "Lyon Saint-Exupéry", path: "/" }, { name: "Parkair", path: "/lyon-saint-exupery/parkair" }])).toMatchObject({
      itemListElement: [
        { position: 1, name: "Lyon Saint-Exupéry", item: `${BASE}/` },
        { position: 2, name: "Parkair", item: `${BASE}/lyon-saint-exupery/parkair` },
      ],
    });
  });

  it("cannot close its script early", () => {
    const script = jsonLdScript({ name: "</script><script>alert(1)</script>" });
    expect(script).not.toContain("</script>");
    expect(JSON.parse(script)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});

describe("meta description of a parking page", () => {
  it("keeps a short text, cuts a long one at a word, and falls back to a sentence", () => {
    expect(parkingMetaDescription(parking())).toBe("Parking clos à Colombier-Saugnieu, navette gratuite vers les terminaux.");
    const long = parkingMetaDescription(parking({ description: `${"Navette gratuite toutes les dix minutes, ".repeat(6)}fin.` }));
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long).toBe(`${"Navette gratuite toutes les dix minutes, ".repeat(3)}Navette gratuite toutes les dix…`);
    expect(parkingMetaDescription(parking({ description: "  " }))).toContain("Parkair, parking avec navette pour l’aéroport de Lyon Saint-Exupéry");
  });
});

describe("search snippet of a parking page (14/12/2026)", () => {
  it("says the services, the shuttle's minutes and the cheapest package, from the parking's data", () => {
    const text = parkingSearchSnippet(parking({ title: "Parkair", shuttleMinutes: 8 }));
    expect(text).toBe("Parkair : parking avec navette gratuite à 8 min de l’aéroport Lyon Saint-Exupéry. Dès 15,00\u00a0€ pour 1 jour, prix total pour vos dates, réservation en ligne.");
    expect(text.length).toBeLessThanOrEqual(160);
  });

  it("names the valet, and never invents a price", () => {
    const text = parkingSearchSnippet(parking({ title: "Parkair", services: ["shuttle", "valet"], shuttleMinutes: null, pricing: { tiers: [], extraDayPriceCents: null } }));
    expect(text).toBe("Parkair : parking avec navette gratuite et voiturier près de l’aéroport Lyon Saint-Exupéry. Prix total pour vos dates, réservation en ligne.");
  });
});

describe("title of a parking page (15/12/2026)", () => {
  it("says the cheapest package and the shuttle's minutes, from the parking's data", () => {
    expect(parkingSearchTitle(parking({ title: "Aéroport Parking Lyon", shuttleMinutes: 5 }))).toBe(
      "Aéroport Parking Lyon : prix dès 15\u00a0€, navette 5 min",
    );
  });

  it("keeps the airport's words for a name without « parking », and never invents a fact", () => {
    expect(parkingSearchTitle(parking({ title: "Parking Parkair", shuttleMinutes: null }))).toBe("Parking Parkair : prix dès 15\u00a0€");
    // Too long with the airport's words and a fact: the plain title, never a cut one.
    expect(parkingSearchTitle(parking({ title: "Parkair", shuttleMinutes: 8 }))).toBe("Parkair · parking aéroport Lyon Saint-Exupéry");
    expect(parkingSearchTitle(parking({ title: "Parkair", shuttleMinutes: null, pricing: { tiers: [], extraDayPriceCents: null } }))).toBe(
      "Parkair · parking aéroport Lyon Saint-Exupéry",
    );
  });

  it("drops the facts that do not fit, the price last", () => {
    expect(parkingSearchTitle(parking({ title: "Le Grand Parking des Voyageurs", shuttleMinutes: 12 }))).toBe(
      "Le Grand Parking des Voyageurs : prix dès 15\u00a0€",
    );
  });
});

describe("sitemap", () => {
  const airportMock = vi.fn();
  const sitesMock = vi.fn();
  const blogMock = vi.fn();
  let host = "www.plazo.test";
  beforeEach(() => {
    vi.resetModules();
    host = "www.plazo.test";
    sitesMock.mockResolvedValue({ sites: [] });
    blogMock.mockResolvedValue({ articles: [] });
    vi.doMock("@/lib/api", () => ({ api: { airport: airportMock, onlineSites: sitesMock, blog: blogMock } }));
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host }) }));
    vi.stubEnv("PUBLIC_SITE_URL", BASE);
  });
  afterEach(() => {
    vi.doUnmock("@/lib/api");
    vi.doUnmock("next/headers");
    vi.unstubAllEnvs();
  });

  const guides = GUIDE_TOPICS.map(t => `${BASE}/lyon-saint-exupery/guide/${t.slug}`);

  // 27/10/2026: Plazo Pro's home page and pricing page, for the operators.
  const pro = [`${BASE}/loueurs`, `${BASE}/loueurs/tarifs`];

  it("lists the home page, the topic guides and the real parkings, never the demo ones", async () => {
    airportMock.mockResolvedValue({ airport, listings: [listing({ slug: "demo", isDemo: true }), listing({})] });
    const { default: sitemap } = await import("@/app/sitemap");
    const entries = await sitemap();
    expect(entries.map(entry => entry.url)).toEqual([`${BASE}/`, ...pro, ...guides, `${BASE}/lyon-saint-exupery/parkair`]);
    // C (09/10/2026): each guide carries the day its facts were last checked.
    for (const entry of entries.filter(e => guides.includes(e.url))) expect(entry.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("still serves the home page and the guides when the API does not answer", async () => {
    airportMock.mockRejectedValue(new Error("down"));
    const { default: sitemap } = await import("@/app/sitemap");
    expect((await sitemap()).map(entry => entry.url)).toEqual([`${BASE}/`, ...pro, ...guides]);
  });

  it("leaves the parkings' sites on plazo.fr out (10/12/2026), and on a parking's own domain lists only its site (25/11/2026)", async () => {
    airportMock.mockResolvedValue({ airport, listings: [] });
    sitesMock.mockResolvedValue({
      sites: [
        { slug: "cedres", domain: null, pages: ["aeroport", "questions"], updatedAt: "2026-11-25T10:00:00.000Z" },
        { slug: "pins", domain: "www.parking-des-pins.fr", pages: ["tarifs"], updatedAt: "2026-11-25T10:00:00.000Z" },
      ],
    });
    const { default: sitemap } = await import("@/app/sitemap");
    const urls = (await sitemap()).map(entry => entry.url);
    expect(urls.some(u => u.includes("/s/"))).toBe(false);
    host = "www.parking-des-pins.fr";
    expect((await sitemap()).map(entry => entry.url)).toEqual(["https://www.parking-des-pins.fr/", "https://www.parking-des-pins.fr/tarifs"]);
  });
});

describe("blog (26/11/2026)", () => {
  it("lists the blog and its published articles in the sitemap", async () => {
    vi.resetModules();
    vi.doMock("@/lib/api", () => ({
      api: {
        airport: vi.fn().mockRejectedValue(new Error("down")),
        onlineSites: vi.fn().mockResolvedValue({ sites: [] }),
        blog: vi.fn().mockResolvedValue({
          articles: [{ slug: "vacances-fevrier", title: "T", publishedAt: "2026-11-27T07:00:00.000Z", updatedAt: "2026-11-27T08:00:00.000Z" }],
        }),
      },
    }));
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host: "www.plazo.test" }) }));
    vi.stubEnv("PUBLIC_SITE_URL", BASE);
    const { default: sitemap } = await import("@/app/sitemap");
    const entries = await sitemap();
    expect(entries.find(e => e.url === `${BASE}/blog`)?.lastModified).toBe("2026-11-27T07:00:00.000Z");
    expect(entries.find(e => e.url === `${BASE}/blog/vacances-fevrier`)?.lastModified).toBe("2026-11-27T08:00:00.000Z");
    vi.doUnmock("@/lib/api");
    vi.doUnmock("next/headers");
    vi.unstubAllEnvs();
  });
});

describe("article (topic guides, 09/10/2026)", () => {
  it("describes a guide page with its dates, written and published by the site", () => {
    const ld = articleLd(BASE, { title: "Parking pas cher", description: "Comment payer moins.", path: "/lyon-saint-exupery/guide/parking-pas-cher", published: "2026-10-09", updated: "2026-10-10" });
    expect(ld).toMatchObject({
      "@type": "Article",
      headline: "Parking pas cher",
      datePublished: "2026-10-09",
      dateModified: "2026-10-10",
      mainEntityOfPage: `${BASE}/lyon-saint-exupery/guide/parking-pas-cher`,
      author: { "@type": "Organization" },
      publisher: { "@type": "Organization", logo: { url: `${BASE}/apple-icon.png` } },
    });
  });
});

describe("headings of a parking page (17/12/2026)", () => {
  it("says the words people search, from the parking's own facts", () => {
    const h = fr.parkingMore.headings;
    expect(h.presentation("Lyon Saint-Exupéry", 5, true)).toBe("Un parking avec navette à 5 min de Lyon Saint-Exupéry");
    expect(h.presentation("Lyon Saint-Exupéry", null, true)).toBe("Un parking avec voiturier à l’aéroport Lyon Saint-Exupéry");
    expect(h.presentation("Lyon Saint-Exupéry", null, false)).toBe("Un parking à l’aéroport Lyon Saint-Exupéry");
    expect(h.prices("Lyon Saint-Exupéry")).toBe("Prix du parking à l’aéroport Lyon Saint-Exupéry");
  });
});
