import path from "node:path";
import type { NextConfig } from "next";
import { LOCALES } from "./src/lib/i18n/locales";
import { DEFAULT_AIRPORT, OPERATORS_PREFIX, PRO_HOST, PRO_SITE_URL, PRO_TOPIC_SLUGS, siteUrl } from "./src/lib/site";

/** The topic pages of Plazo Pro, as a path pattern (« navette|voiturier|comparateurs »). */
const PRO_TOPICS = PRO_TOPIC_SLUGS.join("|");

/**
 * Languages (13/11/2026): the proxy serves an address without prefix from /fr internally; the rewrites below see that
 * internal path. LANG matches every language segment, OTHER_LANG the prefixed ones (all but French).
 */
const LANG = `:lang(${LOCALES.join("|")})`;
const OTHER_LANG = `:lang(${LOCALES.filter(l => l !== "fr").join("|")})`;
/** The same languages inside a pattern of a header rule. */
const OTHER_LANGS = `(?:${LOCALES.filter(l => l !== "fr").join("|")})`;

// The product name lives only in the repository's product.json, one level above this app. Turbopack
// only resolves files under its root, so the root (and the output file tracing root, which must match)
// is the repository.
const repositoryRoot = path.join(__dirname, "..");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    // geolocation for « Prévenir de mon arrivée » (ArrivalBlock), on the site itself only.
    value: "camera=(), microphone=(), geolocation=(self)",
  },
];

const nextConfig: NextConfig = {
  turbopack: { root: repositoryRoot },
  outputFileTracingRoot: repositoryRoot,
  // Vercel optimises images itself: sharp and its native libraries (about 45 MB) never run in our functions.
  outputFileTracingExcludes: {
    "*": ["node_modules/sharp/**", "node_modules/@img/**"],
  },
  poweredByHeader: false,
  // The repository keeps its own agent instructions (CLAUDE.md at the root): no generated copies here.
  agentRules: false,
  // C (09/10/2026): the home page is the default airport's page, cached like any airport page (ISR); that page
  // has one address, "/" (a permanent redirect from its own, which the internal rewrite does not go through).
  async redirects() {
    return [
      { source: `/${DEFAULT_AIRPORT}`, destination: "/", permanent: true },
      { source: `/${OTHER_LANG}/${DEFAULT_AIRPORT}`, destination: "/:lang", permanent: true },
      // Plazo Pro on its own address (27/10/2026), once NEXT_PUBLIC_PRO_SITE_URL is set: /loueurs leads there.
      ...(PRO_SITE_URL
        ? [
            { source: OPERATORS_PREFIX, destination: `${PRO_SITE_URL}/`, permanent: true },
            { source: `${OPERATORS_PREFIX}/tarifs`, destination: `${PRO_SITE_URL}/tarifs`, permanent: true },
            { source: `${OPERATORS_PREFIX}/:topic(${PRO_TOPICS})`, destination: `${PRO_SITE_URL}/:topic`, permanent: true },
            // 10/12/2026: Plazo Pro is French only; /en/navette, /de… on pro.plazo.fr went on to www, where they are 404s.
            // A language prefix there leads to the French page of the same name.
            { source: `/${OTHER_LANG}`, has: [{ type: "host" as const, value: PRO_HOST }], destination: "/", permanent: true },
            {
              source: `/${OTHER_LANG}/:page(tarifs|${PRO_TOPICS})`,
              has: [{ type: "host" as const, value: PRO_HOST }],
              destination: "/:page",
              permanent: true,
            },
            // 28/10/2026 (SEO audit): pro.plazo.fr served the whole travellers' site too, a copy of www. Any page other than
            // Plazo Pro's own (and the files: scripts, images, robots.txt, sitemap.xml) goes to its one address on www.
            // Never when www itself would be pro.plazo.fr (a loop).
            ...(new URL(siteUrl()).host === PRO_HOST ? [] : [{
              source: `/:path((?!(?:tarifs|${PRO_TOPICS})$|loueurs|_next|.*\\.).+)`,
              has: [{ type: "host" as const, value: PRO_HOST }],
              destination: `${siteUrl()}/:path`,
              permanent: true,
            }]),
          ]
        : []),
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // pro.plazo.fr (27/10/2026): Plazo Pro's pages at the root of its host; /pro and /api stay the other services.
        { source: `/${LANG}`, has: [{ type: "host", value: PRO_HOST }], destination: `/:lang${OPERATORS_PREFIX}` },
        { source: `/${LANG}/tarifs`, has: [{ type: "host", value: PRO_HOST }], destination: `/:lang${OPERATORS_PREFIX}/tarifs` },
        { source: `/${LANG}/:topic(${PRO_TOPICS})`, has: [{ type: "host", value: PRO_HOST }], destination: `/:lang${OPERATORS_PREFIX}/:topic` },
        // Plazo Pro's lime favicon (28/10/2026): the root favicon.ico link and the browsers' own request get it there.
        { source: "/favicon.ico", has: [{ type: "host", value: PRO_HOST }], destination: "/brand/favicon-pro.ico" },
        { source: `/${LANG}`, destination: `/:lang/${DEFAULT_AIRPORT}` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      // Every page refuses to be framed, but a parking's booking page (Site du parking, niveau 3, 19/11/2026): its site
      // shows it in a frame (/r/embed.js). Only https sites may; the payment page itself opens in the whole window.
      { source: "/", headers: securityHeaders },
      // A parking's site (/s/…) with the manager's preview key (24/11/2026, « Il faut un aperçu du site en cours
      // d'édition »): « Mon site » frames it beside the form. Only the pro space may; without the key, framed by no one.
      { source: `/:path((?!(?:${OTHER_LANGS}/)?(?:r|s)/).+)`, headers: securityHeaders },
      { source: `/:path((?:${OTHER_LANGS}/)?s/.+)`, missing: [{ type: "query", key: "apercu" }], headers: securityHeaders },
      {
        source: `/:path((?:${OTHER_LANGS}/)?s/.+)`,
        has: [{ type: "query", key: "apercu" }],
        headers: [
          ...securityHeaders.filter(h => h.key !== "X-Frame-Options"),
          { key: "Content-Security-Policy", value: "frame-ancestors 'self' https://pro.plazo.fr https://www.plazo.fr" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: `/:path((?:${OTHER_LANGS}/)?r/.+)`,
        headers: [
          ...securityHeaders.filter(h => h.key !== "X-Frame-Options"),
          { key: "Content-Security-Policy", value: "frame-ancestors https:" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // Universal links of the Plazo app (11/10/2026): Apple reads this file, served from public/, as JSON
      // (a file without extension is otherwise served as application/octet-stream).
      {
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      // Booking pages carry the traveller's manage key in their URL: never send it to another site in
      // a Referer, never index them, never cache them. ("same-origin" rather than "no-referrer": with
      // no-referrer, browsers post forms with "Origin: null", which server actions reject without JavaScript.)
      // The short link of the SMS and emails (27/10/2026): the code behind /a/ opens a booking, same care.
      {
        source: "/a/:path*",
        headers: [
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
      {
        source: `/${OTHER_LANG}/a/:path*`,
        headers: [
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
      {
        source: "/ma-reservation/:path*",
        headers: [
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
      {
        source: `/${OTHER_LANG}/ma-reservation/:path*`,
        headers: [
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
