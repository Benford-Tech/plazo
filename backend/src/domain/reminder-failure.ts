/**
 * 15/12/2026 (« alerter l'équipe lors d'une erreur d'envoi de SMS de la veille »): a day-before SMS that did not leave
 * (refused by Brevo, abandoned by the parking's phone after 2 hours, or refused by the network) is told to the managers
 * once, so that someone calls the traveller before the drop-off.
 */

/** Only the failures of this long ago are told (a failure found later is past news). */
export const FAILURE_ALERT_WINDOW_MS = 48 * 3600 * 1000;

export interface FailedReminder {
  /** « C. Martin ». */
  name: string;
  /** Local « HH:mm » of the drop-off. */
  arrival: string;
}

/** « C. Martin » from the traveller's names (never the full last name in a push). */
export function shortTravellerName(firstName: string, lastName: string): string {
  const first = firstName.trim();
  const last = lastName.trim();
  if (first && last) return `${first.charAt(0).toUpperCase()}. ${last}`;
  return first || last || 'Un client';
}

export function reminderFailureAlert(failed: FailedReminder[]): { title: string; body: string } {
  const n = failed.length;
  const title = n === 1 ? 'SMS de la veille non envoyé' : `${n} SMS de la veille non envoyés`;
  const first = failed[0];
  const named = `${first.name} (dépôt ${first.arrival})`;
  const who = n === 1 ? named : `${named} et ${n - 1} autre${n > 2 ? 's' : ''}`;
  const call = n === 1 ? 'Prévenez-le par téléphone.' : 'Prévenez-les par téléphone.';
  return { title, body: `${who} : le SMS n'est pas parti. ${call}` };
}
