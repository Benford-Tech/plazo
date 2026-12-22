import { childSeatsSummary, hasChildSeats } from './child-seats';
import { PublicBooking } from '@/interfaces/booking.interface';
import { greetingName } from './customer-name';
import { isTrackableFlight } from './reservation';

/**
 * French copy of the emails and SMS sent to travellers. Pure functions: the product name and the
 * manage link are passed in (the name lives in product.json only).
 */

export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

const COLORS = { brand: '#ff6600', accent: '#ff8a3d', ink: '#1e1e1e', soft: '#6f6a66', line: '#ece4de', tint: '#fff7f1', plate: '#1F3FA6' };

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 3499 -> "34,99 €" (plain spaces: SMS-safe). */
export function formatEuros(cents: number): string {
  const [units, decimals] = (cents / 100).toFixed(2).split('.');
  return `${units.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${decimals} €`;
}

function parts(local: string) {
  const [date, time] = local.split('T');
  const [year, month, day] = date.split('-').map(Number);
  return { utcDay: new Date(Date.UTC(year, month - 1, day)), time, day, month };
}

/** "2026-10-04T06:30" -> "dimanche 4 octobre 2026 à 06:30". */
export function formatLocalLong(local: string): string {
  const { utcDay, time } = parts(local);
  const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(utcDay);
  return `${day} à ${time}`;
}

/** "2026-10-04T06:30" -> "04/10 à 06:30". */
export function formatLocalShort(local: string): string {
  const { time, day, month } = parts(local);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')} à ${time}`;
}

const paidOnline = (booking: PublicBooking) => booking.paymentMode === 'online';

function cancellationSentence(booking: PublicBooking): string {
  if (!booking.cancellableUntil) return 'Cette réservation ne peut pas être annulée en ligne.';
  const refund = paidOnline(booking) ? ' Vous serez alors remboursé intégralement sur votre carte, sous 5 à 10 jours.' : '';
  if (booking.cancellationPolicy === 'free_until_arrival')
    return `Vous pouvez l'annuler en ligne, sans frais, jusqu'à l'heure d'arrivée prévue.${refund}`;
  return `Vous pouvez l'annuler en ligne, sans frais, jusqu'au ${formatLocalLong(booking.cancellableUntil)}.${refund}`;
}

/**
 * " (dont 15,00 € de frais de nuit)" when the total includes night fees (12/10/2026), " (dont 50,00 € de services)" with
 * services for the car paid with the booking (21/10/2026), both joined by « et », else "".
 */
function nightFeeNote(booking: PublicBooking): string {
  const parts = [
    ...(booking.nightFee ? [`${formatEuros(booking.nightFee.totalCents)} de frais de nuit`] : []),
    ...(booking.extrasCents ? [`${formatEuros(booking.extrasCents)} de services`] : []),
  ];
  return parts.length ? ` (dont ${parts.join(' et ')})` : '';
}

/** What the traveller paid: the stay and the services asked with it. */
function totalCents(booking: PublicBooking): number | null {
  return booking.priceCents === null ? null : booking.priceCents + (booking.extrasCents ?? 0);
}

/** The total line of the confirmation, paid by card on the site or to pay at the parking: [bold part, rest, note]. */
function totalParts(booking: PublicBooking, total: string): [string, string, string] {
  const night = nightFeeNote(booking);
  return paidOnline(booking)
    ? [`Total : ${total}`, `${night}, payé en ligne par carte.`, 'Rien à régler au parking : présentez simplement votre référence ou votre plaque.']
    : [`Total : ${total}`, `${night}, à régler sur place, au parking.`, "Aucun paiement n'a été demandé en ligne."];
}

/** What happens to the money after a cancellation. */
function cancellationMoneySentence(booking: PublicBooking): string {
  if (booking.payment?.status === 'refunded' && booking.priceCents !== null) {
    return `Remboursement intégral de ${formatEuros(totalCents(booking)!)} sur votre carte, sous 5 à 10 jours.`;
  }
  if (paidOnline(booking)) return 'Rien ne vous a été débité pour cette réservation.';
  return 'Rien ne vous sera demandé : le paiement se faisait sur place.';
}

function detailRows(booking: PublicBooking): [string, string][] {
  const rows: [string, string][] = [
    ['Référence', booking.reference],
    ['Parking', `${booking.parking.title} · ${booking.parking.airport.name}`],
    ['Arrivée', formatLocalLong(booking.arrivalAt)],
    ['Retour', formatLocalLong(booking.returnAt)],
    ['Durée', `${booking.days} jour${booking.days > 1 ? 's' : ''}`],
    // 15/10/2026: a booking imported without its plate has no « Véhicule » row.
    ...(booking.plate.trim() ? [['Véhicule', booking.plate] as [string, string]] : []),
    ['Passagers', String(booking.passengers)],
  ];
  // 24/10/2026: the child seats the parking installs in the shuttle, both ways.
  if (hasChildSeats(booking.childSeats))
    rows.push(['Sièges auto', `${childSeatsSummary(booking.childSeats, ', ')} (installés dans la navette, aller et retour)`]);
  if (booking.departureFlight) rows.push(['Vol aller', booking.departureFlight]);
  if (booking.outbound?.shuttleAt) rows.push(['Navette aller', `vers le terminal, départ prévu vers ${booking.outbound.shuttleAt.slice(11, 16)}`]);
  if (booking.returnFlight) rows.push(['Vol retour', booking.returnFlight]);
  if (booking.parking.address) rows.push(['Adresse', booking.parking.address]);
  if (booking.parking.phone) rows.push(['Téléphone', booking.parking.phone]);
  if (booking.parking.shuttleMinutes) rows.push(['Navette', `environ ${booking.parking.shuttleMinutes} min jusqu'au terminal`]);
  if (booking.parking.openingHours) rows.push(['Horaires', booking.parking.openingHours]);
  if (booking.parking.meetingLabel) {
    rows.push([
      'Retour',
      `rendez-vous navette : ${booking.parking.meetingLabel}${booking.parking.meetingInstructions ? ` · ${booking.parking.meetingInstructions}` : ''}`,
    ]);
  }
  return rows;
}

/** "Le jour du départ", in three steps (B, 06/10/2026): the same words as the site's confirmation page. */
export function departureDaySteps(booking: PublicBooking): [string, string][] {
  const shuttle = booking.parking.shuttleMinutes
    ? ` Prévoyez ${booking.parking.shuttleMinutes} min de navette avant l'heure conseillée par votre compagnie.`
    : '';
  return [
    ['Rendez-vous au parking', `${booking.parking.address ?? booking.parking.title}.${shuttle}`],
    [
      'Donnez votre référence ou votre plaque',
      "L'accueil vous attend : tout est déjà réglé, vous laissez la voiture et les clés, la navette vous dépose au terminal.",
    ],
    [
      'Au retour, on suit votre vol',
      isTrackableFlight(booking.returnFlight)
        ? `Dès l'atterrissage du ${booking.returnFlight}, vous recevez un SMS avec le point de rendez-vous de la navette.`
        : booking.returnFlight
          ? `Retour indiqué : ${booking.returnFlight}. Indiquez votre numéro de vol dans votre réservation pour recevoir un SMS à l'atterrissage avec le point de rendez-vous de la navette.`
          : "Indiquez votre vol retour dans votre réservation : vous recevrez un SMS à l'atterrissage avec le point de rendez-vous de la navette.",
    ],
  ];
}

function stepsHtml(booking: PublicBooking): string {
  const items = departureDaySteps(booking)
    .map(
      ([title, text], i) => `<li style="margin:0 0 8px;font-size:14px"><strong>${i + 1}. ${escapeHtml(title)}</strong><br>${escapeHtml(text)}</li>`,
    )
    .join('');
  return `<h2 style="margin:20px 0 8px;font-size:15px">Le jour du départ</h2><ol style="margin:0;padding-left:18px">${items}</ol>`;
}

function plateHtml(plate: string): string {
  return (
    `<span style="display:inline-block;border:1px solid ${COLORS.ink};border-radius:4px;background:#fff;font-family:Menlo,Consolas,monospace;font-weight:700;white-space:nowrap">` +
    `<span style="display:inline-block;background:${COLORS.plate};color:#fff;padding:2px 5px;border-radius:3px 0 0 3px">F</span>` +
    `<span style="display:inline-block;padding:2px 8px">${escapeHtml(plate)}</span></span>`
  );
}

function layout(productName: string, title: string, body: string): string {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${COLORS.tint};font-family:Inter,Helvetica,Arial,sans-serif;color:${COLORS.ink}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.tint}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:1px solid ${COLORS.line};border-radius:16px;overflow:hidden">
<tr><td style="background:${COLORS.brand};padding:18px 24px;color:#fff;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-size:22px">${escapeHtml(productName)}</td></tr>
<tr><td style="padding:24px">${body}</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:${COLORS.soft}">Cet email vous est envoyé par ${escapeHtml(productName)} à la suite de votre réservation.</p>
</td></tr></table>
</body></html>`;
}

function detailsTable(booking: PublicBooking): string {
  const rows = detailRows(booking)
    .map(([label, value]) => {
      const cell = label === 'Véhicule' ? plateHtml(value) : escapeHtml(value);
      return `<tr><td style="padding:6px 0;color:${COLORS.soft};font-size:14px;vertical-align:top;width:110px">${label}</td><td style="padding:6px 0;font-size:14px">${cell}</td></tr>`;
    })
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${COLORS.line};border-bottom:1px solid ${COLORS.line};margin:16px 0">${rows}</table>`;
}

function totalHtml(booking: PublicBooking, total: string): string {
  const [label, rest, note] = totalParts(booking, total);
  return `<p style="margin:0;font-size:16px"><strong>${escapeHtml(label)}</strong>${escapeHtml(rest)}</p><p style="margin:4px 0 0;font-size:13px;color:${COLORS.soft}">${escapeHtml(note)}</p>`;
}

export function confirmationEmail(productName: string, booking: PublicBooking, manageUrl: string | null): EmailMessage {
  const subject = `Réservation ${booking.reference} confirmée · ${booking.parking.title}`;
  const total = booking.priceCents !== null ? formatEuros(totalCents(booking)!) : null;
  const manage = manageUrl
    ? `<p style="margin:24px 0 8px"><a href="${escapeHtml(manageUrl)}" style="display:inline-block;background:${COLORS.accent};background-image:linear-gradient(96deg,#ff8a3d,#f0a36b);color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">Gérer ma réservation</a></p>
<p style="margin:0;font-size:13px;color:${COLORS.soft}">Vous pourrez y indiquer ou changer votre vol retour${booking.cancellableUntil ? ', ou annuler' : ''}.</p>`
    : `<p style="margin:24px 0 0;font-size:13px;color:${COLORS.soft}">Retrouvez votre réservation sur le site, rubrique « Ma réservation », avec sa référence et votre email.</p>`;

  const html = layout(
    productName,
    subject,
    `<h1 style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:500;font-size:26px">Votre place est réservée</h1>
<p style="margin:0;font-size:15px">Bonjour ${escapeHtml(greetingName(booking))}, merci pour votre réservation.</p>
${detailsTable(booking)}
${total ? totalHtml(booking, total) : ''}
${stepsHtml(booking)}
${booking.parking.conditions ? `<p style="margin:16px 0 0;font-size:14px"><strong>À savoir :</strong> ${escapeHtml(booking.parking.conditions)}.</p>` : ''}
<p style="margin:16px 0 0;font-size:14px">${escapeHtml(cancellationSentence(booking))}</p>
${manage}`,
  );

  const text = [
    `Bonjour ${greetingName(booking)},`,
    '',
    `Votre place est réservée : ${booking.parking.title} (${booking.parking.airport.name}).`,
    '',
    ...detailRows(booking).map(([label, value]) => `${label} : ${value}`),
    '',
    ...(total ? [(([label, rest, note]) => `${label}${rest} ${note}`)(totalParts(booking, total)), ''] : []),
    'Le jour du départ :',
    ...departureDaySteps(booking).map(([title, body], i) => `${i + 1}. ${title} — ${body}`),
    '',
    ...(booking.parking.conditions ? [`À savoir : ${booking.parking.conditions}.`, ''] : []),
    cancellationSentence(booking),
    '',
    manageUrl
      ? `Gérer ma réservation : ${manageUrl}`
      : 'Retrouvez votre réservation sur le site, rubrique « Ma réservation », avec sa référence et votre email.',
    '',
    `— ${productName}`,
  ].join('\n');

  return { subject, html, text };
}

export function cancellationEmail(productName: string, booking: PublicBooking): EmailMessage {
  const subject = `Réservation ${booking.reference} annulée · ${booking.parking.title}`;
  const summary = `Votre réservation ${booking.reference} (${booking.parking.title}, arrivée le ${formatLocalLong(booking.arrivalAt)}, retour le ${formatLocalLong(booking.returnAt)}) est annulée.`;
  const html = layout(
    productName,
    subject,
    `<h1 style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:500;font-size:26px">Réservation annulée</h1>
<p style="margin:0;font-size:15px">Bonjour ${escapeHtml(greetingName(booking))},</p>
<p style="margin:12px 0 0;font-size:15px">${escapeHtml(summary)}</p>
<p style="margin:12px 0 0;font-size:14px;color:${COLORS.soft}">${escapeHtml(cancellationMoneySentence(booking))}</p>`,
  );
  const text = [`Bonjour ${greetingName(booking)},`, '', summary, cancellationMoneySentence(booking), '', `— ${productName}`].join('\n');
  return { subject, html, text };
}

export function confirmationSms(productName: string, booking: PublicBooking, manageUrl: string | null): string {
  const total =
    booking.priceCents === null
      ? ''
      : paidOnline(booking)
        ? ` ${formatEuros(booking.priceCents)} payés.`
        : ` ${formatEuros(booking.priceCents)} à régler sur place.`;
  return (
    `${productName} : réservation ${booking.reference} confirmée. ${booking.parking.title}, ` +
    `arrivée le ${formatLocalShort(booking.arrivalAt)}, retour le ${formatLocalShort(booking.returnAt)}.${total}` +
    (booking.parking.phone ? ` Parking : ${booking.parking.phone}.` : '') +
    (manageUrl ? ` Gérer : ${manageUrl}` : '')
  );
}

// ---- The traveller's thread (B, 06/10/2026) ---------------------------------------------------

/** The day before the drop-off: where, when, the shuttle, the phone. */
export function reminderEmail(productName: string, booking: PublicBooking, manageUrl: string | null): EmailMessage {
  const subject = `Demain : votre parking ${booking.parking.title}, ${booking.arrivalAt.slice(11, 16)}`;
  const steps = departureDaySteps(booking);
  const html = layout(
    productName,
    subject,
    `<h1 style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:500;font-size:26px">À demain, ${escapeHtml(greetingName(booking))}</h1>
<p style="margin:0;font-size:15px">Votre dépôt est prévu <strong>${escapeHtml(formatLocalLong(booking.arrivalAt))}</strong> à ${escapeHtml(booking.parking.title)}.</p>
${detailsTable(booking)}
<ol style="margin:0;padding-left:18px">${steps.map(([t, b], i) => `<li style="margin:0 0 8px;font-size:14px"><strong>${i + 1}. ${escapeHtml(t)}</strong><br>${escapeHtml(b)}</li>`).join('')}</ol>
${manageUrl ? `<p style="margin:20px 0 0"><a href="${escapeHtml(manageUrl)}" style="display:inline-block;background:${COLORS.accent};background-image:linear-gradient(96deg,#ff8a3d,#f0a36b);color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">Ma réservation</a></p>` : ''}`,
  );
  const text = [
    `Bonjour ${greetingName(booking)},`,
    '',
    `À demain : dépôt prévu ${formatLocalLong(booking.arrivalAt)} à ${booking.parking.title}.`,
    '',
    ...detailRows(booking).map(([label, value]) => `${label} : ${value}`),
    '',
    ...steps.map(([t, b], i) => `${i + 1}. ${t} — ${b}`),
    '',
    ...(manageUrl ? [`Ma réservation : ${manageUrl}`, ''] : []),
    `— ${productName}`,
  ].join('\n');
  return { subject, html, text };
}

/**
 * Lien d'avis Google, option B (22/11/2026): the parking's review link under the summary, sent to every traveller (Google
 * forbids asking only the happy ones); nothing when the parking gave no link.
 */
function reviewBlockHtml(booking: PublicBooking): string {
  const url = booking.parking.reviewUrl;
  if (!url) return '';
  return `<div style="margin:20px 0 0;padding:16px 0 0;border-top:1px solid ${COLORS.line}">
<p style="margin:0;font-size:20px;letter-spacing:4px;color:${COLORS.brand}">★★★★★</p>
<p style="margin:6px 0 0;font-size:15px"><strong>Comment s'est passé votre séjour au ${escapeHtml(booking.parking.title)} ?</strong></p>
<p style="margin:4px 0 0;font-size:14px;color:${COLORS.soft}">Votre avis aide les autres voyageurs à choisir leur parking.</p>
<p style="margin:12px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:${COLORS.brand};color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">Laisser un avis sur Google</a></p>
</div>`;
}

function reviewBlockText(booking: PublicBooking): string[] {
  const url = booking.parking.reviewUrl;
  if (!url) return [];
  return [`Comment s'est passé votre séjour au ${booking.parking.title} ? Laisser un avis sur Google : ${url}`, ''];
}

/** After the handover: thanks, the stay's summary, the amount paid. */
export function closingEmail(productName: string, booking: PublicBooking, returnedAtLocal: string): EmailMessage {
  const subject = `Merci, et à bientôt · ${booking.parking.title}`;
  // 27/11/2026: only a booking paid on Plazo says « payé en ligne par carte »; one paid at a comparator, by phone or at the
  // counter tells nothing about the money (Plazo does not know what the traveller paid, nor how).
  const total = booking.priceCents !== null && paidOnline(booking) ? formatEuros(totalCents(booking)!) : null;
  const html = layout(
    productName,
    subject,
    `<h1 style="margin:0 0 8px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:500;font-size:26px">Bon retour, ${escapeHtml(greetingName(booking))}</h1>
<p style="margin:0;font-size:15px">Votre véhicule vous a été rendu le ${escapeHtml(formatLocalLong(returnedAtLocal))} à ${escapeHtml(booking.parking.title)}.</p>
${detailsTable(booking)}
${total ? `<p style="margin:0;font-size:16px"><strong>Total : ${escapeHtml(total)}</strong>${escapeHtml(nightFeeNote(booking))}, payé en ligne par carte.</p>` : ''}
${reviewBlockHtml(booking)}
<p style="margin:16px 0 0;font-size:14px">Un oubli dans la voiture, une remarque ? Le parking reste joignable${booking.parking.phone ? ` au ${escapeHtml(booking.parking.phone)}` : ''}.</p>
<p style="margin:12px 0 0;font-size:14px;color:${COLORS.soft}">Merci d'avoir choisi ${escapeHtml(productName)} : à bientôt pour votre prochain voyage.</p>`,
  );
  const text = [
    `Bonjour ${greetingName(booking)},`,
    '',
    `Votre véhicule vous a été rendu le ${formatLocalLong(returnedAtLocal)} à ${booking.parking.title}.`,
    '',
    ...detailRows(booking).map(([label, value]) => `${label} : ${value}`),
    '',
    ...(total ? [`Total : ${total}${nightFeeNote(booking)}, payé en ligne par carte.`, ''] : []),
    ...reviewBlockText(booking),
    `Un oubli dans la voiture, une remarque ? Le parking reste joignable${booking.parking.phone ? ` au ${booking.parking.phone}` : ''}.`,
    '',
    `Merci d'avoir choisi ${productName} : à bientôt pour votre prochain voyage.`,
  ].join('\n');
  return { subject, html, text };
}

/** Pushes of the thread (traveller app). */
export interface TravellerPush {
  title: string;
  body: string;
}

export function carParkedPush(spotCode: string | null, keyHook: string | null): TravellerPush {
  return {
    title: 'Votre voiture est garée',
    body: spotCode
      ? `Place ${spotCode}${keyHook ? ` · clés au crochet ${keyHook}` : ''} · elle vous attendra là au retour.`
      : 'Elle vous attendra au parking à votre retour.',
  };
}

export function bonVoyagePush(parkingTitle: string): TravellerPush {
  return { title: 'Bon voyage !', body: `Vous êtes déposé au terminal. ${parkingTitle} s'occupe de votre voiture jusqu'à votre retour.` };
}

export function handedBackPush(parkingTitle: string): TravellerPush {
  return { title: 'Bon retour !', body: `Votre véhicule vous a été rendu. Merci d'avoir choisi ${parkingTitle}, à bientôt.` };
}

// GSM 03.38 alphabet (basic set and extension table): anything else makes the SMS unicode.
const GSM7 = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà^{}\\[~]|€',
);

export function isGsm7(text: string): boolean {
  return [...text].every(char => GSM7.has(char));
}

// ---- Valet confirmation (22/12/2026, « Il faut un sms de confirmation pour les réservations de voiturier ») ----------

export interface ValetConfirmationFacts {
  parkingName: string;
  firstName: string | null;
  /** Local wall-clock times of the parking, "YYYY-MM-DDTHH:mm". */
  arrival: string;
  returnAt: string;
  meetingPoint: string;
  link: string | null;
}

/** « 23/12 à 08:00 » from a local "YYYY-MM-DDTHH:mm". */
function dayAndTime(local: string): string {
  return `${local.slice(8, 10)}/${local.slice(5, 7)} à ${local.slice(11, 16)}`;
}

/** The SMS confirming a valet booking: where and when the valet takes the car, the return, the booking's link. */
export function valetConfirmationSms(facts: ValetConfirmationFacts): string {
  const name = facts.firstName?.trim();
  return (
    `${facts.parkingName} : bonjour${name ? ` ${name}` : ''}, votre service voiturier est confirmé. ` +
    `Dépôt le ${dayAndTime(facts.arrival)} au point de rendez-vous : ${facts.meetingPoint}. ` +
    `Retour le ${dayAndTime(facts.returnAt)}. Merci de nous prévenir 10 min avant votre arrivée.` +
    (facts.link ? ` Votre réservation : ${facts.link}` : '')
  );
}
