// Shapes returned by the backend (names follow the API).
import type { ChildSeats } from "./child-seats";

export type { ChildSeats };

export type StaffRole = "manager" | "agent" | "driver" | "valet";

export interface TokenObj {
  token: string;
  expires: string;
}

export interface TokenData {
  access: TokenObj;
  refresh: TokenObj;
}

export interface Staff {
  id: string;
  operatorId: string;
  email: string;
  /** First and last name (06/10/2026); `name` is the display form "Prénom Nom". */
  firstName?: string;
  lastName?: string;
  name: string;
  phone: string | null;
  role: StaffRole;
  isActive: boolean;
  lastLoginAt: string | null;
  /** 14/11/2026: the last request made with a session (absent from older APIs). */
  lastActiveAt?: string | null;
  /** The post held today (R-C, chosen in the app); null until chosen. */
  post?: StaffRole | null;
  postSetAt?: string | null;
  effectivePost?: StaffRole;
  /** The shuttle taken for the day (V-A), null when none. */
  vehicle?: {
    id: string;
    model: string;
    colour: string | null;
    plate: string | null;
    seats: number | null;
  } | null;
  createdAt: string;
  /** 30/10/2026: when the member's photo was last changed (null: none, the initials stand in). */
  photoUpdatedAt?: string | null;
  operatorName?: string;
  /** 02/11/2026: when the parking's logo was last set (null: none), shown next to the Plazo Pro sign. */
  operatorLogoUpdatedAt?: string | null;
  /** 24/11/2026: the Plazo Pro billing hidden by the platform (no Abonnement, no plans in « Mon contrat »). */
  proBillingHidden?: boolean;
  /** Platform owner (PLATFORM_ADMIN_EMAILS): sees the "Plateforme" space. */
  isPlatformAdmin?: boolean;
  /** False until a self sign-up confirms its email (the listing cannot be sent for review before). */
  emailVerified?: boolean;
  /** Set while a platform admin views an operator's space ("Ouvrir son espace"). */
  /** platformAccount: the platform's own account (« Plazo (tests) »), whose team can be managed in consultation. */
  viewAs?: {
    operatorId: string;
    operatorName: string;
    platformAccount?: boolean;
    /** 10/11/2026: the admin's own operator, for the parking switcher (missing from an older API). */
    realOperatorId?: string;
    realOperatorName?: string;
  } | null;
  /** Team list (13/10/2026): how the member signs in to Plazo Pro (missing from an older API). */
  signIn?: SignInMethod[];
  /** Session user (13/10/2026): whether a usable password is set, and the linked Apple / Google identities. */
  hasPassword?: boolean;
  identities?: { provider: IdentityProvider; email: string | null }[];
  /** 21/10/2026: set inside the prospects' demo (« Parking des Cèdres »), with its next nightly reset. */
  demo?: { resetsAt: string } | null;
}

/** 13/10/2026: Plazo Pro can be signed in to with Apple (iPhone) or Google (Android). */
export type IdentityProvider = "apple" | "google";
export type SignInMethod = "password" | IdentityProvider;

/** GET /internal/auth/providers (googleClientId: 22/10/2026, absent from an older API). */
export interface AuthProviders {
  apple: boolean;
  google: boolean;
  googleClientId?: string | null;
}

/** POST /internal/auth/google: a member signed in, or a Google account in no team yet (onboarding, Plazo Pro only). */
export type IdentitySignIn =
  | { status: "signed_in"; tokenData: TokenData; user: Staff }
  | { status: "onboarding"; onboardingToken: string };

/** The roles a person can be given when a manager accepts their request (never « Gérant »). */
export type JoinRole = Exclude<StaffRole, "manager">;

/** GET /internal/staff/join-code: today's code of the operator, changing by itself at local midnight. */
export interface JoinCode {
  /** « K7QM2-XP9TD » */
  code: string;
  /** Local day of the operator's first parking (YYYY-MM-DD). */
  day: string;
  validUntil: string;
  operatorName: string;
  /** False for a demo, suspended or archived operator: the API refuses its code (absent from an older API). */
  accepting?: boolean;
}

/** A pending request to join the team (GET /internal/staff/join-requests). */
export interface JoinRequest {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  /** An Apple « Masquer mon adresse » relay address. */
  isPrivateEmail: boolean;
  provider: IdentityProvider;
  wishedRole: JoinRole;
  createdAt: string;
  expiresAt: string;
}

export type JoinRequestStatus =
  | "pending"
  | "accepted"
  | "refused"
  | "cancelled"
  | "expired";

/** A request as its author sees it (answer of the refusal). */
export interface JoinRequestView {
  id: string;
  status: JoinRequestStatus;
  operatorName: string;
  firstName: string;
  lastName: string;
  wishedRole: JoinRole;
  role: JoinRole | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
}

export interface Parking {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  totalCapacity: number;
  safetyMarginPct: number;
  shuttleTravelMinutes: number;
  /** Shuttle waves (V-A, 05/10/2026). */
  terminalLeadMinutes: number;
  landingDelayMinutes: number;
  /** R-B (07/10/2026): who sees the position of the shuttles. */
  shuttleTracking: ShuttleTracking;
  /** 27/10/2026: where the valet meets the travellers at the airport (null: Terminal 1 · dépose-minute). */
  valetMeetingPoint?: string | null;
  /** 11/11/2026: the day-before message's {chauffeur} and {conditions}. */
  driverPhone?: string | null;
  travellerConditions?: string | null;
  /**
   * 09/10/2026: `totalCapacity` and `declaredCapacity` are the figure typed by the operator;
   * `effectiveCapacity` is the one used everywhere (the plan's files, else its active spots, else
   * the declared figure) and `bookableCapacity` is taken from it.
   */
  declaredCapacity: number;
  effectiveCapacity: number;
  capacitySource: CapacitySource;
  bookableCapacity: number;
  /** The parking's position (its address's when not placed), null when unknown. */
  lat: number | null;
  lng: number | null;
}

/** R-B (07/10/2026): nobody (the drivers do not share it), the team only, or the team and the travellers. */
export type ShuttleTracking = "off" | "team" | "everyone";

/** Where the capacity used everywhere comes from (09/10/2026). */
export type CapacitySource = "files" | "spots" | "declared";

export interface ParkingSettings {
  name: string;
  address: string | null;
  totalCapacity: number;
  safetyMarginPct: number;
  shuttleTravelMinutes: number;
  terminalLeadMinutes?: number;
  landingDelayMinutes?: number;
  valetMeetingPoint?: string | null;
  driverPhone?: string | null;
  travellerConditions?: string | null;
}

export interface NewStaff {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  role: StaffRole;
  password: string;
}

export type ReservationStatus =
  | "upcoming"
  | "arrived"
  | "shuttled_out"
  | "return_requested"
  | "back_at_parking"
  | "returned"
  | "cancelled"
  | "no_show";
export type ReservationChannel =
  | "website"
  | "phone"
  | "counter"
  | "aggregator"
  | "import"
  | "plazo";

/** 27/10/2026: how the car changes hands: the shuttle, or a valet at the terminal (« Voiturier au terminal »). */
export type Handover = "shuttle" | "valet";

/** 29/10/2026 (« Payé par »): how a booking not made on Plazo was paid; `online` is a Plazo booking's. */
export type PaymentMethod = "card" | "cash" | "cheque" | "transfer" | "holiday_vouchers" | "comparator";
export type PaidBy = PaymentMethod | "online";

export interface Reservation {
  id: string;
  handover?: Handover;
  /** 29/10/2026 (« Payé par »): null when not said, always null on a Plazo booking (paid online). */
  paymentMethod?: PaymentMethod | null;
  /** 15/11/2026: when the parking contract was signed (planning, list and detail), null while it is not. */
  contractSignedAt?: string | null;
  /** 29/10/2026: the file it was imported from (detail only). */
  import?: { id: string; fileName: string; createdAt: string; undoneAt: string | null } | null;
  /** What the comparator takes and what the operator keeps (managers only; 19/10/2026). */
  commission?: ReservationCommission | null;
  commissionOverrideBp?: number | null;
  commissionOverrideCents?: number | null;
  reference: string;
  parkingId: string;
  channel: ReservationChannel;
  channelDetail: string | null;
  status: ReservationStatus;
  /** Online payments only (Plazo bookings); a refunded booking cannot be reopened. */
  paymentStatus?: "pending" | "paid" | "expired" | "refunded" | null;
  arrivalAt: string;
  returnAt: string;
  passengers: number;
  /** The display form "Prénom Nom", recomputed by the server (09/10/2026: first and last name apart; missing from an older API). */
  customerName: string;
  customerFirstName?: string;
  customerLastName?: string;
  customerPhone: string;
  customerEmail: string | null;
  plate: string;
  returnFlight: string | null;
  /** Outbound flight (V-A) and its tracking. */
  departureFlight: string | null;
  departureStatus: string | null;
  departureScheduledAt: string | null;
  departureEstimatedAt: string | null;
  departureTerminal: string | null;
  notes: string | null;
  /** E (06/10/2026): the traveller's message for the parking, their vehicle, and today's return notice. */
  customerNote?: string | null;
  vehicleModel?: string | null;
  vehicleColour?: string | null;
  returnNoticeKind?: ReturnNoticeKind | null;
  returnNoticeText?: string | null;
  returnNoticeAt?: string | null;
  externalReference: string | null;
  priceCents: number | null;
  /** What the traveller was charged online (Plazo bookings). */
  chargedCents?: number | null;
  /**
   * Night fees (12/10/2026): the « Dépôt de nuit » and « Retour de nuit » fees a Plazo booking was charged, frozen at
   * booking and included in `priceCents`; null when none (and always for staff bookings and imports).
   */
  nightArrivalFeeCents?: number | null;
  nightReturnFeeCents?: number | null;
  overbooked: boolean;
  /** Terms accepted by the traveller (bookings made on the public site only). */
  cancellationPolicy: CancellationPolicy | null;
  arrivedAt: string | null;
  returnedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  /** The statuses this staff member may set next (served by GET /internal/reservations/:id, 06/10/2026). */
  nextStatuses?: ReservationStatus[];
  /** Return flight tracking (bloc 3), on the full row. */
  flightStatus?: string | null;
  flightScheduledAt?: string | null;
  flightEstimatedAt?: string | null;
  flightLandedAt?: string | null;
  flightTerminal?: string | null;
  flightGate?: string | null;
  /** The spot's code, when placed (GET /internal/reservations/:id includes it). */
  spot?: { code: string } | null;
  /** S-C (07/10/2026): the file the car stands in and its position from the aisle (1 = first out). */
  file?: { id: string; code: string; name: string | null } | null;
  filePosition?: number | null;
  /** Bloc 2, Occupation: the spot and the key hook (null until placed). */
  spotId?: string | null;
  keyHook?: string | null;
  /** « Clés laissées » (26/10/2026): keys handed over, hook noted or not. */
  keysLeftAt?: string | null;
  /** Where the car is parked (06/10/2026): GPS fix by the traveller or the valet. */
  carLat?: number | null;
  carLng?: number | null;
  carAccuracyM?: number | null;
  carLocatedAt?: string | null;
  carLocatedBy?: "traveller" | "staff" | null;
  carNote?: string | null;
  /** D-A: the stop serving this traveller (null: the airport). */
  stopId?: string | null;
  stop?: { id: string; name: string; kind: ShuttleStopKind } | null;
  /** « Embarquer en un geste » (14/10/2026): checked in as they boarded a drop-off (GET /internal/reservations/:id). */
  boardingCheckIn?: BoardingCheckIn | null;
  /** 12/11/2026: no place yet, the traveller gone in the shuttle since then: « À garer » (GET /internal/reservations/:id). */
  toPark?: { since: string } | null;
  /** « Sièges auto » (24/10/2026): the child seats to install in the shuttle; missing from an older API. */
  childSeats?: ChildSeats | null;
}

/**
 * « Pointé à l'embarquement par Karim » (14/10/2026): a traveller checked in ("Sur place") by the driver as they boarded
 * the shuttle to the terminal; null when checked in otherwise.
 */
export interface BoardingCheckIn {
  /** The trip's driver, null when unknown. */
  driverFirstName: string | null;
  /** When they were checked in (the booking's arrivedAt). */
  at: string;
}

export interface NightLoad {
  date: string;
  count: number;
  bookable: number;
  free: number;
  overbooked: boolean;
}

/** « Planning prévisionnel » (28/10/2026): one local day of GET /internal/planning/forecast. */
export interface ForecastDay {
  date: string;
  arrivals: number;
  /** Cars going home that day (« Départs » on screen). */
  returns: number;
  /** Cars parked the night of that day. */
  parked: number;
  bookable: number;
  free: number;
  overbooked: boolean;
}

export interface PlanningForecast {
  today: string;
  timezone: string;
  from: string;
  to: string;
  bookableCapacity: number;
  days: ForecastDay[];
}

/** A traveller telling the parking they are coming (live position, announce, or at the meeting point). */
export type ArrivalKind = "outbound" | "return";
export type ArrivalState = "sharing" | "announced" | "at_meeting_point";

export interface MeetingPoint {
  lat: number;
  lng: number;
  source: "parking" | "return_point" | "airport";
  label: string | null;
}

export interface ArrivalSignal {
  id: string;
  reservationId: string;
  reference: string;
  kind: ArrivalKind;
  state: ArrivalState;
  customerName: string;
  /** 09/10/2026: the first and last name apart, when the server sends them (the banner then matches the push). */
  customerFirstName?: string | null;
  customerLastName?: string | null;
  plate: string;
  passengers: number;
  returnFlight: string | null;
  scheduledAt: string;
  startedAt: string;
  expiresAt: string;
  distanceM: number | null;
  etaMinutes: number | null;
  etaAt: string | null;
  announcedMinutes: number | null;
  atMeetingPointAt: string | null;
  position: { lat: number; lng: number; accuracyM: number | null } | null;
  positionUpdatedAt: string | null;
  positionAgeSeconds: number | null;
  meetingPoint: MeetingPoint | null;
  /** E (06/10/2026): the traveller's word for the parking, sent with the signal. */
  note?: string | null;
}

/** A driver's running trip (position shared with its passengers), as the planning shows it. */
export interface ShuttleTripSummary {
  id: string;
  /** pickup: to the airport for returning travellers; dropoff: to the terminal with arrived ones. */
  direction: "pickup" | "dropoff";
  driverId: string;
  driverName: string;
  startedAt: string;
  reservationIds: string[];
}

export interface LiveArrivals {
  serverTime: string;
  signals: ArrivalSignal[];
  shuttleTrips?: ShuttleTripSummary[];
}

/** A planning row: the booking, its traveller's live signal and the shuttle trip picking them up, if any. */
export type PlanningRow = Reservation & {
  /** 30/10/2026: the stop's name (null: the airport) and the cities of the flights, read by the tracking. */
  stopName?: string | null;
  departureCity?: string | null;
  returnCity?: string | null;
  arrivalSignal?: ArrivalSignal | null;
  shuttleTrip?: Pick<
    ShuttleTripSummary,
    "id" | "driverName" | "startedAt"
  > | null;
};

/** Where the shuttle meets travellers at the airport on their return (Parking page). */
export interface ReturnMeetingPoint {
  lat: number;
  lng: number;
  label: string | null;
  instructions: string | null;
  photoUrl: string | null;
}

/** The vehicle sheet (V-A "Fiche complète", 04/10/2026). */
export interface ShuttleVehicle {
  id: string;
  model: string;
  colour: string | null;
  plate: string | null;
  /** Passenger seats, the driver's excluded; null when unknown. */
  seats: number | null;
  inService: boolean;
  /** The usual driver, preselected in their app. */
  driverId: string | null;
  driverName: string | null;
  /** Who took it today (V-A), null when free. */
  holderId?: string | null;
  holderName?: string | null;
}

export type ShuttleStopKind = "airport" | "station" | "other";

/** A place the shuttle serves (D-A, 05/10/2026): the airport (built in, id null) or a stop of the parking. */
export interface ShuttleStop {
  id: string | null;
  kind: ShuttleStopKind;
  name: string;
  lat: number;
  lng: number;
  instructions: string | null;
  builtIn: boolean;
}

export interface ShuttleStopInput {
  kind: ShuttleStopKind;
  name: string;
  lat: number;
  lng: number;
  instructions: string | null;
}

export type ShuttleVehicleInput = Omit<ShuttleVehicle, "id" | "driverName">;

export interface Planning {
  date: string;
  timezone: string;
  parking: { id: string; name: string; bookableCapacity: number };
  arrivals: PlanningRow[];
  returns: PlanningRow[];
  nights: NightLoad[];
  stats: {
    arrivals: number;
    arrived: number;
    returns: number;
    returnsWithFlight: number;
  };
  /** A gateway SMS waiting for the operator's phone for more than 10 minutes, else null. */
  smsWarning?: { pending: number } | null;
}

export interface CapacityPreview {
  nights: NightLoad[];
  fullNights: string[];
  canForce: boolean;
}

/** Dates are local to the parking, "YYYY-MM-DDTHH:mm". */
export interface ReservationInput {
  channel: ReservationChannel;
  channelDetail?: string | null;
  arrivalAt: string;
  returnAt: string;
  passengers: number;
  /** 09/10/2026: the traveller's first and last name; the server builds `customerName` from them. */
  customerFirstName: string;
  customerLastName: string;
  customerPhone: string;
  customerEmail?: string | null;
  plate: string;
  returnFlight?: string | null;
  departureFlight?: string | null;
  /** D-A: a stop of the parking, or null for the airport. */
  stopId?: string | null;
  notes?: string | null;
  customerNote?: string | null;
  vehicleModel?: string | null;
  vehicleColour?: string | null;
  externalReference?: string;
  /** 10/11/2026: on creation, the number moves from a closed booking that holds it (a change mail of a closed booking). */
  takeReferenceFromClosed?: boolean;
  /** 10/10/2026: null clears it on an edit (never a Plazo booking's). */
  priceCents?: number | null;
  /** The amount read in the comparator's email (« Compléter »), on creation only. */
  importedPriceCents?: number;
  /** « Sièges auto » (24/10/2026): each 0 to 4, fewer than the passengers; on an edit, absent = unchanged, null = none. */
  childSeats?: ChildSeats | null;
  handover?: Handover;
  /** 29/10/2026: on an edit, absent = unchanged, null = not said. */
  paymentMethod?: PaymentMethod | null;
  force?: boolean;
}

export interface Paginated<T> {
  docs: T[];
  totalDocs: number;
  page: number;
  limit: number;
  totalPages: number;
  hasPrevPage: boolean;
  hasNextPage: boolean;
}

/**
 * GET /internal/reservations (10/10/2026): chronological, by arrival. Without a search page 1 opens on today, pages 0
 * and below go back in time; `pageNumber` is the page's place among all of them, for « Page 3 / 4 ».
 */
export interface ReservationPage extends Paginated<Reservation> {
  pageNumber?: number;
  /** 21/10/2026: how many bookings have no price (managers only; null for the other roles). */
  noPriceCount?: number | null;
  /** « Supprimées · 4 » (03/11/2026): managers only, null otherwise. */
  deletedCount?: number | null;
}

/** A booking without a price on the dashboard's « Les compléter » card (21/10/2026). */
export interface NoPriceBooking {
  id: string;
  reference: string;
  customerName: string;
  plate: string;
  arrivalAt: string;
  channel: ReservationChannel;
  detail: string | null;
}

/** What the server read from a pasted confirmation email. Dates are local, "YYYY-MM-DDTHH:mm". */
export interface ParsedBooking {
  provider: string;
  externalReference?: string;
  arrivalAt?: string;
  returnAt?: string;
  customerName?: string;
  /** When the email tells them apart (Onepark, Allopark, Claude's reading). */
  customerFirstName?: string;
  customerLastName?: string;
  customerPhone?: string;
  customerEmail?: string;
  plate?: string;
  returnFlight?: string;
  departureFlight?: string;
  passengers?: number;
  priceCents?: number;
  /** 09/10/2026: the car, as the comparator gives it (Onepark, ParkMundo, Allopark's booking page). */
  vehicleModel?: string;
  vehicleColour?: string;
  /** 25/10/2026: lines for the notes (a flight typed without its airline, the customer's comment on a booking sheet). */
  notes?: string;
}

/** M-A (06/10/2026): the operator's inbound address and the forwarded confirmation emails. */
export type InboundEmailStatus =
  | "imported"
  | "duplicate"
  | "incomplete"
  | "unrecognised"
  /** @deprecated T-A (08/10/2026): "handled" replaces it; the server moved the old rows. */
  | "dismissed"
  | "handled"
  | "archived"
  | "forwarding"
  /** A (14/10/2026): sent on by a too-wide mailbox rule, set aside without its content; never listed, only counted. */
  | "ignored";

/** C (14/10/2026): how a comparator's emails reach Plazo (domain/inbound-comparators.ts on the server). */
export type ComparatorArrival =
  | "direct"
  | "forwarded"
  | "manual"
  | "unknown"
  | "none";

export interface InboundComparator {
  provider: string;
  lastReceivedAt: string | null;
  lastStatus: InboundEmailStatus | null;
  arrival: ComparatorArrival;
}

/** A (14/10/2026): the mail services the setup wizard knows. */
export type MailProviderId = "gmail" | "outlook" | "ovh" | "other";

/** M-A « Boîte de réception » (08/10/2026): the three tabs of the inbox. */
export type InboundEmailView = "todo" | "done" | "archived";

export interface InboundSettings {
  available: boolean;
  address: string | null;
  lastReceivedAt: string | null;
  counts: Record<InboundEmailStatus, number>;
  toCheck: number;
  /** G-B: the comparators' sender addresses, for the forwarding rule. */
  senders: { provider: string; address: string }[];
  /** G-B: Gmail's latest forwarding confirmation (7 days): its code, or its acceptance link when Gmail sent no code. */
  forwarding: {
    provider: "gmail";
    code: string | null;
    link: string | null;
    requester: string | null;
    receivedAt: string;
  } | null;
  /** G-B: the last emails received, newest first. */
  recent: InboundRecent[];
  /** C (14/10/2026): one line per comparator (missing from an older API). */
  comparators?: InboundComparator[];
  /** A (14/10/2026): what Plazo saw of the setup, latest first. */
  progress?: {
    confirmationAt: string | null;
    comparatorMailAt: string | null;
    comparator: string | null;
    bookingAt: string | null;
  };
  /** A: the emails a too-wide rule sent on these 7 days, set aside without their content. */
  unexpected?: { count: number; lastAt: string | null };
  /** A: the mail service the wizard opens on, and the address it was read from. */
  mailProvider?: {
    id: MailProviderId;
    business: boolean;
    email: string;
    source: "forwarding" | "account";
  } | null;
}

export interface InboundRecent {
  id: string;
  status: InboundEmailStatus;
  fromAddress: string | null;
  fromName: string | null;
  subject: string | null;
  provider: string | null;
  reservationReference: string | null;
  receivedAt: string;
}

/** « Mails liés » (27/10/2026): what a mail was to its booking. */
export type LinkedEmailRole =
  | "created"
  | "change"
  | "cancellation"
  | "duplicate"
  | "linked";

/** A mail of a booking (GET /internal/reservations/:id/emails): the inbox's view, its role, the tab still listing it. */
export interface LinkedEmail extends InboundEmail {
  role: LinkedEmailRole;
  inboxView: InboundEmailView | null;
}

export interface InboundEmail {
  id: string;
  status: InboundEmailStatus;
  fromAddress: string | null;
  fromName: string | null;
  subject: string | null;
  textBody: string | null;
  provider: string | null;
  parsed: ParsedBooking | null;
  missing: string[];
  reservationId: string | null;
  reservationReference: string | null;
  /**
   * L-A (08/10/2026): what Claude made of a mail no importer knew; null when it was not read. 16/10/2026: or what
   * Plazo's rules per mail type made of it (`source: "rules"`).
   */
  reading: InboundReading | null;
  /**
   * 16/10/2026: Claude could not read the mail (credit, key, load…), which waits for it: Plazo reads it again once Claude
   * answers. Optional: an older server does not send it.
   */
  readingOutage?: InboundReadingOutage | null;
  receivedAt: string;
  /** « Relancer l'analyse » (10/10/2026): when the server last analysed the mail again; null when never. */
  analysedAt: string | null;
  /**
   * 11/10/2026 (« Lance l'analyse automatiquement pour allopark »): the re-analyses Plazo made by itself, and when it makes
   * the next one (null: none planned). Optional: an older server does not send them.
   */
  autoRetries?: number;
  autoRetryAt?: string | null;
  /**
   * 10/10/2026 (« Prévent captcha »): what became of the Allopark booking page at the last analysis; null when no page was
   * tried. Optional: an older server does not send it.
   */
  pageLookup?: InboundPageLookup | null;
  /**
   * 10/10/2026 (« C'est une modification »): what Plazo did of an Allopark change of a booking; null for any other mail.
   * Optional: an older server does not send it.
   */
  change?: InboundChange | null;
  /** 29/10/2026 (« Coller un mail »): how the mail arrived, and who pasted it. Optional: an older server does not send them. */
  delivery?: "direct" | "forwarded" | "manual" | "pasted" | null;
  pastedBy?: string | null;
}

/** The fields a comparator's change may update (the server's `ImportChangeField`). */
export type InboundChangeField =
  | "arrivalAt"
  | "returnAt"
  | "passengers"
  | "plate"
  | "departureFlight"
  | "returnFlight"
  | "customerPhone"
  | "customerName"
  | "customerEmail"
  | "vehicleModel"
  | "priceCents"
  // 28/12/2026: « Prise en charge : Navette → Voiturier ».
  | "handover"
  // 21/10/2026: a comparator's cancellation (ParkVia), « Statut : Attendu → Annulé ».
  | "status";

/**
 * Why a change was left to the staff; 10/10/2026 (« Tu n'as pas récupéré le prix pour la modif »): `ambiguous`, several
 * bookings typed without the comparator's reference match it (same car, same stay), none was chosen.
 */
export type InboundChangeReason =
  | "reservation_closed"
  | "already_arrived"
  | "no_room"
  | "plazo_booking"
  | "invalid_stay"
  | "ambiguous"
  // 21/10/2026: a comparator's cancellation of a booking Plazo does not have.
  | "unknown_booking";

/**
 * An Allopark change of a booking read against its booking page: applied, not needed (no changes: the mail is a
 * duplicate) or left to the staff with its reason. Dates are local to the parking (« 2026-12-15T18:00 »), the price in
 * cents.
 */
export interface InboundChange {
  applied: boolean;
  reason: InboundChangeReason | null;
  reservationId: string | null;
  /** The booking's Plazo reference. */
  reference: string | null;
  changes: {
    field: InboundChangeField;
    from: string | number | null;
    to: string | number | null;
  }[];
  at: string;
  /** 21/10/2026: `cancellation` for a comparator's cancellation (ParkVia) Plazo applied or left to the staff. */
  kind?: "cancellation";
}

/**
 * The Allopark booking page of a mail: `read` (its fields completed the mail), `protected` (Allopark asked for an
 * anti-robot check, which Plazo never passes), `unavailable` (no answer) or `not_found` (no page showed this booking).
 */
export type InboundPageOutcome =
  | "read"
  | "protected"
  | "unavailable"
  | "not_found";

export interface InboundPageLookup {
  outcome: InboundPageOutcome;
  /** The page to open by hand, for the three failures only. */
  url: string | null;
  at: string;
}

/**
 * What « Relancer l'analyse » came to: a booking created or found, an Allopark change applied (`changed`, 10/10/2026),
 * or the mail still waiting.
 */
export type InboundReanalysisOutcome =
  | "imported"
  | "changed"
  | "duplicate"
  | "incomplete"
  | "unrecognised"
  | "handled";

export interface InboundReanalysis {
  email: InboundEmail;
  outcome: InboundReanalysisOutcome;
}

export type InboundReadingKind =
  | "booking"
  | "modification"
  | "cancellation"
  | "other";

export interface InboundReading {
  kind: InboundReadingKind;
  provider: string | null;
  /** 0 to 1. */
  confidence: number;
  /** One French sentence for the operator. */
  summary: string;
  model: string;
  /**
   * 16/10/2026 (« analyser sans passer par Claude »): who read the mail: Claude (also when absent), or Plazo's rules per
   * comparator and mail type (`rule`: the template that matched).
   */
  source?: "claude" | "rules";
  rule?: string;
}

/** 16/10/2026: why Claude could not read a mail (the server's `ReadingOutageCause`). */
export type InboundReadingOutageCause =
  | "credit"
  | "auth"
  | "rate_limit"
  | "overloaded"
  | "timeout"
  | "network"
  | "other";

export interface InboundReadingOutage {
  cause: InboundReadingOutageCause;
  at: string;
}

/** One tab of the inbox, with the size of all three. */
export interface InboundEmailList {
  data: InboundEmail[];
  counts: Record<InboundEmailView, number>;
}

export type CancellationPolicy =
  | "free_until_arrival"
  | "free_24h"
  | "free_48h"
  | "non_refundable";
export type ListingService =
  | "shuttle"
  | "valet"
  | "covered"
  | "ev_charging"
  | "open_24h"
  | "fenced"
  | "cctv";

/** Review by the platform: draft -> pending_review -> published, or rejected (with a message). */
export type ListingStatus =
  | "draft"
  | "pending_review"
  | "published"
  | "rejected";

export interface Listing {
  id: string;
  slug: string;
  status: ListingStatus;
  /** The platform's message with its last decision (always set on a refusal). */
  reviewMessage: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  title: string;
  description: string | null;
  services: ListingService[];
  shuttleMinutes: number | null;
  /** 14/10/2026: the shuttle's average wait declared by the operator, whole minutes 0–120 (null: not declared). */
  shuttleWaitMinutes: number | null;
  distanceKm: number | null;
  openingHours: string | null;
  /** The number travellers call ({téléphone} of the day-before message). */
  contactPhone?: string | null;
  /** 22/11/2026: the parking's Google review link, sent to travellers once their car is returned (null: none). */
  googleReviewUrl?: string | null;
  cancellationPolicy: CancellationPolicy;
  photos: string[];
  airport: { code: string; name: string; slug: string };
}

export interface ListingInput {
  airportCode: string;
  slug: string;
  title: string;
  description: string | null;
  services: ListingService[];
  shuttleMinutes: number | null;
  shuttleWaitMinutes: number | null;
  distanceKm: number | null;
  openingHours: string | null;
  /** 11/11/2026: the number travellers call (null clears it). */
  contactPhone?: string | null;
  /** 22/11/2026: the Google review link (null removes it). */
  googleReviewUrl?: string | null;
  cancellationPolicy: CancellationPolicy;
  photos: string[];
}

/** 09/10/2026: Claude's proposal for the « Présentation » (nothing saved). */
export interface DescriptionSuggestion {
  text: string;
  model: string;
}

export interface ListingResponse {
  listing: Listing | null;
  parking: {
    id: string;
    name: string;
    address: string | null;
    shuttleTravelMinutes: number;
  };
}

export interface PricingTier {
  days: number;
  priceCents: number;
}

/**
 * Night fees (12/10/2026): one window per parking, the same every day ("HH:mm"; the start counts as night, the end
 * does not, and it may cross midnight), a « Dépôt de nuit » and a « Retour de nuit » fee. Kept while switched off, so
 * that switching them back on restores them; times and fees are null while never set.
 */
export interface NightSettings {
  enabled: boolean;
  start: string | null;
  end: string | null;
  arrivalFeeCents: number | null;
  returnFeeCents: number | null;
}

/** The night rule travellers are charged (null when none); a side without a fee is null. */
export interface NightRule {
  start: string;
  end: string;
  arrivalFeeCents: number | null;
  returnFeeCents: number | null;
}

/** The night fees of one stay, in cents (0 for an end that pays nothing). */
export interface NightFee {
  arrivalCents: number;
  returnCents: number;
  totalCents: number;
}

export interface Pricing {
  tiers: PricingTier[];
  extraDayPriceCents: number | null;
  commissionBps: number | null;
  /** Missing from an older API. */
  night?: NightSettings;
}

// ---- Sign-up and invitations ----------------------------------------------------------------------

export interface Airport {
  code: string;
  name: string;
  city: string;
  slug: string;
}

export interface SignupInput {
  companyName: string;
  parkingName: string;
  totalCapacity: number;
  airportCode: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
  passwordConfirmation: string;
  acceptTerms: boolean;
  /** Honeypot: always empty for a person. */
  website: string;
}

// ---- Platform space (super admin) --------------------------------------------------------------------

export type OperatorStatus = "active" | "suspended";

export interface StripeState {
  connected: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
}

export interface PlatformOperator {
  id: string;
  name: string;
  status: OperatorStatus;
  suspendedAt: string | null;
  /** 09/10/2026: a suspended operator filed away (out of the Loueurs and Annonces lists and of the crons). */
  archivedAt?: string | null;
  createdAt: string;
  isPlatform: boolean;
  /** Fictional operator of the demo seed (backend `npm run seed:demo`). */
  isDemo?: boolean;
  /** 11/11/2026: real, test (« … (tests) »), demo, or the platform's own account (missing from an older API). */
  kind?: OperatorKind;
  parkings: number;
  /** Sum of the parkings' capacity used everywhere (the plan's, else the declared figure; 09/10/2026). */
  places: number;
  manager: { name: string; email: string; emailVerified: boolean } | null;
  listing: { id: string; status: ListingStatus } | null;
  payments: StripeState;
  commissionBps: number | null;
  bookingsThisMonth: number;
  /** The latest contract (20/10/2026); missing from an older API. */
  contract?: { status: "pending" | "signed"; version: number } | null;
  invitation: { sentAt: string; expiresAt: string; expired: boolean } | null;
}

/** 09/10/2026 (« pouvoir supprimer un parking »): what deleting an operator would erase, and whether it may. */
export interface OperatorDeletion {
  id: string;
  name: string;
  deletable: boolean;
  reason:
    | "cannot_delete_platform"
    | "not_suspended"
    | "has_payments"
    | "payment_in_progress"
    | null;
  /** `listings`: missing from an older API. */
  counts: {
    parkings: number;
    listings?: number;
    reservations: number;
    staff: number;
    paidReservations: number;
  };
}

export type OperatorKind = "real" | "test" | "demo" | "platform";

/** 11/11/2026 (« A avec la page loueur de C »): one line of the cockpit's « À traiter ». */
export interface PlatformTodo {
  kind:
    | "listing_review"
    | "whatsapp_requested"
    | "site_requested"
    | "site_domain"
    | "stripe_missing"
    | "contract_missing"
    | "contract_pending"
    | "invitation_expired"
    | "payout_failed";
  operatorId: string;
  operatorName: string;
  listingId?: string;
  count?: number;
}

export interface PlatformOverview {
  today: string;
  defaultCommissionBps: number | null;
  operators: { real: number; realActive: number; invitations: number; other: number; archived: number };
  bookingsThisMonth: { real: number; other: number };
  plazoThisMonth: { bookings: number; commissionCents: number };
  todos: PlatformTodo[];
  operatorsList: PlatformOperator[];
}

/** 11/11/2026: one operator's page (direction C). */
export interface PlatformOperatorDetail extends PlatformOperator {
  listingDetail: {
    title: string;
    slug: string;
    submittedAt: string | null;
    reviewedAt: string | null;
    reviewMessage: string | null;
    airport: { slug: string; name: string };
  } | null;
  activity: { bookingsThisMonth: number; plazoBookingsThisMonth: number; inboxToCheck: number; failedPayouts: number };
  team: { id: string; name: string; email: string; role: StaffRole; isActive: boolean; createdAt: string }[];
  journal: { id: string; action: string; at: string; by: string }[];
}

export interface PlatformOperators {
  defaultCommissionBps: number | null;
  /** Size of the two lists (current: active and suspended; archived). Missing from an older API. */
  counts?: { current: number; archived: number };
  operators: PlatformOperator[];
}

export interface InviteInput {
  operatorName: string;
  /** 09/10/2026: the manager's first and last name, both required. */
  managerFirstName: string;
  managerLastName: string;
  managerEmail: string;
  totalCapacity: number;
  commissionBps: number | null;
}

export interface InvitationResult {
  operator: { id: string; name: string };
  emailSent: boolean;
  expiresAt: string;
  /** Only when the email could not be sent: to pass on by hand, shown once. */
  inviteUrl?: string;
}

export interface PlatformListing {
  id: string;
  slug: string;
  status: ListingStatus;
  title: string;
  description: string | null;
  services: ListingService[];
  shuttleMinutes: number | null;
  /** 14/10/2026: the declared average wait of the shuttle (null: not declared). */
  shuttleWaitMinutes: number | null;
  distanceKm: number | null;
  openingHours: string | null;
  contactPhone: string | null;
  cancellationPolicy: CancellationPolicy;
  photos: string[];
  reviewMessage: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  airport: { code: string; name: string; slug: string };
  parking: {
    id: string;
    name: string;
    address: string | null;
    /** The declared figure. */
    totalCapacity: number;
    /** The capacity used everywhere (09/10/2026; missing from an older API). */
    effectiveCapacity?: number;
  };
  operator: { id: string; name: string; status: OperatorStatus };
  pricingTiers: PricingTier[];
  fromPriceCents: number | null;
  /** 12/10/2026: everything a traveller can be charged (missing from an older API). */
  extraDayPriceCents?: number | null;
  night?: NightRule | null;
}

export interface PlatformListings {
  counts: Record<ListingStatus, number>;
  listings: PlatformListing[];
}

export interface PlatformReservation {
  id: string;
  reference: string;
  status: ReservationStatus | "pending_payment";
  channel: ReservationChannel;
  channelDetail: string | null;
  arrivalAt: string;
  returnAt: string;
  createdAt: string;
  plate: string;
  amountCents: number | null;
  paymentStatus: "pending" | "paid" | "expired" | "refunded" | null;
  operator: { id: string; name: string };
  parking: { name: string };
}

/** By arrival, the earliest first; without a date filter page 1 opens on today (10/10/2026, as `ReservationPage`). */
export type PlatformReservations = Paginated<PlatformReservation> & {
  operators: { id: string; name: string }[];
  pageNumber?: number;
};

export type PayoutSchedule =
  | "AFTER_STAY"
  | "AT_DROP_OFF"
  | "WEEKLY"
  | "MONTHLY";

/** The operator's online payment state (GET /internal/payments/status). */
export interface PaymentStatus {
  /** False while the platform has no Stripe key: travellers pay at the parking. */
  enabled: boolean;
  /** A Stripe test key: no real money moves. */
  testMode: boolean;
  connected: boolean;
  /** The onboarding was sent to Stripe (verification pending until payouts are enabled). */
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  commissionBps: number | null;
  payoutSchedule: PayoutSchedule;
}

export type PlatformAudience = "staff" | "travellers" | "operator" | "promotion";

/** 13/11/2026 (promotions, choix A): where a promotion opens the Plazo app; dates as `YYYY-MM-DDTHH:mm`. */
export type PromotionLink =
  | { kind: "search"; airport: string; arrival?: string | null; return?: string | null }
  | { kind: "parking"; airport: string; parking: string; arrival?: string | null; return?: string | null };

/** 13/11/2026: who receives a promotion, on top of the phones that accepted the offers. */
export interface PromotionFilters {
  airport?: string | null;
  noUpcoming?: boolean;
}

/** A push sent by the platform (E-A, 05/10/2026). */
export interface PlatformNotification {
  id: string;
  audience: PlatformAudience;
  operatorId: string | null;
  operatorName: string | null;
  title: string;
  body: string;
  url: string | null;
  /** 13/11/2026: a promotion's link (null: the app's home) and its filters; absent for the other kinds. */
  link?: PromotionLink | null;
  filters?: PromotionFilters | null;
  recipients: number;
  sentByName: string;
  createdAt: string;
}

export interface PlatformNotificationInput {
  audience: PlatformAudience;
  operatorId?: string | null;
  title: string;
  body: string;
  url?: string | null;
  link?: PromotionLink | null;
  filters?: PromotionFilters;
}

export interface PlatformPayments {
  paymentsEnabled: boolean;
  operators: {
    id: string;
    name: string;
    status: OperatorStatus;
    stripe: StripeState;
    payoutSchedule: PayoutSchedule;
    commissionBps: number | null;
    pending: { count: number; amountCents: number };
    failed: {
      reservationId: string;
      reference: string;
      amountCents: number | null;
      arrivalAt: string;
      returnAt: string;
    }[];
  }[];
}

// ---- SMS to travellers (the operator's channel) ----------------------------------------------

export type SmsMode = "gateway" | "brevo" | "none";

/** GET /internal/sms/settings. The gateway password is never returned. */
export interface SmsSettings {
  mode: SmsMode;
  /** "Plazo envoie pour moi" exists only while the platform has Brevo. */
  brevoAvailable: boolean;
  gateway: {
    baseUrl: string | null;
    login: string;
    senderPhone: string | null;
    linkedAt: string | null;
  } | null;
}

export interface SmsSettingsInput {
  mode: SmsMode;
  login?: string;
  password?: string;
  senderPhone?: string;
  baseUrl?: string | null;
}

/** GET /internal/reservations/:id/messages (04/11/2026) */
export interface TravellerMessage {
  id: string;
  kind: string;
  channel: "whatsapp" | "sms";
  status: string;
  at: string;
  statusAt: string | null;
  whatsappFallback: boolean;
  /** 11/11/2026: the SMS went because Meta never answered, not because it refused (absent from older APIs). */
  whatsappSilent?: boolean;
  errorCode: string | null;
}

/** GET /internal/whatsapp/settings (03/11/2026) */
export interface WhatsappSettings {
  available: boolean;
  enabled: boolean;
  smsFallback: boolean;
  month: { whatsapp: number; read: number; fallbacks: number; failed: number };
  /** 14/11/2026: the parking's own WhatsApp number (absent from older APIs, null: none asked). */
  number?: WhatsappNumber | null;
}

/** 14/11/2026 (un numéro WhatsApp par parking, sur le compte de Benford Tech, nom affiché « Plazo »). */
export type WhatsappNumberStatus = "requested" | "added" | "code_sent" | "registered" | "active" | "paused";
export interface WhatsappNumber {
  status: WhatsappNumberStatus;
  phone: string | null;
  phoneNumberId: string | null;
  displayName: string;
  nameStatus: string | null;
  metaStatus: string | null;
  quality: string | null;
  requestedAt: string | null;
  codeSentAt: string | null;
  registeredAt: string | null;
  activeAt: string | null;
  checkedAt: string | null;
  lastError: string | null;
  sending: boolean;
}
/** GET /internal/platform/operators/:id/whatsapp-number */
export interface PlatformWhatsappNumber {
  number: WhatsappNumber | null;
  displayName: string;
  available: boolean;
}

/** GET /internal/sms/status */
export interface SmsStatus {
  mode: SmsMode;
  brevoAvailable: boolean;
  linkedAt: string | null;
  lastSentAt: string | null;
  senderPhone: string | null;
  month: { sent: number; failed: number };
  pending: number;
  pendingStale: boolean;
  lastError: string | null;
  lastErrorAt: string | null;
}

/** 06/11/2026: the parking's SMS phone, checked every 15 minutes at the SMS app's server. */
export type PhoneState = "online" | "offline" | "unknown";

export interface PhoneNow {
  state: PhoneState;
  /** Local "YYYY-MM-DDTHH:mm" of the parking. */
  lastSeenAt: string | null;
  checkedAt: string;
}

export interface PhoneHistory {
  now: PhoneNow | null;
  alerts: boolean;
  pingSet: boolean;
  days: {
    date: string;
    segments: { start: number; end: number; from: string; to: string; state: PhoneState | "none" }[];
    failed: number;
    reminderAt: string | null;
  }[];
  events: (
    | { kind: "state"; at: string; state: PhoneState; lastSeenAt: string | null; afterMinutes: number | null }
    | { kind: "sms_failed"; at: string; smsKind: string; status: "failed" | "abandoned"; count: number }
  )[];
}

/** Direction of a shuttle trip (T-A): towards the airport for returns, towards the terminal for arrivals. */
export type ShuttleDirection = "pickup" | "dropoff";

/** A running trip as GET /internal/shuttle/live shows it (P-A, 05/10/2026). */
export interface LiveTrip {
  id: string;
  direction: ShuttleDirection;
  driverId: string;
  driverName: string;
  vehicle: {
    model: string | null;
    colour: string | null;
    plate: string | null;
  };
  stop: ShuttleStop | null;
  passengers: number;
  startedAt: string;
  expiresAt: string;
  position: { lat: number; lng: number } | null;
  positionAgeSeconds: number | null;
  toStop: { distanceM: number; etaMinutes: number } | null;
  toParking: { distanceM: number; etaMinutes: number } | null;
}

/** The flight of a traveller to pick up (GET /internal/shuttle/pickups). */
export interface PickupFlight {
  number: string | null;
  status: string | null;
  scheduledAt: string | null;
  estimatedAt: string | null;
  landedAt: string | null;
  landedSource: string | null;
  terminal: string | null;
  gate: string | null;
  checkedAt: string | null;
}

/** A returning traveller to fetch at the airport today. */
export interface PickupRow {
  reservationId: string;
  reference: string;
  customerName: string;
  passengers: number;
  plate: string;
  status: ReservationStatus;
  returnAt: string;
  flight: PickupFlight;
  terminal: string | null;
  stopId: string | null;
  stopName: string | null;
  atMeetingPointAt: string | null;
  tripId: string | null;
  /** E (06/10/2026): what the traveller signalled today. */
  notice?: ReturnNotice | null;
  /** F-A: when the shuttle should leave the parking (missing from an older API). */
  leaveAt?: string;
  /** « Sièges auto » (24/10/2026): the child seats to load for this traveller. */
  childSeats?: ChildSeats | null;
}

/** An arrived traveller waiting at the parking for the shuttle to the terminal (drop-off). */
export interface DepartureRow {
  reservationId: string;
  reference: string;
  customerName: string;
  passengers: number;
  plate: string;
  status: ReservationStatus;
  arrivalAt: string;
  arrivedAt: string | null;
  spot: string | null;
  stopId: string | null;
  stopName: string | null;
  tripId: string | null;
  /**
   * F-A: when the shuttle should leave for the terminal; `expected`: still to come (status upcoming), selectable all the
   * same since « Embarquer en un geste » (14/10/2026): checked in when the trip starts.
   */
  leaveAt?: string;
  expected?: boolean;
  /** « Sièges auto » (24/10/2026): the child seats to load for this traveller. */
  childSeats?: ChildSeats | null;
}

/** F-A: a traveller dropped at the terminal (or fetched back), kept on the driver's list until their return. */
export interface StayingRow {
  reservationId: string;
  reference: string;
  customerName: string;
  passengers: number;
  plate: string;
  status: ReservationStatus;
  returnAt: string;
  returnFlight: string | null;
  flight: PickupFlight;
  spot: string | null;
  stopName: string | null;
  returnedAt: string | null;
}

export interface Staying {
  serverTime: string;
  days: { date: string; rows: StayingRow[] }[];
  returnedToday: StayingRow[];
}

/** A shuttle trip as its driver (or the team) sees it. */
export interface StaffTrip {
  id: string;
  status: string;
  direction: ShuttleDirection;
  driverId: string;
  driverName: string;
  vehicle: {
    model: string | null;
    colour: string | null;
    plate: string | null;
  };
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  endReason: string | null;
  secondsLeft: number;
  passengers: {
    reservationId: string;
    reference: string;
    customerName: string;
    passengers: number;
    plate: string;
    terminal: string | null;
    /** When the traveller was checked in ("Sur place"); missing from an older API. */
    arrivedAt?: string | null;
    /** « Embarquer en un geste » (14/10/2026): checked in as they boarded this trip (« Sur place · 09:47 »). */
    checkedInAtBoarding?: boolean;
    /** « Sièges auto » (24/10/2026). */
    childSeats?: ChildSeats | null;
  }[];
  positionUpdatedAt: string | null;
  meetingPoint: MeetingPoint | null;
  stop: ShuttleStop | null;
  /** R-B: false when the parking turned the tracking off: the browser does not share its position. */
  sharePosition: boolean;
}

export interface StartTripInput {
  reservationIds: string[];
  direction: ShuttleDirection;
  stopId: string | null;
  vehicleId?: string | null;
  vehicle?: {
    model: string;
    colour?: string | null;
    plate?: string | null;
  } | null;
}

export interface LiveShuttles {
  serverTime: string;
  parking: { id: string; name: string; lat: number | null; lng: number | null };
  stops: ShuttleStop[];
  trips: LiveTrip[];
}

export type AlertSeverity = "urgent" | "watch" | "todo";
export type AlertKind =
  | "no_spot"
  | "no_free_spot"
  | "arriving_unplaced"
  | "flight_delayed"
  | "flight_cancelled"
  | "waiting_at_meeting_point"
  | "keys_missing"
  | "sms_pending"
  | "overbooked"
  | "departure_cancelled"
  | "departure_delayed"
  | "wave_overflow"
  | "no_show_suspected"
  | "return_overdue"
  | "inbound_to_check"
  | "blocked_return"
  // 13/10/2026: someone asks to join the team with the code of the day (managers; opens Équipe).
  | "join_request"
  // 21/10/2026: bookings without a price (managers; `detail` = how many).
  | "price_missing"
  // 21/10/2026: services for the car to do before a return within 36 h (`detail` = their names, `since` = the return).
  | "extras_due"
  // 07/11/2026: a traveller asked for an invoice from Plazo (`since` = the request; opens the booking).
  | "invoice_requested";

/** A row of the home's "À traiter" list (GET /internal/dashboard). */
export interface DashboardAlert {
  kind: AlertKind;
  severity: AlertSeverity;
  reservationId: string | null;
  reference: string | null;
  customerName: string | null;
  plate: string | null;
  detail: string | null;
  since: string | null;
  minutes: number | null;
}

export interface DashboardVehicle {
  id: string;
  reference: string;
  customerName: string;
  passengers: number;
  plate: string;
  status: ReservationStatus;
  arrivalAt: string;
  returnAt: string;
  spotCode: string | null;
  stayClass: string | null;
  keyHook: string | null;
  keysLeftAt: string | null;
  returnFlight: string | null;
  flightStatus: string | null;
  flightScheduledAt: string | null;
  flightEstimatedAt: string | null;
  flightLandedAt: string | null;
  tripDirection: ShuttleDirection | null;
  stopName: string | null;
  returnsToday: boolean;
  /** « Embarquer en un geste » (14/10/2026): checked in as they boarded a drop-off (missing from an older API). */
  boardingCheckIn?: BoardingCheckIn | null;
  /** 12/11/2026: no place yet, the traveller gone in the shuttle since then: « À garer » (missing from an older API). */
  toPark?: { since: string } | null;
}

/** The pro space's home (05/10/2026). */
export interface Dashboard {
  /** 21/10/2026: bookings without a price and the nearest ones (managers only, else null; absent from an older API). */
  noPrice?: { count: number; next: NoPriceBooking[] } | null;
  serverTime: string;
  date: string;
  parking: {
    id: string;
    name: string;
    timezone: string;
    bookableCapacity: number;
    plannedSpots: number;
    /** S-C (07/10/2026): the parking is stored in files (missing from an older API). */
    storedInFiles?: boolean;
  };
  counts: {
    onSite: number;
    arrivalsToday: number;
    arrivedToday: number;
    returnsToday: number;
    shuttlesRunning: number;
    freeSpots: number | null;
    toTreat: number;
  };
  services: {
    flights: {
      configured: boolean;
      provider: string | null;
      lastCheckedAt: string | null;
    };
    sms: {
      mode: string;
      pending: number;
      stale: boolean;
      lastSentAt: string | null;
    };
    push: { configured: boolean; devices: number };
    stripe: { online?: boolean; connected: boolean; payoutsEnabled: boolean };
    lastImportAt: string | null;
    /**
     * 16/10/2026: Claude's reading of the mails no rule knows; `outage` when a mail that needed Claude could not be read
     * within the hour. Optional: an older server does not send it.
     */
    reading?: { configured: boolean; outage: InboundReadingOutage | null };
  };
  alerts: DashboardAlert[];
  /** The next shuttle wave still to run today (V-A). */
  nextWave: {
    leaveAt: string;
    direction: ShuttleDirection;
    stopName: string | null;
    passengers: number;
    vehiclesNeeded: number | null;
    flights: string[];
  } | null;
  breakdown: {
    onSiteQuiet: number;
    toPlaceToday: number;
    /** S-C (07/10/2026): cars to take out today so the returns of the day get out (missing from an older API). */
    movesToday?: number;
    returnsThisWeek: number;
    toTreat: number;
    freeSpots: number | null;
  };
  vehicles: DashboardVehicle[];
}

// ---------------------------------------------------------------- shuttle waves (V-A, 05/10/2026)

export type WaveState = "planned" | "running" | "done";

export interface WaveFlight {
  number: string;
  status: string | null;
  scheduledAt: string | null;
  estimatedAt: string | null;
  actualAt: string | null;
  terminal: string | null;
}

export interface WaveMember {
  reservationId: string;
  reference: string;
  customerName: string;
  passengers: number;
  plate: string;
  status: ReservationStatus;
  direction: ShuttleDirection;
  stopId: string | null;
  stopName: string | null;
  leaveAt: string;
  meetAt: string | null;
  flight: WaveFlight | null;
  noFlight: boolean;
  state: WaveState;
  tripId: string | null;
}

export interface ShuttleWave {
  id: string;
  direction: ShuttleDirection;
  stopId: string | null;
  stopName: string | null;
  leaveAt: string;
  meetAt: string | null;
  passengers: number;
  seats: number | null;
  vehiclesNeeded: number | null;
  noFlight: number;
  flights: string[];
  state: WaveState;
  members: WaveMember[];
}

export interface ShuttleForecast {
  serverTime: string;
  date: string;
  times: {
    shuttleTravelMinutes: number;
    terminalLeadMinutes: number;
    landingDelayMinutes: number;
  };
  seats: number | null;
  vehiclesInService: number;
  waves: ShuttleWave[];
}

/** GET /internal/flights/check: the flight provider's answer for one flight (diagnostic). */
export interface FlightCheck {
  provider: string;
  host: string | null;
  flight: string;
  date: string;
  role: "arrival" | "departure";
  outcome: "not_configured" | "found" | "not_found" | "error";
  info: {
    status: string;
    scheduledArrivalAt: string | null;
    estimatedArrivalAt: string | null;
    actualArrivalAt: string | null;
    arrivalAirport: string | null;
    terminal: string | null;
    gate: string | null;
    scheduledDepartureAt: string | null;
    estimatedDepartureAt: string | null;
    actualDepartureAt: string | null;
    departureAirport: string | null;
    departureTerminal: string | null;
  } | null;
  error: string | null;
}

/** E (06/10/2026): what a traveller can signal on the return day. */
export type ReturnNoticeKind = "flight_delayed" | "luggage" | "other";
export interface ReturnNotice {
  kind: ReturnNoticeKind;
  text: string | null;
  at: string;
}

/** « SMS de la veille » (S-A + S-B, 06/10/2026): what happens to one booking's day-before SMS. */
export type ReminderRowStatus =
  | "planned"
  | "sent"
  | "waiting"
  | "failed"
  | "excluded"
  | "disabled"
  | "no_mobile"
  | "foreign"
  | "no_channel"
  | "not_sent"
  | "paused"
  | "same_day"
  | "too_late";
export type TemplateVariable =
  | "prénom"
  | "nom"
  | "date"
  | "heure"
  | "plaque"
  | "référence"
  | "lien"
  | "retour"
  | "vol"
  | "parking"
  | "adresse"
  | "téléphone"
  | "rendez-vous"
  | "consignes"
  | "navette"
  | "services";
export type TemplateValues = Record<TemplateVariable, string>;
export interface ReminderRow {
  reservationId: string;
  reference: string;
  /** Local "YYYY-MM-DDTHH:mm" of the drop-off. */
  arrivalAt: string;
  customerName: string;
  customerPhone: string;
  channel: ReservationChannel;
  channelDetail: string | null;
  status: ReminderRowStatus;
  /** Local "YYYY-MM-DDTHH:mm": when it leaves (planned) or left. */
  at: string | null;
  excludedBy: string | null;
  /** 13/11/2026: left out by the file import, which gave no arrival time (nobody's choice). */
  excludedReason?: "import_time" | null;
  delivery?: ReminderDelivery | null;
  /** 15/11/2026: a « Voiturier au terminal » booking. */
  valet?: boolean;
  /** 15/12/2026: failed or not delivered, and it can leave again by hand now. */
  canResend?: boolean;
}
export interface ReminderEvening {
  date: string;
  departuresDate: string;
  when: "past" | "tonight" | "future";
  sendTime: string;
  timeChanged: boolean;
  paused: boolean;
  canSendNow: boolean;
  counts: {
    departures: number;
    planned: number;
    sent: number;
    waiting: number;
    failed: number;
    withoutSms: number;
    /** 15/12/2026: « Renvoyer les N non remis » (absent from older APIs). */
    resendable?: number;
    /** 11/11/2026: of the sent ones, confirmed delivered and those nobody confirmed (absent from older APIs). */
    confirmed?: number;
    unconfirmed?: number;
  };
}
export interface ReminderBoard {
  parkingId: string;
  today: string;
  settings: {
    enabled: boolean;
    sendTime: string;
    template: string;
    custom: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
  };
  defaults: { template: string; short: string };
  /** 15/11/2026: the valet bookings' text, by SMS alone; null while the parking has none (the usual message). */
  valet?: { template: string | null; suggested: string; updatedAt: string | null };
  sendTimes: string[];
  variables: TemplateVariable[];
  channel: { mode: SmsMode; repliesReachParking: boolean };
  linkAvailable: boolean;
  evenings: ReminderEvening[];
  evening: ReminderEvening & { rows: ReminderRow[] };
  sample: { customerName: string; values: TemplateValues };
  can: { edit: boolean; manage: boolean };
  /** 06/11/2026: the SMS phone's last check (null without the parking's phone, or no recent check). */
  phone?: PhoneNow | null;
  /** 11/11/2026 (choice B): the Meta template the message follows (WhatsApp and the fallback SMS), null for the parking's text. */
  meta?: { name: string; text: string; source?: "meta" | "copy" } | null;
  /** 15/11/2026: false: the day-before message leaves by SMS only (the template's text, no WhatsApp). */
  whatsapp?: boolean;
  /** 11/11/2026 (direction A): Meta confirmed none of the parking's WhatsApp messages of the last 24 hours. */
  metaSilent?: boolean;
}
export interface ReminderSettingsInput {
  enabled?: boolean;
  sendTime?: string;
  template?: string | null;
  valetTemplate?: string | null;
}

/** CA-B + CA-A (09/10/2026): the revenue of the bookings, managers only. */
export type RevenueBasis = "arrival" | "booked";

export interface RevenueChannel {
  channel: ReservationChannel;
  /** A comparator's name (« Allopark »…); null for the other channels. */
  detail: string | null;
  count: number;
  totalCents: number;
  /** What the comparator took, and what the operator keeps (19/10/2026). */
  commissionCents: number;
  /** 23/11/2026: the VAT inside `commissionCents`; absent from an older API. */
  commissionVatCents?: number;
  netCents: number;
  /** A comparator's key (« allopark ») and its rate in force today, edited in place; null for the other channels. */
  comparatorKey: string | null;
  rate: CommissionRate | null;
}

/** What a comparator takes, from a local day on (19/10/2026). */
export interface CommissionRate {
  comparatorKey: string;
  label: string;
  /** 1800 = 18 %. */
  rateBp: number;
  fixedCents: number;
  /** 23/11/2026: VAT added to the commission (2000 = 20 %), 0 = none; absent from an older API. */
  vatBp?: number;
  effectiveFrom: string;
}

export interface ComparatorCommission {
  key: string;
  label: string;
  current: CommissionRate | null;
  upcoming: CommissionRate[];
  history: CommissionRate[];
  bookingsThisMonth: number;
}

/** A comparator booking's commission: its own exception, its comparator's rate, or none set yet. */
export interface ReservationCommission {
  comparator: string;
  source: "override" | "rate" | "none";
  rateBp: number | null;
  fixedCents: number;
  /** VAT included (23/11/2026). */
  amountCents: number | null;
  /** The VAT inside `amountCents`, 0 when none; absent from an older API. */
  vatCents?: number | null;
  vatBp?: number;
  netCents: number | null;
  effectiveFrom: string | null;
}

export interface RevenueReport {
  from: string;
  to: string;
  basis: RevenueBasis;
  timezone: string;
  totalCents: number;
  commissionCents: number;
  /** 23/11/2026: the VAT inside `commissionCents` (recoverable), shown apart; absent from an older API. */
  commissionVatCents?: number;
  netCents: number;
  count: number;
  averageCents: number | null;
  averageDays: number | null;
  withoutAmount: number;
  byChannel: RevenueChannel[];
  /** 02/11/2026: phone, counter and own website (no commission); absent from an older API. */
  direct?: { count: number; totalCents: number };
  /** 29/10/2026 (« Payé par »): null method = not said, last; absent from an older API. */
  byPaymentMethod?: { method: PaidBy | null; count: number; totalCents: number }[];
  /** 12/11/2026: the services added by the team and paid at the parking, inside the total; absent from an older API. */
  parkingExtras?: { count: number; totalCents: number; toCollectCount: number; toCollectCents: number };
  /** 12/11/2026 (B): the supplements applied by the team, inside the total. */
  surcharges?: { count: number; totalCents: number };
  byDay: {
    date: string;
    count: number;
    totalCents: number;
    netCents: number;
  }[];
  /** Bookings of the period without an amount (50 at most), to complete. */
  missing: {
    id: string;
    reference: string;
    customerName: string;
    arrivalAt: string;
    channel: ReservationChannel;
    detail: string | null;
  }[];
}

/** « Mois par mois » (01/11/2026, choice B): one month's figures. */
export interface RevenueMonth {
  /** « YYYY-MM ». */
  month: string;
  from: string;
  to: string;
  totalCents: number;
  commissionCents: number;
  netCents: number;
  count: number;
  withoutAmount: number;
}

/** 12/11/2026 (statistics B): one channel over the 12 months of GET /internal/revenue/channels. */
export interface ChannelProfit {
  channel: ReservationChannel;
  detail: string | null;
  comparatorKey: string | null;
  rateBp: number | null;
  /** 23/11/2026: VAT on its commission today (2000 = 20 %); absent from an older API. */
  vatBp?: number;
  /** A comparator with no rate set: its net is not known. */
  missingRate: boolean;
  count: number;
  totalCents: number;
  commissionCents: number;
  /** The VAT inside `commissionCents`. */
  commissionVatCents?: number;
  netCents: number;
  netPerBookingCents: number | null;
  /** One net per month, the oldest first. */
  monthlyNetCents: number[];
}

/** GET /internal/revenue/channels: « Quelles plateformes vous rapportent ». */
export interface RevenueChannels {
  today: string;
  basis: RevenueBasis;
  months: RevenueMonth[];
  channels: ChannelProfit[];
  withoutAmount: number;
}

/** GET /internal/revenue/months: the 12 months ending with the one asked, the oldest first. */
export interface RevenueMonths {
  today: string;
  basis: RevenueBasis;
  months: RevenueMonth[];
  totalCents: number;
  netCents: number;
}

export interface RevenueSummary {
  today: string;
  month: {
    from: string;
    to: string;
    totalCents: number;
    commissionCents?: number;
    netCents?: number;
    count: number;
    withoutAmount: number;
  };
  todayCents: number;
  weekCents: number;
  /** What each channel took this month (20/10/2026); missing from an older API. */
  commissions?: {
    label: string;
    comparatorKey: string | null;
    rateBp: number | null;
    amountCents: number;
    count: number;
    missingRate: boolean;
  }[];
}

// ---- Prospection (Plateforme › Prospection, 18/10/2026) ----------------------------------------------------------------

export type ProspectStatus =
  | "to_contact"
  | "contacted"
  | "replied"
  | "interested"
  | "not_interested"
  | "unsubscribed";

/** 13/11/2026 (« fais les 3 »): the language of a prospect's mails. */
// 15/11/2026 (« Les mails sont à envoyer dans la langue du pays »): each European country's own language.
export const PROSPECT_LANGUAGES = ["fr", "de", "en", "es", "it", "pt", "nl", "pl", "ro", "sv", "da", "nb", "fi", "hu", "cs", "et", "el"] as const;
export type ProspectLanguage = (typeof PROSPECT_LANGUAGES)[number];

export interface Prospect {
  id: string;
  /** Optional since 13/11/2026: a prospect without one is called, never emailed. */
  email: string | null;
  companyName: string;
  contactFirstName: string | null;
  contactLastName: string | null;
  town: string | null;
  airportCode: string | null;
  airportName: string | null;
  /** The region it is filed under: chosen by hand (`manual`), else its airport's; null: « Sans région » (19/10/2026). */
  region: ProspectRegion | null;
  /** The region chosen by hand (a key), null: automatic. */
  regionOverride: string | null;
  phone: string | null;
  /** 13/11/2026: the parking's site (https). */
  website: string | null;
  /** 15/11/2026: the software seen at the parking (« Pas d'outil visible », a product name) and what was seen. */
  tool?: string | null;
  toolDetail?: string | null;
  /** The language of its mails (chosen by hand, else its region's) and the one chosen by hand. */
  language: ProspectLanguage;
  languageOverride: ProspectLanguage | null;
  notes: string | null;
  /** 17/11/2026: why it was marked (« rappeler en janvier »). */
  statusNote?: string | null;
  source: "manual" | "csv";
  /** 22/11/2026: found by the « Nouveaux parkings » workflow (BODACC or annuaire des entreprises), its creation or
   * announcement day and its declared start of activity (« AAAA-MM-JJ »). */
  origin?: "bodacc" | "directory" | null;
  foundOn?: string | null;
  opensOn?: string | null;
  status: ProspectStatus;
  /** Last step sent (0: none). */
  step: number;
  nextStep: number | null;
  nextSendAt: string | null;
  firstContactedAt: string | null;
  lastContactedAt: string | null;
  stoppedAt: string | null;
  failedAttempts: number;
  lastError: string | null;
  /** 19/11/2026: the last prospecting SMS that left. */
  lastSmsAt?: string | null;
  /** 25/11/2026 (« A · File d'appels »): the calls made to the prospect. */
  calls?: ProspectCalls;
  createdAt: string;
  /** 21/10/2026 (C): the prospect's demo link, its opens and its expiry; null until « Créer un lien de démo ». */
  demo?: DemoLink | null;
}

export const CALL_OUTCOMES = ["no_answer", "voicemail", "callback", "interested", "not_interested", "wrong_number"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export interface ProspectCalls {
  count: number;
  /** Calls in a row nobody answered (3: out of the queue). */
  missed: number;
  lastAt: string | null;
  lastOutcome: CallOutcome | null;
  callbackAt: string | null;
  wrongNumber: boolean;
}

export interface ProspectCall {
  id: string;
  outcome: CallOutcome;
  note: string | null;
  callbackAt: string | null;
  at: string;
  by: string | null;
}

export interface DemoLink {
  url: string;
  expiresAt: string;
  expired: boolean;
  opens: number;
  lastOpenedAt: string | null;
}

export type DemoRole = "manager" | "agent" | "driver" | "valet";

/** « Mail du matin » (21/10/2026): on or off, the local hour it leaves at (5 to 10), and where it goes. */
export interface MorningEmailPreference {
  enabled: boolean;
  hour: number;
  email: string;
}

export interface ProspectInput {
  companyName: string;
  contactFirstName: string | null;
  contactLastName: string | null;
  email: string | null;
  town: string | null;
  airportCode: string | null;
  /** A region key (form) or name (CSV column « région »); null: automatic (the airport's). */
  region?: string | null;
  phone: string | null;
  website?: string | null;
  tool?: string | null;
  toolDetail?: string | null;
  /** fr, de, en (form) or a name (CSV column « langue »); null: the region's. */
  language?: string | null;
  notes: string | null;
}

export interface ProspectRegion {
  key: string;
  label: string;
  manual: boolean;
}

export interface ProspectList {
  data: Prospect[];
  counts: Record<ProspectStatus | "all", number>;
  airports: { code: string; name: string | null; count: number }[];
  /** Every region: the French regions, then the countries (13/11/2026), each alphabetical. */
  regions: { key: string; label: string; country?: boolean }[];
  /** Prospects per region key (and `none`), under the airport filter. */
  regionCounts: Record<string, number>;
  today: { sent: number; cap: number; remaining: number };
  window: { open: boolean; nextOpening: string };
  configured: boolean;
  /** 19/11/2026: the prospecting SMS of the day (their own cap) and whether Brevo can send them. */
  sms?: { sent: number; cap: number; remaining: number; configured: boolean };
}

export type ProspectSmsReason = "unsubscribed" | "closed" | "no_phone" | "not_mobile" | "recent" | "too_long" | "cap" | "not_found";

/** « Envoyer un SMS à N prospects » (19/11/2026): each prospect's outcome; `ready` for a dry run. */
export interface ProspectSmsResult {
  results: { id: string; outcome: "ready" | "sent" | "failed" | "skipped"; reason?: ProspectSmsReason }[];
  counts: { ready: number; sent: number; failed: number; skipped: number };
  remainingToday: number;
}

export interface ProspectingStep {
  step: 1 | 2 | 3;
  enabled: boolean;
  delayDays: number;
  subject: string;
  body: string;
}

export interface ProspectingSettings {
  /** The French steps: their delays and switches are every language's. */
  steps: ProspectingStep[];
  /** 13/11/2026: the three sequences by language (German and English: Plazo's texts until saved). */
  sequences: Record<ProspectLanguage, ProspectingStep[]>;
  dailyCap: number;
  updatedAt: string | null;
  sender: { name: string; email: string } | null;
  replyTo: string | null;
  configured: boolean;
}

export type ProspectImportOutcome =
  | "new"
  | "duplicate"
  | "completed"
  | "suppressed"
  | "invalid";

export interface ProspectImportReport {
  dryRun: boolean;
  results: {
    row: number;
    outcome: ProspectImportOutcome;
    email?: string;
    fields?: Record<string, string>;
  }[];
  counts: Record<ProspectImportOutcome, number>;
  created: number;
}

export interface ProspectSendResult {
  enrolled: number;
  sent: number;
  failed: number;
  queued: number;
  skipped: number;
  nextOpening: string | null;
}

/** The Plazo ↔ operator contract (20/10/2026, « Pouvoir stocker le contrat à faire signer », choice 2a). */
export type PartnerContractStatus = "pending" | "signed" | "superseded";
export type ContractFileKind = "original" | "signed" | "proof";

export interface PartnerContract {
  id: string;
  version: number;
  title: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  status: PartnerContractStatus;
  uploadedAt: string;
  uploadedBy: string | null;
  notifiedAt: string | null;
  signedAt: string | null;
  signer: { name: string; email: string | null } | null;
  signerIp: string | null;
  signedSha256: string | null;
}

/** « Mon contrat »: the one to sign (else the latest signed) and the versions signed before. */
export interface MyContract {
  current: PartnerContract | null;
  history: PartnerContract[];
  canSign: boolean;
}

/** The two contracts Plazo writes for every operator (17/11/2026, choice C « Un parcours, deux signatures »). */
export type AgreementKind = "pro_terms" | "listing";
export type ProPlanId = "essentiel" | "operations" | "complet";

export interface SignedAgreement {
  id: string;
  version: string;
  signedAt: string;
  signerName: string;
  textSha256: string;
  pdfSha256: string;
}

export interface Agreement {
  kind: AgreementKind;
  title: string;
  version: string;
  parties: string[];
  articles: { heading: string; paragraphs: string[] }[];
  textSha256: string;
  signed: SignedAgreement | null;
  history: SignedAgreement[];
}

export interface Agreements {
  agreements: Agreement[];
  sellsOnPlazo: boolean;
  toSign: AgreementKind[];
  canSign: boolean;
  plan: { id: ProPlanId; yearly: boolean } | null;
  /** 02/12/2026: the day both contracts take effect, « AAAA-MM-JJ »; null = at signature. */
  startOn?: string | null;
  /** Platform view only (01/12/2026): the last invitation to sign and its one reminder. */
  invite?: {
    sentAt: string | null;
    recipients: number | null;
    reminderAt: string | null;
    remindedAt: string | null;
  };
}

// ---- The parking's own contract (26/10/2026, choice A « Mon PDF », register R-A) ---------------------------------------

export interface ContractTemplate {
  id: string;
  version: number;
  title: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string | null;
  retiredAt: string | null;
  signedCount: number;
  /** Where each piece of information is stamped on the PDF (30/10/2026); empty until placed. */
  fields?: ContractField[];
  fieldsSetAt?: string | null;
}

export type ContractFieldKey =
  | "customer_name"
  | "phone"
  | "email"
  | "plate"
  | "vehicle"
  | "arrival_at"
  | "return_at"
  | "price"
  | "reference"
  | "return_flight"
  | "departure_flight"
  | "travel"
  | "mileage"
  | "signed_on"
  | "signature";

/** A box on a page: 0-based page, left, top, width and height as fractions (0–1) of the page from its top left. */
export interface ContractField {
  key: ContractFieldKey;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  size?: number;
}

/** Which bookings sign the contract (10/12/2026): shuttle, or valet at the terminal. */
export type ContractHandover = "shuttle" | "valet";

export interface ContractTemplates {
  handover?: ContractHandover;
  current: ContractTemplate | null;
  history: ContractTemplate[];
  plazoSignedCount: number;
}

export type SignedContractFileKind = "template" | "signed" | "proof";

export interface SignedContractRow {
  /** The contract's id (archive, unarchive). */
  id: string;
  reservationId: string;
  reference: string;
  customerName: string;
  plate: string;
  arrivalAt: string;
  returnAt: string;
  signedAt: string;
  signerName: string;
  method: "sms_code" | "handwritten" | "booking_link";
  witnessName: string | null;
  version: string;
  templateVersion: number | null;
  proofSha256: string;
  signedSha256: string | null;
  files: { template: boolean; signed: boolean; proof: boolean };
  reserved: boolean;
  /** Put away from the register (12/11/2026); nothing is erased. */
  archivedAt: string | null;
}

export interface SignedContractsPage {
  data: SignedContractRow[];
  total: number;
  /** The pills « Signés · Avec réserve · Archivés », whatever the pill chosen (12/11/2026). */
  signedCount: number;
  reservedCount: number;
  archivedCount: number;
  /** Every month « YYYY-MM » holding a contract of the chosen pill and search, the latest first (12/11/2026, choix B). */
  months: { month: string; count: number }[];
  /** The month shown, or null for every month. */
  month: string | null;
  page: number;
  totalPages: number;
}

export interface SignedContractsQuery {
  from?: string;
  to?: string;
  q?: string;
  reserved?: boolean;
  /** The archived contracts only. */
  archived?: boolean;
  /** One local month « YYYY-MM » of the parking. */
  month?: string;
  page?: number;
}

/** The contract block of a booking's paperwork (what the web reads of GET …/paperwork). */
export interface BookingContract {
  status: "unsigned" | "signed";
  atCounter: boolean;
  template: {
    id: string;
    title: string;
    version: number;
    pageCount: number;
    fileName: string;
  } | null;
  files: { template: boolean; signed: boolean; proof: boolean };
  signed: {
    version: string;
    signedAt: string;
    signerName: string;
    method: "sms_code" | "handwritten" | "booking_link";
    device: string;
    phoneMasked: string | null;
    /** The staff member whose phone was used (12/11/2026). */
    witnessName?: string | null;
    proofSha256: string;
    signedSha256: string | null;
  } | null;
}

export type InspectionKind = "dropoff" | "return";

/** A photo of a condition report: the four sides, the old dashboard / interior slots, or a damage close-up. */
export interface InspectionPhotoRef {
  id: string;
  slot: string;
  takenAt: string;
}

/** A damage touched on the car's outline (x, y from 0 to 1), numbered 1, 2, 3… */
export interface InspectionDamage {
  n: number;
  x: number;
  y: number;
  label: string;
  photoId: string | null;
}

/** The team's condition report (GET …/paperwork › dropoff | return). */
export interface BookingInspection {
  kind: InspectionKind;
  startedAt: string;
  completedAt: string | null;
  performedBy: string | null;
  damages: InspectionDamage[];
  mileageKm: number | null;
  fuelQuarters: number | null;
  notes: string | null;
  photos: InspectionPhotoRef[];
  photosErased: boolean;
  decision: "pending" | "accepted" | "accepted_by_default" | "reserved";
  decidedAt: string | null;
  decisionMethod: "sms_code" | "handwritten" | "booking_link" | null;
  reserveText: string | null;
}

/** The traveller's own photos, once sent to the parking. */
export interface TravellerInspectionReport {
  kind: InspectionKind;
  startedAt: string;
  completedAt: string | null;
  notes: string | null;
  photos: InspectionPhotoRef[];
  photosErased: boolean;
}

/** GET /internal/reservations/:id/paperwork: the contract and the condition reports, read-only on the web. */
export interface BookingPaperwork {
  status: ReservationStatus;
  photosAvailable: boolean;
  contract: BookingContract;
  dropoff: BookingInspection | null;
  return: BookingInspection | null;
  travellerReports: {
    dropoff: TravellerInspectionReport | null;
    return: TravellerInspectionReport | null;
  };
}

// ---- Services for the car (21/10/2026) -----------------------------------------------------------------------------

export type ExtraKind = "interior_wash" | "hybrid_charge" | "ev_charge";
export type ExtraStatus = "ordered" | "done" | "refused" | "refunded";

/** A service of the parking (Parking › Réglages): offered or not, at its price. */
export interface ExtraOffer {
  kind: ExtraKind;
  label: string;
  description: string;
  enabled: boolean;
  priceCents: number;
  defaultPriceCents: number;
}

/** GET/PUT /internal/parkings/:id/extras */
export interface ExtraSettings {
  leadHours: number;
  offers: ExtraOffer[];
}

/** A service ordered by the traveller on a booking (GET /internal/reservations/:id/extras). */
export interface ReservationExtra {
  id: string;
  kind: ExtraKind;
  label: string;
  priceCents: number;
  status: ExtraStatus;
  withBooking: boolean;
  paidAt: string | null;
  /** 29/10/2026: « Accepter » (the traveller is told); the status stays `ordered`. */
  acceptedAt?: string | null;
  acceptedBy?: string | null;
  doneAt: string | null;
  refusedAt: string | null;
  refusedReason: string | null;
  refundedAt: string | null;
  doneBy: string | null;
  refusedBy: string | null;
  /** 12/11/2026: `staff` = added by the team, paid at the parking (no Stripe, no Plazo commission). */
  source?: ExtraSource;
  /** Paid at the parking: how; null with `source: "staff"`: « À payer au retour ». */
  paymentMethod?: ParkingPaymentMethod | null;
  addedBy?: string | null;
}

export type ExtraSource = "traveller" | "staff";
/** How a service added at the parking is paid (12/11/2026); `on_return`: « Au retour », not yet. */
export type ParkingPaymentMethod = "card" | "cash" | "cheque" | "transfer" | "holiday_vouchers";
export type ParkingPaymentChoice = ParkingPaymentMethod | "on_return";

/** A service the team can add to a booking (« + Ajouter un service »), with why not when it cannot. */
export interface AddableExtra {
  kind: string;
  label: string;
  icon: string;
  group: string | null;
  priceCents: number;
  available: boolean;
  reason: string | null;
}

/** GET /internal/reservations/:id/extras */
export interface ReservationExtrasView {
  extras: ReservationExtra[];
  services?: AddableExtra[];
  canAdd?: boolean;
}

/** 29/10/2026 (A): « Services à faire », GET /internal/extras?view=. */
export type ExtrasBoardView = "todo" | "done" | "refused";
export interface ExtrasBoardRow extends ReservationExtra {
  /** One hour before the expected return (the flight's landing when known). */
  dueAt: string;
  late: boolean;
  reservation: {
    id: string;
    reference: string;
    customerName: string;
    plate: string;
    vehicleModel: string | null;
    vehicleColour: string | null;
    status: ReservationStatus;
    returnAt: string;
    expectedReturnAt: string;
    returnFlight: string | null;
    spot: string | null;
    file: { code: string; rank: number | null } | null;
  };
}
export interface ExtrasBoard {
  view: ExtrasBoardView;
  timezone: string;
  now: string;
  counts: Record<ExtrasBoardView, number>;
  data: ExtrasBoardRow[];
}

/** 26/10/2026 (T-A, « Bien démarrer avec Plazo Pro »): the setup steps of the member's post, ticked from what Plazo sees. */
export interface GettingStartedStep {
  key: string;
  done: boolean;
  detail: string | null;
}
export interface GettingStarted {
  post: StaffRole;
  steps: GettingStartedStep[];
  done: number;
  total: number;
}

/** « Voiturier au terminal » (27/10/2026): a run of the valets (arrival: take the car; departure: bring it back). */
export interface ValetRun {
  id: string;
  reservationId: string;
  kind: "arrival" | "departure";
  state: "todo" | "taken" | "done";
  meetAt: string;
  leaveAt: string;
  takenBy: { id: string; firstName: string } | null;
  takenAt: string | null;
  doneAt: string | null;
  mine: boolean;
  reference: string;
  customerName: string;
  customerPhone: string;
  plate: string;
  passengers: number;
  status: ReservationStatus;
}

export interface ValetRuns {
  serverTime: string;
  meetingPoint: string;
  runs: ValetRun[];
  counts: Record<ValetRun["state"], number>;
}

// Import of old (and upcoming) bookings from a file (28/10/2026, direction A).
export type ImportOutcome = "create" | "check" | "duplicate" | "error";

export interface ImportPreviewRow {
  line: number;
  outcome: ImportOutcome;
  errors: string[];
  warnings: string[];
  duplicateOf: { reference: string | null; line: number | null } | null;
  booking: {
    customerName: string;
    customerPhone: string;
    plate: string;
    arrivalAt: string;
    returnAt: string;
    status: ReservationStatus;
    channel: ReservationChannel;
    channelDetail: string | null;
    externalReference: string | null;
    priceCents: number | null;
    returnFlight: string | null;
    passengers: number;
    timing: "past" | "current" | "future";
  } | null;
}

export interface ImportPreview {
  dryRun: boolean;
  timezone: string;
  /** The file's numeric dates: day first, or month first (an American export, 29/10/2026). */
  dateOrder?: "dmy" | "mdy";
  counts: Record<ImportOutcome, number>;
  rows: ImportPreviewRow[];
  import: { id: string; created: number } | null;
}

export interface ReservationImportSummary {
  id: string;
  fileName: string;
  createdAt: string;
  createdCount: number;
  removedCount: number;
  undoneAt: string | null;
  /** 29/10/2026: « Retirer cet import » at any time, until it is done. */
  undoable: boolean;
  by: string | null;
}

/** « Historique » of a reservation (30/10/2026): one audit entry, written for reading. */
export type HistoryGroup = "status" | "change" | "message" | "other";
export interface HistoryEvent {
  id: string;
  at: string;
  action: string;
  group: HistoryGroup;
  author: {
    kind: "staff" | "traveller" | "comparator" | "system";
    name: string | null;
    staffId: string | null;
    photoUpdatedAt: string | null;
    viewAs: boolean;
  };
  changes: { field: string; from: string; to: string }[];
  info: Record<string, string | number | boolean | null>;
}

/** One booking's day-before SMS, on its page (30/10/2026). Local "YYYY-MM-DDTHH:mm" times. */
export interface BookingReminder {
  status: ReminderRowStatus;
  at: string | null;
  sentAt: string | null;
  resend: boolean;
  canSend: boolean;
  refusal:
    | "reminder_not_upcoming"
    | "reminder_no_mobile"
    | "reminder_no_channel"
    | "reminder_quiet_hours"
    | "reminder_too_soon"
    | null;
  /** 10/11/2026: it leaves by WhatsApp first, the SMS only if WhatsApp does not get through (absent from older APIs). */
  whatsapp?: boolean;
  /** 10/11/2026: how the last one reached the traveller. */
  delivery?: ReminderDelivery | null;
  /** 13/11/2026: left out by the file import, which gave no arrival time. */
  excludedReason?: "import_time" | null;
  timezone: string;
}

/** 10/11/2026 (« distingue WhatsApp et SMS »): WhatsApp, or the SMS (in WhatsApp's place when `whatsappFallback`). */
export interface ReminderDelivery {
  by: "whatsapp" | "sms";
  status: string;
  /** Local "YYYY-MM-DDTHH:mm" when delivered or read. */
  statusAt: string | null;
  whatsappFallback: boolean;
  /** 11/11/2026 (direction A): what is really known (absent from older APIs). */
  proof?: ReminderProof | null;
}

/** confirmed: Meta or the network confirmed it · unconfirmed: it left, nobody confirmed · failed · pending. */
export interface ReminderProof {
  level: "confirmed" | "unconfirmed" | "failed" | "pending";
  whatsapp: { state: "accepted" | "delivered" | "read" | "refused"; at: string; statusAt: string | null } | null;
  sms: { state: "queued" | "sent" | "delivered" | "failed"; at: string; statusAt: string | null } | null;
}

/** 02/11/2026 (« Mes notifications »): the bell, and where each event reaches the member. */
export type NotificationEvent =
  | "booking_new"
  | "booking_change"
  | "inbox"
  | "whatsapp"
  | "extra"
  | "arrival"
  | "return"
  | "shuttle"
  | "valet"
  | "team"
  | "platform";

export interface BellNotification {
  id: string;
  event: NotificationEvent;
  title: string;
  body: string;
  /** Path in the pro space, without /pro (« /reservations/… »). */
  target: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface BellPage {
  data: BellNotification[];
  hasMore: boolean;
  unread: number;
}

export type BellFilter = "all" | "bookings" | "shuttle" | "team";

export interface ChannelSet {
  phone: boolean;
  browser: boolean;
  bell: boolean;
}

export interface NotificationChannels {
  role: StaffRole;
  bookings: "immediate" | "hourly" | "never";
  channels: Partial<Record<NotificationEvent, ChannelSet>>;
  webPush: { available: boolean; publicKey: string | null };
  devices: {
    phones: { platform: string | null; updatedAt: string }[];
    browsers: { id: string; label: string | null; endpoint: string; createdAt: string; lastSentAt: string | null }[];
  };
}

export interface NotificationTestResult {
  bell: boolean;
  browsers: number;
  phones: number;
  phonesConfigured: boolean;
}

/** A reservation in Réservations › Supprimées (03/11/2026): kept 45 days, then erased. */
export interface DeletedReservation {
  id: string;
  reference: string;
  customerName: string;
  plate: string;
  channel: ReservationChannel;
  channelDetail: string | null;
  status: ReservationStatus;
  arrivalAt: string;
  returnAt: string;
  priceCents: number | null;
  deletedAt: string;
  purgeAt: string;
  deleteReason: string | null;
  deletedBy: { firstName: string | null } | null;
}

/** Plateforme › Référencement (06/11/2026, SEO local A + M2). */
/** Plateforme › Invitations (15/11/2026): the last invitation of each invited person and what followed. */
export interface PlatformInvitation {
  id: string;
  kind: "operator" | "team";
  operator: { id: string; name: string };
  staff: { id: string; name: string; email: string; role: string; isActive: boolean };
  sends: number;
  sentAt: string;
  emailSent: boolean;
  opened: { at: string; lastAt: string | null; count: number; device: string | null } | null;
  clicked: { at: string; device: string | null } | null;
  store: { at: string; store: string | null } | null;
  demoAt: string | null;
  passwordSetAt: string | null;
  app: { at: string; platform: string | null } | null;
  web: { at: string; device: string | null } | null;
}
export interface PlatformInvitations {
  data: PlatformInvitation[];
  counts: { all: number; not_opened: number; not_clicked: number; no_app: number };
}
/** 18/11/2026: Plateforme › Mails d'accueil (GET /internal/platform/traveller-welcome). */
export type WelcomeOutcome = "sent" | "repeat" | "opted_out" | "no_email" | "failed" | "in_progress";
export type WelcomeNotSentReason =
  | "before_launch"
  | "no_email"
  | "no_listing"
  | "operator_off"
  | "cancelled"
  | "anonymized"
  | "already_dropped"
  | "pending"
  | "arrival_passed";

export interface WelcomeReportRow {
  id: string;
  operatorId: string;
  operatorName: string;
  parking: string;
  traveller: string;
  email: string | null;
  reference: string;
  channel: string;
  channelDetail: string | null;
  createdAt: string;
  arrivalAt: string;
  handledAt: string;
  outcome: WelcomeOutcome;
  /** 24/11/2026: « Renvoyer » is offered (absent from an older API). */
  canResend?: boolean;
}

export interface WelcomeReport {
  days: number;
  from: string;
  counts: { bookings: number; sent: number; handledNotSent: number; notCandidate: number; pending: number };
  reasons: { reason: WelcomeNotSentReason; count: number }[];
  outcomes: { outcome: WelcomeOutcome; count: number }[];
  rows: WelcomeReportRow[];
  truncated: boolean;
  operators: { id: string; name: string }[];
}

export interface PlatformApps {
  days: number;
  from: string;
  to: string;
  plazo: {
    installs: number;
    installsBefore: number;
    activeToday: number;
    active7: number;
    active30: number;
    phones: number;
    platforms: { platform: string; count: number }[];
    bookings: number;
    bookingsCents: number;
  };
  pro: {
    activeToday: number;
    active7: number;
    active30: number;
    members: number;
    activeOperators7: number;
    operators: number;
  };
  series: { date: string; installs: number; plazoActive: number; proActive: number }[];
  measuredSince: string | null;
}

export interface PlatformSeo {
  from: string;
  to: string;
  days: number;
  bookings: {
    total: number;
    revenueCents: number;
    search: { count: number; revenueCents: number };
    bySource: { source: string; detail: string; count: number; revenueCents: number }[];
  };
  visits: { total: number; search: number };
  pages: { landing: string; visits: number; searchVisits: number; bookings: number; revenueCents: number }[];
  searchConsole: {
    configured: boolean;
    lastSyncAt: string | null;
    lastDate: string | null;
    lastError: string | null;
    property: string;
    totals: { clicks: number; impressions: number; position: number | null } | null;
    queries: { query: string; page: string; clicks: number; impressions: number; position: number | null; previous: number | null }[];
    pages: { page: string; clicks: number; impressions: number; position: number | null; previous: number | null }[];
  };
}

/** 06/11/2026 (« une facture au nom du parking avec son logo », direction A): the parking's invoicing details. */
export interface BillingSettings {
  tradeName: string;
  legalName: string | null;
  address: string | null;
  parkingAddress: string | null;
  siret: string | null;
  vatNumber: string | null;
  vatExempt: boolean;
  vatRatePercent: number;
  mention: string | null;
  prefix: string;
  hasLogo: boolean;
  complete: boolean;
  missing: string[];
  issuedCount: number;
}

export type BillingSettingsInput = Partial<{
  legalName: string | null;
  address: string | null;
  siret: string | null;
  vatNumber: string | null;
  vatExempt: boolean;
  vatRatePercent: number;
  mention: string | null;
  prefix: string;
}>;

export interface InvoiceView {
  id: string;
  kind: "invoice" | "credit_note";
  number: string;
  issuedAt: string;
  totalTtcCents: number;
  customer: { name: string; email: string | null; company: string | null; address: string | null };
  sentAt: string | null;
  sentTo: string | null;
  creditOf: string | null;
  creditedBy: string | null;
}

export type InvoiceRefusal = "billing_incomplete" | "no_price" | "reservation_cancelled" | "invoice_exists" | "anonymized";

export interface ReservationInvoices {
  billing: { complete: boolean; missing: string[] };
  canCreate: boolean;
  refusal: InvoiceRefusal | null;
  customerEmail: string | null;
  /** 07/11/2026: the traveller asked for the invoice from Plazo, with what the invoice will take. */
  request: { at: string; company: string | null; address: string | null } | null;
  invoices: InvoiceView[];
}

/** 12/11/2026: the parking's supplements (« Suppléments et conditions »). */
export type SurchargeKind = "late" | "night" | "breakdown" | "custom";
export interface Surcharge {
  id: string;
  kind: SurchargeKind;
  enabled: boolean;
  amountCents: number;
  minutes: number | null;
  label: string | null;
  note: string | null;
}
export interface SurchargeSettings {
  surcharges: Surcharge[];
  night: { start: string; end: string } | null;
  nightFeesCharged: boolean;
  configured: boolean;
  line: string | null;
}

/** 12/11/2026 (B): the supplements applied on a booking. */
export interface BookingSurcharges {
  surcharges: { id: string; kind: string; label: string; amountCents: number; at: string; by: string | null }[];
  options: { key: string; kind: SurchargeKind; label: string; amountCents: number }[];
  suggestion: { kind: "late"; lateMinutes: number; amountCents: number; scheduledAt: string; arrivedAt: string } | null;
  totalCents: number;
  canEdit: boolean;
}

/** 12/11/2026 (« Messages WhatsApp », direction A): what travellers write to Plazo's WhatsApp number. */
export type WhatsappInboxView = "unread" | "all" | "handled" | "unknown";

export interface WhatsappConversation {
  id: string;
  phone: string;
  name: string | null;
  profileName: string | null;
  reservation: {
    id: string;
    reference: string;
    externalReference: string | null;
    channelDetail: string | null;
    customerName: string;
    status: ReservationStatus;
    arrivalAt: string;
    returnAt: string;
  } | null;
  lastMessageAt: string;
  lastInboundAt: string | null;
  unread: number;
  handledAt: string | null;
  preview: { direction: "in" | "out"; text: string } | null;
  replyUntil: string | null;
  /** 12/11/2026: where a reply goes (the Plazo app, WhatsApp within Meta's 24 hours), null: only a call. */
  replyBy?: "app" | "whatsapp" | "sms" | null;
  unknown: boolean;
}

export interface WhatsappInboxList {
  data: WhatsappConversation[];
  counts: { unread: number; all: number; handled: number; unknown: number | null; sent?: number };
}

/** « Envoyés » (12/11/2026): one WhatsApp Plazo sent a traveller of the parking (30 days). */
export interface WhatsappSentMessage {
  id: string;
  /** 15/11/2026: an SMS Plazo sent (absent from older APIs: WhatsApp). */
  channel?: "whatsapp" | "sms";
  kind: string;
  status: string;
  /** The text the traveller read (kept since 12/11/2026). */
  text: string | null;
  phone: string;
  at: string;
  smsFallback: boolean;
  reservation: { id: string; reference: string; externalReference: string | null; customerName: string } | null;
  conversationId: string | null;
}

export interface WhatsappInboxMessage {
  id: string;
  direction: "in" | "out";
  type: string;
  text: string | null;
  hasMedia: boolean;
  mediaMime: string | null;
  status: string | null;
  /** whatsapp, or app (« Écrire au parking » of the Plazo app). */
  channel?: "whatsapp" | "app" | "sms" | "site";
  at: string;
  by: { firstName: string } | null;
}

export interface WhatsappConversationDetail {
  conversation: WhatsappConversation;
  messages: WhatsappInboxMessage[];
  /** What Plazo sent this booking by WhatsApp (confirmation, day before…), shown between the messages. */
  sent: { id: string; channel?: "whatsapp" | "sms"; kind: string; status: string; text?: string | null; at: string }[];
}

export interface ReservationConversation {
  id: string;
  unread: number;
  messages: { id: string; direction: "in" | "out"; text: string; status: string | null; at: string; by: { firstName: string } | null }[];
}

/** « Site du parking » (19/11/2026, niveau 2 « l'extension WordPress Plazo »). `key` only right after it is created. */
/** « Ma page de réservation » (Site du parking, niveau 3, 19/11/2026). */
/** 22/11/2026: « Mon site », the parking's own site made of blocks (GET|PUT /internal/site). */
export type SiteBlockKind = "booking" | "highlights" | "steps" | "pricing" | "photos" | "access" | "services" | "conditions" | "faq" | "contact" | "text" | "destinations" | "cta";
export interface SiteBlock {
  id: string;
  kind: SiteBlockKind;
  enabled: boolean;
  title: string | null;
  text: string | null;
}
export interface SiteAddon {
  active: boolean;
  requestedAt: string | null;
  priceCents: number;
}
/** 22/11/2026: the parking's own domain name for its site. */
export interface SiteDomain {
  name: string;
  record: { type: "CNAME" | "A"; name: string; value: string };
  active: boolean;
  /** Why it is not active yet: dns_missing · dns_wrong · not_attached · host_error. */
  issue: string | null;
  checkedAt: string | null;
  /** Plazo attaches the name by itself; otherwise its team does it by hand. */
  automatic: boolean;
}
export interface SiteSettings {
  slug: string;
  saved: boolean;
  accent: string;
  blocks: SiteBlock[];
  /** 24/11/2026: the look, a second colour, the photo behind the title, the logo, the Google rating typed, several pages. */
  theme: "simple" | "showcase" | "night" | "postcard" | "home" | "express" | "park" | "valet" | "prestige" | "compare";
  accent2: string | null;
  heroPhotoUrl: string | null;
  /** The photo of the team, for the « Maison » style. */
  teamPhotoUrl: string | null;
  showLogo: boolean;
  hasLogo: boolean;
  rating: { value: number; count: number | null } | null;
  pages: boolean;
  published: boolean;
  listingOnline: boolean;
  listingTitle: string | null;
  url: string | null;
  previewUrl: string | null;
  addon: SiteAddon;
  domain: SiteDomain | null;
}
/** Plateforme › loueur: the extra's state. */
export interface PlatformSite {
  addon: SiteAddon;
  published: boolean;
  url: string | null;
  domain: SiteDomain | null;
}

export interface BookingPageSettings {
  enabled: boolean;
  slug: string;
  saved: boolean;
  accent: string;
  listingOnline: boolean;
  listingTitle: string | null;
  page: string | null;
  embed: string | null;
}

export interface WebsiteIntegration {
  connected: boolean;
  keyPrefix: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  lastBookingAt: string | null;
  siteHost: string | null;
  pluginVersion: string;
  key?: string;
}

/** 26/11/2026: Plateforme › Articles (the blog's daily SEO article, B « Le calendrier de la semaine »). */
export type BlogArticleStatus = "planned" | "draft" | "published" | "rejected" | "failed";

export interface BlogArticle {
  id: string;
  dueOn: string;
  status: BlogArticleStatus;
  topic: string;
  query: string | null;
  slug: string | null;
  title: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  intro: string | null;
  body: string | null;
  related: string[];
  sources: string[];
  warnings: string[];
  wordCount: number;
  model: string | null;
  error: string | null;
  writtenAt: string | null;
  publishedAt: string | null;
  rejectedAt: string | null;
  clicks: number | null;
}

export interface BlogWeek {
  today: string;
  monday: string;
  configured: boolean;
  counts: { published: number; toReview: number; clicks: number };
  days: { day: string; article: BlogArticle | null }[];
}

export type BlogArticleEdit = Partial<
  Pick<BlogArticle, "topic" | "query" | "slug" | "title" | "metaTitle" | "metaDescription" | "intro" | "body" | "related">
>;

/** Plateforme › Messages du site (07/12/2026, direction A). */
export type ContactMessageStatus = "new" | "replied" | "handled";
export interface ContactMessageRow {
  id: string;
  name: string;
  email: string;
  reference: string | null;
  preview: string;
  status: ContactMessageStatus;
  createdAt: string;
  repliedAt: string | null;
  replies: number;
}
export interface ContactMessageList {
  data: ContactMessageRow[];
  counts: { todo: number; replied: number; handled: number };
}
export interface ContactMessageDetail {
  id: string;
  name: string;
  email: string;
  reference: string | null;
  message: string;
  status: ContactMessageStatus;
  createdAt: string;
  repliedAt: string | null;
  handledAt: string | null;
  booking: { reference: string; parking: string; operatorId: string } | null;
  replies: { id: string; body: string; sentByName: string; createdAt: string }[];
  from: string | null;
  canReply: boolean;
}
