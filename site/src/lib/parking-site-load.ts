import { headers } from "next/headers";
import { api, ApiError } from "@/lib/api";
import type { ParkingResponse, ParkingSiteInfo } from "@/lib/types";

/** What the pages of a parking's site share: reading the site and its listing, the preview key, where its links start. */

export type SiteSearch = Promise<Record<string, string | string[] | undefined>>;

export const previewOf = async (searchParams: SiteSearch) => {
  const key = (await searchParams).apercu;
  return typeof key === "string" && /^[a-f0-9]{10,64}$/.test(key) ? key : null;
};

export const requestHost = async () => ((await headers()).get("host") ?? "").toLowerCase().replace(/:\d+$/, "");

export async function loadSite(slug: string, preview: string | null): Promise<{ site: ParkingSiteInfo; data: ParkingResponse } | null> {
  try {
    const read = await api.parkingSite(slug, preview);
    const data = await api.parking(read.airport, read.parking);
    // On the parking's own host the pages sit at the root; on Plazo's, under /s/<slug>. A preview keeps its key.
    const onOwnHost = !!read.domain && !read.preview && (await requestHost()) === read.domain;
    const site = { ...read, links: { base: onOwnHost ? "" : `/s/${read.slug}`, query: read.preview && preview ? `?apercu=${preview}` : "" } };
    return { site, data };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * « Comparatif » (02/12/2026): the full nights of this month and the next, for its warning band. Only that look asks;
 * nothing when Plazo cannot say (the band then stays hidden). A preview asks too: the manager may switch to that look.
 */
export async function loadFullNights(site: ParkingSiteInfo): Promise<{ today: string; full: string[] } | null> {
  if (site.theme !== "compare" && !site.preview) return null;
  try {
    const now = new Date();
    const month = (offset: number) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    };
    const [first, second] = await Promise.all([api.bookingPageNights(site.slug, month(0)), api.bookingPageNights(site.slug, month(1))]);
    return { today: first.today, full: [...first.full, ...second.full] };
  } catch {
    return null;
  }
}
