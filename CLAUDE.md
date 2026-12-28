# Projet : Plazo (nom de travail, à confirmer) — logiciel pour opérateurs de parkings d'aéroport

## Contexte

Logiciel SaaS pour les opérateurs de parkings privés situés autour des aéroports
(parkings avec navette gratuite vers les terminaux, parfois voiturier). Premier marché :
aéroport Lyon Saint-Exupéry. Un premier client (client n°1) est déjà engagé.

**Plazo est une plateforme de réservation** (décision du 01/10/2026, qui remplace le découpage en
deux phases) : la place de marché grand public fait partie du MVP. Deux faces, un seul produit :
- **Site Plazo pour les voyageurs** (à la marque Plazo) : recherche par aéroport et dates, comparaison
  des parkings partenaires (prix total, filtres, avis), fiche parking, réservation et **paiement en ligne**
  (Stripe Connect : Plazo encaisse, prélève sa commission, reverse le loueur). Voir SPEC.md, section 3 bis.
  **Décision du 06/10/2026 : tout paiement se fait en ligne**, plus de paiement sur place ; sans clé Stripe la
  réservation en ligne est indisponible (409 `online_booking_unavailable`), la saisie manuelle du loueur reste.
  **Décision du 06/10/2026 (soir) : le compte Stripe Connect du loueur n'est pas obligatoire** : réservable dès que la
  plateforme a ses clés et une commission (`PaymentService.modeFor`) ; le reversement reste `pending` tant que le compte
  n'est pas relié (`runPayouts` → `waitingForAccount`) ; les loueurs `isDemo` ne sont réservables qu'avec des clés Stripe de test.
  **Passage aux clés réelles (14/10/2026, « passer stripe en mode prod », validation juridique confirmée)** : le mode du compte
  Connect (`Operator.stripeAccountLive`) et de chaque paiement (`Reservation.stripeLive`, nul = test) est gardé (migration
  `stripe_mode`) ; `PaymentService.accountOf` ne rend que le compte du mode des clés (un compte de test = non relié : statut,
  lien du tableau de bord, reversements en attente, Plateforme, tableau de bord ; l'inscription crée un compte réel à sa place,
  jamais un compte de test à la place d'un compte réel) ; `testUnderLiveKeys` : un paiement de test sous clés réelles n'est
  ni reversé (`payoutStatus` `cancelled`, `testPayments` du cron) ni remboursé chez Stripe (`stripeRefundId` nul), sa page ou
  sa feuille est oubliée (`forgetTestPayment`) ; le webhook ignore un évènement `livemode: false` sous clés réelles.
- **Espace pro pour les loueurs** : planning, plan du parking, navette, import des autres canaux
  (blocs 1 à 3 ci-dessous), plus leur fiche Plazo, leurs tarifs et leurs reversements.
  **Présentation par Claude (09/10/2026, « pouvoir générer une Présentation pour son parking »)** : sur « Ma fiche »
  (`ListingPage`), « Rédiger avec Claude » (« Améliorer avec Claude » quand le champ a un texte, envoyé en `current`) →
  `POST /internal/listing/description/suggest` (`ListingDescriptionService`, `parking:manage`, `LISTING_DESCRIPTION_MODEL`,
  30 s) ; `domain/listing-description.ts` : `descriptionFacts` (seulement les vraies données : fiche enregistrée, adresse,
  aéroport et Terminal 1 pour LYS, prix de départ de la grille, navettes en service et places, dessertes, rendez-vous du
  retour, voiturier si service ou files), consignes en français (texte brut, 2 à 4 paragraphes, ≤ 1 200 caractères,
  première phrase autonome en 160 caractères pour Google, ni superlatif, ni Terminal 2, ni paiement sur place), et
  `checkDescription` qui écarte (502 `ai_unreliable`, `details.figures`) un chiffre absent des faits ou du texte actuel (en
  chiffres, ou en lettres devant une unité : « dix minutes », `spelledNumbersIn`), le
  Terminal 2 ou plus de 2 000 caractères ; rien n'est enregistré : carte « Proposition de Claude » (« Utiliser ce texte »,
  « Proposer une autre version », « Ignorer »), puis « Enregistrer » ; champ limité à 2 000 caractères avec compteur ;
  textes d'erreur propres à la rédaction (`describeError(err, fr.plazo.writing.errors)`).
- À valider avec un juriste / expert-comptable **avant la mise en ligne du paiement** : statut de la
  plateforme, TVA sur la commission, mandat de facturation, CGU/CGV.
- Le site doit être utile même avec un seul loueur au lancement (client n°1) : les pages aéroport
  et loueur servent aussi au référencement.

Le métier de ces opérateurs :
- recevoir des réservations par plusieurs canaux (site propre, comparateurs, téléphone) ;
- accueillir le client à l'aller, garer le véhicule (le client ou un voiturier), conduire le client au terminal en navette ;
- récupérer le client au retour (aujourd'hui souvent : le client appelle le parking à l'atterrissage, attentes parfois longues) ;
- restituer le véhicule, encaisser, gérer les litiges (rayures, dégâts) ;
- parfois des services annexes : lavage, plein, recharge électrique.

## Client n°1 — À COMPLÉTER AVANT DE CODER

- Nom / parking :
- Capacité (places) :
- Navettes / chauffeurs :
- Voituriers qui déplacent les véhicules (clés confiées) OU clients qui se garent eux-mêmes ? : voituriers (01/10/2026)
- Sol du parking : gravier, sans marquage (à confirmer sur place)
- Réservations par jour (moyenne / pic) :
- Canaux de réservation actuels :
- Outil actuel (logiciel, Excel, papier) :
- Sa douleur n°1 (avec ses mots) :
- Prix convenu et date attendue de la première version :

## Périmètre du MVP : trois blocs (et un quatrième, le contrat et l'état des lieux, demandé le 19/10/2026)

Ne construire QUE ce qui règle la douleur n°1 du client.

1. **Réservations**
   - Saisie manuelle (téléphone, comptoir) + import des réservations des autres canaux
     (06/10/2026 : l'import par copier-coller d'un mail est retiré ; **M-A « synchronisation de la boîte mail »** : adresse de
     réception `Operator.inboundSlug@INBOUND_EMAIL_DOMAIN` **créée avec le loueur** (08/10/2026, « configurée dès le départ » :
     `allocateInboundSlug` à la création, migration `inbound_slug_for_all` pour les loueurs existants, plus de bouton « Activer » ;
     `POST /internal/inbound/address` ne sert plus qu'à « Nouvelle adresse »), règle de transfert dans la messagerie du loueur,
     réception par **Cloudflare Email Routing** et le relais `email-worker/` (08/10/2026, à la place de Brevo, payant ; le relais
     poste chaque mail **brut** (`message/rfc822`, enveloppe en `X-Envelope-From` / `X-Envelope-To`, coupé à 4 Mo) sur `POST /public/inbound/email` avec l'en-tête `X-Inbound-Secret`, et l'API le décode avec `postal-mime` (`domain/inbound-mime.ts` ; 08/10/2026 : les 10 ms de CPU de l'offre Workers Free ne suffisaient pas à décoder une vraie confirmation, « Worker call failed after 3 attempts »)), `InboundEmailService` + `domain/inbound-email.ts`,
     table `inbound_emails`, réservation créée seule si complète (`ReservationService.createFromImport` ; la plaque n'est plus requise, 15/10/2026), sinon page
     « Mails à vérifier » `/pro/reservations/a-verifier` et alerte `inbound_to_check` ; connecteurs plus tard).
     **G-B (07/10/2026) « Relier votre boîte mail »** : bouton du bloc Mails entrants (Parking › Réglages) ouvrant un assistant
     en quatre étapes (Adresse · Messagerie · Transfert · Vérification ; `InboundSetupWizard`, Gmail / Outlook / OVH / autre,
     aperçu simplifié de l'écran de la messagerie, lien « Envoyer ces étapes… » en mailto) ; la confirmation de transfert de
     Gmail (`forwarding-noreply@google.com`) est reconnue (`forwardingConfirmationOf`, statut `forwarding`, hors « À vérifier »,
     sans le texte) et son code affiché en direct 7 jours, ou son lien d'acceptation « Confirmer par le lien » depuis que Gmail
     ne met plus le code dans l'objet (08/10/2026 ; le code est lu dans le corps) ; `InboundSettings.senders/forwarding/recent`, `EmailImporter.senders`.
     **M-A + T-A + N-A (08/10/2026)** : **« Boîte de réception »** `/pro/reservations/a-verifier` (`InboundEmailsPage`) en deux
     volets dès `md` (liste ~360 px : expéditeur, objet, heure, état, résumé « Dupont · AB-123-CD · 12 oct. 08:30 · AL-123 » ;
     volet de lecture : objet ou « (sans objet) », état, « De : », « Reçu le », « Reconnu : Allopark », corps rendu lisible, bloc
     « Ce que Plazo a compris » avec les champs manquants en pilule « manquant », actions), onglets « À traiter · Traités ·
     Archivés » avec comptages ; mail choisi dans `?mail=`, le premier sélectionné sur grand écran, la sélection avance après un
     geste ; sur téléphone la liste puis la fiche plein écran avec « Retour ». API : `GET /internal/inbound/emails?view=todo|done|archived`
     → `{ data, counts: { todo, done, archived } }` (todo = incomplete et unrecognised, done = imported / duplicate / handled sur
     30 jours, archived sur 90 jours ; `?status=` filtre encore, et seul il cherche dans l'onglet de cet état ; les `forwarding` jamais listés). **Deux gestes (T-A)** :
     « Marquer comme traité » (`POST …/emails/:id/handle` → `handled` depuis incomplete / unrecognised / duplicate / dismissed ; le web ne le propose pas pour un doublon, déjà rattaché à sa réservation,
     imported inchangé, 409 `archived`, 404 pour un `forwarding` ; `/dismiss` alias déprécié ; `dismissed` déprécié dans l'enum,
     migré en `handled` ; remplace « Classer sans suite ») et « Archiver » (`POST …/emails/:id/archive`, aussi permis au super admin depuis « Ouvrir son espace » le 10/10/2026, comme tous les gestes de la boîte depuis la règle de consultation du même jour ; → `archived` depuis tout
     sauf `forwarding` → 409, texte gardé ; la purge efface toujours les textes à 30 jours et les lignes à 90). **Récapitulatif
     horaire (N-A)** : `Staff.bookingNotify` (`BookingNotify` immediate · hourly · never, remplace `notifyBookings` ; gérants
     `hourly`, autres rôles `immediate` : `defaultBookingNotify` dans `domain/roles.ts` ; champ `bookings` de
     `GET/PATCH /internal/notifications/preferences`), audiences push `bookings` (immediate, push par réservation) et
     `bookingDigest` (hourly) ; `GET /internal/cron/booking-digest` toutes les heures pile (cron-job.org, `CRON_SECRET`) →
     `BookingDigestService.run(now)` : par loueur actif, les réservations créées (tous canaux, hors attentes de paiement et annulées) dans
     `(Operator.bookingDigestAt ?? now − 1 h, now]`, un push « 3 réservations reçues » · « 2 Plazo, 1 Allopark · 1 mail à vérifier »
     (« · depuis 21:00 » quand la fenêtre dépasse 70 min ; sources « Plazo », « site du parking », « téléphone », « comptoir » ou le nom du comparateur ; `domain/booking-digest.ts` ; `data { type: 'booking', event: 'digest' }`, `ttl` 12 h,
     `collapseId digest-<operatorId>`), rien de 22:00 à 07:00 (heure du premier parking, repère inchangé : le récapitulatif de
     07:00 couvre la nuit), ni quand le dernier date de moins de 50 min ; le repère avance à chaque passage hors heures creuses.
     **L-A « Lecture par Claude » (08/10/2026, « les mails doivent créer automatiquement les réservations »)** : un mail qu'aucun
     importateur ne reconnaît est lu par Claude (`EmailReadingService`, `@anthropic-ai/sdk`, sortie structurée JSON,
     `ANTHROPIC_API_KEY`, `EMAIL_READING_MODEL` ; `domain/email-reading.ts` : consignes avec le fuseau du parking et la date du
     jour, schéma de réponse, `toParsedBooking` qui écarte sans corriger une date impossible, un retour avant l'arrivée, une
     plaque ou un téléphone douteux). Claude classe le mail (`kind` : réservation · modification · annulation · autre), en lit les
     champs et donne une confiance et un résumé. Réservation complète et confiance ≥ 0,7 (`MIN_CONFIDENCE`) → réservation créée
     par `createFromImport` (canal comparateur, `channelDetail` = source lue : « Parkos », « Site du parking », « Client »… ;
     doublon par la référence externe, sinon même plaque, ou sans plaque même téléphone et même nom, et même arrivée) ; champ requis absent ou confiance plus basse →
     `incomplete` pré-rempli (`missing` : les champs, ou `confidence`) ; modification, annulation ou autre → `unrecognised`,
     rien n'est créé ni modifié (sauf une modification Allopark, appliquée depuis le 10/10/2026, voir plus bas). `InboundEmail.reading` `{ kind, provider, confidence, summary, model }` (migration
     `inbound_reading`), `InboundEmailView.reading` ; boîte de réception : ligne « Lu par Claude : Réservation · confiance 92 % »
     avec le résumé, pastille du genre dans la liste. Sans clé, échec, refus ou délai (30 s) : le mail attend comme avant.
     **Comparateurs du client n°1 (09/10/2026, « forme-toi avec ces modèles »)** : importateurs déterministes `onepark.ts`
     (avis au parking : prénom, nom, portable, début, fin du forfait, montant, modèle, plaque, passagers, vol retour ; le retour
     est la « récupération prévue » quand elle est donnée, sinon la fin du forfait ; **avis court du 20/10/2026** : « Début : ven.
     23 oct. 2026 à 09:00 » en lettres, « Montant résa », nom entier dans « Nom » sans « Prénom » (découpé par `importedNames`),
     « Téléphone », ni numéro ni plaque : importé, doublon par téléphone, nom et arrivée ; fixture `onepark-notification-short.html` ; mois abrégés « jan. », « fév. », « mar. », « aoû. », « sep. » lus aussi (01/11/2026 : « Fin : mar. 05 jan. 2027 » laissait le retour vide ; fixture `onepark-notification-short-ch.html`, numéro suisse) ; **récapitulatif du
     jour du 20/10/2026** « Voici le résumé des réservations en cours et à venir » : règle `onepark.summary` (genre « Autre »,
     sans Claude), `parseOneparkSummary` (numéro, nom, immatriculation, arrivée, départ ; pas de téléphone, donc jamais une
     réservation créée à lui seul… jusqu'au 20/10/2026), `ReservationService.completeFromSummary` : chaque séjour complète la réservation Onepark qui a ce
     numéro, sinon la seule sans numéro à la même arrivée locale avec un mot du nom en commun (numéro ajouté, plaque ajoutée
     si elle manque, jamais remplacée), historique `reservation.updated` `source: 'onepark_summary'` ; **« Les créer » (20/10/2026,
     « Non reconnu » sur un récapitulatif de 10 séjours absents)** : un séjour absent et pas encore terminé prend le numéro de la
     seule réservation de la même plaque qui recoupe le séjour (sinon `ambiguous`), ou est créé par `createFromImport` (Onepark,
     numéro, nom, plaque, dates, téléphone `''` à saisir ; `created` du compte rendu, « N créée(s), téléphone à saisir : … ») ;
     **toujours « Traité » (21/10/2026, « Toujours dans Traités, je veux voir les réservations même annulées »)** (issue `handled`),
     le résumé disant ce qui reste : « absent(s) de Plazo : 59… », « plusieurs réservations possibles », « autre plaque dans
     Plazo », « annulée(s) dans Plazo » (numéros seulement) ; une réservation annulée ou non venue est retrouvée comme les
     autres (numéro, nom et arrivée, plaque), signalée (`cancelled` du compte rendu), jamais modifiée ni recréée ; fixture `onepark-summary.txt` ; reconnu à sa mise en page
     même quand ni l'expéditeur ni l'objet ne nomment Onepark, transfert à la main compris (`providerOf`, 20/10/2026 : « ce mail n'a pas
     été reconnu »)), `parkmundo.ts` (référence `PM…`, détails
     du voyage avec vols aller et retour, véhicule et couleur ; montant = « Prix du parking », sans le « Coût de réservation »
     de ParkMundo) `parclick.ts` (arrivée, sortie, référence ; aussi la confirmation « Voici votre réservation ! » envoyée au voyageur, référence en gras « *BQE32P55* » dans la version texte, 07/11/2026 : sans nom ni téléphone du voyageur, elle reste « À traiter » pré-remplie) et `parkvia.ts` (20/10/2026, « ParkVia - Nouvelle notification de réservation » :
     numéro `PC…`, remise et récupération du véhicule à la seconde, « Total », passagers, nom, « Tel Portable » écrit sans le 0 et suivi
     de l'indicatif entre parenthèses, `parkviaPhone` « 912345678 (351) » → « +351 912345678 », immatriculation ; comparateur `ParkVia`
     dans `inbound-kind.ts` et `KNOWN_COMPARATORS` ; fixture `parkvia-notification.txt`) ; **annulations ParkVia appliquées (21/10/2026, « apprends à traiter les
     annulations ParkVia »)** : l'avis d'annulation de ParkVia (« ParkVia - Cancellation » ou « Notification d'annulation de
     réservation » en objet ou en titre, « Cette réservation a été annulée » dans son texte, numéro `PC…` ; règle
     `parkvia.cancellation`, `isParkViaCancellation` ; les mêmes mots ailleurs ou écrits par celui qui transfère :
     `parkvia.cancellation-wording`, rien d'appliqué) annule la réservation de ce numéro (`ReservationService.applyImportCancellation` :
     même loueur, comparateur ParkVia ou vide, jamais Plazo ; ligne verrouillée et relue ; seulement « Attendu » ; file ou place
     libérée par `statusSideEffects`, note « Annulée par ParkVia (mail d'annulation). », historique `reservation.status_changed`
     `source: 'parkvia_cancellation'`, push « Réservation annulée · ParkVia » à l'audience `bookingChanges`) ; mail rattaché
     (« Annulation appliquée à la réservation … », `InboundEmail.change.kind: 'cancellation'`, ligne « Statut : Attendu → Annulé »),
     déjà annulée → doublon rattaché ; laissée à l'équipe, rien changé (« Annulation à faire à la main ») pour une voiture déjà
     au parking (`already_arrived`), une réservation close, inconnue (`unknown_booking`) ou plusieurs ; fixture
     `parkvia-cancellation.txt` ; un mail reçu avant le 21/10/2026 se traite par « Relancer l'analyse » ; **annulations Onepark
     appliquées (25/10/2026, « mail pas compris »)** : l'avis d'annulation que Onepark envoie au parking (titre « Annulation de la
     réservation #5908369 », « Une réservation Onepark a été annulée sur votre parking », `isOneparkCancellation`, règle
     `onepark.cancellation`, numéro « Numéro de réservation : … ») suit le même chemin que celui de ParkVia (`comparatorCancellation`
     → `applyImportCancellation`, source `onepark_cancellation`, note « Annulée par Onepark (mail d'annulation). ») ; les mêmes mots
     ailleurs ou écrits par celui qui transfère : `onepark.cancellation-wording`, rien d'appliqué ; fixture `onepark-cancellation.txt` ; **avis court et modifications (09/11/2026, « annulation non reconnu », « Modification de la réservation #5916717 non reconnu »)** : le numéro est aussi lu dans l'objet ou le titre (« Annulation de la réservation #N », « a modifié la réservation #N », `ONEPARK_NUMBERED`), pour l'avis court sans « Numéro de réservation » (« Code : » vide) ; l'avis de modification de Onepark (« Le client … a modifié la réservation #N sur votre parking » et le tableau entier, `isOneparkChange`, règle `onepark.change` ; ses seuls mots : `onepark.change-wording`, rien d'appliqué) est appliqué comme une modification Allopark, sans page (`oneparkChange` → `applyEmailChange` partagé : réservation du numéro, sinon celle saisie sans lui, sinon créée ; source `onepark_change`), jamais créée quand un autre mail du loueur a annulé ce numéro (`cancelledElsewhere`) ; fixtures `onepark-cancellation-short.html`, `onepark-change.html` ; **texte en HTML brut (10/11/2026, « Modification de la réservation #5904227 » « Non reconnu »)** : une partie texte qui est la source HTML du mail (« <!DOCTYPE html… », `isHtmlSource`) est lue sans ses balises par les règles, les importateurs et Claude (`readableText` dans `textOf`, `classifyMail` et `analyse`), et gardée lisible à la relecture ; `stripHtml` décode aussi les entités numériques et les accents nommés (« r&eacute;servation ») ;
     **retrouvée par le voyageur (25/10/2026, l'avis #5908369 « À faire à la main », `unknown_booking` en production : la
     réservation avait été saisie sans le numéro)** : quand aucune réservation ne porte le numéro, `applyImportCancellation` (ParkVia
     et Onepark) cherche la réservation du voyageur que l'avis nomme (champs lus par l'importateur du comparateur : plaque si les
     deux en ont une, sinon téléphone et un mot du nom, `sameTraveller`) arrivant le même jour local, sans référence (ou avec un
     numéro qui ne nomme aucun comparateur), ni annulée ni non venue (`cancellationByTraveller`) : une seule → annulée et le
     numéro lui est ajouté ; plusieurs → `ambiguous` ; aucune → `unknown_booking` ;
     **Park Hit (25/10/2026, « celui ci aussi », puis « pas compris par plazo » avec l'expéditeur `noreply@parkhit.com`)** :
     `importers/parkhit.ts` lit l'avis « Park Hit: Nouvelle réservation F2006A65BCF7 » au parking, une fiche « Clé : valeur » à
     raison d'un champ par ligne terminé par « ; » (Réservation, Prénom, Nom, Type de véhicule, Nombre de voyageurs, Date et
     Heure de dépôt / de récupération, Adresse mail, Téléphone du client, Immatriculation, Coût de la réservation, Commentaires,
     Numéro de vol aller / retour ; `sheetFields`), reconnue à sa mise en page (le corps ne nomme jamais Park Hit : un transfert
     à la main est lu aussi) ou à son expéditeur et son objet (`BRANDS`, `/park\s*hit/`, référence de l'objet) ; comparateur
     « Park Hit » (`PARKHIT_PROVIDER`, `Comparator`, `KNOWN_COMPARATORS`, expéditeur `parkhit` du filtre de transfert, règle
     `parkhit.booking`) ; un vol donné sans compagnie (« 7841 », que `formatFlight` lirait « 78 41 ») n'est jamais pris pour
     un numéro de vol : `ParsedBooking.notes` (« Vol aller indiqué sur la fiche : 7841 (sans compagnie) », « Commentaire du
     client : … ») passe dans les notes de la réservation ; fixture `parkhit-notification.txt`, tests
     `import-comparators.test.ts`, `inbound-rules.test.ts`, en plus d'`allopark.ts` (qui lit aussi la confirmation
     envoyée au voyageur) ; aides `flatten`, `numericDateTime`, `amountAfter`, `PHONE`, `PLATE`, `NOM`, `FLIGHT` dans
     `importers/common.ts` ; `ParsedBooking.vehicleModel/vehicleColour` enregistrés par `createFromImport` ; une annulation ou
     une modification n'est jamais lue comme une réservation (`isCancellationOrChange`) ; un mail reconnu mais incomplet est
     **complété par Claude** (`fillGaps` : les champs de l'importateur restent, Claude remplit les trous ; confiance basse →
     « À vérifier » seulement si Claude a apporté un champ requis ; une plaque incertaine seule est écartée) ; `stripHtml` garde le texte alternatif des images (logos) ;
     consigne de Claude : le montant est le prix du parking, sans les frais de la plateforme. Expéditeurs pour le filtre de
     transfert : `info@allopark.com`, puis les mots `onepark`, `parclick`, `parkmundo` (adresses exactes inconnues ; Gmail
     les reconnaît) ; textes de l'assistant G-B au pluriel (« les expéditeurs des comparateurs »).
     **Page de réservation Allopark (10/10/2026, « il faut naviguer vers [la page] pour récupérer les infos des réservations
     Allopark »)** : les mails Allopark laissent « Vos informations » vides ; quand il manque un champ requis,
     `InboundEmailService` ouvre d'abord la page de la réservation (`AlloparkPageService`, `domain/importers/allopark-page.ts`) :
     le lien « Consulter ma réservation » du mail reconstruit sur `https://www.allopark.com/<langue>/confirmation` avec ses seuls
     `email`, `reference` et `view`, sinon la page (`view=parking`) de chaque destinataire du mail transféré hors adresse Plazo,
     deux au plus ; https d'allopark.com seulement, redirections comprises, 8 s, 1,5 Mo, rien du lien dans les journaux ;
     `parseAlloparkPage` lit le formulaire `edit_reservation` (`date_in` / `date_out`, `people_navette`, plaque, marque + modèle,
     `fly_arrival` = vol aller, `fly_departure` = vol retour, téléphone, prénom, nom, e-mail) d'une page qui nomme bien la
     référence ; la page remplit les trous (le montant reste celui du mail, son prénom et son nom remplacent la salutation),
     puis Claude complète ce qui manque encore.
     **« Relancer l'analyse » (10/10/2026, « pouvoir relancer l'analyse d'un mail », aussi pour le super admin en
     consultation)** : `POST /internal/inbound/emails/:id/reanalyse` (`reservations:manage`, pas de `RefuseInViewAs`, tracé
     `view_as.write`) rejoue la lecture de la réception (`InboundEmailService.analyse` partagé : importateurs, page Allopark,
     Claude, `createFromImport`) sur un mail sans réservation et avec son texte → `{ email, outcome }` (`imported` ·
     `duplicate` · `incomplete` · `unrecognised`) ; 404 `not_found` (autre loueur, confirmation de transfert), 409
     `already_imported`, `text_gone`, `analysis_running` (une relance par mail toutes les 30 s, réservée par `analysedAt`) ;
     un mail traité ou archivé garde son état s'il ne s'importe pas ; une panne de Claude ne fait rien perdre de la lecture
     précédente ; tracé `inbound.reanalysed`. Pour retrouver la page Allopark sans le HTML, `InboundEmail.recipients` (To/Cc
     du mail hors adresse Plazo) et `InboundEmail.links` (liens allopark.com ; sans paramètres hors page de confirmation)
     sont gardés et effacés avec le texte à 30 jours (migration `inbound_reanalysis`) ; les adresses essayées sont les
     destinataires puis l'adresse Gmail qui transfère vers Plazo (`requester` des confirmations de transfert), à la
     réception comme à la relance. Boîte de réception : bouton « Relancer l'analyse » (« Analyse en cours… », toast selon
     le résultat, « Analysé de nouveau le … ») ; **les boutons d'action sont en haut du mail**, dans une barre au-dessus de
     l'objet (« mets les boutons d'action en haut du mail », 10/10/2026).
     **Page Allopark trouvée dans plus de cas (10/10/2026, « tu ne vas pas chercher dans les liens »)** : liens lus dans tout
     le mail avant la coupe des 100 000 caractères (`InboundItem.Links`, `parseRawEmail`) ; sans lien de confirmation, jusqu'à
     3 pages (`MAX_PAGES`, un seul budget de 8 s) aux adresses du parking, dans l'ordre : destinataires du mail, ligne « À : »
     d'un en-tête de transfert, expéditeur d'un transfert à la main, adresse Gmail qui transfère vers Plazo, gérants actifs du
     loueur (jamais Plazo, allopark.com ni un comparateur, `isComparatorAddress`) ; page essayée aussi quand aucun importateur
     n'a reconnu un mail qui nomme Allopark et porte une référence `AL-…` (`alloparkReferenceOf`), jamais pour une annulation,
     une modification ou un remboursement (`isAlloparkCancellationOrChange`, objet compris) ; une réservation complétée par la
     page est relue par Claude quand la clé existe (une modification ou un autre mail n'en prend rien), et sans importateur
     elle n'est importée que si Claude la lit comme réservation sûre, sinon « À traiter ». Journaux sans données personnelles
     (référence, lien ou non, nombre de pages, statut HTTP, chemin sans paramètres, formulaire et référence trouvés).
     **Captcha et prix (10/10/2026, « Prévent captcha, et récupère aussi le prix de la réservation »)** : le prix payé est lu
     dans le bloc `price-payed` de la page (`alloparkPagePrice`) et ne remplit qu'un trou ; une vérification anti-robot
     (Cloudflare `cf-mitigated: challenge`, « Just a moment », Turnstile, reCAPTCHA, hCaptcha ; le script `jsd/main.js` des pages
     normales n'en est pas une) n'est jamais contournée : Plazo s'arrête (de même sur un 429 ou un refus de Cloudflare),
     le mail attend et `InboundEmail.pageLookup` `{ outcome: read | protected | unavailable | not_found, url, at }` (migration
     `inbound_page_lookup`, effacé avec le texte et au rattachement) donne dans la boîte de réception la ligne « Page Allopark :
     … » et le lien « Ouvrir la page Allopark » pour la passer soi-même, puis « Compléter » ou « Relancer l'analyse ».
     **Consultation (10/10/2026, « En consultation, l'équipe, les mots de passe et les paiements du loueur ne se modifient
     pas »)** : `RefuseInViewAs(code?, message?)` ne garde que l'équipe (routes `staff`, renvoi de la confirmation d'e-mail),
     les mots de passe et identifiants (canal SMS), les paiements et les réglages personnels (appareils et préférences de
     notification) ; les mails entrants (traité, rattaché, nouvelle adresse), le « SMS de la veille », le suivi des navettes,
     les dessertes et la fin d'un trajet sont permis et tracés `view_as.write` ; démarrer un trajet ou partager sa position
     reste refusé avec 403 `view_as_not_driver` (le super admin n'est pas chauffeur du loueur). **Canal SMS réglable par le super
     admin (27/10/2026, « le super admin peut configurer les paramètres des SMS »)** : `PUT /internal/sms/settings`, `POST /internal/sms/test`
     et `POST /internal/sms/disable` passent de `RefuseInViewAs` à `RefuseInDemo` (permis en consultation, tracés `view_as.write` ; la
     démo reste refusée) ; la carte « SMS aux voyageurs » est modifiable en consultation, en lecture seule dans la démo
     seulement (`user.demo`, texte « Démo : … ») ; **elle est dans Parking › Réglages depuis le 03/11/2026** (« mets le dans les réglages
     parkings », le super admin ne la trouvait plus dans Mon compte) : `TravellerSms` sous « Mails entrants » de `ParkingPage`, ancre
     `/parking/reglages#sms` (liens du planning et de « SMS de la veille »), plus dans Mon compte.
     **Historique du téléphone d'envoi, direction A avec l'alerte de C (06/11/2026, « ajoute un historique d'état du téléphone de
     service », après les 8 « Échec » du SMS de la veille du 05/11, maquettes https://claude.ai/artifact/EoG7vfKDXPud3VyAkDtdGg)** :
     toutes les 15 minutes (passage de `remind-tomorrow`, `phone` dans sa réponse) Plazo lit `GET /devices` du service de l'appli SMS
     (`SmsGatewayClient.devices`, `lastSeen`) pour chaque loueur au téléphone du parking, actif, ni archivé ni démo
     (`SmsPhoneService.checkAll`, réservé par `OperatorSmsSettings.phoneCheckedAt`) : `online` vu depuis 15 min au plus, `offline`
     sinon, `unknown` quand le service ne répond pas ou refuse l'identifiant (jamais d'alerte) ; table `sms_phone_checks` (migration
     `sms_phone_checks`, 30 jours, purge de nuit `phoneChecksPurged`) ; au premier relevé d'un identifiant, Plazo demande à l'appli
     un « Ping » toutes les 5 minutes s'il est plus lent (`PATCH /settings`, `phonePingSetAt`, remis à nul quand l'identifiant change).
     **Envois espacés (07/11/2026, « Faudrait espacer les envois », après 7 à 9 SMS de la veille abandonnés d'un coup)** : au même
     premier relevé, Plazo demande aussi à l'appli d'attendre 30 à 60 s entre deux SMS si elle attend moins (`PATCH /settings`
     `messages.send_interval_min/max`, `PHONE_SEND_INTERVAL_*_SECONDS`, `phoneSpacingSetAt`, migration `sms_phone_spacing`, remis à nul
     avec le ping) : une soirée de SMS de la veille part un par un, dix en 8 minutes environ, bien dans les 2 h d'attente.
     **État réel relu avant l'abandon (09/11/2026, « les envois ont fonctionné mais Plazo dit qu'il y a une erreur »)** : un SMS remis à la
     passerelle n'est plus abandonné à 2 h sans relire son état : `SmsService.reconcile` (au début de `refreshQueue`) relit chez la passerelle
     les SMS en attente depuis plus de 2 h et ceux abandonnés ou en échec depuis moins de 48 h (`RECONCILE_WINDOW_MS`, 15 par passage) ; un
     SMS envoyé ou remis devient « Envoyé » et ne compte plus en échec du mois ; l'état est le plus avancé entre `state`, celui de chaque
     destinataire et les clés de `states` (`messageState` de `sms-gateway.service.ts`) ; `refreshAll` passe aussi chez les loueurs qui n'ont
     que des abandons récents. Test `sms.test.ts`.
     **Accusés perdus et SMS non remis (25/11/2026, « SMS envoyé · pas de confirmation » puis « les sms n'ont pas été reçu »)** : un SMS
     « Envoyé » sans accusé est relu chez la passerelle de 10 min à 24 h après l'envoi (`DELIVERY_RECHECK_*`, 15 par passage, `refreshAll`
     compris) : remis → « Remis » ; un destinataire `Failed` sans `Delivered` l'emporte sur `Sent` (`messageState` : le réseau a refusé la
     remise) → abandonné, `lastError` `sms_not_delivered`, compté en échec du mois, jamais renvoyé seul (`markUndelivered`, aussi par le
     webhook `sms:failed`). Test `sms.test.ts`.
     **Alerte à l'équipe d'un échec (15/12/2026, « alerter l'équipe lors d'une erreur d'envoi de sms de la veille »)** : au passage de
     15 minutes (`remind-tomorrow` › `reminderFailures`, `ReminderFailureService`), un SMS de la veille qui n'est pas parti pour de bon
     (refusé par Brevo, ou abandonné par le téléphone du parking : 2 h sans partir, refusé par le réseau ; un SMS encore retenté attend)
     d'une réservation « Attendu » au dépôt pas encore passé donne un push « SMS de la veille non envoyé » · « C. Martin (dépôt 08:00) :
     le SMS n'est pas parti. Prévenez-le par téléphone. » (« 3 SMS… · et 2 autres ») aux gérants (audience `team`, cloche comprise ;
     la fiche pour un seul, sinon `/reservations/sms-veille`, `data.type: 'sms_reminder'`), une fois par SMS (`SmsOutbox.failureAlertedAt`,
     migration `sms_failure_alert`, 48 h ; `domain/reminder-failure.ts`). Test `reminder-failure.test.ts`.
     **Renvoyer un SMS non remis, « Par ligne + tous » (15/12/2026, « pouvoir renvoyer un sms non remis »)** : page « Message de la
     veille », bouton « Renvoyer » sur chaque départ en échec ou non remis (`reminder-resend`, `ReminderRow.canResend` : statut
     `failed` et `sendRefusal` nul, donc dépôt à venir, mobile, canal, 10 min après le dernier envoi ; même route que la fiche,
     `POST /internal/reservations/:id/reminder/send`) et en tête de la soirée « Renvoyer les N non remis » (`reminder-resend-all`,
     `counts.resendable`, `POST /internal/parkings/:id/reminders/evenings/:date/resend` → `ReminderService.resendFailed`,
     `reservations:manage` : le SMS seul, comme un renvoi de la fiche, tracé `sms.reminder_sent` `bulk: true`). Tests
     `reminders.test.ts`, `RemindersPage.test.tsx`.
     **Numéros refusés par l'appli et raison du refus (24/11/2026)** : l'appli SMS refusait de vrais mobiles français (« 07 2x »,
     « invalid phone number ») ; Plazo ayant déjà contrôlé le numéro (`smsRecipient`), l'envoi demande `POST /messages?skipPhoneValidation=true`
     (`SmsGatewayClient`) ; un refus de la passerelle est journalisé avec sa raison (200 caractères, toute suite de 4 chiffres ou plus
     masquée « •••• » : jamais un numéro dans les journaux). Test `sms.test.ts`.
     **L'appli SMS prévient Plazo (09/11/2026, « faudrait communiquer avec sms gateway »)** : à la liaison du téléphone et au
     premier relevé de chaque identifiant, Plazo inscrit chez la passerelle trois webhooks (`POST /webhooks`, ids `plazo-sent`,
     `plazo-delivered`, `plazo-failed` ; `SmsService.ensureWebhooks`, `phoneWebhooksSetAt`, migration `sms_gateway_webhooks`, remis à
     nul avec le ping) vers une adresse secrète par loueur `POST /public/sms-gateway/webhook/<operatorId>.<contrôle>` (HMAC de
     `SECRET_KEY`, `domain/sms-webhook.ts` ; le serveur cloud ne signe pas ses envois) ; à chaque appel, l'état du SMS est relu chez
     la passerelle (l'état de l'appel seulement si elle ne répond pas) et appliqué une fois (`settle`, mise à jour conditionnelle :
     webhook et passage ensemble ne comptent qu'une fois) ; adresse inconnue 404, ping et autres événements ignorés. Sans
     `PUBLIC_SITE_URL`, rien n'est inscrit et les passages de 15 minutes restent seuls. Test `sms.test.ts`.
     **Moins de faux « hors ligne » (14/11/2026, « souvent le téléphone est marqué comme hors ligne alors que non »)** : Android
     ne fait tourner le « Ping » de l'appli qu'au mieux toutes les 15 minutes, plus tard quand le téléphone dort : `offline`
     seulement après 35 minutes sans nouvelles (`PHONE_OFFLINE_AFTER_MS`) ; chaque appel du téléphone à Plazo (webhook `system:ping`
     inscrit en plus, `plazo-ping`, et tout SMS envoyé, remis, en échec ou reçu) est noté (`OperatorSmsSettings.phoneSignalAt`,
     migration `sms_phone_signal`, qui réinscrit les webhooks ; remis à nul quand l'identifiant change) et compte comme signe de vie
     avec le `lastSeen` de la passerelle (`latestSign`), même quand la passerelle ne répond pas. **Le silence n'est plus une panne
     (même jour, capture du ruban rouge toute la journée, vert seulement au SMS de la veille)** : un téléphone au repos dort et la
     passerelle ne le voit que quand il travaille (elle le réveille par une notification quand un SMS arrive) ; `offline` seulement
     quand un SMS remis à la passerelle attend depuis 15 minutes (`PHONE_STUCK_AFTER_MS`, `phoneStateWith`, `oldestWaiting` : SMS
     `queued` des 2 dernières heures) sans signe de vie depuis ; sinon `online`. Test `sms-phone.test.ts`.
     **Alerte** : au premier relevé hors ligne, push « Téléphone SMS hors ligne » aux gérants (audience `team`, cloche comprise,
     `data.type: 'sms_phone'` → `/parking/reglages#sms`), « Plus de nouvelles depuis 17:40. Le SMS de la veille part à 18:00 : ouvrez
     l'appli SMS. » quand il part dans les 6 h (`offlineAlert` de `domain/sms-phone.ts`), une fois par coupure (`phoneOfflineAlertedAt`,
     effacé au retour) ; `OperatorSmsSettings.phoneAlerts` (allumé d'office) par `PUT /internal/sms/phone/alerts` (`RefuseInDemo`).
     `GET /internal/sms/phone` (gérants) : `now`, `alerts`, `days` (7 jours : `segments` du ruban en fractions du jour, un relevé vaut
     20 min au plus, gris sans relevé ; `failed` = SMS du téléphone abandonnés ou refusés ; `reminderAt` = heure du SMS de la veille),
     `events` (changements d'état depuis le dernier signe de vie, durée de l'état d'avant ; SMS non partis groupés par genre et rafale,
     « 8 SMS de la veille abandonnés »). Web : bloc « Le téléphone d'envoi » de la carte « SMS aux voyageurs » (`SmsPhoneHistory` :
     pastille d'état, « Vu à 09:12 », ruban, légende, changements, interrupteur de l'alerte) ; page « SMS de la veille » : bandeau rouge
     « Le téléphone d'envoi ne répond plus depuis 17:40 » (`ReminderBoard.phone`). Plazo Pro n'a pas le ruban. Tests `sms-phone.test.ts`,
     `SmsPhoneHistory.test.tsx`.
     **Son propre loueur n'est pas une consultation (12/10/2026, « je veux pouvoir ajouter des comptes sur le parking de test »)** :
     « Ouvrir son espace » sur le compte de la plateforme (« Plazo (tests) ») donne la session normale du super admin (`config/passport.ts` :
     pas d'`actingAs` quand le loueur ouvert est le sien), avec son rôle et ses droits : équipe, mots de passe et réglages s'y modifient,
     sans bandeau ni trace `view_as.write`.
     **Équipe du compte de la plateforme (13/10/2026, « j'arrive toujours pas à me connecter, fais le nécessaire »)** : quand « Plazo (tests) »
     n'est pas le loueur du super admin connecté (un autre administrateur de `PLATFORM_ADMIN_EMAILS` en est le gérant), la consultation
     garde l'équipe modifiable : `ActingAs.platformAccount` (un administrateur de la plateforme est membre du loueur ouvert, calculé dans
     `config/passport.ts`), `RefuseInViewAsOutsidePlatformAccount` sur l'ajout, la modification et le nouveau mot de passe d'un membre,
     `viewAs.platformAccount` de `/staff/me` pour la page Équipe ; écritures tracées `view_as.write` ; mots de passe et réglages personnels
     restent refusés, et l'équipe d'un client reste en lecture seule.
     **Le super admin fait les réglages du loueur en consultation (24/11/2026, « le superadmin peut faire tous les réglages »)** :
     l'équipe d'un client se gère en consultation (ajout d'un membre, nom, rôle, désactivation, demandes de « Rejoindre un parking »
     acceptées ou refusées : `RefuseInDemo` à la place de `RefuseInViewAsOutsidePlatformAccount`, tracé `view_as.write`) et le
     calendrier de reversement se règle (`PUT /internal/payments/settings`). Restent au loueur (403) : le mot de passe d'un membre
     (`reset-password`, « Renvoyer l'invitation » le lui fait choisir), le compte Stripe (inscription, tableau de bord), l'abonnement
     Plazo Pro (`view_as_payments`), la signature des contrats (`view_as_cannot_sign`) et les réglages personnels de qui est connecté
     (Mon compte, photo, poste, appareils, notifications). Web : page Équipe entière en consultation, sans le champ « Nouveau mot de
     passe » (`MemberActions.noPassword`, note `consultingNote`), calendrier de reversement cliquable. Tests `platform-space.test.ts`,
     `staff.test.ts`, `join-parking.test.ts`, `TeamPage.test.tsx`, `TeamPage.join.test.tsx`, `OnlinePayments.test.tsx`.
     **Modifications Allopark appliquées par Plazo (10/10/2026, « C'est une modification » → choix « Appliquer seul »)** :
     un mail Allopark qui annonce une modification faite (objet « Modification… », « modifiée », « changement » ; texte
     « réservation … modifiée », « Vos nouvelles dates : »… ; ou lu par Claude comme modification ; une annulation l'emporte
     toujours et reste sans effet) est confirmé par Claude quand la clé existe, puis la page de la réservation (état actuel) est
     lue : réservation inconnue → créée (`createFromImport`) ; connue → `ReservationService.applyImportChange` compare champ par
     champ (dates locales du parking, personnes, plaque, vols, téléphone, nom, e-mail, véhicule, prix ; `domain/import-change.ts`)
     et applique sous le verrou des places (nuits nouvelles seulement, sans forcer), historique `reservation.updated` avec
     `source: 'allopark_change'`, suivi de vol relancé si un vol change, push « Réservation modifiée · Allopark » (audience
     `bookingChanges` : réglages « immédiat » et « toutes les heures ») ; rien de différent → `duplicate` ; cas risqués non
     appliqués, mail « À faire à la main » avec la raison (`plazo_booking`, `reservation_closed`, `already_arrived` pour une
     arrivée déplacée après l'arrivée — un retour seul est appliqué —, `no_room`, `invalid_stay`) ; page illisible → rien.
     `InboundEmail.change` `{ applied, reason?, reservationId?, reference?, changes: [{ field, from, to }], at }` (migration
     `inbound_change`, effacé avec le texte et au rattachement) ; boîte de réception : bloc « Modification appliquée à la
     réservation … » ou « Modification à faire à la main · réservation … » avec une ligne par changement (« Date de retour :
     13 déc. 20:30 → 15 déc. 18:00 »), pastille « Modification », « À faire à la main » en ambre ; « Relancer l'analyse » →
     résultat `changed`. Les annulations d'Allopark ne sont toujours pas appliquées (celles de ParkVia et d'Onepark le sont, par leur avis propre).
     **Suite (10/10/2026, « Tu n'as pas récupéré le prix pour la modif »)** : un vol qu'un import ne sait pas lire (le voyageur
     a tapé « U2AB3C » chez Allopark) ne bloque plus la réservation : `createFromImport` et `applyImportChange` la créent ou
     la changent sans ce vol (prix compris), le texte part dans les notes (« Vol retour indiqué par Allopark : … (numéro non
     reconnu) », une seule fois ; `domain/imported-flights.ts`), et un vol illisible ne compte jamais comme un changement ; les
     formulaires de l'équipe refusent toujours un vol invalide. Une modification retrouve une réservation saisie à la main sans
     la référence (même loueur, comparateur vide ou Allopark, même plaque, ou sans plaque même téléphone et un mot du nom en commun, séjour qui se recoupe ou même jour d'arrivée, ni
     close ni Plazo) : une seule → la référence lui est ajoutée sous le verrou des places puis la modification s'applique ;
     plusieurs → raison `ambiguous` (« Plusieurs réservations correspondent : à faire à la main », « Ce que Plazo a compris »
     reste affiché, pas de « Compléter »). `alloparkPageUrls` donne le lien du mail puis les pages des adresses du parking
     (3 au plus) : un lien qui mène ailleurs (« gérer ma réservation ») n'arrête plus la recherche. « Compléter » préremplit
     aussi le modèle et la couleur du véhicule.
     **Nouvelle réservation depuis une modification d'une réservation close, choix A (10/11/2026, « ici propose des champs à
     modifier et valider pour créer la résa »)** : sous le bloc « Modification à faire à la main » de raison `reservation_closed`
     (mail sans réservation, À traiter ou Traité), `NewBookingFromChange` (`components/inbound/`, `lib/inbound-new-booking.ts`
     `canCreateFromChange`, `prefillOf` : la réservation lue, les nouvelles valeurs de la modification par-dessus) : arrivée,
     retour, prénom, nom, téléphone, plaque, vol retour, véhicule, passagers, prix, modifiables, puis « Créer la réservation »
     (canal comparateur, numéro du mail, mail rattaché ; « créer quand même » si complet) ; la réservation close reste telle quelle
     et cède son numéro (`takeReferenceFromClosed` de `POST /internal/reservations` : le numéro tenu par une réservation rendue,
     annulée ou non venue passe à la nouvelle, tracé `reservation.updated` `source: 'new_booking_from_change'` ; sinon 409
     `already_imported` comme avant). Tests `NewBookingFromChange.test.tsx`, `reservations.test.ts`.
     **Import sans plaque (15/10/2026, « ne pas planter à l'import quand la plaque est manquante »)** : la plaque n'est plus
     requise pour créer une réservation depuis un mail (`REQUIRED_FOR_IMPORT` sans `plate`) ; Plazo la cherche encore
     (`SOUGHT_FOR_IMPORT` : page Allopark, Claude) sans faire attendre le mail ; une plaque dont Claude doute est écartée (lue à
     l'arrivée) ; « pas de plaque » est enregistré `''` (jamais `null` : apps des stores), affiché « À saisir » dans la plaque
     (`Plate`, `FrenchPlate`) ; une plaque lue doit contenir un chiffre (`importedPlate`, `PLATE` des importateurs : plus de
     « ENTR » ni « MARQUE ») ; doublon sans référence : même plaque, sinon même téléphone et un mot du nom en commun, même
     arrivée (`sameTraveller`) ; une modification Allopark retrouve aussi une réservation sans plaque par le téléphone et un
     mot du nom (`sameTraveller` : jamais la réservation d'un autre voyageur au même téléphone), et la plaque d'une voiture
     déjà arrivée (lue sur la voiture par l'équipe) n'est jamais remplacée par celle du comparateur (`applyImportChange`) ;
     création par l'équipe sans plaque pour le canal comparateur (« Compléter ») ; PATCH `plate` vide ou `null` : inchangé sur
     une réservation sans plaque, 400 `required` sinon (une plaque n'est jamais effacée), et pour faire passer une réservation
     sans plaque au téléphone ou au comptoir (« -- » n'est pas une plaque) ; sans plaque, le planning des places, le plan de
     l'Occupation et l'alerte `blocked_return` nomment le client, les messages disent « Véhicule » / « Le véhicule » (« Voiture »
     dans les files ; web et Plazo Pro), les pushs et les bandeaux d'arrivée de l'équipe et les mails au voyageur n'en disent
     rien (`plateSegment`, pas de ligne « Véhicule ») ; les mails qui n'attendaient que leur
     plaque (7 derniers jours) sont importés par `POST /public/inbound/retry` (`importWaitingForPlate`, `plateOnly`, aucune
     analyse lancée après les 10 premières secondes de l'appel) ; relecture : ce rattrapage et la relance automatique
     Allopark laissent à l'équipe un mail dont elle a saisi la réservation à la main pendant qu'il attendait
     (`ReservationService.typedSince` : réservation créée depuis la réception du mail, même annulée ou non venue depuis, séjour
     qui se recoupe ou même jour d'arrivée, même téléphone ou même nom, autre référence ; plus large que `sameTraveller` exprès,
     puisqu'elle ne fait que laisser le mail « À traiter » ; `typedByHand` dans le compte rendu ; jamais
     pour une modification Allopark, qui retrouve elle-même la réservation saisie), pour ne jamais faire deux réservations de
     la même voiture.
     **Analyse relancée automatiquement (11/10/2026, « Lance l'analyse automatiquement pour allopark »)** : à la réception,
     Allopark montrait parfois « gérer ma réservation » au lieu de la réservation (journaux de production : la même page lue
     18 min plus tard) ; un mail Allopark dont la page n'a pas été lue (`pageLookup` `not_found` ou `unavailable`, jamais
     `protected` ni un refus d'Allopark — 429, blocage de Cloudflare, `refused: true` dans `pageLookup` —, laissés à
     l'équipe comme un captcha) et qui attend encore (« À traiter », sans réservation, texte gardé, reçu depuis moins de 48 h, loueur non
     suspendu) est analysé de nouveau par Plazo lui-même, comme « Relancer l'analyse », 10 min, 30 min, 1 h, 3 h puis 8 h
     après l'essai précédent (`domain/inbound-retry.ts`, `nextAutoRetry`, 5 essais au plus, `InboundEmail.autoRetries`,
     migration `inbound_auto_retries`) : `InboundEmailService.retryAllopark` (même verrou `analysedAt` que la relance,
     3 mails par passage, un nouveau seulement dans les 10 premières secondes, passage arrêté dès qu'Allopark demande une
     vérification ou refuse Plazo ; réservation créée ou modification appliquée
     avec leurs notifications ; tracé `inbound.reanalysed` avec `auto: true`, sans membre de l'équipe ; `rerun` partagé avec
     la relance manuelle), appelé par `POST /public/inbound/retry` (même `X-Inbound-Secret` que les mails) que la minuterie
     du relais `email-worker/` appelle toutes les 10 minutes (`[triggers] crons`, `scheduled()`, `PLAZO_RETRY_URL`) : rien à
     régler ailleurs. Boîte de réception : sous « Page Allopark : … », « Nouvel essai automatique vers 07:10 (2 sur 5) »
     (`autoRetries`, `autoRetryAt` de la vue), puis « Plazo a réessayé 5 fois sans trouver la réservation : ouvrez la page
     Allopark ou relancez l'analyse. ».
     **C puis A « Relier sa boîte mail » (14/10/2026, « propose un [outil] permettant de configurer sa boîte mail pour y ajouter
     une redirection vers l'adresse mail du parking » → maquettes https://claude.ai/artifact/6WPQwd9sn5YHUUNCReZzog, choix « C puis
     A »)** : **C** : le bloc Mails entrants (`InboundEmailCard`) propose d'abord de donner l'adresse Plazo à chaque comparateur
     (adresse de notification de son espace partenaire), une ligne par comparateur (`InboundSettings.comparators`,
     `domain/inbound-comparators.ts` : dernier mail reçu, son état, et comment il arrive : « Directement », « Par votre
     messagerie », « Transféré à la main », « Reçu » (avant le 14/10), « À régler »), « Comment faire » (étapes génériques et
     message prêt à copier pour le comparateur ; les écrans de chaque espace partenaire restent à vérifier avec le client n°1),
     puis « Relier ma boîte mail » pour qui ne le peut pas. `InboundEmail.delivery` (`direct` · `forwarded` · `manual`, migration
     `inbound_delivery`, `domain/inbound-delivery.ts`) : `forwarded` quand une règle de messagerie l'a envoyé (en-têtes
     `X-Forwarded-To/For` de Gmail, `X-MS-Exchange-Inbox-Rules-Loop`, `Resent-*`, `Auto-Submitted: auto-forwarded` : `InboundItem.AutoForwarded`
     lu par `parseRawEmail`) ou que l'adresse Plazo n'est que dans l'enveloppe, `direct` quand elle est dans To/Cc et que
     l'expéditeur est un comparateur, `manual` sinon. **A** : l'assistant (`InboundSetupWizard`) tient sur une page : messagerie
     détectée (`InboundSettings.mailProvider` : Gmail quand Gmail a demandé à transférer, sinon le domaine ou les MX de l'adresse du
     membre (`MailProviderService`, cache d'un jour, 1,5 s au plus, jamais un domaine d'exemple ; en consultation, celle des
     gérants), pastille « Gmail, détecté d'après … » et « Changer »), réglages en blocs cochés par ce que Plazo voit (`progress` :
     code Gmail, mail d'un comparateur arrivé seul, réservation créée), boutons « Ouvrir Gmail · Transfert / Filtres » vers
     `#settings/fwdandpop` et `#settings/filters`, « Ouvrir Outlook » (outlook.live.com et/ou outlook.office.com : les règles
     n'ont pas d'adresse propre), note Google Workspace pour un domaine propre, panneau « Ce que Plazo voit » en direct (5 s) avec
     les derniers mails ; l'aperçu simplifié des écrans de G-B est retiré. **Mails écartés** : un mail envoyé par une règle, d'un
     expéditeur qui n'est pas un comparateur et sans mot de réservation (`looksLikeBooking`) n'est ni lu par Claude ni gardé :
     statut `ignored` sans expéditeur, objet ni texte, jamais listé, effacé à 7 jours ; `unexpected` en compte 7 jours et l'alerte
     « Plazo reçoit aussi vos autres mails » s'affiche dans le bloc et l'assistant (« Désactiver le transfert » pour Gmail).
     **« Analyser sans passer par Claude » (16/10/2026, « trouve un moyen d'analyser sans passer par claude. faire du scrapping par
     type de mail par exemple » ; le matin même le crédit Anthropic était épuisé, « Your credit balance is too low », et chaque
     modification Allopark attendait Claude)** : chaque mail est d'abord classé par des règles fixes par comparateur et type de
     mail (`domain/inbound-kind.ts`, `classifyMail` → `{ provider, kind: booking · change · cancellation · other · unknown,
     reference, rule, sure }`, `rule` dans les journaux), sur le seul message du comparateur (`comparatorMessageOf` : sous l'en-tête
     d'un transfert à la main, « Message transféré » / « De : … Objet : » / « Début du message réexpédié », le mot de celui qui
     transfère à part ; une réponse coupée à sa citation « Le … a écrit : ») ; une annulation l'emporte sur une modification, une
     modification sur une réservation, et le mot de celui qui transfère ne peut que rendre la lecture plus prudente (relecture :
     une demande écrite au-dessus, « je souhaite annuler », « merci de décaler le retour », ou l'objet d'un message qui en
     transfère un autre, « Annulation… » au-dessus de la confirmation, en fait un autre mail `….note` laissé « À traiter »). Table :
     Allopark (référence `AL-…`) : annulation ou remboursement (`isAlloparkCancellation`) ; **modification sûre** = objet ou titre
     « Modification de votre réservation AL-… » et corps du modèle d'Allopark (ligne « AL-… | Parking », « … est confirmée »,
     coupon, « Réservation N° AL-… » ou lien « Consulter ma réservation » de cette référence : le corps d'une modification est mot
     pour mot celui d'une confirmation) ; modification par ses seuls mots (`allopark.change-wording`) ; **réservation sûre** =
     « Confirmation de votre réservation AL-… » et le même corps ; un autre mail Allopark avec référence = réservation à confirmer
     (`allopark.reference`, comme avant) ; Onepark, Parclick, ParkMundo : annulations et modifications par les mêmes mots
     (`TEXT_CANCELLATION`, `TEXT_CHANGE`, `cancellationIn`, `changeIn`, `SUBJECT_CANCELLATION_STRICT` dans `importers/common.ts` ;
     jamais appliquées, sauf l'avis d'annulation propre à Onepark depuis le 25/10/2026, voir plus haut : une annulation Onepark qui garde son tableau n'est plus importée), réservation = mise en page de leur
     lecteur ; une réponse (« Re: », « RE : », « AW: », « SV: ») à propos d'un comparateur = autre mail ; le reste (autre
     comparateur, site du parking, client) = inconnu. Traitement (`InboundEmailService.analyse`) : annulation, autre mail,
     modification hors Allopark → « À traiter » avec leur genre, sans Claude ni page ; modification Allopark sûre → page de la
     réservation puis `applyImportChange` / `createFromImport` sans confirmation de Claude ; modification par ses seuls mots →
     Claude la confirme s'il répond, sinon les règles décident avec deux garde-fous (aucune réservation créée pour une référence
     inconnue : « À traiter » pré-rempli, `missing: ['confidence']` ; une page sans différence reste « À traiter », jamais un
     doublon muet) ; réservation sûre → lecteur (même sans le mot « Allopark » dans le texte, `parseBookingEmail`) puis page,
     importée sans relecture de Claude (la page est celle de la référence que nomme le modèle et `parseAlloparkPage` refuse
     une page qui ne la nomme pas) ; Claude ne complète plus que les champs manquants d'une réservation connue d'Onepark,
     Parclick ou ParkMundo (jamais d'Allopark : son mail n'en dit pas plus que sa page) et lit seul les mails inconnus. La
     lecture des règles est gardée comme celle de Claude (`InboundEmail.reading` avec `source: 'rules'`, `rule`, résumé sans
     donnée personnelle « Modification Allopark de la réservation AL-… » ; sans migration) ; boîte de réception : « Reconnu par
     Plazo : Modification · Allopark » (sans confiance) au lieu de « Lu par Claude », pastille du genre inchangée. **Panne de
     Claude** : `EmailReadingService.read` rend `answered` · `declined` (refus, réponse coupée ou mal formée) · `outage` (cause
     `credit` : 400 « credit balance », 402, `billing_error` ; `auth` : 401, 403 ; `rate_limit` : 429 ; `overloaded` : 529, 5xx ;
     `timeout`, `network`, `other` ; `outageCauseOf` dans `domain/email-reading.ts`) · `unavailable` (sans clé) ; une ligne de
     journal sans le mail (erreur la première fois, puis avertissement ; plus de « Anthropic answered undefined »), dernier appel
     gardé par instance (`lastCall`). Un mail qui n'attend que Claude garde `reading.outage { cause, at }` (vue `readingOutage` :
     « Claude n'a pas pu lire ce mail (crédit Anthropic épuisé) : Plazo le relira dès que la lecture fonctionne de nouveau. »,
     seulement tant que Plazo le relira : « À traiter » et reçu depuis moins de 7 jours ; toast de « Relancer l'analyse » avec
     la cause, jamais « n'est toujours pas reconnu », ni pour un mail reconnu d'un autre genre : « mail reconnu (Annulation),
     rien n'est créé de lui-même », « modification Allopark reconnue, mais la page de la réservation n'a pas pu être lue : rien
     n'a changé ») ; `POST /public/inbound/retry` le relit dès que Claude répond (`retryReading` : reçu depuis moins de 7 jours,
     pour un crédit épuisé tout un week-end, 5 min après son dernier essai, le moins récemment essayé d'abord, 3 par passage,
     verrou `analysedAt`, jamais un mail rattaché ni un mail dont l'équipe a saisi la réservation entre-temps (`typedByHand`,
     et pour toute relecture automatique, d'après ce qu'elle vient de lire : `AnalysisInput.typedSince` → « À traiter »),
     passage arrêté au premier mail que Claude ne lit toujours pas, rien sans clé) ; tableau de bord (web et Plazo Pro) :
     service « Import » « À voir » « Lecture par Claude en panne : crédit Anthropic épuisé » quand un mail qui avait besoin de
     Claude n'a pu être lu dans l'heure (`services.reading { configured, outage }`). Rattrapage : les mails
     restés « À traiter » avant les règles (non reconnus ou lecture incertaine, sans lecture, changement ni page non lue, 7 jours)
     que les règles connaissent sont relus par le même relais (`analyseWaitingForRules`, compté dans `autoRetries`, réponse
     `rules`). Tests : `inbound-kind.test.ts` (table des règles, chaque type de mail, transferts Gmail / Apple Mail / Outlook,
     réponses), `inbound-rules.test.ts` (Claude absent, crédit épuisé ou répondant : mêmes résultats sans l'appeler pour les mails
     connus ; panne, relecture, rattrapage). Restent inconnus : les vrais modèles d'annulation d'Allopark et de modification ou
     d'annulation d'Onepark, Parclick et ParkMundo (lus par leurs mots, jamais appliqués), Allopark en néerlandais ou en anglais.
     **Relecture des mails déjà traités (16/10/2026, « relie les mail deja traité »)** : en dernier, le relais (`POST
     /public/inbound/retry`, `reread`, `InboundEmailService.rereadWithRules`) relit une fois avec les règles les mails de 30
     jours, sans réservation, « À traiter » ou traités (jamais archivés), d'un loueur actif, que `classifyMail` lit comme une
     réservation d'un modèle connu ou une modification Allopark (jamais une annulation, même lue par Claude, ni un mail dont un autre mail du loueur annule la référence `AL-…` / `PM…` sur 90 jours, `cancelledReferences`) ; repère sans
     migration : lecture qui n'est pas celle des règles et pas encore de trace `inbound.reread` (écrite à la prise, une fois
     par mail ; pas une date, pour reprendre aussi un mail que l'équipe a relancé avec l'ancien code avant le déploiement) ; les mails d'une autre relecture lui restent ; réservation créée ou mail rattaché à la réservation
     existante, modification appliquée ou « À faire à la main », un mail traité qui ne s'importe pas garde son état ; jamais
     une réservation du même voyageur saisie à la main, avant la réception du mail comme après (`typedSince` depuis toujours) ni un séjour terminé créé (`linkOnlyIfOverAt` : rattaché, sinon
     `missing` `stay_over`) ; trois par passage, les plus récents d'abord. Formules resserrées (`importers/common.ts`, `saidIn` :
     mots de condition avant, « gratuite » / « possible » après, question) : « Pour toute annulation de votre réservation… »,
     « Toute réservation annulée… », « Si vous avez annulé », « Free cancellation… » (mots de condition dans les six mots avant, un deux-points ouvrant la nouvelle : « Aucune action n'est requise : votre réservation a été annulée » reste une annulation) ne font plus d'une confirmation une
     annulation ou une modification ; tests `inbound-reread.test.ts`, `inbound-kind.test.ts` (`confirmation-conditions.txt`).
   - **ParkMundo, service voiturier (25/11/2026, confirmation `PM…` d'Aéroport Parking Lyon collée par Joanny)** : la partie texte
     écrit « Numéro d&apos;immatriculation » (entité gardée) : la plaque n'était pas lue ; `parkmundo.ts` lit les apostrophes en
     entité, retire le 0 gardé après l'indicatif (« +330612… » → « +33612… ») et reconnaît le service vendu sous le nom du parking
     (« Voiturier - Extérieur ») : `ParsedBooking.handover` `valet`, que `createFromImport` enregistre (réservation voiturier :
     courses au terminal, message de la veille des voituriers, jamais dans les listes de la navette). Premier import en voiturier ;
     une modification n'y touche pas. Fixture `parkmundo-confirmation-valet.txt`, tests `import-comparators.test.ts`, `valet.test.ts`.
     **Modifications ParkMundo appliquées (25/11/2026, les deux mails « Modification - PM8645081277 - ParkMundo » restés « Non
     reconnu » en production, aucune réservation créée)** : l'objet « Modification - PM… » sur le corps entier d'une confirmation
     (`isParkMundoChange`, règle `parkmundo.modification` ; ses seuls mots : `parkmundo.change`, rien d'appliqué) est appliqué comme
     une modification Onepark (`oneparkChange(…, 'ParkMundo')` → `applyEmailChange` : réservation du numéro, sinon celle saisie sans
     lui, sinon créée ; source `parkmundo_change`) ; les mails en attente de 7 jours sont relus seuls (`rereadWithNewRules`) ; un avis plus ancien qu'un avis déjà appliqué à la réservation n'y est que rattaché (`newerChangeApplied` : deux avis relus dans le désordre remettaient l'ancien retour). Test
     `inbound-rules.test.ts`.
     Workflow « Corriger une réservation importée » (`reservation-fix.yml`, `.github/scripts/reservation_fix.py`, à la main, aperçu
     par défaut) : en consultation d'administrateur, pose la plaque (jamais à la place d'une autre) et la prise en charge d'une
     réservation retrouvée par son numéro de comparateur, ou relance l'analyse de son mail resté « À traiter » ; aucun nom dans le résumé.
   - **Surveillance des mails entrants (09/11/2026, « faut un job qui parcourt les mails en continu pour voir si tout est ok »,
     choix « Relire avec les règles du jour · Alerte aux gérants · Rapport pour la plateforme »)** : **relecture** : à chaque passage
     du relais (`POST /public/inbound/retry`, réponse `newRules`), un mail « À traiter » des 7 derniers jours lu par les règles dont
     la règle d'aujourd'hui n'est plus celle enregistrée (`reading.rule` ≠ `classifyMail(…).rule`, la nouvelle connue) est relu
     seul (`InboundEmailService.rereadWithNewRules`, compté dans `autoRetries`, 5 au plus) : plus besoin de « Relancer l'analyse »
     après une correction ; **alerte** : toutes les 15 minutes (passage de `remind-tomorrow`, `inbound` dans sa réponse,
     `InboundWatchService`), un mail d'un comparateur encore « À traiter » 2 h après sa réception (48 h au plus) donne un push
     « Mail à vérifier depuis plus de 2 h » (« 3 mails… · et 2 autres », audience `inbox`, `event: 'stale'`) par loueur, une fois par
     mail (`InboundEmail.staleAlertedAt`), jamais de 22:00 à 07:00 (ceux de la nuit à 07:00) ; **rapport** : chaque matin dès 07:00
     (jusqu'à midi, heure de Paris), un mail aux administrateurs de `PLATFORM_ADMIN_EMAILS` (`inboundReportEmail` de
     `domain/inbound-watch.ts`) : par loueur réel les mails reçus en 24 h, importés et à vérifier, puis la liste des mails à vérifier
     (heure, loueur, objet, expéditeur, état, lecture et règle), « tout est en ordre » sinon ; une fois par jour (table
     `inbound_watch_reports`, réservée avant l'envoi, libérée si l'envoi échoue) ; migration `inbound_watch`. Test `inbound-watch.test.ts`.
   - **Formulaire du site du parking (01/11/2026, « apprends ça aussi »)** : le mail que le site du loueur envoie pour une
     réservation faite chez lui (« Envoyé depuis Safe Parking Lyon Aéroport » ; une étiquette par ligne et sa valeur dessous, ou
     « Étiquette : valeur » : Nom, E-mail, Date et heure d'arrivée « 10/11 à 18h30 », Date et heure de départ, Plaque
     d'immatriculation, Services) est lu sans Claude (`domain/importers/website-form.ts`, `isWebsiteForm` : les deux « Date et
     heure » et « Envoyé depuis » ; `parseWebsiteForm` ; apostrophe `&#039;` d'un formulaire WordPress comprise) quand les règles
     ne connaissent pas le mail : date sans année = la prochaine, jamais plus de 60 jours en arrière (`websiteDateTime`, fuseau du
     parking) ; réservation créée au canal `website` (`ParsedBooking.channel`, `channelDetail` nul, aucune commission), sans
     téléphone quand l'e-mail est donné (`missingForImport`, `customerPhone` `''` à saisir), un service autre que « Parking » en
     note (« Service demandé sur le site : Voiturier ») ; « Site du parking » n'est jamais listé avec les comparateurs. Tests
     `website-form.test.ts`, `inbound-rules.test.ts`.
   - **Pièces jointes lues à la réception (08/11/2026, « pour Parclick le nom du client, il y a une pièce jointe à analyser »,
     « les pièces devraient être récupérées lors du transfert », « non pas par Claude, Cloudflare doit envoyer le fichier à
     Plazo »)** : le relais `email-worker/` poste déjà le mail brut entier, pièces jointes comprises (coupé à 4 Mo) ; `parseRawEmail`
     lit désormais leur texte (`domain/inbound-attachments.ts`, `attachmentsText` : PDF par `unpdf` ligne par ligne, 5 pages, reconnu
     à ses premiers octets `%PDF` ; mail joint `.eml` (De, Objet, corps) ; texte et HTML ; 4 fichiers, 3 Mo chacun, 8 000 caractères,
     5 s au plus ; images ignorées ; rien ne fait échouer la réception) dans `InboundItem.AttachmentsText`, ajouté après le corps sous
     « Pièce jointe : bon.pdf » (`withAttachments`, la place des pièces jointes gardée dans les 20 000 caractères) : les règles des
     comparateurs (le nom et le téléphone d'un bon Parclick), Claude et la boîte de réception le lisent ; le classement
     (`classifyMail`) ne lit que le corps (`withoutAttachments` : les conditions d'un bon, « annulation gratuite… », ne font jamais
     d'une confirmation une annulation), sauf si le corps ne nomme aucun comparateur (mail transféré en pièce jointe). La suite
     `inbound-attachments` tourne à part avec `node --experimental-vm-modules` (`npm run test:pdf`, enchaîné par `npm test`) : le
     PDF.js d'`unpdf` est un module ESM, et l'option sur toute la suite faisait manquer de mémoire la CI. Test
     `inbound-attachments.test.ts`. Pas encore : un vrai bon Parclick pour vérifier ses étiquettes.
   - **Site du parking, niveau 2 « l'extension WordPress Plazo » (19/11/2026, « comment connecter un site wordpress en temps réel
     à Plazo pro », maquettes https://claude.ai/artifact/Q1jDdmhm1px9MHr1Q4ttd2, « 2 et 3 », « 1 oui, 2 oui » : paiement au parking
     pour le 2, reversé entier pour le 3 ; le 3 reste à faire)** : carte « Site du parking » de Parking › Réglages
     (`WebsiteIntegrationCard`, `#site`, gérants ; lecture seule en démo) : « Créer la clé » (montrée une seule fois, « Copier la clé »),
     « Nouvelle clé » (l'ancienne s'arrête), « Retirer la clé », « Télécharger l'extension (v1.0.0) », état Relié · Clé créée, en attente
     du site · Pas encore relié, « site · dernière réservation reçue le … ». Table `website_integrations` (migration `website_integration` :
     une par loueur, `keyHash` sha256, `keyPrefix`, `lastUsedAt`, `lastBookingAt`, `siteHost`) ; `domain/website-integration.ts`
     (`newSiteKey` « plz_site_… », `readSiteBooking`) ; `WebsiteIntegrationService`. Routes : `GET|DELETE /internal/website-integration`,
     `POST …/key` (`parking:manage`, `RefuseInDemo`) ; pour l'extension, en-tête `X-Plazo-Site-Key` (et `X-Plazo-Site-Url`) :
     `GET /public/site/status`, `GET /public/site/quote?arrivalAt=&returnAt=` (heures locales du parking ; places et prix de la grille,
     sans frais de nuit : `available`, `reason` full · no_price, `fullNights`, `days`, `priceCents`), `POST /public/site/bookings`
     (prénom, nom, téléphone, e-mail, plaque, vol retour, passagers, message → `createFromImport(…, { by: 'website_plugin',
     refuseFull: true })` : canal `website`, sans commission, à payer au parking, doublon renvoyé avec sa référence, 409 `full`) ;
     401 `invalid_site_key`, 403 `operator_inactive` ; limites par clé (`siteQuoteLimiter` 600 / 15 min, `siteBookingLimiter` 60 / h).
     L'extension : `wordpress-plugin/plazo/` (PHP : Réglages › Plazo avec la clé et la couleur des boutons, code court
     `[plazo_reservation]`, appels à Plazo depuis le serveur WordPress par `admin-ajax`, la clé jamais dans le navigateur, nonce et
     champ piège ; `assets/plazo.js`, `plazo.css`, `readme.txt`), copiée dans `backend/src/wordpress/plugin-files.generated.ts` par
     `node backend/tools/sync-wordpress-plugin.mjs` (à relancer après chaque changement de l'extension ; vérifié par le test) et servie
     en zip par `GET /public/site/wordpress-plugin.zip` (`WordpressPluginService`, `buildZip`). Tests `website-integration.test.ts`,
     `WebsiteIntegrationCard.test.tsx`. Pas encore essayée dans un vrai WordPress.
   - **Site du parking, niveau 3 « La réservation Plazo dans le site » (19/11/2026, mêmes maquettes, « reversé entier »)** : carte
     « Réservation Plazo dans votre site » de Parking › Réglages (`BookingPageCard`, `#page-reservation`, gérants ; lecture seule en
     démo) : adresse `plazo.fr/r/<slug>` (proposée d'après la fiche, lettres, chiffres et tirets, `plazo` `pro` `api`… réservés),
     couleur des boutons, « Ouvrir la page de réservation » (fiche en ligne exigée), puis le code à coller
     `<script src="…/r/embed.js" data-plazo="<slug>" async>` et le lien direct. `Operator.bookingPageSlug` (unique) /
     `bookingPageAccent` / `bookingPageEnabledAt`, `Reservation.viaBookingPage` (migration `booking_page`, CHECK : canal `plazo`
     seulement) ; `domain/booking-page.ts`, `BookingPageService` ; `GET|PUT /internal/booking-page` (`parking:manage`, PUT
     `RefuseInDemo` ; 400 `slug` invalid · reserved · taken, `accent` invalid, `enabled` listing_offline), `GET
     /public/booking-pages/:slug` (404 éteinte, fiche hors ligne, loueur inactif). Une réservation de la page est une réservation
     Plazo ordinaire (place tenue, paiement Stripe, confirmation, annulation, reversement) avec `bookingPage` dans
     `POST /public/bookings` : seulement la page du loueur de la fiche, allumée (409 `booking_page_unavailable`), sans commission
     (`PaymentService.splitWhole`, services compris) ; le retour de Stripe porte la clé (`?cle=`), le navigateur n'ayant pas de
     cookie de plazo.fr dans le cadre. Site : page `/r/[slug]` (`BookingPageModule` : dates, prix de la fiche, informations,
     puis « Payer » qui ouvre Stripe dans toute la fenêtre, `target="_top"` ; actions `lib/booking-page-actions.ts`, sans cookie ;
     sa hauteur envoyée au site par `postMessage`), sans l'en-tête ni le pied de page des voyageurs (`BOOKING_PAGE_PREFIX`), seule
     page qui accepte d'être affichée dans un autre site (`frame-ancestors https:`, `noindex`) ; `public/r/embed.js` pose le cadre et
     suit sa hauteur. Tests `payments.test.ts` (« Ma page de réservation »), `booking-page-actions.test.ts`, `BookingPageCard.test.tsx`.
     Pas encore : le canal affiché « Site du parking » sur la fiche et dans les chiffres (la réservation reste « Plazo », commission 0),
     les sièges auto, les services et le vol aller dans le module, Plazo Pro.
     **Widget en trois étapes, direction B (26/11/2026, « y'a mieux à faire pour le widget de résa », maquettes
     https://claude.ai/artifact/VQ2Drk4uJi7GA8Tgj2nrsd, « B »)** : `BookingPageModule` (page `/r/<slug>` et bloc « Réserver » du site du
     parking) passe en étapes 1 Dates · 2 Vous · 3 Paiement (`bp-steps`) : un calendrier d'un mois (‹ ›, du mois en cours à 12 mois,
     lundi d'abord ; `lib/booking-calendar.ts` : `monthGrid`, `pick` (premier toucher = dépôt, second = retour, un jour d'avant
     recommence), `selectable` (jours passés, dépôt sur une nuit complète, retour qui traverse une nuit complète barrés)) ; heures en
     pastilles (06:00 · 08:00 · 10:00 · 14:00, 12:00 · 18:00 · 21:00 · 23:00) et « Autre heure » à la demi-heure ; le prix lu seul dès les
     deux jours choisis (250 ms après un changement) et gardé dans une barre sombre « 12 déc. → 20 déc. · 8 jours · 72,00 € ·
     Continuer » ; l'étape 2 rappelle le séjour (« Modifier »), passagers en − + ; « Continuer vers le paiement » puis l'étape 3 (Stripe
     dans toute la fenêtre, comme avant). Nuits complètes : `GET /public/booking-pages/:slug/nights?month=AAAA-MM` → `{ month, today,
     full }` (`BookingPageService.fullNights`, du mois en cours à 13 mois, 400 `month` invalid, 404 comme la page ; seulement complet ou
     non, ce que la recherche dit déjà), action `nightsOnBookingPage` (rien de barré si Plazo ne répond pas). Textes dans les neuf
     langues. Tests `payments.test.ts` (« calendrier de la page »), `booking-calendar.test.ts`, `BookingPageModule.test.tsx`. **Plus compact (02/12/2026, « ça prend trop de place »)** : sur une carte large (`@container`, dès `@2xl`), le calendrier à gauche et les heures l'une sous l'autre à droite (`bp-dates`), cases de 36 px, marges réduites ; la barre du bas n'affiche le prix qu'une fois les dates choisies (plus de « — »).
   - **Site dédié du parking, en blocs, étape 1 (22/11/2026, « pouvoir créer une site dédié au parking », « le plus modulaire
     possible », « le site est en supplément », maquettes https://claude.ai/artifact/96WZPaPofiyzbePTDDzpxD)** : chaque parking a son
     site `plazo.fr/s/<slug>` (l'adresse et la couleur sont celles de sa page de réservation, `Operator.bookingPageSlug/Accent`),
     fait de blocs que le gérant range, allume, éteint et retitre : blocs « Plazo » remplis seuls (`booking` toujours affiché,
     `highlights`, `steps`, `pricing`, `photos`, `access`, `services`, `conditions`, `faq`, `contact`) et blocs libres `text` (6 au
     plus, 1 200 caractères) ; `domain/operator-site.ts` (`PLAZO_BLOCK_KINDS`, `readBlocks`, `blocksOf` : un genre ajouté plus tard
     revient éteint en fin de liste, `sitePreviewKey`), table `operator_sites` (migration `operator_site` : `blocks` JSON,
     `addonRequestedAt`, `addonAt`, `publishedAt`, CHECK en ligne ⇒ option). **Option payante** : `SITE_ADDON_PRICE_CENTS` 29 € HT
     par mois (à confirmer par Joanny), demandée par le gérant, activée par la plateforme ; rien n'est facturé en ligne.
     `OperatorSiteService` : `GET|PUT /internal/site` (`parking:manage`, PUT `RefuseInDemo` ; 400 `blocks` invalid · invalid_kind ·
     duplicate · booking_required · text_required · text_too_long · too_many_texts, `slug` invalid · reserved · taken, `published`
     addon_required · listing_offline ; publier ouvre aussi la page de réservation, dont le bloc « Réserver » se sert : payé en
     ligne, reversé en entier), `POST /internal/site/request` (ligne « À traiter » `site_requested` de la plateforme),
     `GET|PUT /internal/platform/operators/:id/site` `{ active }` (éteindre retire le site, les blocs restent),
     `GET /public/sites/:slug` (404 hors ligne, sauf avec `?apercu=<clé>` du gérant). Site : page `/s/[slug]`
     (`components/parking-site/` : `ParkingSite`, un composant par bloc dans `blocks.tsx`, registre `BLOCKS` ; menu tiré des blocs,
     en-tête et pied de page propres au parking, « Réservation par Plazo » au pied ; `BookingPageModule embedded` ; indexée, sauf
     aperçu et démo ; textes `parkingSite` dans les neuf langues). Espace pro : Gérant › Sur Plazo › « Mon site » (`/plazo/site`,
     `SitePage` : blocs avec ↑ ↓, interrupteur, titre, « + Ajouter un texte », adresse, couleur, « Voir l'aperçu », encart de
     l'option, « Mettre mon site en ligne ») ; Plateforme › loueur : `OperatorSiteCard`. Tests `operator-site.test.ts`,
     `ParkingSite.test.tsx`, `SitePage.test.tsx`. Pas encore : variantes de présentation par bloc, blocs image / bouton / annonce,
     plusieurs pages, logo du parking, `nom.plazo.fr` ou le nom de domaine du parking, paiement de l'option par Stripe, Plazo Pro.
   - **Site vitrine à plusieurs pages, choix B (24/11/2026, « je veux pouvoir faire des sites comme celui-ci » d'après le site
     d'un parking de Marseille, maquettes https://claude.ai/artifact/CjywM2iy1w8shz95Z1hPhB, « B, note tapée par le gérant, photo
     choisie exprès »)** : `OperatorSite.theme` (`simple` · `showcase`), `accent2`, `heroPhotoKey`, `showLogo`, `ratingTenths` /
     `ratingCount`, `pages` (migration `operator_site_showcase`, CHECK) ; `domain/operator-site.ts` : `readTheme`, `readRating`
     (« 4,8 » et un nombre d'avis, tapés par le gérant, jamais lus chez Google), `siteDestinations` (l'aéroport `aeroport`, puis
     chaque desserte de la navette, nom de page tiré de son nom), `FIXED_SITE_PAGES` (`questions`, `contact`, `mentions-legales`),
     deux blocs de plus `destinations` (« Vos départs », une carte par destination) et `cta` (« Bande d'appel »), éteints d'office
     (aucun site existant ne change seul). `PUT /internal/site` accepte `theme`, `accent2` (nul = retirée), `showLogo`, `rating`
     `{ value, count }` (nul = retirée), `pages` (400 `theme` · `accent2` · `rating` · `ratingCount` invalid) ;
     `POST|DELETE /internal/site/hero-photo` (octets bruts, 3 Mo, `RefuseInDemo`, tracés `site.hero_photo_set|removed`) ;
     `GET /public/sites/:slug/hero/:file` et `…/logo` (le logo du parking seulement si le site l'affiche ; `cross-origin`) ;
     `GET /public/sites/:slug` rend `theme`, `accent2`, `accent2Ink`, `heroPhotoUrl`, `logoUrl`, `rating`, `destinations`, `pages`,
     `legal` (raison sociale, adresse, SIRET, TVA des « Informations de facturation ») ; `GET /public/site-domains/:host` rend aussi
     `pages`. Site : style **Vitrine** de `ParkingSite` (barre de contact, bandeau avec la photo, la note Google, la réservation à
     cheval sur le bandeau dans la deuxième couleur, bandes « Vos départs » et d'appel, pied de page en couleur) ; pages
     `/s/<slug>/<page>` (`app/[lang]/s/[slug]/[page]`, `lib/parking-site.ts` : `pageOf`, `sitePath`, `PAGE_BLOCKS` ;
     `lib/parking-site-load.ts`) : « Parking proche de <destination> » (consignes de la desserte, réservation, déroulement, tarifs,
     questions, contact), Questions (balisée `FAQPage`), Contact, Mentions légales (non indexée) ; menu en pages (rangée défilante
     sur téléphone) ; sur le nom de domaine du parking, `proxy.ts` sert `/<page>` (`siteOfHost`), tout autre chemin part toujours
     vers plazo.fr ; textes dans les neuf langues. Espace pro : carte « Présentation » de « Mon site » (`LookSection` : Sobre ·
     Vitrine, deuxième couleur, photo du bandeau envoyée tout de suite, logo, note Google, « Plusieurs pages »). Tests
     `operator-site.test.ts`, `ParkingSite.test.tsx`, `proxy.test.ts`, `SitePage.test.tsx`. Pas encore : un texte propre à chaque
     page de départ (le déroulement dit toujours « terminal »), la reprise d'un site existant (C), les pages dans le plan du site,
     Plazo Pro.
   - **Six modèles de site (24/11/2026, « propose plusieurs model de sites » → « ok », maquettes
     https://claude.ai/artifact/V7nFxazrt1xGtk8u7xGoCB)** : `OperatorSite.theme` accepte aussi `night` · `postcard` · `home` ·
     `express` (`SITE_THEMES`, migration `operator_site_models`, CHECK) ; « Mon site » › Présentation : Sobre · Affiche (le
     style « Vitrine », `showcase`) · Nuit · Carte postale · Maison · Express, une phrase par style (`themeHints`). Site
     (`ParkingSite`, `isRich` de `lib/parking-site.ts` : tout sauf Sobre a les bandes et la réservation remontée sous le
     titre) : **Nuit** fond sombre (les jetons de couleur `--color-*` redéfinis sur la racine du site, `TOKENS` : tous les
     blocs et la réservation suivent ; les bandes prennent un ton de nuit, pas la deuxième couleur), photo assombrie
     derrière le titre ; **Carte postale** la photo du bandeau sur tout le premier écran, titre au pied, réservation à
     cheval ; **Maison** tons chauds, téléphone en bouton sous le titre, photo du bandeau à côté ; **Express** fond blanc,
     premier prix de la grille en très gros (« dès 34,00 € 3 jours », page d'accueil seulement), arguments et note en
     pastilles, sans photo. Tests `operator-site.test.ts`, `ParkingSite.test.tsx`, `SitePage.test.tsx`. **Photo de l'équipe
     (24/11/2026, « ajoute la photo de l'équipe pour Maison »)** : `OperatorSite.teamPhotoKey` (migration
     `operator_site_team_photo`), `POST|DELETE /internal/site/team-photo` et `GET /public/sites/:slug/team/:file` (mêmes
     règles que la photo du bandeau : `setPhoto` / `removePhoto` / `photo` par genre `hero` · `team`, tracés
     `site.team_photo_set|removed`), `teamPhotoUrl` des vues ; champ « Photo de l'équipe » de la carte Présentation,
     montré avec le style Maison seulement (`PhotoField`) ; à côté du titre de Maison, sinon la photo du bandeau.
     Pas encore : des titres sans empattement pour Express, Plazo Pro.
   - **Nom du parking en entier dans l'en-tête (26/11/2026, « le nom est tronqué » : « Aér… » à côté du menu)** : le nom passe sur deux
     lignes au plus (`line-clamp-2`, `site-name`) au lieu d'être coupé ; dès `lg` il garde jusqu'à 45 % de la ligne et le menu prend le
     reste sur une ligne, une entrée qui n'y tient pas passe hors de vue au lieu d'écraser le nom (pages toujours dans le pied de page).
     Test `ParkingSite.test.tsx`.
   - **Icône de l'onglet = logo du parking (25/11/2026, « le favicon prend le logo du client »)** : le site du parking (`/s/<slug>`, ses
     pages et son nom de domaine) prend le logo du parking (Parking › Réglages) comme icône de l'onglet, que le site affiche le logo
     ou non : `iconUrl` des vues publiques (`/api/public/sites/<slug>/icon?v=`), posé en `icons` par `generateMetadata` ;
     `GET /public/sites/:slug/icon` (`OperatorSiteService.icon`) sert le logo, sinon 302 vers l'icône de Plazo ; sur le nom de
     domaine du parking, `proxy.ts` renvoie `/favicon.ico` vers ce logo (`parkingIcon`, `/favicon.ico` ajouté au `matcher`).
     Tests `operator-site.test.ts`, `proxy.test.ts`. **Le logo l'emporte enfin (26/11/2026, « le favicon n'est toujours pas le bon »)** :
     l'icône de Plazo était déclarée par les fichiers `app/favicon.ico`, `icon.svg` et `apple-icon.png`, que Next met en tête de chaque page,
     avant l'icône propre à la page ; ils passent dans `site/public/` et sont déclarés par `icons` du layout racine, que les pages du site
     du parking (et de Plazo Pro) remplacent.
   - **Modèles « Parc » et « Voiturier », page Tarifs, formulaire de contact et barre fixe (24/11/2026, d'après aerpark.fr et
     onevalet.fr, maquettes https://claude.ai/artifact/V16Pp5k24hsKcQxrjQMoc8, « tout »)** : `SITE_THEMES` + `park` · `valet`
     (migration `site_park_valet`, CHECK) ; **Parc** : barre de contact bleu nuit (`--ps-dark`), « Ma réservation » à côté de
     « Réserver », titre en capitales sur la photo, réservation à cheval, trois étapes numérotées (`parkSteps`) et atouts cochés
     (`site-strengths`, tuiles de `trustTiles`), pied de page sombre ; **Voiturier** : titre et photo côte à côte avec le point de
     rendez-vous posé dessus, parcours en quatre temps (`valetSteps`). Pour tous les styles sauf Sobre (`isRich`) : tarifs en
     trois cartes 3 jours · 1 semaine · 2 semaines avec le prix par jour (`priceCards`, sinon trois lignes de la grille) et la
     grille repliée « Voir toute la grille » ; formulaire de contact dans le bloc Contact (`SiteContactForm`, `siteContactAction`
     lié au site et à sa clé d'aperçu) ; barre fixe sur téléphone Appeler · Itinéraire · Écrire · Réserver (`StickyBar`). Page
     `tarifs` dans `FIXED_SITE_PAGES` (avant Questions ; tarifs, réservation, services, conditions). `POST /public/sites/:slug/contact`
     (`SiteContactDto` = `ContactDto` + `phone` ; `contactLimiter` ; site en ligne ou `?apercu=` ; champ piège) →
     `WhatsappInboxService.siteWrite` : conversation `site:<sha256 de l'e-mail>` (jamais celle du numéro tapé), message
     `channel: 'site'` avec les coordonnées en tête, non lu, push « Message · <nom> » ; et e-mail à chaque gérant actif (5 au
     plus, Reply-To le visiteur, `contactEmail`). `hasNoNumber` (`app:` ou `site:`) : ni appel, ni SMS, ni WhatsApp ; « Messages »
     web : pastille « Site du parking », « répondez par e-mail ou par téléphone ». Les avis clients ne sont pas montrés (seulement
     la note tapée). Tests `operator-site.test.ts`, `ParkingSite.test.tsx`. Pas encore : la pastille dans Plazo Pro.
   - **Modèle « Prestige » (26/11/2026, « https://www.yourvaletbrothers.com/ model » → « 1 », maquette
     https://claude.ai/artifact/1W9vYciDEQt3Hko9ipoM1w)** : `SITE_THEMES` + `prestige` (migration `site_prestige`, CHECK) ; noir et
     blanc imposés, les couleurs du parking n'y servent pas (`PRESTIGE_COLOURS`, jetons `TOKENS.prestige`, titres dans la police du
     texte en gras) : barre blanche (téléphone, horaires), en-tête noir (`DARK_HEADER`) avec « Réserver » blanc, photo du bandeau
     passée en gris (`grayscale`) derrière un titre centré, note Google sur une carte blanche, réservation à cheval ; étapes sur des
     cartes grises avec un rond numéroté à cheval (`GreyCardSteps` : les trois de la navette, les quatre du voiturier quand le
     parking a le service `valet`) ; prix sur trois tuiles sombres ; le n-ième bloc texte prend la n-ième photo de la fiche, à
     gauche puis à droite (`photoBeside`, `site-text-photo`), seul sans photo ; pied de page noir. Les photos de la fiche restent en
     couleur. Espace pro : « Prestige » dans Présentation. Test `ParkingSite.test.tsx`, `operator-site.test.ts`.
   - **Modèle « Comparatif » (02/12/2026, « https://www.parkingorly.fr/ ce model » → « A », maquettes
     https://claude.ai/artifact/Q83cj1SkUCTMjwnf1rWRey)** : `SITE_THEMES` + `compare` (migration `site_compare`, CHECK) ; le déroulé de
     parkingorly.fr avec les blocs de Plazo : bandeau ambre « ⚠ Complet : sam. 20 déc., dim. 21 déc. Ces nuits ne se réservent plus en
     ligne. » et le téléphone, d'après les nuits complètes des 14 prochains jours (`loadFullNights` de `lib/parking-site-load.ts` : ce mois
     et le suivant par `GET /public/booking-pages/:slug/nights`, lus seulement pour ce style ou un aperçu ; `fullNightsLabel` de
     `lib/parking-site.ts`, 4 nuits nommées puis « … » ; rien quand Plazo ne répond pas ou qu'aucune nuit n'est complète), barre de contact,
     titre simple sur un dégradé clair, « Réserver » et « Voir les tarifs », quatre pastilles cochées (`trustTiles`) ; les prix en trois
     cartes avec chacune « Réserver » ; dans « L'essentiel », le tableau « Navette ou voiturier ? » (à l'aller, jusqu'au terminal, clés)
     seulement quand le parking a les deux (`ShuttleOrValet`) ; étapes numérotées (celles du voiturier pour un parking voiturier seul) ; vos
     textes à côté des photos de la fiche, comme Prestige. Textes `parkingSite.compare` dans les neuf langues. Tests `ParkingSite.test.tsx`,
     `operator-site.test.ts`. Pas encore : les terminaux et compagnies de parkingorly.fr.
     **v2, section par section (03/12/2026, « ça n'a rien à voir avec parkingorly.fr », maquette
     https://claude.ai/artifact/RGMcs6cv3z2uNdHRzbqTYZ, « ok »)** : polices de parkingorly (Montserrat pour les titres, Nunito pour
     le texte, `app/[lang]/s/[slug]/layout.tsx`, sans préchargement), fond blanc et bandes bleu-gris pâle en alternance (`TOKENS.compare`),
     titres bleu nuit centrés (`--ps-navy` = la deuxième couleur si elle est foncée, sinon `#0B2A4A` ; CSS `[data-theme-look="compare"]`) ;
     en-tête blanc avec le téléphone en pastille verte et les horaires (`site-phone`, plus de barre de contact) ; photo du bandeau sous un
     voile bleu nuit, titre centré, « Réserver mon parking » et « Comparer les offres », arguments cochés ; les trois forfaits de la grille
     en cartes à cheval sur le bandeau (`OfferCards`, `site-offers` : têtes violette, bleue, verte, « Court · Moyen · Long séjour », prix par
     jour, trois arguments, « Voir les détails » et « Réserver »), seulement avec le bloc Tarifs ; « Réservez en 2 minutes » ; Tarifs =
     « Quel forfait choisir ? » (`ChooseTable`, `site-choose` : en-tête bleu nuit, prix, par jour, navette, trajet, clés, « Choisir ») ;
     étapes en cartes aux ronds orange 01 · 02 · 03 et un bouton ; textes et photos dans une même carte ; dessertes en cartes à tête pâle
     et pastille bleu nuit ; questions en cartes avec « + » ; bande d'appel en dégradé bleu nuit ; pied de page bleu nuit. Un texte
     `sr-only` dans un tableau qui défile faisait déborder la page sur téléphone : le conteneur du tableau est `relative`.
   - **Aperçu en direct dans « Mon site », choix A côte à côte (24/11/2026, « Il faut un aperçu du site en cours d'édition »)** :
     dès `xl`, le site à droite du formulaire (`components/site/SitePreview.tsx`) : la page du site avec la clé d'aperçu
     (`previewUrl`) dans un cadre, dessinée à 1 280 px (Ordinateur) ou 390 px (Téléphone) puis réduite, bouton Recharger ; chaque
     changement du formulaire (style, couleurs, blocs, textes, note, pages, photos) lui part par `postMessage`
     (`plazo-site-draft`, à l'origine du site seulement), avant « Enregistrer » ; plus étroit, bouton « Aperçu » qui l'ouvre en
     plein écran (Échap ferme). Site : une page `/s/…` avec la clé rend `LivePreview` (`components/parking-site/LivePreview.tsx` :
     écoute les seules origines de l'espace pro, `withDraft` n'applique que l'aspect et les blocs, couleur et photos vérifiées,
     annonce `plazo-site-ready`) ; `next.config.ts` : `/s/…?apercu=` sans `X-Frame-Options`, `frame-ancestors 'self'
     https://pro.plazo.fr https://www.plazo.fr`, `noindex` ; sans la clé, jamais dans un cadre. Les pages d'un site à plusieurs pages
     allumé mais pas enregistré ne s'ouvrent pas encore dans l'aperçu. Tests `SitePreview.test.tsx`, `LivePreview.test.ts`. **Site déjà en ligne (03/12/2026, « l'aperçu ne se met pas à jour directement »)** : la clé d'aperçu n'était lue que pour un
     site hors ligne ; en ligne, le cadre montrait le site enregistré, qui n'écoute pas le formulaire. `publicSite` reconnaît la clé dans les
     deux cas (`preview`, `online` de la vue ; bandeau « pas encore en ligne » seulement hors ligne). Test `operator-site.test.ts`.
   - **Le super admin construit le site du client (25/11/2026, « en tant que super admin je veux pouvoir construire le site du client »)** :
     « Construire le site » de la carte « Site dédié (option) » (Plateforme › loueur, `OperatorSiteCard`, `operator-site-build`) ouvre l'espace du
     loueur (`startViewAs`) directement sur « Mon site » ; en consultation, l'encart de l'option propose « Activer l'option » (`site-addon-activate`,
     `PUT /internal/platform/operators/:id/site`) au lieu de « Demander l'option » ; blocs, présentation, photos, nom de domaine et mise en ligne
     y étaient déjà permis (`RefuseInDemo`, tracés `view_as.write`). Test `SitePage.test.tsx`.
   - **Pied de page « Plan d'accès », choix C (25/11/2026, « fais un pied de page avec les infos du parking », maquettes
     https://claude.ai/artifact/XrAGs7k6TSJHB43zpAcX9J)** : `SiteFooter` de `ParkingSite.tsx` (`site-footer`), dans la couleur du parking (bleu nuit
     `--ps-dark` en Parc) : un petit plan dessiné en SVG (le parking épinglé « P », « ✈ <aéroport> · 8 min » d'après `shuttleMinutes`), lien
     d'itinéraire ; logo ou initiales, nom, adresse, horaires et téléphone, « Itinéraire » et « Appeler » ; les liens du menu (`menuEntries`) ;
     ligne du bas « © année <raison sociale> », SIRET, TVA (`site.legal`), « Mentions légales » (site à plusieurs pages) et « Réservation par
     Plazo » ; ce que le parking n'a pas donné est omis. Textes `footerAirport`, `footerLinks` dans les neuf langues. Test `ParkingSite.test.tsx`. **Lien vers Plazo (26/11/2026, « fais le lien Réservation par Plazo »)** : « Réservation et paiement sécurisés par Plazo » du pied de page est un lien suivi vers la page d'accueil de www.plazo.fr dans la langue du site (`siteUrl()` + `lp("/")`), un lien de plus vers Plazo depuis le nom de domaine de chaque parking.
   - **Nom de domaine du parking pour son site (22/11/2026, « le nom de domaine du parking »)** : le gérant tape son
     nom de domaine (**hors de l'option depuis le 23/11/2026**, « le nom de domaine ne fait pas partie de l'option » : posé sans elle,
     il ouvre le site dès que le site est en ligne, ce qui demande toujours l'option ; éteindre l'option ne le débranche plus) dans « Mon site » (`DomainSection`, `site-domain`) ; Plazo lui donne le seul enregistrement à créer chez son
     fournisseur (`domain/site-domain.ts` : `readDomain` (jamais plazo.fr, vercel.app ni une adresse IP), `dnsRecordFor` : CNAME
     `www` → `cname.vercel-dns.com`, ou A `@` → `76.76.21.21` pour un nom nu ; `dnsState`), relit ses DNS (`SiteDomainHostService.dns`,
     à « Vérifier » et à chaque lecture de la page, une fois par minute au plus) et suit l'état : `dns_missing` · `dns_wrong` ·
     `not_attached` · `host_error` · actif. `OperatorSite.domain` (unique) / `domainSetAt` / `domainActiveAt` / `domainCheckedAt` /
     `domainIssue` (migration `operator_site_domain`). **Branchement chez l'hébergeur** : avec `VERCEL_DOMAINS_TOKEN` (et
     `VERCEL_DOMAINS_PROJECT`, `VERCEL_DOMAINS_TEAM`, sinon `VERCEL_PROJECT_ID` / `VERCEL_TEAM_ID`), Plazo ajoute le nom au projet
     Vercel et l'active seul (`attach`, `detach`) ; sans jeton, ligne « À traiter » `site_domain` et la plateforme l'ajoute à la
     main puis « Marquer comme branché » (`PUT /internal/platform/operators/:id/site/domain { active }`). Routes :
     `PUT /internal/site/domain { domain }` (nul = retiré ; 400 `domain` invalid · taken), `POST …/domain/check`,
     `GET /public/site-domains/:host` → `{ slug }` (404 tant que le site n'est pas en ligne et le nom actif). Site : `proxy.ts`
     reconnaît un hôte étranger (`lib/parking-site-host.ts`, réponse gardée une minute) : sa racine sert `/s/<slug>` dans la langue
     demandée, toute autre page part en 308 vers plazo.fr ; `plazo.fr/s/<slug>` renvoie vers le nom de domaine, qui devient
     l'adresse canonique. Éteindre l'option (le site n'est plus en ligne) ou retirer le nom ferme l'hôte. **Lecture plus tolérante (25/11/2026, « Ce nom de domaine n'est pas valable »)** : `readDomain` retire ce qu'un copier-coller apporte (caractères invisibles, guillemets, crochets, virgule finale), prend le domaine d'une adresse e-mail et lit un nom accentué dans sa forme de registre (`domainToASCII`, « xn--… »). Tests `operator-site.test.ts`,
     `parking-site-host.test.ts`, `proxy.test.ts`, `SitePage.test.tsx`. Pas encore essayé avec un vrai nom de domaine ; l'offre
     Hobby de Vercel limite le nombre de domaines par projet. **Plan du site (25/11/2026, SEO « A »)** : `GET /public/sites` (`OperatorSiteService.listOnline` : sites en ligne, ni démo ni loueur « … (tests) », avec une fiche publiée ; `domain` quand le nom est actif, `pages` sans les mentions légales) ; le plan du site de www liste `/s/<slug>` et ses pages des sites sans nom de domaine, et sur le nom du parking `robots.txt` et `sitemap.xml` sont les siens (ses seules pages) ; `/suppression-compte` retiré du plan du site. Test `structured-data.test.ts`, `operator-site.test.ts`.
   - **« Coller un mail », direction A (29/10/2026, « pouvoir importer en collant le contenu du mail », maquettes
     https://claude.ai/artifact/RJGgDZou8Fy1dMnzCtZGWA ; l'import par copier-coller retiré le 06/10/2026 revient, par la boîte
     de réception)** : bouton « Coller un mail » en tête de la Boîte de réception (`PasteMailDialog` d'`InboundEmailsPage` : objet
     facultatif, texte du mail, « Analyser ce mail », Échap ou clic hors de la fenêtre ferme) → `POST /internal/inbound/emails/paste`
     `{ text, subject? }` (`reservations:manage`, `RefuseInDemo`, permis en consultation ; 400 `text` `required` · `too_short`
     (40 caractères) · `too_long`, 429 `paste_limit` au-delà de 60 par heure et par loueur, 409 `operator_inactive`) :
     `InboundEmailService.paste` lit le texte exactement comme un mail reçu (`analyse` : règles par comparateur, page Allopark par
     les liens du texte, Claude, `createFromImport`, modifications et annulations, doublons), l'expéditeur et l'objet repris des
     lignes « De : » / « Objet : » du texte quand il en a (`pastedSenderOf`, `pastedSubjectOf`), et le garde dans la boîte comme
     les autres (`InboundEmail.delivery` `pasted`, `pastedBy` = prénom de qui l'a collé ; migration `inbound_pasted` ; compté
     « Transféré à la main » dans le tableau des comparateurs, jamais « arrivé seul ») ; tracé `inbound.pasted` ; réponse
     `{ email, outcome }` comme « Relancer l'analyse ». La page ouvre l'onglet du mail et le sélectionne, toast « Réservation …
     créée depuis ce mail. » ou « Mail ajouté à « À traiter »… » ; liste et volet disent « Collé par Joanny ». **Les liens du
     mail aussi (29/10/2026, « faut que tu ailles récupérer les infos dans les liens aussi »)** : le texte copié perd les liens
     (« Consulter ma réservation ») ; le champ garde le HTML que le presse-papiers donne avec le texte (`onPaste`,
     `clipboardData.getData("text/html")`, « N liens du mail récupérés » sous le champ) et l'envoie en `html` (3 Mo au plus, corps
     JSON jusqu'à 4 Mo sur cette route, `INBOUND_PASTE_PATH` dans `app.ts`) : le serveur n'en garde que les liens (`alloparkLinks`),
     pour ouvrir la page de la réservation Allopark comme pour un mail reçu, et lit le HTML seul quand rien d'autre n'est collé.
     Tests `inbound-paste.test.ts`, `InboundEmailsPage.test.tsx`. Web seulement.
   - Page de réservation propre à l'opérateur (formulaire simple, confirmation par mail/SMS).
   - Vue planning : arrivées et retours du jour, taux d'occupation, alerte de surréservation
     calculée sur la capacité réelle.
   - Fiche réservation : client, téléphone, plaque, dates/heures, n° de vol retour, nb de passagers, statut.
   - **Dates du planning cliquables et en-tête resserré (12/11/2026, « rend les dates cliquable sur le planning », « prend trop de place »)** :
     web : la date en tête du planning du jour ouvre le calendrier du navigateur (`planning-date-input`), chaque nuit de la bande
     d'occupation est un bouton compact (« JEU. 12 · 42 / 99 », libres en info-bulle, `night-<date>`) qui ouvre ce jour, le jour
     affiché cerclé ; titre, flèches et « + Réservation » plus petits. Plazo Pro ouvrait déjà le calendrier en touchant la date
     (`date-pick`). Test `PlanningPage.test.tsx`.
   - **Planning prévisionnel, direction A « Calendrier par mois » (28/10/2026, « un calendrier/planning prévisionnel affichable
     sur 1 semaine à 3 mois », maquettes https://claude.ai/artifact/VDdfnQyG8f56DMPVa4FPFF)** : pilules « Jour · Prévisionnel »
     (`PlanningTabs`) en tête du menu Planning ; page `/pro/planning/previsionnel` (`ForecastPage`, `lib/forecast.ts`) : Semaine
     (du lundi) · Mois (civil, par défaut) · 3 mois (`?vue=semaine|3mois`, `?date=`), ‹ période ›, grilles du lundi au dimanche ;
     chaque jour : ↑ arrivées (vert), ↓ départs (indigo), jauge des voitures garées la nuit (pâle sous 70 %, citron, ambre au-dessus
     de 85 %, rouge « Complet » ou « Complet +N » avec la case teintée), aujourd'hui cerclé de citron, jours passés estompés ; un clic
     ouvre le planning du jour (`/planning?date=`) ; ligne « N arrivées · N départs », nuit la plus chargée, nuits complètes ; trois
     mois côte à côte dès `xl`, l'un sous l'autre plus étroit. Serveur : `GET /internal/planning/forecast?from=&days=`
     (`ReservationService.forecast`, `reservations:view`, 1 à 92 jours, 31 par défaut) → `{ today, timezone, from, to,
     bookableCapacity, days: [{ date, arrivals, returns, parked, bookable, free, overbooked }] }` : réservations enregistrées, tous
     canaux, sans annulées, non venues ni attentes de paiement, jour local du parking ; nuits par `CapacityService.nights` (capacité
     réelle, marge comprise) ; aucune prévision inventée. **Voitures sur place, choix C (01/11/2026, « dans le prévisionnel affiche le nombre de voiture sur place », maquettes https://claude.ai/artifact/WNy9iwEzDsRQ2yNdUsoYVG)** : chaque jour porte, à côté de ↑ / ↓, une pastille voiture avec le nombre de voitures garées la nuit (`parked` ; web `forecast-parked-<date>`, bulle « 47 voitures garées la nuit », lu aussi par le lecteur d'écran ; app `_Parked`, troisième ligne de la case, et dans la ligne de la semaine, où la jauge porte désormais sa charge en dessous) ; légende « Voitures garées la nuit » ; résumé « Jusqu'à 76 voitures (sam. 7, 100 %) » au lieu de « Nuit la plus chargée ». **Le nombre suit l'état réel (01/11/2026, « Le nombre de voiture sur place n'est pas correct »)** : `parked`, `free` et `overbooked` du prévisionnel viennent de `CapacityService.parkedNights` et non plus des dates réservées (`nights`, gardé pour les contrôles de capacité) : une voiture compte du jour de son dépôt (`arrivedAt`, sinon l'arrivée prévue) au jour où elle a été rendue (`returnedAt`, sinon le retour prévu) ; rendue en avance, elle n'est plus comptée ; encore au parking après sa date de retour, elle compte jusqu'à ce soir ; un client attendu dont l'arrivée est passée ne compte qu'à partir d'aujourd'hui. Tests `planning-forecast.test.ts`,
     `forecast.test.ts`, `ForecastPage.test.tsx`. **Dans Plazo Pro (28/10/2026, « Ajoute-le aussi dans Plazo Pro »)** : bouton
     calendrier `date-forecast` au bout de la barre de date du planning (`PlanningDateBar.onForecast`) → page `/pro/previsionnel`
     (`features/pro_forecast` : `ProForecastPage`, `ForecastDataSource` par Dio sans freezed, `domain/forecast_period.dart` = les
     règles de `lib/forecast.ts`) : pilules Semaine · Mois · 3 mois, ‹ période ›, légende, résumé, grilles du lundi au dimanche (trois
     mois l'un sous l'autre), la semaine en lignes ; toucher un jour revient au planning de ce jour. `ProTodayView.clock` (horloge
     fixe des tests : `planning_list_test.dart` datait la barre au vrai jour). Test `forecast_test.dart`.
   - **Le planning avance avec la journée (30/10/2026, « au fil de la journée il faut que le planning avance pour qu'on sache le
     prochain départ et retour », maquettes https://claude.ai/artifact/DTyWFj3Fj4f99fNRA2yw1v, choix « A mobile et B web », puis « finalement la A pour le web aussi »)** :
     aujourd'hui seulement ; fait = arrivée dont le client est venu, départ rendu au parking ou clos (la règle de « Déjà passés »).
     Deux cartes « Prochaine arrivée » (vert) et « Prochain départ » (indigo) : heure, client, « dans 25 min » / « dans 1 h 05 » /
     « maintenant » / « en retard · 10 min » en ambre, un clic ouvre la fiche, « Plus de départ aujourd'hui. » quand tout est fait ;
     elles passent seules au suivant (horloge de 5 s, liste relue). **Plazo Pro** : au-dessus de la liste du jour (`_NextCards`,
     `nextOf`, `untilLabel` de `pro_today_page.dart`, clé `planning-next`). **Web** : au-dessus des deux colonnes, chacune sur la
     sienne (`NextCard` de `PlanningPage.tsx`, `lib/planning-now.ts` : `nextOf`, `splitAtNow`, `untilLabel`), et ce qui est fait
     replié en tête de chaque colonne sous « Déjà passés · N » (`past-arrival`, `past-return`). **Les retards aussi (30/10/2026, « affiche les prochains départ, arrivée mais aussi ceux en retard »)** : la carte montre le
     prochain mouvement à venir (pas encore en retard), et dessous un encart ambre « En retard · N » avec chaque mouvement pas fait
     une minute après son heure (heure, client, « en retard · 34 min », un clic ouvre la fiche ; 3 sur le web, 2 dans Plazo Pro, puis
     « et N autres ») : `lateOf` / `nextOf(…, now)` (web `late-arrival` / `late-return`, app `late-arrival` / `late-departure`). **Vol et destination (30/10/2026, « afficher l'heure du vol et la
     destination si possible »)** : sur les cartes et les retards, « AF 7641 · décolle 16:35 · Lisbonne » et « vers Gare TGV » pour une
     arrivée, « TO 3627 · atterri 14:12 · de Porto » et « à l'aéroport » pour un départ (rien pour un voiturier) ; la ville vient du suivi
     des vols, qui garde désormais l'aéroport d'arrivée du vol aller et celui de départ du vol retour (`Reservation.departureDestination` /
     `flightOrigin`, codes IATA, migration `flight_airports`, effacés quand le vol change) ; `GET /internal/planning` rend aussi
     `stopName`, `departureCity`, `returnCity` (`airportCity` de `domain/airport-names.ts` : ~150 villes en français, sinon le code) ;
     `travelOf` (web `lib/planning-now.ts`, app `pro_today_page.dart`). Tests `planning_list_test.dart`, `PlanningPage.test.tsx`.
     **Repliables et réservation en direct (12/11/2026, « prochaine arrivée collapsible », « voir la réservation en direct sur planning »,
     maquettes https://claude.ai/artifact/W1yu68kvvpLHJcvARy5Nfn, sections 1 et 4)** : une flèche (« Replier » / « Déplier ») replie les deux cartes en une ligne « ↑ 11:15
     S. Morel dans 25 min · ↓ 11:40 I. Garcia » avec « En retard · N » toujours visible (web `plazo:planning-next-collapsed`, Plazo Pro
     `planning.next_collapsed`, clés `planning-next-toggle`, `planning-next-late`). Web, dès `lg` : un clic sur une ligne du planning (ou
     une carte, un retard) ouvre la réservation dans un panneau à droite du planning (`LiveReservationPanel`, `QuickCardBody` partagé avec
     la fiche rapide), relue toutes les 5 s avec « En direct · il y a N s », la ligne cerclée de vert foncé, et le fil de ce qu'a fait le
     voyageur (`lib/live-steps.ts` : En route, Au point de rendez-vous, Embarqué, Voiture garée ; au retour Atterri, Navette en route, De
     retour au parking, Voiture rendue ; d'après `GET /internal/arrivals/live` et la réservation) ; plus étroit, la fiche rapide comme
     avant. Test `live-steps.test.ts`.
     **« À garer » (12/11/2026, « "Sans place" enlever après que la personne ait pris la navette », section 5)** : une voiture sans place,
     file ni crochet dont le voyageur est parti (pointé à l'embarquement, sur une dépose en cours, ou tout statut sur place après « Sur
     place ») n'a plus d'alerte `no_spot` / `no_free_spot` : `toPark { since }` (`domain/to-park.ts`) sur les véhicules du tableau de
     bord et la fiche, pastille grise « À garer · client en navette 11:22 » (web `vehicle-to-park`, filtre « À garer » ; Plazo Pro
     tableau de bord et fiche) ; elle reste dans `toPlaceToday` et « Arrivées à placer ». Avant l'embarquement, « Sans place » et
     l'alerte comme avant. Test `boarding-check-in.test.ts`. **Plus jamais « Sans place » (12/11/2026, « les voitures « Sur place » sont toujours marquées Sans
     place » → « si la voiture est sur place alors elle a une place »)** : le tableau de bord (web et Plazo Pro) n'a plus l'alerte `no_spot`
     / `no_free_spot`, ni le badge, ni les filtres « Sans place » et « À garer » ; une voiture sans place notée montre « Sur place » en gris
     (`placeUnnoted`, `dashboard.place_unnoted`) ; l'Occupation garde « Arrivées à placer » pour qui veut ranger les voitures.
   - **Import d'anciennes réservations (28/10/2026, « je veux importer des anciennes réservations dans plazo et avoir un aperçu
     avant de valider », direction A « Tout sur une page » des maquettes https://claude.ai/artifact/Fzieue7HmuASJQUqWrq1ao, « avec
     les réservations à venir aussi »)** : Réservations › « Importer » (gérants, `parking:manage`) → `/pro/reservations/importer`
     (`ImportReservationsPage`) : un fichier Excel `.xlsx` (lu dans le navigateur sans bibliothèque, `lib/xlsx.ts` :
     `DecompressionStream` + `DOMParser`, choix de la feuille) ou CSV (`parseCsvCells`), colonnes reconnues par leur titre
     (`lib/booking-import.ts`, `guessMapping` : « Nom client », « Tél », « Immat », « Date dépôt », « Date retour », « Prix TTC »,
     « Source », « N° résa »…) et corrigées sur place, puis l'aperçu de chaque ligne par le serveur (pilules À créer · À vérifier ·
     Déjà dans Plazo · Erreur avec la raison) et « Importer N réservations » (confirmé). Serveur : `POST /internal/reservations/import`
     `{ rows, fileName, dryRun }` (2 000 lignes au plus, JSON jusqu'à 4 Mo sur cette route), `domain/booking-import.ts` lit chaque
     cellule (dates françaises, ISO, en lettres ou numéro de série Excel ; heure à part ou non, 08:00 et 18:00 par défaut ; prix
     « 54,00 € » ; mobile sans son 0 ; canal : comparateur connu, téléphone, comptoir, site, autre nom = comparateur, vide = Import ;
     statut « Annulée » / « Non venu » du fichier, sinon Rendu, Sur place ou Attendu d'après les dates) ; `BookingImportService` :
     doublon = même référence, sinon même voyageur (`sameTraveller`) le même jour d'arrivée, dans Plazo ou plus haut dans le fichier ;
     une nuit à venir déjà complète importe la ligne en « À vérifier » (`overbooked`) ; l'import refait tout sous le verrou des places
     et crée d'un coup (`createManyAndReturn`) sans push, SMS ni mail (messages d'un séjour commencé comptés envoyés, récapitulatif horaire sans les imports ; **13/11/2026, « aucun envoi n'est exclu par Joanny ! »** : un séjour à venir importé reçoit son message de la veille comme les autres, sauf quand le fichier ne donne pas l'heure d'arrivée (`ImportedBooking.arrivalTimeGiven` faux : Plazo y met 08:00) : il attend alors, au nom de personne (`reminderExcludedById` nul, `awaitsImportedTime`), « Heure à vérifier · le fichier importé ne donnait pas l'heure d'arrivée » (`excludedReason: 'import_time'` du message de la veille et de la fiche), jusqu'à ce que l'équipe change l'heure d'arrivée (PATCH) ou clique « Rétablir » ; migration `import_reminder_exclusions` : les exclusions faites par l'import ne portent plus le nom de l'importateur, et les séjours à venir dont l'heure n'est pas 08:00 sont rétablis, hors loueurs de test et de démo), `createdAt` = « Réservée le » du fichier, sinon l'arrivée
     d'un séjour commencé, sinon l'import. Table `reservation_imports` et `Reservation.importId` (migration `reservation_imports`) ;
     `GET /internal/reservations/imports` (10 derniers) et « Retirer cet import » `POST …/imports/:id/undo` pendant 24 h : supprime
     les réservations de l'import que personne n'a touchées (aucune trace après l'import, ni trajet, mail, contrat, état des lieux,
     service ou SMS), garde les autres (`{ removed, kept }`, 409 `already_undone` / `undo_expired`). **Fichier américain et « Canal » (29/10/2026, d'après le fichier de réservations de Joanny)** : l'ordre des dates numériques
     est lu sur tout le fichier (`dateOrderOf` : mois d'abord seulement si une date ne peut être que « 11/20/2026 » et aucune
     « 20/11/2026 », `parseImportDate(raw, order)`), rendu en `dateOrder` et dit dans l'aperçu (« Dates lues au format
     mois/jour/année… ») ; « Canal », « Comparateur » ou « Plateforme » passent avant « Source », « Origine » ou « Provenance »
     pour le canal (règles `weak` de `guessMapping`). **Service et commission (29/10/2026, « Service à l'import, Commission à l'import »)** : colonne « Service » / « Prise en charge » → `handover` (`importedHandover` : « Voiturier », « valet », « terminal » = voiturier ; vide, « Parking », « Navette » = navette ; autre mot = navette et avertissement `handover_unreadable`) ; colonne « Commission » / « Commission (€) » → `commissionOverrideCents`, l'exception de commission de la réservation, gardée seulement pour un comparateur ou un import sans canal (CHECK `reservations_commission_override`), illisible = taux du comparateur et `commission_unreadable`. **Moyen de paiement, direction A « Payé par » (29/10/2026, « il manque des champs dans plazo comme le prix, le moyen de paiement », maquettes https://claude.ai/artifact/FdVFpLj4GEZjgNpnLqj1Co)** : `Reservation.paymentMethod` (enum `PaymentMethod` card · cash · cheque · transfer · holiday_vouchers · comparator, nul = non précisé ; migration `payment_method`, CHECK : jamais sur une réservation Plazo) ; `domain/payment-method.ts` (`paidBy` : `online` « En ligne sur Plazo » pour le canal `plazo`, jamais enregistré ; `importedPaymentMethod` : « CB », « Liquide », « ANCV », « Prépayé » ou le nom d'un comparateur…) ; `POST/PATCH /internal/reservations` et `PUT …/price` acceptent `paymentMethod` (absent = inchangé, nul = non précisé ; 400 `price_locked` sur une réservation Plazo) ; `GET /internal/revenue` rend `byPaymentMethod [{ method, count, totalCents }]` (« non précisé » en dernier), CSV avec « Payé par » ; import : colonne « Paiement » / « Mode de règlement » → `payment`, mot inconnu = vide et `payment_unreadable`. Web : pastilles « Payé par » sous le prix du formulaire (un second clic retire le choix), pastille sur la ligne « Prix payé » de la fiche, moyen sous le prix dans la liste (gérants), carte « Par moyen de paiement » du Chiffre d'affaires. Plazo Pro ne l'a pas encore. **Retirer un import à tout moment (29/10/2026, « marque tous les imports faits par fichier pour que l'on puisse revenir en arrière »)** : plus de limite de 24 h (`undo_expired` n'est plus renvoyé ; `GET …/imports` rend les 50 derniers avec `undoable`), la règle reste : seules les réservations que personne n'a touchées depuis partent ; chaque réservation importée dit son fichier (`GET /internal/reservations/:id` › `import { id, fileName, createdAt, undoneAt }`, ligne « Importée · « planning.xlsx » le … » de la fiche avec « Voir les imports » pour les gérants). **Recherche par nom sans accents (29/10/2026, « je ne retrouve pas la réservation en saisissant le nom »)** : `ReservationService.idsByName` (chaque mot tapé, accents et casse ignorés par `translate(lower(…))`, dans n'importe quel ordre : « gwenael » trouve « Gwénaël », « dupont jean » « Jean Dupont ») et le numéro du comparateur (`externalReference`). **E-mail, vol ou train, destination et prise en charge (29/10/2026, « il manque le champ email, vol / train, destination », « prise en charge (Parking ou voiturier) n'est pas reconnu »)** : titres reconnus en plus : « E-mail client », « Vol », « Train », « Vol / Train », « N° de vol » (→ vol retour, celui que la navette attend), « Destination », « Desserte », « Gare », « Lieu de dépose » (→ `destination`), « Prise en charge (Parking ou voiturier) » (les mots entre parenthèses suivent) ; un train (« TGV 6612 », « Ouigo », « TER »…, `TRAIN`) n'est jamais lu comme un vol : il part dans les notes sans avertissement ; `withDestinations` met la desserte du parking dont le nom correspond (accents et casse ignorés) dans `stopId`, laisse l'aéroport par défaut (« Aéroport », « Terminal », « Saint-Exupéry »), et met toute autre destination dans les notes (« Destination indiquée dans le fichier : Lisbonne ») ; une réservation voiturier n'a pas de desserte ; une valeur de service qui contient « parking » ou « navette » vaut navette. **E-mail du voyageur, jamais celui du comparateur (29/10/2026, « récupère le mail du passager au lieu de celui du comparateur »)** :
     `domain/traveller-email.ts` (`travellerEmail` : écarte une adresse d'un domaine de comparateur ou de plateforme, allopark, onepark,
     parkvia, parkmundo, parclick, parkhit, parkos, zenpark…, une adresse de robot, noreply, ne-pas-repondre, notification…, et
     l'adresse Plazo du parking ; `travellerEmailIn` : la première adresse « E-mail : » du texte qui est celle du voyageur) sert à
     l'import d'un fichier (colonne E-mail laissée vide avec l'avertissement `email_not_traveller`), aux importateurs des mails, à la
     page Allopark, à la lecture par Claude, à `createFromImport` et aux modifications (`importChanges` ne remplace jamais l'e-mail
     par celui du comparateur) ; test `traveller-email.test.ts`. Tests `booking-import.test.ts`
     (serveur et web), `ImportReservationsPage.test.tsx`. Web seulement.
   - **« Nouvelle réservation » de Plazo Pro, direction A, et réservations « En direct » (02/11/2026, « A redesigner »
     d'après une capture du formulaire, maquettes https://claude.ai/artifact/F1fJx1zzNB8imgomRMDCNa, « A il faut aussi marquer
     les réservations en direct pour les stats et une icône parlante »)** : le formulaire de Plazo Pro (`ProReservationFormPage`)
     passe en cartes blanches par sujet (Séjour : arrivée sur fond vert, retour sur fond indigo, nuits et nuits complètes ;
     Client ; Voiture : plaque, modèle, couleur ; Voyage et navette : vols aller et retour côte à côte, passagers en − + (`f-passengers-less`
     / `-more`), sièges auto repliés derrière « + Des enfants ? Sièges auto » (`f-child-seats-add`), prise en charge ; Canal et prix :
     canaux en pastilles `f-channel-<canal>`, prix, « Payé par » en pastilles `f-paid-<moyen>` (un second toucher retire ; jamais pour
     une réservation Plazo) ; « Message du client » et « Note pour l'équipe » repliés derrière « + Ajouter ») et une barre fixe en bas
     (« Jean Dupont · 7 nuits · Navette », prix, « Enregistrer ») ; `ReservationInput.paymentMethod` / `ReservationModel.paymentMethod`
     (toujours envoyé à la modification, nul l'efface). **En direct** = réservée auprès du parking lui-même, sans intermédiaire ni
     commission : canaux `phone`, `counter`, `website` (`domain/direct-booking.ts`, `isDirectBooking` ; miroirs `admin/src/lib/direct-booking.ts`
     et `mobile/lib/src/shared/widgets/direct_badge.dart`), icône poignée de main (`Handshake` de lucide, `Icons.handshake_rounded`,
     `DirectBadge`) : `GET /internal/revenue` rend `direct { count, totalCents }` ; Chiffre d'affaires web et app : ligne « En direct ·
     962,50 € · 20 % du chiffre · 12 réservations, sans commission » (`revenue-direct`) et poignée de main sur les lignes de canal
     directes ; liste Réservations (web et app) : poignée de main après le nom ; fiche : « Canal · Téléphone · En direct » ; formulaire
     web et app : « En direct » sous le canal choisi. Tests `revenue.test.ts`, `RevenuePage.test.tsx`, `pro_reservation_form_page_test.dart`.
   - **Plaque et vol retour facultatifs (03/11/2026, « vol retour + plaque facultatif »)** : une réservation saisie par l'équipe se crée
     sans plaque quel que soit le canal (téléphone, comptoir, site compris ; plus de `PLATE_OPTIONAL_CHANNELS`) : plaque vide `''`, lue à
     l'arrivée, une plaque donnée toujours contrôlée, une plaque enregistrée jamais effacée (PATCH 400 `required`), et une réservation
     sans plaque peut passer au téléphone ou au comptoir ; le vol retour l'était déjà ; formulaires web et Plazo Pro : « Plaque
     (facultatif) » et « Vol retour (facultatif) ». La réservation en ligne du voyageur (site et app) demande toujours sa plaque.
   - **Vol retour libre pour l'équipe (08/11/2026, « Enlever la restriction du format des vols retour : soit je mets la ville soit les
     numéros pas forcément avec les premières lettres »)** : `staffReturnFlight` (`domain/reservation.ts`) : un numéro de vol est formaté
     (« TO 3627 ») et suivi ; tout autre texte (« Porto », « 7841 ») est gardé tel quel, espaces rangés, 40 caractères au plus (400
     `return_flight_too_long`), jamais demandé au fournisseur de suivi (`isTrackableFlight` dans `shouldLookupFlight`) ; un code de
     compagnie a toujours une lettre (`formatFlight` : « 7841 » n'est plus « 78 41 ») ; `POST/PATCH /internal/reservations` seulement
     (le site, l'app du voyageur et le vol aller restent au format) ; la confirmation ne promet le SMS d'atterrissage qu'à un vrai vol.
     Formulaires web et Plazo Pro : « TO 3627 ou Porto », sans capitales forcées.
   - **Supprimer une réservation (03/11/2026, « Pouvoir supprimer une réservation… elle s'archive 45 jours », maquettes
     https://claude.ai/artifact/JD6yJ7YvnSpFkrKp5nCM1D, « go avec tes hypothèses »)** : gérants seulement (`parking:manage`), jamais une
     réservation payée sur Plazo (409 `plazo_booking` : l'annuler) ni une voiture au parking (409 `vehicle_on_site`) ;
     `Reservation.deletedAt/deletedById/deleteReason` (migration `reservation_deleted`, raison ≤ 200, CHECK) ; **le client Prisma de
     `database/index.ts` ajoute `deletedAt: null` à toute lecture et mise à jour de réservation** (extension `hide-deleted-reservations`,
     typée comme le client ordinaire), le SQL brut sur `reservations` filtre `"deletedAt" IS NULL` lui-même (capacité, prévisionnel,
     recherche par nom, limites du site) et seule la corbeille lit les supprimées (`prismaWithDeleted`). `ReservationTrashService` :
     `DELETE /internal/reservations/:id` `{ reason? }` (place ou file libérée, signal d'arrivée clos, tracé `reservation.deleted`, rien
     envoyé au client) → `{ id, deletedAt, purgeAt }`, `POST …/:id/restore` (remise telle quelle sans sa place, tracé
     `reservation.restored`) → `{ reservation, overbooked }`, `GET /internal/reservations/deleted` (45 jours, qui, quand, pourquoi,
     `purgeAt`), `deletedCount` de la liste pour les gérants ; purge de nuit (`purge-expired-tokens` › `reservationsPurged`) : effacée
     pour de bon 45 jours après, avec ses mails liés, contrat, états des lieux et photos (fichiers d'abord) et son historique. Web :
     « Supprimer la réservation… » sous la prochaine étape de la fiche (`DeleteReservation` : question, raison facultative, toast
     « Annuler » 8 s), pilule « Supprimées · N » de Réservations → `/pro/reservations/supprimees` (`DeletedReservationsPage`, « Restaurer »,
     « dans 3 j » en rouge). Plazo Pro : « Supprimer la réservation… » en bas d'« Autres actions » (aussi pour une réservation close),
     feuille avec la raison, puis retour à la liste et « Annuler » 8 s (`ReservationTrashDataSource` par Dio) ; la corbeille reste sur
     le web. Tests `reservation-trash.test.ts`, `DeleteReservation.test.tsx`, `pro_reservation_delete_test.dart`.
   - **Badge « Surréservation » selon l'occupation réelle (01/11/2026, « pourquoi Surréservation pour AR-549-DJ », puis « le badge
     doit suivre l'occupation réelle »)** : `GET /internal/reservations/:id` rend `overbooked` calculé à la lecture
     (`CapacityService.overbookedNow` : une nuit restante du séjour, aujourd'hui compris, compte plus de voitures que les places
     réservables, celle-ci comprise ; faux pour une réservation annulée, non venue, rendue ou terminée) ; la colonne
     `Reservation.overbooked` et la trace `reservation.created_overbooked` gardent l'état de l'enregistrement. Fiche web et Plazo Pro
     inchangées (elles lisent ce champ). Test `reservations.test.ts`.
   - **Voitures oubliées au parking (01/11/2026, « Il y a réellement 39 voitures », choix « les 2 premiers »)** : « Sur le parking »
     compte les statuts, pas la cour ; deux alertes du tableau de bord (web et Plazo Pro, « à surveiller ») font clore ce qui traîne :
     `return_overdue` « Retour dépassé, toujours au parking » (`DashboardService` : réservation sur place 3 h après son retour, ou après
     l'atterrissage du vol quand il est plus tard, `RETURN_OVERDUE_MINUTES`, hors trajet en cours ; `since` = le retour prévu) et
     `no_show_suspected` cherché sur 90 jours au lieu de 24 h (`NO_SHOW_LOOKBACK_DAYS`), place pré-affectée comprise ; un toucher
     ouvre la fiche, dont la prochaine étape est « Rendre » ou « Non venu ». **Et plus comptées (01/11/2026, « il devrait avoir 39 voitures sur place »)** : une voiture en retour dépassé (même règle, `RETURN_OVERDUE_MS` de `capacity.service.ts`) n'est plus comptée « Sur le parking » (`counts.onSite`, places libres) ni garée cette nuit dans le prévisionnel (`parkedNights` : partie à son retour prévu) ; elle reste dans la liste des véhicules et l'alerte, `counts.returnOverdue` donne leur nombre. Durées « depuis 5 h » / « depuis 3 j » au-delà de l'heure
     (web `fr.dashboard.alerts.since` de `fr.ts`, app `dashboard.since_hours|since_days`). Test `workflow.test.ts`.
   - **Prix modifiable après l'import d'un mail (10/10/2026, « Pouvoir modifier le prix après l'intégration du mail »)** :
     champ « Prix payé » (euros, « Ce que paie le client, sans les frais du comparateur. ») dans le formulaire de réservation
     web (création, « Compléter » d'un mail prérempli avec le montant lu, « Modifier ») et dans celui de Plazo Pro ; à la
     modification il ne part que s'il a changé (`null` s'il est vidé) ; `UpdateReservationDto.priceCents` (centimes, `null`
     efface, tracé dans `reservation.updated`) ; jamais le prix d'une réservation payée sur Plazo (`isPriceLocked` de
     `domain/reservation.ts` : canal `plazo`, paiement ou montant encaissé ; 400 `price_locked`, champ en lecture seule « Payé
     en ligne sur Plazo : le prix ne se modifie pas. ») ; fiche web : « Modifier le prix » / « Ajouter le prix » sur la ligne
     « Prix payé » (`PriceLine`, `PUT /internal/reservations/:id/price`, aussi après le séjour, pas une réservation annulée) ;
     montant invalide → « Montant invalide (ex. 45,50). » sans appel. Relecture : `Reservation.importedPriceCents` (migration
     `reservation_imported_price`, reprise du prix des réservations importées) garde le dernier montant du comparateur
     (`createFromImport`, `applyImportChange`, et `importedPriceCents` envoyé par « Compléter ») : une modification Allopark ne
     touche le prix que si le montant d'Allopark a changé (`importChanges`), un prix corrigé par l'équipe reste le sien.
   - **« Mails liés » d'une réservation (27/10/2026, « pouvoir retrouver le mail qui a permis de créer la réservation », direction C
     des maquettes https://claude.ai/artifact/DKEMgx5YaEnganwdmnqfnx)** : `GET /internal/reservations/:id/emails`
     (`InboundEmailService.forReservation`, `reservations:manage`, 404 pour la réservation d'un autre loueur) rend, du plus ancien au
     plus récent, les mails rattachés à la réservation et ceux d'une modification ou d'une annulation lue contre elle, même laissée à
     l'équipe (`change.reservationId`), jamais une confirmation de transfert ni un mail écarté ; chacun avec la vue de la boîte de
     réception, `role` (`created` : le premier reçu avant la création de la réservation, hors modification ; `change`, `cancellation`,
     `duplicate`, `linked`) et `inboxView` (l'onglet qui le liste encore, nul après les 30 jours des Traités ou les 90 des Archivés).
     « Compléter » (`attach`) garde désormais le texte du mail jusqu'à la purge des 30 jours, comme un import automatique (il
     l'effaçait au rattachement). Web : bloc « Mails liés · N » de la fiche réservation (`LinkedEmails`, après le contrat, caché sans
     mail et pour les rôles sans boîte de réception), pastilles « À l'origine · Modification · Annulation · Doublon · Rattaché »,
     « Voir › » ouvre un tiroir (`role="dialog"`, Échap ou clic hors du tiroir) : rôle et état, objet, expéditeur, date, « Reconnu »,
     lecture, texte (`MailBody`) ou « Texte effacé 30 jours après la réception. », bloc de la modification (`ChangeBlock`) ou « Ce que
     Plazo a compris » (`Understood`), puis « Ouvrir dans la Boîte de réception » vers `/reservations/a-verifier?vue=<onglet>&mail=<id>`
     (la boîte s'ouvre désormais sur l'onglet `?vue=`) ou « Ce mail n'est plus listé dans la Boîte de réception. ». Plazo Pro : même
     bloc sur la fiche réservation (`LinkedEmailsCard`, `LinkedEmailsDataSource` par Dio sans freezed), feuille du mail (texte
     sélectionnable, résumé, une ligne par changement « Date de retour : … → … »). Tests `reservation-emails.test.ts`,
     `LinkedEmails.test.tsx`, `InboundEmailsPage.test.tsx`, `linked_emails_card_test.dart`.
   - **Historique d'une réservation, direction A (30/10/2026, « avoir un historique des actions et de l'auteur sur les
     réservations », maquettes https://claude.ai/artifact/RwN9LbUC1vB2W2EvwYXkRJ)** : `GET /internal/reservations/:id/history`
     (`ReservationHistoryService`, `reservations:view`, 404 pour un autre loueur, 300 entrées au plus) lit le journal `audit_logs`
     de la réservation (passé compris) et le rend lisible (`domain/reservation-history.ts`) : du plus récent au plus ancien, chaque
     action avec son auteur (`staff` : prénom et photo ; `traveller` : `by: 'traveller'`, signaux d'arrivée, création sur Plazo ;
     `comparator` : `provider`, `source` « parkvia_cancellation »… ou le comparateur de la réservation pour un mail ; `system` :
     Plazo, « (consultation) » pour le super admin), son groupe (`status` · `change` · `message` · `other`), les champs changés
     avant → après (liste blanche `SHOWN_FIELDS`, dates à l'heure du parking, euros, libellés ; jamais les colonnes techniques) et
     les seuls détails utiles (`info`) ; une modification sans champ montré est omise. Web : bloc « Historique · N actions » en bas
     de la fiche réservation (`ReservationHistory` : pilules Tout · États · Modifications · Messages, jours « Aujourd'hui », « Hier »,
     date, photo ou initiales du membre, pastilles d'état, « Voir les N plus anciennes » après 15). Plazo Pro ne l'a pas encore.
     Tests `reservation-history.test.ts`, `ReservationHistory.test.tsx`.
   - **Listes chronologiques (10/10/2026, « Les réservations doivent être affichées de manière chronologique »)** : la liste
     Réservations (web `/pro/reservations`, app Plazo Pro) et Plateforme › Réservations vont par date d'arrivée, la plus
     ancienne d'abord (puis `id`) ; sans recherche (ni filtre de dates pour la plateforme), la page 1 commence à la première
     arrivée d'aujourd'hui (jour local du parking, Europe/Paris pour la plateforme) et les pages 0, -1… remontent le temps
     (`domain/chronological-pages.ts`, `chronologicalPage` ; réponse `page`, `pageNumber` pour « Page 3 / 4 », `totalPages`,
     `hasPrevPage`) ; une recherche liste tout depuis la plus ancienne. Web : ligne « Par date d'arrivée, à partir
     d'aujourd'hui » (« avant aujourd'hui » sur les pages d'avant), « Précédent » remonte ; app : bouton « Réservations
     précédentes » en tête de liste, une réservation créée dans l'app prend sa place par arrivée.
   - **Décision A du 06/10/2026 (« un seul geste par étape », voir SPEC.md bloc 1)** : statut `back_at_parking` « De retour au
     parking » entre « Retour demandé » et « Rendu » ; placer la voiture = arrivée enregistrée ; fin de navette de retour =
     « De retour au parking » ; « Rendu » décroche les clés et accepte une remarque ; alerte `no_show_suspected` (sur les arrivées des 24 dernières heures) ; push
     « Nouvelle réservation » (`Staff.bookingNotify`, N-A du 08/10/2026) ; `nextStatuses` servi par l'API, listes dans `domain/reservation.ts`.
     Libellés unifiés web et app : Attendu · Sur place · Parti en navette · Retour demandé · De retour au parking · Rendu ·
     Annulé · Non venu.
   - **Décision S-A + S-B du 06/10/2026 (« SMS de la veille »)** : page `/pro/reservations/sms-veille` (lien depuis Réservations) :
     réglages habituels (envoi activé, heure de 16:00 à 21:30 par demi-heure, téléphone d'envoi), les sept soirées d'hier à J+5
     (heure changée, en pause, envoyés, échecs), la soirée choisie (heure de cet envoi, pause, « Envoyer maintenant », départs du
     lendemain avec l'état de chaque SMS, « Ne pas envoyer » / « Rétablir »), le texte du parking avec ses variables `{prénom}
     {nom} {date} {heure} {plaque} {référence} {lien}`, compteur de SMS (GSM-7 ou Unicode), « Retirer les émojis et signes »,
     « Version courte avec lien », aperçu et « M'envoyer un test ». Tables `reminder_settings` et `reminder_evenings`,
     `Reservation.reminderExcludedAt/ById`, `domain/day-before-sms.ts`, `ReminderService` : le rappel (SMS au texte du parking,
     mail et push de B) part une fois, à l'heure de sa soirée ou dès la réservation si elle est plus tardive, jamais de 22:00 à
     07:00, ni le jour du dépôt pour un envoi manqué la veille ; sans ligne `reminder_settings` : activé, 18:00, texte de Plazo. **Dépôt avant 07:00 réservé la veille au soir (17/11/2026, « pk trop tard » : dépôt à 04:00 saisi après 22:00)** : quand la pause de nuit repousserait le message après le dépôt, il part tout de suite, pause ou non (`reminderDueAt` → `{ at, early: true }`, envoi immédiat à la création par `sendSameDayNow` et par le passage de 15 minutes), « à tout à l'heure » s'il part après minuit ; « Trop tard » ne reste que pour une réservation faite après l'heure du dépôt. Test `reminders.test.ts`. **Plus de pause la nuit (30/11/2026, « enlève les pauses dans les envois de message »)** : le message de la veille part à toute heure : une réservation faite après l'heure d'envoi de sa soirée le reçoit tout de suite (`reminderDueAt` → `{ at: createdAt, early: true }`, envoyé par `sendSameDayNow` et le passage de 15 minutes), plus à 07:00 le lendemain ; `outOfQuietHours` ne sert plus au message de la veille (le récapitulatif horaire garde ses heures creuses, `QUIET_FROM` / `QUIET_UNTIL`) ; un envoi de la veille manqué par le planificateur ne part toujours pas le jour du dépôt (`missedEvening`).
     `GET /internal/cron/remind-tomorrow` est appelé **toutes les 15 minutes par un planificateur externe** (cron-job.org,
     `Authorization: Bearer <CRON_SECRET>`), le Vercel Cron quotidien de 19:00 UTC restant un filet ; routes
     `/internal/parkings/:id/reminders…` et `PUT /internal/reservations/:id/reminder`. Web seulement pour l'instant.
     **Variables du parking (09/11/2026, « variabilise au maximum, c'est pour tous les parkings »)** : en plus de `{prénom} {nom}
     {date} {heure} {plaque} {référence} {lien}`, `{retour}` (« 15/11/2026 à 09:30 »), `{vol}` (vol retour), `{parking}` (titre de la
     fiche, sinon le nom), `{adresse}`, `{téléphone}` (`{tel}`, téléphone de la fiche, sinon celui du téléphone d'envoi des SMS du parking `OperatorSmsSettings.senderPhone` écrit « 07 44 44 35 79 » : 11/11/2026, « il manque le numéro du parking »), `{rendez-vous}` (`{rdv}`, point de
     rendez-vous du retour, sinon l'aéroport), `{consignes}` (ses consignes), `{navette}` (« 8 min ») et `{services}` (services
     additionnels actifs et leurs prix, « Lavage intérieur : 50 €, Recharge hybride : 15 € ») ; un détail absent reste vide
     (`TEMPLATE_VARIABLES`, `ParkingValues`, `parkingValuesOf` de `domain/day-before-sms.ts`, `services/parking-values.ts`) ; un
     même texte sert à tous les parkings ; `{{prénom}}` vaut `{prénom}` (doubles accolades acceptées, `TOKEN_RE`). Test `reminders.test.ts`.
     **Message des réservations voiturier (15/11/2026, « voici le message à envoyer pour les réservations de type voiturier », APL
     Parking ; choix « Le message de la veille », « SMS du téléphone du parking », « onglet Voiturier »)** : `ReminderSettings.valetTemplate`
     (migration `valet_reminder`, CHECK 2 000, texte d'APL posé pour les loueurs « APL Parking… ») ; une réservation `handover = 'valet'`
     d'un parking qui a ce texte reçoit, à l'heure de sa soirée, ce texte rempli des mêmes variables, par SMS seul (`sendSmsOnly`, jamais
     WhatsApp ni le modèle de Meta, rien d'ajouté : ni « À savoir »), mail et push inchangés (`SmsService.valetReminderText`, aussi pour un
     renvoi et la file d'attente) ; sans texte, le message habituel. `PUT …/reminders` `valetTemplate` (vide = retiré, 400 `unknown_variable`),
     `POST …/reminders/test` `{ valet: true }` (SMS seul), board `valet { template, suggested, updatedAt }`, `rows[].valet`. Web : pilules
     « Navette · Voiturier » au-dessus du message (`KindTabs`, `ValetMessageSection` : « Partir du texte proposé », variables, compte de
     SMS, aperçu, enregistrer, retirer, test), pastille « Voiturier » sur les départs. Tests `reminders.test.ts`, `RemindersPage.test.tsx`.
     **Générique pour tous les parkings (25/11/2026, « À rendre générique, et à envoyer pour les résa voiturier »)** : sans texte
     propre, une réservation voiturier ne reçoit plus le message habituel mais le message voiturier de Plazo
     (`valetDefaultTemplate` de `domain/day-before-sms.ts`, le message d'APL sans ce qui lui est propre : `{prénom}`, `{date}`,
     `{heure}`, le rendez-vous du voiturier du parking `valetMeetingPointOf`, « Restitution du véhicule », puis seulement ce que le
     parking a réglé : « ⏱️ Conditions : {conditions} », « Services sur demande : {services} », « Pour toute modification… » (réponse au
     SMS avec le téléphone du parking, sinon `{téléphone}`), « Cordialement, {parking} ») ; `SmsService.valetDefault`,
     `valetReminderText` ne rend nul que pour une réservation navette ; toujours par SMS seul ; `board.valet.suggested` = ce texte.
     Web : l'onglet « Voiturier » a ce texte dans le champ « Texte du SMS voiturier » (« même texte pour le SMS ») et son aperçu ;
     « Enregistrer » n'est actif qu'une fois le texte modifié, qui devient alors celui du parking. APL garde son propre texte.
     **Pour une réservation donnée, choix A (30/10/2026, « pouvoir envoyer un sms de la veille à une réservation donnée »)** : bloc
     « SMS de la veille » de la fiche réservation web (`BookingReminderCard`, `reservations:manage` : « Prévu ce soir à 18:00 »,
     « Envoyé demain à 10:00 », ou l'état de la page SMS de la veille ; « Envoyer maintenant », puis « Renvoyer le SMS » avec
     confirmation ; caché une fois la voiture déposée sans SMS) ; `GET /internal/reservations/:id/reminder` (`status`, `at`, `sentAt`,
     `resend`, `canSend`, `refusal`) et `POST …/reminder/send` (`ReminderService.forReservation` / `sendOne`) : le premier envoi fait tout
     le rappel (SMS, mail, push) même si la réservation est « Ne pas envoyer », un renvoi n'envoie que le SMS, 10 minutes au moins après
     le dernier (`RESEND_AFTER_MS`, réservation par `reminderSentAt`) ; 409 `reminder_not_upcoming` (pas « Attendu » ou dépôt passé),
     `reminder_no_mobile`, `reminder_no_channel`, `reminder_too_soon` (`reminder_quiet_hours` n'est plus renvoyé depuis le 31/10/2026, « enlève les plages d'envoi des SMS pour que je puisse en envoyer quand je veux » : un envoi à la main part à toute heure, seuls les envois automatiques gardent la pause de 22:00 à 07:00) ; tracé `sms.reminder_sent`
     (« a envoyé le SMS de la veille » dans l'Historique). Tests `reminders.test.ts`, `BookingReminderCard.test.tsx`.
     **Le bouton dit le canal, choix A (10/11/2026, « comme "Renvoyer le SMS", un bouton envoyer WhatsApp »)** : `GET …/reminder`
     rend `whatsapp` (WhatsApp allumé pour le loueur, `WhatsappService.enabledFor`) ; le bloc devient « Message de la veille »,
     « Envoyer par WhatsApp » / « Renvoyer par WhatsApp » avec « SMS si WhatsApp ne passe pas » dessous (l'envoi passait déjà par
     WhatsApp d'abord) ; sans WhatsApp, « SMS de la veille » et « Renvoyer le SMS » comme avant. **WhatsApp ou SMS (10/11/2026,
     « distingue WhatsApp et SMS »)** : `delivery { by, status, statusAt, whatsappFallback }` du dernier message de la veille
     (`ReminderService.deliveries`, `travellerMessages` sur les journaux de 30 jours) sur `GET …/reminder` et chaque départ de la
     page « SMS de la veille » ; pastille `DeliveryPill` (« WhatsApp · lu à 18:05 » en vert, « SMS · WhatsApp non remis » en gris)
     sur la fiche et la page (11/11/2026 : un message parti par WhatsApp compte « Envoyé », plus « Non envoyé » faute de ligne SMS, `statusOf`) ; carte « WhatsApp aux voyageurs » : « …, N non remis par WhatsApp. » quand il y en a. **Statut réel, direction A (11/11/2026, « Je veux un status des envoi réaliste sur plazo », maquettes https://claude.ai/artifact/Ho9QCz3C49nwtLLKfWNchb)** : « remis » ou « lu » seulement sur une confirmation de Meta (webhook) ou du réseau (SMS `delivered`) ; un WhatsApp accepté sans réponse et un SMS parti sans accusé sont « pas de confirmation » (`domain/delivery-proof.ts` : `proofOf` → `level` confirmed · unconfirmed · pending · failed, état de chaque canal ; un `fallback` sans code d'erreur = Meta muet, pas un refus) ; `delivery.proof` sur `GET …/reminder` et chaque départ, statut de la ligne d'après lui (« Échec » seulement quand tous les canaux ont échoué), compteurs de la soirée `confirmed` / `unconfirmed` (« N remis confirmés », « N sans confirmation ») ; `board.metaSilent` (3 WhatsApp acceptés en 24 h, plus de 10 min, aucun remis ni lu) → bandeau « Meta ne confirme aucune livraison depuis 24 h » ; pastille `DeliveryProof` (`lib/delivery-proof.ts`) sur la page et la fiche ; « Messages au voyageur » : « Accepté · pas de confirmation », « WhatsApp sans réponse de Meta · SMS envoyé en plus » (`whatsappSilent`) ou « WhatsApp refusé · SMS envoyé à la place ». Tests `delivery-proof.test.ts`, `DeliveryProof.test.tsx`. **Téléphone du parking dans « Ma fiche » (11/11/2026, « Je ne vois pas le téléphone »)** : champ « Téléphone du parking » (`l-phone`, `Listing.contactPhone`, déjà accepté par `PUT /internal/listing`, vide = effacé), le `{téléphone}` du message de la veille. **Webhook de Meta branché par Plazo (11/11/2026, « Le webhook est branché ? » → « Fais le »)** : au passage de 15 minutes (`whatsapp.webhook` dans la réponse de `remind-tomorrow`), `WhatsappService.ensureWebhook` lit l'id de l'app avec `WHATSAPP_TOKEN` (`GET /app`), abonne l'objet `whatsapp_business_account` au champ `messages` vers `PUBLIC_SITE_URL/api/public/whatsapp/webhook` avec `WHATSAPP_VERIFY_TOKEN` (`POST /{app}/subscriptions`, jeton d'app = id + `WHATSAPP_APP_SECRET`) et relie l'app au compte (`POST /{WHATSAPP_BUSINESS_ACCOUNT_ID}/subscribed_apps`) ; rien n'est réécrit quand tout est en place, revu toutes les 6 h par instance (30 min après un refus), aucun secret dans les journaux. Test `whatsapp-webhook-subscription.test.ts`.
   - **Importateurs des comparateurs (09/10/2026, d'après cinq mails de Joanny)** : Allopark, Onepark, Parclick et ParkMundo
     lus sans Claude (`domain/importers/*`, `detect` / `parse` sur le texte aplati, `common.ts` ; montant = ce que paie le
     client, hors frais du comparateur ; modèle et couleur du véhicule ; une plaque doit contenir un chiffre, 15/10/2026) ; Claude ne complète que les champs manquants d'un mail
     reconnu (`fillGaps`) ; un mail d'annulation ou de modification n'est jamais importé (`isCancellationOrChange`).
   - **CA-B + CA-A « Chiffre d'affaires » (09/10/2026, « additionner le CA des réservations »)** : page `/pro/chiffre-affaires`
     (gérants, permission `revenue:view` ; `RevenuePage.tsx`) : périodes Aujourd'hui · 7 jours · mois en cours · mois précédent ·
     Dates…, « Compter par » jour d'arrivée (par défaut) ou jour de réservation, annulées exclues (non venus comptés) ; total,
     réservations, panier moyen et durée moyenne, « Par canal » (les comparateurs par leur nom), « N sans montant » avec la
     liste « Les compléter » (saisie du montant, `PUT /internal/reservations/:id/price`, 400 `validation_failed` avec
     `fields.priceCents` = `price_locked` pour une réservation Plazo, 400 `reservation_closed` si annulée ; tracé dans
     l'historique), « Jour par jour » et « Exporter en CSV »
     (« ; », UTF-8 avec BOM). Tuile CA-A en bas des tuiles du tableau de bord (`RevenueTile`, gérants : total du mois,
     aujourd'hui, 7 jours, « N sans montant »). Serveur : `domain/revenue.ts` (calcul pur, jour local du parking),
     `RevenueService`, `GET /internal/revenue?from=&to=&basis=`, `…/revenue/summary`, `…/revenue/export` (366 jours au plus). **Chaque mois, choix B (01/11/2026, « pouvoir afficher le CA de chaque mois », maquettes https://claude.ai/artifact/DC6awBKinzjsTJ8jXu8hw7)** : les pilules « mois en cours · mois précédent » deviennent un sélecteur « ‹ Novembre 2026 › » (`revenue-month-nav`, « Mois précédent » / « Mois suivant », sans limite) et une carte « Mois par mois » s'ouvre en tête (`MonthsCard`, `revenue-months`) : les 12 mois finissant au mois en cours (ou au mois affiché s'il est hors de ces 12) en barres (mois affiché en citron, mois à venir pâles, montant au-dessus, brut ou net selon la bascule) et en tableau (Mois · Réservations · Chiffre · Commission · Net · Sans prix, le plus récent d'abord) ; un clic sur une barre ou une ligne affiche ce mois dans le reste de la page ; total sur 12 mois. Serveur : `GET /internal/revenue/months?to=YYYY-MM&basis=` (`revenue:view`, `RevenueService.months`, 400 `invalid_month` / `invalid_basis`) → `{ today, basis, months: [{ month, from, to, totalCents, commissionCents, netCents, count, withoutAmount }], totalCents, netCents }`, compté comme le rapport (`monthsEndingWith`, `revenueByMonth` de `domain/revenue.ts`). Tests `revenue.test.ts`, `RevenuePage.test.tsx`. Plazo Pro garde ses flèches ‹ mois ›.
     **Dans Plazo Pro (13/10/2026, « Dans l'appli le gérant doit avoir le chiffre d'affaire », choix « Tuile T-A + page P-B »)** :
     feature `pro_revenue`, gérants seulement (`revenue:view` dans `core/helpers/roles.dart`) ; **T-A** carte pleine largeur sous
     les cinq tuiles du tableau de bord (`RevenueTile`, « CHIFFRE D'AFFAIRES · OCTOBRE », total du mois, Aujourd'hui, 7 jours,
     pastille ambre « N sans montant » ; `RevenueSummaryBloc` fourni paresseusement par `ProTodayPage`, donc jamais demandé pour
     un autre rôle, relu toutes les 5 min, au tirer-pour-rafraîchir et au retour de la page ; cachée tant que rien n'est lu) ;
     **P-B** page `/pro/chiffre-affaires` (aussi Plus › « Chiffre d'affaires ») : bande vert foncé avec Jour · Semaine · Mois
     (semaine du lundi au dimanche), ‹ période ›, total en citron, « N réservation(s) · panier moyen … · … jours » ; carte « Par
     jour d'arrivée » / « Par jour de réservation » (bascule, barres à l'échelle : aujourd'hui citron, passé vert foncé, jours à
     venir pâles, toucher ou glisser pour lire un jour, sinon « Meilleur jour ») ; ligne « À compléter » vers l'écran
     `/pro/chiffre-affaires/a-completer` (les 50 plus récentes sans montant, plaque, montant en euros, « Enregistrer », erreurs
     `price_locked`, `reservation_closed`, montant invalide ; la ligne part et le chiffre est relu) ; « Par canal ». Les dates
     sont celles du parking : `GET /internal/revenue` renvoie aussi `today` (date locale du parking) et `missing[].plate` ; la
     page ouvre sur le mois du téléphone et se recale sur `today` s'il n'y est pas (`domain/revenue_period.dart`,
     `ProRevenueBloc` : seule la dernière lecture lancée s'applique, un montant enregistré relit la carte du tableau de bord par
     `RevenueRepository.changes`, quel que soit le chemin d'ouverture). L'export CSV reste sur le web.
   - **Commission des comparateurs (19/10/2026, « pouvoir paramétrer le taux de commission de chaque comparateur », choix « les 3 »
     des maquettes https://claude.ai/artifact/KSy3XYBvdx9aHTquZXqd6J)** : table `comparator_commissions` (migration
     `comparator_commission` : par loueur et comparateur, `comparatorKey` = nom en minuscules comme `channelDetail`, `label`,
     `rateBp` 0 à 10 000, `fixedCents` 0 à 1 000 €, `effectiveFrom` jour local « AAAA-MM-JJ », unique par jour) et l'exception d'une
     réservation `Reservation.commissionOverrideBp` / `commissionOverrideCents` (l'un ou l'autre, comparateur seulement, CHECK) ;
     `domain/comparator-commission.ts` (`commissionOf` : l'exception, sinon le taux en vigueur le jour où la réservation a été faite,
     arrondi au centime + frais fixes, jamais plus que le prix ; un taux posé plus tard ne bouge jamais les réservations d'avant ;
     sans taux, rien de retenu), `CommissionService`. Routes (gérants, `revenue:view`) : `GET/PUT /internal/comparators/commissions`
     (les quatre comparateurs connus, chaque nom des réservations et chaque taux posé ; en vigueur, à venir, historique, réservations
     du mois), `DELETE …/commissions/:key/:effectiveFrom`, `PUT /internal/reservations/:id/commission` `{ rateBp | amountCents | rien }`
     (400 `not_comparator`, `rate_or_amount`) ; écritures tracées. **B** : bloc « Ce que chaque comparateur vous prend » de Parking ›
     Réglages (`ComparatorCommissionCard` : pourcentage, frais par réservation, « À partir du », « Retirer » un taux à venir,
     exemple de calcul). **A** : « Chiffre d'affaires » : bascule « Brut · Net de commissions », colonnes Commission (taux modifiable
     sur la ligne du comparateur, posé à partir du premier jour affiché) et Net ; `GET /internal/revenue` rend `commissionCents`,
     `netCents` (total, canaux, jours), `byChannel[].comparatorKey/rate` ; la ligne Plazo déduit la commission de la plateforme
     (`Reservation.commissionCents`) ; CSV avec « Commission (€) » et « Net (€) » ; `summary.month.netCents`. **C** : fiche réservation
     « Commission Allopark − 9,72 € · 18 % · Vous gardez 44,28 € », « Changer pour cette réservation » (taux ou montant), « Revenir au
     taux du comparateur » ; liste des réservations : prix et « garde … » sous chaque réservation de comparateur. `commission` est
     servi aux gérants seulement (null pour les autres rôles) sur `GET /internal/reservations/:id` et la liste. Plazo Pro ne montre
     pas encore le net. **Masquer le CA (27/10/2026, « pouvoir masquer le
     chiffre d'affaires pour le super admin de la plateforme »)** : bouton « Masquer le CA » / « Afficher le CA » (œil, `RevenueMaskToggle`)
     dans la barre haute de l'espace pro pour le super admin seulement (`isPlatformAdmin`, dans son espace comme en consultation) ; choix
     gardé dans le navigateur (`plazo:revenue-hidden`, `lib/revenue-mask.ts`, `useRevenueHidden`) : la tuile du tableau de bord devient
     « Chiffre d'affaires masqué · Afficher le CA » (`kpi-revenue-hidden`) et la page Chiffre d'affaires une carte « Chiffre d'affaires
     masqué » avec « Afficher le chiffre d'affaires », sans rien demander à l'API ; les autres membres ne voient pas le bouton et gardent
     leurs chiffres. **Tableau de bord (20/10/2026, « mets en avant les commissions », choix A des maquettes
     https://claude.ai/artifact/MsqXE6C4ZsDwZppBbPCMkD)** : la tuile `RevenueTile` dit « Encaissé par les clients − Commissions (N % du
     chiffre) = Vous gardez », puis une pastille par canal qui a retenu (« Allopark 18 % · −612,00 € », « Plazo · −240,00 € ») et
     « Parclick : taux à régler » en ambre pour un comparateur sans taux ; `GET /internal/revenue/summary` rend `month.commissionCents`
     et `commissions[] { label, comparatorKey, rateBp, amountCents, count, missingRate }` (`RevenueService.commissionLines`).
     **TVA sur la commission, choix A (23/11/2026, « pour certain contract il y'a une TVA, mets le en place dans les statistiques »,
     maquettes https://claude.ai/artifact/DW1PkcCZCVKoKruTbthbAb)** : `ComparatorCommission.vatBp` (0 à 5 000, 0 = aucune ; migration
     `commission_vat`, CHECK), posée avec le taux à partir de son jour (`PUT …/commissions` `vatBp`, absent = la TVA en vigueur ce jour
     reste : le champ du taux du Chiffre d'affaires ne l'efface pas ; 400 `vat_range`) ; `commissionOf` : la TVA du comparateur
     s'ajoute à la commission, aussi sur une exception de la réservation, `amountCents` = TTC (jamais plus que le prix), `vatCents` la
     TVA dedans, le net retire le TTC partout (Chiffre d'affaires, tuile, Statistiques, fiche) ; `commissionVatCents` du rapport, des
     canaux, des mois et de `GET /internal/revenue/channels` (`vatBp` par canal). Web : pastilles « TVA sur la commission · Aucune ·
     20 % · Autre… » de chaque comparateur dans Parking › Réglages, exemple « 10,80 € HT + TVA 20 % 2,16 € = 12,96 € TTC » ;
     Statistiques : tuiles Chiffre · Commissions TTC · Vous gardez · « dont TVA récupérable » (montrée à part, jamais ajoutée au net),
     colonnes Commission HT et TVA, « 18 % + TVA 20 % » ; fiche réservation « − 12,96 € TTC ». Pas encore : la TVA dans l'export CSV,
     Plazo Pro. Tests `comparator-commission.test.ts`, `ComparatorCommissionCard.test.tsx`, `StatsPage.test.tsx`.
   - **Statistiques, choix B « Quelles plateformes vous rapportent » (12/11/2026, d'après une capture d'un concurrent, maquettes
     https://claude.ai/artifact/6kXrPDgyh5r71S8KwcRAHi)** : page `/pro/statistiques` (Gérant › Statistiques, `revenue:view`, `StatsPage`) :
     sur les 12 derniers mois, un tableau par canal (réservations, chiffre, commission, net, net par réservation, mini-courbe du net mois
     par mois ; un comparateur sans taux en ambre avec « Régler la commission »), les barres « Chiffre et net, mois par mois » (la partie
     foncée = ce que le parking garde) et « Ce qu'il faut retenir » (le canal au meilleur net par réservation, parmi ceux d'au moins 3
     réservations, face au comparateur le moins rentable ; les comparateurs sans taux ; les réservations sans prix avec « Les compléter ») ;
     « Net » = chiffre moins les commissions connues, les autres charges n'y sont pas ; masquée comme le chiffre d'affaires par le super
     admin. Serveur : `GET /internal/revenue/channels?to=YYYY-MM&basis=` (`RevenueService.channels`, `channelProfits` de
     `domain/revenue.ts` : réservations seulement, services et suppléments payés au parking hors canal) → `{ today, basis, months,
     channels: [{ channel, detail, comparatorKey, rateBp, missingRate, count, totalCents, commissionCents, netCents, netPerBookingCents,
     monthlyNetCents }], withoutAmount }`. Tests `revenue.test.ts`, `StatsPage.test.tsx`. Pas encore : C (occupation et pics), Plazo Pro.
   - **Réservations sans prix (21/10/2026, « Mets en évidence les réservations sans prix », choix A + C des maquettes
     https://claude.ai/artifact/52eBik9pMeUsVmUfg9KD2o)** : sans prix = pas annulée et `priceCents` nul, quelle que soit la date
     (`ReservationService.noPriceWhere`), gérants seulement (`revenue:view`). **A** : liste Réservations, ligne teintée ambre avec
     « + Prix à saisir » qui ouvre le champ sur la ligne (`QuickPrice`, `PUT …/price` ; « Payé sur Plazo » pour un paiement en ligne),
     pilules « Toutes · Sans prix · N » (`?sansprix=1` ; API `GET /internal/reservations?noPrice=1`, `noPriceCount` nul pour les
     autres rôles). **C** : tableau de bord, alerte « À faire » `price_missing` (« N réservations · le chiffre d'affaires est
     incomplet », vers le filtre), sous-titre de la tuile « À traiter » « · N sans prix », carte « Les compléter · N » avec les trois
     plus proches d'aujourd'hui à saisir sur place (`Dashboard.noPrice { count, next }`, `ReservationService.noPrice`). Plazo Pro :
     libellé de l'alerte seulement.
   - **Facture du parking, direction A (06/11/2026, « une facture a envoyer en recuperant les infos du parking pour creer une
     facture au nom du parking avec son logo », maquettes https://claude.ai/artifact/KzUyPcNHeuRVhESLVoWkmS, choix « A »)** :
     « Informations de facturation » de Parking › Réglages (`BillingSettingsCard`, gérants `parking:manage`, lecture seule en démo) :
     raison sociale, adresse de la société (vide = celle du parking), SIRET (14 chiffres), n° de TVA intracommunautaire ou « Pas de
     TVA » (art. 293 B du CGI), taux (20 % par défaut), mention de bas de page, préfixe des numéros (`F`) ; `Operator.billing*`
     (migration `operator_billing_invoices`, CHECK du taux et du préfixe) ; `GET/PUT /internal/billing/settings` (absent = inchangé ;
     400 `siret` · `vatNumber` · `vatRatePercent` · `prefix` invalid ; `complete`, `missing`). Bloc « Facture » de la fiche
     réservation web (`BookingInvoiceCard`) et de Plazo Pro (`features/pro_invoices` : `InvoiceCard`, `InvoicePdfPage`,
     `InvoiceDataSource` par Dio sans freezed), `reservations:manage` : « Créer la facture » (société et adresse du client
     facultatives, web), « Aperçu » (PDF non numéroté, non gardé), « Télécharger le PDF » / « Voir le PDF », « Envoyer au client »
     (e-mail de la réservation, sinon une adresse saisie ; PDF joint, au nom du parking), « Faire un avoir ». Table `invoices`
     (`Invoice` : `kind` invoice · credit_note, numéro sans trou par loueur, genre et année `F-2026-0042` / avoirs `A-2026-0003`,
     attribué sous le verrou de la ligne du loueur ; vendeur, client, lignes et totaux figés, PDF gardé tel qu'émis en base
     (`pdf`, `pdfSha256`), `sentAt` / `sentTo` ; un avoir par facture, CHECK `invoices_credit_note` et `invoices_totals`).
     `domain/invoice.ts` : `billingMissing`, `readBillingInput`, `splitVat` (le prix de la réservation est TTC, la TVA en est
     déduite au centime), `invoiceLines` (séjour « Stationnement avec navette / voiturier · <parking> », dates et plaque, puis les
     services additionnels faits), `buildInvoicePdf` (`pdf-lib`, A4 : logo du parking en PNG ou JPEG, vendeur, « Facturé à »,
     numéro, date, réservation et plaque, lignes HT, TVA, TTC, « Facture acquittée : payée par … » d'après `paidBy`, mentions) ;
     `InvoiceService`. Routes : `GET/POST /internal/reservations/:id/invoices` (`canCreate`, `refusal` billing_incomplete ·
     no_price · reservation_cancelled · invoice_exists · anonymized, 409 avec ce code), `GET …/invoices/preview`,
     `GET /internal/invoices/:id/pdf`, `POST …/:id/send` `{ email? }` (409 `no_email`, 502 `email_failed`), `POST …/:id/credit-note`
     (409 `already_credited`, 400 `not_invoice`) ; écritures `RefuseInDemo`, permises en consultation ; tracés `billing.updated`,
     `invoice.created`, `invoice.sent`, `invoice.credit_note`. Une facture n'est jamais modifiée ni effacée avec l'anonymisation
     de la réservation (gardée 10 ans pour le parking : politique de confidentialité) ; la réservation supprimée la laisse
     (`reservationId` mis à nul), le loueur supprimé l'emporte. Les réservations payées sur Plazo restent à valider avec
     l'expert-comptable (mandat de facturation). Pas encore : envoi automatique, registre et export (direction B). Tests
     `invoices.test.ts`, `BookingInvoiceCard.test.tsx`, `BillingSettingsCard.test.tsx`, `invoice_card_test.dart`.
     **Le voyageur retrouve sa facture, A + C (07/11/2026, « Le client peut retrouver ses factures dans Plazo », maquettes
     https://claude.ai/artifact/JNH6acpae6bAj3LqXBkptw)** : **A** bloc « Facture » de Ma réservation, site (`InvoicesCard` : PDF
     téléchargé par `downloadInvoice`, le jeton dans l'en-tête) et app Plazo (`features/traveller_invoices` :
     `TravellerInvoicesCard`, PDF lu dans l'app et partagé, `TravellerInvoicesDataSource` par Dio sans freezed), caché tant qu'il
     n'y a rien à montrer ni à demander ; l'avoir sous la facture qu'il annule. **C** « Demander la facture » (société et adresse
     facultatives) quand aucune facture n'est émise : `Reservation.invoiceRequestedAt/invoiceRequestCompany/invoiceRequestAddress`
     (migration `invoice_request`, CHECK 120 / 300, effacés à l'anonymisation), une demande par réservation (409
     `already_requested`) ; push et cloche « Facture demandée » aux gérants (audience `bookingChanges`, événement
     `booking_change`), tracé `invoice.requested` ; alerte « À faire » `invoice_requested` du tableau de bord ; la fiche (web et
     Plazo Pro) dit « Demandée par le client le … » et la facture prend sa société et son adresse quand l'équipe n'en donne pas
     (web prérempli) ; une fois créée, elle part d'elle-même par e-mail et en push « Votre facture est prête ». Routes voyageur
     (`x-booking-token`, `lookupLimiter`) : `GET /public/bookings/:ref/invoices` (`invoices` sans les données du client,
     `request`, `canRequest`, `refusal` reservation_cancelled · no_price · invoice_exists · already_requested · anonymized),
     `GET …/invoices/:id/pdf`, `POST …/invoices/request`. Tests `invoices.test.ts`, `InvoicesCard.test.tsx` (site),
     `BookingInvoiceCard.test.tsx`, `traveller_invoices_card_test.dart`.
   - **Services additionnels (21/10/2026, nommés « Services pour la voiture » jusqu'au renommage du même jour, « pouvoir demander un service lavage intérieur et shampouineuse, 50 € ; recharge
     hybride, 15 € ; recharge électrique, 30 € via Plazo même après avoir déposé son véhicule », direction A des maquettes
     https://claude.ai/artifact/AydgcS9sKMY5LWRHAb5LH1, « oui à tout », app Plazo seulement)** : chaque parking active ses
     services et ses prix (`parking_extras`, `kind` `interior_wash` · `hybrid_charge` · `ev_charge`, 1 € à 1 000 €, rien de
     proposé tant que le gérant ne l'active pas, prix par défaut 50 / 15 / 30 €) et le délai `Parking.extrasLeadHours` (24 h,
     0 à 168) ; `domain/extras.ts` (`orderRefusal` : réservation Plazo payée, statut à venir, sur place ou parti en navette,
     avant le délai, une commande active par service, une seule recharge) ; `ExtraService`. Le voyageur commande dans Plazo
     (carte « Services additionnels » de Ma réservation, feuille de paiement Stripe ; `GET/POST /public/bookings/:ref/extras`,
     `…/:id/sync`, `DELETE …/:id`) ou avec la réservation (`extras` de `POST /public/bookings`, payé dans le même paiement :
     `Reservation.extrasChargedCents` en plus de `chargedCents`, `PublicBooking.extrasCents`, mails « dont N € de services ») ;
     chaque commande `reservation_extras` (migration `reservation_extras` : nom et montants figés, commission Plazo au taux du
     loueur, `withBooking` ou son propre PaymentIntent `metadata.extraId`, index unique partiel par service actif) passe
     `pending_payment` → `ordered` → `done` (« Fait », push au voyageur) ou `refused` (« Pas possible », remboursé ; partiel sur le
     paiement de la réservation si `withBooking`) ; `refunded` quand la réservation est annulée et remboursée, ou par la passe de
     15 minutes (`remind-tomorrow` → `settle`) pour un service encore à faire sur une réservation rendue, annulée ou non venue ;
     feuille abandonnée → `expired` (un paiement tardif est remboursé). **Toute réservation (15/11/2026, « Impossible d'ajouter des services additionnels » sur une réservation Allopark)** : le voyageur commande et paie son service à part sur toute réservation qu'il ouvre dans Plazo (comparateur, téléphone, import), aux mêmes délais ; seule une réservation Plazo dont le paiement n'est pas passé reste refusée (`not_online`, `awaitsPlazoPayment` de `domain/extras.ts`). Push « Service commandé » à l'équipe (audience
     `bookingChanges`), alerte `extras_due` du tableau de bord (retour dans les 36 h, « à surveiller » à 6 h). Reversement de
     la part du loueur à la date de la réservation, une fois fait (`ExtraService.runPayouts` dans `cron/payouts`). Équipe :
     `GET/PUT /internal/parkings/:id/extras` (gérants), `GET /internal/reservations/:id/extras`, `POST …/:extraId/done|refuse`.
     Espace pro web : carte « Services additionnels » de Parking › Réglages, bloc « Services commandés » de la fiche et de la
     fiche opérationnelle ; Plazo Pro : même bloc sur la fiche, réglages dans Plus › Réglages. Conditions générales (article 11).
     Le chiffre d'affaires ne compte pas encore les services.
     **« Services à faire », A + C (29/10/2026, « une vue des services additionnels à faire avant le retour des passagers »,
     maquettes https://claude.ai/artifact/9tmsMsH4pm8RhMTpUjviFD, « l'utilisateur reçoit une notif quand c'est accepté, refusé,
     fait »)** : `GET /internal/extras?view=todo|done|refused` (`ExtraService.board`, `reservations:view` ; à faire = commandés d'une
     réservation pas close, triés par `dueAt` = 1 h avant le retour attendu, l'atterrissage du vol quand il est connu
     (`extraDueAt`, `EXTRA_DUE_BEFORE_MS`), `late` ; faits du jour local, refusés sur 7 jours ; `counts`, place ou file de la
     voiture) ; « Accepter » `POST /internal/reservations/:id/extras/:extraId/accept` (`reservations:status`, 409 `not_to_do`,
     `ReservationExtra.acceptedAt/acceptedById`, migration `extra_accepted`, tracé `extra.accepted`, push au voyageur
     « Recharge électrique : accepté » une seule fois) ; « Fait » et « Pas possible » préviennent déjà le voyageur. **A** web :
     page `/pro/reservations/services` (`ExtrasTodoPage`, lien « Services à faire » de Réservations ; onglets À faire · Faits
     · Pas possibles `?vue=`, groupes En retard · Aujourd'hui · Demain · Plus tard, colonnes À faire avant · Service · Client
     · voiture · Place · Payé, « Accepter » · « Fait » · « Pas possible » sur la ligne, relue toutes les 60 s) et « Accepter »
     dans le bloc de la fiche. **C** Plazo Pro : onglet **Services** du poste Voiturier (`features/pro_extras`,
     `ProExtrasPage`, `/pro/services`, cartes rouges en retard, ambre aujourd'hui ; Places passe dans Plus › Voiturier), Plus ›
     Accueil › « Services à faire », « Accepter » dans `StaffExtrasCard`. Tests `extras.test.ts`, `ExtrasTodoPage.test.tsx`,
     `extras_board_test.dart`, `extras_test.dart`.
     **Ajoutés par l'équipe, payés au parking (12/11/2026, « ajouter un service additionnel depuis plazo », choix « Payé au parking »,
     maquettes https://claude.ai/artifact/W1yu68kvvpLHJcvARy5Nfn, section 6)** : `POST /internal/reservations/:id/extras` `{ kind, priceCents?, paymentMethod }`
     (`reservations:manage`, `RefuseInDemo`, permis en consultation) : un service actif du parking, prix du parking par défaut (1 € à
     1 000 €), `paymentMethod` card · cash · cheque · transfer · holiday_vouchers ou `on_return` (« À payer au retour ») ; tout canal,
     statuts à venir, sur place, parti en navette, sans le délai des voyageurs (`orderRefusal(…, { byStaff })`,
     `STAFF_ADDABLE_BOOKING_STATUSES`) ; créé directement `ordered` (« Services à faire »), aucun Stripe, commission 0, aucun push, tracé
     `extra.added` ; 400 par champ, 409 `not_offered` · `closed` · `already_ordered` · `one_charge` · `one_of_group`. `ReservationExtra.source`
     (`ExtraSource` traveller · staff), `paymentMethod`, `addedById` (migration `staff_extras`, CHECK `reservation_extras_staff_no_stripe`
     et `reservation_extras_parking_payment`) ; `PATCH …/extras/:extraId/payment` « Noter le paiement » (409 `not_parking_payment`,
     tracé `extra.payment`) ; « Pas possible » n'appelle jamais Stripe, `settle` et `runPayouts` les ignorent. `GET …/extras` rend
     `{ extras, services, canAdd }` (services du parking avec `available` et `reason`). Chiffre d'affaires : comptés dans `totalCents`,
     `netCents`, `byDay`, `byPaymentMethod` (« Au retour » = non précisé), pas dans `count` ni `byChannel`, détaillés dans
     `parkingExtras { count, totalCents, toCollectCount, toCollectCents }` (ligne « Services payés au parking ») ; pas dans le CSV. Web :
     bloc « Services additionnels » toujours affiché sur la fiche quand le parking propose un service (`ReservationExtras` : pastilles
     « Payé en ligne » / « Payé au parking · CB » / « À payer au retour », « + Ajouter un service » en ligne, lien vers Parking › Réglages
     pour un gérant sans service) ; Plazo Pro : `StaffExtrasCard` + feuille `AddExtraSheet` et « Noter le paiement ».
   - **Mail du matin (21/10/2026, « un mail quotidien avec l'état des intégrations, le CA et le planning ; ce mail peut être
     désactivé », choix A « Tableau du jour » des maquettes https://claude.ai/artifact/Ge2zVYZ95ZfJ11tMKtQJtz)** : chaque matin, à
     l'heure choisie (07:00 par défaut, de 05:00 à 10:00, heure du premier parking), un mail aux couleurs de l'espace pro : planning
     du jour (arrivées et première heure, retours et dernière heure, occupation de ce soir, les 6 premiers mouvements puis « et N
     autres »), chiffre d'affaires pour les gérants seulement (`revenue:view` : hier par jour de réservation, mois encaissé,
     commissions, « vous gardez », réservations sans prix) et intégrations (mails des comparateurs reçus et importés en 24 h,
     « N à traiter », un comparateur qui n'a rien envoyé depuis 3 jours en « À voir », suivi des vols, SMS, paiements, lecture par
     Claude) ; objet « <parking> · jeudi 22 oct. : 14 arrivées, 9 retours ». `Staff.morningEmail` (nul = d'office : allumé pour les
     gérants, éteint pour les autres), `morningEmailHour` (CHECK 5 à 10), `morningEmailSentOn` (jour local du dernier envoi ; migration
     `morning_email`) ; `domain/morning-email.ts` (`wantsMorningEmail`, `morningEmailDue` : de l'heure choisie jusqu'à midi, une fois
     par jour, `morningEmail` HTML et texte), `MorningEmailService` (`run` : loueurs ni suspendus, ni archivés, ni de démo ; jour
     réservé avant l'envoi, 40 par passage ; données de `DashboardService.get`, `planning`, `RevenueService`), envoyé par le passage de
     15 minutes de `remind-tomorrow` (son propre try/catch, `morning` dans la réponse) et `GET /internal/cron/morning-email` ;
     `NotificationService.emailStaff` accepte des en-têtes (`List-Unsubscribe` + `List-Unsubscribe-Post`). Réglage :
     `GET/PATCH /internal/notifications/preferences` `morningEmail { enabled, hour, email }` (400 hors 5 à 10 ; refusé en consultation
     et en démo), `POST /internal/notifications/morning-email/send` (« M'envoyer celui d'aujourd'hui », ne compte pas pour le jour) ;
     Mon compte (`MorningEmailCard` : interrupteur, heure, adresse, « Qui le reçoit »). « Ne plus le recevoir » :
     `GET /public/morning-email/unsubscribe/:jeton` (page avec un bouton, ne coupe rien d'elle-même) et `POST` (bouton et désinscription
     en un clic, RFC 8058), jeton = id + HMAC de `SECRET_KEY`. Plazo Pro n'a pas encore le réglage. Tests `morning-email.test.ts`,
     `MorningEmailCard.test.tsx`.
   - **Frais de nuit (12/10/2026, choix B « Dans le détail du prix seulement », « ajoute des frais de nuit pour les arrivées
     et départs en heure définie par le parking »)** : une plage par parking, la même chaque jour, pour les dépôts comme pour
     les retours (`Parking.nightFeeEnabled`, `nightStart` / `nightEnd` « HH:mm », `nightArrivalFeeCents` « Dépôt de nuit »,
     `nightReturnFeeCents` « Retour de nuit » ; migration `night_fees` avec ses CHECK) : le début compte (22:00 paie), la fin
     non (06:00 ne paie pas), la plage peut passer minuit, début = fin refusé ; les deux frais s'additionnent si les deux bouts
     du séjour tombent la nuit, et s'ajoutent au jour facturable de plus d'une arrivée tardive. Calculés sur les heures
     réservées (horloge locale du parking, `domain/night-fees.ts` : `inNightWindow`, `nightFeesForStay`, `nightRule`,
     `validateNightSettings`) pour les seules réservations faites sur Plazo, **figés** sur la réservation
     (`Reservation.nightArrivalFeeCents/nightReturnFeeCents`, CHECK : > 0 et canal `plazo` seulement ; un vol en retard, une
     heure changée par l'équipe ou un vol modifié ne les recalculent jamais) et compris dans le total `priceCents` (grille +
     frais), payé en ligne, remboursé avec le séjour, commission Plazo sur le tout ; imports et saisies de l'équipe : jamais.
     `GET/PUT /internal/pricing` : `night { enabled, start, end, arrivalFeeCents, returnFeeCents }` (absent au PUT =
     inchangé, valeurs gardées quand c'est coupé ; allumé : heures requises et différentes, `same_time`, au moins un montant
     > 0, `fee_required`, 0 à 1 000 € ; erreurs par champ `night.start`… ; tracé dans `pricing.updated`). Offres publiques
     (recherche et fiche) : `priceCents` = total (tri, filtre de prix, « Le moins cher », pastilles), `basePriceCents` (grille),
     `nightFee { arrivalCents, returnCents, totalCents } | null` ; fiche : `pricing.night { start, end, arrivalFeeCents,
     returnFeeCents } | null` ; `PublicBooking.basePriceCents/nightFee` lus de l'instantané ; les prix « dès » restent la
     grille. Stripe : une seule ligne, « · dont frais de nuit 15,00 € » ; mails de confirmation et de clôture « Total : 51,60 €
     (dont 15,00 € de frais de nuit), payé en ligne par carte. », SMS inchangé. Voyageurs (site et app) : cartes et pastilles
     au total seul, « Prix totaux pour vos dates, frais de nuit compris. » sous le titre des résultats quand un résultat en
     comprend ; ligne « Frais de nuit · dépôt à 23:30 » (« · retour à 05:30 », « · dépôt à 22:30 et retour à 05:30 ») entre
     « Forfait N jours » et le total, règle du parking dessous (« Ce parking ajoute 15 € pour un dépôt ou un retour entre
     22:00 et 06:00. ») : sur le site, carte de réservation de la fiche (`BookingCard`) et récapitulatif `/reserver` ; dans
     l'app, récapitulatif de « Vos informations » (`_Recap`), la fiche de l'app n'ayant que le total dans sa barre ; au
     paiement (site et app, tuiles Dépôt / Retour avec les heures) la ligne seule, sans la règle (`PublicBooking` ne la
     porte pas) ; « Ma réservation » : « dont 15,00 € de frais de nuit ». Espace pro : carte « Frais de nuit » de « Mes
     tarifs » (interrupteur de 44 px, heures à la demi-heure, 22:00 → 06:00 par défaut, deux montants, erreurs montrées une
     fois le champ changé ou quitté, simulation « Avec frais de nuit », commission « frais de nuit compris ») ; fiche
     réservation « dont … de frais de nuit » sous « Prix payé » ; revue des annonces de la plateforme : jour en plus et règle
     de nuit. Conditions générales (`legal.ts`, « 4. Prix ») et guides mis à jour.

2. **Plan du parking et affectation des véhicules** (direction P-A du 03/10/2026 : trois vues
   Plan · Occupation · Planning des places dans l'onglet « Parking » ; les étapes Plan et Occupation sont livrées)
   - Cartographie du parking sur la photo aérienne IGN aux dimensions réelles : zones,
     rangées, places, entrée/sortie, point de remise ; génération automatique des places.
   - Affectation de chaque véhicule à un emplacement à l'arrivée.
   - Optimisation : maximiser le nombre de places, ranger par date de retour (aucun véhicule
     bloqué derrière un autre), réduire les trajets du voiturier. Voir SPEC.md, bloc 2.
     Décisions du 04/10/2026 : **T-A** disposition « Voiturier · files depuis le bord » (`valetEdge` : une allée
     de service le long d'un bord, files perpendiculaires aussi profondes que le terrain, sans allée intérieure ;
     `mode: 'edge'` dans `layout.ts`, profondeur max `edgeMaxFiles`) et **Z-A** zones de séjour par rang dans la file
     (`ParkingSpot.depth`, `fileLength`, `stayClass` court / moyen / long ; seuils `stayShortMaxNights` 3 et
     `stayMediumMaxNights` 8 dans les réglages du plan) : suggestions et pré-affectation prennent d'abord la zone
     de la durée du séjour, puis la zone voisine.
     **Décisions du 07/10/2026 (« l'estimation n'est pas réelle, bâtiment non reconnu, tracé difficile »)** :
     **M-A « Voiturier · peigne »** remplace les files depuis le bord sous la même clé `valetEdge` (`mode: 'comb'` dans
     `layout.ts`, web et serveur) : autant d'allées de service que le terrain en demande, files jusqu'à `edgeMaxFiles`
     de chaque côté, une allée de bout (« spine ») les relie du côté de l'entrée, orientation cherchée dans les deux
     sens de chaque bord (alignée sur un bord sauf gain > 1 %), puis les restes reçoivent des files dans l'autre sens
     depuis une courte allée qui touche le réseau (`fillLeftovers`) ; `LayoutResult.aisles` et
     `LayoutEstimate.aisles` (allées hachurées sur l'aperçu, « N m² par place » sous chaque disposition) ;
     **B-A bâtiments IGN** : `GET /internal/geo/buildings?bbox=` (BD TOPO `batiment`), à l'étape Terrain les
     bâtiments qui touchent le contour deviennent des exclusions `kind: 'building'` avec `source: 'ign'`, `ref`
     et 1 m de marge (`withIgnBuildings`, case « Exclure les bâtiments repérés par l'IGN », réglages
     `ignBuildings` / `ignBuildingsSynced`), retirables d'un clic à l'étape Zones ; le serveur fait de même quand
     l'app n'envoie que le contour (`ParkingPlanService.followLand`) ; **T-A zones automatiques** : les zones
     sont les morceaux du terrain hors exclusions (`autoZones`, une orientation par morceau, réglage `zonesAuto`,
     bouton « Zones automatiques », passage en manuel dès qu'une zone est tracée ou modifiée) et le tracé
     s'aimante aux parcelles, parkings, bâtiments et au contour (`snapToRings`, `MapView.snapTo`).
     **P-A pinceau (07/10/2026)** : à l'étape Zones, « Zone de parking » (pinceau) et « Zone de passage » (gomme ; libellés métier du 07/10/2026) (largeur 3 / 6 / 12 m) : glisser sur la carte
     peint une surface (`MapView.paint` / `onPaintStroke`, anneau du curseur à la largeur réelle, `metresToPixels`),
     `admin/src/lib/capacity/brush.ts` (`strokeArea`, `paintZones` : les zones touchées et le trait fusionnent,
     `eraseZones` : retrait, coupe en deux ou disparition) ; passe les zones en manuel. **R-A réinitialiser** : menu
     « Réinitialiser… » dans la barre des étapes (tout le plan / zones et parties exclues, bâtiments IGN gardés / places
     seulement), avec confirmation ; la capacité déclarée ne change jamais.
     **E-A (07/10/2026)** : le peigne essaie toutes les profondeurs de files (1 à `edgeMaxFiles` de chaque côté) sur les
     orientations finalistes et garde la meilleure (la plus profonde à égalité) : un terrain étroit ou découpé reçoit une
     allée au milieu au lieu de rester vide. **V-A (07/10/2026)** : `POST /internal/parkings/:id/plan/suggest-zones`
     (`ZoneSuggestionService`) assemble les tuiles IGN du terrain (`domain/layout/tiles.ts`, zoom 19, 4 tuiles de côté au
     plus, contour tracé en vert, `jpeg-js`), demande à Claude Opus 5.5 (`@anthropic-ai/sdk`, sortie structurée JSON,
     `ANTHROPIC_API_KEY`, `ZONE_SUGGESTION_MODEL`) les surfaces garables en pixels, les reconvertit, les coupe au contour
     moins les exclusions (`autoZonesFrom`) et renvoie des zones sans rien enregistrer ; bouton « Proposer les zones avec
     Claude » à l'étape Zones (proposition en bleu, carte « N zones proposées » avec sol et confiance, « Ajouter à mes
     zones » / Ignorer) ; 409 `ai_unavailable` sans clé, `ai_refused` si Claude décline. **H-A + Z-A (07/10/2026)** : case
     « Herbe autorisée » (réglage `suggestGrass`, vrai par défaut, corps `{ allowGrass }` de la route, `systemPrompt(allowGrass)`,
     sol `grass`) et la proposition **s'ajoute** aux zones déjà tracées (fusion des zones qui se touchent par `paintZones`),
     avant ou après le pinceau ; « Réinitialiser… » pour repartir de zéro.
     **R-A + R-C « éditeur du plan » (07/10/2026, « la page est inutilisable »)** : plus d'étapes ni de panneau latéral ;
     `admin/src/pages/parking/plan/PlanEditor.tsx` (barre d'outils, carte flottante de l'outil, compteur de places en
     direct recalculé 500 ms après chaque trait, tiroir `PlanSettings.tsx` pour allée, recul, files, gabarits, séjours,
     sources IGN, échelle), `planLayers.ts` (couches et étiquettes), `autoSetup.ts` (**première ouverture d'un plan vide** :
     parcelle à l'adresse du parking → bâtiments IGN → zones par Claude, sinon tout le terrain hors bâtiments → places
     « Voiturier · peigne », chaque étape enregistrée ; bandeau « Préparation du plan » ; jamais rejoué après une
     réinitialisation). L'outil Obstacle regroupe les parties exclues (clic sur un obstacle : marge, suppression) ;
     l'étape « Places » de l'ancien `SpotsStep.tsx` est fondue dans l'outil Places. Les pages `capacity/TerrainStep` et
     `ZonesStep` ne servent plus qu'à l'outil capacité de la plateforme.
     **A « le plan se cale sur l'adresse » (09/10/2026, « le plan doit être focus sur l'adresse de parking »)** : épingle
     « Adresse du parking » sur la photo (étiquette `address` de `MapView`, ancrée par la pointe, sans capter les clics) à la
     position géocodée du parking ; ouverture sur le contour et l'adresse ensemble, ou ~200 m autour de l'adresse sans contour
     (`homeBounds` dans `PlanEditor.tsx`) ; retour sur l'adresse après « Réinitialiser… › Tout le plan » (`onReset` renvoie
     vrai une fois fait, pas sur « Annuler ») et « Effacer le contour » ; bouton « Recentrer sur le parking » en bas à droite
     de la carte. Web seulement.
     **Ctrl+Z (09/10/2026, « prends en compte le ctrl+Z »)** : dans l'éditeur du plan, Ctrl+Z (⌘Z) annule le dernier geste,
     Ctrl+Maj+Z ou Ctrl+Y le rétablit (toast « Modification annulée / rétablie », « Rien à annuler ») ; `plan/history.ts`
     (`PlanHistory`, 100 étapes, gestes du même genre à moins de 600 ms fusionnés) : une étape garde le dessin entier d'avant le
     geste (contour, parcelles, zones, parties exclues, repères, réglages : les zones et bâtiments IGN qui suivent le contour
     reviennent avec lui, les mises à jour automatiques ne sont pas des gestes) et / ou la liste des files (trait, capacité,
     suppression, « Me proposer des files », remise par `PUT …/files`) ; une réinitialisation s'annule aussi (dessin, et files
     pour « Tout le plan »), pas les places du serveur ; rien dans un champ texte ni pendant une question ; la passe automatique
     vide l'historique.
     **R-A + P-B (09/10/2026, « faire une rotation du parking, les palettes ne doivent pas occuper le plan »)** : la carte de
     l'éditeur tourne (`MapView.rotatable` : clic droit + glisser, Ctrl + glisser, deux doigts sur téléphone, jamais
     d'inclinaison ; le pinceau laisse passer ces gestes) ; boutons en bas à droite « Nord » (boussole, quand la carte est
     tournée), « Aligner sur le parking » (`lib/plan/alignment.ts` `alignBearing` : rectangle le plus serré autour du contour,
     grand côté à l'horizontale, au plus près du nord) et « Recentrer sur le parking », qui garde l'angle (`fitTo` passe
     `bearing`) ; l'angle est gardé par parking dans le navigateur (`plazo:plan-bearing:<id>`). La palette de l'outil se replie en
     une barre (« Replier / Déplier la palette », gardé dans `plazo:plan-palette`, repliée par défaut sur téléphone) et se
     replie d'elle-même pendant qu'on trace (mode de dessin armé) ou qu'on peint (`MapView.onPaintStart`), en gardant la ligne
     d'aide et « Terminer » ; le double-clic qui termine un trait ne zoome plus la carte.
     **P-B « Une rangée d'un trait » (07/10/2026, places à la main)** : dans l'outil Places, « + Rangée de places » puis un
     trait sur la carte : des places au gabarit voiturier se posent côte à côte le long du trait, perpendiculaires et
     centrées dessus (`admin/src/lib/plan/manualRow.ts`, codes `M-01`, `M-02`…, zone du point milieu) ;
     `ParkingSpot.manual`, `POST /internal/parkings/:id/plan/spots` (`AddSpotsDto`, 400 `duplicate_code`),
     `DELETE /internal/parkings/:id/plan/spots/:spotId` (409 `not_manual`) ; une régénération ne remplace que les places
     générées ; outil « Supprimer » (une place générée se désactive) ; bord blanc tireté sur la carte.
   - Décision **O-A « File triée » (06/10/2026)** : sur une file de voiturier, les retours doivent décroître de l'allée vers le
     fond ; `domain/files.ts` reconstitue les files (profondeur + position) et score chaque place libre par le nombre de
     voitures à déplacer (`blocking` devant partant après, `blocked` derrière partant avant ; même vague = 2 h) ;
     suggestions de l'Occupation et pré-affectation : d'abord 0 déplacement, puis zone de séjour, puis ajustement serré,
     puis distance ; `Suggestion.moves/blocking/blocked`, planning `stays[].blockedBy` + alerte `blocked`, tableau de bord
     `blocked_return` (retour du jour derrière une voiture partant plus tard) ; libellés « sans déplacement » /
     « N voitures à sortir » (web et app).
     **Plan de l'Occupation web (06/10/2026, maquette validée)** : `SpotState.depth/fileKey` ; `admin/src/lib/plan/files.ts`
     (files, cap des voitures vers l'allée, bande de manœuvre `MANOEUVRE_M` 3 m devant chaque file) ; `MapView` accepte les
     couches `symbol` (`layout`), des icônes SVG (`icons`) et des étiquettes `spot` masquées sous `minZoom` ; voiture vue de
     dessus dans chaque place occupée (couleur de l'état), plaque + nom + retour dès le zoom 19, file de l'arrivée survolée
     avec la place proposée cerclée d'orange et les voitures à sortir en ambre, légende « Proposée · À sortir avant un
     retour · Manœuvre ».
     **D-B « Par durée » (07/10/2026)** : pilules « Par état · Par durée » en tête de l'Occupation ; par durée, chaque voiture
     prend la couleur de la classe de son séjour (court jaune pâle, moyen citron, long ocre, comme les zones du plan ; gris
     hors classe), les places libres montrent leur zone de séjour en pâle, légende adaptée ; la fiche d'une place dit « N nuits ·
     Moyen séjour · place en zone court séjour » ; le serveur ajoute `occupant.nights` et `occupant.stayClass` au tableau
     (`OccupationService.board`, seuils du plan).
   - **Décision S-C « Des files, pas des places » (07/10/2026, « la modélisation est bancale, le voiturier passe son temps à
     déplacer les voitures »)** : sur un parking voiturier l'unité de rangement est la **file** (table `parking_files` : code,
     capacité, trait allée → fond facultatif ; `Reservation.fileId/fileRank`), plus la place. `domain/file-stacks.ts` : une
     voiture entre devant les autres ; file saine = chaque voiture repart avant celles de derrière (2 h de tolérance) ; à
     l'arrivée `rankFiles` choisit 1) la file servant déjà ce jour de retour, 2) l'ajustement serré derrière un retour plus
     tard, 3) une file vide gardée pour ce jour, 4) une file vide libre, 5) une file gardée pour un autre jour, puis celles à
     déplacements, puis les complètes ; `planEmptyFiles` = préparation de la veille (cron `prepare-files` 02:00 UTC, bouton,
     et au premier affichage du jour : files vides gardées pour les gros jours de retour des 14 prochains jours, un tiers reste
     libre). `FileService` (`GET/PUT /internal/parkings/:id/files`, `…/files/choices`, `…/files/from-plan`, `…/files/prepare`,
     `POST /internal/reservations/:id/file`, 409 `file_full` / `file_occupied`). Dès qu'un parking a des files : Occupation web
     (`FilesOccupation.tsx` : « À sortir aujourd'hui » en tête, piles, « Ranger en F07 » avec clés, « Autre file… », retrait)
     et app (`filesMode` du `ProOccupationBloc`, `_FilesSummary`, `_FileArrivalRow`, `_FileCard`, `showFilePicker`), fiches
     « File F07 · 3e depuis l'allée » (web, fiche opérationnelle, app, `TravellerReturn.file`), tableau de bord (`breakdown.movesToday`,
     `parking.storedInFiles`, capacité = somme des files, alerte `blocked_return` depuis les files), « Rendu » / annulé / non venu
     libèrent la file. Éditeur du plan : outil **Files** (un trait = une file, capacité déduite de la longueur, liste modifiable).
     **Suite du 08/10/2026** : barre d'outils Contour · Files · Repères, les outils de l'estimateur repliés sous « Avancé »
     (`PRIMARY_TOOLS` / `ADVANCED_TOOLS` dans `plan/types.ts`) ; « Me proposer des files » (files déduites des places de voiturier,
     sinon passe automatique en peigne puis files ; `AutoStep` `files` à la fin de la passe R-C, marquée dans
     `settings.autoSetupAt` pour ne jamais rejouer d'elle-même, même après une réinitialisation) ; « Réinitialiser… › Files
     seulement » ; une réinitialisation (« Tout le plan », « Places seulement ») efface aussi les places posées à la main
     (`includeManual` de `PUT …/plan/spots`) et « Tout le plan » retire les files vides (08/10/2026, « ces places restent affichées »). **Planning des files** : `GET /internal/parkings/:id/files/planning?from=&days=` (par jour : retours, en
     file / à venir, `filesServing`, `filesKept`, `room`, `missing` ; alertes `missing_room`, `over_capacity`, `unsound`),
     `PUT /internal/parkings/:id/files/:fileId/keep` `{ day | null }` (`ParkingFile.keptByHand`, migration
     `20261008090000_file_kept_by_hand` ; la préparation respecte une file gardée à la main jusqu'à son jour, `isKeptByHand`) ;
     web `FilesPlanningPage.tsx` servie par `/parking/planning` dès que le parking a des files, app : mode files du
     `ProSpotPlanningBloc` (`_FilesPlanningView`). Voyageur : `TravellerReturn.file` affiché dans « Retrouver ma voiture »
     (site `ReturnLive`, app `find_car_page` / `return_block`).
   - **Capacité = places du plan (09/10/2026, « le nombre de places généré doit être pris en compte dans toute
     l'application »)** : `effectiveCapacity` (`domain/capacity.ts`) = capacité des files actives, sinon places actives du
     plan (à la main et réservées comprises), sinon `Parking.totalCapacity` (le chiffre déclaré, gardé pour l'absence de
     plan) ; marge par-dessus (`bookableCapacity`). `CapacityService.nights` le lit dans la même requête (CTE) : réservations
     du personnel, imports, aperçu du formulaire, planning, recherche et réservation du site, paiement tardif ;
     `loadPlanCapacity` (plusieurs parkings en une requête) pour `GET /internal/parking` (`declaredCapacity`,
     `effectiveCapacity`, `capacitySource`), le tableau de bord, la vue du plan, les plannings des places et des files et
     la Plateforme (`places`, annonces) ; `ParkingService.getPrimary` rend la ligne seule (navettes, chiffre d'affaires…),
     `getPrimaryWithCapacity` y ajoute la capacité pour les écrans qui la montrent, et le planning la prend avec ses nuits.
     Réglages web et app : chiffre en lecture seule « Calculé depuis le plan du parking » avec « Ouvrir le plan » (l'app
     recharge au retour) ; éditeur : « Capacité utilisée partout : N places » à la place de « Recalculer la capacité »,
     textes de « Réinitialiser… » qui préviennent du retour au chiffre déclaré (ou aux files) ; plan de l'app : « Files de
     voiturier : N places · utilisées partout » quand les files comptent ; `apply-capacity` reste pour les anciennes
     versions de l'app.
   - Retrouver un véhicule en quelques secondes (plaque, emplacement, emplacement des clés).
   - **« Clés laissées » en un clic (26/10/2026, « pouvoir marquer en un clic qu'une personne a laissé ses clés »)** : sur le
     tableau de bord web, la pilule ambre « Clés ? · Clés laissées » de chaque véhicule sans crochet noté est un bouton (hors de la
     carte cliquable, jamais imbriqué) : un clic enregistre `Reservation.keysLeftAt` (migration `reservation_keys_left`,
     `PUT /internal/reservations/:id/keys` `{ left }`, `reservations:status`, 400 `vehicle_not_on_site` hors statuts sur place,
     `OccupationService.setKeys`, tracé `reservation.keys`), la pilule devient « Clés laissées · 09:47 » (verte), l'alerte
     `keys_missing` s'éteint, fiche, fiche opérationnelle et « Rendre » disent « Clés laissées » tant qu'aucun crochet n'est noté
     (le crochet, posé depuis l'Occupation, l'emporte) ; « Rendu » l'efface avec le crochet (`statusSideEffects`) ; `left: false`
     annule (web : un clic sur la pilule verte « Clés laissées · 09:47 » l'annule, 26/10/2026, « il doit être possible de changer
     l'état des clés laissées »). `DashboardVehicle.keysLeftAt`, `Reservation.keysLeftAt`. **Plazo Pro, direction A (01/11/2026, « dans l'appli il faut pouvoir modifier la clé depuis le tableau de bord ou en modifiant la fiche de réservation », maquettes https://claude.ai/artifact/WHeLKNSZSZXoQXRoLGb8jq)** : sélecteur « Clés ? · Laissées · Crochet n° » (`features/pro_keys` : `KeysControl`, `KeysDataSource` par Dio sans freezed, `PUT …/keys` `{ left, keyHook }`) sur chaque voiture du tableau de bord (à la place de la pastille « Clés ? », tableau relu après un changement) et dans le bloc Véhicule de la fiche réservation tant que la voiture est au parking (`ON_SITE_STATUSES`, `reservations:status`) ; un toucher enregistre, un second toucher sur « Laissées » revient à « Clés ? », « Crochet n° » ouvre un champ pour le numéro, « Clés laissées à 09:47 » dessous ; l'état d'avant revient si le serveur refuse ; `keysLeftAt` sur `DashboardVehicleModel` et `ReservationModel`. Test `keys_control_test.dart`. **Crochet = place (01/11/2026, « Le numéro de crochet correspond au numéro de place », choix « File + rang »)** : des clés laissées sans numéro tapé vont au crochet de la place de la voiture (`services/place-hook.ts`, `placeHookOf` : code de la place « A-12 », ou dans une file son code et la place de la voiture comptée depuis le fond « F07-3 », qui ne bouge pas quand les voitures de devant vont et viennent) : `setKeys` avec `left: true` et sans crochet le pose, et une voiture déplacée (`OccupationService.assign`, `FileService.assign`) emporte ce crochet vers sa nouvelle place, jamais un numéro tapé à part. **Une voiture à crochet a une place (01/11/2026, « Les voitures avec crochets ont une place »)** : au tableau de bord, une voiture dont les clés ont un crochet compte comme placée même sans place ni file enregistrée (`placed` de `DashboardService`) : ni alerte `no_spot`, ni « Sans place », et la colonne place montre le crochet (`spotCode` = place, sinon file, sinon crochet). Tests `dashboard.test.ts`, `files.test.ts`.
   - **Véhicules sur le parking, direction A (26/10/2026, « améliore l'ergonomie d'affichage des véhicules sur le parking, il
     doit être possible de changer l'état des clés laissées », choix « A » des maquettes
     https://claude.ai/artifact/4p2CFzeMX6c1HxgRpXq9pP, section 5)** : `components/dashboard/VehiclesTable.tsx` remplace les cartes
     du tableau de bord web : une ligne alignée par voiture (plaque et client cliquables vers la fiche opérationnelle, place ou
     file avec sa zone, clés, retour « Vol TO 3627 · 21:40 » / heure / jour, badges d'état ; **la plaque est posée au-dessus du nom** en gras sur sa propre ligne, colonne « Plaque · client » qui prend la place laissée par les colonnes fixes, le badge « Sans place » n'est plus doublé dans « État » (26/10/2026, « les noms ne sont pas assez visibles » : le nom était tronqué à une lettre à côté de la carte)), triée par retour, 8 lignes puis
     « Voir les N autres › » ; filtres avec comptage « Tous · Retours du jour · Sans place · Clés ? · Vol en retard »
     (`data-testid="vehicle-filters"`, un filtre vide est caché) et recherche plaque ou nom (accents et tirets ignorés) ;
     **clés en trois positions** (`KeysControl`, groupe « Clés ») : « Clés ? » (ambre : rien) · « Laissées » (vert, titre
     « Clés laissées · 09:47 ») · « Crochet n° » qui ouvre un champ sur place (Entrée ou perte du focus enregistre, Échap
     annule, « Crochet 12 » une fois posé) ; chaque position est un clic : `PUT /internal/reservations/:id/keys` accepte aussi
     `keyHook` (`KeysDto`, absent = inchangé, nul ou blanc = sans crochet ; un crochet vaut clés laissées :
     `OccupationService.setKeys` pose `keysLeftAt`, détails `{ left, keyHook, from }`) ; `adminApi.setKeys(id, { left, keyHook? })`.
     Plazo Pro garde ses tuiles.
   - **« À traiter maintenant » par type (26/10/2026, « compacte… ça prend trop de place », puis « mets plutôt un nombre à
     traiter catégorisé par type de demandes »)** : une pastille par type d'alerte avec son nombre (« 2 Sur place sans place »,
     bordure de la gravité, dans l'ordre du serveur : urgent d'abord ; `AlertList`, `data-testid="alert-kinds"`), rien de déplié
     par défaut ; cliquer une pastille montre ses lignes seules (une ligne dense par alerte : point de gravité, titre · détail,
     « depuis N min », plaque ; `AlertRow`, `alertDetail`), cliquer de nouveau la replie. **Plazo Pro aussi (26/10/2026, « pareil dans Plazo Pro »)** : `_AlertKinds` / `_AlertKindPill`
     (`Key('alert-kind-<kind>')`) sur l'onglet Aujourd'hui, mêmes règles ; test `pro_dashboard_test.dart`.
   - **Planning de Plazo Pro en une liste, direction A (27/10/2026, « le header prend trop de place, pour différencier les
     aller et retour », maquettes https://claude.ai/artifact/G9oXqHvSaNGdARTWAc3t56, « Ajoute une couleur de fond »)** : sur
     téléphone, l'onglet Aujourd'hui › Planning perd le titre, l'horloge et la bande de la semaine : une ligne de date
     `PlanningDateBar` (« ‹ MAR. 27 OCT. › », jour par jour, pilule « Aujourd'hui » citron ou bouton de retour, calendrier),
     puis les pilules « Tout · 22 · ● Dépôts · 9 · ● Retours · 13 » (`TodayFilter`, `planning-filter-*`) et une seule liste
     chronologique (`mergeDay` : rendez-vous, en approche, puis par heure, les deux sens mêlés ; `DayEntry`) ; chaque carte
     porte un fond vert pâle « DÉPÔT » ou indigo pâle « RETOUR » avec un liseré de 4 px et la pastille pleine
     (`TodayRowTile.tagged`) ; ce qui est fait (dépôt dont le client est venu, retour rendu au parking ou clos) est replié
     sous « Déjà passés · N » (`planning-past`, cartes estompées) ; le bandeau d'arrivée « Voir » choisit la pilule du sens.
     Tablette (≥ 760 px) : deux colonnes inchangées ; onglets Arrivées / Retours du chauffeur (`only`) : la même ligne de
     date, listes inchangées. `ProTodayView.initialMode` ; test `planning_list_test.dart`.
     **Le même style partout (28/10/2026, « mets à niveau Plazo Pro avec le style des arrivées, départs »)** : une arrivée est
     verte, un départ indigo, chaque carte a le fond pâle de sa couleur, un liseré de 4 px à gauche et la pastille pleine
     « ARRIVÉE » / « DÉPART » ; le prochain mouvement d'une réservation = son arrivée tant qu'elle est « Attendu », son départ tant
     que la voiture est au parking (`nextMovementOf`). Plazo Pro (`shared/widgets/movement_kind.dart` : `Movement`, `MovementPill`,
     `MovementEdge`) : onglets Arrivées / Départs du chauffeur et deux colonnes de la tablette (cartes teintées, titre à point de
     couleur « Départs », plus « Retours »), liste Réservations (`ReservationTile` : carte teintée, « ARRIVÉE · sam. 4 oct.
     06:30 »), Navette (lignes Aller en vert, Retour en indigo). Espace pro web (`lib/movement.ts`, `components/MovementPill.tsx`) :
     planning du jour (colonnes « Arrivées » / « Départs » à point de couleur, cartes teintées et arrondies, pastille sous l'heure,
     état et vol en pilules), liste Réservations (ligne teintée et pastille datée ; une ligne sans prix reste ambre), fiche
     opérationnelle (pastilles Arrivée / Départ devant les deux dates), véhicules du tableau de bord (colonne « Départ », pastille
     indigo pour un départ du jour). Tests `movement_kind_test.dart`, `MovementPill.test.tsx`.
     **États en pastilles pleines, direction A (05/11/2026, « Sur place et attendu ils ne sont pas assez visibles », maquettes
     https://claude.ai/artifact/Ma1s3a9KAHrWfjMbFkmwif)** : l'état d'une réservation est une pastille pleine, texte blanc, une
     couleur par état : Attendu et Retour demandé ambre `#B45309`, Sur place et De retour au parking vert `#15803D`, Parti en
     navette indigo, Rendu gris, Annulé et Non venu rouge ; web `components/StatusPill.tsx` (planning du jour, aussi sur les
     départs au-dessus du vol, liste Réservations, fiche, fiche opérationnelle), Plazo Pro `shared/widgets/pro_status_pill.dart`
     (`ProStatusPill`, `proStatusBadge` : planning, liste, en-tête de la fiche en grand). Tests `StatusPill.test.tsx`,
     `pro_status_pill_test.dart`.
   - Si voiturier : suivi des clés confiées.

3. **Navette au retour**
   - N° de vol retour saisi à la réservation.
   - Suivi de l'heure d'atterrissage réelle (API de suivi de vols, à choisir).
   - File des clients à récupérer, triée par heure d'arrivée, pour le chauffeur (vue mobile).
   - SMS au client au moment de l'atterrissage (point de rendez-vous, délai).
   - Décisions du 04/10/2026 : **V-A** fiche véhicule complète (modèle, couleur, plaque, places passagers, en service /
     hors service, chauffeur habituel ; `ShuttleVehicle.seats/inService/driverId`, Réglages web et Plus › Véhicules de
     navette dans l'app pro ; au départ d'un trajet, les places limitent les passagers et un véhicule hors service n'est
     pas proposé) ; **T-A** trajets dans les deux sens (`ShuttleTrip.direction` `pickup` vers l'aéroport pour les retours,
     `dropoff` vers le terminal avec les clients arrivés, `GET /internal/shuttle/departures`, fin d'une dépose = statut
     « Parti en navette ») ; **S-A** navette en direct pour le voyageur du jour d'arrivée au jour du retour
     (`GET /public/bookings/:ref/shuttles` : navettes du parking en cours, véhicule, prénom, position, distance au parking
     ou au point de rendez-vous, la sienne repérée ; bloc « Navette » de la réservation dans l'app, interrogé toutes les 12 s ;
     le site n'a pas ce bloc : le SMS d'atterrissage renvoie simplement vers la réservation).
   - Décisions du 05/10/2026 : **V-A** véhicule du jour (`Staff.vehicleId/vehicleSetAt`, `PATCH /internal/staff/me/vehicle`,
     409 `vehicle_taken` ; écran « Mon véhicule aujourd'hui » après le poste Chauffeur puis Plus › Mon véhicule ; présélectionné
     au départ d'un trajet ; un autre poste le rend ; visible du gérant dans Équipe) ; **D-A** dessertes (`shuttle_stops` par
     parking : gare TGV, hôtel… avec coordonnées et consignes ; l'aéroport reste la desserte intégrée = point de rendez-vous ;
     `ShuttleTrip.stopId` + instantané, `Reservation.stopId` ; routes `/internal/shuttle/stops` ; puces « Desserte » au départ
     d'un trajet, bloc « Dessertes de la navette » dans Réglages web, champ « Desserte » d'une réservation) ; **P-A** navettes en
     direct pour toute l'équipe (`GET /internal/shuttle/live` : parking, dessertes, trajets avec position, distance à la desserte
     et au parking ; carte IGN et lignes en tête de l'écran Navette, bandeau sur Aujourd'hui, toutes les 12 s) ; **N-A** pushs
     OneSignal (`Staff.notifyShuttles`, réglage « Navettes » : départ et retour d'une navette, sauf au chauffeur ; au voyageur
     « Votre navette est partie » puis « Votre navette est là » à 150 m de la desserte, via `traveller_devices` enregistrés par
     `PUT /public/bookings/:ref/devices` avec le jeton de la réservation ; app voyageur = seconde app OneSignal,
     `ONESIGNAL_TRAVELLER_APP_ID/_REST_API_KEY`, à défaut celles du personnel).
   - Décisions du 05/10/2026 (soir) : **V-A « Ligne du jour »** et **F-A vol aller suivi** : le vol aller
     (`Reservation.departureFlight`, suivi du décollage dans `departure*` par le même fournisseur, même cache, rafraîchi par le
     cron `track-return-flights` et par la prévision ; champ facultatif sur le site, l'app, la saisie pro et l'import) et deux
     réglages du parking (`terminalLeadMinutes` 120, `landingDelayMinutes` 30) donnent l'heure à laquelle chaque navette doit
     partir ; `domain/shuttle-waves.ts` regroupe en **vagues** (15 min, même sens, même desserte ; passagers face aux places du
     plus grand véhicule en service, « 2 navettes » au-delà) ; `GET /internal/shuttle/forecast?date=` ; page **Navettes**
     (`/pro/navettes`, aujourd'hui / demain / après-demain ; depuis le 06/10/2026 elle porte aussi le **mode chauffeur du web**,
     `ShuttleTripsPanel` : navettes en cours sur la carte IGN avec « Terminer ce trajet » pour le chauffeur ou un gérant, mon trajet avec
     position partagée par le navigateur, « Démarrer un trajet » retours / départs avec véhicule et desserte, comme l'onglet Navette de Plazo Pro) et tuile « Navettes » du tableau de bord (prochaine vague, alertes
     `departure_cancelled`, `departure_delayed`, `wave_overflow`) ; dans Plazo Pro, carte « Ligne du jour » en tête de l'onglet
     Navette avec « Démarrer ce trajet » (sens, desserte et passagers présélectionnés) ; le voyageur voit « navette vers le
     terminal prévue vers HH:MM » (`PublicBooking.outbound`).
   - Décision **F-A du 06/10/2026 (« Ma tournée »)**, remplacée par B le 22/10/2026 (ci-dessous) : l'onglet Navette de Plazo Pro et le mode chauffeur du web en trois
     bandes À emmener · En route · En séjour (retours : À récupérer · En route · Rendus) ; `leaveAt` sur `PickupRow` et
     `DepartureRow`, `DepartureRow.expected` (attendu ; grisé jusqu'au 14/10/2026), `GET /internal/shuttle/staying` (`days[]`, `returnedToday`) ;
     `ShuttleState.band`, `_BandBar` ; `ShuttleTripsPanel` onglets `band-0/1/2`.
     **Planning du chauffeur, direction A (30/10/2026, « en mode chauffeur il faut un planning qui avance aussi ; la liste aller
     retour est redondante », maquettes https://claude.ai/artifact/LHCvDC42RBQ7q2uzwsjLjE)** : dans Plazo Pro, les onglets Arrivées et
     Retours du poste Chauffeur, qui répétaient les listes Aller et Retour de la Navette, deviennent un seul onglet **Planning**
     (`ProDriverPlanningPage`, `/pro/planning`, clé `ptab-planning`) : le planning du gérant sans la barre « Tableau de bord ·
     Planning » (`ProTodayView.planningOnly`), donc la prochaine arrivée et le prochain départ, les retards, puis la liste du jour ; la
     Navette garde Aller · Retour · En route pour cocher et partir. `ProArrivalsPage` / `ProReturnsPage` restent routées (`arrivees`,
     `retours`) sans onglet. Le web n'a pas changé (son mode chauffeur n'avait pas ces onglets). Tests `posts_test.dart`,
     `planning_list_test.dart`.
     **Ligne du jour cohérente avec l'heure (06/10/2026)** : aujourd'hui, seules les vagues à venir sont listées (`ShuttleWavesState.upcoming`,
     une vague est passée si elle est faite ou devait partir il y a plus de 30 min) ; les passées sont repliées sous « N créneaux passés »
     (app `waves-past`, web `waves-past`, heure du serveur) ; le compteur devient « N à venir ».
   - Décision **« Embarquer en un geste » (14/10/2026, « simplifie le process du chauffeur… Une voiture arrivée est
     automatiquement marquée garée si son propriétaire a embarqué » ; maquette validée https://claude.ai/artifact/8dAScBE8MCNNQ8uzgKfJ4g)** :
     le chauffeur coche les clients prévus, « Attendu » compris (`DepartureRow.expected` n'est plus grisé, pilule ambre « Attendu
     HH:MM »), ou les ajoute à la main : « Embarquer » sur l'onglet Arrivées du chauffeur (aujourd'hui, Attendu ou Sur place),
     « Récupérer » sur Retours, « Embarquer » dans « Autres actions » d'une réservation attendue, « Déposer au terminal » de la fiche
     (ligne épinglée quand le client n'est pas dans la liste, retirée et nommée si le départ est refusé : « …, ajouté à la main, a
     été retiré de la sélection : vérifiez sa réservation. ») ; puis « Embarquer et partir · N clients » : le trajet part avec le
     véhicule du jour, sans feuille (ligne « Vito blanc · GH-456-JK · 3 pass. sur 8 » et « Changer » dans l'app ; véhicule du jour
     présélectionné sur le web), et un client encore « Attendu » passe « Sur place » au départ. Serveur : `canBoard(direction,
     { status, arrivalAt }, now)` accepte en dépose un `upcoming` dont l'arrivée est à ±24 h (`BOARDING_CHECK_IN_HOURS`,
     `checksInAtBoarding`) ; `ShuttleService.start` crée le trajet et pointe ces arrivées dans une seule transaction (lignes des
     passagers verrouillées, `trip_already_running` et `already_on_trip` revérifiés, annulation concurrente → 422
     `invalid_passengers` et rien n'est gardé ; historique `reservation.status_changed` avec `via: 'boarding'`) ;
     `Reservation.boardingTripId` (migration `boarding_check_in`, remis à nul au retour à « Attendu ») donne
     `boardingCheckIn { driverFirstName, at }` à la fiche, aux arrivées et voitures de l'Occupation et des files et aux véhicules du
     tableau de bord : « Pointé à l'embarquement par Karim » dans « Arrivées à placer » (web et app) ; la voiture d'un client pointé
     à l'embarquement reste « à placer » (`toPlaceToday`, « Arrivées à placer » de l'Occupation) après la dépose, **sans alerte `no_spot`
     depuis le 12/11/2026** (voir « À garer » plus bas) ; passagers du trajet
     `checkedInAtBoarding` / `arrivedAt` (« Sur place · 09:47 », note « 1 voiture pointée à l'embarquement : le voiturier la
     retrouve dans « Arrivées à placer », avec ses clés. ») ; les attendus des départs remontent à 6 h (un retardataire reste
     embarquable) ; `changeStatus` verrouille la réservation et la relit (un client pointé à l'embarquement n'est pas annulé
     par-dessus son trajet : 400 `invalid_transition`). Web : mêmes règles dans le mode chauffeur de la page Navettes
     (`ShuttleTripsPanel`, `?sens=dropoff&reservation=` accepte un client attendu et l'épingle, refus « trajet déjà en cours »
     pendant son propre trajet ; `lib/boarding.ts`), « Embarquer » dans `NextStep` ; app : `ShuttleBoarding` /
     `ShuttleBoardingRequests` (bascule vers l'onglet Navette), une demande arrivée pendant un départ en cours attend son issue.
   - Décision **B « Aller / Retour » (22/10/2026, « le workflow n'est pas bon. j'ai une liste de personnes selon un planning
     d'arrivée. Je les sélectionne. et je vais les déposer à la gare. pareil au retour » ; maquettes
     https://claude.ai/artifact/4hCVXX8zhe94z4Ax1dqXBZ)** : l'onglet Navette de Plazo Pro et le mode chauffeur du web ont trois
     onglets **Aller · N** (les clients à conduire), **Retour · N** (ceux à aller chercher) et **En route · N**, chaque liste par
     créneau de 15 min de l'heure de départ conseillée (« 14:30 · départ conseillé », « Tout cocher » / « Tout décocher » par
     créneau, les sans heure en dernier) ; plus de sens ni de desserte à choisir avant de partir : **la destination vient de chaque
     réservation** (`Reservation.stopId`, « Desserte » ; l'aéroport sinon), écrite sur la ligne (« vers Gare TGV », « à
     l'aéroport »), et le bouton la dit d'après les personnes cochées (« Partir vers Gare TGV · 6 pers. », « Aller chercher à
     l'aéroport · 3 pers. », « Partir · 5 pers. · 2 destinations » ; le trajet part avec `stopId` = la desserte commune, nulle
     pour un mélange) ; « En route vers Gare TGV · position partagée », « N pers. à bord » / « à récupérer », fins « Clients déposés
     · retour au parking » / « Tout le monde est à bord · retour au parking » ; « client(s) » devient « pers. » (navettes en cours
     aussi) ; pendant un trajet, l'autre onglet attend sa fin. Retirés : « Départs · terminal » / « Retours · aéroport », les puces
     de desserte, la carte « Ligne du jour » de l'onglet (la page Navettes du web la garde), les bandes « En séjour » / « Rendus »
     (`GET /internal/shuttle/staying` n'est plus lu par les apps). App : `ShuttleState.slots/selectedStopId/selectedDestinations`,
     `ShuttleSlotToggled`, `startLabel` ; web : `slotsOf`, `SlotHeader`, onglets `tab-go|back|route`. Serveur inchangé.
   - **Sièges auto pour la navette (24/10/2026, « Pouvoir signaler qu'on a besoin de siège auto pour la navette », choix « B et B »
     des maquettes https://claude.ai/artifact/LwPrcpvfmH7G2dqLXyfmZg : par tranche d'âge, côté voyageur comme côté chauffeur)** :
     `Reservation.childSeatInfant/childSeatToddler/childSeatBooster` (migration `child_seats`, CHECK 0 à 4 chacun),
     `domain/child-seats.ts` (`ChildSeats { infant, toddler, booster }`, bébé jusqu'à 12 mois = siège dos à la route, 1 à 4 ans =
     siège enfant, 4 à 10 ans = réhausseur ; `childSeatsRefusal` : moins de sièges que de passagers, les enfants comptent dans les
     passagers, `child_seats_exceed_passengers` / `child_seats_range` ; `childSeatsSummary` « 1 siège bébé · 2 réhausseurs »,
     `sumChildSeats` pour « À charger avant de partir »). API : `childSeats` sur `PublicBooking`, la fiche et la liste du
     personnel, `PickupRow`, `DepartureRow` et les passagers d'un trajet ; `POST /public/bookings`, `POST/PATCH
     /internal/reservations` acceptent `childSeats` (`ChildSeatsDto`, PATCH : absent = inchangé) ; le voyageur change les siens
     par `PUT /public/bookings/:ref/child-seats` tant que la réservation est « Attendu » (409 `child_seats_locked`, tracé
     `reservation.updated` `by: 'traveller'`) ; mail de confirmation : ligne « Sièges auto : 1 siège bébé, 1 réhausseur (installés
     dans la navette, aller et retour) ». Gratuit, sans réglage du parking ; aucun import ne le lit. **Le voyageur n'est plus bloqué (15/11/2026, « La demande d'équipement bloque » : une réservation d'un passager ne pouvait pas demander de siège bébé)** : `PUT …/child-seats` ajoute les enfants aux passagers quand il le faut (`passengers` = max(passagers, sièges + 1), 9 au plus, tracé dans `reservation.updated`) ; site (`ChildSeatsCard`) et app (`ChildSeatsSheet`) ne contrôlent plus que les nombres. Site et app Plazo : carte
     « Des enfants à bord ? » (interrupteur, trois compteurs) sous Passagers, récapitulatif, bloc « Sièges auto » de Ma réservation
     avec « Modifier » ; espace pro web et Plazo Pro : bloc du formulaire, ligne de la fiche, pastilles « Siège bébé · Siège 1 à
     4 ans · Réhausseur » et « dont N enfants » sur les lignes Aller / Retour / En route du chauffeur, bandeau « À charger avant de
     partir » au-dessus de « Partir ». Tests `child-seats.test.ts`, `public-booking.test.ts`, `shuttle-day.test.ts`.
   - **Voiturier au terminal, direction B (27/10/2026, « certaines réservations sont service Voiturier : récupération du véhicule
     au terminal à l'arrivée et au retour », puis « B et change Dépôt et Retours en arrivée et départ », maquette
     https://claude.ai/artifact/5Xu8o9kZgNxKTjfpG3HxqP avec le petit voiturier indigo)** : `Reservation.handover` `shuttle` | `valet`
     (migration `valet_handover` ; `valetArrivalById/TakenAt`, `valetDepartureById/TakenAt`, `valetArrival/DepartureNotifiedAt`, CHECK :
     courses seulement sur une réservation voiturier) ; `Parking.valetMeetingPoint` (≤ 80, vide = « Terminal 1 · dépose-minute » à LYS,
     sinon « Aéroport · dépose-minute », `valetMeetingPointOf`). Une réservation voiturier n'est jamais dans Aller / Retour du chauffeur,
     la prévision des navettes ni un trajet (422 `invalid_passengers`), jamais « Parti en navette » (`valetStatuses`) ; SMS
     d'atterrissage « Votre voiture vous attend : <point>. ». Deux courses par réservation (`domain/valet.ts`, `ValetService`) :
     arrivée (ouverte tant que « Attendu ») et départ (ouverte de « Sur place » à « De retour au parking ») ;
     `GET /internal/valet/runs` (de 6 h avant à 18 h après, faites du jour ; « Prise » d'abord), `POST
     /internal/valet/runs/:id/:kind/take` (409 `run_taken`), `…/release` (son voiturier ou un gérant), `…/done` (arrivée → « Sur
     place », départ → « Rendu » par `changeStatus` ; une course non prise devient la sienne) ; 400 `not_valet`, 409 `run_closed` ;
     push « Course à prendre · 08:15 · <point> » aux voituriers et gérants (audience `valets`) une fois, 30 min avant de partir,
     par le passage de 15 minutes de `remind-tomorrow` (`valet` dans sa réponse) ; repasser en navette efface les courses.
     Réservable par l'équipe et à la main seulement : ni plazo.fr ni import (exemples de mails voiturier des comparateurs attendus).
     Web : « Prise en charge · Navette | Voiturier au terminal » du formulaire (desserte cachée en voiturier), pastille indigo
     `ValetPill` (`lib/valet-icon.tsx`) sur la fiche, la fiche opérationnelle et le planning, carte « Courses au terminal » du tableau
     de bord (`ValetRunsCard`, cachée sans course), « Rendez-vous du voiturier à l'aéroport » dans Parking › Réglages. Plazo Pro :
     onglet **Terminal** du poste Voiturier (`features/pro_valet`, `ProValetPage`, `/pro/terminal` : À faire · En cours · Faites,
     « Je prends », « Voiture récupérée au terminal » / « Voiture rendue au client », « Je ne peux plus », Appeler ; relu toutes
     les 30 s), choix dans le formulaire, ligne de la fiche, pastille sur le planning, pas d'« Embarquer » pour un voiturier ;
     **planning en une liste renommé** : pilules « Arrivées · Départs » et pastilles « ARRIVÉE » / « DÉPART ». Tests
     `valet.test.ts`, `ValetRunsCard.test.tsx`, `ReservationForm.test.tsx`, `valet_runs_test.dart`.
   - **SMS de confirmation voiturier (22/12/2026, « Il faut un sms de confirmation pour les réservations de voiturier » → « oui
     code-le »)** : une réservation voiturier saisie par l'équipe, importée (mail, fichier) ou passée de la navette au voiturier
     reçoit une fois « <parking> : bonjour Camille, votre service voiturier est confirmé. Dépôt le 23/12 à 08:00 au point de
     rendez-vous : <point du voiturier>. Retour le 30/12 à 18:30. Merci de nous prévenir 10 min avant votre arrivée. Votre
     réservation : <lien court> » (`valetConfirmationSms` de `domain/booking-messages.ts`), par SMS seul (`sendSmsOnly`, genre
     `valet_confirmed`, texte gardé pour les nouveaux essais) par le téléphone du parking, sinon Brevo ; `ValetConfirmationService`
     (`sendOnce` après `create`, `createFromImport` et un PATCH `handover: 'valet'`, puis le passage de 15 minutes `remind-tomorrow`
     › `valet.confirmed` pour le reste, 40 par passage) ; `Reservation.valetConfirmedAt` réservé avant l'envoi (migration
     `valet_confirmation`, qui marque les réservations voiturier d'avant) ; rien pour un dépôt passé, sans mobile, une réservation
     close ou anonymisée, ni quand le message de la veille est déjà parti (réservée le jour même ou après l'heure de la soirée), ni
     depuis le parking de test ou la démo ; « Confirmation voiturier » dans « Messages au voyageur » et les messages envoyés (web et
     Plazo Pro). Test `valet-confirmation.test.ts`.
   - **Voiturier dans le titre du mail (26/12/2026, une réservation voiturier importée en navette → « Dans le titre du mail
     de réservation »)** : un mail de réservation dont l'objet nomme le voiturier
     (« Voiturier », « Valet », « Meet & Greet », « Jockey » ; jamais « sans voiturier », `valetInSubject` de
     `domain/valet-subject.ts`) donne une réservation voiturier, quel que soit le comparateur (`InboundEmailService.analyse` et la
     création depuis un avis de modification) ; une réservation que Plazo a déjà en navette et encore « Attendu » passe en voiturier
     quand ce mail arrive (`createFromImport`, doublon : historique `reservation.updated` `source: 'import_valet'`, puis le SMS de
     confirmation voiturier). Tests `inbound-rules.test.ts`, `import-comparators.test.ts`.
     **Modifications Allopark aussi (28/12/2026, « apprends à reconnaître les résa voiturier de Allopark »)** : Allopark nomme le
     produit voiturier du parking dans l'objet (« … chez Aeroports Parking Lyon Service Voiturier ») ; une modification Allopark dont
     l'objet nomme le voiturier crée la réservation en voiturier, ou passe celle de Plazo en voiturier tant qu'elle est « Attendu »
     (`applyEmailChange`, champ `handover` d'`importChanges`, ligne « Prise en charge : Navette → Voiturier » de la boîte de réception
     et de Plazo Pro, SMS de confirmation voiturier) ; un comparateur ne repasse jamais une réservation voiturier en navette.
   - Décisions **R-B + I-C du 07/10/2026 (« suivi des navettes réglable », règle 1)** : `Parking.shuttleTracking` `off` | `team` |
     `everyone` (`team` par défaut pour un nouveau parking ; les parkings existants et ceux de démonstration à `everyone`),
     `PUT /internal/parkings/:id/shuttle-tracking` (`parking:manage`), `domain/shuttle-tracking.ts` ; bloc « Suivi des navettes »
     de la page Parking (`ShuttleTrackingCard`) et section de Plus › Réglages du parking dans Plazo Pro ; `off` : trajets sans
     position (409 `shuttle_tracking_off`, `sharePosition` faux sur `pickups`, `departures` et le trajet, ni le web ni l'app ne
     demandent la localisation) ; `team` : l'équipe seule, aucune position, distance ni « Votre navette est là » au voyageur, pas de
     navette sur la carte d'accueil ; `everyone` : comme avant. `liveShuttle` sur les résultats et fiches (navette proposée et
     `everyone`) : pilule blanche « EN DIRECT » sur la photo (`LiveShuttlePill` site : depuis Boutique, 11/10/2026, pilule papier
     en coin haut gauche de la photo, capitales encre et point orange qui respire, comme `LivePill` du jour J ; `LiveShuttleTag`
     app) et minibus devant le prix sur la pastille de la carte des résultats.
   - **Photo du point de rendez-vous envoyée, choix A (13/11/2026, « pouvoir uploader la photo du point de rendez-vous »)** : dans
     « Point de rendez-vous du retour » (Parking › Réglages, `ReturnMeetingPointForm`), le champ d'adresse web devient une zone photo
     (`MeetingPhotoField` : vignette avec « Changer » et « Retirer », ou zone « Ajouter une photo » à cliquer ou glisser ; JPEG, PNG ou
     WebP, redessinée en JPEG de 1 600 px au plus par le navigateur, `lib/shrink-photo.ts`) ; `POST /internal/parking/return-meeting-point/photo`
     (octets bruts, 3 Mo, `parking:manage`, `RefuseInDemo`, permis en consultation ; 400 `photo` required · too_large · not_an_image ;
     tracé `parking.meeting_photo_set`) range la photo dans le magasin privé (`Parking.returnMeetingPhotoKey`, migration `meeting_photo`) et
     pose `returnMeetingPhotoUrl` = adresse publique de Plazo `/api/public/parkings/:id/meeting-photo/<nom>` (servie avec un cache public
     d'une semaine, un nouveau nom à chaque envoi ; lue par la page du voyageur et l'en-tête WhatsApp du message de la veille), `DELETE …`
     la retire ; une adresse collée ou un point supprimé efface la photo envoyée (`MeetingPhotoService.forgetUnused`), effacée aussi avec
     le loueur. **Aperçu cassé dans l'espace pro (24/11/2026, capture de l'image brisée)** : la photo est à une adresse de www.plazo.fr et l'espace pro est sur pro.plazo.fr depuis le 17/11 ; l'en-tête `Cross-Origin-Resource-Policy: same-origin` de helmet la faisait rejeter par le navigateur : la route de la photo répond `cross-origin`. Tests `meeting-photo.test.ts`, `ReturnMeetingPointForm.test.tsx`.
   - Décision **E du 06/10/2026 (communication voyageur ↔ parking)** : `Reservation.customerNote` (message à la réservation, ≤ 300),
     `vehicleModel` / `vehicleColour` (site, app, saisie et modification pro, fiche, fiche opérationnelle) ; `ArrivalSignal.note`
     (mot joint à « Je suis en route », « J'arrive dans… », « Je suis au point de rendez-vous », champ sur le site et dans l'app
     `ArrivalNoteChanged` / `ArrivalState.note` ; dans le push et le bandeau) ;
     `returnNoticeKind/Text/At` + `POST /public/bookings/:ref/return/notice` (« Mon vol a du retard », « Bagage perdu », autre ;
     409 `vehicle_not_on_site` ; push `returns` ; `PickupRow.notice`, `TravellerReturn.notice`) ; textes `domain/return-messages.ts`.
   - Décision **B du 06/10/2026 (messages au voyageur)** : confirmation enrichie (vol aller, navette aller, téléphone, rendez-vous
     au retour, étapes du jour du dépôt), rappel la veille (mail, SMS, push ; heure et texte du SMS choisis par le parking depuis
     « SMS de la veille », `ReminderService`, `Reservation.reminderSentAt`),
     push « Votre voiture est garée » (`parkedNotifiedAt`), push « Bon voyage ! » à la fin de la dépose, SMS d'atterrissage pour
     tous les canaux, mail et push de clôture après la remise (`closingSentAt`) ; `domain/booking-messages.ts`,
     `services/traveller-messages.service.ts` ; un message n'échoue jamais l'action qui le déclenche.
   - **WhatsApp aux voyageurs, SMS en repli (03/11/2026, « Pour envoyer des messages WhatsApp », « Plazo envoie par WhatsApp »,
     « On va passer par un compte business WhatsApp », « Et les SMS en repli » ; maquettes
     https://claude.ai/artifact/3nwfqZj6WGWwWooC2jbLKf, direction A)** : la confirmation, le rappel de la veille et le rendez-vous à
     l'atterrissage (`WHATSAPP_KINDS`) partent d'abord par WhatsApp, depuis le numéro WhatsApp Business de Plazo (API Cloud de Meta,
     `WhatsappService`, `domain/whatsapp.ts`) quand le parking l'a allumé (`OperatorSmsSettings.whatsappEnabled`, migration
     `whatsapp_messages` ; **allumé pour tous les parkings depuis le 10/11/2026**, « pour tous les parkings » : défaut vrai, migration
     `whatsapp_on_for_all`, un loueur sans ligne de réglage compte allumé, seul un gérant l'éteint) : un seul modèle « Utilitaire » `plazo_message` (`Message de {{1}} pour votre réservation {{2}} :` / `{{3}}` / `Merci d'avoir choisi votre parking avec Plazo.`, Meta refusant un modèle qui finit par une variable :
     parking, référence, texte du SMS mis sur une ligne par `whatsappParam`) ; `SmsService.sendTravellerSms` essaie WhatsApp puis
     `sendSmsOnly` ; repli SMS une seule fois (ligne réservée) quand Meta refuse à l'envoi, le webhook dit `failed`
     (`POST /public/whatsapp/webhook`, signé `X-Hub-Signature-256` avec `WHATSAPP_APP_SECRET` ; `GET` répond au contrôle de Meta avec
     `WHATSAPP_VERIFY_TOKEN`) ou rien n'est remis après 5 minutes (passage de 15 minutes de `remind-tomorrow`, `whatsapp` dans sa
     réponse) ; sans canal SMS, WhatsApp seul. Table `whatsapp_messages` (numéro, état `sent` · `delivered` · `read` · `failed` ·
     `fallback`, code de Meta, `fallbackText` gardé 2 h au plus, lignes purgées à 30 jours). Code de signature et tests toujours par SMS.
     Routes `GET/PUT /internal/whatsapp/settings` (`{ available, enabled, smsFallback, month }`, 409 `whatsapp_unavailable`),
     `POST /internal/whatsapp/test` (502 avec le code de Meta). Web : carte « WhatsApp aux voyageurs » au-dessus des SMS dans Parking ›
     Réglages (`WhatsappCard`). Variables `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`
     (marche à suivre chez Meta dans le README) ; politique de confidentialité (Meta parmi les prestataires et les transferts). Pas
     encore : le choix par le voyageur (B), les réponses WhatsApp (non lues). Tests `whatsapp.test.ts`, `WhatsappCard.test.tsx`.
     **Modèle propre à un parking (09/11/2026, « voici le message que je veux envoyer, il y aura aussi une photo »)** :
     `WHATSAPP_TEMPLATES` (JSON, sans secret ; `parseTemplateRules`, `templateRuleFor` de `domain/whatsapp.ts`) donne, pour un loueur
     (id ou slug de son adresse de réception) et un genre de message, un modèle approuvé, une image d'en-tête (https, servie par le
     site depuis `site/public/whatsapp/`) et l'ordre des variables (`firstName`, `arrivalDate` « mardi 10 novembre », `arrivalTime`,
     `parking`, `reference`, `text`) ; `WhatsappService.sendTemplate` ajoute le bloc `header` image ; sans règle ou sans réservation,
     `plazo_message` comme avant ; le test « M'envoyer un test » prend le modèle du rappel quand il existe. Premier : `apl_rappel_veille`
     (APL Parking Lyon, photo `apl-parking-lyon-entree.jpg`).
     **Modèle de la veille avec la photo (09/11/2026, « la photo du point de rendez-vous »)** : sans règle propre au parking, avec `WHATSAPP_REMINDER_TEMPLATE`
     (modèle approuvé chez Meta, en-tête Image, 16 variables numérotées, `REMINDER_TEMPLATE_VARIABLES` de `domain/whatsapp.ts`),
     le message de la veille part par ce modèle : photo du point de rendez-vous du retour (`returnMeetingPhotoUrl`, https
     seulement, `whatsappImage`) et les valeurs des variables du SMS de la veille, chacune sur une ligne et jamais vide (« - »,
     `reminderTemplateParams`) ; sans photo, le modèle commun `plazo_message` ; le SMS de repli reste le texte du parking
     (`TravellerSms.whatsapp`, `SmsService.reminderWhatsapp`). Marche à suivre dans le README. Test `whatsapp.test.ts`.
     **Dépôt et rendez-vous (10/11/2026, « il y a le point de rendez-vous pour déposer la voiture et le point de rdv à
     l'aéroport/gare »)** : l'en-tête est la photo du parking où la voiture est déposée demain (première photo de la fiche),
     celle du point de rendez-vous du retour seulement sans photo de fiche (`reminderImage`) ; une réservation servie à une
     desserte (gare TGV, hôtel) a {rendez-vous} et {consignes} de cette desserte, SMS compris (`loadParkingValues(parkingId,
     stopId)`, `parkingValuesOf(…, stop)`). En production : `WHATSAPP_REMINDER_TEMPLATE=apl_rappel_veille` (modèle à 16
     variables validé le 10/11/2026), `WHATSAPP_TEMPLATES=[]`. **Un seul texte, celui du modèle, choix B (11/11/2026, « le message
     de la veille doit se baser sur le modèle défini chez Meta »)** : `REMINDER_TEMPLATE_BODY` de `domain/whatsapp.ts` (le corps
     approuvé mot pour mot ; à changer seulement après une nouvelle validation chez Meta), `reminderTemplateText` (les variables
     nommées) ; quand `WHATSAPP_REMINDER_TEMPLATE` est posé et WhatsApp allumé (`SmsService.usesMetaReminder`), le SMS de repli et
     « M'envoyer un test » prennent ce texte rempli (`renderMetaReminder`, « - » pour une valeur vide) au lieu du texte du
     parking ; `board.meta { name, text }` ; page « SMS de la veille » : carte « Le message » en lecture seule
     (`MetaMessageSection`, « Modèle validé chez Meta », compte de SMS du repli), aperçu avec les vraies valeurs. **Lu chez Meta
     (11/11/2026, « importe le modèle dans Plazo »)** : `WhatsappService.templateBody(name)` lit le corps du modèle approuvé
     (`GET /{WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?name=…`, langue de `WHATSAPP_TEMPLATE_LANGUAGE`, gardé 10 minutes
     par instance, le dernier lu gardé si Meta ne répond pas), `SmsService.metaReminder()` → `{ name, text, source: meta | copy }`
     (la copie `REMINDER_TEMPLATE_BODY` sans compte ni réponse) ; la page dit « Texte lu chez Meta » ou « Meta ne répond pas ».
     En production : `WHATSAPP_BUSINESS_ACCOUNT_ID=29263917689887521` (compte « Benford »). **« Message de la veille », choix A
     (11/11/2026, « tu parles toujours de SMS alors qu'il y a aussi WhatsApp, réorganise en plus fluide »)** : menu, titre et
     textes de la page disent « message » (WhatsApp, SMS en repli) ; réglages sur une ligne (envoi automatique, heure, « Envoyé
     depuis : WhatsApp · SMS en repli : … ») ; les soirées en pastilles défilantes ; avec WhatsApp, les départs de la soirée à
     gauche (client, canal et mobile dans une cellule, message avec sa pastille WhatsApp / SMS) et à droite « Le message » :
     bulle WhatsApp (place de la photo, texte rempli), d'où vient le texte, SMS du repli, « Voir le modèle » repliable et
     « M'envoyer un test » ; sans WhatsApp, l'éditeur du texte du parking comme avant. **Modèle générique (11/11/2026,
     « variabilise au max… c'est un message générique », d'après le message d'APL)** : `plazo_message_veille`
     (`GENERIC_REMINDER_TEMPLATE`, `GENERIC_REMINDER_BODY`, 17 valeurs `GENERIC_REMINDER_VARIABLES` ; `reminderLayout(name)` donne
     l'ordre des numéros de chaque modèle, les 16 d'avant pour `apl_rappel_veille` / `plazo_rappel_veille`) ; dans Plazo, une
     seule accolade et des noms (`{prénom}`), les numéros `{{1}}` chez Meta seulement. Nouvelles variables : `{horaires}`
     (horaires de la fiche), `{gps}` (« 45.71984 N, 5.07674 E », point de rendez-vous ou desserte, `gpsLabel`), `{conditions}`
     (frais de nuit puis `Parking.travellerConditions`, `conditionsLabel`), `{chauffeur}` (`Parking.driverPhone`) ; champs
     « Téléphone du chauffeur » et « Conditions pour vos clients » de Parking › Réglages (`PATCH /internal/parkings/:id`,
     migration `parking_message_fields`, CHECK 30 / 400, conditions ramenées sur une ligne) ; **liste à puces (12/11/2026, « pouvoir ajouter ces conditions dans les messages »)** : `oneLineConditions` découpe les lignes et les puces « * », « • », « - » (collées dans le champ d'une ligne aussi) et les joint par « ; », sans l'astérisque que WhatsApp mettrait en gras ; `conditionsLabel` n'ajoute pas les frais de nuit quand le texte du parking nomme déjà la même plage (« entre 22h et 6h »). **Suppléments paramétrables, choix A (12/11/2026, « les conditions pénalisantes doivent être paramétrables », maquettes https://claude.ai/artifact/4c2ADHZtb2uCSPsMhHjhQf, « A puis B »)** : carte « Suppléments et conditions » de Parking › Réglages (`SurchargesCard`, gérants, lecture seule en démo) : retard au rendez-vous (au-delà de N minutes, montant, précision), prise en charge ou restitution de nuit (heures = `Parking.nightStart/nightEnd`, celles des frais de nuit de « Mes tarifs », réglées une seule fois), dépannage (montant, précision) et jusqu'à 6 suppléments du parking (nom, montant), chacun allumé ou non, aperçu « Ce que lit le client » ; `Parking.surcharges` (JSON, nul = jamais réglé ; migration `parking_surcharges`), `domain/surcharges.ts` (`surchargesOf`, `validateSurcharges`, `surchargeSentence`, `surchargesLine`, `surchargeConditions`), `GET/PUT /internal/parkings/:id/surcharges` (`SurchargeService`, `parking:manage`, `RefuseInDemo`, 400 par champ `surcharges.late.minutes`…, `night.start`, tracé `parking.surcharges_updated`) ; une fois réglés, {conditions} = les phrases des suppléments allumés (à la place de la phrase des frais de nuit), puis le texte libre « Autres conditions pour vos clients » ; `PublicBooking.parking.conditions` : ligne « À savoir : … » du mail de confirmation et bloc « À savoir » de Ma réservation sur le site. Rien n'est prélevé tout seul. **B, le supplément appliqué sur la réservation (12/11/2026)** : bloc « Suppléments » de la fiche réservation web (`BookingSurchargesCard`, caché quand le parking n'en propose aucun et qu'aucun n'est appliqué) : encart ambre « Retard de 48 min au rendez-vous » quand la voiture a été déposée plus de N minutes après l'heure prévue (`lateSuggestion` : `arrivedAt` − `arrivalAt`), « Appliquer 10 € » ou « Non » (`Reservation.surchargeSuggestionDismissedAt`), les suppléments allumés en un clic, « Autre montant… » (nom et montant), la liste avec « ajouté par Karim à 22:04 » et « Retirer », « À encaisser au parking » ; table `reservation_surcharges` (migration `reservation_surcharges` : `kind` late · night · breakdown · custom · other, nom et montant figés, CHECK), `ReservationSurchargeService`, `GET/POST /internal/reservations/:id/surcharges` (`{ key }` ou `{ label, amountCents }`, 409 `not_offered` · `reservation_closed`), `DELETE …/:surchargeId`, `POST …/dismiss` (`reservations:status`) ; tracés `surcharge.added` / `surcharge.removed` (Historique : « a ajouté un supplément · Dépannage ») ; comptés dans le chiffre d'affaires (`surcharges { count, totalCents }` de `GET /internal/revenue`, ligne « Suppléments » de la page, tuile et mois par mois) et lignes « Supplément » de la facture. Le retard n'est repéré qu'au dépôt (pas encore au retour). **Plazo Pro (12/11/2026, « fais B dans Plazo Pro aussi »)** : même bloc sur la fiche réservation et dans la feuille « Rendre » (`features/pro_surcharges` : `SurchargesCard`, `compact` dans « Rendre », `SurchargesDataSource` par Dio sans freezed ; retard proposé, ajout d'un toucher, « Autre montant… », « Retirer », « À encaisser au parking ») ; test `surcharges_card_test.dart`. Pas encore : l'app Plazo (Ma réservation). Tests `surcharges.test.ts`, `SurchargesCard.test.tsx`, `BookingSurchargesCard.test.tsx`. **Test par WhatsApp (11/11/2026, « je ne reçois pas le message WhatsApp », « le lien n'est pas bon dans le test »)** : « M'envoyer un test » de la page part par le modèle de la veille et sa photo (`reminderTestWhatsapp`, `reminder_test` essayé par WhatsApp quand il porte ses valeurs), SMS en repli ; **ou en SMS seul (14/11/2026, « Pouvoir envoyer le test du message de la veille par sms »)** : boutons « Test WhatsApp » · « Test SMS » de la carte « Le message » (`reminder-test-whatsapp`, `reminder-test-sms`), `channel: 'sms'` de `POST …/reminders/test` → `sendSmsOnly` avec le texte du repli  ; la photo en tête du SMS (14/11/2026, son adresse ajoutée au début du SMS de repli) a été retirée le jour même (« enlève le lien de la photo dans le message ») ; **les pénalités en fin de SMS (14/11/2026, « Ajoute les pénalités dans le sms »)** : le SMS de la veille (texte du parking ou modèle de Meta, envoi réel et test) finit par « À savoir : » et les suppléments et conditions du parking (`{conditions}`, `withConditions` de `sms.service.ts`), sauf s'il n'y en a pas ou que le texte les dit déjà ; WhatsApp inchangé ; le lien de l'exemple est le vrai lien du départ de la soirée, sinon la page « Ma réservation » (plus de faux code `R7KQ2M-XXXXXXXX`).
     **Par SMS seulement, et tout de suite le jour même (15/11/2026, « utilise l'envoi sms maintenant pour les sms de la veille »,
     « quand c'est réservé le jour même envoi juste après la réservation »)** : le message de la veille (`booking_reminder`,
     `reminder_test`) ne passe plus par WhatsApp (`sendTravellerSms` → `sendSmsOnly`) sauf avec `WHATSAPP_REMINDER=on`
     (`whatsappConfig().reminderByWhatsapp`) ; son texte reste celui du modèle de Meta quand il est posé (`usesMetaReminder`) ;
     `board.whatsapp` et `GET …/reminder` › `whatsapp` à faux : la page dit « envoyé par SMS », sans photo ni test WhatsApp, la fiche
     « Envoyer le SMS ». Une réservation faite le jour du dépôt (avant l'heure du dépôt, soirée non en pause) reçoit son SMS juste
     après (`reminderDueAt` → `{ at: createdAt, sameDay: true }`, `ReminderService.sendSameDayNow` après `create`, `createFromImport`
     et le paiement d'une réservation Plazo, puis le passage de 15 minutes en filet), à toute heure, le SMS seul (ni mail ni push
     « À demain »), « À demain » / « Bonsoir » devenus « À tout à l'heure » / « Bonjour » (`sameDayWording`). Tests
     `reminders.test.ts`, `whatsapp.test.ts`, `RemindersPage.test.tsx`.
     **Boîte « Messages WhatsApp », direction A (12/11/2026, « une boîte de réception des messages envoyés par WhatsApp »,
     maquettes https://claude.ai/artifact/E2oye5And3wLVphw6rE5ko)** : le webhook de Meta (champ `messages`, déjà abonné) porte aussi ce
     que les voyageurs écrivent au numéro de Plazo ; `inboundMessagesOf` (`domain/whatsapp-inbox.ts` : texte, photo, vocal, vidéo,
     document, position, réponse de bouton, nom du profil) puis `WhatsappInboxService.receive` (appelé par `handleWebhook`, une fois
     par `waMessageId`) : la conversation (`whatsapp_conversations`, une par loueur et numéro, index uniques partiels ; migration
     `whatsapp_inbox`) va au loueur et à la réservation du dernier WhatsApp que Plazo a envoyé à ce numéro (45 jours), sinon d'une
     réservation de ce téléphone en cours ou des 30 derniers jours (9 derniers chiffres), sinon « Numéro inconnu » (`operatorId` nul,
     plateforme seulement, `POST …/inbox/:id/attach { reference }` la rattache, fusionnée avec la conversation existante) ; messages
     `whatsapp_inbox_messages` (`in` / `out`, texte ≤ 4 096, `mediaId`, état d'une réponse suivi par les mêmes webhooks,
     `applyStatus`), gardés 30 jours (purge de nuit avec les autres WhatsApp). Notification nouvelle `whatsapp` « Message WhatsApp ·
     Camille Martin » (cloche, navigateur, téléphone des gérants et de l'accueil ; `reservations:manage` ; cible
     `/reservations/whatsapp?c=`). Routes (`reservations:manage`) : `GET /internal/whatsapp/inbox?view=unread|all|handled|unknown`
     (`counts`, `unknown` nul hors plateforme), `GET …/inbox/:id` (marque lu ; avec les WhatsApp envoyés par Plazo à la réservation,
     `sent`), `POST …/:id/reply { text }` (texte libre, `RefuseInDemo`, 409 `window_closed` après les 24 h de Meta, 502 avec le code
     de Meta, tracé `whatsapp.reply`), `POST …/:id/handle|unhandle`, `GET …/inbox/messages/:messageId/media` (photo ou vocal relus
     chez Meta avec le jeton, 4 Mo, 413 `media_too_large`, 404 `media_gone`) ; `nav/counts` › `whatsapp`. Web : Réservations ›
     « Messages WhatsApp » (`WhatsappInboxPage`, compteur ambre) : pilules Non lus · À traiter · Traités · Numéro inconnu, liste à
     gauche, conversation à droite façon WhatsApp avec les messages de Plazo (« Veille du dépôt envoyé par Plazo · lu ✓✓ »), réponse
     avec « Réponse libre possible jusqu'à … », sinon « Appeler le … », « Marquer comme traité » ; sur téléphone la liste puis la
     conversation ; bloc « Conversation WhatsApp » dans « Messages au voyageur » de la fiche (`conversation` de
     `GET …/reservations/:id/messages`). Tests `whatsapp-inbox.test.ts`, `WhatsappInboxPage.test.tsx`. **Envoyés (12/11/2026, « Affiche aussi
     les messages envoyés »)** : `WhatsappMessage.body` (texte lu par le voyageur, gardé avec la ligne 30 jours ; migration
     `whatsapp_sent_body`, CHECK 4 096) ; `GET /internal/whatsapp/sent` (`reservations:manage`, 300 au plus : genre, état, texte, numéro,
     réservation, `conversationId` du numéro, `smsFallback`), `counts.sent` de la boîte, `sent[].text` de la conversation ; pilule « Envoyés · N »
     (web `wa-sent-list`, `?vue=sent` ; « Texte non gardé » avant ce jour, « Voir la conversation › ») et texte dans les bulles « … envoyé par
     Plazo » ; politique de confidentialité (messages écrits au numéro de Plazo, 30 jours). **Plazo Pro (12/11/2026, « ajoute la boîte WhatsApp
     dans Plazo Pro »)** : `features/pro_whatsapp` (`WhatsappInboxDataSource` par Dio sans freezed), `/pro/whatsapp` (`ProWhatsappInboxPage` :
     Non lus · À traiter · Traités · Envoyés) et `/pro/whatsapp/:id` (`ProWhatsappConversationPage` : bulles, messages de Plazo, photo ouverte
     dans l'app, vocal et document sur le web, réponse dans les 24 h sinon « Appeler », « Marquer comme traité », « Ouvrir la réservation ») ;
     Plus › Accueil › « Messages WhatsApp » avec le nombre de non lus (`WhatsappUnreadBadge`, `nav/counts`) ; la cloche et le push
     (`type: 'whatsapp'`, `conversationId`) ouvrent la conversation. Test `whatsapp_inbox_test.dart`. **« Écrire au parking » depuis l'app Plazo (12/11/2026,
     « après avoir importé ma réservation je peux écrire directement au parking et ça arrive en conversation WhatsApp de Plazo Pro »,
     choix « Dans l'app »)** : carte « Écrire au parking » de Ma réservation (`features/parking_messages` : `ParkingMessagesCard`, fil relu
     toutes les 15 s, `ParkingMessagesDataSource` par Dio avec le jeton de la réservation ; tout statut sauf attente de paiement et annulée) ;
     `GET|POST /public/bookings/:ref/messages` (`x-booking-token`, 2 000 caractères, `parkingMessageLimiter` 20 par 15 min, 409 `anonymized`)
     → `WhatsappInboxService.travellerWrite` : le message (`WhatsappInboxMessage.channel` `app`, `reservationId` ; migration
     `whatsapp_app_messages`, CHECK) va dans la conversation du loueur et du numéro du voyageur (9 derniers chiffres, sinon `app:<id>` sans
     numéro, `appConversationPhone`), `lastAppAt`, non lu, push et cloche « Message · <client> » ; le voyageur voit toute la conversation
     (« Dans la même conversation » → « Tout dans l'app du client », 12/11/2026 ; `travellerThread`) : ses messages WhatsApp du numéro
     (de 2 jours avant la réservation à 30 jours après le retour), ceux de l'app pour sa réservation, les réponses de l'équipe des deux
     canaux et les messages envoyés par Plazo à la réservation (`from: 'plazo'`, `kind`, texte gardé), chacun avec son canal ; bulles
     « WhatsApp » et « Message de la veille » dans la carte. **Cloisonnement (12/11/2026, « les parkings ne doivent pas voir les messages des autres
     parkings et de leurs clients »)** : toutes les routes de la boîte sont filtrées par loueur ; un WhatsApp d'un numéro client de plusieurs
     parkings (WhatsApp envoyés depuis 45 jours, réservations en cours ou des 30 derniers jours) ne va à aucun d'eux, sauf s'il cite le
     numéro d'une de leurs réservations (référence Plazo ou du comparateur) : sinon « Numéro inconnu » pour la plateforme (`place`). Réponse de l'équipe : `replyBy` de la vue (`replyChannelOf` : l'app quand le dernier
     message du client vient de l'app ou que les 24 h de Meta sont passées après un message de l'app, sinon WhatsApp dans les 24 h, sinon
     un appel) ; dans l'app, rien chez Meta, push « Message de <parking> » (`type: 'parking_message'`, ouvre Ma réservation). Web et Plazo
     Pro : depuis la passe de sécurité du 13/11/2026, le fil de l'app ne montre plus le WhatsApp du numéro et un message de l'app a sa propre
     conversation `app:<réservation>` (voir « Sécurité ») ; pastille « App Plazo » sur ces messages, barre de réponse « Le client vous a écrit depuis l'app Plazo… ». Le site n'a pas la
     carte. Tests `whatsapp-inbox.test.ts`, `WhatsappInboxPage.test.tsx`, `parking_messages_card_test.dart`, `whatsapp_inbox_test.dart`.
     **« Écrire au client » depuis Plazo Pro (13/11/2026, « Ajoute l'envoi par WhatsApp et par le numéro Plazo dans l'App pro », choix
     « Écrire depuis Plazo »)** : bouton bulle `res-write` du bloc Contact de la fiche réservation (`reservations:manage`, à côté d'Appeler et
     SMS du téléphone de l'équipe) → feuille `WriteToTravellerSheet` (`features/pro_whatsapp`) : WhatsApp du numéro Plazo ou SMS du parking,
     message de 900 caractères au plus ; dans les 24 h de Meta après le dernier WhatsApp du client, texte libre ; sinon dans le modèle commun
     `plazo_message` (« Message de <parking> pour votre réservation <réf> : » … « Merci d'avoir choisi… », lignes montrées autour du champ) ;
     le message rejoint la conversation du loueur et de ce numéro (créée au besoin) dans « Messages WhatsApp », où arrive la réponse ;
     WhatsApp refusé → SMS du parking (`sendSmsOnly`, genre `staff_message`), « SMS envoyé à la place ». Serveur `StaffMessageService` :
     `GET /internal/reservations/:id/write` (`whatsapp { available, freeUntil, frame }`, `sms { available }`, `canWrite`, `refusal`
     no_phone · no_channel · anonymized) et `POST …/write { text, channel }` (`RefuseInDemo` ; 400 `text`, 409 `no_phone` ·
     `whatsapp_unavailable` · `anonymized`, 502 `sms_failed` / code de Meta) → `{ channel, via: text · template · sms, conversationId,
     fallback }` ; tracé `traveller.message_sent` (« a écrit au client » dans l'Historique, groupe Messages ; `whatsapp.reply` aussi).
     **SMS et appel avec son propre téléphone, choix A (13/11/2026, « pouvoir depuis la conversation WhatsApp basculer sur l'envoi
     d'un SMS ou un appel avec son propre téléphone », maquettes https://claude.ai/artifact/7H1jYTP1vR68z8u2W1Qevj)** : en tête de la
     conversation, une icône SMS (`wa-sms`, `sms:` : l'appli SMS du téléphone sur ce numéro) à côté de l'appel (`wa-call`, `tel:`) ;
     Plazo Pro `ProWhatsappConversationPage` (`_sms`, `whatsapp_inbox.sms` dans les neuf langues), web `OwnPhoneActions` de
     `WhatsappInboxPage` (numéro, SMS, appel et « Copier le numéro » pour un ordinateur) ; rien pour une conversation de l'app sans
     numéro ; le SMS part du téléphone du membre, sa réponse n'arrive pas dans Plazo. Tests `whatsapp_inbox_test.dart`,
     `WhatsappInboxPage.test.tsx`.
     **Barre des messages, choix A (13/11/2026, « sur le web mets une barre latérale de message comme Facebook », maquettes
     https://claude.ai/artifact/LiooeN3fnHrkGLSfHPCMpo)** : sur un écran large (dès `xl`, 1 280 px), une barre à droite de chaque page
     de l'espace pro (`components/messages/MessagesSidebar.tsx`, `lib/messages-bar.ts`, montée dans `AdminLayout`, `reservations:status`,
     absente de la page Messages) liste les conversations de « À traiter » (non lues d'abord, `sortForBar` ; initiales, point vert quand
     le client a écrit depuis moins de 24 h, `wroteRecently` ; recherche sans accents par nom, numéro ou référence ; relue toutes les
     15 s) ; un clic ouvre une fenêtre en bas de l'écran (`Thread` de `WhatsappInboxPage` avec `docked` : appeler, ouvrir la
     réservation, « Réduire », « Fermer », réponse et « Marquer comme traité » comme sur la page), deux au plus (`MAX_OPEN`), les
     autres réduites en onglets (4 au plus) ; « Replier » la ramène à une colonne de pastilles avec le nombre de non lus (gardé dans
     le navigateur, `plazo:messages-bar-collapsed`). Téléphone : l'onglet « Messages » comme avant. Test `MessagesSidebar.test.tsx`.
, « Le chauffeur doit pouvoir le faire aussi »)** : les deux routes `…/write` demandent
     `reservations:status` (chauffeurs et voituriers compris) et le bouton de la fiche suit. **La boîte aussi (13/11/2026,
     « Le chauffeur y a droit »)** : les routes de « Messages WhatsApp » (liste, Envoyés, conversation, médias, réponse,
     traité ; le rattachement d'un numéro inconnu reste à l'accueil et aux gérants), `nav/counts` › `whatsapp`, la page web,
     l'entrée de Plus › Chauffeur dans Plazo Pro et la notification `whatsapp` (cloche du chauffeur d'office) passent à
     `reservations:status`. Le web n'a pas encore le bouton. Tests
     `whatsapp-inbox.test.ts`, `whatsapp_inbox_test.dart`.
     **Un numéro WhatsApp par parking, chemin 1 (14/11/2026, « Un compte WhatsApp Business par parking », « regrouper tous les
     frais sous Benford Tech », « le nom affiché est toujours Plazo », « ne casse pas l'existant jusqu'à ce que ce soit
     fonctionnel », maquettes https://claude.ai/artifact/Je3eFB8AcgzoAocy9q2xz4)** : la plateforme ajoute le numéro d'un parking au
     compte WhatsApp Business de Benford Tech (`WHATSAPP_BUSINESS_ACCOUNT_ID`, nom affiché « Plazo », Meta facture tout à Benford
     Tech), table `operator_whatsapp_numbers` (`OperatorWhatsappNumber`, migration `whatsapp_numbers` : `status` requested · added ·
     code_sent · registered · active · paused, `phoneNumberId` unique, `nameStatus` / `metaStatus` / `quality` lus chez Meta) ;
     `WhatsappNumberService` (`domain/whatsapp-number.ts` : `splitPhone` → cc et numéro national, `registrationPin` = PIN à deux
     étapes dérivé de `SECRET_KEY`, jamais gardé, `statusAfterCheck` : registered → active quand le nom est APPROVED et le numéro
     CONNECTED). **Seul un numéro `active` sert à envoyer** (`senderFor` ; `sendTemplate(…, { from })`, `sendText(…, from)`) ; tout
     autre état, une erreur ou aucune ligne : le numéro de Plazo comme avant (`WhatsappMessage.fromPhoneNumberId` nul). Un message
     reçu sur le numéro d'un parking (`metadata.phone_number_id`, `InboundWhatsapp.toPhoneNumberId`) va à ce parking seul
     (`placeIn`), jamais en « Numéro inconnu » ; `WhatsappConversation.phoneNumberId` = le numéro écrit par le voyageur, d'où part
     la réponse libre (boîte « Messages » et « Écrire au client » ; le modèle part du numéro actif du parking). Parking :
     `GET /internal/whatsapp/settings` › `number`, `POST /internal/whatsapp/number/request` (« Demander mon numéro WhatsApp »,
     `RefuseInDemo`) → ligne « À traiter » `whatsapp_requested` de la plateforme ; carte `WhatsappNumberCard` sous « WhatsApp aux
     voyageurs ». Plateforme (`PlatformAdminMiddleware`) : `GET|POST|DELETE /internal/platform/operators/:id/whatsapp-number`
     (`{ phone }` → `POST /{WABA}/phone_numbers` avec `verified_name: "Plazo"`), `…/link` (`{ phoneNumberId }` d'un numéro ajouté
     dans WhatsApp Manager), `…/code` (`{ method: SMS | VOICE }`), `…/verify` (`{ code }` → `verify_code` puis `register`), `…/check`,
     `…/pause`, `…/resume` ; onglet « WhatsApp » de la page du loueur (`OperatorWhatsappPanel`) ; « Retirer » oublie le numéro (il reste
     chez Meta). Le passage de 15 minutes relit les numéros enregistrés ou actifs (`checkAll`, `numbers` dans la réponse `whatsapp`
     de `remind-tomorrow`). Erreurs 409 `number_exists` · `number_taken` · `number_not_waiting` · `number_not_active` ·
     `number_not_paused`, 404 `no_number` · `number_not_in_account`, 502 avec le code de Meta. Reste à décider : frais compris dans
     l'abonnement ou refacturés. Tests `whatsapp-numbers.test.ts`, `WhatsappNumberCard.test.tsx`, `OperatorWhatsappPanel.test.tsx`.
     **SMS écrits au téléphone du parking (14/11/2026, « faudrait que les sms écrits au numéro du parking arrivent sur la
     messagerie de Plazo aussi »)** : pour un parking qui envoie ses SMS par son propre téléphone (appli SMS, mode `gateway`), Plazo
     inscrit aussi le webhook `sms:received` (`plazo-received`, `SMS_REGISTERED_EVENTS` de `domain/sms-webhook.ts`, `parseReceivedSms` ;
     migration `inbox_sms` : `phoneWebhooksSetAt` remis à nul pour réinscrire au passage de 15 minutes) ; `SmsService.handleGatewayWebhook`
     passe un SMS reçu à `WhatsappInboxService.receiveSms` : rangé une fois par message de la passerelle (`waMessageId` `sms:<loueur>:<id>`),
     dans la conversation du loueur et de ce numéro (WhatsApp compris) avec sa réservation, `channel` `sms`, `lastSmsAt`, non lu, push et
     cloche « SMS · <client> » ; **tout SMS écrit au téléphone y arrive depuis le 14/11/2026** (« Les sms envoyés au numéro de service
     doivent arriver dans la messagerie » : un numéro sans réservation ouvre une conversation sans réservation ; jusque-là ignoré), sauf
     les expéditeurs sans vrai numéro (codes courts, noms). Réponse : `replyChannelOf` rend `sms` quand le SMS est le dernier message du
     client (ou que rien d'autre n'est ouvert) ; `reply` l'envoie par `sendSmsOnly` (genre `staff_message`) depuis ce téléphone (409
     `sms_unavailable` sans téléphone relié, 502 `sms_failed`). Web et Plazo Pro : pastille « SMS » sur ces messages, « Le client a écrit
     au téléphone du parking : votre réponse part par SMS depuis ce téléphone. ». Le fil de l'app Plazo ne les montre pas. Le message de
     la veille part déjà du numéro du parking : WhatsApp de son numéro une fois actif, SMS de repli par son téléphone. Politique de
     confidentialité (SMS écrits au parking, 30 jours). Tests `sms.test.ts`, `WhatsappInboxPage.test.tsx`, `whatsapp_inbox_test.dart`.
     **Réponse depuis le parking de test (15/11/2026, « Le serveur n'a pas répondu à temps » en répondant à un SMS)** : la réponse
     de « Messages » à quelqu'un qui a écrit au téléphone part aussi du parking de test (`TravellerSms.answersSender`, son silence
     ne vaut que pour ses voyageurs fictifs ; la démo des prospects n'envoie toujours rien) ; un SMS qui ne part pas est un 409
     `sms_failed` (réponse et « Écrire au client »), plus un 502 dont Cloudflare remplaçait le corps.
     **Supprimer des messages (15/11/2026, « Pouvoir supprimer les SMS », choix « Les deux » et « Gérants et accueil »)** :
     `DELETE /internal/whatsapp/inbox/:id` (la conversation et ses messages, `{ messages }`) et `DELETE …/:id/messages/:messageId`
     (un message, la conversation part avec son dernier : `{ conversationDeleted }`, sinon `lastMessageAt` recalculé), `reservations:manage`,
     `RefuseInDemo`, 404 `not_found` / `message_not_found` (autre loueur compris) ; tracés `whatsapp.conversation_deleted` /
     `whatsapp.message_deleted` sans le texte (Historique, groupe Messages) ; rien ne change sur le téléphone du parking, chez Meta ni chez le
     client, et les messages que Plazo a envoyés à la réservation restent ; un nouveau message du numéro ouvre une nouvelle conversation.
     Web : poubelle en tête de la conversation (`wa-delete-conversation`, aussi dans la fenêtre de la barre des messages) et « ⋯ › Supprimer »
     sur chaque bulle (`wa-msg-menu`, `wa-msg-delete`), confirmés par `useConfirm` ; Plazo Pro : même poubelle et « ⋯ » à côté de chaque bulle
     (`wa-msg-menu-<id>`, feuille puis confirmation), textes `whatsapp_inbox.delete.*` dans les neuf langues. Tests `whatsapp-inbox.test.ts`,
     `WhatsappInboxPage.test.tsx`, `whatsapp_inbox_test.dart`.
     **Les SMS envoyés aussi (15/11/2026, « les SMS reçus ou envoyés sont dans la messagerie de Plazo », choix « Oui, partout »)** :
     `SmsOutbox.body` (texte lu par le voyageur, gardé 30 jours avec la ligne ; migration `sms_outbox_body`, CHECK 4 096 et jamais pour
     un `signature_code` ; `keptBody`) ; la conversation (`sent`) et « Envoyés » (`GET /internal/whatsapp/sent`, `counts.sent`) montrent
     aussi les SMS que Plazo a envoyés au voyageur (`sentSmsWhere` : pas les messages de l'équipe, déjà dans leur conversation, ni les
     tests ni les codes ; `channel: 'sms'`, état du SMS) ; web « SMS · remis ✓✓ » (`sentStatusLabel`, `smsSentStatus`), Plazo Pro
     (`WaSent.sms`, `presentation/sent_status.dart`, `whatsapp_inbox.sms_sent_status` dans les neuf langues) ; politique de
     confidentialité (file d'envoi des SMS : numéro et texte, 30 jours). Tests `sms.test.ts`, `WhatsappInboxPage.test.tsx`,
     `whatsapp_inbox_test.dart`.
     **Messages au voyageur sur la fiche (04/11/2026, « Ajoute la liste des messages sur la fiche réservation », écran « Fiche
     réservation : messages envoyés » des mêmes maquettes)** : `GET /internal/reservations/:id/messages` (`TravellerMessageLogService`,
     `reservations:view`, 404 pour un autre loueur) rend les SMS (`sms_outbox`) et les WhatsApp (`whatsapp_messages`) de la
     réservation, du plus récent au plus ancien, 30 jours (leur purge), sans texte (`domain/traveller-message-log.ts`,
     `travellerMessages` : un WhatsApp tombé en repli, ou refusé par Meta à l'envoi, devient la ligne de son SMS avec
     `whatsappFallback`) ; web : bloc « Messages au voyageur · N » de la fiche réservation (`TravellerMessages`, avant « Mails liés »,
     caché sans message : date, Confirmation · Veille du dépôt · Atterrissage · Code de signature, pastille WhatsApp ou SMS, « ✓✓ Lu à
     14:20 », « Envoyé à 21:44 », « WhatsApp non remis · SMS envoyé à la place »). Pas les mails ni les pushs (non journalisés), ni
     Plazo Pro. Tests `traveller-message-log.test.ts`, `whatsapp.test.ts`, `TravellerMessages.test.tsx`.
   - **Mail d'accueil aux voyageurs, direction B « l'installation en vedette » (15/11/2026, « Mail d'intro de plazo au client avec
     message pour installer l'App », « Le B avec plus d'argument et d'illustration », « L'installation en star », maquettes
     https://claude.ai/artifact/EWkYJ4E7Z4YsnLSdLto5Gx)** : à la création d'une réservation qui ne vient pas de Plazo (comparateur,
     téléphone, comptoir, site du parking, mail importé), le passage de 15 minutes (`remind-tomorrow`, `welcome` dans sa réponse,
     `TravellerWelcomeService.run`, 40 par passage) envoie au voyageur « Camille, installez Plazo avant votre départ du 20 novembre »
     (`domain/traveller-welcome.ts`, `welcomeEmail`) : bandeau orange avec les badges des stores et « Déjà installée ? Ouvrir ma
     réservation », trois écrans de l'app (`site/public/mail/plazo-depot|atterrissage|ma-voiture.jpg`), « Et aussi », puis ouvrir sa
     réservation par le lien court (`/a/…`) ou le numéro (celui du comparateur) et l'e-mail. Seulement : statut « Attendu », dépôt pas encore passé,
     avec un e-mail du voyageur (dès qu'il est connu, même ajouté plus tard ou pour un dépôt dans l'heure : « il faut envoyer quand on a le mail », 20/11/2026 ; avant : créée depuis moins de 48 h et dépôt dans plus de 3 h) (`travellerEmail` : jamais une adresse de comparateur ni de robot) ; **Allopark et import de fichier compris depuis le 20/11/2026**
     (« Jamais pour une réservation Allopark. Sauf on a le mail de la personne », « import de fichier : faux » ; du 15 au 20/11 Allopark
     était exclu), parking avec une fiche, loueur ni suspendu, archivé, de démo ni de test (`isSilentOperator`) ; une fois par adresse et par loueur sur 12 mois
     (`Reservation.welcomeEmailAt` réservé avant l'envoi, `welcomeEmailOutcome` sent · repeat · opted_out · no_email · failed ;
     migration `traveller_welcome`, qui marque les réservations d'avant). « Ne plus recevoir ces messages » :
     `GET|POST /public/traveller-emails/unsubscribe/:jeton` (id de la réservation + HMAC de `SECRET_KEY`, page avec un bouton,
     un clic RFC 8058, `List-Unsubscribe`) → `traveller_email_optouts` (sha256 de l'adresse). Politique de confidentialité
     (article 3). **Envoyé depuis contact@plazo.fr et testable (15/11/2026, « passe par le mail contact@plazo.fr », « mets-le à dispo sur Plazo, je ferai le test d'envoi »)** : expéditeur « Plazo <`supportEmail`> » (`emailTraveller(…, from)`) ; bloc « Mail d'accueil aux voyageurs » de Plateforme › Notifications (`WelcomeTestCard` : parking au choix ou d'exemple, « M'envoyer un test ») → `POST /internal/platform/traveller-welcome/test { operatorId? }` (`TravellerWelcomeService.sendTest` : réservation d'exemple dans 5 jours, numéro Onepark, objet « [Test] … », envoyé à l'administrateur, rien d'enregistré ; 409 `email_unavailable`, 404 `not_found`, 502 `email_failed`). **Échec réessayé (19/11/2026, « les mails d'invitation à télécharger Plazo ne semblent pas être envoyés », Brevo refusait tout, 401 `ip_not_authorised`)** : un mail que Brevo refuse (`failed`) est réessayé une heure plus tard (`WELCOME_RETRY_MS`), tant que le dépôt n'est pas passé ; avant, il était perdu. Test `traveller-welcome.test.ts`. **Réservations faites sur plazo.fr aussi (12/12/2026, « elle doit recevoir une invitation même si elle est passée par le site »)** : une réservation Plazo payée reçoit aussi le mail d'accueil (référence Plazo), sauf si elle a été faite dans l'app (`acquisitionSource` `app`) ; `WELCOME_CHANNELS` de `traveller-welcome.service.ts` (envoi, liste de la plateforme, « Renvoyer »). **Liste côté plateforme, direction B (18/11/2026, « affiche une liste des mails d'invitation envoyés côté plateforme », maquettes https://claude.ai/artifact/4goDrXUVpCpN6hqF7ExgSF)** : Plateforme › Croissance › « Mails d'accueil » (`/pro/plateforme/mails-accueil`, `WelcomeEmailsPage`) : réservations hors Plazo créées sur 7, 30 ou 90 jours (sans démo ni loueur « … (tests) »), filtre par parking ; tuiles Réservations hors Plazo · Mails envoyés · Traitées sans envoi · Jamais candidates ; onglets Envoyés · Sans envoi (traité le, parking, prénom et initiale, e-mail masqué « c•••••@gmail.com », numéro et canal, dépôt, résultat : Envoyé, Déjà reçu, Désinscrit, Sans e-mail, Échec, En cours ; 300 au plus) ; encart « Pourquoi les N autres ne l'ont pas eu » : première raison dans l'ordre du passage (`welcomeStateOf` de `domain/welcome-report.ts` : réservée avant la mise en service (lignes marquées « repeat » par la migration, `markedAt` = premier `welcomeEmailAt`), pas d'e-mail du voyageur, pas de fiche, parking suspendu, annulée, anonymisée, voiture déposée, en attente du prochain passage, dépôt passé avant l'envoi). `GET /internal/platform/traveller-welcome?days=&operatorId=` (`TravellerWelcomeService.report`, `PlatformAdminMiddleware`). **« Renvoyer » (24/11/2026, « pouvoir renvoyer un mail déjà envoyé »)** : bouton sous le résultat de chaque ligne Envoyé · Déjà reçu · Échec (`welcome-resend-<id>`, confirmé par `useConfirm` ; `canResend` de la ligne : réservation « Attendu », dépôt à venir, e-mail du voyageur) → `POST /internal/platform/traveller-welcome/:id/resend` (`TravellerWelcomeService.resend`, `PlatformAdminMiddleware`) : le même mail au même voyageur, quoi qu'il ait déjà reçu → `{ emailSent }` ; 409 `too_soon` (deux minutes), `drop_off_passed`, `opted_out`, `no_email`, `operator_silent`, `email_unavailable`, 404 `not_found` ; un mail déjà envoyé reste « Envoyé » si le renvoi est refusé. Tests `traveller-welcome.test.ts`, `WelcomeEmailsPage.test.tsx`.
   - **Invitation WhatsApp à installer Plazo, message 1 (23/11/2026, « envoyer des messages WhatsApp pour inviter à utiliser plazo
     lorsqu'on ne connaît pas le mail », maquettes https://claude.ai/artifact/9YmGUNcKp9ajzCnhjYxpag, « la 1, envoyé à la réservation »)** :
     au passage de 15 minutes (`remind-tomorrow` › `invite`, `TravellerInviteService.run`, 40 par passage), une réservation hors Plazo,
     « Attendu », dépôt à venir, avec ou sans e-mail du voyageur (25/11/2026, « envoi aussi les sms de téléchargement de l'application » : celles qui ont un e-mail ont aussi le mail d'accueil ; migration `app_invite_with_email` qui rend au passage les réservations à venir écartées en `has_email`) reçoit
     par WhatsApp le modèle Marketing `WHATSAPP_INVITE_TEMPLATE` (rien ne part tant que la variable est vide ; README, WhatsApp étape 8) :
     bandeau `site/public/whatsapp/plazo-invitation.jpg`, corps `INVITE_BODY` de `domain/traveller-invite.ts` ({{1}} prénom, {{2}} parking,
     {{3}} séjour « du 20 au 27 novembre », `stayLabel`), pied « Répondez STOP pour ne plus en recevoir. », bouton « Installer Plazo » vers
     le lien court (`sendTemplate(…, { button })` = le code de `/a/…`) ; à toute heure depuis le 30/11/2026 (« le sms pour inviter a installer plazo aussi » : plus de pause la nuit ; avant, de 07:00 à 21:00), une fois par numéro et par
     loueur sur 12 mois, jamais pour un loueur muet (test, démo), WhatsApp éteint (`off`), un numéro sans SMS possible (`no_phone`) ni
     après un STOP (`traveller_phone_optouts`, sha256 du numéro, posé par `WhatsappInboxService.receive` quand un message reçu commence
     par STOP, `isStop`) ; un refus de Meta n'est pas réessayé. `Reservation.appInviteAt/appInviteOutcome` (migration `app_invite`, qui
     marque les réservations d'avant), ligne `whatsapp_messages` de genre `app_invite` (« Invitation à installer Plazo » dans « Messages
     au voyageur »). Politique de confidentialité (prestataires). Test `traveller-invite.test.ts`. **Modèle `plazo_invitation` soumis à Meta le 24/11/2026, « En cours d'examen »** (capture de WhatsApp Manager ; `WHATSAPP_INVITE_TEMPLATE=plazo_invitation` posé sur Vercel) : tant que Meta répond que le modèle n'est pas utilisable (`meta_132001`, en pause `132015`, désactivé `132016`, `TEMPLATE_NOT_READY`), la réservation est rendue et attend, le passage s'arrête, rien n'est noté. **Vus par la plateforme seulement (24/11/2026, « seul
     l'admin de la plateforme doit voir ces envois »)** : `PLATFORM_ONLY_KINDS` / `teamVisibleKinds` de `domain/traveller-invite.ts` : ni
     « Messages au voyageur » de la fiche, ni « Envoyés » et la conversation de « Messages », ni le fil de l'app Plazo ne montrent
     `app_invite`, sauf à un administrateur vérifié de la plateforme (consultation comprise). **Par SMS du téléphone du parking, version A (24/11/2026, « propose une maquette sms »,
     maquettes https://claude.ai/artifact/C6gFvUpN9wZH8jFi849A5T, « A, le sms doit être envoyé avec le numéro du parking »)** : tant que
     Meta ne rend pas le modèle utilisable (ou sans `WHATSAPP_INVITE_TEMPLATE`, ou WhatsApp éteint pour le parking), la même invitation
     part en un SMS depuis le téléphone du parking (mode `gateway` seulement, jamais le Brevo de Plazo ; `sendSmsOnly`, genre
     `app_invite`, texte gardé pour les nouveaux essais) : « Bonjour Camille, votre place au <parking> est réservée le 20/11. Suivez
     votre navette en direct avec Plazo : <lien court> » (`inviteSms`, 156 caractères avec un nom de 18) ; mêmes règles (une fois par
     numéro et par loueur sur 12 mois, à toute heure, jamais un loueur muet) ; un parking sans téléphone relié attend le modèle
     (WhatsApp allumé) ou n'envoie rien (`off`) ; Meta n'est interrogé qu'une fois par passage ; un STOP reçu par le téléphone du
     parking (`receiveSms`) ferme aussi le numéro ; le SMS n'est montré qu'à la plateforme, comme le WhatsApp (`sentSmsWhere`,
     « Messages au voyageur »). Une fois le modèle « Actif », WhatsApp reprend. Pas encore : un suivi côté plateforme. **Test (24/11/2026, « essaie de m'envoyer un sms avec le modèle en cours de validation »)** : `POST /internal/platform/traveller-invite/test { operatorId?, phone? }` (`TravellerInviteService.sendTest`, `PlatformAdminMiddleware`) : le SMS d'une réservation d'exemple dans 5 jours, lien vers « Ma réservation », envoyé depuis le téléphone d'un parking (celui donné, sinon le premier relié) à `PROSPECTING_PHONE` ou au numéro donné, genre `test`, rien d'enregistré sur une réservation ; 409 `no_test_phone` · `no_gateway` · `sms_failed` ; workflow « Test du SMS d'invitation à Plazo » (`invite-sms-test.yml`, `.github/scripts/invite_sms_test.py`). Le modèle WhatsApp lui-même ne s'essaie qu'une fois approuvé par Meta.
   - **Plus de « À payer sur place » pour une réservation d'un comparateur (27/11/2026, « un message lui demande payé », « peut-être un
     défaut d'affichage dans l'app Plazo »)** : Ma réservation de l'app Plazo écrivait « À payer sur place » sous le prix de toute
     réservation sans paiement Plazo (comparateur, téléphone, comptoir, import), alors que tout se paie à l'avance : elle dit
     « Payé », comme le site (`manage.to_pay_on_site` dans les neuf langues) ; le mail de clôture ne dit « Total : …, payé en ligne
     par carte » que pour une réservation payée sur Plazo (`closingEmail`), rien sur l'argent sinon ; une réservation qui ne vient pas
     de Plazo n'annonce plus « Annulation gratuite jusqu'au … » (`toPublicBooking` : `cancellableUntil` nul et `canCancel` faux hors
     canal `plazo`, comme le refusait déjà `cancel`) : le site et l'app disent « Non annulable en ligne » et donnent le contact du
     parking. Test `traveller-messages.test.ts`.
   - **Lien d'avis Google, option B (22/11/2026, « Comment bombarder le référencement » → « Ok », maquettes
     https://claude.ai/artifact/4byTkwogNhQXsj1gHUrpRu)** : le gérant colle une fois le lien « Demander des avis » de la fiche Google
     de son parking dans « Ma fiche » (« Lien d'avis Google (facultatif) », `l-review` ; `Listing.googleReviewUrl`, migration
     `listing_google_review`, CHECK 500 ; `PUT /internal/listing` : absent = inchangé, vide = retiré, 400 `googleReviewUrl` `invalid`
     hors https de Google : google.com et ses sous-domaines, g.page, goo.gl, maps.app.goo.gl, `readReviewUrl` de
     `domain/review-link.ts`). Une fois la voiture rendue, Plazo le donne à tous les voyageurs, sans trier les mécontents (règle de
     Google) : bloc « Comment s'est passé votre séjour au … ? » et bouton « Laisser un avis sur Google » du mail de clôture
     (`closingEmail`, texte compris ; jamais depuis la démo ni le parking de test, déjà muets), et carte « Bon retour ! » en tête de Ma
     réservation, site (`ReviewCard`, nouvel onglet) et app Plazo (`ReviewCard`, `booking-review`) ; `PublicBooking.parking.reviewUrl`
     n'est servi qu'au statut « Rendu ». Sans lien, rien n'est demandé. Pas de SMS (option C). Tests `review-link.test.ts`,
     `traveller-messages.test.ts`, `listing-public.test.ts`, `PlazoPages.test.tsx`, `ReviewCard.test.tsx`.
   - **Mail « Pensez à Plazo », direction C « La saison des départs » (15/11/2026, « Mail de promotion à Plazo pour dire de penser à
     Plazo pour la prochaine location de parking avec lien de téléchargement », maquettes https://claude.ai/artifact/4ZYD6KgTYbUFkYMLeMrKHK,
     choix « Tous les voyageurs » et « Campagne à la main », le risque d'écrire sans accord aux clients des comparateurs ayant été dit)** :
     carte « Mail aux voyageurs » de Plateforme › Notifications (`CampaignCard` : objet, titre, texte, aéroport, dates facultatives,
     « N voyageurs recevront ce mail », aperçu en `iframe` sandbox, « M'envoyer un test », « Envoyer à N voyageurs » confirmé, campagnes
     précédentes « 12 / 30 envoyés ») ; le mail (`domain/traveller-campaign.ts`, `campaignEmail`) : bandeau orange avec le titre et les badges
     des stores de Plazo, « Bonjour <prénom>, », le texte, jusqu'à 3 parkings en ligne de l'aéroport avec leur vrai prix (total du séjour avec
     des dates, sinon « dès … pour N jours » de la grille ; lus au lancement et gardés dans `offers`), « Voir les parkings pour mes dates »
     vers la recherche, « Ne plus recevoir ces messages » (le lien et la liste `traveller_email_optouts` du mail d'accueil, `List-Unsubscribe`
     en un clic) ; expéditeur `contact@plazo.fr`. Audience (`TravellerCampaignService.audience`) : une fois par adresse (sa dernière
     réservation donne le prénom et le lien), toutes les réservations de tous les canaux dont le retour date de moins de 3 ans ou est à
     venir, jamais une adresse désinscrite, de comparateur ou de robot (`travellerEmail`), une réservation anonymisée, supprimée ou en
     attente de paiement, ni les loueurs de démo et de test. Une campagne par semaine (429 `campaign_too_soon`, `nextAt`) ; tables
     `traveller_campaigns` et `traveller_campaign_recipients` (migration `traveller_campaigns`, l'adresse effacée de la ligne une fois
     envoyée) ; envoi par lots de 120 au lancement puis par le passage de 15 minutes (`remind-tomorrow` › `campaigns`, chaque adresse
     réservée par `FOR UPDATE SKIP LOCKED`). Routes (`PlatformAdminMiddleware`) : `GET /internal/platform/traveller-campaigns`, `POST …`
     (400 par champ, 409 `no_audience` · `email_unavailable`), `POST …/preview`, `POST …/test` ; tracé `traveller_campaign.started`.
     Politique de confidentialité (article des finalités). Tests `traveller-campaign.test.ts`, `CampaignCard.test.tsx`.
   - Décision du 06/10/2026 : **position GPS de la voiture** enregistrée par la personne qui la gare : le voyageur depuis
     l'app (carte « Ma voiture » sur la réservation, du dépôt au retour, note facultative ; `PUT/DELETE
     /public/bookings/:ref/car-location`) ou le voiturier depuis Plazo Pro (fix pris automatiquement à l'affectation de la
     place, `AssignSpotDto.car`, ou `PUT/DELETE /internal/reservations/:id/car-location`) ; la position de l'équipe prime
     (409 `car_location_locked` pour le voyageur). Champs `Reservation.car*`, `domain/car-location.ts`, vue
     `PublicBooking.car` / `TravellerReturn.car` ; « Retrouver ma voiture » (app) et le bloc du site mènent à l'épingle ;
     épingle sur l'Occupation web et ligne sur les fiches ; effacée deux jours après le retour par le cron de nuit.
   - **« Ma réservation » pour tous les canaux (27/10/2026, « impossible de retrouver la réservation avec le code et le mail » :
     les tentatives de la soirée répondaient 404)** : `POST /public/bookings/lookup` (référence + e-mail), `PublicBookingService.load`
     (lien de gestion) et `AppLinkService` (lien court) acceptaient seulement le canal `plazo` ; or les SMS de la veille et
     d'atterrissage envoient ce lien à toutes les réservations d'un parking présent sur Plazo (téléphone, comptoir, comparateurs,
     `SmsService.bookingLink`). Désormais toute réservation d'un parking qui a une fiche est retrouvée et consultée par son voyageur
     (même e-mail, 30 jours après le retour au plus) ; **l'annulation en ligne reste réservée aux réservations faites sur Plazo**
     (409 `cancellation_closed` pour les autres : c'est l'affaire du parking ou du comparateur) ; paiement et services additionnels
     inchangés (déjà réservés aux réservations Plazo payées). Test `public-booking.test.ts` « retrouver sa réservation » **Numéro du comparateur et
     téléphone (27/10/2026, « pouvoir récupérer n'importe quelle réservation dans Plazo », direction A des maquettes
     https://claude.ai/artifact/WcdeKCQT1Tg8Sx93Vevj76)** : `POST /public/bookings/lookup` `{ reference, contact }` (`email` encore
     accepté des anciennes apps) : le numéro est la référence Plazo ou `externalReference` (« AL-884880719 », « #5908369 » : casse,
     espaces et « # » ignorés, `lookupNumber`), le contact l'e-mail de la réservation ou son téléphone (9 derniers chiffres,
     `phoneKey`) ; même 404 pour tout refus, réservations anonymisées exclues, limite par numéro (`lookupReferenceKey`). Site
     (`LookupForm` : « Numéro de réservation » avec « Plazo, Allopark, Onepark, ParkVia… », « E-mail ou téléphone ») et app Plazo
     (« Ajouter une réservation », `open.contact`) ; tests `public-booking.test.ts`, `actions.test.ts`, `booking_bloc_test.dart`.
   - **« Lien court Plazo » (27/10/2026, « Lien profond pour télécharger et utiliser Plazo directement sur sa réservation »,
     direction B des maquettes https://claude.ai/artifact/RengaLdiu3ex2eB9yhot7d)** : les SMS (confirmation, veille, atterrissage)
     et les mails (confirmation, rappel) portent `https://www.plazo.fr/a/<REF>-<code>` à la place du lien long (`domain/app-link.ts` :
     `appLinkCode` = référence + 8 caractères d'un HMAC de `SECRET_KEY` sur l'id et `manageTokenVersion`, révoqué avec le lien
     de gestion ; `NotificationService.appLinkUrl(booking)`, `bookingConfirmed` / `bookingReminder` reçoivent le lien). Sur un
     téléphone avec l'app, l'OS ouvre l'app lui-même (`/a/*` dans `apple-app-site-association` et le manifeste Android du flavor
     voyageur ; route `/a/:code`, `AppLinkPage` → `GET /public/app-link/:code` → `MyBookingRoute` avec la clé ; schéma `plazo://a/<code>`
     pour « J'ai déjà l'app », `CFBundleURLTypes` du plist, que les pipelines remplacent pour Plazo Pro). Sans l'app, la page de
     rebond du site `app/a/[code]` (`force-dynamic`, `noindex`, `Referrer-Policy: same-origin`, `Cache-Control: no-store`) :
     ordinateur → redirection vers `/ma-reservation/REF?cle=…` ; iPhone ou Android → `POST /public/app-link/:code/claim`
     (`{ platform }` : le téléphone est retenu 24 h par `sha256(adresse|plateforme)`, table `app_link_claims`, migration
     `app_link_claims`, purgée par le cron de nuit, `appLinkClaimsDeleted`), puis « Installer l'app » (Google Play avec
     `referrer=plazo_code=<code>` ; App Store `PLAZO_APP_STORE_URL`, variable Vercel du site à poser quand Apple publie Plazo,
     sinon « Bientôt sur l'App Store »), « J'ai déjà l'app », « Continuer sur le site ». Premier lancement de l'app
     (`AppLinkResumeGate` autour de la coquille voyageur, une fois par téléphone, `shared_preferences` `app_link.resume_checked`,
     jamais dans Plazo Pro ni dans les tests, `AppLinkResumeGate.enabled`) : `POST /public/app-link/resume` `{ platform, code? }`
     → `{ found: false }` ou `{ found: true, match: 'code' | 'device', reference, manageToken, firstName, parking, arrivalAt,
     returnAt }` (l'attente est consommée) → feuille « Retrouvée pour vous · R7KQ2M · parking · date », « Ouvrir ma réservation »
     (clé enregistrée) ou « Ce n'est pas moi ». `AppLinkService`, `appLinkLimiter` (40 par 15 min), `visitorAddress(req)` dans
     `rateLimiter.ts`, `SITE_API_KEY=test-site-key` dans le setup des tests. Empreinte de la signature Play de Plazo dans
     `assetlinks.json` depuis le 30/10/2026 (Android ouvre l'app une fois installée ou mise à jour). **03/11/2026 (Play Console)** : trois
     empreintes et la relation `get_login_creds` ; `vercel.json` › `redirects` renvoie `plazo.fr` vers www sauf `/.well-known/`, pour que
     `https://plazo.fr/.well-known/assetlinks.json` soit servi sans redirection une fois le domaine `plazo.fr` relié à la production dans Vercel
     (au lieu de « Redirect to www.plazo.fr ») ; en attendant, le relais `email-worker/` sert cette seule adresse (route Cloudflare
     `plazo.fr/.well-known/assetlinks.json` de `wrangler.toml`, `fetch()` qui relit le fichier de www, tout autre chemin renvoyé vers www). Reste à faire : le lecteur de l'Install Referrer dans l'app (le
     code est déjà passé au store ; d'ici là Android est retrouvé comme iPhone, par l'adresse). Politique de confidentialité à
     compléter (hachage 24 h). Tests `app-link.test.ts`, `app-link.test.ts` (site), `app_link_test.dart`.

4. **Contrat signé et état des lieux (19/10/2026, « Intègre un outil de signature numérique des contrats et un état des lieux
   utilisateur et loueur avant et après réservation », « comme Yousign » ; maquettes https://claude.ai/artifact/USWr2tiiqbgJ2eZsTum5w9,
   choix « A, tout dans les applis »)** : signature électronique simple faite par Plazo (pas Yousign), écrans dans Plazo et Plazo Pro
   seulement. **Contrat** (`ReservationContract`, `domain/contract.ts`, modèle `CONTRACT_VERSION` à faire relire par un juriste) :
   texte entier signé gardé avec son SHA-256 et une empreinte de preuve (`proofOf` : texte, signataire, moyen, heure, tracé) ; signé
   une fois, du séjour à venir jusqu'au dépôt (`upcoming`, `arrived`), **au comptoir seulement (20/10/2026, « A au comptoir »)** : sur
   le téléphone du parking avec un code à 6 chiffres reçu par SMS par le voyageur (`SignatureCode`, HMAC de `SECRET_KEY` seulement, 10 min, 5 essais, un nouveau code au plus toutes les 60 s et 5 par
   heure, par le Brevo de Plazo : `SmsService.sendSignatureCode`, sortie `signature_code` ; **depuis le 15/11/2026 par le téléphone du parking quand il envoie ses SMS** (« Je ne reçois pas le code » : Brevo acceptait les codes sans qu'ils arrivent ; « fais partir le code par le téléphone du parking ») : mode `gateway`, texte jamais gardé ni renvoyé par la file (`renderBody` → abandonné), Brevo en repli si le téléphone refuse ; test `sms.test.ts`),
   ou par signature manuscrite `strokes` [[[x, y]…]] de 0 à 1 ; **et dans l'app Plazo depuis le 13/11/2026** (« Impossible de signer »,
   choix « les deux » et M1) : « Signer le contrat » de Ma réservation, case « J'ai lu et j'accepte », code reçu par SMS au mobile de
   la réservation puis signature au doigt, les deux exigés (`POST /public/bookings/:ref/contract/code`, `…/sign { code, strokes }`,
   400 par champ ; `travellerCanSign` de la vue, `atCounter` gardé pour les anciennes versions ; sans mobile ni SMS : 409
   `contract_at_counter`, au comptoir) ; méthode `sms_code`, appareil `traveller_app`, tracé de la signature sur le PDF ; push et
   cloche « Contrat signé » à l'équipe (audience `bookingChanges`) ; **icône « contrat signé », choix C (15/11/2026, « avoir une indication
   des contrats déjà signés sur la réservation et sur le planning »)** : document coché vert à côté du nom, « Contrat signé le … » au survol
   ou à l'appui long, rien tant qu'il n'est pas signé (`contractSignedAt` de `GET /internal/planning`, de la liste et de la fiche
   `GET /internal/reservations[/:id]`) : planning du jour (arrivées et départs, cartes « Prochaine »), liste Réservations, en-tête de la fiche
   et fiche rapide sur le web (`ContractSignedIcon`) ; planning, liste et fiche de Plazo Pro (`shared/widgets/contract_signed_icon.dart`, à
   la place de la pastille du 13/11) ; tests `contract-archive.test.ts`, `ContractSignedIcon.test.tsx`, `contract_signed_icon_test.dart` ; copie
   envoyée par e-mail (`NotificationService.emailTraveller`, `emailedAt`) ; seul le numéro masqué « 06 •• •• •• 78 » est gardé.
   **États des lieux** (`VehicleInspection`
   `dropoff` | `return`, `InspectionPhoto`, `domain/inspection.ts`) faits dans Plazo Pro (`reservations:status`) : quatre photos guidées facultatives (avant, droite, arrière, gauche depuis le 30/10/2026,
   « ne demande que 4 photos et ne les rend pas obligatoire » : `GUIDED_SLOTS`, « Terminer » ne demande plus que le kilométrage et le
   carburant, et depuis le 12/11/2026 le carburant seul, le kilométrage devenant facultatif (« les photos, le kilométrage ne sont pas obligatoires ») ; compteur et intérieur, `LEGACY_SLOTS`, restent acceptés pour les anciens rapports ; jusque-là six photos obligatoires
   (avant, droite, arrière, gauche, compteur, intérieur ; une photo reprise remplace la précédente) et jusqu'à 12 gros plans de dégâts,
   dégâts touchés sur la silhouette (x, y de 0 à 1, numérotés), kilométrage, carburant (0 à 4 quarts), remarques ; « Terminer »
   verrouille (400 avec les champs manquants) ; dépôt possible en `upcoming`/`arrived`, retour dès `arrived` jusqu'à `returned`. Le
   voyageur répond « conforme » ou fait une réserve avec ses mots : sur le téléphone du parking (signature manuscrite) ou dans l'app
   (`booking_link`, connecté par le lien de sa réservation) ; un dépôt sans réponse quand le voyageur part en navette vaut accord
   (`accepted_by_default`, posé à la lecture) ; empreinte de l'état des lieux tel qu'accepté (`proofSha256`). Au retour, Plazo Pro
   montre les photos du dépôt et du retour côte à côte (pastilles par côté), les dégâts « Déjà au dépôt » / « Nouveau » (à plus de
   8 % de la silhouette d'un dégât du dépôt), l'écart de kilométrage et de carburant (`comparison`). **Les photos du voyageur
   (20/10/2026, « les deux peuvent faire l'état des lieux », écran 5 des maquettes)** : `VehicleInspection.author` `staff` |
   `traveller` (migration `inspection_author`, unique par réservation, sens et auteur ; CHECK : un rapport du voyageur n'a pas de
   réponse) ; dans Plazo, « Vos photos au dépôt » (`upcoming`/`arrived`, avant de remettre les clés) et « Vos photos au retour »
   (`back_at_parking`/`returned`), facultatives : les photos guidées (quatre depuis le 30/10/2026 ; pas de gros plan), un mot, « Envoyer mes photos au
   parking » (une photo au moins, puis verrouillé, empreinte `proofSha256`) ; routes `POST|PATCH /public/bookings/:ref/inspections/:kind/mine`,
   `POST …/mine/photos?slot=` (`photoUploadLimiter`, 40 par 15 min), `DELETE …/mine/photos/:photoId`, `POST …/mine/complete` ;
   vue `travellerReports { dropoff, return }` (le brouillon pour le voyageur, l'envoi seulement pour l'équipe) et
   `travellerCanPhotograph` (voyageur) ; Plazo Pro montre « Photos du client » en tête de l'état des lieux du même sens ; chacun ne
   voit que ses brouillons et les envois de l'autre ; tracé `inspection.traveller_sent`. **Photos** : stockage privé
   Vercel Blob (`@vercel/blob` 2.8, `access: 'private'`, `PhotoStorageService`, `BLOB_READ_WRITE_TOKEN` posé par Vercel quand un Blob
   store est relié au projet ; sans lui 503 `photos_unavailable` et le reste marche), jamais de lien public : l'API les sert
   (`Cache-Control: private`) à l'équipe du loueur ou au voyageur avec le jeton de sa réservation ; envoyées en octets bruts (JPEG,
   PNG, HEIC, WebP reconnus à leurs premiers octets, 3 Mo au plus, `RawBodyMiddleware` sur la route dans `app.ts`), réduites par l'app
   (1 600 px, qualité 70, `image_picker`) ; effacées 90 jours après le retour, 365 avec une réserve (`PaperworkService.purge`, cron
   de nuit, avec les codes de plus d'un jour), contrat et états des lieux supprimés à l'anonymisation (12 mois). Routes : staff
   `GET /internal/reservations/:id/paperwork`, `POST …/contract/code|sign`, `POST|PATCH …/inspections/:kind`,
   `POST …/inspections/:kind/photos?slot=`, `GET|DELETE …/photos/:photoId`, `POST …/complete|answer` ; voyageur
   `GET /public/bookings/:ref/paperwork`, `POST …/inspections/:kind/answer`, `GET …/photos/:photoId`, ses photos sous `…/mine`
   (`x-booking-token`) ; migrations `contract_inspection` (20261019130000) et `inspection_author` (20261020090000). Apps : feature `paperwork` ; Plazo Pro : carte « Contrat et état des
   lieux » de la fiche réservation, `/pro/reservations/:id/contrat` (code par SMS ou signature à la main),
   `/pro/reservations/:id/etat-des-lieux/:kind` ; Plazo : blocs « Contrat de stationnement » (à lire), « Vos photos » et « État des
   lieux » de Ma réservation, `/ma-reservation/:ref/contrat`, `/ma-reservation/:ref/mes-photos/:kind`,
   `/ma-reservation/:ref/etat-des-lieux/:kind`. Conditions générales (articles 9 et 11) et politique de confidentialité mises à jour
   (19/10/2026, puis 20/10/2026 : signature au comptoir, photos du voyageur). Le web n'a pas ces écrans de prise de photos ; **depuis le 12/11/2026 il les montre en lecture** (« voir les
   photos sur la réservation, le contrat signé, la preuve », maquettes https://claude.ai/artifact/W1yu68kvvpLHJcvARy5Nfn, section 2) : bloc « Contrat et état des lieux » de la
   fiche réservation (`BookingPaperworkCard`, remplace `BookingContractCard`) : signataire, moyen (code SMS au numéro masqué ou à la
   main), témoin (`contract.signed.witnessName`, équipe seulement), version, « PDF signé » et « Preuve de signature », onglets Dépôt ·
   Retour · Photos du client, photos guidées (4 colonnes, 2 sur téléphone) lues en blobs avec le jeton (`adminApi.inspectionPhoto`,
   jamais relues par la synchro), dégâts numérotés sur la silhouette et leurs gros plans, kilométrage, carburant, remarques, réponse du
   client ; un clic ouvre la photo en grand à côté du même côté de l'autre état des lieux ; « Photos indisponibles » (503
   `photos_unavailable`) ou « Photos effacées ». **Archiver un contrat signé (12/11/2026, section 3)** : `ReservationContract.archivedAt`
   / `archivedById` (migration `contract_archived`) ; `POST /internal/contracts/:contractId/archive|unarchive` (gérants, `RefuseInDemo`,
   idempotent, 409 `not_signed`), `POST /internal/contracts/archive-before { before }` (retour avant ce jour, heure du parking →
   `{ archived }`) ; tracés `contract.archived` / `contract.unarchived` dans l'Historique ; `GET /internal/contracts` cache les archivés
   (`?archived=1` les seuls, `signedCount`, `reservedCount`, `archivedCount`, export idem) ; rien n'est effacé, durées inchangées ; page
   Contrats : pilules Signés · Avec réserve · Archivés, « Archiver » / « Désarchiver » par ligne, « Archiver les contrats d'avant le… »
   (`useConfirm`). **Classés par mois et par année, choix B (12/11/2026, « classe les contrats par date, mois année », maquettes
   https://claude.ai/artifact/Xz2e9TynZrf43pYHttgHvo)** : `GET /internal/contracts` rend `months [{ month: 'YYYY-MM', count }]` (mois du
   parking, la pilule et la recherche suivies, le mois choisi ignoré) et accepte `?month=YYYY-MM` (export CSV aussi) ; page Contrats :
   colonne « Tous les mois · N » puis chaque année (la plus récente ouverte, les autres repliées d'un clic) et ses mois avec leur
   nombre (`MonthsColumn`, `contracts-months`), un mois n'affiche que ses contrats sous « Novembre 2026 · 14 contrats » ; sur
   téléphone une liste déroulante (`contracts-month-select`) ; les champs « Du / Au » sont retirés.
   **Le contrat du parking et le registre des contrats signés (26/10/2026, « chaque parking peut héberger le contrat de
   stationnement à ses clients. chaque contrat est stocké ainsi que la preuve de signature », choix « A » (Mon PDF) des maquettes
   https://claude.ai/artifact/WFFKgJUsqFDWQvebjayV6J, registre R-A pris par défaut)** : table `operator_contract_templates`
   (migration `operator_contract_template` : PDF par loueur, `version` 1, 2, 3…, `title`, `fileName`, `pageCount`, `sha256`,
   `blobKey` dans le magasin Blob privé, `retiredAt` ; index unique partiel = une seule version en vigueur), `ReservationContract.templateId`
   (version signée, `version` « pdf-3 »), `signedBlobKey` / `signedSha256` / `proofBlobKey`. `domain/contract-template.ts` :
   `templateDocument` (le texte signé lie la signature au PDF : ligne « Contrat : « titre », version N (P pages), empreinte SHA-256 … »
   et trois clauses Contrat · État des lieux · Signature ; les clauses du parking sont dans son PDF), `buildSignedContractPdf`
   (`pdf-lib` : le PDF du parking intact, ou le modèle Plazo mis en page, plus une page « Réservation et signature » : lignes de la
   réservation, référence, signataire, moyen et appareil, témoin, heure du parking, empreintes du texte, du contrat du parking et
   de la signature, les clauses signées, le tracé manuscrit ; la preuve = cette page seule avec l'empreinte du PDF signé),
   `signedFileNames`. `ContractTemplateService` : `GET/POST /internal/contract-template` (PDF brut, `?fileName=&title=`,
   `RawBodyMiddleware`, `checkPdf` de `partner-contract.ts`, 4 Mo ; gérants `parking:manage`, `RefuseInDemo` ; versions et nombre de
   signés par version, `plazoSignedCount`), `POST …/revert` (retour au modèle Plazo, 409 `no_template`), `GET …/:id/file`
   (relu contre son empreinte), registre `GET /internal/contracts?from=&to=&q=&reserved=1&page=` (50 par page, `plateKey`,
   nom, référence ; `reservedCount`) et `GET /internal/contracts/export` (CSV « ; » avec BOM, 5 000 lignes), fichiers
   `GET /internal/reservations/:id/contract/file?kind=template|signed|proof` (`reservations:view`) et
   `GET /public/bookings/:ref/contract/file?kind=` (jeton). `PaperworkService.sign` : le PDF en vigueur est relu (empreinte) avant
   la signature, le texte signé est celui de `templateDocument`, puis le PDF signé et la preuve sont construits et stockés (jamais
   une signature échouée pour ça : sans magasin, texte et preuve seuls, `files` à faux) ; la copie par e-mail joint le PDF signé
   (`NotificationService.emailTraveller` accepte des pièces jointes) ; vue `contract.template { id, title, version, pageCount,
   fileName }` et `contract.files { template, signed, proof }`, `signed.signedSha256`. Les PDF signés sont effacés à
   l'anonymisation (`RetentionService`) et avec le loueur (`ContractTemplateService.blobKeysOf`). Web : carte « Contrat de
   stationnement » de Parking › Réglages (`ContractTemplateCard` : modèle Plazo ou version en vigueur, « Voir le PDF »,
   « Remplacer », « Revenir au modèle Plazo », versions précédentes avec leur nombre de signés), page « Contrats » `/pro/contrats`
   (menu, gérants ; `ContractsPage` : pilules Signés · Avec réserve, dates, recherche, tableau avec moyen et témoin, version
   « PDF v3 » / « Plazo 2026-10-19 », empreinte, boutons « PDF signé » · « Preuve » · « Contrat du parking », export CSV), bloc
   « Contrat de stationnement » de la fiche réservation (`BookingContractCard` : signé ou non, ce que le client signera, PDF signé
   et preuve). Apps (freezed édité à la main, sans SDK) : `ContractModel.template` / `files`, carte « Contrat du parking » avec
   « Ouvrir le PDF » avant la signature, « PDF signé » et « Preuve de signature » après (fichiers lus par
   `PaperworkDataSource.contractFile` et ouverts par la feuille de partage, `ShareService.shareBytes`). Conditions générales
   (article 9) et politique de confidentialité (données gardées, durées) mises à jour. Tests `contract-template.test.ts`,
   `ContractTemplateCard.test.tsx`, `ContractsPage.test.tsx`.
   **PDF du parking lisible avant la signature (29/10/2026, « impossible de visualiser le contrat et de le signer »)** :
   `contract/file?kind=template` (voyageur et équipe) rendait 404 tant qu'aucun contrat n'était signé (pas de ligne
   `reservation_contracts`) ; il sert désormais le PDF en vigueur du loueur, comme le dit la vue (`files.template`), puis celui signé.
   **Contrat pré-rempli, direction A « Calque placé par le gérant » (30/10/2026, « le contrat doit être pré-rempli avec les infos et
   la date de signature », maquettes https://claude.ai/artifact/MQjG7RcXy893kwj2M7a9ii)** : le gérant place une fois, par version du
   PDF, où va chaque information (`OperatorContractTemplate.fields` `[{ key, page, x, y, w, h, size? }]`, fractions de la page depuis
   son coin haut gauche, et `fieldsSetAt` ; migration `contract_template_fields`) ; clés `customer_name` · `phone` · `plate` ·
   `vehicle` · `arrival_at` · `return_at` · `price` · `reference` · `return_flight` · `signed_on` · `signature`
   (`domain/contract-fields.ts` : `validateFields`, 40 au plus, cadre dans la page, 6 à 24 pt ; `fieldValues` « 30/10/2026 08:00 »,
   « 54,00 € » ; `stampFields` écrit chaque valeur dans son cadre, réduite pour y tenir, sans ajouter de page). Le PDF lu avant la
   signature (`contract/file?kind=template`, voyageur et équipe) est pré-rempli avec la réservation et « Fait le » = aujourd'hui (heure
   du parking), le cadre de signature vide ; le PDF signé porte les mêmes valeurs, la date de signature et la signature (le tracé
   manuscrit, ou « Signé par code SMS · 09:47 », `signatureStamp`), puis la page « Réservation et signature » comme avant (empreinte
   du PDF d'origine inchangée dans le texte signé). Routes (gérants) : `PUT /internal/contract-template/:id/fields` (`RefuseInDemo`,
   409 `template_retired`, 400 `fields` invalid · too_many · invalid_key · invalid_page · invalid_box · invalid_size, tracé
   `contract_template.fields`) et `POST …/:id/preview` (`{ fields }` → le PDF avec des valeurs d'exemple). Web : « Placer les
   informations » de la carte « Contrat de stationnement » (ligne « Pré-rempli : N informations placées » ou ambre « Pas encore
   pré-rempli ») → page `/pro/parking/contrat/:templateId/champs` (`ContractFieldsPage`, chargée à part avec pdf.js, `lib/pdf-render.ts`) :
   palette des informations (glisser sur la page ou toucher pour poser au milieu), la page du PDF dessinée avec les cadres en citron
   (valeur d'exemple, déplacer, agrandir par le coin, retirer, taille du texte), pages ‹ ›, « Enregistrer », « Aperçu avec un
   exemple ». Un PDF sans champs reste servi tel quel ; les rotations de page ne sont pas gérées. Tests `contract-fields.test.ts`,
   `ContractFieldsPage.test.tsx`.
   **Contrat voiturier (10/12/2026, « il y a un contrat différent pour le service voiturier », choix « Onglets », « Modèle Plazo
   voiturier »)** : `OperatorContractTemplate.handover` (`shuttle` · `valet`, migration `valet_contract_template` : un contrat en
   vigueur et des versions numérotées par service) ; une réservation voiturier signe le PDF voiturier du parking (version
   « pdf-voiturier-N »), sinon le modèle Plazo voiturier (`VALET_CONTRACT_VERSION`, `ContractFacts.valet { meetingPoint }` :
   prise en charge et restitution au point de rendez-vous du voiturier, clés confiées au voiturier, état des lieux à la remise des
   clés) ; routes `…/contract-template` avec `?handover=valet` (GET, POST, revert ; 400 `handover` invalid) ; carte « Contrat de
   stationnement » de Parking › Réglages en onglets « Navette · Voiturier », « Placer les informations » du voiturier par
   `?service=valet`. Tests `contract-template.test.ts`, `ContractTemplateCard.test.tsx`.
   **Kilométrage et vol ou train (30/10/2026, « sur les documents à signer il manque le kilométrage, le numéro de vol ou train »)** :
   trois clés de plus, `departure_flight` (« Vol aller »), `travel` (« Vol ou train » : « Aller AF 7641 · Retour TO 3627 », un seul vol,
   sinon le train écrit dans les notes par l'import, `trainOf` / `travelLine`) et `mileage` (« Kilométrage au dépôt » : celui de l'état
   des lieux du dépôt fait par l'équipe, « 48 210 km », vide tant qu'il n'est pas saisi) ; le texte signé (modèle Plazo et page
   « Réservation et signature ») porte aussi « Vol ou train : … » et « Kilométrage au dépôt : … » quand ils sont connus
   (`ContractFacts.travel` / `mileageKm`).

## Liste « plus tard » (le « bien plus »), hors MVP

Lecture de plaque, tarification dynamique,
connecteurs agrégateurs (Parkos, ParkMundo, Onepark, Free2move…), multi-parkings,
statistiques et facturation (hors commission, reversements et chiffre d'affaires CA-B, qui font partie du MVP).

## Concurrence à connaître avant de coder

- **ParkFlow** : système de gestion de réservations spécialisé parkings d'aéroport
  (agrège les canaux, intégrations paiement, facturation, barrières). À comparer : tarifs,
  ce qu'il ne fait pas (suivi de vol, file de navettes au retour, plan des places).
- Autres : ParkAlto (hors-aéroport), O-Valet (voiturier, suivi de vols), netPark, SMS Valet.

## Stack — DÉCIDÉE : celle de LoveNest (1er octobre 2026)

Plazo reprend la stack et les conventions des dépôts `lovenest-backend`, `lovenest-admin` et
`lovenest-frontend` (décision du 01/10/2026 : « tout LoveNest »).

- **Serveur (`backend/`)** : Express 5 + TypeScript, Prisma 6 (schéma `src/prisma/schema.prisma`,
  client généré dans `src/generated/prisma-client`), services typedi, DTO class-validator,
  passport-jwt, bcrypt, envalid, winston, Swagger (`/api/docs`). Toutes les routes sont sous `/api`.
- **Hébergement : Vercel** (décision du 01/10/2026 : « pas DigitalOcean, plutôt Vercel »), région
  Paris `cdg1`. **Un seul projet Vercel avec trois services** (`vercel.json` à la racine) sur un même
  domaine : `backend` sur `/api/*`, `admin` sur `/pro/*`, `site` (Next.js) sur le reste ; le site appelle
  l'API côté serveur par une liaison (`BACKEND_URL`). L'API tourne dans une seule fonction
  (`backend/index.js`, qui charge le code compilé dans `lib/`).
  Conséquences : pas de pg-boss (pas de processus permanent), les tâches planifiées sont des routes
  `/internal/cron/...` appelées par Vercel Cron (`vercel.json` à la racine, protégées par `CRON_SECRET` ; Vercel Hobby
  n'accepte que des crons quotidiens, les lectures rafraîchissent aussi les vols ; `remind-tomorrow` est aussi appelé toutes
  les 15 minutes par un planificateur externe, cron-job.org) ; **Ignored Build Step « production seulement » (08/10/2026)** :
  aucune branche ne construit de prévisualisation (une prévisualisation migrait la base de production avec ses secrets), et
  `vercel-build` compile d'abord puis ne migre et ne lance les scripts qu'en production (`VERCEL_ENV`) ; **la migration est
  retentée quand Neon se réveille (14/10/2026)** : `lib/scripts/migrate-deploy.js` relance `prisma migrate deploy` sur P1001, P1002
  ou P1017 (5 essais en une minute environ, `domain/migrate-retry.ts`), jamais sur une migration en échec ;
  pas de fichiers de logs (winston écrit dans la console, que Vercel collecte ; erreurs sur stderr, avertissements par
  `console.warn`, pour que les journaux Vercel portent le niveau). **Exploitation (08/10/2026)** : `GET /api/health` ne touche
  rien, `GET /api/health?deep=1` interroge la base (503 `degraded`) ; `remind-tomorrow`, `track-return-flights` et `payouts`
  répondent 500 quand tout ce qui a été tenté a échoué (cron-job.org alerte sur les non-2xx) ; www.plazo.fr est proxié par
  Cloudflare : l'adresse du visiteur vient de `cf-connecting-ip`, acceptée seulement quand la requête arrive des plages
  publiées de Cloudflare (`backend/src/domain/client-ip.ts`, `site/src/lib/client-ip.ts`).
- **Base de données** : PostgreSQL + PostGIS, hébergée sur **Neon** via l'intégration Vercel (base `Plazo-db`,
  02/10/2026, à la place de Supabase). Variables injectées par Vercel : `POSTGRES_PRISMA_URL` (connexion
  mutualisée, utilisée par l'API), `DATABASE_URL_UNPOOLED` (directe, pour les migrations).
- **Espace pro (`admin/`)** : Vite + React 18 + shadcn/ui (Tailwind 3), React Router, React Query,
  sonner. Héberge l'espace pro du loueur, puis sa page de réservation (jalon 3).
- **App mobile (`mobile/`, jalon 6)** : Flutter, architecture de `lovenest-frontend` (bloc, auto_route,
  get_it, retrofit + dio, freezed, easy_localization, OneSignal pour les notifications, Codemagic
  pour les builds). Deux apps à terme (« pro » et « voyageur ») : un seul projet d'abord, deux
  parcours bien séparés, puis deux points d'entrée (flavors). **Décision du 04/10/2026 : app pro complète, équivalente
  à l'espace pro web** (A-B : deux apps « Plazo » et « Plazo Pro » sur un seul projet ; N-A : quatre onglets
  Aujourd'hui · Réservations · Parking · Plus), livrée par étapes : 1 réservations (fait), 2 flavors et onglets (fait : `--flavor pro --dart-define=APP_FLAVOR=pro`,
  `ProShellPage` à quatre onglets sous `/pro`, icône Pro vert citron (P et avion vert foncé, C-B 05/10/2026) ; iOS : schémas
  Xcode `traveller` et `pro` avec leurs configurations `-traveller` / `-pro`, identifiants `com.benfordtech.plazo` / `com.benfordtech.plazopro` sur iOS et Android (11/10/2026, Plazo Pro créée sur Google Play), `AppIcon-pro`, `RunnerPro.entitlements`
  (07/10/2026)),
  **R-C « Poste du jour » (04/10/2026)** : chaque membre choisit son poste (gérant, accueil, chauffeur, voiturier) parmi ceux
  que son rôle couvre (`allowedPosts` dans `domain/roles.ts`, `Staff.post/postSetAt`, `PATCH /internal/staff/me/post`) ; les quatre
  onglets suivent le poste (`core/helpers/posts.dart` : chauffeur Navette · Planning · Plus depuis le 30/10/2026 (avant : Navette · Arrivées · Retours · Plus), voiturier Parking ·
  Aujourd'hui · Places · Plus, accueil et gérant Aujourd'hui · Réservations · Parking · Plus), les droits restent ceux du rôle ;
  le gérant voit le poste du jour dans Équipe (web et app). Étapes de l'app pro :
  3 planning des places (fait : `/pro/planning-places`, feature `pro_spot_planning`), 4 équipe / compte / réglages (fait :
  `/pro/equipe`, `/pro/compte`, `/pro/reglages` avec le canal SMS, feature `pro_settings` ; le point de rendez-vous reste sur le web),
  5 Sur Plazo (fiche, tarifs, Stripe), 6 inscription.
- Cartographie : photo aérienne IGN BD ORTHO et Plan IGN (MapLibre + Terra Draw sur le web, `flutter_map` dans l'app) ; Google Maps
  seulement pour les liens d'itinéraire, ses conditions interdisant de tracer ou d'analyser sur son imagerie. SMS et envoi des e-mails :
  Brevo ; réception des e-mails transférés par les loueurs : Cloudflare Email Routing + relais `email-worker/` (08/10/2026 ; le domaine
  `plazo.fr` reste enregistré chez Hostinger, ses DNS sont chez Cloudflare, adresses `<slug>@plazo.fr` illimitées ; **R-A du
  08/10/2026** : sur le domaine principal, pas sur `in.plazo.fr`, car Cloudflare n'offre le « catch-all » que sur le domaine
  principal ; `reservations@plazo.fr` a sa propre règle vers la boîte de Plazo, et le Worker renvoie à `FALLBACK_ADDRESS` les
  mails des adresses qui ne sont à aucun parking).
- Suivi de vols : AeroDataBox par défaut, AirLabs au choix (`FLIGHT_TRACKING_PROVIDER`), derrière une interface
  interchangeable ; un seul fournisseur à la fois, une requête par vol, pas de repli automatique.

Contraintes : application web responsive, application mobile native iOS et Android,
interface en français, données personnelles clients → RGPD (minimiser, durée de conservation).
Le nom du produit doit rester dans UN seul fichier de configuration (il peut encore changer).

## Structure du dépôt

- `vercel.json` : le projet Vercel et ses trois services (`backend` sur `/api`, `admin` sur `/pro`,
  `site` sur le reste), la liaison site → API et le Cron ; `git.deploymentEnabled` coupe les prévisualisations des branches
  `claude/*` (08/10/2026 : le plan Hobby plafonne à 100 déploiements par 24 h, chaque push en consommait un).
- `product.json` : nom du produit et libellés de marque (seul endroit où le nom apparaît ;
  lu par le serveur, l'espace pro et le site ; `supportEmail` = `contact@plazo.fr` depuis le 22/10/2026, « configure avec brevo une
  adresse mail contact@plazo.fr » : reçue par le relais `email-worker/` et renvoyée à `FALLBACK_ADDRESS`, envoyée par Brevo), et `company` : la société éditrice, lue par le site seul (pages légales et
  `/suppression-compte`) ; un champ vide s'affiche « [à compléter] » (sauf dans le pied de page, qui l'omet) ; `support`
  (`phone`, `hours`, `responseTime`), `social` (`instagram`, `facebook`, `linkedin`) et `newsletter` (booléen) : pied de page A
  du 15/10/2026, lus par le site, chaque bloc caché tant que sa valeur est vide. **LinkedIn (06/12/2026, « la page linkedin est créée »)** : `social.linkedin` = https://www.linkedin.com/company/plazo-pro/ : bouton du pied de page voyageurs, `sameAs` de l'Organization et du `SoftwareApplication` de Plazo Pro, lien « LinkedIn » sous l'accroche du pied de page de pro.plazo.fr (`pro-footer-social`). **Benford Tech** (15/10/2026, d'après les registres
  publics : Sirene, BODACC et VIES ; Pappers refuse les lectures automatiques) : société par actions simplifiée, siège
  29 chemin des Collines, 38080 L'Isle-d'Abeau, 910 729 102 RCS Vienne, TVA FR55910729102, directeur de la publication
  Joanny Simpore ; Plazo est sa marque, et les conditions générales disent que « Plazo » désigne aussi cette société.
  Restent à fournir par Joanny : capital social, téléphone de l'éditeur, médiateur de la consommation. Changer `company`
  change les trois textes légaux : leurs dates de version bougent avec (`legal.ts`).
- `site/src/lib/legal.ts` : textes des Conditions générales (`/conditions`), des Mentions légales (`/mentions-legales`)
  et de la Politique de confidentialité (`/confidentialite`, durées de conservation reprises du code ; réservations
  anonymisées 12 mois après le retour par le cron de nuit, `backend/src/domain/retention.ts`, `Reservation.anonymizedAt`),
  rédigés d'après le fonctionnement réel (06/10/2026), **projet à faire valider par un juriste** (pages non indexées ;
  le bandeau « Projet, à valider avec un juriste » a été retiré le 13/10/2026 à la demande de Joanny, « enlève ») ; à tenir
  à jour quand une règle change (paiement, annulation, classement, données).
- `backend/` : API REST sous `/api` (`index.js` = point d'entrée Vercel). Les routes du personnel du loueur
  sont sous `/api/internal/...` (`StaffAuthMiddleware`, jetons stockés en base et révocables), comme les
  routes staff de LoveNest ; celles du site voyageurs sous `/api/public/...`.
- `admin/` : espace pro, servi sous `/pro`. L'onglet « Parking » a quatre volets : `/parking/plan` (bloc 2, étape
  « Plan », **éditeur R-A du 07/10/2026** : une seule carte IGN, une barre d'outils à gauche Contour · Zone de parking ·
  Zone de passage · Obstacle · Repères · Places, une carte flottante par outil, le nombre de places en tête ; moteur de
  l'estimateur `src/lib/capacity/*`, pages `src/pages/parking/plan/*`, places numérotées par `src/lib/plan/numbering.ts`,
  routes `/api/internal/parkings/:id/plan…`, tables `parking_plans` et `parking_spots` ; les anciens chemins
  `/parking/plan/terrain|zones|places` ouvrent l'outil correspondant), `/parking/occupation` (étape « Occupation », 04/10/2026 : plan en couleurs, arrivées à placer avec
  place proposée, recherche par plaque / nom / référence, crochet des clés ; routes `/api/internal/parkings/:id/occupation…`
  et `POST /api/internal/reservations/:id/spot` ; champs `Reservation.spotId` et `keyHook`), `/parking/planning` (étape
  « Planning des places ») et `/parking/reglages`.
  L'onglet « Parking » est ouvert à tout le personnel (`reservations:view`) ; Plan et Réglages restent aux gérants. L'espace « Plateforme » du super admin (`PLATFORM_ADMIN_EMAILS`) est sous
  `/pro/plateforme` (pages `src/pages/platform/*`, routes serveur `/api/internal/platform/...` protégées par
  `PlatformAdminMiddleware`) ; l'inscription libre des loueurs sous `/pro/inscription`. Notifications de la plateforme
  (choix E-A + C-A du 05/10/2026) : `/pro/plateforme/notifications`, table `platform_notifications`, routes
  `/api/internal/platform/notifications[/audience]` ; envoi push à tous les pros (réglage `Staff.notifyPlatform`) ou à tous
  les voyageurs (appareils enregistrés, deux envois par jour au plus, 429 `daily_limit`). **Promotions aux voyageurs, choix A « Message
  promo » (13/11/2026, « l'admin de la plateforme peut envoyer des notif, des promo de réservation aux utilisateurs Plazo client », maquettes
  https://claude.ai/artifact/QVEjFhRHjcKpbf5gt8RcpX)** : genre « Promotion » de Plateforme › Notifications (audience `promotion`, migration
  `traveller_offers`) : un push aux seuls téléphones de l'app Plazo qui ont allumé « Offres et bons plans » (Plus › Notifications de l'app,
  éteint d'office ; table `traveller_app_devices` : identifiant OneSignal, plateforme, `offers`, `offersAt`, `lastSeenAt`, sans donnée
  personnelle ; `PUT /public/app-devices/:subscriptionId { offers?, platform? }` au lancement et à l'interrupteur, `DELETE` ; `appDeviceLimiter`
  30 par 15 min ; effacés 13 mois après la dernière ouverture, `purge-expired-tokens` › `appDevicesPurged`), réservation ou non ; filtres
  « Ont déjà réservé à <aéroport> » et « Sans réservation à venir » (`TravellerAppDeviceService.offerIds`, par `traveller_devices`) ; lien
  `{ kind: search | parking, airport, parking?, arrival?, return? }` (`domain/promotion.ts`, `promotionLinkErrors`, 400 `link.*` /
  `filters.airport`) : le push porte `data { type: 'promotion', path }` et l'app ouvre la recherche ou la fiche à ces dates
  (`/lyon-saint-exupery/recherche?arrivee=…&retour=…`) ; aucun prix ne change ; deux promotions par 7 jours au plus (429 `weekly_limit`,
  `nextPromotionAt` du compte) ; `PlatformNotification.link/filters`. Politique de confidentialité (consentement, durée). Pas encore : B (codes
  promo), C (campagnes, mail, statistiques). Espace pro : « Genre · Information | Promotion » de la page (`PromotionForm` :
  filtres, « Ouvre dans l'app » Accueil · Recherche · Fiche d'un parking avec dates, nombre de téléphones, aperçu, « Prochaine promotion
  possible le … » ; `lib/promotion.ts`). App Plazo : section « Notifications » de Plus (« Ma réservation · Toujours » et l'interrupteur
  `offers-switch`, `features/offers` : `OffersSwitch`, `OffersDataSource` par Dio, choix gardé `offers.enabled` ; allumer demande la
  permission des notifications), `AppDevicePing` au lancement (sans demander la permission, `PushService.currentId`), et un push
  `promotion` ouvre son chemin (`pushPath`, sinon Rechercher). Tests `promotions.test.ts`, `NotificationsPage.test.tsx`,
  `offers_switch_test.dart`. **Changer de parking, direction A (10/11/2026, « Je veux pouvoir naviguer entre les parkings en tant que super admin », maquettes
  https://claude.ai/artifact/YNc1gxT1wvRA9L1hw8MbPK)** : pour le super admin, le nom du parking dans la barre haute (et sur téléphone
  en haut du rail) ouvre `ParkingSwitcher` (`components/platform/ParkingSwitcher.tsx`, `lib/parking-switcher.ts`), qui remplace le menu
  « Changer de vue » (aussi dans la barre de la Plateforme) : recherche sans accents (les archivés en plus quand on cherche), « Récents »
  (3, gardés dans le navigateur `plazo:recent-parkings`), « Tous les loueurs · N » avec la pastille d'état (Invitation, Suspendu, Archivé,
  Démo, Tests), puis « Toute la plateforme » et « Mon espace (…) » ; Ctrl K (⌘K) l'ouvre, flèches et Entrée au clavier. Choisir un parking
  ferme la consultation en cours et en ouvre une autre (`startViewAs`), « Mon espace » la ferme ; on reste sur la même page
  (`samePageIn` : une réservation donne la liste, un contrat les Réglages, la Plateforme le tableau de bord), toutes les requêtes sont
  relues (`resetQueries`, `<main key={operatorId}>`). `/staff/me` › `viewAs.realOperatorId/realOperatorName` donne son propre espace.
  Les règles de la consultation ne changent pas. Tests `ParkingSwitcher.test.tsx`, `platform-space.test.ts`.
  **Plus de décalage entre le parking choisi et les données (24/11/2026, « souvent un décalage entre le parking sélectionné et le parking affiché » : bandeau GoPark 60000, chiffres du parking de test)** : la consultation est partagée par les onglets (`localStorage`) ; un autre onglet qui change de parking ou revient à son espace fait suivre celui-ci (`storage`, cache vidé, `/staff/me` relu, `AuthContext`) ; en passant d'un parking à l'autre, la nouvelle consultation est posée avant de fermer l'ancienne (plus d'appel avec la session propre entre les deux) ; une réponse arrivée après un changement de parking est écartée (`session_changed` d'`authorizedFetch`). Test `view-as-switch.test.ts`.
  **Espace super admin, A + la page loueur de C (11/11/2026, « redesign la partie super admin », maquettes
  https://claude.ai/artifact/J9vfWx7FuFYrdHgGKaJT7L, « A avec la page loueur de C »)** : `PlatformLayout` devient un rail à gauche
  comme l'espace du loueur (sur téléphone une rangée en haut), en trois groupes Pilotage (Vue d'ensemble, Loueurs, Annonces avec le
  nombre à valider, Réservations, Paiements) · Croissance (Prospection, Référencement, Notifications) · Outils (Outil capacité), le
  sélecteur de parking en tête et le compte avec la déconnexion au pied. **Vue d'ensemble** `/pro/plateforme` (`PlatformOverviewPage`,
  `GET /internal/platform/overview`) : chiffres des seuls vrais loueurs (`operatorKind` de `domain/platform-overview.ts` : `real` ·
  `test` « … (tests) » · `demo` (seed ou démo des prospects) · `platform` ; `kind` servi aussi par la liste des loueurs) : loueurs réels
  actifs et invitations, réservations du mois (les autres en « + N »), commission Plazo du mois (réservations Plazo payées) ; « À
  traiter » (`platformTodos` : annonce à valider, reversements refusés, Stripe à relier, invitation expirée, pas de contrat Plazo ou
  contrat à signer ; chaque ligne mène où ça se règle) ; loueurs filtrés Réels · Tests et démo · Archivés. **Page d'un loueur**
  `/pro/plateforme/loueurs/:id` (`PlatformOperatorPage`, `GET /internal/platform/operators/:id`, 404 `not_found`) : bandeau vert
  (état, genre, aéroport et places, gérant, « Ouvrir son espace »), onglets `?onglet=` Vue d'ensemble · Annonce · Paiements · Contrat
  (`OperatorContractPanel`) · Équipe · Journal, tuiles Annonce · Paiements · Contrat · Commission (modifiable), activité du mois
  (réservations, dont Plazo, mails à vérifier, reversements refusés), journal des actions des administrateurs de la plateforme sur ce
  loueur (30 dernières), zone sensible (`RowActions` sans « Ouvrir son espace ») ; le nom d'un loueur dans la page Loueurs y mène.
  Tests `platform-overview.test.ts`, `PlatformOverviewPage.test.tsx`.
  **Archivage des loueurs (09/10/2026,
  « archive les parkings suspendus »)** : `Operator.archivedAt` (CHECK : archivé ⇒ suspendu ; migration `operator_archived`, qui
  archive tout loueur suspendu à son déploiement), `POST /internal/platform/operators/:id/archive` (409 `not_suspended`) et
  `…/unarchive`, `GET …/operators?view=archived` (+ `counts`), « Réactiver » désarchive ; Loueurs : pilules « Loueurs · Archivés »
  (`?vue=archives`), « Archiver » sur un loueur suspendu, « Désarchiver » ; les annonces d'un loueur archivé quittent Annonces ;
  rappels, suivi des vols et préparation des files l'ignorent (pas les reversements) ; `DemoSeedService.archive` archive aussi.
  **Mail d'invitation (22/10/2026, « inclure le lien de l'env de démo, les liens stores, la validation Apple en cours »)** :
  `invitationEmail` (`domain/account-messages.ts`) ajoute, sous le bouton « Choisir mon mot de passe », un paragraphe et trois liens :
  « Essayer la démo » (`siteUrl('/pro/demo')`), « Plazo Pro sur Google Play (Android) » (`PLAZO_PRO_PLAY_STORE_URL`, déduit du
  nom de paquet) et « Plazo Pro sur l'App Store (iPhone) » : le lien `PLAZO_PRO_APP_STORE_URL` (variable Vercel à poser dès
  qu'Apple a publié l'app), sinon la mention « validation par Apple en cours, le lien vous sera envoyé dès qu'elle est
  publiée » ; « Renvoyer l'invitation » envoie le même mail ; test `account-messages.test.ts`. **Gabarit aux couleurs de l'espace pro
  (23/10/2026, « mets à jour le template »)** : les mails du loueur (`account-messages.ts` : invitation, confirmation d'adresse,
  fiche, contrat) passent du noir et jaune de la direction B à C-B (fond `#EEF0EE`, carte blanche arrondie, plaque citron
  « Plazo » et « PRO » vert foncé, bouton citron en pilule, titres et liens vert foncé) ; test envoyé à Joanny par Brevo
  (gabarit transactionnel n° 1 « Plazo · Invitation du loueur (test du 23/10/2026) », à supprimer ou garder comme aperçu). **Badges officiels des stores (23/10/2026, « mets les liens derrière des icônes officielles des stores »)** : les deux
  liens des stores sont les badges « Disponible sur Google Play » et « Télécharger dans l'App Store » (PNG dans `site/public/badges/`,
  servis par le site, `badgesBase` = `siteUrl('')` ; `StoreBadge`, `STORE_BADGE_PATHS`), côte à côte sous le lien de la démo ; sans
  adresse App Store, le badge Apple est grisé, sans lien, avec la mention sous lui ; sans adresse du site, liens en texte.
  **« Ouvrir son espace » pendant l'invitation (09/10/2026, « pouvoir commencer à modifier un parking en cours
  d'invitation »)** : le bouton est aussi proposé à côté de « Renvoyer l'invitation » ; la plateforme prépare réglages, plan,
  fiche et tarifs (écritures tracées `view_as.write`), le gérant les retrouve en acceptant ; la colonne Annonce montre la
  fiche préparée. **Suppression d'un loueur (09/10/2026, « pouvoir supprimer un parking »)** : « Supprimer » sur une invitation
  jamais acceptée ou un loueur suspendu (archivé ou non) ; `GET /internal/platform/operators/:id/deletion` (ce qui part :
  `counts` ; `deletable`, `reason`) puis `DELETE /internal/platform/operators/:id` (cascades de la base : parkings, plan, fiche,
  tarifs, réservations, équipe, mails, navettes) ; refusé pour le compte de la plateforme (400 `cannot_delete_platform`), un
  loueur actif qui a servi (409 `not_suspended`) et un loueur avec un paiement en ligne payé, remboursé ou reversé (409
  `has_payments` : comptabilité, l'archiver), sauf une démo ; 409 `payment_in_progress` pendant une attente de paiement, et
  `PaymentService.closeLingeringPayments` ferme d'abord chez Stripe les paiements des attentes échues (intention annulée, page
  expirée ; payé entre-temps → confirmé, le loueur reste) ; effacement sous le verrou des paiements et tracé `operator.deleted`
  dans la même transaction, au journal du loueur de la plateforme (`actingAs.realOperatorId`).
  **Prospection (18/10/2026, « ajoute un outil d'envoi d'email de prospection pour la gestion de la plateforme », choix « A avec
  les relances de B » des maquettes https://claude.ai/artifact/HqTwh9jmTKSJKB5oUNYtpq)** : onglet Plateforme › Prospection
  `/pro/plateforme/prospection` (`ProspectingPage.tsx`, dialogues dans `pages/platform/prospecting/`, `lib/prospecting.ts`) :
  « Importer un CSV » (lu dans le navigateur, colonnes parking, prénom, nom, e-mail, ville, aéroport, téléphone, notes, séparateur
  ; ou , ; aperçu par l'API en `dryRun` : à ajouter, déjà dans la liste, désinscrit, erreur, puis « Importer N prospects »),
  « + Ajouter un prospect », pilules Tous · À contacter · Contactés · Ont répondu · Intéressés · Pas intéressés · Désinscrits
  avec comptages et filtre d'aéroport, tableau (parking et ville, contact et e-mail, aéroport, état, prochain envoi « Relance ·
  21 oct. »), menu par prospect (A répondu, Intéressé, Pas intéressé, Arrêter les relances, Inviter sur Plazo → formulaire
  d'invitation de Loueurs prérempli par `?inviter=1&parking=&prenom=&nom=&email=`, Modifier, Désinscrire, Supprimer ; questions
  par `useConfirm`) ; panneau « Envoyer à N prospects » : la séquence de B (1 Premier contact J0, 2 Relance J+4, 3 Dernier
  message J+10 par défaut, variables `{prénom} {nom} {parking} {aéroport} {ville}`), aperçu pour le premier choisi, « 12 / 50
  aujourd'hui », « M'envoyer un test », « Envoyer à N prospects » (confirmé) ; « Modifier les mails » (objet, message, délai,
  relance éteinte, plafond du jour). Serveur : migration `prospecting`, tables `prospects` (adresse en minuscules unique,
  `source` manual | csv, `status` to_contact | contacted | replied | interested | not_interested | unsubscribed, `step` dernier
  mail envoyé, `nextSendAt`, `firstContactedAt` = J0, `stoppedAt`, `sendingAt` (réservation d'un passage), `failedAttempts`,
  `enrolledById` ; CHECK : rien de prévu pour un prospect fermé), `prospect_messages` (objet, id Brevo, sent | failed, code
  d'erreur ; pas le texte), `prospecting_settings` (ligne unique `default` : étapes JSON, `dailyCap` 500 depuis le 17/11/2026, « passe le plafond par défaut à 500 », 1 à 1 000 ; migration `prospecting_cap_500` : un plafond resté à 50 passe à 500, un plafond choisi à la main reste) et
  `prospect_suppressions` (sha256 de l'adresse, gardé après la suppression du prospect : ni réimport ni envoi) ;
  `domain/prospecting.ts` (variables, échappement HTML, mail avec l'éditeur de `product.json` › `company` et le lien de
  désinscription, fenêtre du lundi au vendredi 09:00–18:00 Europe/Paris, relance N jours après J0 à la même heure remise dans la
  fenêtre, plafond, validation d'un prospect et de la séquence) ; `ProspectingService` + routes
  `/api/internal/platform/prospects…` (`PlatformAdminMiddleware`, écritures tracées `prospect.*` / `prospecting.*` sans adresse
  ni nom) : `sendNow` inscrit les prospects « À contacter » jamais écrits et envoie le mail 1 tout de suite dans la limite du
  plafond du jour (les autres partent à la prochaine ouverture), `runDue` envoie dans la fenêtre et sous le plafond, chaque
  prospect réservé d'abord (`FOR UPDATE SKIP LOCKED` sur `sendingAt`) : deux passages n'envoient jamais deux fois ; une réponse,
  un intérêt, un refus ou une désinscription arrêtent tout ; un refus de Brevo est retenté une heure plus tard, 3 refus
  arrêtent ; mails par Brevo (`NotificationService.emailProspect`) avec `List-Unsubscribe` (https et mailto de la réponse) et
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Lien public `GET /api/public/prospecting/unsubscribe/:token` (petite page
  avec un bouton, ne désinscrit pas d'elle-même) et `POST` (bouton et désinscription en un clic, RFC 8058) ; jeton = id + HMAC de
  `SECRET_KEY`, comparé à temps constant. Envoi par le passage de 15 minutes de `remind-tomorrow` (dans son propre try/catch, sans
  changer son statut) et `GET /internal/cron/prospecting` ; purge de nuit 3 ans après le dernier contact (ou la saisie).
  **Réglages par défaut, à confirmer par Joanny** : expéditeur `PROSPECTING_SENDER_EMAIL` / `PROSPECTING_SENDER_NAME` (sinon
  `EMAIL_FROM`), réponses à `PROSPECTING_REPLY_TO` (sinon l'administrateur qui a envoyé), téléphone `PROSPECTING_PHONE` sous la signature (19/10/2026, numéro
  français écrit « 07 21 17 75 90 », `displayPhone` ; rien sans lui), prospects saisis à la main ou importés
  d'un CSV fourni (aucune collecte sur les comparateurs), textes des trois mails modifiables (par défaut, depuis le 08/11/2026, « un mail concis avec les liens store et le lien de démo, une liste des fonctionnalités de Plazo Pro et l'avantage pour leurs utilisateurs ; dis qu'une dizaine de parkings l'utilisent déjà » : mail 1 court avec la liste « Pour votre équipe » (comparateurs dans un planning, navette et vols, plan et clés, contrat et état des lieux, SMS de la veille et chiffre d'affaires net) et « Pour vos clients » (navette en direct, point de rendez-vous à l'atterrissage, réservation et voiture retrouvées), relances 2 et 3 en quelques lignes, `{lien_demo}` dans les trois, objets inchangés, « une dizaine de parkings » ; `defaultSteps` ; **la séquence enregistrée prend ces textes (« mets le mail à jour »)** : la migration `prospecting_default_texts` retire les objets et les textes enregistrés, chaque étape garde son délai et son interrupteur, et `stepsOf` reprend les textes de `defaultSteps` pour une étape sans texte). Politique de confidentialité :
  section 11 « Prospection des parkings ». **Gabarit mis à niveau (23/10/2026, « mets à niveau le mail de prospection »)** : `prospectEmail` prend la forme
  des mails du loueur (fond clair, carte blanche, plaque citron « Plazo »), le texte de l'étape gardé tel quel en paragraphes
  (adresses tapées rendues cliquables, `linkify`), un bouton citron « Voir la démo de Plazo » quand l'étape porte `{lien_demo}`,
  la signature, puis **les badges des stores de Plazo Pro** (« avec les liens des apps sur le store », même jour : `proStoreBadges` et
  `storeBadgesHtml` partagés avec l'invitation, `ProspectingService.stores()` ; Google Play cliquable, App Store grisé tant que
  `PLAZO_PRO_APP_STORE_URL` manque ; deux lignes dans la version texte), puis sous la carte la raison, l'éditeur et le lien de
  désinscription.
  **L'app des voyageurs dans le mail (13/11/2026, « mets à niveau le mail de prospection car Plazo client a été approuvé sur l'appstore »)** :
  sous les badges de Plazo Pro, « L'application de vos clients, Plazo, déjà sur l'App Store et Google Play » et ses deux badges
  (`travellerStoreBadges`, option `travellerStores` de `prospectEmail`, `PLAZO_PLAY_STORE_URL` / `PLAZO_APP_STORE_URL` de `config`, la page
  publiée par Apple par défaut), deux lignes dans la version texte ; le mail 1 par défaut dit « dans l'application Plazo, sur l'App Store et
  Google Play » ; la page de rebond du lien court (`appStoreUrl` de `site/src/lib/app-link.ts`) prend la même page par défaut au lieu de
  « Bientôt sur l'App Store ». Plazo Pro est publiée sur l'App Store depuis le 01/12/2026 (« plazo a été validé sur app store ») : `PLAZO_PRO_APP_STORE_URL` vaut par défaut la page d'Apple (https://apps.apple.com/fr/app/plazo-pro-%C3%A9quipes-parking/id6821635650), la variable Vercel la remplace ; le badge Apple n'est plus grisé dans les mails d'invitation, de prospection et la page d'invitation.
  **Images dans le premier mail, direction B (09/11/2026, « il faut des images dans le mail pour illustrer », maquettes
  https://claude.ai/artifact/3tvu7w8QKu47ti3QYW5eLq)** : sous l'introduction (après le deuxième paragraphe) du mail 1 seulement,
  trois écrans de Plazo Pro côte à côte avec leur légende, « Le planning du jour », « La navette en direct », « Chaque voiture à
  sa place » (`MAIL_SCREENS`, `screensHtml`, option `screens` de `prospectEmail`, posée par `sendOne` et « M'envoyer un test »
  pour l'étape 1) ; JPEG de 360 px dans `site/public/mail/` (haut des captures des stores, parking de démo), servis par le site
  comme les badges (rien sans l'adresse du site), texte alternatif pour les messageries qui bloquent les images, rien dans la
  version texte ; les relances restent sans image.
  **Bannière en plus (09/11/2026, « mets A et B ensemble »)** : la carte de partage verte de Plazo Pro en tête du même mail
  (`MAIL_BANNER`, `bannerHtml`, `site/public/mail/plazo-pro-banniere.jpg`, 1 200 px, environ 50 Ko), liée à la démo du prospect
  quand il en a une ; la petite plaque « Plazo » n'est plus mise sous elle.
  **Démo de Plazo Pro pour les prospects (21/10/2026, « mets un environnement de démo de l'app », choix « Prospects (loueurs) »,
  « Plazo Pro seulement », puis « A + B + C » des maquettes https://claude.ai/artifact/PEfDugiJ1UzV5upZcDwHur)** : la démo tourne dans
  l'espace pro web (`/pro/demo`), pas dans un build Flutter. **A** : `DemoEntryPage` (`/pro/demo` pour tous, `/pro/demo/<jeton>` pour le
  lien d'un prospect : « Bonjour <parking> : voici votre démo. », un lien expiré ou inconnu laisse entrer sans compter) : rôle Gérant ·
  Accueil · Chauffeur · Voiturier puis « Entrer dans la démo » (`POST /internal/auth/demo` `{ role, token? }`, `demoLimiter` 30 par
  15 min ; 400 `invalid_role`, 404 `demo_link_unknown`, 410 `demo_link_expired`) ; lien « Essayer la démo » sur la connexion. **B** :
  loueur unique `Operator.prospectDemo` (« Parking des Cèdres (démo) », index unique partiel, migration `prospect_demo`), sans fiche
  publique, semé à la première entrée (`ProspectDemoService.ensure` : 10 files de 12, 3 navettes, tarifs, commissions Allopark 18 % et
  Onepark 20 %, 5 réservations de comparateurs dont 2 sans prix, quatre membres `demo-*@demo.plazo.invalid` au mot de passe aléatoire
  que personne ne connaît), animé par le flux continu du chauffeur (`TestFeedService` accepte ce loueur), effacé et resemé chaque nuit
  par `purge-expired-tokens` (01:00 UTC, `reset`, sessions comprises) ; session marquée `demo` (`config/passport.ts`,
  `user.demo.resetsAt` de `/staff/me`) : `RefuseInViewAs` refuse tout ce qu'il refuse en consultation (équipe, mots de passe,
  paiements, réglages personnels) avec 403 `demo_read_only`, sauf les gestes du chauffeur (`allowDemo`) ; aucun SMS (`sendTravellerSms`
  → `skipped`, code de signature refusé) ni e-mail du contrat ne part (`isProspectDemoOperator`, `services/demo-guard.ts`) ; bandeau
  citron `DemoBanner` « Démo · données fictives · remise à zéro cette nuit » avec « Quitter » (vers `/demo`), carte « À essayer » du
  tableau de bord selon le rôle (`DemoTryCard`). **C** : Plateforme › Prospection, colonne « Démo » : « Créer un lien de démo »
  (`POST /internal/platform/prospects/:id/demo-link` `{ renew? }`, table `demo_links` : jeton de 12 caractères, 14 jours, gardé tant
  qu'il vaut, `opens`, `lastOpenedAt`), « Ouverte N fois · <date> », « Lien valable jusqu'au … », « Lien expiré » → « Nouveau lien »,
  carte du lien avec « Copier » ; `demo` sur chaque prospect de la liste ; variable `{lien_demo}` des mails (le lien du prospect, créé à
  l'envoi ; un exemple dans l'aperçu et le test) ; `GET /public/demo/links/:jeton` (état, nom du parking). Tests
  `prospect-demo.test.ts`, `DemoEntryPage.test.tsx`.
  **Dans Plazo Pro, « Lien + bouton » (19/11/2026, « pouvoir lancer l'app mobile Plazo Pro en mode démo avec le lien »)** :
  page `ProDemoPage` (`/pro/demo`) et `ProDemoLinkPage` (`/pro/demo/:token`), sans garde (`features/pro_demo` : `ProDemoView`,
  `DemoDataSource` par Dio sans freezed : `GET /public/demo/links/:token`, `POST /internal/auth/demo`, session gardée par
  `storeStaffSession` puis `ProAuthJoined`) : bonjour au parking du prospect, rôle Gérant · Accueil · Chauffeur · Voiturier,
  « Entrer dans la démo », un lien expiré ou inconnu laisse entrer sans compter (comme le web), erreurs traduites
  (`demo_link_unknown`, `demo_link_expired`, `demo_unavailable`) ; entrer remplace la session ouverte ; « Essayer la démo »
  (`pro-login-demo`) sous la connexion ; bandeau citron `ProDemoBanner` en tête des onglets (« Démo · données fictives · remise à
  zéro cette nuit », « Quitter » → déconnexion puis `/pro/demo`), membre de la démo reconnu à son adresse `@demo.plazo.invalid`
  (`StaffModel.isDemo`). Liens : `https://pro.plazo.fr/pro/demo…` ouvre l'app : Android (`android/app/src/pro/AndroidManifest.xml`,
  pro.plazo.fr et www.plazo.fr, `autoVerify` ; empreinte Play App Signing de `com.benfordtech.plazopro` publiée dans
  `assetlinks.json` le 19/11/2026) ; iOS : `apple-app-site-association` liste `/pro/demo` et `/pro/demo/*` pour
  `3BX4795V2Y.com.benfordtech.plazopro`, et `applinks:pro.plazo.fr` n'est ajouté à `RunnerPro.entitlements` par
  `mobile-release` (Codemagic et GitHub Actions, étape « Liens de la démo (Plazo Pro) ») que si le profil App Store de Plazo Pro
  porte la capacité « Associated Domains » (sinon avertissement, le lien ouvre la démo web). Test `pro_demo_page_test.dart`.
  **Messages reçus simulés (18/11/2026, « Simule les messages reçus sur les env de démo »)** : la démo des prospects a sa boîte
  « Messages » remplie : cinq conversations semées avec elle (`DEMO_THREADS` de `domain/demo-messages.ts` : WhatsApp, SMS et app,
  liées aux réservations `DEMO_BOOKINGS` de `domain/prospect-demo.ts`, numéros fictifs 06 39 98, deux non lues, deux traitées avec la
  réponse de Sami), puis un message nouveau de la liste `DEMO_POOL` par créneau de 20 minutes tant que quelqu'un regarde
  (`DemoMessagesService.tick`, appelé par `nav/counts` et la liste de la boîte pour une session de démo ; clé unique
  `demo:<loueur>:slot:<n>` : jamais deux fois), avec la cloche ; en démo, une réponse est gardée et montrée « remise », jamais envoyée
  (ni Meta, ni SMS, ni push ; `RefuseInDemo` retiré de `…/reply`) ; la suppression reste refusée (démo partagée). Test
  `demo-messages.test.ts`.
  **Classement par région (19/10/2026, « classe les prospects par région », choix « Groupés par région » + « De l'aéroport »)** :
  le tableau est découpé en blocs repliables, un par région (en-tête « AUVERGNE-RHÔNE-ALPES · 14 », nombre sous les filtres en
  cours ; régions dans l'ordre alphabétique, « Sans région » en dernier ; replis gardés dans le navigateur,
  `plazo:prospects-collapsed-regions`), « Tout cocher dans la région » / « Tout décocher » par bloc (le panneau d'envoi suit la
  sélection), filtre « Toutes les régions » à côté des pilules et de l'aéroport (options : régions qui ont des prospects avec leur
  nombre, puis « Sans région ») ; région affichée sous le code de l'aéroport (« · choisie à la main »). Région = celle choisie à la
  main (`Prospect.region`, migration `prospect_region` avec CHECK des 18 clés), sinon celle de l'aéroport
  (`domain/prospect-regions.ts` : 13 régions métropolitaines + Guadeloupe, Martinique, Guyane, La Réunion, Mayotte, et **Suisse** depuis
  le 03/11/2026 (« rajoute des prospects en Suisse » : GVA, ZRH, BRN, LUG, SIR ; « CH », « Schweiz » lus ; migration
  `prospect_region_switzerland` ; `{aéroport}` d'un aéroport hors table `airports` = sa ville, « Genève ») ;
  `AIRPORT_REGIONS` ne liste que des aéroports vérifiés : BVA en Hauts-de-France, BSL/MLH en Grand Est, Brive laissé de côté),
  sinon aucune ; formulaire : « Région : Automatique (d'après l'aéroport) | <région> » ; colonne CSV facultative « région »
  (`parseRegion` : nom ou clé, casse, accents, espaces et tirets ignorés, PACA / AURA / IDF ; inconnue → ligne en erreur
  `invalid_region`). API : `region { key, label, manual }` et `regionOverride` par prospect, `regions` (toutes, alphabétiques) et
  `regionCounts` (par clé et `none`, sous le filtre d'aéroport), `?region=<clé>|none` ; les pilules d'état suivent les filtres
  d'aéroport et de région. La liste n'est pas paginée (2 000 prospects au plus, comme avant) : la page reçoit tout ce que
  montrent les filtres et forme les blocs elle-même (`groupByRegion` de `admin/src/lib/prospecting.ts`).
  **Import par GitHub Actions (07/11/2026, « Ajoute le workflow d'import de prospects »)** : workflow « Import de prospects »
  (`prospects-import.yml`, à la main ; `.github/scripts/import_prospects.py`) : le CSV de « Importer un CSV » (mêmes colonnes, lu
  comme `readProspectsCsv`) passe compressé en `csv_gz_b64` (`gzip -c f.csv | base64 -w0`), puis `POST …/prospects/import` :
  aperçu par défaut (`dryRun`), `appliquer` pour écrire ; résumé par ligne (parking, aéroport, résultat), jamais une adresse ;
  secrets `PLAZO_ADMIN_EMAIL` / `PLAZO_ADMIN_PASSWORD` (un administrateur de la plateforme), session fermée à la fin ; rien n'est
  jamais envoyé aux prospects (les mails partent de la page). Liste France du 07/11/2026 (57 parkings, maturité du système
  d'information « SI n/4 » en tête des notes) relevée sur les sites des exploitants eux-mêmes.
  **E-mails trouvés sur les sites (18/11/2026, « complete les prospects en visitant les sites pour recuperer le mail »)** : workflow
  « E-mails des prospects (sites) » (`prospects-emails.yml`, à la main ; `.github/scripts/prospect_emails.py`) : pour chaque prospect
  sans e-mail avec un site (désinscrits exclus), la page d'accueil, ses liens de contact ou de mentions légales, puis /contact,
  /mentions-legales, /impressum…, 6 pages au plus, robots.txt respecté ; adresses des liens mailto et du texte (« [at] » compris),
  celle du domaine du site d'abord (reservation@, contact@, info@ avant les autres, dpo@ ou jobs@ en dernier), sinon une adresse de
  messagerie (gmail, orange…) publiée par le site, jamais celle d'une autre société (agence web, comparateur) ; puis l'import avec
  `complete` (même nom au même aéroport, jamais une adresse déjà prise ni désinscrite) ; aperçu par défaut, `appliquer` pour écrire ;
  le résumé montre l'adresse masquée « c•••@parking-x.fr ».
  **Nouveaux parkings (22/11/2026, « comment trouver les parking avec navette qui vienne d'ouvrir ? » → « ok »)** : workflow
  « Nouveaux parkings (annuaire des entreprises) » (`prospects-new-parkings.yml`, à la main ; `.github/scripts/new_parkings.py`) :
  l'annuaire des entreprises de l'État (`recherche-entreprises.api.gouv.fr/near_point`, sans clé) autour de chaque aéroport
  (`AIRPORT_POINTS`, 44 aéroports français ; `aeroports` LYS par défaut ou « tous », `rayon_km` 15, `mois` 12) : établissements
  ouverts au code 52.21Z créés depuis N mois (société nouvelle ou nouvel établissement d'une plus ancienne), hors grandes et
  moyennes entreprises (GE, ETI) et hors dépannage, autoroutes, rail et transports publics (`NOT_PARKING`) ; un nom qui dit
  parking, parc, navette, voiturier ou aéroport est marqué « parking », les autres « à vérifier » ; puis l'import (nom, commune,
  aéroport, dirigeant quand c'est une personne, notes « Créé le … · SIRET … · adresse ») : aperçu par défaut, `appliquer` pour
  écrire, un prospect déjà listé ou désinscrit laissé de côté ; « E-mails des prospects (sites) » cherche ensuite leur adresse.
  **Et ceux qui vont ouvrir (22/11/2026, « comment trouver les parking avec navette qui vont ouvrir ? » → « oui »)** : seconde source
  `source` bodacc (`tous` par défaut, `annuaire` pour la première seule) : les annonces de création du BODACC (open data de la DILA,
  `annonces-commerciales`, sans clé) des départements de chaque aéroport (`AIRPORT_DEPARTMENTS`) dont l'activité déclarée dit garder
  des voitures (parking, stationnement, garer) et conduire à l'aéroport (aéroport, navette) (`KEEPS_CARS`, `SERVES_TRAVELLERS`),
  jamais un voiturier ou un chauffeur indépendant seul ni la sous-traitance (`NOT_AIRPORT_PARKING`) ; note « Annonce de création au
  BODACC le … · début d'activité prévu le … · SIREN · adresse · activité », « pas encore ouvert » quand le début est à venir ; une
  même société trouvée deux fois n'est importée qu'une fois. **Vérifier avant d'importer (23/11/2026, « les prospect ne sont pas des parkings d'aeroport avec navette !!! verifie avant ! » : les passages du 22/11 avaient importé 121 garages, dépanneurs, épaviste et particuliers)** : le workflow ne donne plus que des candidats ; rien n'est importé sans l'entrée « verifies » (`VERIFIED`, noms vérifiés un par un sur leur site ou un comparateur : parking d'aéroport avec navette ou voiturier). Workflow « Nettoyage des nouveaux parkings » (`prospects-cleanup.yml`, `.github/scripts/prospects_cleanup.py`, à la main, aperçu par défaut) : parmi les prospects marqués « Nouveau parking », garde les noms de « garder », supprime ceux créés par le workflow (« depuis ») jamais contactés, retire seulement le marqueur des autres. **Marqueurs, choix A (22/11/2026, « mets des marqueurs sur l'interface pour les retrouver », maquettes
  https://claude.ai/artifact/ByieAyEtt3ahY7Qq2wLMKE)** : `Prospect.origin` (`bodacc` · `directory`, nul sinon), `foundOn` (jour de
  création ou d'annonce) et `opensOn` (début d'activité déclaré), « AAAA-MM-JJ » (migration `prospect_origin`, CHECK) ; l'import les
  accepte (400 `invalid`), `completionOf` les pose sur un prospect déjà présent, et le workflow les envoie avec `complete` (un
  prospect déjà listé reçoit son marqueur) ; page : pastille « Nouveau parking · BODACC » / « · annuaire » sous le nom (« BODACC » /
  « Annuaire » sur téléphone), ambre « Pas encore ouvert · début le 1 déc. » tant que `opensOn` est à venir (`notOpenYet`), filtre
  « Origine » (Nouveaux parkings · BODACC · Annuaire · Fichier CSV · Saisi à la main). Lancé à la main (une écriture automatique planifiée a été refusée). **Noms de domaine (25/11/2026, « Peut on anticiper encore plus les ouverture de parking d'aéroport avec navette ? » → « Les noms de domaines »)** : workflow « Nouveaux parkings (noms de domaine) » (`prospects-new-domains.yml`, à la main ; `.github/scripts/new_domains.py`, `jours` 30 par défaut, 365 au plus) : la liste quotidienne des .fr créés publiée par l'AFNIC (open data, sans clé), un nom gardé quand il dit parking (park, valet, voiturier, navette, shuttle, stationnement) et aéroport (aéroport, airport, fly, jet, Roissy, Orly, Beauvais, Saint-Exupéry, Blagnac… : « fort ») ou seulement une grande ville d'aéroport (« ville », plus de bruit), parcs de loisirs et autres « spark » écartés par leur nom ; le site de chaque candidat est ouvert une fois pour son titre (« pas de site » : nom déposé avant l'ouverture) ; candidats seulement, rien n'est écrit dans Plazo ni importé, aucun secret (21 candidats forts sur 120 jours au premier essai, dont gopark60000.fr). **Offres d'emploi (26/11/2026, « où trouver les futurs ouvreurs de parking ? » → « go »)** : workflow « Nouveaux parkings (offres d'emploi) » (`prospects-new-jobs.yml`, à la main ; `.github/scripts/new_jobs.py`, `aeroports` LYS par défaut ou « tous », `jours` 30, 90 au plus) : l'API « Offres d'emploi v2 » de France Travail (gratuite, application créée sur francetravail.io ; secrets GitHub `FRANCE_TRAVAIL_CLIENT_ID` / `FRANCE_TRAVAIL_CLIENT_SECRET`) dans les départements de chaque aéroport (`AIRPORT_DEPARTMENTS`), cinq recherches (« navette aeroport », « voiturier aeroport »…) ; une offre gardée quand elle dit un travail de parking (parking, navette, voiturier, valet, jockey) et l'aéroport, jamais la location de voitures, les compagnies, l'assistance au sol, la sûreté ni les exploitants des parkings officiels (`NOT_PROSPECT`) ; une ligne par entreprise (offres, dernière date, lieux, un intitulé et son lien) ; candidats seulement, rien n'est écrit dans Plazo ni importé.
  **Prospects européens (13/11/2026, « importe ces parkings » puis « fais les 3 », fichier de 330 parkings d'Europe dont 47 avec
  une adresse)** : **pays** : les pays d'Europe rejoignent les régions (`allemagne`, `autriche`, `belgique`, `danemark`,
  `espagne`, `estonie`, `finlande`, `grece`, `hongrie`, `irlande`, `italie`, `luxembourg`, `norvege`, `pays-bas`, `pologne`,
  `portugal`, `republique-tcheque`, `roumanie`, `royaume-uni`, `suede` ; `COUNTRY_KEYS`, la Suisse comprise ; leurs aéroports
  dans `AIRPORT_REGIONS` ; noms en anglais, dans la langue du pays ou en code, « Deutschland », « UK », « NL », par `parseRegion` ;
  migration `prospects_europe`), listés après les régions françaises (`sortedRegions` → `country`, groupes « France » et
  « Europe » des listes) ; colonne CSV « pays ». **Langue des mails** : `Prospect.language` (fr · de · en, nul = celle de la
  région : allemand en Allemagne et en Autriche, français en France, en Belgique et au Luxembourg, en Suisse d'après l'aéroport,
  anglais ailleurs ; `regionLanguage`, `prospectLanguage`), colonne CSV « langue », champ « Langue des mails » du formulaire,
  pastille « DE » / « EN » ; la séquence a ses textes allemands et anglais (`ProspectingSettings.translations`, `defaultSteps(…,
  language)` : mêmes mails, comparateurs européens lus par Plazo, « rund zehn Parkplätze in Frankreich »), sur les délais et
  étapes actives du français (`sequencesOf`, `validateTranslations`, `PUT …/settings` › `translations { de?, en? }`, absent =
  gardé ; `GET` › `sequences`) ; `prospectEmail(…, language)` traduit aussi ce qui entoure le texte (raison, éditeur,
  désinscription, bouton de la démo, applications, légendes des écrans, `List-Unsubscribe`) ; « Modifier les mails » : pilules
  Français · Allemand · Anglais, seule une langue modifiée est enregistrée ; aperçu et test dans la langue du premier choisi. La
  page de désinscription reste en français. **E-mail facultatif** : `Prospect.email` peut être nul (un prospect sans adresse
  s'appelle : « Pas d'e-mail · à appeler », téléphone et site sous le contact), jamais inscrit ni envoyé (`sendNow`, `claim`,
  `sendOne`) ; doublon d'un prospect sans adresse = même nom sans accents, forme juridique ni parenthèses, au même aéroport ou sans aéroport d'un côté (`companyKey`, `sameCompany`, import
  et formulaire, 409 `prospect_exists`) ; `Prospect.website` (colonne « site », `normalizeWebsite`, 400 `invalid_website`).
  Tests `prospects-europe.test.ts`, `prospecting.test.ts`, `ProspectingPage.test.tsx`.
  **Outil détecté et prospects complétés (15/11/2026, « je ne vois plus les colonnes Détail outil, Outil détecté, Site web »)** :
  `Prospect.tool` (80) et `toolDetail` (200) (migration `prospect_tool`, CHECK), colonnes CSV « outil » / « outil détecté » et
  « détail outil », champs « Outil détecté » / « Détail de l'outil » du formulaire, colonne « Outil » du tableau (`ToolCell` :
  pastille verte pour « Pas d'outil… », le détail dessous) ; `POST …/prospects/import` › `complete` : une ligne d'un prospect déjà
  présent (même e-mail, sinon même nom au même aéroport) remplit ses cases vides (contact, e-mail libre, ville, aéroport,
  téléphone, site, outil), jamais une case remplie, et ajoute ses notes sous les siennes (`completionOf` de
  `domain/prospecting.ts`) : issue `completed` avec les champs remplis, `counts.completed`, `updated` ; option « completer » du
  workflow « Import de prospects ». La page n'envoie pas `complete`. Test `prospecting.test.ts`.
  **Filtres et tri, direction A (16/11/2026, « pouvoir faire des tris dans les prospects pour envoyer le mail », maquettes
  https://claude.ai/artifact/N58y22Lt8KJR831xxyrmku)** : sous les pilules d'état, une barre de filtres faite par la page sur ce que
  l'API a rendu (`filterProspects`, `sortProspects`, `nextSort`, `toolOptions` de `lib/prospecting.ts`) : recherche sans accents
  (parking, ville, contact, e-mail, site, aéroport, notes, région), e-mail (avec · sans), langue, outil (pas d'outil · non renseigné ·
  chaque outil avec son nombre), démo (ouverte · jamais ouverte · pas de lien), dernier mail (jamais · 7 j · 30 j · plus de 30 j),
  chaque filtre cerclé de vert quand il filtre, « Effacer les filtres » ; bandeau vert « N prospects filtrés · X avec e-mail, Y à
  appeler » avec « Cocher les X » et « Envoyer à X prospects » (coche et mène au panneau d'envoi, qui écarte toujours ceux qui ne
  sont pas « À contacter ») ; titres de colonnes triables (Parking, Contact, Aéroport, Outil, État, Prochain envoi, Démo : croissant,
  décroissant, puis l'ordre de la liste ; les vides en dernier ; trié, la liste est à plat, « Tous, triés », au lieu des blocs par
  région) ; la sélection et « Tout choisir » ne portent que sur les prospects affichés. Tests `prospecting.test.ts`,
  `ProspectingPage.test.tsx`.
  **Tri par ouvertures de la démo (25/11/2026, « ordonner les prospect par nombre d'ouverture »)** : liste « Trier les prospects »
  de la barre de filtres (Ordre de la liste · Démo la plus ouverte d'abord ; `MOST_OPENED` de `lib/prospecting.ts`, aussi sur
  téléphone derrière « Filtres ») et le titre de colonne « Démo » commence par la plus ouverte (`nextSort` : décroissant, croissant,
  puis l'ordre de la liste) ; prospects sans lien en dernier. Les ouvertures comptées sont celles du lien de démo
  (`demo_links.opens`) ; l'ouverture des mails de prospection n'est pas mesurée. Tests `prospecting.test.ts`, `ProspectingPage.test.tsx`.
  **Intéressé ou non en un clic, choix « les quatre » (17/11/2026, « pouvoir marquer des prospects comme intéressés ou non »)** :
  sur chaque ligne, à côté de l'état, 👍 / 👎 (`StateMarks`, `aria-pressed`) : un clic marque « Intéressé » / « Pas intéressé », un
  clic sur celui qui est allumé remet le prospect (`reopen` de `POST …/prospects/:id/status` : « Contacté » quand un mail est
  parti, relances toujours arrêtées ; sinon « À contacter », de nouveau envoyable) ; « Remettre à contacter » aussi dans le menu
  « ⋯ » ; « Intéressés » / « Pas intéressés » pour les prospects cochés (`BulkMarks`, `POST …/prospects/status { ids, status }` →
  `{ updated, skipped }`, désinscrits laissés, tracé `prospect.statuses_changed`) ; la note du pourquoi sous l'état (« + Note »,
  `StatusNote`, `Prospect.statusNote` 300 caractères, migration `prospect_status_note`, `PUT …/prospects/:id/note`, vide = retirée,
  aussi `note` du changement d'état). Tests `prospecting.test.ts`, `ProspectingPage.test.tsx`.
  **« Renvoyer le dernier mail » (24/11/2026, « pouvoir renvoyer aussi les mails de prospection »)** : dans le menu « ⋯ » d'un
  prospect qui a reçu au moins un mail (avec e-mail, pas « Pas intéressé »), confirmé par `useConfirm` →
  `POST /internal/platform/prospects/:id/resend` (`ProspectingService.resend`, `deliver` partagé avec `sendOne`) : le dernier mail
  reçu (`Prospect.step`), avec le texte actuel de cette étape, part tout de suite, hors fenêtre comprise ; la séquence ne bouge pas
  (la relance garde sa date), ligne `prospect_messages` de plus, compté dans le plafond du jour → `{ emailSent, step, data }` ; 409
  `never_sent` · `too_soon` (deux minutes) · `unsubscribed` · `closed` · `no_email` · `cap_reached` · `step_gone` ; tracé
  `prospect.resent`. Test `prospecting.test.ts`.
  **Chaque pays dans sa langue (15/11/2026, « Les mails sont à envoyer dans la langue du pays »)** : plus d'anglais par défaut ;
  espagnol, italien, portugais, néerlandais, polonais, roumain, suédois, danois, norvégien (`nb`), finnois, hongrois, tchèque,
  estonien et grec rejoignent le français, l'allemand et l'anglais (`PROSPECT_LANGUAGES`, `COUNTRY_LANGUAGES` de
  `domain/prospect-regions.ts` ; anglais en Irlande et au Royaume-Uni, français en Belgique et au Luxembourg, Lugano en
  italien) ; les trois mails et les mots autour (raison, éditeur, désinscription, applications, légendes) de chaque langue dans
  `domain/prospecting-languages.ts` (`LANGUAGE_PACKS`, `packTexts`), sur les délais et étapes actives du français ; migration
  `prospect_languages` (CHECK de `prospects.language`) ; « Modifier les mails » et le formulaire proposent toutes les langues,
  pastille « ES », « PL »… Traductions faites par Claude, non relues par un natif.
  **Brésil et États-Unis (17/11/2026, « ajoute le Brésil », « Les états unis aussi »)** : premiers pays hors d'Europe (`bresil`,
  `etats-unis` de `REGIONS`, leurs aéroports dans `AIRPORT_REGIONS`, « Brasil », « Brazil », « BR », « USA », « US » par `parseRegion`,
  mails en portugais et en anglais ; migration `prospect_region_brazil_usa` ; villes des principaux aéroports dans `airport-names.ts`) ;
  le groupe « Europe » des listes devient « Autres pays ».
  **Filtre par pays (22/11/2026, « avoir un filtre par pays pour les prospections »)** : à côté de l'aéroport, « Tous les pays » :
  France (toutes ses régions, `region=france` de `GET …/prospects`, `FRANCE` de `domain/prospect-regions.ts`), chaque autre pays qui a
  des prospects, « Sans pays » ; « Toutes les régions » n'apparaît qu'avec France choisie et ne liste que ses régions. Tests
  `prospecting.test.ts`, `ProspectingPage.test.tsx`.
- **Appels de prospection, direction A « File d'appels » (25/11/2026, « Analyse toutes les prospect pour préparer les appel de
  pospection », maquettes https://claude.ai/artifact/4AsVGCziZ2DZ75zjf1vvRS, « A · File d'appels »)** : pilules « Liste · Appels · N »
  en tête de la Prospection (`prospects-view-list|calls`, `?vue=appels`) ; « Appels » (`pages/platform/prospecting/CallsView.tsx`) :
  à gauche la file (`callQueue` de `lib/prospecting.ts`, faite par la page sur tous les prospects : À rappeler aujourd'hui ·
  Intéressés · Démo ouverte · Contactés sans réponse · Jamais contactés ; jamais un prospect sans téléphone, désinscrit, pas
  intéressé, au mauvais numéro, déjà appelé aujourd'hui, ni après 3 appels de suite sans réponse, `MAX_MISSED_CALLS` ; un rappel posé
  pour un autre jour attend), filtres « Pays du numéro » (France · Étranger, `isFrenchPhone`) et aéroport ; à droite la fiche : numéro
  en grand, « Appeler » (`tel:`), « Copier », « Site », tuiles Mails · Démo · Outil détecté · Appels, notes, « À dire » selon le groupe
  (`t.calls.scripts`, au prénom de l'expéditeur des mails), puis le résultat en un clic (Pas de réponse · Messagerie · Rappeler le…
  avec sa date, demain 10:00 ouvré par défaut · Intéressé · Pas intéressé · Mauvais numéro), une note facultative, les appels
  précédents, « Précédent » / « Passer » ; un résultat passe au suivant ; sur téléphone la fiche seule et « Ensuite ». Serveur :
  table `prospect_calls` (résultat, note ≤ 300, `callbackAt`, `calledById`) et `Prospect.lastCallAt/lastCallOutcome/callCount/
  missedCalls/callbackAt/phoneWrong` (migration `prospect_calls`, CHECK) ; `domain/prospect-calls.ts` (`readCall`, `callCounters`) ;
  `POST /internal/platform/prospects/:id/calls { outcome, note?, callbackAt? }` (`ProspectingService.logCall`,
  `PlatformAdminMiddleware` ; intéressé / pas intéressé marquent le prospect comme les pouces et arrêtent les relances, la note
  devient sa note ; 400 `outcome` invalid, `note` too_long, `callbackAt` required · past · too_far ; 409 `no_phone` · `unsubscribed` ;
  tracé `prospect.call_logged`), `GET …/:id/calls` (20 derniers, qui a appelé) ; `calls { count, missed, lastAt, lastOutcome,
  callbackAt, wrongNumber }` sur chaque prospect ; un téléphone changé remet le prospect dans la file. Politique de confidentialité
  (section 11). Tests `prospect-calls.test.ts`, `CallsView.test.tsx`, `ProspectingPage.test.tsx`. **Téléphones relevés sur les
  sites (25/11/2026)** : 33 prospects complétés par l'import avec `completer` (numéro publié sur leur page d'accueil ou de contact).
  Workflow « Export chiffré des prospects » (`prospects-export.yml`, `.github/scripts/prospects_export.py`, à la main) : la liste
  chiffrée avec une clé publique donnée (RSA + AES), artefact d'un jour, jamais en clair dans un dépôt public. Pas encore : B (une
  colonne « Appel » dans le tableau), les scripts dans les autres langues, Plazo Pro.
- **Prospection sur téléphone, direction A (19/11/2026, « Optimise pour les téléphones » d'après une capture, maquettes
  https://claude.ai/artifact/UwLgoBeRNaDmmjVokCycHp)** : sous 768 px (`useNarrow` de `ProspectingPage.tsx`), le tableau laisse la place
  à une carte par prospect (`ProspectCard`, `prospect-card` : case à cocher, nom, contact et ville, aéroport, e-mail entier ou « à
  appeler », état, téléphone, prochain envoi, outil, démo, note, puis « Appeler » en `tel:`, « Site », 👍 👎 et « ⋯ »), dans les mêmes
  blocs par région ; les pilules d'état défilent sur une ligne, les deux listes aéroport et région partagent une ligne, les cinq
  filtres attendent derrière « Filtres · N » (`prospects-filters-toggle`), et les prospects cochés ont une barre fixée en bas
  (`prospects-send-bar` : « N prospects cochés », « SMS » pour ceux qui peuvent en recevoir, « Envoyer le mail » qui mène au panneau
  d'envoi) ; la page ne glisse plus de côté (la grille du tableau prenait ses 900 px sur téléphone). L'ordinateur ne change pas.
  Test `ProspectingPage.test.tsx`.
- **Plateforme sur téléphone, direction A « Liste serrée, envoi dans une feuille » (22/11/2026, « Améliore l'orgo sur mobile web » :
  « Envoi trop loin, Trop de haut de page, Cartes trop chargées », maquettes https://claude.ai/artifact/UVDxCEmaQwDYNG91Py4PTx)** :
  **menu** : sous 1 024 px, la rangée de liens de `PlatformLayout` laisse la place à une barre en bas, Pilotage · Loueurs · Prospection ·
  Plus (`PlatformTabBar`, `platform-tab-bar`, `components/platform/platform-nav.ts` : `PLATFORM_GROUPS`, `TABS`), le nombre d'annonces à
  valider sur « Plus » ; page `/plateforme/plus` (`PlatformMorePage` : les pages sans onglet par groupe, « Se déconnecter »). **Prospection
  sous 768 px** : titre et actions sur une ligne (icônes « Modifier les mails », « Importer un CSV », « Ajouter »), recherche et « Filtres ·
  N » en tête (l'aéroport et la région rejoignent les cinq filtres derrière le bouton), pilules d'état dessous ; chaque prospect en deux
  lignes (nom et état, puis aéroport · contact · e-mail ou « à appeler » · tél.), un toucher déplie le reste (`prospect-card-toggle`) ;
  « Envoyer le mail » de la barre du bas et « Envoyer à N prospects » du bandeau ouvrent le panneau d'envoi dans une feuille
  (`SendSheet`, `prospects-send-sheet`, Échap ou toucher hors de la feuille), qui n'est plus sous les cartes ; la barre d'envoi se pose
  au-dessus des onglets. L'ordinateur ne change pas. Tests `ProspectingPage.test.tsx`, `PlatformMorePage.test.tsx`. Pas encore : le reste
  de l'espace pro (Réservations, Tableau de bord, Messages, Chiffre d'affaires, Loueurs, Invitations).
- **SMS de prospection, choix C (19/11/2026, « pouvoir envoyer un sms de prospection », maquettes
  https://claude.ai/artifact/YLE1Hq6B57VNT5hq8pQ1kQ)** : dans le bandeau vert des filtres de la Prospection, « Envoyer un SMS à N
  prospects » (`smsCandidates` de `lib/prospecting.ts` : mobile français ou pays couvert, `isTextablePhone`, ni désinscrit ni pas
  intéressé, pas de SMS depuis 7 jours) ouvre `SmsDialog` (`pages/platform/prospecting/`) : texte prérempli (`DEFAULT_PROSPECT_SMS`)
  et variables de la séquence, compte de SMS (3 au plus), aperçu pour le premier, « N recevront ce SMS · M laissés de côté » avec la
  raison (aperçu de l'API), « M'envoyer un test », « Envoyer à N » confirmé, puis le résultat par prospect ; « SMS · 19 nov. » sur la
  ligne. Serveur : `POST /internal/platform/prospects/sms { ids, text, dryRun }` (`ProspectingService.sendSms`, `PlatformAdminMiddleware`,
  500 ids, 480 caractères ; `domain/prospect-sms.ts` : `smsTarget`, `validateSmsText`, `smsFits`) : Brevo `type: marketing`
  (`smsViaBrevo(…, 'marketing')`, au nom « Plazo »), mobiles des pays de `smsRecipient`, du lundi au vendredi 09:00–18:00 (409
  `outside_window`), 200 par jour (`PROSPECT_SMS_DAILY_CAP`, raison `cap`), un par prospect et par semaine (réservé par `lastSmsAt`
  avant l'envoi, rendu si Brevo refuse), jamais une adresse désinscrite ; raisons `unsubscribed` · `closed` · `no_phone` · `not_mobile` ·
  `recent` · `too_long` · `cap` ; ligne `prospect_messages` `channel: 'sms'` sans le texte (le plafond des mails ne compte que
  `email`), `Prospect.lastSmsAt` (migration `prospect_sms`), tracé `prospecting.sms_sent` ; `POST …/sms/test` vers `PROSPECTING_PHONE`
  (409 `no_test_phone`, `sms_failed`) ; `list` › `sms { sent, cap, remaining, configured }`. Politique de confidentialité (section 11).
  À vérifier avec le premier test : que Brevo ajoute bien la mention STOP aux SMS `marketing` vers la France (ses pages n'ont pas pu
  être lues) ; un STOP reçu par Brevo n'est pas encore relu par Plazo. Tests `prospect-sms.test.ts`, `SmsDialog.test.tsx`.
- **Veille des forums (17/11/2026, « Fais un robot qui poste sur des forums tous les jours au sujet de Plazo » : refusé, du spam ;
  la veille choisie à la place, « réponse rédigée par Claude » ; recherche par Brave remplacée le 18/11/2026, « c'est pas gratuit »,
  par la recherche web de Claude)** : chaque matin (Vercel Cron 07:15 UTC,
  `GET /internal/cron/forum-watch`, de 08:00 à midi heure de Paris, une fois par jour réservée dans `forum_watch_runs` ;
  `?force=1` le relance), `ForumWatchService` lance les 8 recherches du jour (`FORUM_QUERIES`) en parallèle, chacune
  par l'outil `web_search_20250305` de Claude (`ANTHROPIC_API_KEY`, `FORUM_SEARCH_MODEL`, Claude Haiku 5.5 par défaut, une
  recherche par appel, plazo.fr exclu, environ 10 $ les 1 000 recherches ; résultats lus dans les blocs `web_search_tool_result`,
  `webSearchResults`, jamais dans le texte de Claude ; une page datée de plus de 30 jours écartée, `recentEnough`), garde les discussions de forum sur le stationnement à l'aéroport de
  Lyon (`isForumThread` : hôtes de forums ou chemins de discussion, parking et Lyon dans le titre ou l'extrait, jamais plazo.fr),
  jamais une déjà envoyée (`forum_watch_seen`, sha256 de l'adresse, 180 jours ; migration `forum_watch`), 8 au plus, fait rédiger
  une réponse par Claude (`FORUM_REPLY_MODEL` ; répondre d'abord à la question, citer Plazo seulement s'il aide en disant faire
  partie de son équipe, aucun prix ni chiffre, `checkForumReply` écarte un prix, une durée ou le Terminal 2) et envoie un mail aux
  administrateurs de `PLATFORM_ADMIN_EMAILS` (`forumWatchEmail` : titre, lien, extrait, réponse proposée) ; **rien n'est jamais
  posté**, l'administrateur relit et poste lui-même ; rien sans clé ni nouveauté. Test `forum-watch.test.ts`.
- **Articles du blog, direction B « Le calendrier de la semaine » (26/11/2026, « Pour le SEO », « Un par jour, je valide chaque
  article », maquettes https://claude.ai/artifact/XpLKzf3Ur3MftvFbHmExzH, « B » ; pas d'échange de liens automatique)** : un article par
  jour de Paris sur www.plazo.fr/blog, écrit par Claude la veille au soir, **jamais publié sans le clic d'un administrateur de la
  plateforme**. Table `blog_articles` (`BlogArticle`, migration `blog_articles` : `dueOn` unique « AAAA-MM-JJ », `status` planned · draft ·
  published · rejected · failed, sujet, requête visée, `slug` unique, titre, titre et description pour Google, chapeau, `body` en texte
  limité (paragraphes, « ## » intertitres, « - » puces ; ni lien ni HTML, `cleanBody`), guides liés, sources, `warnings`, `facts` (les
  faits donnés à Claude, pour relire un texte corrigé), CHECK). `domain/blog.ts` : faits = Plazo (`PLAZO_FACTS`), les vrais parkings
  partenaires de Lyon et leurs prix de 8 jours et d'un jour (`partnerFacts`, `quoteCents` ; ni démo ni « … (tests) »), les chiffres de
  l'aéroport (`LYON_AIRPORT_FACTS`, copie de `LYON_OFFICIAL` du site : changer les deux ensemble) ; `BLOG_GUIDES` (copie des guides du
  site) ; consignes en français (900 à 1 300 mots, chiffres des faits seulement, ni Terminal 2, ni paiement sur place, ni superlatif) ;
  `articleWarnings` : chiffres absents des faits « à vérifier » (`numbersIn`, `spelledNumbersIn`), Terminal 2 et paiement sur place (qui
  bloquent la publication, 409 `forbidden_mention`), texte court, titre ou description pour Google manquants ou trop longs. `BlogService`
  (`BLOG_ARTICLE_MODEL`, Sonnet 5.5 par défaut, 50 s) : `plan` prévoit les sujets des 7 jours à venir d'après la Search Console des
  28 derniers jours (sans « plazo ») et les sujets déjà pris ; `run` écrit l'article du lendemain et l'envoie aux administrateurs de
  `PLATFORM_ADMIN_EMAILS` (« Article du jour à valider », `blogReviewEmail`) ; deux Vercel Cron : `/internal/cron/blog?step=plan` à
  19:40 UTC et `/internal/cron/blog` à 20:10 UTC (`?day=` pour un autre jour) ; un article non écrit reste « Non écrit » (« Écrire
  maintenant »). Routes (`PlatformAdminMiddleware`) : `GET /internal/platform/blog?semaine=` (`counts { published, toReview, clicks }`,
  clics Google des pages `/blog/` sur 28 jours), `GET|PUT …/blog/:id` (400 par champ ; l'adresse d'un article publié ne change plus,
  `slug: published`), `POST …/:id/rewrite { instruction? }` (502 `ai_failed` sans rien perdre), `…/publish`, `…/unpublish`, `…/reject`,
  `POST …/blog/write { day }` ; tracés `blog.*`. Publics : `GET /public/blog`, `GET /public/blog/:slug` (publiés seulement, avec trois
  autres). Espace pro : Plateforme › Croissance › « Articles » (`/pro/plateforme/articles`, `ArticlesPage` : semaine ‹ ›, publiés, à
  valider, clics ; sept jours avec la pastille Publié · À valider · Écarté · Prévu · Non écrit ; tiroir : requête, mots, « À vérifier »,
  aperçu Google, texte, Publier · Modifier le texte · Réécrire avec une consigne… · Écarter · Retirer du site ; `?semaine=&article=`, lien
  du mail). Site : `/blog` et `/blog/<slug>` (`components/blog/BlogArticleView.tsx`, `lib/blog.ts`, français seulement, ISR 300 s) :
  article en style Boutique, encart des vrais partenaires (8 jours dès…, navette, nombre) et « Voir les parkings pour mes dates », « À
  lire aussi » vers les guides, derniers articles ; JSON-LD `Article` et `BreadcrumbList` ; plan du site. Tests `blog.test.ts`
  (serveur et site), `ArticlesPage.test.tsx`, `BlogArticleView.test.tsx`, `structured-data.test.ts`. Pas encore : lien « Blog » du pied
  de page (neuf langues), images.
  **Repli de modèle (27/11/2026, « Claude n'a pas répondu à temps » sur « Écrire maintenant » : l'appel échouait en 20 ms, la raison
  jamais journalisée)** : un refus d'Anthropic de l'appel lui-même (400 ou 404 : modèle ou réglage refusé) est retenté une fois avec
  `claude-opus-5-5`, le modèle des autres rédactions (`BlogService.ask`) ; le journal donne le statut et le message d'Anthropic
  (`failureOf`) ; l'erreur `ai_failed` dit « Claude n'a pas pu écrire l'article ». Test `blog.test.ts`.
- **Applications, choix « Mesuré par Plazo » (15/11/2026, « Suivre le nombre de téléchargements et d'utilisation de plazo »)** :
  Plateforme › Applications (`/pro/plateforme/applications`, `AppsPage`, rail Croissance) : Plazo (voyageurs) : nouvelles installations
  (premières ouvertures, `traveller_app_devices.createdAt`) et leur évolution sur la période d'avant, téléphones actifs aujourd'hui, sur
  7 et 30 jours, iPhone / Android, réservations faites dans l'app (`acquisitionSource` `app`) et leur montant ; Plazo Pro : membres
  actifs (application et web, ni la démo des prospects ni les loueurs « … (tests) ») et parkings qui s'en sont servis sur 7 jours ;
  barres jour par jour. Table `app_activity_days` (jour de Paris, `plazo` | `pro`, id du téléphone ou du membre, plateforme ; migration
  `app_activity`, 400 jours, purge de nuit `appActivityPurged`) remplie par `PUT /public/app-devices` (`AppUsageService.recordPlazo`) et
  par la session du personnel (`touchActivity`, au plus toutes les 5 min, `recordPro`) ; `GET /internal/platform/apps?days=7|30|90`.
  Compté à partir du 15/11/2026 ; les téléchargements officiels restent dans la Play Console et App Store Connect. Politique de
  confidentialité (400 jours). Tests `app-usage.test.ts`, `AppsPage.test.tsx`.
- **SEO local, mesure M1 + M2 (06/11/2026, « SEO local · pages dédiées par ville, aéroport, gare et cas d'usage · positions et
  réservations organiques », choix « A + M2 » des maquettes https://claude.ai/artifact/VjbSdoTMnjn4nGx1uNDipb)** : **M1** le site
  classe chaque visite dans le navigateur (`site/src/lib/acquisition.ts`, `classifyVisit` : `search` moteur nommé (google, bing,
  duckduckgo, qwant, ecosia…, appli Google d'Android comprise), `social`, `referral` (domaine), `campaign` (`utm_source` hors
  `utm_medium=organic`, `gclid` = google-ads), `direct`), la garde dans le cookie de visite `plazo_acq` (session, `source|détail|page`)
  et la compte une fois (`VisitTracker` du layout racine, `sendBeacon` vers `POST /public/visits`, `visitLimiter` 30 par 15 min ;
  jamais sur les pages Plazo Pro) : table `site_visit_days` (jour de Paris, page d'entrée nettoyée par `cleanLanding` (jamais `/pro`,
  `/api`, une référence : `/ma-reservation`), origine, détail, nombre ; 400 jours). `bookAction` passe le cookie en `acquisition`
  à `POST /public/bookings`, gardé seulement quand la requête vient du serveur du site (`fromSite`, clé du site), sinon `app` :
  `Reservation.acquisitionSource/Detail/Landing` (migration `seo_measurement`, CHECK des sources). **M2** la Search Console lue
  chaque nuit par `purge-expired-tokens` (`SeoService.syncSearchConsole` : compte de service `GOOGLE_SEARCH_CONSOLE_CREDENTIALS`,
  JWT RS256 signé sans bibliothèque (`domain/search-console.ts`), propriété `SEARCH_CONSOLE_PROPERTY` = `sc-domain:plazo.fr` par
  défaut, dimensions date · requête · page, 5 derniers jours relus et remplacés, 90 jours au premier passage, 400 jours gardés ;
  `search_console_rows`, `search_console_state` avec la dernière erreur ; jamais une requête dans les journaux). **Plateforme ›
  Référencement** (`/pro/plateforme/referencement`, `SeoPage`, `GET /internal/platform/seo?days=7|30|90`) : réservations venues
  d'un moteur, leur chiffre et leur part, visites des moteurs ; réservations par origine (« Non mesuré » avant le 06/11) ; pages
  d'entrée (visites, dont moteur, réservations, chiffre) ; positions Google (requêtes et pages, clics, affichages, position
  moyenne pondérée par les affichages, ↑/↓ face à la période d'avant) ou les étapes de mise en place (README). Politique de
  confidentialité (article 9, cookie de mesure de la visite) et mentions légales mises à jour. Tests `seo.test.ts`,
  `acquisition.test.ts`, `SeoPage.test.tsx`. **Pages A (ville, gare, cas d'usage) : à venir, faits relevés et montrés à Joanny avant
  publication.**
- `site/` : site Plazo voyageurs (Next.js), servi à la racine du domaine. **Référencement (08/10/2026)** : données structurées
  schema.org (`src/lib/structured-data.ts`, composant `JsonLd` : Organization et WebSite sur l'accueil, FAQPage et ItemList des
  parkings sur la page aéroport, ParkingFacility + BreadcrumbList sur une fiche) ; un parking de démo (`isDemo`) n'est ni décrit,
  ni dans le sitemap, et sa fiche est en `noindex` (22/10/2026 : le parking de test de la plateforme, loueur « … (tests) », est servi
  `isDemo` par l'API publique, `isTestOperatorName`, après que la Search Console a listé « Parking test Plazo ») ; **01/11/2026, « crée une fausse annonce sur le parking de démo »** : un loueur « … (tests) » n'encaisse
  jamais d'argent réel non plus (`PaymentService.modeFor` : `unavailable` sous clés réelles, comme `isDemo`), et le loueur fictif de la
  revue d'Apple devient « Parking Revue (tests) » (migration `review_operator_tests`) pour porter une annonce de démonstration) ; **sauf « Plazo (tests) » (24/11/2026, « je veux tester le paiement sur le parking de test », choix « Argent réel puis remboursé »)** : le compte de test de la plateforme encaisse en réel (`isLivePaymentTestOperatorName`), pour payer avec sa propre carte puis annuler et être remboursé ; rien n'est reversé tant qu'il n'a pas de compte Stripe relié, et aucun mail ne part à ses voyageurs (`isSilentBooking`) ; liens internes vers l'adresse canonique d'un aéroport (`airportPath` : `/` pour Lyon).
  **C-A « Le guide sur la page Lyon » (08/10/2026)** : titre « Votre parking à l'aéroport de Lyon Saint-Exupéry », guide sous la liste
  des parkings (`src/lib/airport-guides.ts`, composant `AirportGuide` : « Sur cette page », aéroport ou privé avec tableau comparatif
  empilé sur téléphone, prix d'une semaine, navette, voiturier, accès, conseils) et « Questions fréquentes » (4 générales + 5 de Lyon,
  aussi en FAQPage) ; les chiffres (prix d'une semaine, durée de navette) viennent des offres en ligne des seuls parkings réels
  (`guideFacts`), sans parking réel le texte n'en donne aucun ; faits sur l'aéroport relus sur lyonaeroports.com le 08/10/2026.
  **C « technique et vitesse » (09/10/2026)** : la page aéroport et les guides sont en ISR (`revalidate` 300, `generateStaticParams`
  vide : rien au build) sur des lectures d'API partagées (`sharedRead`, sans IP visiteur, cache 300 s ; `api.airport`,
  `api.sharedSearch`) ; plus de `app/page.tsx` : `/` est réécrit vers `/lyon-saint-exupery` et `/lyon-saint-exupery` redirige
  (308) vers `/` (`next.config.ts`) ; `lastmod` des guides dans le sitemap ; `src/app/favicon.ico`.
  **A « 4 200 mots, FAQ balisée » (09/10/2026)** : le guide Lyon fait ~6 400 mots, 14 sections (`GuideSection.parts` pour des
  sous-titres h4, `GuideTable.columns` à N colonnes avec `note` de source), 3 tableaux (aéroport ou privé ; parkings officiels P0 à
  P7 : emplacement, accès, couvert, hauteur ; grille 2026 sans réservation de 24 h à 1 mois) et 19 questions, toutes dans le FAQPage
  avec les 4 générales ; les chiffres de l'aéroport sont dans la constante `LYON_OFFICIAL` (grille tarifaire PDF 2026 et pages
  de lyonaeroports.com relevées le 08/10/2026, revérifiées le 09/10/2026, date citée dans le texte ; **Terminal 2 fermé depuis le
  01/04/2026** : le guide envoie tout le monde au Terminal 1 ; P1 géré par LPA ; les navettes des parkings extérieurs ne déposent
  pas devant l'aérogare (règlement des parcs) ; deux relectures contradictoires, 90 corrections) et ceux des partenaires restent ceux de
  `guideFacts` ; `guideTexts` / `guideWordCount` servent aux tests (≥ 4 200 mots avec ou sans partenaire).
  **Pages guide (09/10/2026, « fais les trois pages guide »)** : route `/[airport]/guide/[topic]` (`TopicGuideView` : fil d'Ariane,
  H1, date de mise à jour, `SearchForm` prérempli, parkings partenaires réels de la page en `ResultCard`, `GuideToc` +
  `GuideSections` niveau h2 partagés avec le guide de l'accueil, FAQ, autres guides ; JSON-LD Article + FAQPage + BreadcrumbList),
  registre `src/lib/guides` (`topics.ts` : slugs `parking-pas-cher`, `parking-longue-duree`, `parking-voiturier` ; `index.ts` :
  `topicGuide`, `topicLinks` ; contenus `lyon-*.ts` qui renvoient un `TopicGuide`), faits des partenaires `topicFacts` (semaine,
  deux semaines pour la longue durée, voituriers), liens « → » depuis trois sections du guide de l'accueil (`GuideSection.more`),
  pied de page et plan du site ; tests ≥ 2 000 mots, ≥ 9 questions, aucun chiffre de partenaire sans partenaire réel. Les parkings de démo
  sont archivés (`DEMO_LISTINGS=archive` : `DemoSeedService.archive` suspend les loueurs `isDemo`, `true` les rétablit).
  **Tags des annonces (14/10/2026, « il faut ces tags sur les annonces de parking » d'après Parkos, puis « mets plus en valeur la
  navette en direct » ; choix « C et L3, avec le filtre, attente déclarée », maquette https://claude.ai/artifact/Jn6SAzsYGLt6VD5GbpxELg)** :
  sur chaque carte de résultat (site `ResultCard` + `ShuttleBox`, app `result_card.dart` + `shuttle_box.dart`), un **encart navette**
  « Navette gratuite » avec deux chiffres TRAJET (`shuttleMinutes`) et ATTENTE MOY. (`Listing.shuttleWaitMinutes`, laissé de côté
  s'il n'est pas déclaré), puis les pastilles « Extérieur » / « Couvert », « Vous devez remettre vos clés » (voiturier) ou « Vous
  gardez vos clés » (« Clés à remettre » / « Clés gardées » sur carte étroite), « Ouvert 24h/24 » (« 24h/24 ») ou « Ouvert
  {horaires} », Clôturé, Recharge, annulation (l'ancienne pastille « 8 min » est dans l'encart) ; **L3 « le trajet en direct »**
  pour un parking `liveShuttle` : dans l'encart, « ● Navette en direct » et « il y a N s », un rail P → avion avec chaque navette
  en route placée à sa vraie progression (distance parking → navette / parking → aéroport, bornée à 5–95 %, 3 au plus, aucune sans
  position ; `site/src/lib/shuttle-rail.ts`, `mobile/…/domain/logic/shuttle_rail.dart`), « Parking » / « Terminal 1 · 5 min »
  (« Terminal 1 » à LYS, sinon « Aéroport »), vide avant la première réponse, « Suivie en direct le jour J » quand rien ne roule ;
  une seule lecture de `GET /public/airports/:slug/live` toutes les 12 s par page (site `AirportLiveProvider` /
  `useSharedAirportLive`, qui ne lit que tant qu'un rail est affiché ; app `ResultsBloc`, seulement en liste avec un résultat
  `liveShuttle` visible ; la carte compacte de l'app garde une ligne « ● Navette en direct » sans rail) ; filtre « Navette en
  direct » (`?direct=1`, point orange devant, comptage) ; fiche parking « L'essentiel » (`trustTiles(listing, airportCode)`) :
  tuiles « Navette en direct » ou « Navette gratuite » (trajet, attente, « suivez-la sur la carte le jour J »), « Extérieur » /
  « Couvert » (sécurité), clés, horaires, annulation, la navette en pleine largeur sur téléphone puis deux par deux, la dernière
  impaire étirée ; « Vers le Terminal 1 » / « Vers l'aéroport » quand la navette n'a aucun chiffre. Serveur :
  `Listing.shuttleWaitMinutes` (migration `listing_shuttle_wait`, CHECK `listings_shuttle_wait_range` 0 à 120 ou nul), « Ma fiche »
  « Attente moyenne de la navette » (minutes, facultatif ; vide ou blanc = non déclaré, `UpdateListingDto` ; absent du PUT =
  inchangé), relu par la plateforme (« Attente moy. N min »), dans toutes les fiches publiques (`PublicService.summary`) et dans les
  faits de la « Présentation » par Claude ; aperçu de « Ma fiche » avec les mêmes tags (`admin/src/lib/listing-tags.ts`).
  **Pied de page A (15/10/2026, « ajoute ça pour plazo » d'après le pied de page d'Allopark ; maquettes « A · Bande d'aide » de
  https://claude.ai/artifact/85y2fNCrSbe86BcvZXJ2Gf)** : sur le fond ivoire, au-dessus du pied de page espresso, la carte blanche
  « Besoin d'aide ? » (`HelpCard` : « Une question sur votre réservation ? », note crème « Le jour du départ, appelez directement le
  parking… », tuile « Par téléphone » avec « Appeler » en `tel:`, tuile « Par écrit » avec « Nous écrire » vers `/contact` ; trois
  colonnes dès `lg`, une ligne par moyen sur téléphone et la note en dernier ; pas reprise sous le formulaire de `/contact`,
  `HiddenOn`) ; puis le pied de page (`SiteFooter`) : logo et accroche, colonnes Aéroports · Voyageurs · Plazo (« Se connecter à
  l'espace loueur » vers `/pro/login`, `PRO_LOGIN_PATH` ; sur téléphone la colonne Plazo sur toute la largeur, liens deux par
  deux), rangée « Paiement sécurisé » (pastilles CB · Visa · Mastercard · Apple Pay · Google Pay, jeton `--color-visa`, « Payé en
  ligne à la réservation, par Stripe. Rien à régler au parking. »), « Suivez-nous » (boutons ronds de 44 px), « La lettre Plazo »
  (`NewsletterForm` : e-mail et « S'inscrire » ; la phrase « En vous inscrivant, vous acceptez de recevoir la lettre Plazo par
  e-mail ; votre adresse ne sert qu'à cela. » fait de l'envoi l'accord, `consent: true`, que Brevo fait confirmer par e-mail),
  ligne légale « © <année> Benford Tech · Tous droits réservés » avec forme sociale, RCS et TVA de `product.json` › `company`
  (`legalLine`, champ vide omis, année à l'heure de Paris). **Ce qui dépend de faits pas encore donnés vient de `product.json` et
  reste caché tant que c'est vide** (`lib/footer.ts`, `footerConfig`) : `support.phone` (tuile téléphone, 6 chiffres au moins),
  `support.hours` (sous le numéro et après « Notre équipe vous répond » : l'écrire « Du lundi au vendredi, de 9 h à 18 h »),
  `support.responseTime` (« Réponse par e-mail sous 48 h. », sinon « Réponse par e-mail. »), une vraie `supportEmail`
  (`hasSupportEmail` : tuile écrite, lien « Nous contacter », formulaire), `social.*` (adresses https seulement, `socialUrl`) et
  `newsletter: true` ; sans téléphone ni adresse, la carte garde son titre, un texte court, la note et deux liens discrets
  « Retrouver ma réservation » et « Questions fréquentes ». `/contact` (`ContactView`, `ContactForm`, non indexée) : prénom et nom,
  e-mail, référence facultative, message de 10 à 2 000 caractères, champ piège `website`, confirmation qui prend le focus ; sans
  vraie adresse, « Le formulaire de contact arrive bientôt » avec « Ma réservation » et la FAQ. `/lettre/confirmee` : retour du
  lien de confirmation de Brevo (non indexée). Les deux formulaires passent par des actions serveur (`lib/contact-actions.ts` →
  `api.contact` / `api.newsletter`, `POST /public/contact` et `/public/newsletter`) qui portent la clé du site et l'adresse du
  visiteur jusqu'aux limites de l'API ; rien de ce qui est tapé n'est journalisé. `organizationLd` ajoute `sameAs` et
  `contactPoint` une fois configurés. Relecture : la destination est fixe (`supportEmail`), le visiteur n'est qu'en Reply-To, nom
  nettoyé des caractères qui font une liste d'adresses (`replyToName`) ; la lettre répond 202 même au-delà de 3 demandes par jour
  pour une boîte (`newsletterAddressKey` : sous-adresses `+…` et points de Gmail ramenés à la même boîte), et un refus de Brevo qui
  nomme le modèle ou la redirection (modèle inactif) répond 502 `newsletter_failed` au lieu d'un faux succès. **Mail du formulaire de
  contact mis à niveau (23/10/2026, « mets à niveau le mail de contact »)** : `contactEmail` (`domain/contact.ts`) prend la forme des
  mails du loueur, aux couleurs du site : plaque orange « Plazo » et libellé « Formulaire de contact », titre « Nouveau message
  de <nom> », lignes Nom · E-mail · Réservation · Envoyé le, le message dans un encart, bouton orange « Répondre à <nom> »
  (`mailto:` avec l'objet « Re: votre message à Plazo · <référence> »), rappel que répondre au mail écrit au visiteur (Reply-To). **Répondre depuis Plazo, direction A (07/12/2026, « Pouvoir repondre aux message du formulaire depuis le panneau admin et avec le mail de plazo »,
  maquettes https://claude.ai/artifact/6a43nQkKqzNZDcmqq7BbN3)** : chaque message du formulaire est gardé (tables `contact_messages`, `contact_replies`,
  migration `contact_messages`, CHECK) et le mail au service client porte « Répondre depuis Plazo » ; un mail qui ne part pas ne fait plus échouer
  l'envoi (202, le message attend dans Plazo). Plateforme › Pilotage › « Messages du site » (`/pro/plateforme/messages-site`, `ContactMessagesPage`,
  compteur des nouveaux sur le rail et « Plus ») : onglets À traiter · Répondus · Traités, liste puis fil (`?message=`), réservation retrouvée par sa
  référence Plazo ou le numéro du comparateur (espaces, « # », tirets et points ignorés, une seule) avec « Ouvrir l'espace du loueur », réponse en texte
  envoyée par Brevo depuis contact@plazo.fr, signée du prénom de l'administrateur, le message du visiteur cité dessous (`contactReplyEmail`), état
  Nouveau → Répondu → Traité. `ContactInboxService`, routes `GET /internal/platform/contact-messages[?view=todo|replied|handled]`, `…/count`, `…/:id`,
  `POST …/:id/reply { text }` (400 `text` required · too_long, 409 `email_unavailable` · `email_failed`), `…/handle`, `…/unhandle`
  (`PlatformAdminMiddleware`, tracés `contact_message.*`) ; purge de nuit 12 mois après le dernier échange (`contactMessagesPurged`). La réponse du
  visiteur arrive dans Gmail (contact@ y est transféré). Tests `contact-inbox.test.ts`, `ContactMessagesPage.test.tsx`. Politique de confidentialité (formulaire gardé 12 mois avec les réponses depuis le 07/12/2026 ; lettre chez Brevo, double confirmation, gardée jusqu'à la désinscription en un clic, puis marquée désinscrite chez
  Brevo) et conditions générales (le
  formulaire à côté de l'adresse du service client, dès qu'elle est réelle) mises à jour.
- **Page aéroport refaite, direction A « Bandeau sombre » (24/11/2026, capture de la page Lyon d'un comparateur, maquettes
  https://claude.ai/artifact/HG6LBWvZjnovj3DSctzvY3, « A »)** : `HomeHero` devient une bande espresso (`bg-dark`, jetons de texte
  redéfinis sur les mots seuls, `ON_DARK`) : titre mot-clé « Parking aéroport <aéroport> » (`fr.home.heroKeyword`), une phrase
  (`heroIntro`) et le prix d'une journée sur une pastille orange, « dès 7,75 € par jour pour 8 jours, prix exact selon vos dates »
  (`fromPerDayCents` : l'offre la moins chère d'un vrai parking pour le séjour par défaut, divisée par ses jours ; rien sans vrai
  parking), la recherche en une barre sur toute la largeur (sous les mots sur téléphone), la carte du séjour gardée à côté. Sous la
  bande : les parkings d'abord (`PartnerList`, composant client : tris en pastilles Prix le plus bas · Trajet le plus court ·
  Navette en direct · Prix le plus haut, `sortsFor` ne montre que ceux qui départagent, `sortPartners` ; « Le moins cher » sur la
  photo, colonne de prix « À partir de » à droite de chaque carte, bouton orange « Voir le prix ») et « Comment ça marche » dans
  une colonne à droite (sous la liste sur téléphone ; les photos des étapes ne sont plus affichées). Textes dans les neuf langues.
  Pas repris de la capture : la note en étoiles et le cœur. Test `PartnerList.test.tsx`.
- **`llms.txt` (24/11/2026)** : `site/public/llms.txt` résume Plazo et Plazo Pro pour les moteurs à base de modèles de langue
  (pages voyageurs, guides, pages de pro.plazo.fr), à tenir à jour quand une page publique s'ajoute ; les photos de la page
  d'accueil ont leur texte alternatif (le nom du parking, `AirportView`).
- **Fiche parking enrichie, choix B (17/11/2026, « ameliore le SEO », audit : sitemap de 6 adresses, fiche de ~490 mots ; maquettes
  https://claude.ai/artifact/UAEy1nUtQ2RYBiHffuFmFA, « B »)** : sous la présentation de la fiche parking du site, « Tarifs » (la grille
  `priceRows`, plus courte d'abord, et le jour en plus ; la grille revient sur la fiche, le prix des dates restant celui de la carte),
  « Comment ça se passe » complété (attente moyenne de la navette, ouvert 24h/24, point de rendez-vous du retour, ses consignes et sa
  photo), « Services et conditions » (services additionnels et leurs prix, sièges auto gratuits avec une navette, dessertes, « À savoir »
  = `{conditions}` du parking, annulation) et « Questions sur <parking> » (`parkingFaq` de `lib/parking-more.ts` : navette, nuit, clés,
  vol en retard, annulation, paiement ; seulement ce que le parking a réglé ; balisées `FAQPage` hors démo) ; textes `parkingMore` dans
  les neuf langues. API : `GET /public/airports/:slug/parkings/:slug` rend `details { meetingPoint, meetingInstructions, meetingPhotoUrl,
  stops, conditions }` (`PublicService.details`, `loadParkingValues` ; jamais le téléphone du chauffeur ni celui des SMS ; photo
  https ou `/api/public/…` seulement). Tests `parking-more.test.ts`, `listing-public.test.ts`. Pages A (ville, gare, cas d'usage) : liste
  proposée sur la même maquette, pas encore choisie.
- **Pages ville et gare, mockup A (17/11/2026, « fais les pages ville et gare »)** : dix pages de plus dans le registre des guides
  (`lib/guides/topics.ts` : `group` topic · station · city ; `topicLinks(airport, groups?)`), sous `/lyon-saint-exupery/guide/…` :
  `parking-gare-tgv` (`lyon-gare-tgv.ts` : la gare d'après lyonaeroports.com relu le 17/11/2026, TGV, OUIGO et Trenitalia, pas de
  guichet, P4 en face, P2 et P3, dépose-minute, Rhônexpress au niveau -1 ; passerelle de 250 m et Calatrava 1994 d'après Wikipédia ;
  ni temps de marche ni TER, non vérifiés) et `depuis-<ville>` pour Grenoble, Chambéry, Annecy, Saint-Étienne, Bourgoin-Jallieu,
  Vienne, Villefranche-sur-Saône, Mâcon, Bourg-en-Bresse (`lyon-depuis.ts`, `CITIES` : km, minutes et autoroutes relevés le 17/11/2026
  avec OSRM, données OpenStreetMap, centre-ville → Terminal 1, sans circulation ; péages jamais indiqués ; le train seulement pour les
  villes que l'aéroport cite). `TopicGuide.trip` : tuiles Distance · En voiture · Autoroutes (`driveText`, arrondi à 5 min) avec la
  source ; « Les autres villes de départ » sur chaque guide ; pied de page : guides et gare seulement ; plan du site : tout. Français
  seulement, comme les guides. Tests `topic-guides.test.ts`, `TopicGuideView.test.tsx`, `structured-data.test.ts`. Pas encore : les
  pages par cas d'usage.
- **Pages par cas d'usage, U1 à U5 (22/11/2026, « Comment bombarder le référencement » → « Go » → « Ok », maquettes
  https://claude.ai/artifact/4byTkwogNhQXsj1gHUrpRu)** : cinq guides de plus sous `/lyon-saint-exupery/guide/…`, groupe `usage` de
  `GUIDE_TOPICS` : `parking-vol-tot-le-matin` (`lyon-vol-tot.ts` : horaires d'accueil, frais de nuit, calcul à rebours, message de la
  veille, « Prévenir de mon arrivée », retour tard), `parking-en-famille` (`lyon-en-famille.ts` : sièges auto gratuits par âge,
  passagers, bagages, voiturier, jour du départ pas à pas), `parking-voiture-electrique` (`lyon-voiture-electrique.ts` : bornes de
  l'aéroport, P4 Elec et P5 Elec, recharge commandée dans l'app et remboursée si elle n'est pas faite, batterie à l'arrêt),
  `parking-week-end` (`lyon-week-end.ts` : grille 2026 de 24 h, 2 et 4 jours, tranches de 24 h face aux jours du calendrier,
  dépose-minute, budget) et `parking-voyage-affaires` (`lyon-voyage-affaires.ts` : facture du parking demandée dans Ma réservation,
  avoir, carte professionnelle, vol changé, réservation pour un collègue) ; ~2 000 mots et 9 questions au moins chacun (test
  `topic-guides.test.ts`, « use-case guide »). Faits des vrais partenaires en plus (`topicFacts(…, { early, weekend })`) : `open24`,
  `ev`, `early` (recherche avec un dépôt à 04:30 : offre la moins chère et frais de dépôt de nuit), `weekend` (trois jours) ; séjour
  de chaque page par `guideStayOf` ; liste des partenaires filtrée par service (`partners.filter` `open_24h` · `ev_charging` quand un
  vrai partenaire l'a) ; liens depuis les autres guides et le pied de page ; et depuis le guide de la page Lyon (22/11/2026, « ameliore encore et encore le referencement » : liens « → » des sections navette, couvert et électrique, accès, saisons et conseils vers vol tôt, voiture électrique, gare TGV, week-end et famille).
- **Tarifs de Plazo Pro (27/10/2026, « le site de plazo pro doit ressembler à » la page Tarifs de Solution Park ; maquette
  https://claude.ai/artifact/S4fcSrSC28DS8UMSwwdcJ3 validée, « garde ces prix pour l'instant »)** : page `/loueurs/tarifs` du site
  (`site/src/app/loueurs/`, sa propre mise en page aux couleurs de l'espace pro : jetons `pro-*` et `lime*` de `globals.css`, Inter et
  Archivo Narrow posés par `loueurs/layout.tsx` ; l'en-tête et le pied de page des voyageurs sont cachés sous `/loueurs` par
  `HiddenOn prefixes`) : formules Essentiel 149 €, Opérations 299 € (recommandée), Complet 399 € HT par mois (13/11/2026, « Min 99, puis 199, 299 », puis 17/11/2026 « mets le prix du complet à 399 HT » et « Revois les prix de min 149, 299, 399 » ; avant : 79 / 149 / 229), « Annuel −10 % »,
  fiche sur Plazo à 15 % par réservation payée (exemple 60 € → 51 €), options (mise en route 290 € une fois, 1 000 SMS 49 € une fois,
  page de réservation 29 €/mois, deuxième parking « Bientôt »), récapitulatif collant avec le total (barre en bas sur téléphone),
  sélection gardée dans le navigateur (`plazo:pro-pricing`), « Essayer la démo » (`/pro/demo`), « Inscrire mon parking »,
  « Demander un devis » (`quoteAction` : la sélection relue depuis ses identifiants, envoyée par `POST /public/contact` à
  `supportEmail`). Prix et contenu dans `site/src/lib/pro-pricing.ts` (`quote`, `selectionSummary`) ; « Vous êtes un parking ? »
  (en-tête et pied de page) mène à cette page ; dans le plan du site. Prix provisoires, à confirmer par Joanny.
- **Accueil de Plazo Pro (27/10/2026, « un vrai site Plazo Pro avec page d'accueil », « inspire-toi de Solution Park », « ne montre
  pas les moyens techniques mis en place » ; maquette https://claude.ai/artifact/XBPQJUEg1qcto8MCwj7woY, « Go »)** : page `/loueurs`
  (`site/src/app/loueurs/page.tsx`, `components/loueurs/ProHome.tsx`, textes `fr.proHome`) sur le déroulé de la page d'accueil de
  Solution Park : bande vert foncé « Le logiciel des parkings d'aéroport » avec « Essayer la démo » et « Construire mon offre », trois
  faits (25 comparateurs pris en charge depuis le 17/11/2026, « Augmente le nombre de comparateur à 25 », choix « Seulement le chiffre
  du site » : 6 lus mot pour mot, les autres par Claude ; avant « 6 comparateurs reconnus » ; 4 postes, web · iPhone · Android) et un téléphone ; les quatre produits en alternance (Logiciel,
  Application Plazo Pro, Vendre sur Plazo, Contrat et état des lieux ; ancres `#logiciel`, `#application`, `#vendre-sur-plazo`,
  `#contrat`, « L'essayer dans la démo ») ; « Centralisez vos réservations » avec les canaux et trois gains ; « Fait sur le terrain »
  (client n°1 jamais nommé) ; « Construisez votre offre » (`PRO_PLANS`) ; « Un renseignement ? » : `QuoteForm` sans sélection
  (`request=demo`, « Demande de démo Plazo Pro » envoyée par `quoteAction` à `supportEmail`) ; barre « Essayer la démo » collée en bas
  sur téléphone. Ce que le parking gagne, jamais comment Plazo le fait ; ni avis, ni nombre de clients. En-tête des pages `/loueurs` :
  Logiciel · Application · Vendre sur Plazo · Contrat et état des lieux · Tarifs ; pied de page Solutions · Commencer · Plazo ; chaque
  page pose sa largeur (`main` pleine largeur). « Vous êtes un parking ? » (en-tête et pied de page voyageurs) mène à `/loueurs`
  (`PRO_HOME_PATH`), au plan du site aussi.
  **« Tout ce que fait Plazo Pro », choix A (12/11/2026, d'après une liste de fonctions d'un concurrent, maquettes
  https://claude.ai/artifact/WS4dDNLNNvW9M87KAN3LfV)** : section `#fonctionnalites` de l'accueil, entre « Fait sur le terrain » et
  « Construisez votre offre » : quatre cartes Votre journée · Vos réservations · Navette et voitures · Votre argent, cinq lignes
  chacune (`fr.proHome.features`, seulement ce qui existe aujourd'hui, sans mot technique), puis un bandeau vert foncé « Et vos
  clients vous trouvent sur plazo.fr » avec « Essayer la démo » ; test `ProHome.test.tsx`.
  **Navette en direct et messages des clients (27/10/2026, « mets en avant la carte avec le suivi navette, la communication avec le
  parking », choix « A et B » des maquettes https://claude.ai/artifact/QgoMEx8FgeqMt4mv6LpLvC)** : **A** la carte dessinée
  (`components/loueurs/LiveShuttleMap.tsx`, SVG et non des tuiles : parking « P » au halo citron, route vers le Terminal 1, navette
  « Karim · 3 pers. » qui roule, `.pro-bus` immobile en `prefers-reduced-motion`, « Terminal 1 · 7 min », pilule « En direct ») remplace
  le téléphone de la bande d'accueil, avec deux messages de clients par-dessus (dessous sur téléphone) ; **B** bande sombre « Vos
  clients ne vous appellent plus » juste après (`#navette-et-clients` : la carte, « Ce que reçoit votre équipe » avec quatre messages
  `MessageCard`, quatre bénéfices sur fond blanc) ; le menu « Application » devient « Navette et clients ». Aucun mot technique (ni GPS,
  ni SMS, ni suivi de vol : test `ProHome.test.tsx`).
  **pro.plazo.fr (27/10/2026, « Le site pro est sur pro.plazo.fr »)** : domaine ajouté au projet Vercel `plazo` ; sur cet hôte,
  `/` sert `/loueurs` et `/tarifs` sert `/loueurs/tarifs` (réécritures `has: host` de `next.config.ts`, `PRO_HOST`), `/pro` et `/api`
  restent les autres services. Les liens, l'adresse canonique et la redirection 308 de `/loueurs` vers pro.plazo.fr ne basculent
  avec `NEXT_PUBLIC_PRO_SITE_URL=https://pro.plazo.fr` (variable Vercel de production, posée le 27/10/2026 ; sans elle, tout reste
  sous `/loueurs`). DNS (« Fais le », 27/10/2026) : CNAME `pro` → `cname.vercel-dns.com`, sans proxy, posé par le workflow GitHub
  « Cloudflare DNS record » (`cloudflare-dns.yml`, `.github/scripts/cloudflare_dns.py`, à la main : `CLOUDFLARE_DNS_TOKEN` de
  l'environnement Production s'il existe, sinon le jeton Workers `CLOUDFLARE_API_TOKEN` ; jamais un enregistrement d'un autre type
  remplacé). **En-tête des voyageurs caché sur pro.plazo.fr (28/10/2026, « Enlève le bandeau plazo en haut »)** : là, le chemin est
  « / », que `HiddenOn` ne reconnaît pas ; la mise en page des loueurs porte `data-pro-site` et `globals.css` cache l'en-tête et le
  pied de page des voyageurs (`data-traveller-chrome` du layout racine) par `body:has([data-pro-site])`, sans rendre les pages dynamiques.
  **Favicon vert (28/10/2026, « le favicon doit être vert pour Plazo Pro »)** : les pages `/loueurs` déclarent le panneau citron de
  l'espace pro (`metadata.icons` de `loueurs/layout.tsx` : `site/public/brand/favicon-pro.svg`, `favicon-pro.ico` 16/32/48,
  `apple-touch-icon-pro.png`, copies de `brand/favicon-pro*`) et, sur pro.plazo.fr, `/favicon.ico` est réécrit vers
  `/brand/favicon-pro.ico` (`next.config.ts`) : le lien du favicon racine et la demande propre des navigateurs y reçoivent le vert.
  **Audit SEO (28/10/2026, « utilise le skill seo-audit »)** : pro.plazo.fr a son `robots.txt` et
  son `sitemap.xml` (la page d'accueil et `/tarifs`, `isProHost` de `lib/pro-host.ts` dans `robots.ts` et `sitemap.ts`) ; toute autre
  page demandée sur pro.plazo.fr (pages des voyageurs, `/a/…`) part en 308 vers son adresse sur www (`next.config.ts`, fichiers et
  `_next` exclus, jamais si www était pro.plazo.fr) ; titres « Logiciel de gestion de parking d'aéroport · Plazo Pro » et « Tarifs du
  logiciel de parking d'aéroport · Plazo Pro », descriptions sous 160 caractères, `og:site_name` « Plazo Pro » (`proOpenGraph`) ;
  JSON-LD `SoftwareApplication` avec les trois formules HT (`proSoftwareLd`) sur l'accueil et les tarifs, plus un `BreadcrumbList` sur
  les tarifs ; test `pro-seo.test.ts`. **Carte de partage verte (28/10/2026, choix « 1A » des maquettes
  https://claude.ai/artifact/CgbGFAaeD43sga93Np8hSm)** : les pages Plazo Pro s'affichent dans les aperçus de lien (WhatsApp, LinkedIn,
  mail) avec leur carte 1200 × 630 : bande vert foncé, plaque citron « Plazo PRO », « Le logiciel des parkings d'aéroport », la petite
  carte de la navette vers le Terminal 1 et « pro.plazo.fr » (`brand/social-card-pro.html`, rendue par `brand/tools/social-card-pro.mjs`
  en `brand/png/social-card-pro-1200x630.png` et `site/public/brand/social-card-pro.png` ; `PRO_SOCIAL_CARD` de `lib/seo.ts`, posée
  par `proOpenGraph`) ; le site voyageurs garde sa carte orange. **FAQ et pages par sujet (28/10/2026, « Fais la FAQ et les autres », choix 2A et 3A des mêmes maquettes)** : sur
  l'accueil, « Questions fréquentes » avant « Un renseignement ? » (`ProFaq` : `<details>` natifs, la première ouverte, réponses
  dans le HTML ; six questions `fr.proHome.faq` en `FAQPage`) ; trois pages `/navette`, `/voiturier`, `/comparateurs` sur
  pro.plazo.fr (`app/loueurs/[topic]/page.tsx`, `dynamicParams` faux, `ProTopicView` : bande vert foncé avec fil d'Ariane, le
  problème et ce qui change, trois écrans dessinés, quatre sections, FAQ, « À lire aussi », démo ; textes ~1 000 mots dans
  `lib/pro-topics.ts`, vrais faits seulement, aucun mot technique ; JSON-LD `BreadcrumbList` + `FAQPage`) ; `PRO_TOPIC_SLUGS` /
  `proTopicPath` de `lib/site.ts` ; `next.config.ts` : réécriture sur l'hôte pro, 308 de `/loueurs/<sujet>`, sujets exclus du
  renvoi vers www ; sitemap de pro.plazo.fr ; menu « Logiciel · Navette · Voiturier · Comparateurs · Contrat et état des lieux ·
  Tarifs » (le pied de page garde « Vendre sur Plazo ») et liens « En savoir plus › » depuis l'accueil. Tests `pro-topics.test.ts`,
  `ProTopicView.test.tsx`, `ProHome.test.tsx`.
  **L'espace pro sur pro.plazo.fr (17/11/2026, « https://www.plazo.fr/pro/ doit être sous pro.plazo.fr »)** : `vercel.json` renvoie
  `www.plazo.fr/pro` et `/pro/*` en 308 vers `https://pro.plazo.fr/pro/…` (même projet, `/api` servi aussi sur pro.plazo.fr) ;
  `PRO_SPACE_URL` (`config/index.ts` : variable, sinon `https://pro.plazo.fr` quand `PUBLIC_SITE_URL` est www.plazo.fr) : les liens
  vers l'espace pro (`NotificationService.proUrl` : invitations, mail du matin, contrats ; démo des prospects, retour de Stripe
  Connect, clic d'une notification du navigateur) y mènent directement ; le QR code du flyer reste sur www (`flyerQrUrl`). Une
  session ouverte sur www ne suit pas (le navigateur garde les jetons par adresse) : se reconnecter une fois ; les notifications
  du navigateur se réactivent ; Google demande l'origine `https://pro.plazo.fr` dans le client Web de Google Cloud. Test
  `pro-space-url.test.ts`.
  **Liens des langues et menu caché (17/11/2026, « ameliore le SEO plazo pro »)** : les pages françaises sont rendues depuis
  `/fr/…` (`proxy.ts`), et le choix de langue construisait « /en/fr/contact » (404) sur chaque page française du site, 16 liens
  cassés par page ; le menu des voyageurs restait aussi dans le HTML de pro.plazo.fr (caché par CSS seulement). `renderedPath`
  (`lib/i18n/locales.ts`) donne le chemin public d'une page en cours de rendu, lu par `LanguagePicker` et `HiddenOn` ; le plan
  du site de pro.plazo.fr porte la date de chaque texte (`PRO_HOME_UPDATED`, `PRO_PRICING_UPDATED`, `ProTopic.updated`).
  **Onze pages de plus (17/11/2026, choix « Pages par fonction · Une page par comparateur · Tarifs enrichis · Plazo Pro ou
  Excel »)** : `PRO_TOPIC_SLUGS` passe à 14 pages sur le gabarit `ProTopicView`, textes dans `lib/pro-topics-pages/` :
  `features.ts` (`contrat-etat-des-lieux`, `planning-reservations`, `plan-du-parking`, `messages-clients`), `comparators.ts`
  (`allopark`, `onepark`, `parkvia`, `park-hit`, `parclick`, `parkmundo` : ce que Plazo fait vraiment pour chacun, et la
  question « … est-il partenaire de … ? » → non, `PRO_COMPARATOR_SLUGS`), `excel.ts` (`logiciel-ou-excel`, aucun concurrent
  nommé, et `PRICING_FAQ` : six questions sous la page Tarifs, en `FAQPage`, sans durée d'engagement inventée) ; « Contrat et
  état des lieux » du menu mène à sa page ; pied de page : les pages par fonction sous « Solutions » et une colonne
  « Comparateurs » ; la page « Comparateurs » renvoie à chacune ; sur-titre des Tarifs « Tarifs du logiciel de parking
  d'aéroport ». Tests `pro-topics.test.ts` (900 mots, 5 questions, aucun mot technique, chaque page reliée).
  **Guide d'achat (17/11/2026, « Plazo doit ressortir si on tape "logiciel aeroport parking" sur google » → « fais la page guide
  d'achat »)** : `/choisir-logiciel-parking-aeroport` (`lib/pro-topics-pages/buying-guide.ts`, gabarit `ProTopicView`, ~1 600 mots) :
  pourquoi un logiciel de parking ordinaire ne suffit pas, sept critères (réservations, capacité, navette, parking et clés, contrat
  et état des lieux, chiffre net, prix et mise en route), chacun avec la question à poser et ce que fait Plazo Pro, six questions ;
  aucun concurrent nommé ; reliée depuis l'accueil (sous les questions fréquentes), « Plazo Pro ou Excel » et le pied de page.
  Reste chez Joanny : liens vers pro.plazo.fr (annuaires de logiciels, LinkedIn, Google Business Profile). `GOOGLE_SEARCH_CONSOLE_CREDENTIALS`
  est posé sur Vercel depuis le 21/11/2026. **Rapport de référencement (26/11/2026, « je suis rang 80 sur google »)** : workflow
  « Rapport de référencement » (`seo-report.yml`, `.github/scripts/seo_report.py`, à la main, 7 · 30 · 90 jours) : imprime Plateforme ›
  Référencement (requêtes, positions, pages Google, pages d'entrée). Premier relevé sur 90 jours : 1 clic, 4 111 affichages, position
  moyenne 70 ; Google montre la fiche du partenaire `/lyon-saint-exupery/aeroport-parking-lyon` pour les recherches générales
  (position 60 à 88), pas l'accueil ni le guide longue durée ; les guides gare TGV (24) et villes (38 à 46) sont les mieux placés ;
  « parking satolas » (ancien nom de l'aéroport, 118 affichages) n'avait pas de page : question « Satolas et Saint-Exupéry » ajoutée à
  la FAQ de la page Lyon.
  **Une seule langue pour les fiches et les sites des parkings (03/12/2026, « Seo » → « Go »)** : relevé de novembre (15 clics, 12 873
  affichages, position 64) : la fiche du partenaire comptait 9 adresses (une par langue) et son site `/s/…` une dizaine de plus,
  presque identiques puisque le parking écrit en français ; Google servait `/en/` à des recherches françaises. La fiche d'un parking
  et les pages du site d'un parking ne sont indexées qu'en français (`noindex, follow` dans les autres langues, sauf sur le nom de
  domaine du parking ; plus de balises de langue sur la fiche ; plan du site en français pour elles) ; le fil d'Ariane de la fiche et
  des guides mène à la page Lyon sous « Parking aéroport Lyon Saint-Exupéry » (`heroKeyword`).
  **Le site dédié ne concurrence plus la fiche (10/12/2026, « SEO » → « oui fais »)** : relevé sur 30 jours (29 clics, position 61) : `/s/aeroport-parking-lyon` et ses pages prenaient les mêmes recherches que la fiche Plazo du parking. Tant que le nom de domaine du parking n'est pas actif, `/s/<slug>` et ses pages sont en `noindex, follow` dans toutes les langues, leur adresse canonique est la fiche (`/<aéroport>/<parking>`, en français) et ils sortent du plan du site de www ; sur son propre nom de domaine, le site reste indexé et canonique. Test `structured-data.test.ts`.
  **Titre des fiches avec le prix (15/12/2026, « SEO » → « oui fais »)** : « prix parking aeroport lyon » (607 affichages en 30 jours, position 24,9 sur 7 jours) et les recherches « tarif » arrivent sur la fiche du parking ; son titre français dit le prix de départ de la grille et les minutes de navette, d'après les vraies données (`parkingSearchTitle` de `lib/seo.ts` : « Aéroport Parking Lyon : prix dès 12 €, navette 5 min », un nom sans « parking » garde « · parking aéroport … », un fait qui ne tient pas dans 60 caractères avec « · Plazo » est retiré, la navette d'abord, sinon l'ancien titre) ; les autres langues, non indexées, gardent l'ancien. Test `structured-data.test.ts`.
  **Titres des sections de la fiche, « Les mots des recherches » (17/12/2026)** : les sections de la fiche d'un parking disent ce que les gens cherchent, d'après ses vraies données (`parkingMore.headings` des neuf langues) : « Un parking avec navette à 5 min de Lyon Saint-Exupéry » (« avec voiturier », sinon « Un parking à l'aéroport … »), « Prix du parking à l'aéroport … », « Du dépôt de la voiture au retour de voyage », « Services et conditions du parking », « Accès au parking et itinéraire » ; les blocs du site dédié du parking gardent leurs titres. Test `structured-data.test.ts`.
  **Texte de la fiche dans Google (14/12/2026, « SEO », relevé sur 30 jours : 33 clics, 20 860 affichages, position 59,6 ; la fiche du partenaire prend les recherches de prix et de longue durée avec un extrait coupé « Il se trouve au 3 avenue… »)** : la description de la fiche d'un parking est faite de ses vraies données (`parkingSearchSnippet` de `lib/seo.ts`, `meta.parkingSnippet` dans les neuf langues) : navette gratuite et / ou voiturier, minutes de la navette, forfait le moins cher (« Dès 12,00 € pour 1 jour »), « prix total pour vos dates, réservation en ligne » ; le JSON-LD garde le texte du parking (`parkingMetaDescription`). Test `structured-data.test.ts`.
- `email-worker/` : relais des mails entrants (Cloudflare Email Worker, `postal-mime`) : Email Routing lui passe chaque mail de
  `plazo.fr` (règle « catch-all » du domaine principal), il le poste sur l'API ; déployé par GitHub Actions (`email-worker-ci.yml`,
  job `deploy`, environnement GitHub Production : secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` / `INBOUND_EMAIL_SECRET`, variable `FALLBACK_ADDRESS` ; rien dans le tableau de bord Cloudflare, qu'un déploiement écrase ; Worker `plazo`) ; mise en place dans son README. **Le lien Git de Cloudflare (Workers Builds) n'est plus branché (vérifié le 23/10/2026)** : quand il l'était, chaque fusion sur `main` déployait un Worker sans gestionnaire de mails (« Destination worker not found », mails refusés du 14/10 19:02 au 15/10 08:02 UTC) ; ne pas le rebrancher (Workers & Pages › `plazo` › Settings › Build). `email-worker-ci.yml` ne redéploie plus que sur un push qui touche le relais (plus d'attente de 3 min) et vérifie toujours toutes les heures que le Worker en ligne a ses gestionnaires `email` et `scheduled` (`.github/scripts/worker_health.py`), sinon il le redéploie. **`FALLBACK_ADDRESS` = l'adresse Gmail de Joanny depuis le 23/10/2026** (variable de l'environnement GitHub Production, destination vérifiée dans Email Routing) : `contact@plazo.fr` et les adresses qui ne sont à aucun parking y sont transférées.
- `mobile/` : app Flutter (jalon 6 commencé) : un seul projet, deux apps (`AppConstants.flavor`) : « Plazo », onglets
  Rechercher / Mes réservations / Plus pour le voyageur (mêmes chemins que le site : `/:airport/recherche`, `/:airport/:parking`, `/ma-reservation…`), et le
  parcours pro (`/pro…`, comptes du personnel ; `/pro/plan` et `/pro/parking` (Occupation) pour le bloc 2 ; `/pro/reservations…` : liste,
  recherche, fiche avec « Prochaine étape » unique et menu « Autres actions » (C-B du 06/10/2026 : Placer → Occupation ciblée,
  Déposer / Récupérer → Navette présélectionnée, Rendre → feuille clés + remarque), saisie, feature `pro_reservations`, 04/10/2026) **dans Plazo Pro seulement**
  (décision du 04/10/2026 : l'app voyageur n'embarque plus l'espace pro, et Plazo Pro aucun écran voyageur), dont le plan du parking pour les gérants
  (`/pro/plan`, M-A + rectangle auto du 04/10/2026 : adresse ou GPS, coins sur la photo IGN, génération côté serveur
  par `/plan/estimate` et `/plan/generate`) ; paiement par la feuille native Stripe
  (`flutter_stripe`) ; architecture de `lovenest-frontend`
  (`lib/src/features/<x>/{data,domain,presentation}`, `di/`, `core/`), textes dans `assets/l10n/fr-FR.json`,
  nom du produit recopié depuis `product.json` par `tool/sync_product.dart`, builds par `codemagic.yaml` (racine du dépôt, `working_directory: mobile`). **Pipelines de publication (07/10/2026, revus le 09/10/2026 :
  Codemagic retenu par Joanny, avec les comptes de Thempo, LoveNest et Yoon)** : Plazo rejoint **le compte Codemagic** qui publie
  Thempo (11/10/2026 : le **compte personnel** de Joanny, sans équipe, apps `tempo-app`, `lovenest-frontend`, `yoon` ; 500 minutes
  gratuites par mois sur Mac mini M2, un seul build à la fois, Linux seulement avec la facturation, compteur et « Enable billing »
  sur codemagic.io/billing/user ; réglages sous Teams › Personal account ; **`xcode: 26.5` épinglé le 11/10/2026** dans
  `env_versions_android` : la version d'Xcode choisit le pool de Mac mini M2 même pour Android, et celui de l'image par défaut
  26.6 était saturé depuis le 08/10/2026, builds en file plus d'une heure sans incident déclaré, discussion codemagic-ci-cd
  #3570 ; à remettre en `latest` plus tard) et signe comme lui (intégration Developer Portal `lovenest-asc` de l'équipe Apple Benford Tech `3BX4795V2Y` ;
  `ios_signing` avec le certificat Apple Distribution déjà téléversé, Apple n'en acceptant que 3 ; clé d'import
  propre à Plazo créée par le workflow GitHub `android-keystore.yml` (« Android keystore (Plazo upload key) », 11/10/2026 :
  mot de passe aléatoire, rien ne passe par une conversation) et envoyée par `.github/scripts/codemagic_keystore.py` avec
  l'API v3 de Codemagic (jeton en secret GitHub `CODEMAGIC_API_TOKEN` ; pas d'API pour les Code signing identities) dans le
  groupe de variables Secure `plazo_android_signing` de l'app (`CM_KEYSTORE` en base64, `CM_KEYSTORE_PASSWORD`, `CM_KEY_ALIAS`,
  `CM_KEY_PASSWORD`, décodées par l'étape `key.properties` ; `android_signing: [plazo_upload]` reste possible si la clé est
  un jour téléversée à la main), puis build `mobile-release-android` lancé ; le groupe `mobile_secrets` est créé vide s'il manque, Codemagic refusant un
  build dont un groupe n'existe pas ; artefact d'un jour pour le gestionnaire de mots de passe ; refus de remplacer une clé
  déjà envoyée sans la case « replace » ; jamais de base64 collé à la main ; **`codemagic-build.yml` « Codemagic build
  (start, status, groups) »** (`.github/scripts/codemagic_build.py`, client commun `codemagic_api.py`) : `start` d'un
  workflow sur une branche, `status` d'un build (état, artefacts ; étape rouge si le build a échoué), `steps`, `logs` (13/10/2026 :
  fin du journal des étapes en échec et des envois aux stores, lue dans `buildActions[].subactions[].logUrl` de l'API v1), `cancel` (API v1),
  `groups` (noms des variables seulement), `ensure-group`, `team` (pourquoi un build attend : dernier build de chaque app du
  compte), `mapping` (15/10/2026 : les noms masqués d'un avertissement Google Play, « u41.Q go3.e », retrouvés dans le
  `mapping.txt` des builds récents) : c'est par là que Claude suit et relance les builds Codemagic ; compte Google Play Benford Tech et, depuis le
  13/10/2026, le compte de service créé pour Yoon (projet Google Cloud `yoon-beige`), dont la clé JSON se colle aussi dans le
  groupe `mobile_secrets` de l'app `plazo` sous le nom de Yoon, `GCLOUD_SERVICE_ACCOUNT_CREDENTIALS` (lu par `codemagic.yaml`
  à défaut de `GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS` ; Codemagic ne copie pas un secret d'une app à l'autre)) ; **un seul workflow `mobile-release` (11/10/2026, « unifie le pipeline »)** à la place des quatre d'avant (un par
  store et par app) : tag `mobile-v…` ou manuel (version calculée seule depuis le 21/10/2026) ; vérifications une fois,
  puis pour chaque flavor AAB + APK signés et IPA signé, les quatre paquets sous la même version et le même numéro de build
  (compteur Codemagic + 100, jamais sous le dernier des quatre stores) ; `ios_signing` par Reference name (certificat
  `thempo-distribution`, profils `plazo_app_store` et `plazo_pro_app_store`, un `bundle_identifier` automatique ne prenant
  qu'une app), `xcode-project use-profiles` puis un export options plist par app (PlistBuddy) ; envois par les outils en ligne
  de commande (`google-play bundles publish --track $PLAY_TRACK [--draft]` par AAB, `app-store-connect publish` par IPA,
  `TESTFLIGHT_BETA_GROUPS` pour la relecture bêta, absente par défaut car Codemagic refuse une variable vide), chacun tenté (`ignore_failure` ;
  chaque AAB renvoyé une fois 60 s après un échec, 13/10/2026 : une modification faite dans la Play Console pendant l'envoi l'annule), « Bilan de la publication » en erreur si
  l'un a échoué ; plus de bloc `publishing:` (il n'envoie qu'une app et doublerait l'envoi) ; App ID OneSignal dans le fichier,
  `GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS` seul secret du groupe `mobile_secrets`) ; **publication en production (21/10/2026, « les pipelines doivent
  publier en production avec release note »)** : Google Play piste `production` sans brouillon, App Store : TestFlight puis
  revue et sortie dès l'accord (`APP_STORE_SUBMIT`, `APP_STORE_RELEASE_TYPE` `AFTER_APPROVAL`, `--cancel-previous-submissions`,
  IPA envoyés d'abord sans attendre puis soumis avec `--skip-package-upload`, 20 min d'attente du traitement, `max_build_duration` 120, le maximum de Codemagic) ; **depuis le 12/11/2026, TestFlight seulement** (« publie sur l'App Store sans soumettre, sinon ça va retarder la validation » : `APP_STORE_SUBMIT` "false" dans `codemagic.yaml`, case décochée par défaut et tag sans soumission dans `mobile-release.yml` ; un nouveau build n'annule plus une soumission en revue, la soumission se fait par `mobile-submit-app-store`) ; **pipeline raccourci (21/10/2026, « essaie de raccourcir la durée du pipeline »,
  d'après le build de 42 min du 13/10)** : plus de cache (sa sauvegarde prenait 8 min, sa lecture ne trouvait rien), plus de
  `flutter analyze` / `flutter test` dans les builds de publication (déjà faits par `mobile-ci.yml`, seul `sync_product --check`
  reste, ancre `release_checks`), APK seulement avec `BUILD_APK` `"true"` (les stores ne prennent que l'AAB), notes de version en français par app dans
  `mobile/release-notes/plazo.txt|plazo-pro.txt`, à tenir à jour avec chaque changement des apps (500 caractères au plus,
  « Nouveautés » fr-FR des deux stores ; absentes ou trop longues → arrêt avant les builds) ; **version calculée seule**
  (« les versions se mettent à jour automatiquement ») : `MAJEUR.MINEUR` de `pubspec.yaml` + le numéro de build
  (`--build-name`, ex. 1.0.131), le tag `mobile-v…` ne fait plus que lancer la publication ; **`mobile-release-android` (11/10/2026,
  « un build Android seul pour le Play Store »)**, à la main : la moitié Android de `mobile-release` (étapes partagées par des
  ancres YAML de `definitions.scripts`, variables `android_vars`), sans `ios_signing` ni intégration `lovenest-asc`, donc
  lançable avant les profils Apple (premier envoi Google Play) ; `mobile-check` à la main seulement, les vérifications de chaque modification
  tournant sur GitHub Actions (`mobile-ci.yml`, gratuit, les minutes gratuites du compte étant comptées) ; marche à suivre
  `mobile/publier-sur-les-stores.md` ; **fiches des stores** `mobile/fiches-stores.md` (11/10/2026, « crée l'app sur les
  stores ») : textes, confidentialité, notes de revue et visuels des quatre fiches, rédigés d'après le code et relus contre
  lui, section 0 = ce qui reste à régler avant la revue (parking en ligne, e-mail de support, compte de revue et suppression
  de compte dans Plazo Pro, politique de confidentialité, textes iOS par flavor…) ; **visuels Google Play** (11/10/2026,
  « Image de présentation 1 024 × 500, icône 512 × 512 ») dans `brand/stores/` : deux images de présentation par app
  (A : aplat orange ou citron avec le P et l'avion ; B : le fond de l'app, la tuile de l'icône, une pilule), au choix de
  Joanny, et les icônes 512, rendues par `brand/stores/tools/build.mjs` (Chromium, polices de l'app embarquées en data URI)
  et `finish.py` ; **captures téléphone** (11/10/2026, « Captures d'écran pour téléphone ») dans `brand/stores/screenshots/`
  (sept par app en 1080 × 1920, et dans `app-store/` en 1320 × 2868 pour l'iPhone 6,9" de l'App Store, `DEVICE=iphone` de
  `capture.mjs`, 11/10/2026, et dans `app-store-6.3/` en 1206 × 2622 pour l'iPhone 6,3", `DEVICE=iphone63`, 13/10/2026, et dans `app-store-ipad-13/` en
  2064 × 2752 pour l'iPad 13", `DEVICE=ipad13`, 13/10/2026, les apps étant déclarées iPad ; `DEVICES` de `run.sh` choisit les passes) prises sur les vraies apps construites pour le web par `brand/stores/tools/screenshots/run.sh`
  (base neuve `…_shots` avec les données de démo, API à 14:05 au parking par `fake-clock.cjs`, journée préparée par
  `scenario.mjs` et `stage.sql`, Chromium piloté par `capture.mjs`), ou par le workflow GitHub `store-screenshots.yml`
  (artefact) ; **images commerciales** (13/10/2026, « il faut plutôt des images d'illustration commerciale », choix A « aplat de
  marque avec le texte qui ressort mieux ») dans `brand/stores/marketing/A/{plazo,plazo-pro}/{appstore69,appstore63,play,ipad13}/` (iPad : les captures iPad dans un cadre de tablette) : chaque
  capture 6,9" dans un téléphone dessiné sous un titre Manrope 800 blanc sur l'orange (Archivo Narrow vert foncé sur le citron
  pour Plazo Pro) et une ligne dans la couleur la plus foncée, par `brand/stores/tools/marketing.mjs` (titres repris des fiches,
  relus contre le code, deux lignes au plus, signalé sinon) ; **en-tête et résultats de recherche de l'App Store** (13/10/2026) dans
  `brand/stores/creative/{plazo,plazo-pro}/` (`header-3840x1646.png` 21:9, `search-3840x2560.png` 3:2, PNG opaques), même style A,
  icône et titre dans la zone sûre centrée des gabarits d'Apple (1646 × 661 et 2168 × 1030, `SAFE=1` la dessine), deux téléphones
  aux vraies captures en décor sur les côtés, par `brand/stores/tools/creative.mjs` ; **fiches sans Lyon** (13/10/2026, « l'app n'est pas réservée
  qu'à l'aéroport de Lyon ») : aucun aéroport nommé dans les textes des stores, aucun autre promis ; **données fictives du parking de test** (12/10/2026, « crée des données factices sur le parking de test », pour filmer
  les vidéos du service de premier plan) : workflow `test-parking-data.yml` (`fill` / `clear`, à la main) et
  `.github/scripts/test_parking_data.py`, qui se connecte à l'API de production avec les secrets GitHub `PLAZO_TEST_EMAIL` /
  `PLAZO_TEST_PASSWORD` (un membre Accueil de « Plazo (tests) », jamais un gérant, qui pourrait réinitialiser le mot de passe du
  super admin ; refus de tout autre loueur), termine un trajet resté en cours, met le suivi
  sur « Équipe et clients » et ajoute une navette si aucune n'est en service (avec un compte gérant ; avec un compte Accueil,
  avertissement seulement) et place 8 réservations fictives autour de l'heure du
  lancement (plaques `TS-101-PZ` à `TS-108-PZ` retrouvées et remises à l'heure à chaque passage, sans doublon ; 06 39 98, aucun
  e-mail, SMS de la veille désactivé) ; **flux continu pour le chauffeur (15/10/2026, « ajoute en continu des données de tests pour le chauffeur pour qu'il ait toujours des personnes à emmener »)** : sur « Plazo (tests) » seulement (nom en « (tests) », un membre actif de `PLATFORM_ADMIN_EMAILS`, ni démo, ni suspendu, ni archivé ; table `test_feeds`, allumé d'office), le serveur réapprovisionne lui-même 40 réservations fictives `TS-201-PZ` à `TS-240-PZ` (`externalReference` `TEST-FEED-…`, créées une fois annulées et datées de 7 jours, puis recyclées par Prisma, jamais par `ReservationService.create` : ni push, ni récapitulatif, ni SMS, ni mail, ni vol) à la lecture des listes du chauffeur (`departures`, `pickups`, `forecast.day`, `planning` → `TestFeedService.maybeRun`, au plus toutes les 3 min, réservé par `test_feeds.ranAt`) : 3 à 8 voyageurs « À emmener » (vagues espacées de 45 à 90 min, de 90 à 150 min la nuit, ≤ 8 places), 2 retours dans les 2 h et 4 « À récupérer », pointage « Sur place » 0 à 10 min après l'heure d'arrivée, « Retour demandé » 20 min avant pour un voyageur sur deux, « Rendu » 45 min après « De retour au parking », séjours d'au moins 25 h (personne dans les deux listes), au plus la moitié de la capacité réservable, 30 écritures par passage (12 gardées pour remplir les listes) et 8 arrivées refaites par heure (une de plus quand personne n'est à emmener) ; il ne démarre ni ne termine aucun trajet et ne touche ni un passager d'un trajet en cours ou terminé depuis moins de 10 min, ni une réservation verrouillée par une autre écriture (`SKIP LOCKED`) ou modifiée par quelqu'un depuis moins de 10 min, et ne fait sortir personne d'une liste (`domain/test-feed.ts`, `planFeed`) ; `GET/PUT /internal/test-feed`, `POST /internal/test-feed/run`, actions `feed-status`, `feed-on`, `feed-off`, `feed-run` du workflow ; `TEST_FEED=off` coupe tout ; `fill` ne termine plus que les trajets qui portent une réservation `TS-1xx` ; `smsRecipient` refuse la tranche 06 39 98 ; une plaque reprise ne garde rien de son séjour d'avant (téléphones enregistrés et signaux d'arrivée effacés, lien de gestion révoqué par `manageTokenVersion`, données personnelles retirées de son historique), l'historique écrit par le flux est effacé après 7 jours, un passage ne fait plus rien si le flux a été éteint entre-temps, `feed-on` déjà allumé ne relance pas le budget horaire, et un loueur qui a eu le flux garde `GET`/`PUT … { enabled: false }` même renommé ; **polices de l'app variables** (11/10/2026 : `Manrope.ttf` était l'instance statique ExtraLight et
  `ArchivoNarrow.ttf` / `JetBrainsMono.ttf` des Regular statiques, tout le texte de l'app voyageur sortait en très fin et
  les titres de Plazo Pro sans gras ; remplacées par les polices variables de Google Fonts, `wght` 200–800, 400–700,
  100–800, que `_font` de `theme.dart` règle déjà) ; carte de l'accueil Rechercher cadrée avec une marge de 108 / 120 px
  (120 / 170 laissaient 50 px pour les parkings et la carte montrait toute la région). Le nom iOS vit dans
  `APP_DISPLAY_NAME` des configurations Xcode (mis à jour par `sync_product.dart`) ; Google Pay suit la clé Stripe servie
  (`pk_live_` = production).
  **Android 15 de bord à bord (15/10/2026, avertissements de la Play Console sur le build 114)** : `MainActivity.kt` appelle
  `enableEdgeToEdge()` après `super.onCreate`, `bootstrap.dart` met `SystemUiMode.edgeToEdge` (Android seulement), `app.dart`
  pose `appSystemUiStyle` (barres transparentes, icônes foncées ; `find_car_page` en icônes claires) ; les feuilles ajoutent
  `MediaQuery.paddingOf(context).bottom` sous leur dernier bouton, les pages poussées et les coquilles des deux apps sont en
  `SafeArea(top: false…)` ; tests `*_edge_to_edge_test.dart` avec `test/helpers/system_bars.dart` ; workflow
  `mobile-android-emulator.yml` (APK release R8, émulateurs API 35 et 36, gestes puis trois boutons avec encoche, captures,
  feuille Stripe par `lib/stripe_smoke_main.dart` en clé de test, rapport R8 ; `tool/emulator/`). Les API obsolètes citées
  sont dans AndroidX, Flutter et Stripe, le décodage d'images dans OneSignal (images de notification, jamais envoyées), et
  le faible taux R8 vient de la règle `-keep class com.stripe.** { *; }` de flutter_stripe, gardée exprès (3D Secure) ;
  détail dans `mobile/publier-sur-les-stores.md`.
  **Soumettre sans reconstruire (29/10/2026, Plazo Pro 1.0.123 « KO App Store » : l'IPA était sur TestFlight, mais Apple annulait encore l'ancienne soumission, 409 « pre-release build could not be added »)** : workflow Codemagic `mobile-submit-app-store` (à la main, `SUBMIT_APPS` = `plazo-pro` par défaut, ou `plazo plazo-pro`) : dernier build TestFlight de chaque app soumis à la revue (`builds submit-to-app-store`, version `MAJEUR.MINEUR.<numéro>`, notes de version, trois essais à 3 min d'écart), sans rien construire ; lancé par `codemagic-build.yml` › `start`. Le numéro ne monte qu'à un nouveau build : relancer le bilan d'un build ne le change pas.
  **Tout sauf Plazo Pro sur l'App Store (15/11/2026, « un pipeline qui deploy et soumet tout sauf plazo pro sur apple store »)** : workflow Codemagic `mobile-release-submit` (à la main, par `codemagic-build.yml` › `start`) : les AAB des deux apps sur Google Play (piste production, notes de version), puis Plazo seul sur iOS (Apple Pay selon son profil, IPA → TestFlight puis soumis à la revue, sortie dès l'accord, `--cancel-previous-submissions`, deux essais) ; Plazo Pro n'est ni construit ni envoyé pour iOS, sa version en revue n'est pas touchée ; seul le profil `plazo_app_store` est demandé.
  **Essai de Xcode 27 (24/11/2026, avertissement d'Apple ITMS-90725 sur Plazo Pro 1.0.147 : à partir d'avril 2027, un envoi doit être construit avec le SDK iOS 27)** : workflow Codemagic `mobile-ios-pro-testflight` (à la main, par `codemagic-build.yml` › `start`) : Plazo Pro iOS seul avec `xcode: 27.1`, vers TestFlight sans soumission, rien pour Google Play ; les étapes iOS de `mobile-release` sont des ancres (`ios_pro_apple_sign_in`, `ios_pro_demo_links`, `ios_profiles`, `ios_build` avec `IOS_FLAVORS`, `ios_upload`) ; les autres workflows restent sur Xcode 26.5 et GitHub Actions sur 26.6 tant que l'essai n'est pas passé.
  **Position en arrière-plan pour Plazo Pro seulement (24/11/2026, rejet d'Apple 2.5.4 sur la 1.0.139 : « we are unable to locate any features that require persistent location »)** : `UIBackgroundModes` de l'Info.plist partagé ne garde que `remote-notification` ; `location` est ajouté par `mobile-release` (Codemagic et GitHub Actions, PlistBuddy) au seul build de Plazo Pro, dont le chauffeur partage la position pendant un trajet, Plazo étant construit d'abord ; dans Plazo sur iPhone, « Je suis en route » partage la position tant que l'app est ouverte (geolocator n'allume l'arrière-plan que si l'Info.plist le déclare) ; Android inchangé (service de premier plan).
  **Apple Pay dans Plazo (31/10/2026, « ajoute le paiement apple »)** : la feuille Stripe de l'app le gérait déjà
  (`STRIPE_MERCHANT_ID`) ; l'étape « Apple Pay (Plazo) selon son profil App Store » de `mobile-release.yml` lit les Merchant
  IDs du profil App Store de `com.benfordtech.plazo` et, s'il y en a, ajoute `com.apple.developer.in-app-payments` à
  `Runner.entitlements` pour ce build et passe `STRIPE_MERCHANT_ID` au seul flavor voyageur (sinon Plazo est construit sans
  Apple Pay, avertissement) ; réglages Apple et Stripe (Merchant ID `merchant.com.benfordtech.plazo`, certificat de
  traitement depuis Stripe, capacité de l'App ID, profil recréé par `ios_create_signing`) dans `publier-sur-les-stores.md`,
  section 3 ter. Le site passe par Stripe Checkout, qui montre Apple Pay seul.
  **Pipeline des stores sur GitHub Actions (23/10/2026, « Refais le pipeline codemagic dans github avec la publication sur les
  deux stores » ; Codemagic répondait 402 « Billing error »)** : `.github/workflows/mobile-release.yml` « Mobile release (Google
  Play + App Store) », tag `mobile-v…` ou à la main (stores, piste Google Play, brouillon, revue Apple et sortie, APK,
  `ios_create_signing`) : `prepare` (version `MAJEUR.MINEUR` + numéro au-dessus des quatre stores et de Codemagic, run + 300 ;
  notes de version vérifiées), `android` (Ubuntu, clé d'import ouverte par `keytool` avant le build, AAB signés → Google Play),
  `ios` (macos-26, Xcode 26.6, `app-store-connect fetch-signing-files` + `keychain` + `xcode-project use-profiles`, Sign in with
  Apple selon le profil, schéma d'URL Google, IPA → TestFlight puis revue) ; outils Codemagic (`codemagic-cli-tools` 0.70.0) ;
  secrets et variables de l'environnement GitHub `stores` (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `APP_STORE_CONNECT_ISSUER_ID` / `_KEY_IDENTIFIER` / `_PRIVATE_KEY`,
  `IOS_CERTIFICATE_PRIVATE_KEY` ; variables `GOOGLE_SERVER_CLIENT_ID`, `GOOGLE_IOS_CLIENT_ID`…), pas à pas dans
  `mobile/publier-sur-les-stores.md` ; Codemagic ne se déclenche plus sur les tags. `android-apks.yml` (même jour) : APK
  release des deux apps signés avec une clé de debug, à installer à la main.
  **Tutoriels (21/10/2026, « des tutoriels à afficher à la première connexion et à souhait pour Plazo et Plazo Pro », choix
  A + B des maquettes https://claude.ai/artifact/GmDEYEEhFy9ETAB5A43jjL)** : **A** carrousel de bienvenue plein écran (4 pages,
  « Passer », « C'est parti ») au premier lancement de Plazo, et dans Plazo Pro un par poste du jour (« CHAUFFEUR · 2 / 4 »),
  montré la première fois que ce poste est tenu sur le téléphone ; **B** bulles guidées sur les vrais écrans (le reste assombri,
  la cible cerclée de la couleur d'action, « 1 sur 3 », « Passer », « Suivant », « J'ai compris ») à la première ouverture de
  Rechercher et de Ma réservation (Plazo), d'Aujourd'hui, Réservations, Navette et Parking (Plazo Pro), après le carrousel ;
  une bulle dont la cible n'est pas à l'écran est sautée, une page sans aucune cible réessaie (chargement) puis laisse le
  tutoriel à voir. Plus › Tutoriels (`TutorialsPage`) : chaque tutoriel avec « Voir » / « Revoir », « Tout revoir » ; dans Plazo Pro
  le choix du poste parmi ceux que le rôle couvre ; les bulles d'un onglet se rejouent tout de suite, les autres à la prochaine
  ouverture. `lib/src/shared/tutorials/` (`tutorial_catalog.dart` : tutoriels, pages et cibles = `Key` déjà posées sur les
  écrans ; `TutorialService` : « vu » dans `shared_preferences` sur le téléphone seulement ; `TutorialSpot` autour des coquilles et
  des pages ; `WelcomeCarousel`, `CoachMarks`), textes `tutorials.*` de `fr-FR.json` ; `--dart-define=TUTORIALS=false` pour les
  captures des stores et les essais sur émulateur, coupés aussi dans les tests (`setUpLocalizedTests`) sauf
  `test/shared/tutorials/tutorials_test.dart`.
  **Tab bar sur téléphone, direction A (10/11/2026, « Change le menu de la version web mobile en tab bar », maquettes
  https://claude.ai/artifact/P1ty7rKLR8p6LtptjyWgmH)** : sous 1 024 px, la rangée défilante du menu est remplacée par une barre
  d'onglets fixée en bas, les quatre de Plazo Pro : Aujourd'hui · Réservations · Parking · Plus (`MobileTabBar`, `data-testid="tab-bar"`,
  chaque onglet selon les droits du rôle, compteur ambre des mails et services sur Réservations, marge de la barre de geste par
  `env(safe-area-inset-bottom)` et `viewport-fit=cover`) ; les pages de l'onglet ouvert en pilules sous la barre haute
  (`MobilePagePills`, `nav-subrow` : Tableau de bord · Planning · Prévisionnel · Navettes, Toutes · Boîte de réception…) ; « Plus » est une
  page `/plus` (`MorePage` : le compte, Gérant avec chiffre d'affaires, « Sur Plazo · Fiche / Tarifs », équipe, contrats, puis Mon compte,
  Notifications, Plateforme et « Se déconnecter »), onglet actif aussi sur les pages du gérant, Mon compte et Notifications. Le menu
  est décrit une seule fois dans `components/nav-items.ts` (`NAV`, `isInItem`, `flatPages`), lu par le rail, la barre et « Plus ». Les
  pilules « Jour · Prévisionnel » du Planning sont cachées sur téléphone. L'ordinateur garde le rail. Tests `AdminLayout.test.tsx`,
  `MorePage.test.tsx`.
  **Messages en évidence (13/11/2026, « mets les messages sur le menu en bas », « plus en évidence sur le web »)** : « Messages »
  (`/reservations/whatsapp`, `reservations:status`, chauffeur compris) devient une entrée à part du rail, sous Tableau de bord, avec le
  nombre de non lus (`NavItem.counter`), et n'est plus une page de Réservations (`NavItem.exclude`) ; sur téléphone, un onglet à lui entre
  Réservations et Parking (`ownTab`, `tab-messages`, sans pilules) ; **renommée « Messages » (14/11/2026, « Renomme Messages WhatsApp en Messages »)** : titre de la page et entrée de Plus, web et Plazo Pro, dans les neuf langues ; sur ordinateur, un bouton « Messages » dans la barre haute à côté de
  la cloche (`header-messages`, citron avec le nombre quand il y a des non lus). **Plazo Pro aussi (14/11/2026, « toujours pas de message
  sur la barre menu »)** : onglet « Messages » (`ptab-messages`, `ProWhatsappInboxRoute` enfant de la coquille, chemin `/pro/messages`) entre
  Réservations et Parking pour l'accueil et le gérant, après Planning pour le chauffeur ; le nombre de non lus sur l'icône
  (`MessagesTabIcon`) ; le voiturier, qui a déjà cinq onglets, le garde dans Plus.
  **Menu du web, direction A, et photo de profil (30/10/2026, « Réorganise le menu sur le web. Pouvoir mettre sa photo »,
  maquettes https://claude.ai/artifact/8XWAMJ28UwJFmvFBxuv66i)** : le rail de l'espace pro (`AdminLayout.tsx`, 236 px) a quatre
  groupes par usage, Aujourd'hui (Tableau de bord, Planning › Jour · Prévisionnel, Navettes), Réservations (Toutes, Boîte de
  réception, Services à faire, SMS de la veille, Importer un fichier), Parking (Occupation, Plan, Planning des places, Réglages) et
  Gérant (Chiffre d'affaires, Sur Plazo › Fiche · Tarifs, Équipe, Contrats signés, Mon contrat Plazo) ; une entrée à pages se
  déplie (ouverte tant qu'une de ses pages est affichée, chevron pour l'ouvrir à la main), chaque page selon les droits du rôle ;
  compteurs ambre « Boîte de réception 3 », « Services à faire 2 » (total sur l'entrée repliée) par `GET /internal/nav/counts`
  `{ inbox, extras }` (`reservations:view`, `inbox` nul sans `reservations:manage`, relu chaque minute) ; sur téléphone, les
  entrées en rangée et les pages du groupe courant en seconde rangée (`nav-subrow`). Le compte est en bas du rail
  (`AccountMenu` : photo, nom, rôle ; menu Mon compte · Changer ma photo · Plateforme pour son administrateur · Se déconnecter ;
  sur téléphone la photo seule en haut) ; la barre haute ne garde que le parking, « Changer de vue » et « Masquer le CA ».
  **Photo** : `Staff.photoKey` / `photoUpdatedAt` (migration `staff_photo` ; `photoKey` jamais servi, `toPublicStaff`) dans le
  magasin Blob privé des photos ; `POST /internal/staff/me/photo` (octets bruts JPEG, PNG ou WebP, 2 Mo, `RawBodyMiddleware`,
  `STAFF_PHOTO_PATH` ; remplace la précédente ; 400 `photo` required · too_large · not_an_image), `DELETE …/me/photo`
  (`RefuseInViewAs` : refusées en consultation et en démo ; tracées `staff.photo_set` / `staff.photo_removed`),
  `GET /internal/staff/:id/photo` (équipe du loueur, `Cache-Control: private`, 404 `photo_not_found`) ; effacée quand le membre
  quitte le parking ou supprime son compte (`detachMember`) et avec le loueur ; `StaffPhotoService`. Web : carte « Ma photo » en
  tête de Mon compte (`PhotoCard`, `#photo` : choisir, cadrer dans un rond en glissant et en zoomant, envoyée en carré JPEG de
  512 px ; « Retirer » ; lecture seule en démo), `Avatar` (photo lue avec la session et gardée par sa date, sinon initiales sur une
  pastille) dans le menu et la page Équipe. Visible de l'équipe seulement (pas du voyageur). **Plazo Pro (30/10/2026, « ajoute la photo
  dans Plazo Pro »)** : carte « Ma photo » en tête de Mon compte (`StaffPhotoCard`, `StaffAvatar` : photo ou initiales, « Prendre une
  photo » avec l'appareil, « Choisir une photo » / « Changer ma photo » dans la galerie, réduite à 1 024 px en JPEG par `image_picker`,
  « Retirer » ; lecture seule en démo), `StaffPhotoDataSource` par Dio sans freezed (date lue sur `GET /internal/staff/me`, photo
  gardée en mémoire par sa date), l'étape `photo` de « Bien démarrer » y mène ; textes iOS de l'appareil photo et de la galerie mis à
  jour ; **page Équipe (30/10/2026, « ajoute les photos dans la page Équipe de Plazo Pro »)** : chaque membre avec sa photo ou ses
  initiales (`StaffAvatar` de 36 px, estompé pour un membre désactivé, `member-avatar-<id>` ; `TeamMemberModel.photoUpdatedAt`, déjà
  servi par `GET /internal/staff`). Tests
  `staff-photo.test.ts`, `AdminLayout.test.tsx`, `PhotoCard.test.tsx`, `staff_photo_test.dart`.
  **Menu par rôle et « Bien démarrer » (26/10/2026, « réorganise le menu par rôle, gérant, chauffeur, accueil, ajoute un tutoriel
  pour bien démarrer avec Plazo Pro », choix « M-A + W-A + T-A + T-B » des maquettes https://claude.ai/artifact/6rWrzpDZ712eQCaRRCRwbs)** :
  **M-A** Plus de Plazo Pro en blocs : « Mon poste du jour » (poste, véhicule du jour pour un chauffeur, « Bien démarrer »),
  « Gérant » (chiffre d'affaires, équipe, plan, véhicules de navette, réglages ; selon les droits du rôle), puis un bloc par
  poste que le membre peut tenir (« Chauffeur » : Navette ; « Accueil » : Réservations ; « Voiturier » : Planning des places ;
  `staff.allowedPosts`, sinon `coveredPosts(role)` de `core/helpers/roles.dart`, le miroir de `allowedPosts` du serveur) et
  « Compte » (notifications, tutoriels, mon compte, déconnexion) ; mêmes clés `pmore-*`, plus `pmore-start` et
  `pmore-reservations` ; test `pro_more_menu_test.dart`. **W-A** rail de l'espace pro web en trois sections « Exploitation »
  (Tableau de bord, Planning, Navettes, Réservations, Parking), « Gérant » (Chiffre d'affaires, Sur Plazo, Équipe, Mon contrat,
  Contrats) et « Compte » (Mon compte, Plateforme) : `NavItem.section` dans `AdminLayout.tsx`, en-tête visible dès `lg`, une
  section sans lien pour le rôle n'apparaît pas ; test `AdminLayout.test.tsx`. **T-A** `GET /internal/getting-started`
  (`GettingStartedService`, `reservations:view` ; rien d'enregistré) rend `{ post, steps[{ key, done, detail }], done, total }`
  pour le poste du jour (`effectivePost`) : gérant `parking` (adresse et places : files, plan ou capacité déclarée), `bookings`
  (un mail de comparateur reçu ou une réservation importée), `team` (2 membres actifs, demandes en attente dans le détail),
  `shuttles` (un véhicule en service, rendez-vous du retour), `listing` (grille et fiche, statut), `contract` (PDF en vigueur,
  sinon « Le modèle Plazo pour l'instant »), `sms` (ligne `reminder_settings`) ; chauffeur `post`, `vehicle`, `notifications`
  (un appareil), `tracking` (suivi non coupé) ; voiturier `post`, `plan`, `keys` (clés laissées ou crochet notés une fois),
  `notifications` ; accueil `post`, `reservations` (une saisie par l'équipe), `inbox`, `notifications` ; **et pour tous, en
  dernier, `photo` (30/10/2026, « ajoute la demande de photo dans les étapes de Bien démarrer ») : cochée dès que le membre a sa
  photo (`photoUpdatedAt`), lien web `/mon-compte#photo`, Mon compte dans Plazo Pro** ; test
  `getting-started.test.ts`. Web : **dans le rail de gauche** (même jour, « les étapes bien démarrer doivent être sur la nav
  bar de gauche » : la carte du tableau de bord est retirée) : sous les sections, bloc `GettingStartedNav` « BIEN DÉMARRER ·
  N / 7 étapes » avec sa barre, une ligne par étape (coche verte ou cercle, titre, détail en info-bulle) qui mène à la page de
  réglage, repliable d'un clic (gardé dans le navigateur `plazo:getting-started-hidden`), absent quand tout est fait ; écran
  large seulement (`lg`). **Pop-up de bienvenue (27/10/2026, « mets en avant le Bien démarrer : une pop-up à la première
  connexion »)** : `GettingStartedWelcome` (même fichier) s'ouvre la première fois qu'un membre ouvre l'espace pro sur ce navigateur
  tant que des étapes restent (« Bienvenue, Joanny ! », avancement, les trois prochaines étapes, « Commencer : <étape> » vers sa page,
  « Plus tard », Échap ou clic hors de la boîte) ; vu une fois par membre et par navigateur (`plazo:getting-started-welcome`, ids séparés
  par des virgules), jamais en démo ni en consultation. Plazo Pro : carte `GettingStartedCard` sous le chiffre
  d'affaires du tableau de bord (avancement et les deux prochaines étapes, `features/pro_start/`, `GettingStartedDataSource` par
  Dio sans freezed) et page `/pro/bien-demarrer` (`ProGettingStartedPage`, aussi Plus › « Bien démarrer ») : chaque étape cochée
  mène à l'écran de l'app qui la règle, ou dit « À régler sur l'espace pro web » (mails, fiche, contrat, SMS). **T-B** visite guidée
  `pro.start` (`Tutorials.proStart`, carrousel de six écrans : parking · réservations et comparateurs · équipe et code du jour ·
  navettes · tarifs, fiche et contrat · SMS et notifications ; textes `tutorials.pro_start.*`), ouverte par « Voir la visite
  guidée » de la page et listée dans Plus › Tutoriels pour chaque poste, après le carrousel du poste ; test
  `getting_started_test.dart`.
  Voir `mobile/README.md`.

- **Contrat Plazo ↔ loueur (20/10/2026, « Pouvoir stocker le contrat à faire signer », « Signé dans Plazo » puis choix 2a « bandeau
  puis page Mon contrat » des maquettes https://claude.ai/artifact/LJq6ptLmA4hcPf3YUamUgt)** : la plateforme dépose un PDF par loueur
  (Plateforme › Loueurs, colonne « Contrat » : pastille « À signer · v2 » / « Signé · v1 », carte `OperatorContractPanel` avec « Voir le
  PDF », « Remplacer », « Retirer » (non signé seulement), « Renvoyer l'e-mail », historique avec PDF signé et preuve, dépôt d'un nouveau
  PDF avec titre facultatif ; `?contrat=<id>` ouvre la carte) ; un nouveau dépôt remplace la version en attente (`superseded`), une
  version signée reste. Les gérants actifs reçoivent un e-mail et voient le bandeau ambre `ContractBanner` (« Votre contrat Plazo est
  prêt à signer. » · « Le lire et le signer ») jusqu'à la signature, sans blocage ; page `/pro/mon-contrat` (`ContractPage`, menu « Mon
  contrat », `parking:manage`) : aperçu du PDF, nom complet tapé (deux mots au moins), case « Lu et approuvé », confirmation, puis la
  preuve (nom, mention, date et heure de Paris, IP, empreintes SHA-256 du contrat déposé et du PDF signé, « Télécharger le PDF signé »,
  « Télécharger la preuve de signature ») et les versions précédentes. Jamais signé en consultation (403 `view_as_cannot_sign`, lecture
  permise). Serveur : table `partner_contracts` (migration `partner_contract` : version par loueur, `status` pending · signed · superseded,
  une seule version en attente par loueur (index partiel), CHECK des preuves), `domain/partner-contract.ts` (`checkPdf` : 4 Mo au plus,
  limite de Vercel, ni chiffré ni illisible ; `checkSignature` ; `buildSignedPdf` avec `pdf-lib` : le PDF d'origine intact plus une page
  « Signature électronique », et la preuve = cette page seule avec l'empreinte du PDF signé), `PartnerContractService` (empreinte du PDF
  relue avant la signature, signature sous condition `status = pending`, e-mails au signataire et aux administrateurs de la plateforme,
  traces `partner_contract.uploaded|reminded|removed|signed`), routes `/internal/platform/operators/:id/contracts…` (dépôt en octets
  bruts `application/pdf`, `?fileName=&title=`, `RawBodyMiddleware`) et `/internal/contract…` ; PDF dans le magasin Blob privé des
  photos (`PhotoStorageService`), effacés avec le loueur ; `contract` dans la liste des loueurs. Politique de confidentialité, section 10.
  Valeur de preuve d'une signature simple : à confirmer avec le juriste en même temps que les CGU.
  **Deux contrats écrits par Plazo, choix C « Un parcours, deux signatures » (17/11/2026, « Il faut un contrat pour publier des
  annonces et un contrat d'utilisation de Plazo Pro », maquettes https://claude.ai/artifact/MS2ghFCD1L4fj9wkmS7YSB, « Je les rédige »,
  « Rien ne bloque »)** : « Conditions d'utilisation de Plazo Pro » (`pro_terms` : 17 articles, formule et prix, facturation, fin,
  messages aux voyageurs, lecture des mails par Claude, signature électronique simple, données du loueur, responsabilité plafonnée
  à 12 mois, annexe article 28 du RGPD avec les sous-traitants ultérieurs) et « Contrat de diffusion des annonces » (`listing` :
  fiche, prix et places, mandat d'encaissement par Stripe, commission sur le total payé, reversements selon `payoutSchedule`,
  annulations, services, engagements du loueur, classement « P2B » 2019/1150, préavis de 30 jours, réclamations), rédigés d'après
  le fonctionnement réel et remplis avec les chiffres du loueur (`domain/plazo-agreements.ts` : `agreementDocument`, `textSha256`,
  `buildAgreementPdf` ; raison sociale, adresse, SIRET de « Informations de facturation », commission `commissionBps` sinon
  `PLATFORM_COMMISSION_BPS` sinon 15 %, `Operator.proPlan` / `proPlanYearly`), **projets à faire relire par un juriste** ;
  `AGREEMENT_VERSIONS` : changer la date avec le texte fait signer de nouveau. **Export de fin de contrat payant (01/12/2026, « rend ça payant », 150 € HT, effacement gratuit)** : article 11 des conditions (`EXPORT_FEE_LABEL`) : les exports de l'espace pro restent compris pendant le contrat ; à la fin, l'export complet demandé dans les 30 jours coûte un forfait de 150 € HT, facturé à la remise ; sans demande, effacement sans frais ; annexe RGPD « au choix du Loueur » ; `pro_terms` passe à la version 2026-12-01 (les gérants signent de nouveau). **Inviter à signer, choix B (01/12/2026, « pouvoir inviter à signer un contrat », « le contrat plazo pro », « E-mail », « Bouton + rappel tout seul »)** : Plateforme › loueur › Contrat, sous les deux contrats (`OperatorAgreementsCard`, montré tant qu'un contrat attend) : « Inviter à signer par e-mail » puis « Renvoyer l'invitation » (`agreements-invite-button`) et la case « Relancer seul dans 7 jours si rien n'est signé » (cochée d'office), « Invitation envoyée le … à N gérants · Relance prévue le … / Relancé le … » ; `POST /internal/platform/operators/:id/agreements/invite { remind? }` (`PlazoAgreementService.invite`, `PlatformAdminMiddleware` ; mail `agreementsToSignEmail` de `account-messages.ts` aux gérants actifs, la liste des contrats à signer et « Lire et signer mes contrats » vers « Mon contrat » ; 409 `nothing_to_sign` · `no_manager` · `email_unavailable`, 502 `email_failed`, 400 `remind` invalid ; tracé `plazo_agreement.invited`) ; `Operator.agreementsInvitedAt/InvitedTo/ReminderAt/RemindedAt` (migration `agreements_invite`) ; `GET …/agreements` de la plateforme rend `invite` ; le rappel part une fois par le passage de 15 minutes (`remind-tomorrow` › `agreements`, `remindDue`, réservé avant l'envoi), seulement si un contrat attend encore. Tests `plazo-agreements.test.ts`, `OperatorAgreementsCard.test.tsx`. **Date de début, choix A « Une date pour les deux » (02/12/2026, « mettre une date de début au contrat », « La plateforme »)** : bloc « Début du contrat » de la carte (À la signature · Le [date], « Enregistrer », `agreements-start`) → `PUT /internal/platform/operators/:id/agreements/start { startOn: AAAA-MM-JJ | null }` (`PlazoAgreementService.setStart`, `PlatformAdminMiddleware`, 400 `startOn` invalid hors 2026 à 2030, tracé `operator.agreements_start_set`) ; `Operator.agreementsStartOn` (migration `agreements_start`, CHECK) ; les deux contrats ajoutent « Le contrat prend effet le 1er janvier 2027. » en tête de leur article Durée (`startParagraph`, `frenchDay`, `isStartDay`), rien sans date (textes inchangés) ; `startOn` des vues ; ligne « Pas encore signé · début le … ». Un contrat déjà signé garde son texte. Table `plazo_agreements` (migration `plazo_agreements` :
  texte signé mot pour mot, son SHA-256, signataire, IP, navigateur, PDF signé et preuve en base, unique par loueur, genre et
  version) ; `PlazoAgreementService`. Routes : `GET /internal/agreements` (gérants : les deux textes, `signed`, `history`,
  `sellsOnPlazo` = une fiche envoyée ou en ligne, `toSign` = les conditions, et le contrat de diffusion une fois la fiche envoyée,
  `canSign`), `POST /internal/agreements/sign` `{ signerName, kinds, read: { kind: textSha256 } }` (un nom, une case par contrat ;
  `RefuseInViewAs` ; 409 `text_changed` quand un chiffre a changé pendant la lecture, `already_signed`), `GET …/preview/:kind`,
  `GET …/:id/file?kind=signed|proof` ; plateforme `GET /internal/platform/operators/:id/agreements`, `PUT …/pro-plan`
  `{ plan, yearly }`, aperçu et fichiers ; tracés `plazo_agreement.signed`, `operator.pro_plan_set`. Un chiffre changé après la
  signature ne la redemande pas (le texte signé reste). Web : en tête de « Mon contrat », `AgreementsFlow` (deux cartes, puis
  « Les lire et les signer » : étapes Plazo Pro · Diffusion des annonces (« Je ne vends pas sur Plazo pour l'instant ») · Signature,
  texte lisible et « Télécharger le PDF »), le PDF déposé à la main devient « Contrat particulier » ; bandeau « Vos 2 contrats Plazo
  sont prêts à signer » (rien n'est bloqué) ; Plateforme › loueur › Contrat : `OperatorAgreementsCard` (formule et annuel, état et
  PDF des deux contrats) ; « À traiter » : `contract_missing` = conditions pas signées. Politique de confidentialité (section 10).
  Plazo Pro n'a pas ces écrans. Tests `plazo-agreements.test.ts`, `AgreementsFlow.test.tsx`.
  **Les formules dans « Mon contrat » (13/11/2026, « integre le à plazo pro dans l'onglet "Mon contrat plazo" », d'après la proposition
  https://claude.ai/artifact/TNSUm4LKb4piLVdhwM1EEW)** : sous le contrat, section `PlazoPlans` (`components/contract/PlazoPlans.tsx`,
  `lib/pro-plans.ts`, textes `plansFr` de `fr.ts`) : bascule Mensuel · Annuel −10 %, cartes Essentiel 149 € · Opérations 299 €
  (recommandée) · Complet 399 € HT par mois depuis le 17/11/2026 (149 / 299 / 399 € depuis le 17/11/2026 ; annuel arrondi à l'euro : 134 / 269 / 359 €), « Choisir cette formule » (vers « Abonnement » depuis le 17/11/2026 ; avant, par e-mail à
  `supportEmail`, objet « Formule … · <parking> »), calcul « Ce que Plazo vous fait gagner » (réservations par mois × minutes de
  saisie + appels par jour × 30 × 2 min, au coût horaire choisi, moins la formule : `savings`), fiche sur Plazo à 15 % par
  réservation payée, « Inclus partout ». Web seulement, rien n'est souscrit en ligne ; les offres de lancement (mois offert, mise
  en route offerte, prix garanti) attendent la validation de Joanny. Tests `pro-plans.test.ts`, `ContractPage.test.tsx`.

- **Abonnement Plazo Pro payé par Stripe, direction B « Tout dans Plazo » (17/11/2026, « Branche stripe pour le paiement des
  abonnements plazo pro », maquettes https://claude.ai/artifact/Ub8zXo9PRcrLy4wfZioQGK, « B avec la mise en route » ; pris par
  défaut, à confirmer : le gérant choisit, pas d'essai, carte et SEPA, bandeau seul en cas d'impayé, TVA 20 % en plus du HT)** :
  Gérant › « Abonnement » (`/pro/abonnement`, `SubscriptionPage`, `parking:manage`) : état (formule, pastille Actif · Paiement en
  retard · Paiement à terminer · Résilié, prix HT et TTC, prochain prélèvement, moyen), Mensuel · Annuel −10 %, trois formules
  (« Choisir » / « Passer à »), récapitulatif du premier paiement (formule, **mise en route 290 € HT une fois**, TVA, total, « Puis
  chaque mois ») et le **Payment Element de Stripe dans la page** (`components/subscription/StripeForm.tsx`, `@stripe/stripe-js`
  10.2.1, carte ou IBAN, 3D Secure, retour par `return_url` relu au chargement), changement de formule avec l'aperçu du prorata,
  « Changer de moyen de paiement » (SetupIntent), factures (PDF de Stripe), « Résilier… » à la fin de la période payée et « Garder
  mon abonnement » ; bandeau rouge et « Mettre à jour le moyen de paiement » quand un prélèvement échoue (rien n'est bloqué) ;
  « Choisir cette formule » de « Mon contrat » mène à `/abonnement?formule=…&annuel=1`. Serveur : table `pro_subscriptions`
  (migration `pro_subscriptions` : un par loueur, client et abonnement Stripe du mode des clés `live`, état copié, `setupFeeIncluded`
  / `setupFeePaidAt`, moyen résumé sans nom) ; `domain/pro-subscription.ts` (`planPriceCents` : les prix de `PRO_PLANS`, 149 / 299 / 399 € HT, à l'année 12 ×
  le prix annuel arrondi ; `SETUP_FEE_CENTS`, `chargedNow` : plus cher ou autre rythme = facturé au prorata tout de suite, moins cher =
  au prochain prélèvement) ; `ProSubscriptionService` : prix trouvés par clé, le montant compris (`plazo_pro_<formule>_<monthly|yearly>_<centimes>`,
  `plazo_pro_setup_29000` : un nouveau prix fait un nouveau prix Stripe) ou créés au premier abonnement avec la TVA (taux exclusif `metadata.plazo = vat20`) ; abonnement créé
  `default_incomplete` avec la mise en route en `add_invoice_items` tant qu'elle n'a jamais été payée, `confirmation_secret` du premier
  avis ; webhook `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed` (`PaymentService.handleWebhook`) et `sync` ; un
  abonnement en cours pose `Operator.proPlan` / `proPlanYearly` (le contrat d'utilisation le nomme). Routes (`parking:manage`, écritures
  `RefuseInViewAs` 403 `view_as_payments`) : `GET|POST /internal/subscription`, `POST …/sync`, `GET …/preview`, `POST …/change`,
  `POST …/payment-method` et `…/confirm`, `GET …/invoices`, `POST …/cancel|resume` ; 409 `subscriptions_unavailable` sans clés,
  `test_operator` (démo ou « … (tests) » sous clés réelles), `already_subscribed`, `no_subscription`, `same_plan`, `payment_failed`,
  `setup_not_confirmed` ; tracés `subscription.*`. Réglages Stripe à faire : README (évènements du webhook, SEPA, relances). Pas encore :
  la vue des abonnements dans la Plateforme, les options de la page Tarifs (SMS, page de réservation), Plazo Pro. Tests
  `pro-subscription.test.ts`, `SubscriptionPage.test.tsx`.
- **Prix convenu avec un parking, direction A « Prix négocié » (24/11/2026, « appliquer un tarif au plan mensuel d'un parking »,
  mise en route « réglable aussi »)** : Plateforme › loueur › Paiements, carte « Abonnement Plazo Pro » (`OperatorProPriceCard`) :
  formule, grille, « Prix convenu » en € HT par mois (**au mois seulement**, 24/11/2026, « pas de tarif annuel quand c'est un tarif convenu » : `monthlyOnly` de `GET /internal/subscription`, ni bascule Annuel sur Abonnement et « Mon contrat », 400 `yearly` `agreed_monthly` à l'abonnement, l'aperçu et au changement ; un abonnement annuel de la formule passe au mois, au prorata, quand le prix est posé), mise en route Grille (290 €) · Offerte · Autre montant, « À partir de »
  Maintenant (au prorata) · Prochain prélèvement quand un abonnement tourne, « Appliquer », « Revenir à la grille ».
  `Operator.proAgreedPlan` / `proAgreedMonthlyCents` (1 € à 10 000 €) / `proAgreedSetupFeeCents` (0 = offerte ; migration
  `pro_agreed_price`, CHECK) ; `domain/pro-subscription.ts` : `AgreedPrice`, `readAgreedPrice`, `planPriceCents(plan, yearly,
  agreed)`, `setupFeeCentsOf`, clé Stripe du montant
  (`plazo_pro_<formule>_<monthly|yearly>_<centimes>`, `setupLookupKey`, prix créé à la première fois par `priceId`) ;
  `GET|PUT /internal/platform/operators/:id/pro-price` (`PlatformAdminMiddleware` ; `{ plan, monthlyCents | null,
  setupFeeCents | null, when: now | renewal }`, 400 par champ, 502 `stripe_failed`, tracé `operator.pro_price_set`) : un
  abonnement de cette formule passe au nouveau prix (`always_invoice` ou `none`), celui d'une autre formule garde le sien ;
  l'abonnement du gérant, l'aperçu et le changement de formule prennent le prix convenu. Gérant › Abonnement : « Tarif convenu
  avec Plazo (grille 299,00 € HT / mois) » sur la formule et l'abonnement, « Mise en route offerte par Plazo ». Les conditions
  d'utilisation disent « prix convenu avec Plazo au lieu du prix de la grille » ; « Mon contrat » (`PlazoPlans`, prop `agreed` lue sur `GET /internal/subscription`) montre aussi le prix convenu sur sa formule, « Tarif convenu avec Plazo (grille 299 €) », et le calcul l'utilise (24/11/2026, « le prix doit se mettre à jour côté loueur »). Tests `pro-subscription.test.ts`,
  `OperatorProPriceCard.test.tsx`, `SubscriptionPage.test.tsx`.
- **Facturation cachée à un loueur (24/11/2026, « cache la partie facturation pour gopark60000 », choix « Interrupteur par loueur »)** :
  case « Cacher la facturation » de la carte « Abonnement Plazo Pro » (Plateforme › loueur › Paiements, `pro-billing-hidden`) →
  `PUT /internal/platform/operators/:id/pro-billing { hidden }` (`PlatformAdminMiddleware`, 400 `hidden`, tracé
  `operator.pro_billing_hidden`) ; `Operator.proBillingHidden` (migration `pro_billing_hidden`, qui la pose pour gopark60000 : adresse
  de réception ou e-mail d'un membre `gopark60000@…`) ; `/staff/me` › `proBillingHidden` : ni l'entrée « Abonnement » du menu
  (`NavItem.billing`) ni sa page (renvoi au tableau de bord), ni les formules de « Mon contrat » ; `GET /internal/subscription` ›
  `hidden`, s'abonner ou changer de formule 409 `billing_hidden` ; rien n'est résilié. Tests `pro-subscription.test.ts`,
  `OperatorProPriceCard.test.tsx`, `ContractPage.test.tsx`.
- **Flyer pour les voyageurs, direction C (17/11/2026, « Dans chaque flyer on peut rajouter le logo et nom du parking et
  permettre à chacun de générer son flyer », maquettes https://claude.ai/artifact/D5zLBnEXAFDoGSA64bEHbN, « C avec ce message
  "Partez léger, revenez sans attendre." », « QR vers la page du parking »)** : Gérant › Sur Plazo › « Flyer »
  (`/pro/plazo/flyer`, `FlyerPage`, onglet « Mon flyer » de `PlazoTabs`, `parking:manage`) : logo du parking (celui de Parking ›
  Réglages, sinon ses initiales sur une tuile vert foncé, `initialsOf`), nom imprimé (titre de la fiche, 40 caractères),
  téléphone de la fiche à cocher, QR code vers la page du parking sur plazo.fr une fois la fiche en ligne, sinon vers « Ma
  réservation » avec un avertissement (`flyerQrUrl`) ; aperçu = le PDF lui-même dessiné par pdf.js (300 ms après un changement) ;
  « Télécharger le PDF (A4) » et « Format A5 (2 par page) » (deux flyers sur un A4 paysage, trait de coupe). Le PDF est fait
  dans le navigateur (`lib/flyer.ts`, `buildFlyerPdf` : `pdf-lib` et `qrcode` chargés avec la page, polices standard Helvetica et
  Times italique, caractères hors WinAnsi sans accent ou retirés, `printable` ; badges des stores lus sur le site
  `/badges/*.png`, sinon en mots) ; rien n'est enregistré côté serveur. Tests `flyer.test.ts`, `FlyerPage.test.tsx`. Pas encore :
  Plazo Pro.
- **Synchronisation en direct entre l'espace pro web et Plazo Pro (02/11/2026, « les actions doivent être synchroniser entre
  l'espace admin et l'application », choix « Statut d'une réservation, Clés / place / file, Navette, Tout, en direct »)** :
  `GET /internal/sync` (`LiveSyncService`, `reservations:view`, `no-store`) rend `{ version }`, qui change à chaque écriture du
  loueur (dernière ligne d'`audit_logs`, dernier `reservations.updatedAt` : imports, mails et flux de test compris ; index
  `[operatorId, updatedAt]`, migration `live_sync_index`). **Web** : `useLiveSync` (`lib/live-sync.ts`, monté dans `AdminLayout`)
  le lit toutes les 5 s quand l'onglet est visible et, quand il bouge, relit toutes les requêtes React Query affichées
  (`invalidateQueries`). **Plazo Pro** : `LiveSync` (`shared/live_sync/live_sync.dart`, singleton du localisateur) le lit toutes
  les 5 s tant qu'un écran écoute et que l'app est au premier plan ; `LiveSyncListener` relit le tableau de bord
  (`ProDashboardPolled`), le planning du jour (`ProTodayPolled`), la Navette (`ShuttlePolled`, `LiveShuttlesPolled`),
  l'Occupation (`ProOccupationRefreshed`), la liste des réservations (`ProReservationsSynced` : sans roue ni perte des pages) et la
  fiche (`ProReservationSynced` : sans roue, jamais pendant une action), les Services à faire et les courses du Terminal ;
  `LiveSync.enabled` coupé dans les tests (`setUpLocalizedTests`). Tests `live-sync.test.ts`, `live-sync.test.tsx`,
  `live_sync_test.dart`.

- **Notifications : cloche, navigateur et « Mes notifications » (02/11/2026, « Mets en place les notifs », choix « les quatre » puis
  « C'est bon, go » sur les maquettes https://claude.ai/artifact/4cuK17SNEJq2m3qLWqNXnU)** : dix événements (`domain/staff-notifications.ts` :
  `booking_new`, `booking_change`, `inbox` « Mail à vérifier » (nouveau, envoyé par `InboundEmailService.receiveItem` quand un mail reçu
  reste « À traiter »), `extra`, `arrival`, `return`, `shuttle`, `valet`, `team`, `platform`) et trois canaux (téléphone OneSignal, navigateur
  Web Push, cloche) ; `channelsOf` : réglages d'office par rôle (`BROWSER`, `BELL`), le téléphone des événements qui ont une colonne
  (arrivées, retours, navettes, Plazo, nouvelles réservations = `bookingNotify`) reste cette colonne, les autres changements de la
  personne dans `Staff.notificationChannels` (JSON) ; `inbox` seulement avec `reservations:manage`, `team` avec `team:manage`.
  `PushService.notifyStaff` lit l'équipe une fois et envoie au téléphone (règle d'audience d'avant ∧ réglage), à la cloche et aux
  navigateurs (`StaffNotificationService.deliver`) ; `phoneOnly` pour le récapitulatif horaire (la cloche a eu chaque réservation) ;
  `event` pour un service commandé ; messages de la plateforme aussi dans la cloche (`bellPlatform`). Tables `staff_notifications`
  (cloche, 30 jours, purge de nuit `bellPurged`) et `staff_web_push_subscriptions` (migration `staff_notifications`). Routes
  `GET /internal/notifications` (`?filter=bookings|shuttle|team`, `?before=`, 40 par page, `unread`), `…/count`, `POST …/read`
  `{ ids? }`, `GET|PUT …/channels`, `POST …/browsers` et `…/browsers/remove`, `POST …/test` (cloche, navigateurs, téléphones ;
  `RefuseInViewAs`). **Web** : cloche de la barre haute (et de la rangée du téléphone) avec le nombre de non lues relu toutes les
  30 s (`NotificationBell`, `BellList` : filtres, jours, « Tout marquer lu », un clic ouvre la cible), page `/pro/notifications`,
  carte « Mes notifications » de Mon compte (`NotificationChannelsCard`, `#notifications` : tableau Téléphone · Navigateur ·
  Cloche, « Activer sur ce navigateur » par `lib/web-push.ts` et le service worker `admin/public/sw.js`, mes appareils, test).
  **Plazo Pro** : cloche dans la barre des onglets (`BellButton`, `BrandAppBar(pro: true)` d'une page racine ; `BellButton.enabled`
  coupé dans les tests), page `/pro/cloche` (`ProBellPage`), section « Où arrive chaque notification » de Plus › Notifications
  (`ChannelsSection` : téléphone et cloche, test) ; `BellDataSource` par Dio sans freezed. **Navigateur : clés VAPID créées par Plazo
  (03/11/2026, « Fais le »)** : sans `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` sur Vercel (qui l'emportent quand elles sont posées),
  le serveur crée sa propre paire au premier besoin et la garde dans `web_push_keys` (ligne `default`, migration `web_push_keys`,
  jamais changée ensuite ; `StaffNotificationService.webPushKeys`, lue une fois par instance, deux instances lisent la même ligne) ;
  `VAPID_SUBJECT` facultatif (`mailto:contact@plazo.fr`) ; `WEB_PUSH=off` coupe les notifications du navigateur (colonne grisée,
  `POST …/browsers` 409 `web_push_unavailable`). Tests `staff-notifications.test.ts`, `NotificationBell.test.tsx`, `NotificationChannelsCard.test.tsx`,
  `bell_test.dart`.
  **Nettoyer la cloche, choix C (15/11/2026, « pouvoir nettoyer les notifications »)** : `POST /internal/notifications/clear`
  `{ ids }` · `{ read: true }` · `{ all: true }` (les siennes seulement, 400 `ids` sans portée, → `{ cleared, unread }`,
  `StaffNotificationService.clear`) ; web : croix sur chaque notification (au survol dès `lg`, toujours sur téléphone ;
  `bell-clear-<id>`) et menu « ⋯ » (`bell-menu`) avec « Effacer les lues » et « Tout effacer… » confirmé (`BellList`) ; Plazo Pro :
  glisser une ligne vers la gauche (« Effacer », la ligne revient si le serveur refuse) et le même menu en tête (`ProBellPage`,
  `BellDataSource.clear`), textes dans les neuf langues.

- **Logo du parking, direction B (02/11/2026, « pouvoir personnaliser Plazo avec l'icône du parking », choix « Plazo Pro (équipe) »
  puis « B » des maquettes https://claude.ai/artifact/U5yH8L745Z13325mqadks1)** : `Operator.logoKey` / `logoUpdatedAt` (migration
  `operator_logo` ; `logoKey` jamais servi) dans le magasin Blob privé des photos ; `POST /internal/operator/logo` (octets bruts PNG,
  JPEG ou WebP, 2 Mo, `RawBodyMiddleware`, `OPERATOR_LOGO_PATH` ; gérants `parking:manage`, `RefuseInDemo`, permis en consultation ;
  400 `logo` required · too_large · not_an_image ; tracé `operator.logo_set`), `DELETE …` (`operator.logo_removed`),
  `GET /internal/operator/logo?v=` (toute l'équipe, `Cache-Control: private`, 404 `logo_not_found`) ; `OperatorLogoService`, effacé avec
  le loueur ; `operatorLogoUpdatedAt` dans `/staff/me` (loueur consulté compris). Jamais montré aux voyageurs ; l'icône de l'app sur
  l'écran d'accueil ne change pas (Apple et Google ne le permettent pas). Web : `ParkingLogo` après le panneau Plazo Pro, derrière un
  filet, en haut du rail, et devant le nom du parking dans la barre haute ; carte « Logo du parking » en tête de Parking › Réglages
  (`ParkingLogoCard` : ajouter, changer, retirer, glisser une image ; SVG accepté et dessiné en carré PNG de 512 px par le navigateur,
  `squareLogo` ; aperçu de la barre ; lecture seule en démo) ; la synchro en direct ne relit pas les images (`NOT_SYNCED` de
  `live-sync.ts`). Plazo Pro : `BrandAppBar(pro: true)` sans titre montre le panneau, un filet et le logo (`_ProSign`,
  `shared/widgets/parking_logo.dart`, `OperatorLogoDataSource` par Dio, gardé en mémoire par sa date, `StaffModel.operatorLogoUpdatedAt`,
  `ProAuthLogoChanged`) ; section « Logo du parking » en tête de Plus › Réglages du parking (`ParkingLogoSection` : galerie, réduite à
  512 px, retirer, aperçu). Tests `operator-logo.test.ts`, `ParkingLogoCard.test.tsx`, `parking_logo_test.dart`.

## Langues (13/11/2026, « traduit en anglais, allemand, espagnol, portugais et quelques grandes langues des pays de l'Est »)

Choix de Joanny : tout est traduit (site, app Plazo, pro.plazo.fr, espace pro et Plazo Pro) en anglais, allemand, espagnol,
portugais, polonais, roumain, russe et ukrainien ; site et pro.plazo.fr avec une adresse par langue (`/en/…`, le français à la
racine), pastille « 🌐 FR ▾ » dans l'en-tête et liste en pied de page ; espace pro et Plazo Pro : langue du navigateur ou du
téléphone, et une ligne « Langue » dans Mon compte gardée sur le compte ; textes légaux traduits avec « la version française
fait foi ». **Fait : les deux apps** : `assets/l10n/<fr-FR|en-GB|de-DE|es-ES|pt-PT|pl-PL|ro-RO|ru-RU|uk-UA>.json` (les clés
du français, pluriels `few`/`many` ajoutés en polonais, roumain, russe, ukrainien ; test `l10n_test.dart`), langue du téléphone
(`supportedAppLocales` de `bootstrap.dart`, `CFBundleLocalizations` de l'Info.plist), dates et montants dans la langue
(`appLocale`, `withTime` de `formatters.dart`, « €12.50 » en anglais, noms de jours de `stay.dart`). Le français reste la
référence : un nouveau texte s'ajoute dans les neuf fichiers. **Fait aussi : le site voyageurs (13/11/2026)** : toutes les pages
sous `app/[lang]/` (layout racine), le français à la racine (`proxy.ts` sert `/contact` depuis `/fr/contact`, renvoie `/fr/…` en 308
vers l'adresse sans préfixe et passe la langue aux actions serveur dans l'en-tête `x-plazo-locale`), les autres sous `/en`, `/de`…
(`lib/i18n/locales.ts` : `LOCALES`, `localizedPath`, `splitLocale`) ; textes : `lib/fr-dict.ts` (le français, référence, type
`Dict`, avec `dates`, `money`, `units` propres à chaque langue) et `lib/i18n/dicts/<code>.ts` (même forme, test `locales.test.ts`) ;
`fr` de `lib/fr.ts` lit la langue en cours partout (`lib/i18n/runtime.ts` : composants serveur par `React.cache` posé par
`enterLocale` en tête de chaque layout, page et `generateMetadata` ; navigateur : une langue par document, `LocaleProvider` ;
rendu serveur des composants client : contexte lu par `use`) ; une constante de module passe par `lazy(() => fr.x)` ; liens par
`@/components/Link` (préfixe la langue, jamais `/pro` ni `/api`), `lp()` pour un `redirect` ou un `<a>` ; le navigateur ne
télécharge que sa langue (morceau à part) ; dates et prix à la main par langue (« €1,234.56 », « 1.234,56 € ») ; cookie de la
clé d'une réservation limité à l'adresse dans la langue du lien ; `hreflang` (`alternatesFor` de `seo.ts`, plan du site), `<html
lang>`, `og:locale` ; pastille « 🌐 EN ▾ » de l'en-tête et liste des langues en pied de page (`LanguagePicker`). Pas encore traduits
sur le site : les guides (le guide de la page Lyon et ses questions sont cachés, les trois pages de guide renvoient au français),
les textes légaux (affichés en français), pro.plazo.fr et `/loueurs` (renvoyés au français). **Reste** : réglage « Langue » de
Plazo Pro, textes iOS des autorisations, guides, textes légaux, pro.plazo.fr, espace pro, mails, SMS et pushs (en français).

## Sécurité (12/11/2026, « blinde la sécurité de l'app pour éviter les intrusions »)

Audit en trois volets (connexion et cloisonnement des loueurs, routes publiques et webhooks, navigateur et déploiement) ; corrigé :
pièces jointes WhatsApp servies avec leur type seulement pour photo, son, vidéo ou PDF (`safeMediaType`, sinon téléchargement
`application/octet-stream`, `nosniff`, CSP `sandbox`) et jamais ouvertes en `blob:` dans l'espace pro sinon (`isViewableMedia`) ;
un membre dont l'e-mail est dans `PLATFORM_ADMIN_EMAILS` n'est changé (droits, désactivation, mot de passe) que par lui-même ou un
administrateur vérifié (403 `platform_admin_protected`, `StaffService.protectPlatformAdmin`) ; un jeton de rafraîchissement est
réservé avant la nouvelle paire (deux appels simultanés : un seul passe) ; le lien court reconnu par l'adresse seulement
(`match: 'device'`) ne rend plus ni la clé ni le prénom (`needsContact`), l'app Plazo demande l'e-mail ou le téléphone de la
réservation et passe par `POST /public/bookings/lookup` ; la passerelle SMS privée n'appelle qu'un nom de domaine public en https
(`domain/public-url.ts`, `isPublicHttpsUrl`, à l'enregistrement et à chaque appel, `redirect: 'error'`) ; `Permissions-Policy` du site
`geolocation=(self)` (« Prévenir de mon arrivée » était bloqué). **Reste à décider** : les annulations et modifications appliquées
d'après le seul texte d'un mail (ParkVia, Onepark, Allopark) peuvent être imitées par qui connaît l'adresse de réception du parking ;
piste : exiger une signature DKIM du comparateur avant d'appliquer, sinon « À traiter ».

**Deuxième passe (13/11/2026, « Refais une passe sur la sécurité »)**, trois relectures (messagerie WhatsApp, routes de l'équipe,
routes publiques et site) ; corrigé : le fil « Écrire au parking » de l'app Plazo ne montre plus que les messages de l'app de cette
réservation, les réponses de l'équipe et ce que Plazo lui a envoyé, plus le trafic WhatsApp du numéro (un numéro de réservation est
tapé par qui réserve : réserver avec le numéro d'un autre donnait sa conversation avec le parking), et un message de l'app ouvre
toujours la conversation `app:<réservation>`, jamais celle du numéro (`travellerThread`, `travellerWrite`) ; le lien de la réservation
(lien court `/a/…`, `?cle=`) est masqué dans ce que la boîte montre à l'équipe des messages envoyés par Plazo (`maskBookingLinks`,
« [lien de la réservation] » : le chauffeur, qui lit la boîte, ne peut plus ouvrir la réservation comme le voyageur) ; « Écrire au
client » limité à 30 messages par 15 min et par membre (`staffMessageLimiter`) ; `PUT /internal/parkings/:id/files` n'accepte que
les ids des files du parking (un id d'un autre loueur renommait sa file) ; « Rédiger avec Claude » et « Proposer les zones avec
Claude » refusés dans la démo et limités à 20 par heure et par loueur (`aiLimiter`) ; le journal des accès cache les secrets portés
par une adresse (code du lien court, chemin du webhook de la passerelle SMS, jetons de désinscription et de démo, `cle=`,
`hub.verify_token` ; `domain/log-url.ts`) ; le jeton de vérification de Meta est comparé à temps constant ; la passerelle SMS privée
n'est appelée que si son nom résout vers des adresses publiques (`resolvesToPublic`). Tests `security-pass.test.ts`,
`whatsapp-inbox.test.ts`, `files.test.ts`. **Reste à décider** : la signature DKIM des comparateurs (ci-dessus) ; des limites de
débit partagées entre les instances de Vercel (aujourd'hui par instance) ; le chauffeur et le voiturier peuvent refuser un service
payé en ligne (remboursement Stripe) et ajouter un supplément de n'importe quel montant.

**Troisième passe (15/11/2026, « Essaie de hacker Plazo pour trouver des vulnérabilités et corrige »)**, trois relectures (SMS et
WhatsApp, routes publiques, droits de l'équipe) ; corrigé : **envois SMS facturés** (n'importe qui pouvait inscrire un faux parking,
choisir « Plazo envoie pour moi » et boucler sur « M'envoyer un test » vers un numéro surtaxé) : un SMS à l'étranger ne part plus que
vers l'Europe, l'outre-mer français et le Maghreb (`SMS_COUNTRY_CODES` de `domain/phone.ts`, préfixes sans ambiguïté ; plus d'Amérique
du Nord ni du reste du monde), et par parking et par 24 h au plus 20 tests et 150 SMS en tout par le Brevo de Plazo
(`OPERATOR_BREVO_SMS_PER_DAY`, `OPERATOR_BREVO_TESTS_PER_DAY`, `operatorBrevoBudgetLeft`), plus 10 tests par 15 min et par membre
(`testSendLimiter` : `/internal/sms/test`, `/internal/whatsapp/test`, `…/reminders/test`) ; **notifications du navigateur** : une
adresse d'abonnement n'est acceptée que chez les services des navigateurs (`isPushServiceEndpoint` : Google, Mozilla, Apple, Windows ;
le serveur y poste des messages signés : plus d'appels vers un hôte choisi), 5 navigateurs au plus par membre, jamais celui d'un
collègue (409 `browser_taken`), 20 par 15 min (`pushLimiter`) ; **« Écrire au parking »** fermé à une réservation non payée (gratuite à
créer) ou annulée (409 `messages_closed`), et pas de demande de facture sur une réservation non payée ; le numéro WhatsApp partagé de
Plazo n'est jamais celui d'un parking (409 `number_shared`) ; un SMS reçu rejoint la conversation du numéro entier, plus de ses 9
derniers chiffres ; `SMS_DAILY_LIMIT` vide vaut 300, plus 0 (qui bloquait toutes les confirmations par Brevo ; la production ne la pose
pas). Test `security-pass-3.test.ts`, `sms.test.ts`, `staff-notifications.test.ts`. **Reste à décider** : la correspondance du lien
court « par l'adresse » rend encore la référence, le parking et les dates (même Wi-Fi d'aéroport) ; l'adresse secrète du webhook de
l'appli SMS ne change pas quand l'identifiant change ; tout SMS reçu par le téléphone d'envoi est lu par l'équipe (chauffeurs compris) ;
deux codes de signature presque simultanés peuvent partir pour une même réservation.

**SMS aux numéros étrangers (14/11/2026, « Envoie le sms même si le numéro est étranger »)** : `smsRecipient` (`domain/phone.ts`) accepte un numéro étranger écrit avec son indicatif (+32 470…, 0044 7911…), 8 à 15 chiffres, jamais un indicatif partagé, satellite ou surtaxé (`NON_COUNTRY_CODES` : +800, +808, +870, +878, +881 à +883, +888, +979, +991) ; un fixe français et un numéro sans indicatif qui n'est pas un mobile français restent sans SMS (« Numéro hors France » ne reste que pour les indicatifs refusés). Tests `booking-domain.test.ts`, `reminders.test.ts`, `sms.test.ts`.

**Rien ne part du parking de test (13/11/2026, « pas d'envoi sur le parkin de test »)** : comme la démo des prospects, le loueur
de test de la plateforme (« … (tests) », `isTestOperatorName`) n'envoie rien à ses voyageurs : ni SMS, ni WhatsApp (`sendTravellerSms`,
`sendSmsOnly` → `skipped`), ni code de signature, ni mail de réservation (confirmation, veille, clôture, annulation : `isSilentBooking`
dans `NotificationService.sendEmail`), ni copie du contrat signé ; « Écrire au client » n'y propose pas WhatsApp. `isSilentOperator` de
`services/demo-guard.ts` (gardé par instance). L'équipe y travaille comme avant ; les pushs de l'app restent (téléphones qui ont ouvert
la réservation). **Les tests partent (14/11/2026, « Je ne reçois plus les sms »)** : « M'envoyer un test » (`test`, `reminder_test`) part au
téléphone du membre sur le parking de test (`SmsService.silentFor`) ; la démo des prospects n'envoie toujours rien. **Le code de signature aussi
(15/11/2026, « La demande de code ne fonctionne pas »)** : il part par Brevo sur le parking de test (`sendSignatureCode` ne se tait que pour la
démo des prospects ; les réservations fictives du flux continu ont des numéros 06 39 98 que `smsRecipient` refuse), et un code qui ne part
pas est un 409 `sms_failed` (plus un 502 dont Cloudflare remplaçait le corps). Test `sms.test.ts`.

## Performances (15/11/2026, « Fait un test de charge pour améliorer les performances »)

Test de charge en local (jamais en production) : base `plazo_load` avec les loueurs de démo et 50 000 réservations fictives d'un
parking (80 par jour sur 18 mois et 3 mois à venir), 150 000 lignes d'historique et 33 000 mails ; `autocannon`, 10 connexions,
pool Prisma de 10. Corrigé : **`domain/time.ts`** garde un `Intl.DateTimeFormat` par genre et par fuseau (`formatter`) au lieu
d'en construire un à chaque conversion d'heure (`localDate`, `localDateTime`, `parseInstant` : des milliers par requête) ;
**`CapacityService.nights`** ne lit plus que les séjours qui touchent la fenêtre (filtre sur `arrivalAt` / `returnAt` UTC, deux
jours de marge pour tout fuseau, servi par les index `(parkingId, arrivalAt)` et `(parkingId, returnAt)`) au lieu de toutes les
réservations du parking contre chaque nuit, et **`parkedNights`** écarte les séjours finis plus de deux jours avant la fenêtre
(sauf voitures sur place et réservations attendues) ; les deux en CTE `MATERIALIZED`, sur une série d'entiers
`generate_series(0, n)` (`spanDays`) : avec une série de dates, Postgres comptait 1 000 jours, jugeait la jointure coûteuse et
passait 400 ms à la compiler (JIT). Mêmes chiffres qu'avant (0 écart sur 205 nuits, deux calculs, trois fenêtres). Bug trouvé en chemin : Plateforme › Applications
comptait les installations et les réservations de l'app par jour avec `"createdAt" AT TIME ZONE 'Europe/Paris'`, qui lit une heure
UTC comme une heure de Paris (entre minuit et 1 h, les installations du jour manquaient) : `AT TIME ZONE 'UTC'` d'abord, comme partout. Mesures, une
requête puis 10 en parallèle : prévisionnel 1,5 s → 0,1 s (0,8 → 30 req/s), planning du jour 0,57 → 0,04 s (5 → 50 req/s), tableau
de bord 0,88 → 0,17 s (3 → 12 req/s), résumé du chiffre d'affaires 1 s → 0,1 s (bloqué → 20 req/s). **Tableau de bord (16/11/2026, « Ok »)** :
`DashboardService.get` lance ensemble tout ce qui ne dépend que du parking (`sideReads` : non venus, retours bloqués, mails,
demandes d'équipe, services, factures demandées, sans prix) à côté du planning du jour, au lieu de 40 requêtes en file ; les
voitures sur place ne lisent plus que les colonnes montrées (`select`, 591 voitures sur un parking chargé) ; migration
`dashboard_indexes` : `(parkingId, departureScheduledAt)` et `(parkingId, flightEstimatedAt)` pour la prévision des navettes
(ses `OR` lisaient tout le parking), `(operatorId, createdAt)` pour le dernier import, et deux index partiels écrits à la main
(`reservations_no_price_idx`, `reservations_invoice_requested_idx`) ; aucune requête au-dessus de 9 ms (30 avant) ; un appel
0,18 → 0,07 s, sous charge 9,5 → 18 req/s. **Reste à voir** : le planning renvoie la ligne entière de chaque réservation (~3 Ko,
465 Ko pour un jour chargé) ; la prévision des navettes (~60 ms) ; la recherche par nom lit toute la table du loueur (~0,2 s à
50 000 réservations, un index trigramme `pg_trgm` la servirait).

## Personnel

- Chaque membre a un **prénom et un nom** (06/10/2026 : `Staff.firstName/lastName`, `name` = « Prénom Nom » calculé par le serveur,
  `domain/staff-name.ts`) : création d'un membre, inscription du gérant et invitation par la plateforme en deux champs ; les pushs
  et la remarque de remise utilisent le prénom.
- **Tous les utilisateurs ont un prénom et un nom (09/10/2026)** : le voyageur aussi (`Reservation.customerFirstName/LastName`,
  `customerName` = « Prénom Nom » recalculé par le serveur à chaque écriture, migration `reservation_customer_first_last_name` qui découpe
  les anciens noms au premier espace ; `domain/customer-name.ts`) : champs « Prénom » et « Nom » sur le site, l'app et la saisie pro
  (`customerFirstName` / `customerLastName`, 60 caractères ; un ancien `customerName` seul est encore accepté et découpé, et une ancienne
  app qui renvoie le même nom garde le découpage), importateurs Onepark et Allopark et lecture par Claude séparés, salutations, `{prénom}`
  `{nom}` du SMS de la veille et « C. Martin » d'après les champs, anonymisation « Client » / « anonymisé ». Personnel : noms nettoyés avant
  contrôle (un nom fait d'espaces est refusé), invitation qui exige prénom et nom du gérant, `PATCH /internal/staff/me` (« Votre nom » de
  Mon compte, web et app) et prénom / nom dans `PATCH /internal/staff/:id` (« Modifier le nom » d'Équipe), gérant démo « Gérant Démo ».
- **Dernière activité (14/11/2026, « l'heure de dernière connexion doit être l'heure de dernière activité »)** : `Staff.lastActiveAt`
  (migration `staff_last_active`, reprise de `lastLoginAt`), écrit par la stratégie JWT (`touchActivity` de `config/passport.ts`) à
  chaque requête avec une session, au plus toutes les 5 minutes, jamais en consultation ; page Équipe (web) et Équipe de Plazo Pro :
  « Dernière activité » (`lastActiveAt`, sinon `lastLoginAt`), dans les neuf langues. Test `staff-activity.test.ts`.
- **Invitation d'un membre (26/10/2026, « Nawfel et Pascal n'ont pas reçu le mail afin de créer leur compte »)** : jusque-là, créer un
  membre n'envoyait rien (le gérant choisissait le mot de passe et devait le transmettre). Désormais `StaffService.create` envoie à
  chaque membre créé (web ou Plazo Pro) le mail `teamInvitationEmail` (`account-messages.ts` : « Bienvenue dans l'équipe de … »,
  « <gérant> vous a ajouté … en tant que chauffeur de navette », bouton « Choisir mon mot de passe » vers `/pro/invitation#<jeton>`,
  jeton `invitation` de 7 jours à usage unique comme celui du gérant invité, badges des stores) ; le mot de passe provisoire tapé par
  le gérant marche en attendant ; un mail qui ne part pas ne fait pas échouer la création (`invitation { emailSent }` dans la
  réponse de `POST /internal/staff`, toast « Compte créé. Un e-mail l'invite… » ou « … l'e-mail d'invitation n'a pas pu partir »),
  tracé `staff.invited` ; `POST /internal/staff/:id/invite` et bouton « Renvoyer l'invitation » dans Équipe (membre actif seulement,
  400 `staff_inactive` ; un nouveau lien annule le précédent). **Permis au super admin en consultation (26/10/2026, « en super
  admin je veux pouvoir renvoyer les mails d'invitation »)** : la seule écriture d'équipe qui passe en consultation (`RefuseInDemo`
  à la place de `RefuseInViewAsOutsidePlatformAccount` : la démo reste refusée), tracée `view_as.write` ; le mail dit alors
  « Plazo vous a ajouté… » au lieu du nom de l'administrateur ; page Équipe en lecture seule : le bouton reste sur chaque membre
  actif, avec la phrase « Vous pouvez seulement renvoyer l'invitation… ». **Deux étapes (26/10/2026, « le mail doit permettre
  d'installer plazo pro, définir son mot de passe » ; Brevo avait livré les cinq mails du matin, mais la page envoyait un chauffeur
  vers « Ma fiche », page de gérant)** : le mail numérote « 1. Choisissez votre mot de passe » (bouton) puis « 2. Installez
  l'application Plazo Pro … et connectez-vous avec cette adresse » (badges des stores) ; `POST /internal/auth/invitation` rend aussi
  `role` et `stores { playStoreUrl, appStoreUrl }` ; `AcceptInvitationPage` : un membre qui n'est pas gérant lit « Ensuite, vous
  installerez l'application… » sous l'intro, puis, le mot de passe enregistré, « Votre mot de passe est enregistré » avec les badges
  (Google Play relié, App Store grisé avec la note d'Apple tant que `PLAZO_PRO_APP_STORE_URL` manque ; images `/badges/*` servies par
  le site) et « Continuer sur le web » ; un gérant va toujours sur « Ma fiche ». Tests `staff.test.ts`, `TeamPage.test.tsx`,
  `AcceptInvitationPage.test.tsx`. Plazo Pro n'a pas encore le bouton « Renvoyer ». **Mise en forme (26/10/2026, « mets en forme le
  mail plazo »)** : les deux étapes sont deux cartes teintées numérotées (`stepCard` de `account-messages.ts` : disque citron avec le
  numéro, titre vert foncé, texte, puis le bouton ou les badges).
- **Suivi des invitations, Plateforme › Invitations (15/11/2026, « traquer les ouvertures de mail d'invitation, par qui, sur quel
  support, s'ils téléchargent l'app », choix « Plateforme » et ouverture « approx. »)** : table `invitation_trackings` (migration
  `invitation_tracking`, une ligne par mail envoyé, `kind` operator · team, purgée 13 mois après, `invitationTrackingsPurged`) ;
  `InvitationTrackingService.start` avant l'envoi (gérant invité par `AccountService.sendInvitation`, membre par
  `StaffService.sendInvitation`) : image invisible `GET /public/invitations/:clé/open.gif` (`withOpenPixel`, ouverture approximative :
  Apple Mail et Gmail chargent les images eux-mêmes, `mail_proxy`), badges des stores et démo par `GET /public/invitations/:clé/go/play|app_store|demo`
  (302 vers une adresse fixe, jamais une adresse du lien) ; clé = id + HMAC de `SECRET_KEY` (`domain/invitation-tracking.ts`,
  `trackingKey`), cachée du journal des accès ; le lien du mot de passe n'est pas réécrit (son secret reste dans le fragment) : son
  clic est noté quand la page d'invitation appelle `POST /internal/auth/invitation` ; mot de passe choisi à l'acceptation ; première
  connexion (mot de passe, Apple, Google) dans Plazo Pro (`X-Plazo-Client: pro-ios | pro-android` envoyé par l'app, `_clientHeader` de
  `external_locator.dart` ; une ancienne version = « App » par son User-Agent Dart) ou sur le web, dans les 60 jours ; appareil d'après le
  navigateur (`deviceOf` : iPhone, iPad, Android, ordinateur), sans adresse IP. `GET /internal/platform/invitations?view=all|not_opened|not_clicked|no_app`
  (`PlatformAdminMiddleware`) : la dernière invitation de chaque personne, `sends`, chaque étape. Web : page `/pro/plateforme/invitations`
  (`InvitationsPage`, groupe Pilotage) : une ligne par personne, Envoyé · Ouvert (approx.) · Lien (appareil, store, démo) · Mot de passe ·
  Plazo Pro (iPhone / Android, ou Web). « A installé l'app » = s'est connecté dans Plazo Pro : les stores ne disent pas qui télécharge.
  **Renvoyer une invitation (17/11/2026, « pouvoir reenvoyer une invitation »)** : bouton « Renvoyer » sous l'envoi de chaque ligne
  (`ResendButton`, `invitation-resend-<id>`) → `POST /internal/platform/invitations/:staffId/resend` (`PlatformService.resendStaffInvitation`) :
  un nouveau lien (le précédent ne marche plus) et le même mail que la première fois, d'après la dernière invitation suivie (gérant
  invité par Plazo : `AccountService.sendInvitation`, tracé `operator.invitation_resent` ; membre : `StaffService.inviteAsPlatform`,
  « Plazo vous a ajouté… », tracé `staff.invitation_resent`) ; 409 `staff_inactive` (désactivé, parti, supprimé), `already_accepted`
  (gérant qui a déjà son mot de passe : bouton caché), 404 `not_found`.
  Politique de confidentialité (section 10). Tests `invitation-tracking.test.ts`, `InvitationsPage.test.tsx`.
- **Rejoindre un parking avec Apple / Google et le code du jour (13/10/2026, « dans plazopro je peux me connecter avec icloud puis je
  rejoins un parking avec un code à 10 chiffres et lettres lié au parking et qui change tous les jours » ; maquettes validées
  https://claude.ai/artifact/PehnSk6Tq34iPELj9LDWtB, champ variante A)** : dans Plazo Pro, « Continuer avec Apple » sur iPhone et
  « Continuer avec Google » sur Android (l'e-mail et le mot de passe restent pour tous ; **22/10/2026, « ajoute la connexion
  google »** : Google aussi sur iPhone, `GOOGLE_IOS_CLIENT_ID` de Codemagic qui ajoute le schéma d'URL inversé, et sur l'espace pro
  web : bouton de Google (Google Identity Services, `lib/google-identity.ts`, `GoogleSignInButton`) sous « ou » de la connexion et
  carte « Connexion » de Mon compte (`SignInMethodsCard` : lier Google, délier Apple ou Google), client Web donné par
  `GET /internal/auth/providers` › `googleClientId` ; un compte Google relié à aucun membre est renvoyé vers Plazo Pro et sa session
  d'accueil fermée ; origine `https://www.plazo.fr` à déclarer dans le client Web de Google Cloud),
  puis le **code du jour** du loueur : 10 caractères Crockford (`domain/join-code.ts` : HMAC de `SECRET_KEY` sur loueur + jour local du
  premier parking, affiché `XXXXX-XXXXX`, O lu 0, I et L lus 1, U refusé), **qui change seul à minuit** (ni bouton ni interrupteur) ;
  le code crée une **demande** que **un gérant accepte** (rôle Accueil, Chauffeur ou Voiturier, préréglé sur le poste demandé, jamais
  Gérant) ou refuse ; une demande sans réponse expire après 7 jours ; un loueur suspendu, archivé ou de démo refuse tout code
  (`accepting` faux). Serveur : tables `staff_identities` (Apple / Google, `staffId` nul tant que la personne n'a pas rejoint),
  `identity_tokens` (session d'accueil, JWT `type: onboarding`, refusée par toutes les routes du personnel), `staff_join_requests`,
  `join_attempts` (essais comptés par compte et par adresse, jamais le code tapé), `used_identity_tokens` (une preuve Apple ou Google
  ne sert qu'une fois) ; `Staff.passwordSetAt/leftAt/deletedAt` (migration `staff_identities_join_requests`) ; routes publiques
  `GET /internal/auth/providers`, `POST /internal/auth/apple|google` (→ `signed_in` ou `onboarding`), `/internal/auth/onboarding*`
  (état, `join`, `session`, annuler, se déconnecter, supprimer l'identité), gérants `GET /internal/staff/join-code`,
  `GET /internal/staff/join-requests`, `POST …/join-requests/:id/accept|refuse` (consultation : comme les autres écritures d'équipe),
  soi-même `POST|DELETE /internal/staff/me/identities/…`, `POST /internal/staff/me/leave` (« Quitter ce parking », 409 `last_manager`)
  et `DELETE /internal/staff/me` (« Supprimer mon compte » : anonymisation « Compte supprimé », confirmée par le mot de passe, Apple ou
  Google ; avec Apple, le code d'autorisation est échangé puis **révoqué** chez Apple, règle 5.1.1(v)) ; limites : 5 codes faux en
  15 min et 20 par jour par compte, 30 par heure par adresse, 3 demandes par jour par compte ; push « Demande pour rejoindre
  l'équipe » aux gérants (audience `team`), alerte `join_request` du tableau de bord ; purge de nuit (demandes expirées, essais à
  7 jours, tentatives de connexion à 30 jours, identités jamais liées à 30 jours) ; variables `APPLE_TEAM_ID`, `APPLE_CLIENT_IDS`,
  `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY` (Apple proposé seulement avec la clé), `GOOGLE_CLIENT_IDS`. Web : cartes « Code du
  jour » (« Copier le code », « Copier un message prêt à envoyer ») et « Demandes en attente » (« Accepter… » avec le rôle, « Refuser »)
  dans Équipe, pastilles E-mail / Apple / Google des membres, ligne « À traiter » du tableau de bord. App : `/pro/rejoindre` (code,
  prénom et nom, « Je suis », attente relue toutes les 10 s, refus et expiration), carte du code et demandes dans Équipe, bloc
  « Connexion » de Mon compte (lier / délier Apple ou Google, quitter, supprimer). Site : page `/suppression-compte` et politique de
  confidentialité. Build : `--dart-define=GOOGLE_SERVER_CLIENT_ID` (client « Application Web » du projet Google Cloud) pour Plazo Pro
  Android ; sur iOS, l'étape « Sign in with Apple » de `mobile-release` n'ajoute l'entitlement et `APPLE_SIGN_IN=true` que si le profil
  `plazo_pro_app_store` porte la capacité (sinon Plazo Pro est construit sans le bouton) ; réglages chez Apple, Google et Vercel dans
  `mobile/publier-sur-les-stores.md`.

## Conventions (reprises de LoveNest)

- Serveur : une route `xxx.route.ts` (classe `Routes`, JSDoc Swagger) → un contrôleur
  (`catchAsync`, `http-status`) → un service typedi qui porte les règles et les contrôles d'accès.
  Erreurs : `HttpException(status, message, code)` ; le corps d'erreur est `{ message, code?, fields? }`,
  et les clients traduisent `code` et `fields` en français.
- Toute donnée est filtrée par `operatorId` du personnel connecté (multi-opérateurs dès le départ).
- Prisma : ids `cuid()`, champs camelCase, tables snake_case au pluriel (`@@map`), PostGIS en
  `Unsupported("geometry(...)")` lu et écrit en SQL brut ; les contraintes CHECK s'ajoutent à la main
  dans la migration.
- Espace pro : `src/lib/api.ts` (`adminApi`), `AuthContext`, pages `XxxPage.tsx`, composants shadcn
  dans `components/ui`, textes dans `src/lib/fr.ts`.
  **Plus d'alerte native (07/10/2026)** : jamais `window.confirm` / `window.alert` ; une question se pose avec
  `useConfirm()` (`components/ui/confirm-context.ts`, promesse de booléen, options `title`, `confirmLabel`,
  `destructive`), servie par `ConfirmProvider` (`components/ui/confirm.tsx`) monté dans `App.tsx` autour de l'espace pro ;
  sans fournisseur (test d'un composant seul), repli sur la boîte native.
- Tests serveur : Jest + supertest contre une vraie base de test (`DATABASE_URL_TEST`, nom en `_test`
  obligatoire). Tests espace pro : Vitest + Testing Library.

## Commandes

Dans `backend/` :
- `npm run dev` : serveur de développement (port 3005, API sous `/api`, docs sur `/api/docs`)
- `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`
- `npm run prisma:migrate -- --name xxx` : nouvelle migration ; `npm run prisma:deploy` : appliquer
- `npm run seed:operator -- --operator … --capacity … --name … --email … --password …`

Dans `admin/` :
- `npm run dev` (http://localhost:8080/pro/, relaie `/api` vers le port 3005), `npm test`, `npm run lint`, `npm run build`

Dans `mobile/` (SDK Flutter stable hors du dépôt) :
- `flutter pub get`, `dart run build_runner build` (après un changement de modèle, d'état, de client ou de route)
- `flutter analyze`, `flutter test`
- `flutter run --dart-define=API_BASE_URL=http://localhost:3005/api` (API locale) ; `flutter build web` pour un essai navigateur
- `dart run tool/sync_product.dart` (après un changement de `product.json` ; `--check` en CI)

Dans `email-worker/` :
- `npm ci`, `npm test`, `npm run typecheck` ; `npx wrangler deploy` pour un déploiement à la main

Dans `site/` :
- `npm run dev` (port 3000, `BACKEND_URL` par défaut http://localhost:3005), `npm test`, `npm run lint`,
  `npm run typecheck`, `npm run build`

## Direction visuelle — DÉCIDÉE (1er octobre 2026)

Canevas de référence : https://claude.ai/artifact/6ezoCDyLXFNwhAH5ZWUf4u (rangée « Retenu »).

- **Espace pro (web, `admin/`)** : **direction C-B « Opérations » (choix du 05/10/2026, d'après la maquette 2 de Joanny ;
  remplace la direction B noir et jaune)** : fond gris très clair `#EEF0EE`, cartes blanches arrondies (14 px, `--radius`),
  filets `#E4E6E2`, texte `#1A1D1A`, gris `#6B7280`, **vert citron `#A3E635`** en aplat seulement (boutons, section courante, jour sélectionné, épingles ; texte vert
  foncé `#0F2A14` dessus), **vert foncé `#1E5E2E`** pour tout ce qui est texte, icône ou contour d'accent (classe
  `text-lime-deep` ; dans l'app `AppColors.accent` = vert foncé et `AppColors.action` = citron, décision du 05/10/2026 :
  « pas assez voyant » en citron sur blanc) ; états en pilules teintées
  (vert `#16A34A`, ambre `#D97706`, rouge `#DC2626`, indigo `#4F46E5` sur fonds pâles) ; Inter pour le texte (Archivo Narrow
  disponible en `font-narrow`), JetBrains Mono pour les heures et les chiffres ; **logo pro = panneau vert citron, lettres
  vert foncé** (`brand/logo-horizontal-pro.svg`), et favicon de l'espace pro vert aussi (09/10/2026 : `brand/favicon-pro.svg`,
  servi en `admin/public/favicon-pro.svg` et `apple-touch-icon-pro.png`) ; fond de connexion = grille citron sur le fond clair. Les paragraphes
  suivants décrivent la composition, qui reste celle de la fusion Flotte + Opérations ; leurs mentions de noir et de jaune
  sont caduques.
  Ancienne direction **B « Tableau des vols »** (01/10 → 05/10/2026) — fond noir `#0B0B0C`,
  jaune `#F5C400` pour l'action et les heures, texte `#F3F3F0`, gris `#A8A8A2`, filets `#3A3A38` ;
  Archivo Narrow (capitales pour les titres) + JetBrains Mono (heures, chiffres, vols) ; angles vifs.
  Avec deux emprunts à C : **arrivées et retours en deux colonnes séparées**, et les **plaques**
  dessinées comme une plaque française (bande bleue `#1F3FA6` « F », fond blanc).
  Connexion et inscription web (choix F-A + L-A du 05/10/2026) : la grille « tableau des vols » de l'app Pro en fond
  (`BoardBackdrop`), formulaire dans une carte bordée de jaune ; **logo pro = panneau jaune `#F5C400`, lettres noires**
  (`brand/logo-horizontal-pro.svg`) dans tout l'espace pro web, le panneau orange restant au site voyageurs.
  **Coquille et accueil (fusion « Flotte + Opérations », 05/10/2026)** : rail noir à gauche (icône + libellé par
  section, la courante en jaune ; rangée défilante sur téléphone), barre haute fine (parking, compte) ; page d'accueil
  « Tableau de bord » (`/pro/`, `GET /api/internal/dashboard`) : cinq tuiles (Sur le parking, Arrivées, Retours,
  Navettes, À traiter), bandeau d'état des services (vols, SMS, notifications, paiements, import), liste « À traiter
  maintenant » (urgent → à surveiller → à faire), véhicules sur le parking avec place et clés, carte IGN des navettes en
  direct (`GET /internal/shuttle/live`). **Carte des navettes, direction B « Halo et trajets » (23/10/2026, « sur la carte
  rend la localisation du parking plus visible et fais apparaître la navette », choix « WEB B » des maquettes
  https://claude.ai/artifact/QepufQmAXnWzkBB3buUdvB)** : `LiveShuttlesMap` (tableau de bord et page Navettes) : le parking
  est un disque vert foncé « P » de 52 px à bord citron avec un halo citron qui respire (`.plazo-live-halo`, coupé en
  `prefers-reduced-motion`) et son nom en pilule citron ; chaque navette qui a une position est un rond blanc de 48 px bordé
  de la couleur de son sens, minibus tourné, chevron de cap sur le bord, pilule « Karim · 3 pers. » avec le point vert
  (position récente) ou ambre ; son trajet est tracé en deux morceaux (`lib/live-map.ts`, `tripLines` : parking → navette en
  trait plein, navette → desserte en pointillé, couches GeoJSON MapLibre) ; les dessertes sont des ronds blancs avec leur
  icône (avion, train, épingle) et leur nom, « Terminal 1 dans 7 min » en pilule colorée quand une navette y va
  (`stopEta`) ; **une navette sans position apparaît toujours** : fantôme gris en pointillé à côté du parking, « Nadia ·
  partie à 14:02 · sans position » (`ghosts`). Plazo Pro garde l'ancienne carte pour l'instant. **Carte repliable (27/10/2026,
  « la carte doit être repliable pour que l'on puisse filtrer les voitures et les parcourir »)** : « Replier la carte » sur la carte
  du tableau de bord la réduit à une ligne (titre, « N navettes en route », « Afficher la carte ») et le panneau des véhicules prend
  toute la largeur (`lg:grid-cols-1`) ; choix gardé dans le navigateur `plazo:dashboard-map-collapsed`. **Tuile Paiements (07/10/2026, « les paiements sont centralisés »)** : OK « en ligne, encaissés par Plazo » si
  `services.stripe.online` (clés Stripe de la plateforme + commission, `PaymentService.modeFor`), sinon Off ; le compte Stripe
  du loueur n'y apparaît pas (il ne sert qu'aux reversements, page Reversements), web et app. Le planning passe à `/pro/planning`. **Fiche opérationnelle (C-A, 06/10/2026)** :
  `ReservationQuickCard` (tiroir, `QuickCardProvider` dans `App.tsx`, `useQuickCard().open(id)`) ouverte depuis les lignes du
  planning, les alertes et véhicules du tableau de bord, les tuiles de la page Navettes et « Ouvrir la réservation » de
  l'Occupation : appel / SMS, vols et état, place et clés, voiture, desserte, puis `NextStep` (un bouton « Prochaine étape » :
  Placer → `/parking/occupation?focus=`, Déposer / Récupérer → `/navettes?sens=&reservation=`, Rendre → formulaire clés +
  remarque ; « Autres actions… » pour les autres statuts, servis par `nextStatuses`) ; même `NextStep` sur la fiche complète. Palette de ces maquettes (web et app) : cartes
  arrondies 12 px sur anthracite `#17171B` / `#1D1D22`, filets `#2A2A30`, jaune pour l'action et les épingles, et quatre
  couleurs d'état en badges pleins (vert `#22C55E` atterri / sur place, ambre `#F59E0B` retardé / à surveiller, rouge `#EF4444`
  sans place / urgent, bleu `#60A5FA` retour du jour) ; pilules teintées « OK · À voir · Off » pour les services
  (jetons Tailwind `panel`, `ok`, `warn`, `bad`, `info` ; `AppStatus` et `AppColors.panel*` dans l'app). **Même tableau de bord dans l'app Plazo Pro**
  (05/10/2026) : onglet Aujourd'hui, barre « Tableau de bord · Planning » (feature `pro_dashboard`, `ProDashboardBloc` toutes
  les 30 s, `DashboardView` avec la carte des navettes `LiveShuttlesCard`) ; les onglets Arrivées / Retours du chauffeur
  restent le planning seul.
- **Site Plazo voyageurs (web)** : **direction « Boutique » (choix de Joanny du 11/10/2026, « refaire Plazo pour en plus
  design, plus élégant » ; remplace T-A sur le site seulement)** : un hôtel-boutique plutôt qu'un comparateur. Fond ivoire
  `#F7F3EE`, cartes blanches à filet chaud 1 px `#E7DDD1` et coins de 16 px, ombre réservée à ce qui flotte, Playfair Display
  regular (plus d'italique) pour les titres, petites capitales espacées pour les libellés, pilules d'état douces (sauge, ambre,
  rose), JetBrains Mono pour les heures seulement ; l'orange `#FF6600` ne sert qu'à l'action (boutons pleins, texte blanc gras)
  et au meilleur prix, tout texte orange de moins de 18 px en `accent-dark` ; la sélection est espresso `#2B211B`. Carte IGN
  désaturée et réchauffée par le fond `#EEE8DF` (`MAP_PAINT` de `ResultsMap`), pour que l'orange ne désigne que le moins cher.
  Jetons dans `site/src/app/globals.css` (aucune couleur en dur dans les composants), maquette `boutique.html` du canevas de
  directions. Ce qui suit (T-A et avant) reste pour mémoire.
  Avant Boutique : **aligné sur la direction T-A « Parking » de l'app (05/10/2026)** : fond gris clair
  `#ECECEE` (`--color-ground`), cartes blanches 22 px à ombre douce (utilitaire `card`), en-tête sur le fond (plus de bande
  orange ; logo et liens sombres, « Pour les loueurs » en pilule blanche), pied de page brun foncé, Manrope (`--font-manrope`)
  avec Playfair italique sur les titres, orange `#FF6600` réservé à l'action (`btn-primary` plein) et à une carte par écran.
  Accueil : titre en deux tons « Votre parking à … », carte de recherche blanche, carte IGN du séjour par défaut
  (`api.sharedSearch` dans `AirportView`, `HomeMapPanel` → `HomeMap` sur `ResultsMap`) avec pilules « N parkings disponibles » et distance, carte
  orange du moins cher. **K-A « Carte vivante » (06/10/2026, site et app)** : la carte d'accueil est interactive (glisser, zoomer,
  boutons de zoom ; deux doigts sur téléphone), montre tous les parkings du séjour en pastilles (prix, ou « Complet »), les
  navettes en circulation en marqueurs orange animés (`GET /public/airports/:slug/live`, anonyme : position, sens, véhicule ;
  toutes les 12 s, `useAirportLive` / `SearchLivePolled`) et la pilule « N navettes en circulation » ; toucher une pastille met ce
  parking dans la carte du bas (sur le site depuis Boutique, 11/10/2026 : carte papier blanche, « Le moins cher » et prix orange
  pour le moins cher, pilule rose « Complet à ces dates » s'il n'a pas de place ; la pastille du moins cher est orange à texte
  encre, celle qu'on choisit devient espresso). **I-C « Icône navette » (06/10/2026,
  site, app et pro)** : pictogramme de minibus vu de côté (Material `airport_shuttle`), tourné dans le sens du déplacement (cap
  calculé côté client entre deux positions, `bearing` / `shuttleBearing`), couleur par sens : orange vers le terminal, pêche vers
  l'aéroport, gris sans position (vert foncé / vert / gris dans l'espace pro ; sur le site depuis Boutique : jetons seulement,
  orange `accent` vers le terminal, sauge `ok` vers l'aéroport, gris chaud `soft` sans position, encre quand le minibus illustre
  un titre ; marqueur de carte de 30 px à filet de 2 px et ombre `--shadow-pin`) ; `site/src/lib/shuttle-icon.tsx`,
  `admin/src/lib/shuttle-icon.tsx`, `mobile/lib/src/shared/widgets/shuttle_icon.dart` (`ShuttleIcon`, `ShuttlePin`) ; repris sur
  la carte d'accueil, le bloc Navette, le retour en direct, la carte et les lignes des navettes pro, et sur le site dans les
  puces « 8 min » et la tuile « Navette » de « L'essentiel » (`FactIcon`) ; la pilule « N navettes en circulation » du site
  porte depuis Boutique le point orange du direct au lieu du minibus. Page Ma réservation, véhicule sur place : bloc `ReturnLive` (client, `GET /api/public/bookings/:ref/return`
  toutes les 10 s avec le jeton en en-tête) : anneau de compte à rebours à la seconde, puces Atterrissage · Rendez-vous ·
  Navette, pilule « En direct · il y a N s », âge de la position de la navette, encart sombre « Retrouver ma voiture »
  avec la place du voiturier. **D (06/10/2026) : le site au niveau de l'app le jour J** : bloc `ArrivalBlock` « Prévenir de mon
  arrivée » (`GET/POST /public/bookings/:ref/arrival…` : partage de la position du navigateur avec consentement, « J'arrive dans
  10 / 20 / 30 min », « Je suis au point de rendez-vous » avec position jointe facultative, arrêt), bloc `StayShuttles` « Navette »
  du jour d'arrivée au jour du retour (`GET …/shuttles`, 12 s), et dans `ReturnLive` « J'ai atterri » sans vol suivi
  (`POST …/return/landed`), consignes et photo du point de rendez-vous, itinéraire vers le rendez-vous ; appels du navigateur par
  `lib/booking-client.ts`. Ancienne direction M3 (01/10 → 05/10/2026), pour mémoire : **en-tête orange easyJet `#FF6600`** (T-A, 03/10/2026, à la place du prune),
  bandeau photo sous un voile orange, pied de page orange foncé `#E65C00`, titres en Playfair Display italique,
  Inter pour le texte, accent **orange léger `#FF8A3D`** (V-A, 03/10/2026, à la place du violet), brun foncé
  `#2C1A0E` pour les surfaces sombres, bouton principal en dégradé orange léger → pêche, cartes arrondies (16 px),
  plaques façon C. **Plus aucun violet ni prune.** Maquettes : artboards `Plazo-M3-*` du canevas (couleurs d'origine).
- **App Plazo Pro (Flutter, flavor `pro`)** : les couleurs de l'espace pro web, **direction C-B « Opérations » depuis le
  05/10/2026** : fond `#EEF0EE`, cartes blanches 14 px, vert citron `#A3E635` (texte vert foncé `#0F2A14`), vert foncé
  `#1E5E2E` pour les titres et le « live », états en pastels (`AppStatus`), barre d'app blanche, Archivo Narrow pour les
  titres et JetBrains Mono pour les heures et les chiffres (jusqu'au 05/10/2026 : direction B noir `#0B0B0C` et jaune `#F5C400`). Les couleurs, rayons et polices sont des constantes choisies
  à la compilation selon le flavor (`AppColors`, `AppRadius`, `AppFonts` dans `shared/theme/theme.dart`). Écran de connexion :
  **choix B du 21/10/2026 (« revois la page de connexion de plazo pro », puis « revoi le design sur web aussi », maquettes
  https://claude.ai/artifact/2hNzBfHaph589Vdhjing8h, « Un champ à la fois » ; remplace le choix A du matin, bandeau vert foncé
  et « Bonjour, prêt pour le service ? »)** : écran citron plein avec le nom en citron sur une plaque vert foncé et « PRO »,
  « Le parking, de l'arrivée au retour. », puis une feuille blanche qui demande une chose à la fois (deux points d'étape) :
  « Votre adresse e-mail » et « Continuer » (une adresse sans @ refusée sur place), Apple sur iPhone ou Google sur Android sous
  « ou », lien « Nouveau ? J'ai un code du jour » (feuille qui explique : Apple ou Google, puis le code du jour) ; puis « Votre
  mot de passe », l'adresse avec « Changer d'adresse e-mail », « Se connecter » et le mot de passe perdu. Icônes de la barre
  d'état foncées. Même écran sur l'espace pro web (`LoginPage.tsx` : panneau citron à gauche et panneau blanc de 440 px à
  droite, l'un sous l'autre sur téléphone ; champ d'adresse caché à l'étape 2 pour les gestionnaires de mots de passe ;
  « Inscrire mon parking » et « Essayer la démo » sous le panneau). Rien ne nomme un parking avant la connexion (l'app sert
  plusieurs parkings).
  **Écran de lancement, direction A « Citron » (02/11/2026, « Un splash screen avec plazo pro by Benford Tech », maquettes
  https://claude.ai/artifact/1K4MuXuzpvd3ycDdywawi9)** : Plazo Pro seulement : fond citron, la plaque de la connexion (« Plazo » citron
  sur vert foncé, « PRO » à côté) au centre et « by Benford Tech » en bas (nom et société de `product.json`) ; images rendues par
  `brand/app/tools/splash_pro.mjs` (Chromium, polices de l'app) : Android (flavor `pro`) `launch_background.xml` jusqu'à Android 11,
  `values-v31` / `values-night-v31` pour l'écran du système à partir d'Android 12 (`splash_icon` dans le rond, `splash_branding` en bas) ;
  iOS `LaunchScreenPro.storyboard` (images `LaunchPro`, `LaunchProBy`), choisi par `LAUNCH_SCREEN_NAME` des configurations `-pro`
  (`UILaunchStoryboardName` = `$(LAUNCH_SCREEN_NAME)`). L'app Plazo garde son lancement.
- **App Plazo voyageur (Flutter)** : **direction T-A « Parking » (choix T-A + F-A du 05/10/2026, d'après la maquette de Joanny)** :
  fond gris clair `#ECECEE`, cartes blanches très arrondies (22 px) à ombre douce, **plus d'en-tête orange** (barre sur le
  fond gris, logo ou titre brun), une seule carte orange `#FF6600` par écran (parking recommandé, bouton d'action), pilules
  flottantes sur la carte, police **Manrope** pour le texte et les chiffres, Playfair italique gardé sur le titre d'accueil et
  les petits mots de l'anneau ; **accent sur le temps réel** : pilule « EN DIRECT · il y a N s » (`LivePill`) partout où
  l'app interroge l'API, anneau de compte à rebours à la seconde (`ReturnRing` : atterrissage, puis navette), écran
  « Retrouver ma voiture » (`/ma-reservation/:ref/ma-voiture`, place et zone du voiturier via `TravellerReturn.spot`,
  position du parking, itinéraire à pied). Accueil Rechercher : salutation, titre, dates et bouton dans une carte blanche,
  carte IGN du séjour avec « N parkings disponibles », distance et navette, carte orange du moins cher
  (`SearchBloc.preview`) ; depuis K-A (06/10/2026) la carte est interactive, chaque parking est une pastille touchable
  (`_ParkingPin`, `SearchParkingSelected`) et les navettes en circulation y bougent (`_ShuttleMarker`, `SearchBloc.live`). **Accueil A + C (05/11/2026, « Il y a mieux à faire », maquettes https://claude.ai/artifact/U2XFGECBeM3epFB8Dz41mM)** : la carte d'accueil est retirée ; en tête, la prochaine réservation gardée sur le téléphone devient la carte orange (`_NextTripHero`, `next-departure` : « Dans 6 jours » / « Demain » / « Aujourd'hui » / « Séjour en cours », parking, dates, « Voir ma réservation ») et la carte de recherche dit alors « Un autre séjour ? » au lieu du titre ; puis les parkings pour les dates (`_Parkings` : « N parkings pour vos dates », « Voir sur la carte » → résultats ouverts sur leur carte, `ResultsRoute(vue: 'carte')`, pilule « N navettes en circulation », les trois premières `ResultCard`, le moins cher d'abord, les complets à la fin) ; le bouton dit « Voir les N parkings ». Test `home_test.dart`. **Photo des cartes plus grande, direction A (14/11/2026, « la photo pas assez visible », maquettes https://claude.ai/artifact/8xSNpCu4LrxWfKzo14rBTu)** : sur chaque carte de résultat (`ResultCard`, pas la carte compacte de la vue carte), la photo passe de 92 à 180 points (`ResultCard.photoHeight`), « Le moins cher », « Navette la plus rapide » et « En direct » restent dessus, plus petits, dans les coins (`ResultBadges.small`, `LiveShuttleTag.small`). L'ancienne direction D reste documentée ci-dessous pour mémoire. **Ma réservation, mix A + C (13/11/2026, « Redesign » puis « Mix A et C », maquettes https://claude.ai/artifact/UeiNVvrQLXcscCkJ7riUPV)** : en tête la carte orange de la prochaine chose à faire (`NextStepHero` de `booking/presentation/widgets/booking_steps.dart` : « Signez votre contrat de stationnement » quand `travellerCanSign`, `next-step-sign`), puis le billet brun façon carte d'embarquement (`BookingCard` : dépôt et retour en grand, « — N jours — », plaque, passagers, vols, référence, `booking-ticket`), le prix, puis la frise du séjour (`BookingStep`, rail et points numérotés, l'étape en cours en orange) : 1 Avant le dépôt (sièges auto, contrat et photos), 2 Le jour du dépôt (prévenir de son arrivée), 3 Pendant le séjour (ma voiture, état des lieux, services, navettes), 4 Le retour (bloc du retour le jour J) ; la facture et les actions dessous ; « Écrire au parking » en bouton flottant qui ouvre la conversation dans une feuille (`booking-write`). Textes `booking.step_*`, `booking.next_*` dans les neuf langues. Test `booking_redesign_test.dart`. **Paiement sur la page, direction B « avec plus de couleur » (13/11/2026, « Je pensais avoir une page au design de plazo pour le paiement », maquettes https://claude.ai/artifact/QVUnYD8UzotKktwMX22H7N)** : l'étape 2 de l'app n'ouvre plus la feuille de Stripe (qui montrait Link, Klarna, Bancontact, Satispay, EPS sous clés réelles) : récapitulatif en billet brun (pilule orange « 8 jours », Dépôt / Retour), total en orange, compte à rebours en pilule ambre, « Comment payer ? » avec le bouton Google Pay ou Apple Pay du téléphone (`PlatformPayButton`, proposé seulement si `isPlatformPaySupported`, Apple Pay avec un Merchant ID), « ou par carte », le champ carte sécurisé de Stripe (`CardField`, cadre vert une fois complet, pastilles CB · VISA · MC), « Payer 136,00 € » grisé tant que la carte n'est pas complète ; `PaymentSheetService.walletSupported` / `cardField` / `walletButton` / `payByCard` (`confirmPayment`, 3D Secure natif) / `payByWallet` (`confirmPlatformPayPaymentIntent`), `PaymentCardChanged`, `PaymentWalletPressed`, `PaymentState.walletAvailable/cardComplete/payingWith` ; la feuille reste pour les services additionnels, le web garde Stripe Checkout. Test `payment_bloc_test.dart`. **Repli sur la fenêtre de Stripe (24/11/2026, « Impossible de payer » : sur un téléphone, rien ne s'affichait sous « Comment payer ? »)** : le bouton du portefeuille et le champ carte sont entre deux sondes de mise en page (`_LayoutProbe` de `payment_page.dart`) ; la première atteinte sans la seconde, la page retire ces deux éléments, dit que le formulaire ne s'affiche pas sur ce téléphone (`payment-fallback`) et « Payer » ouvre la feuille de paiement de Stripe (`PaymentSheetPressed` → `present`) ; sinon un lien « Un souci avec ce formulaire ? Payer autrement » (`payment-other-way`) ouvre la même feuille ; textes dans les neuf langues. Cause du défaut d'affichage non identifiée (pas de journal du téléphone).
  Direction **D « style Thempo »** (jusqu'au 05/10/2026) — **en-tête orange easyJet `#FF6600`** (T-A,
  03/10/2026, à la place du prune), brun foncé `#2C1A0E` pour les textes forts et les surfaces sombres, accent
  **orange léger `#FF8A3D`** (V-A, 03/10/2026, à la place du violet), pêche `#f0a36b` pour le temps fort,
  dégradé orange léger → pêche sur les actions principales, Playfair Display (titres) + Inter, cartes arrondies ; plaques façon C aussi.
  Icônes (choix H-B du 03/10/2026) : icônes pleines arrondies (Material « rounded ») posées sur des
  tuiles au dégradé orange léger → pêche (`IconTile`) ; onglets loupe / billet / « ··· ».
- **Logo (choix E-A du 03/10/2026)** : le panneau de parking, « Plazo » en Inter 800 blanc dans un rectangle
  **orange easyJet `#FF6600`** aux angles arrondis (O-D, 03/10/2026) ; symbole = le panneau réduit au « P » ;
  pour le site et l'espace pro. **L'app mobile
  garde le logo L-B** (P Playfair + avion en papier, mot-symbole italique) pour son icône et son en-tête
  (`brand/app/`) ; depuis le 03/10/2026 (choix O-A + O-B, puis T-A) l'avion est orange easyJet `#FF6600`,
  l'en-tête de l'app affiche le carré blanc avec P et avion orange, et l'icône d'app est orange plein (P blanc,
  avion brun foncé). **Choix B du 11/10/2026 (« sur l'icône écris Plazo en te servant du P »)** : l'icône des deux apps
  écrit le nom à partir du P : le P et son avion gardent leur place, « lazo » en Playfair italique (celui du mot-symbole)
  se niche sous la panse du P sur la même ligne de base (`build_svg.py` : `ICON_P_CAP` 50, `ICON_L_CAP` 16,5, le l doit
  rester sous la panse) ; l'en-tête de l'app garde le symbole (P seul) à côté du mot-symbole ; déclinaisons natives
  (mipmaps et avant-plans adaptatifs Android des deux flavors, jeux `AppIcon` / `AppIcon-pro` iOS, icônes web, copies de
  `mobile/assets/brand`) écrites sans SDK par `brand/app/tools/native_icons.py`, l'équivalent de `flutter_launcher_icons` ;
  les visuels Google Play (`brand/stores/`) reprennent la nouvelle icône. Fichiers et règles dans `brand/README.md`.

## Règles de travail

- **Toujours un design avant le code** pour tout changement d'interface : proposer une ou plusieurs
  directions, attendre le choix de Joanny, puis implémenter (« Design : propose, je tranche et tu
  implémentes », 01/10/2026). Un bug, une traduction ou une route serveur se corrigent directement.
- Livrer par petites étapes utilisables par le client n°1, montrer chaque étape.
- Ne pas ajouter de fonctionnalité hors périmètre sans demande explicite.
- Code et commentaires en anglais, interface et documentation utilisateur en français.
- **Mise en production (08/10/2026)** : la liste « Avant d'ouvrir aux vrais clients » du README est l'état de référence
  (décisions de Joanny, tableaux de bord, ce qui est fait) ; la tenir à jour à chaque point réglé.
- **Auteur des commits (13/11/2026, « Benford Tech doit être l'auteur des commits »)** : avant le premier commit d'une session,
  `git config user.name "Benford Tech"` et `git config user.email` avec l'adresse des commits « Benford Tech » déjà dans
  l'historique (`git log --format='%an <%ae>' | grep "Benford Tech" | head -1`) ; jamais « Claude » en auteur. **Aucune
  mention de Claude (13/11/2026, « Retire la mention by claude »)** : ni ligne `Co-Authored-By`, ni lien de session dans les
  messages de commit, ni « Generated with Claude Code » ni lien de session dans les descriptions de PR.
- **Livraison (07/10/2026)** : une fois le travail vérifié (lint, tests, build) et poussé sur la branche, ouvrir
  automatiquement la PR vers `main` puis la fusionner, sans attendre de demande.
