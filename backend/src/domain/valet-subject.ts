/**
 * 26/12/2026 (a valet booking imported as a shuttle one → « Dans le titre du mail de réservation »): a comparator that sells the valet service says it in the booking email's subject (« … - Voiturier »,
 * « Valet », « Meet & Greet »). Such a booking is a valet booking, whatever its body says. « Sans voiturier » or
 * « navette » alone is not.
 */
const VALET = /\b(?:voiturier|valet|meet\s*(?:&|and|et|n)?\s*greet|jockey)\b/i;
const NOT_VALET = /\bsans\s+(?:service\s+)?voiturier\b|\bno\s+valet\b/i;

export function valetInSubject(subject: string | null | undefined): boolean {
  if (!subject) return false;
  const text = subject.normalize('NFC');
  return VALET.test(text) && !NOT_VALET.test(text);
}
