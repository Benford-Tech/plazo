import { BookingPageModule } from "@/components/booking-page/BookingPageModule";
import { SiteContactForm } from "./SiteContactForm";
import { TrustBand } from "@/components/Highlights";
import { Photo } from "@/components/Photo";
import { fr } from "@/lib/fr";
import { factsLine, trustTiles } from "@/lib/highlights";
import { mapsUrl } from "@/lib/listing";
import { formatEuros } from "@/lib/money";
import { parkingFaq, priceRows } from "@/lib/parking-more";
import { siteContactAction } from "@/lib/contact-actions";
import { hasPages, isRich, previewKeyOf, sitePath } from "@/lib/parking-site";
import type { ParkingResponse, ParkingSiteInfo, SiteBlock, SiteBlockKind } from "@/lib/types";

/**
 * The blocks of a parking's own site (22/11/2026, « le plus modulaire possible »): one component per kind, each fed by
 * what the parking already set in Plazo. A new kind is one more entry in BLOCKS; a block with nothing to say renders
 * nothing, and so does a kind this site does not know.
 */
export interface BlockContext {
  site: ParkingSiteInfo;
  data: ParkingResponse;
  /** One key per page shown, for the booking block (the same form sent twice returns the booking already made). */
  idempotencyKey: string;
}
type BlockProps = BlockContext & { block: SiteBlock };

const card = "rounded-[16px] border border-line bg-paper";
const heading = "font-title text-[22px] leading-tight md:text-[26px]";

function Section({ id, title, children, lead, pill }: { id: string; title: string; children: React.ReactNode; lead?: string; pill?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-titre`} className="flex scroll-mt-20 flex-col gap-3">
      {pill && <p className="mx-auto rounded-full bg-[#E3ECF7] px-3.5 py-1 text-[13px] font-bold text-[var(--ps-navy)]">{pill}</p>}
      <h2 id={`${id}-titre`} className={heading}>
        {title}
      </h2>
      {lead && <p className="mx-auto mb-3 max-w-[40em] text-center text-[16px] text-soft">{lead}</p>}
      {children}
    </section>
  );
}

function Booking({ site, block, idempotencyKey }: BlockProps) {
  return (
    <Section
      id="reserver"
      title={block.title ?? (site.theme === "compare" ? fr.parkingSite.compare.bookTitle : fr.bookingPage.meta)}
      lead={site.theme === "compare" ? fr.parkingSite.compare.bookLead : undefined}
    >
      {site.bookable ? (
        <div className={`${card} p-4 md:p-5`}>
          <BookingPageModule page={site} idempotencyKey={idempotencyKey} embedded />
        </div>
      ) : (
        <p className={`${card} p-4 text-[15px] text-soft`}>{fr.parkingSite.bookingClosed}</p>
      )}
    </Section>
  );
}

function Highlights({ site, data, block }: BlockProps) {
  const tiles = trustTiles(data.parking, data.airport.code);
  const facts = factsLine(data.parking);
  if (tiles.length === 0 && !facts && !data.parking.description) return null;
  return (
    <Section id="essentiel" title={block.title ?? fr.highlights.bandLabel}>
      {data.parking.description && <p className="text-[15.5px] leading-relaxed whitespace-pre-line">{data.parking.description}</p>}
      {site.theme === "park" ? (
        // « Parc » (24/11/2026): the strengths as ticked tiles.
        <ul data-testid="site-strengths" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map(tile => (
            <li key={tile.kind} className={`${card} flex gap-3 p-4`}>
              <span aria-hidden="true" className="flex size-6 flex-none items-center justify-center rounded-full bg-[var(--ps-accent)] text-[13px] font-bold text-[var(--ps-ink)]">
                ✓
              </span>
              <span className="flex flex-col">
                <span className="text-[14px] font-bold tracking-wide uppercase">{tile.title}</span>
                <span className="text-[14px] text-soft">{tile.text}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <TrustBand tiles={tiles} />
      )}
      {site.theme === "compare" && <ShuttleOrValet data={data} />}
      {facts && <p className="text-[14px] font-medium text-soft">{facts}</p>}
    </Section>
  );
}

/**
 * « Comparatif » (02/12/2026, after parkingorly.fr): when the parking offers both the shuttle and the valet, the two side
 * by side, from what it set in Plazo only.
 */
function ShuttleOrValet({ data }: { data: BlockContext["data"] }) {
  const t = fr.parkingSite.compare;
  const { parking } = data;
  if (!parking.services.includes("shuttle") || !parking.services.includes("valet")) return null;
  const rows: [string, string, string][] = [
    [t.dropRow, t.dropShuttle, t.dropValet],
    [t.rideRow, t.rideShuttle(parking.shuttleMinutes || null), t.rideValet],
    [t.keysRow, t.keysKept, t.keysHanded],
  ];
  return (
    <div data-testid="site-compare" className="flex flex-col gap-2 pt-2">
      <h3 className="text-[17px] font-bold">{t.tableTitle}</h3>
      <div className="overflow-x-auto rounded-[14px] border border-line bg-paper shadow-[0_6px_20px_rgba(11,42,74,.08)]">
        <table className="w-full min-w-[300px] border-collapse text-[14.5px]">
          <thead>
            <tr className="bg-[var(--ps-navy)] text-left text-white">
              <td className="px-4 py-3" />
              <th scope="col" className="px-4 py-3 font-bold">
                {t.shuttle}
              </th>
              <th scope="col" className="px-4 py-3 font-bold">
                {t.valet}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {rows.map(([label, shuttle, valet]) => (
              <tr key={label}>
                <th scope="row" className="px-4 py-2.5 text-left font-medium text-soft">
                  {label}
                </th>
                <td className="px-4 py-2.5">{shuttle}</td>
                <td className="px-4 py-2.5">{valet}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** « Parc » and « Voiturier » (24/11/2026): the stay told in numbered steps before the details. */
function NumberedSteps({ steps }: { steps: [string, string][] }) {
  return (
    <ol data-testid="site-steps" className={`grid gap-3 ${steps.length > 3 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
      {steps.map(([title, text], i) => (
        <li key={title} className="flex flex-col gap-1.5 border-t-2 border-[var(--ps-accent)] pt-3">
          <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[15px] font-bold text-[var(--ps-ink)]">
            {i + 1}
          </span>
          <span className="text-[15.5px] font-bold">{title}</span>
          <span className="text-[14.5px] leading-relaxed text-soft">{text}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * « Prestige » (26/11/2026): each step on a grey card, a round badge astride its top edge. The shuttle's three steps, or
 * the valet's four when the parking hands over the keys.
 */
function GreyCardSteps({ steps }: { steps: [string, string][] }) {
  return (
    <ol data-testid="site-steps" className={`mt-8 grid gap-x-3 gap-y-10 ${steps.length > 3 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
      {steps.map(([title, text], i) => (
        <li key={title} className="relative flex flex-col items-center gap-1.5 bg-tint px-4 pt-10 pb-5 text-center outline outline-4 outline-white">
          <span
            aria-hidden="true"
            className="absolute -top-7 left-1/2 flex size-14 -translate-x-1/2 items-center justify-center rounded-full border-[3px] border-[#7a7a7a] bg-white text-[18px] font-bold text-soft"
          >
            {i + 1}
          </span>
          <span className="text-[15px] font-bold tracking-wide text-soft uppercase">{title}</span>
          <span className="text-[14.5px] leading-relaxed text-soft">{text}</span>
        </li>
      ))}
    </ol>
  );
}

/** « Comparatif »: each step on a white card, its number in an orange disc, then the button to book. */
function OrangeSteps({ steps, reserve }: { steps: [string, string][]; reserve: string }) {
  return (
    <>
      <ol data-testid="site-steps" className={`grid gap-5 ${steps.length > 3 ? "sm:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3"}`}>
        {steps.map(([title, text], i) => (
          <li key={title} className="flex flex-col items-center gap-2 rounded-[16px] bg-paper px-5 py-6 text-center shadow-[0_4px_14px_rgba(11,42,74,.07)]">
            <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[14px] font-extrabold text-[var(--ps-ink)]">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="text-[19px] leading-tight font-bold">{title}</h3>
            <p className="text-[15px] leading-relaxed text-soft">{text}</p>
          </li>
        ))}
      </ol>
      <p className="my-3 text-center">
        <a href={reserve} className="inline-block rounded-full bg-[var(--ps-accent)] px-6 py-3 text-[15px] font-bold text-[var(--ps-ink)] no-underline">
          {fr.parkingSite.compare.bookMine}
        </a>
      </p>
    </>
  );
}

function Steps({ site, data, block }: BlockProps) {
  const { parking, details, airport } = data;
  const more = fr.parkingMore;
  const shuttle = parking.services.includes("shuttle") && parking.shuttleMinutes;
  const prestige = site.theme === "prestige";
  const valetOnly = parking.services.includes("valet") && !parking.services.includes("shuttle");
  const compare = site.theme === "compare";
  const numbered = site.theme === "park" ? fr.parkingSite.parkSteps : site.theme === "valet" ? fr.parkingSite.valetSteps : null;
  const orange = compare ? (valetOnly ? fr.parkingSite.valetSteps : fr.parkingSite.parkSteps) : null;
  const greyCards = prestige ? (parking.services.includes("valet") ? fr.parkingSite.valetSteps : fr.parkingSite.parkSteps) : null;
  return (
    <Section
      id="deroulement"
      title={block.title ?? fr.parking.howItGoes}
      pill={compare ? fr.parkingSite.compare.howPill : undefined}
      lead={compare ? fr.parkingSite.compare.howLead : undefined}
    >
      {numbered && <NumberedSteps steps={numbered} />}
      {orange && <OrangeSteps steps={orange} reserve={sitePath(site, null, "#reserver")} />}
      {greyCards && <GreyCardSteps steps={greyCards} />}
      <dl className={`${card} divide-y divide-line-soft`}>
        <div className="grid gap-1 p-4 sm:grid-cols-[96px_1fr] sm:gap-4 md:px-5">
          <dt className="eyebrow sm:pt-[5px]">{fr.parking.outbound}</dt>
          <dd className="flex flex-col gap-1 text-[15px] leading-relaxed">
            <span>{fr.parking.outboundText(shuttle ? parking.shuttleMinutes : null)}</span>
            {shuttle && parking.shuttleWaitMinutes != null && <span className="text-soft">{more.waitLine(parking.shuttleWaitMinutes)}</span>}
            {parking.services.includes("open_24h") && <span className="text-soft">{more.open24}</span>}
          </dd>
        </div>
        <div className="grid gap-1 p-4 sm:grid-cols-[96px_1fr] sm:gap-4 md:px-5">
          <dt className="eyebrow sm:pt-[5px]">{fr.parking.inbound}</dt>
          <dd className="flex flex-col gap-2 text-[15px] leading-relaxed">
            <span>{fr.parking.inboundText}</span>
            {details?.meetingPoint && <span className="font-semibold">{more.meetingPoint(details.meetingPoint)}</span>}
            {details?.meetingInstructions && <span className="whitespace-pre-line text-soft">{details.meetingInstructions}</span>}
            {details?.meetingPhotoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={details.meetingPhotoUrl}
                alt={more.meetingPhotoAlt(details.meetingPoint ?? airport.name)}
                className="max-h-56 w-full rounded-field object-cover"
                loading="lazy"
              />
            )}
          </dd>
        </div>
      </dl>
    </Section>
  );
}

function Pricing({ site, data, block }: BlockProps) {
  const more = fr.parkingMore;
  const rows = priceRows(data.parking.pricing);
  if (rows.length === 0) return null;
  const extraDay = data.parking.pricing.extraDayPriceCents;
  const table = (
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[300px] border-collapse text-[15px]">
          <thead>
            <tr className="text-left">
              <th scope="col" className="eyebrow border-b border-line-soft px-4 py-2.5 font-semibold md:px-5">
                {more.duration}
              </th>
              <th scope="col" className="eyebrow border-b border-line-soft px-4 py-2.5 text-right font-semibold md:px-5">
                {more.total}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {rows.map(row => (
              <tr key={row.days}>
                <td className="px-4 py-2.5 md:px-5">{more.days(row.days)}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums md:px-5">{formatEuros(row.priceCents)}</td>
              </tr>
            ))}
            {extraDay !== null && (
              <tr>
                <td className="px-4 py-2.5 md:px-5">{more.extraDay}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums md:px-5">{formatEuros(extraDay)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
  );
  const cards = isRich(site) ? priceCards(rows) : [];
  // « Prestige »: the three prices on dark tiles.
  const dark = site.theme === "prestige";
  if (site.theme === "compare" && cards.length > 0) {
    return (
      <Section id="tarifs" title={block.title ?? fr.parkingSite.compare.choose} lead={fr.parkingSite.compare.chooseLead}>
        <ChooseTable site={site} data={data} rows={cards} />
        <details className="group">
          <summary className="cursor-pointer text-[15px] font-semibold">{fr.parkingSite.fullGrid}</summary>
          <div className="mt-3">{table}</div>
        </details>
        <p className="text-[13.5px] text-soft">{more.pricesNote}</p>
      </Section>
    );
  }
  return (
    <Section id="tarifs" title={block.title ?? more.prices}>
      {cards.length > 0 ? (
        <>
          <ul data-testid="site-price-cards" className="grid gap-3 sm:grid-cols-3">
            {cards.map(row => (
              <li
                key={row.days}
                className={
                  dark
                    ? "flex flex-col items-center gap-2 rounded-[4px] bg-gradient-to-br from-[#101216] to-[#3a3f48] px-5 py-8 text-center text-white"
                    : `${card} flex flex-col items-center gap-1 p-5 text-center ${row.days === 7 ? "border-2 border-[var(--ps-accent)]" : ""}`
                }
              >
                <span className={dark ? "text-[17px] font-bold" : "eyebrow"}>{more.days(row.days)}</span>
                <span className={`leading-none tabular-nums ${dark ? "text-[30px] font-medium" : "text-[32px] font-extrabold"}`}>{formatEuros(row.priceCents)}</span>
                <span className={`text-[13.5px] tabular-nums ${dark ? "text-white/75" : "text-soft"}`}>{fr.parkingSite.perDay(formatEuros(Math.round(row.priceCents / row.days)))}</span>
              </li>
            ))}
          </ul>
          <details className="group">
            <summary className="cursor-pointer text-[15px] font-semibold">{fr.parkingSite.fullGrid}</summary>
            <div className="mt-3">{table}</div>
          </details>
        </>
      ) : (
        table
      )}
      <p className="text-[13.5px] text-soft">{more.pricesNote}</p>
    </Section>
  );
}

/**
 * « Comparatif » v2 (03/12/2026, « Quel parking choisir ? » of parkingorly.fr): the three prices compared in a table with a
 * deep blue head, from what the parking set in Plazo only, and a button to book under each.
 */
function ChooseTable({ site, data, rows }: { site: ParkingSiteInfo; data: ParkingResponse; rows: { days: number; priceCents: number }[] }) {
  const t = fr.parkingSite.compare;
  const more = fr.parkingMore;
  const { parking } = data;
  const shuttle = parking.services.includes("shuttle");
  const valet = parking.services.includes("valet");
  const same = (value: string) => rows.map(() => value);
  const lines: [string, string[]][] = [
    [t.rowPrice, rows.map(r => formatEuros(r.priceCents))],
    [t.rowPerDay, rows.map(r => formatEuros(Math.round(r.priceCents / r.days)))],
    ...(shuttle ? ([[t.shuttle, same("✓")], [t.rowRide, same(t.rideShuttle(parking.shuttleMinutes || null))]] as [string, string[]][]) : []),
    ...(valet && !shuttle ? ([[t.rowRide, same(t.rideValet)]] as [string, string[]][]) : []),
    [t.rowKeys, same(valet && !shuttle ? t.keysHanded : t.keysKept)],
  ];
  return (
    <div data-testid="site-choose" className="relative overflow-x-auto rounded-[14px] border border-line bg-paper shadow-[0_6px_20px_rgba(11,42,74,.08)]">
      <table className="w-full min-w-[520px] border-collapse text-[15px]">
        <thead>
          <tr className="bg-[var(--ps-navy)] text-white">
            <td className="px-4 py-3.5" />
            {rows.map(r => (
              <th key={r.days} scope="col" className="px-4 py-3.5 text-center font-bold">
                {more.days(r.days)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map(([label, values], i) => (
            <tr key={label} className={i % 2 ? "bg-[#F8FAFC]" : undefined}>
              <th scope="row" className="border-t border-line-soft px-4 py-3 text-left font-bold">
                {label}
              </th>
              {values.map((value, j) => (
                <td key={j} className={`border-t border-line-soft px-4 py-3 text-center tabular-nums ${i === 0 ? "text-[18px] font-extrabold" : ""}`}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td className="border-t border-line-soft" />
            {rows.map(r => (
              <td key={r.days} className="border-t border-line-soft px-3 py-3.5 text-center">
                <a href={sitePath(site, null, "#reserver")} className="inline-block rounded-full bg-[var(--ps-accent)] px-5 py-2 text-[14px] font-bold text-[var(--ps-ink)] no-underline">
                  {t.pick}
                  <span className="sr-only"> : {more.days(r.days)}</span>
                </a>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** The three prices to show first (24/11/2026): 3 days, a week and two weeks when the grid has them, else three of its rows. */
export function priceCards<T extends { days: number }>(rows: T[]): T[] {
  const wanted = [3, 7, 14].map(days => rows.find(r => r.days === days)).filter((r): r is T => !!r);
  if (wanted.length === 3) return wanted;
  if (rows.length <= 3) return rows;
  return [rows[0]!, rows[Math.floor(rows.length / 2)]!, rows[rows.length - 1]!];
}

function Photos({ data, block }: BlockProps) {
  const photos = data.parking.photos.slice(0, 6);
  if (photos.length === 0) return null;
  return (
    <Section id="photos" title={block.title ?? fr.parkingSite.photos}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3">
        {photos.map((src, i) => (
          <Photo key={src} src={src} alt={fr.a11y.photoOf(data.parking.title, i + 1)} className="h-[120px] w-full rounded-field md:h-[180px]" />
        ))}
      </div>
    </Section>
  );
}

function Access({ data, block }: BlockProps) {
  const { parking, airport } = data;
  const destination = parking.address ?? `${parking.title}, ${airport.name}`;
  return (
    <Section id="acces" title={block.title ?? fr.parking.access}>
      <div className={`${card} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between md:px-5`}>
        <p className="text-[15px] font-medium">{parking.address ?? fr.parking.addressUnknown}</p>
        <a href={mapsUrl(destination)} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm flex-none">
          {fr.parking.openInMaps}
          <span className="sr-only"> {fr.a11y.opensNewTab}</span>
        </a>
      </div>
    </Section>
  );
}

function Services({ data, block }: BlockProps) {
  const more = fr.parkingMore;
  const extras = data.parking.extras?.offers ?? [];
  const stops = data.details?.stops ?? [];
  const shuttle = data.parking.services.includes("shuttle");
  if (extras.length === 0 && stops.length === 0 && !shuttle) return null;
  return (
    <Section id="services" title={block.title ?? more.servicesTitle}>
      <div className={`${card} flex flex-col gap-3 p-4 text-[15px] leading-relaxed md:px-5`}>
        {extras.length > 0 && (
          <ul className="flex flex-col gap-1">
            {extras.map(extra => (
              <li key={extra.label} className="flex justify-between gap-3">
                <span>{extra.label}</span>
                <span className="font-semibold tabular-nums">{formatEuros(extra.priceCents)}</span>
              </li>
            ))}
          </ul>
        )}
        {shuttle && <p>{more.childSeats}</p>}
        {stops.length > 0 && <p>{more.stops(stops.map(s => s.name).join(", "))}</p>}
      </div>
    </Section>
  );
}

function Conditions({ data, block }: BlockProps) {
  return (
    <Section id="conditions" title={block.title ?? fr.parkingSite.goodToKnow}>
      <div className={`${card} flex flex-col gap-2 p-4 text-[15px] leading-relaxed md:px-5`}>
        {data.details?.conditions && <p>{data.details.conditions}</p>}
        <p>{fr.cancellation[data.parking.cancellationPolicy]}</p>
      </div>
    </Section>
  );
}

function Faq({ site, data, block }: BlockProps) {
  const faq = parkingFaq(data);
  if (faq.length === 0) return null;
  return (
    <Section
      id="questions"
      title={block.title ?? fr.parkingMore.faqTitle(data.parking.title)}
      lead={site.theme === "compare" ? fr.parkingSite.compare.faqLead : undefined}
    >
      {site.theme === "compare" ? (
        // « Comparatif »: one white card per question, a round « + » at its end.
        <div data-testid="site-faq-cards" className="mx-auto flex w-full max-w-[760px] flex-col gap-2.5">
          {faq.map(([question, answer]) => (
            <details key={question} className="group rounded-[12px] border border-line bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-[16px] font-bold [&::-webkit-details-marker]:hidden">
                {question}
                <span aria-hidden="true" className="flex size-6 flex-none items-center justify-center rounded-full bg-tint text-[15px] group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="px-5 pb-4 text-[15px] leading-relaxed text-soft">{answer}</p>
            </details>
          ))}
        </div>
      ) : (
      <div className={`${card} divide-y divide-line-soft`}>
        {faq.map(([question, answer], i) => (
          <details key={question} open={i === 0} className="p-4 md:px-5">
            <summary className="cursor-pointer text-[15.5px] font-semibold">{question}</summary>
            <p className="mt-2 text-[15px] leading-relaxed text-soft">{answer}</p>
          </details>
        ))}
      </div>
      )}
    </Section>
  );
}

function Contact({ site, data, block }: BlockProps) {
  const { parking } = data;
  const withForm = isRich(site);
  const known = !!(parking.phone || parking.address || parking.openingHours);
  if (!known && !withForm) return null;
  const details = known && (
      <div className={`${card} flex flex-col gap-2 p-4 text-[15px] md:px-5`}>
        {parking.phone && (
          <p className="flex flex-wrap items-center gap-3">
            <span className="font-semibold tabular-nums select-all">{parking.phone}</span>
            <a href={`tel:${parking.phone.replace(/[^+\d]/g, "")}`} className="btn-secondary btn-sm">
              {fr.parkingSite.call}
            </a>
          </p>
        )}
        {parking.address && <p>{parking.address}</p>}
        {parking.openingHours && <p className="text-soft">{parking.openingHours}</p>}
      </div>
  );
  return (
    <Section id="contact" title={block.title ?? fr.parkingSite.contact}>
      {withForm ? (
        <div className="grid gap-4 md:grid-cols-[1.4fr_1fr]">
          <div className={`${card} flex flex-col gap-3 p-4 md:p-5`}>
            <h3 className="text-[17px] font-bold">{fr.parkingSite.form.title}</h3>
            <SiteContactForm action={siteContactAction.bind(null, site.slug, previewKeyOf(site))} />
          </div>
          {details}
        </div>
      ) : (
        details
      )}
    </Section>
  );
}

/**
 * « Prestige » (26/11/2026): the manager's n-th text takes the listing's n-th photo, on the left then on the right, one
 * text in two. Without a photo left, the text stands alone.
 */
function photoBeside(site: ParkingSiteInfo, data: BlockContext["data"], block: SiteBlock): { url: string; left: boolean } | null {
  if (site.theme !== "prestige" && site.theme !== "compare") return null;
  const index = knownBlocks(site.blocks)
    .filter(b => b.kind === "text" && b.text)
    .findIndex(b => b.id === block.id);
  const url = index >= 0 ? data.parking.photos[index] : undefined;
  return url ? { url, left: index % 2 === 0 } : null;
}

function Text({ site, data, block }: BlockProps) {
  if (!block.text) return null;
  const body = <p className="text-[15.5px] leading-relaxed whitespace-pre-line">{block.text}</p>;
  const beside = photoBeside(site, data, block);
  if (beside) {
    const image = (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={beside.url} alt="" className="aspect-square w-full max-w-full rounded-[3px] object-cover" loading="lazy" />
    );
    const words = (
      <div className="flex min-w-0 flex-col gap-3">
        {block.title && (
          <h2 id={`${block.id}-titre`} className={heading}>
            {block.title}
          </h2>
        )}
        {body}
      </div>
    );
    if (site.theme === "compare") {
      // « Comparatif »: the photo and the words share one white card, the photo running to the card's edge.
      return (
        <section
          id={block.id}
          aria-labelledby={block.title ? `${block.id}-titre` : undefined}
          data-testid="site-text-photo"
          className="grid scroll-mt-20 overflow-hidden rounded-[16px] border border-line bg-paper md:grid-cols-2"
        >
          <div className={`min-h-[200px] bg-tint bg-cover bg-center ${beside.left ? "" : "md:order-2"}`} style={{ backgroundImage: `url("${beside.url}")` }} />
          <div className="flex min-w-0 flex-col gap-3 p-6 md:p-8">
            {block.title && (
              <h2 id={`${block.id}-titre`} className="text-[22px] leading-tight font-bold">
                {block.title}
              </h2>
            )}
            {body}
            <a href={sitePath(site, null, "#reserver")} className="font-bold text-[var(--ps-navy)]">
              {fr.parkingSite.compare.bookMine} <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
      );
    }
    return (
      <section id={block.id} aria-labelledby={block.title ? `${block.id}-titre` : undefined} data-testid="site-text-photo" className="grid scroll-mt-20 items-center gap-6 md:grid-cols-2 md:gap-10">
        {beside.left ? (
          <>
            {image}
            {words}
          </>
        ) : (
          <>
            <div className="md:order-2">{image}</div>
            <div className="md:order-1">{words}</div>
          </>
        )}
      </section>
    );
  }
  return block.title ? (
    <Section id={block.id} title={block.title}>
      {body}
    </Section>
  ) : (
    <section id={block.id}>{body}</section>
  );
}

const ICONS: Record<string, string> = {
  // A plane, a train, a pin: where the shuttle goes.
  airport: "M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z",
  station: "M12 2c-4 0-8 .5-8 4v9.5A3.5 3.5 0 0 0 7.5 19L6 20.5v.5h2l2-2h4l2 2h2v-.5L16.5 19a3.5 3.5 0 0 0 3.5-3.5V6c0-3.5-4-4-8-4ZM7.5 17a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3.5-7H6V6h5v4Zm2 0V6h5v4h-5Zm3.5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z",
  other: "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z",
};

/** « Vos départs » (24/11/2026): one card per place the parking takes its travellers to; each opens its page when the site has pages. */
function Destinations({ site, block }: BlockProps) {
  const t = fr.parkingSite;
  const list = site.destinations ?? [];
  if (list.length === 0) return null;
  const band = isRich(site);
  const cards = (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {list.map(d => (
        <li key={d.slug} className={`${card} flex flex-col items-center gap-2 p-5 text-center`}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-8 fill-[var(--ps-accent)]">
            <path d={ICONS[d.kind] ?? ICONS.other} />
          </svg>
          <h3 className="text-[15px] font-bold tracking-wide uppercase">{d.name}</h3>
          <p className="text-[14px] leading-relaxed text-soft">{t.destinationText[d.kind] ?? t.destinationText.other}</p>
          {hasPages(site) && (
            <a href={sitePath(site, d.slug)} className="mt-auto rounded-[10px] bg-[var(--ps-accent)] px-4 py-2 text-[14px] font-semibold text-[var(--ps-ink)] no-underline">
              {t.learnMore}
              <span className="sr-only"> : {d.name}</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
  const title = block.title ?? t.destinationsTitle;
  if (site.theme === "compare") {
    // « Comparatif »: one card per destination, a pale head with its name in a dark pill, then the shuttle.
    return (
      <section id="departs" aria-labelledby="departs-titre" className="scroll-mt-20 bg-paper py-12 md:py-16">
        <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-3 px-4 md:px-8">
          <h2 id="departs-titre" className={`${heading} text-center`}>
            {title}
          </h2>
          <p className="mx-auto mb-3 max-w-[40em] text-center text-[16px] text-soft">{t.compare.destLead}</p>
          <ul data-testid="site-destinations" className={`grid gap-5 ${list.length > 1 ? "md:grid-cols-2" : "mx-auto w-full max-w-[520px]"}`}>
            {list.map(d => (
              <li key={d.slug} className="flex flex-col overflow-hidden rounded-[16px] border border-line bg-paper">
                <div className="relative flex h-[120px] items-center justify-center bg-gradient-to-br from-[#C6D3DE] to-[#7E93A7]">
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="size-12 fill-white/80">
                    <path d={ICONS[d.kind] ?? ICONS.other} />
                  </svg>
                  <span className="absolute bottom-3 left-4 rounded-full bg-[var(--ps-navy)] px-3 py-1 text-[13px] font-bold text-white">{d.name}</span>
                </div>
                <div className="flex flex-1 flex-col gap-3 p-5">
                  <p className="text-[15px] leading-relaxed text-soft">{t.destinationText[d.kind] ?? t.destinationText.other}</p>
                  <p className="mt-auto rounded-[10px] bg-tint px-3.5 py-2.5 text-[14px] font-bold">🚐 {t.compare.destInfo}</p>
                  {hasPages(site) && (
                    <a href={sitePath(site, d.slug)} className="font-bold text-[var(--ps-navy)]">
                      {t.learnMore} <span aria-hidden="true">→</span>
                      <span className="sr-only"> : {d.name}</span>
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }
  if (!band) {
    return (
      <Section id="departs" title={title}>
        {cards}
      </Section>
    );
  }
  return (
    <section id="departs" aria-labelledby="departs-titre" className="scroll-mt-20 bg-[var(--ps-accent2)] py-10 text-[var(--ps-ink2)]">
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5 px-4 md:px-8">
        <h2 id="departs-titre" className={`${heading} text-center`}>
          {title}
        </h2>
        <div className="text-ink">{cards}</div>
      </div>
    </section>
  );
}

/** « Bande d'appel » (24/11/2026): one sentence and the button that leads to the booking. */
function Cta({ site, block }: BlockProps) {
  const t = fr.parkingSite;
  const band = isRich(site);
  if (site.theme === "compare") {
    return (
      <section className="bg-gradient-to-r from-[var(--ps-navy)] to-[#12406E] py-12 text-white md:py-16">
        <div className="mx-auto flex w-full max-w-[1040px] flex-col items-center gap-3 px-4 text-center md:px-8">
          <h2 className="text-[26px] leading-tight font-extrabold md:text-[34px]" style={{ color: "#ffffff" }}>
            {block.title ?? t.ctaTitle}
          </h2>
          <p className="text-[16px] text-white/90">{t.compare.ctaLead}</p>
          <a href={sitePath(site, null, "#reserver")} className="mt-2 rounded-full bg-[var(--ps-accent)] px-6 py-3 text-[15px] font-bold text-[var(--ps-ink)] no-underline">
            {t.compare.bookMine}
          </a>
        </div>
      </section>
    );
  }
  return (
    <section className={`bg-[var(--ps-accent)] text-[var(--ps-ink)] ${band ? "py-10" : "rounded-[16px] py-8"}`}>
      <div className="mx-auto flex w-full max-w-[1040px] flex-col items-center gap-4 px-4 text-center md:px-8">
        <h2 className={heading}>{block.title ?? t.ctaTitle}</h2>
        <a href={sitePath(site, null, "#reserver")} className="rounded-[10px] bg-[var(--ps-accent2)] px-5 py-2.5 text-[15px] font-bold text-[var(--ps-ink2)] no-underline">
          {t.ctaButton}
        </a>
      </div>
    </section>
  );
}

/** Blocks that span the whole width in every look but the sober one. */
export const BAND_BLOCKS: readonly string[] = ["destinations", "cta"];

export const BLOCKS: Record<SiteBlockKind, (props: BlockProps) => React.ReactNode> = {
  booking: Booking,
  highlights: Highlights,
  steps: Steps,
  pricing: Pricing,
  photos: Photos,
  access: Access,
  services: Services,
  conditions: Conditions,
  faq: Faq,
  contact: Contact,
  text: Text,
  destinations: Destinations,
  cta: Cta,
};

/** The anchor and the menu label of a block; null: not in the menu. */
export function menuEntry(block: SiteBlock): { href: string; label: string } | null {
  const more = fr.parkingMore;
  const entries: Partial<Record<SiteBlockKind, [string, string]>> = {
    pricing: ["tarifs", more.prices],
    steps: ["deroulement", fr.parking.howItGoes],
    access: ["acces", fr.parking.access],
    contact: ["contact", fr.parkingSite.contact],
  };
  const entry = entries[block.kind as SiteBlockKind];
  return entry ? { href: `#${entry[0]}`, label: block.title ?? entry[1] } : null;
}

/** The blocks this site knows how to draw, in the manager's order. */
export const knownBlocks = (blocks: SiteBlock[]) => blocks.filter(b => b.enabled && b.kind in BLOCKS);
