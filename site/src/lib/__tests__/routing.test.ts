import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { DEFAULT_AIRPORT } from "../site";

// C (09/10/2026): the home page (13/11/2026: in every language; the proxy serves « / » from « /fr ») is the default airport's page, cached (ISR), with one address.
describe("the home page and the default airport's page", () => {
  it("serve one page under one address: « / » shows it, its own address redirects there for good", async () => {
    expect(await nextConfig.redirects!()).toContainEqual({
      source: `/${DEFAULT_AIRPORT}`,
      destination: "/",
      permanent: true,
    });
    const rewrites = await nextConfig.rewrites!();
    expect(
      Array.isArray(rewrites) ? rewrites : rewrites.beforeFiles,
    ).toContainEqual({ source: "/:lang(fr|en|de|es|pt|pl|ro|ru|uk)", destination: `/:lang/${DEFAULT_AIRPORT}` });
  });
});

// Universal links (11/10/2026): the app's association file is served as JSON, from public/.well-known.
describe("the Apple app site association", () => {
  it("is served as JSON", async () => {
    expect(await nextConfig.headers!()).toContainEqual({
      source: "/.well-known/apple-app-site-association",
      headers: [{ key: "Content-Type", value: "application/json" }],
    });
  });
});

// « Lien court Plazo » (27/10/2026): the code behind /a/ opens a booking, treated like the booking pages.
describe("the short link pages", () => {
  it("are never indexed, cached or leaked in a Referer", async () => {
    expect(await nextConfig.headers!()).toContainEqual({
      source: "/a/:path*",
      headers: [
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Cache-Control", value: "private, no-store" },
      ],
    });
  });
});

// Plazo Pro is French only (10/12/2026): a language prefix on pro.plazo.fr leads to the French page, never a 404 on www.
describe("Plazo Pro in another language", () => {
  it("redirects to the French page on pro.plazo.fr", async () => {
    process.env.NEXT_PUBLIC_PRO_SITE_URL = "https://pro.plazo.fr";
    const { vi } = await import("vitest");
    vi.resetModules();
    const config = (await import("../../../next.config")).default;
    const redirects = await config.redirects!();
    const proHost = [{ type: "host", value: "pro.plazo.fr" }];
    expect(redirects).toContainEqual(expect.objectContaining({ source: "/:lang(en|de|es|pt|pl|ro|ru|uk)", has: proHost, destination: "/" }));
    const pages = redirects.find(r => r.destination === "/:page");
    expect(pages?.source).toMatch(/^\/:lang\(en\|.*\)\/:page\(tarifs\|.*navette.*\)$/);
    expect(redirects.indexOf(pages!)).toBeLessThan(redirects.findIndex(r => r.source.startsWith("/:path(")));
    delete process.env.NEXT_PUBLIC_PRO_SITE_URL;
  });
});
