"""Prints the contract trail of the operator where a team member works (09/12/2026, « va chercher les infos pour Nassim
Hakkar »): the Plazo contracts (terms of use, listing contract) with their signature or not, the last invitation to
sign and its reminder, the PDF contracts uploaded by the platform, and the platform's actions on the operator.

Read only: GET calls signed in with PLAZO_ADMIN_EMAIL / PLAZO_ADMIN_PASSWORD; the session is closed at the end.
Addresses are masked (c•••@domain.fr).
"""
import json
import os
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

API = (os.environ.get("PLAZO_API", "").strip() or "https://www.plazo.fr/api").rstrip("/")
ADMIN_EMAIL = os.environ.get("PLAZO_ADMIN_EMAIL", "").strip()
ADMIN_PASSWORD = os.environ.get("PLAZO_ADMIN_PASSWORD", "")
PERSON = os.environ.get("PERSON", "").strip()
KEEP = ("agreement", "contract", "operator.invit", "staff.invit", "pro_plan", "agreements_start")


def call(method, path, body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(f"{API}{path}", data=data, method=method)
    request.add_header("content-type", "application/json")
    request.add_header("user-agent", "plazo-contract-trail")
    if token:
        request.add_header("authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            text = response.read().decode()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{method} {path.split('?')[0]} → {error.code}") from None


def fold(text):
    text = unicodedata.normalize("NFD", text or "").lower()
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).split())


def mask(email):
    if not email or "@" not in email:
        return email or "-"
    name, domain = email.split("@", 1)
    return f"{name[:1]}•••@{domain}"


def items(payload, *keys):
    if isinstance(payload, list):
        return payload
    for key in keys:
        if isinstance((payload or {}).get(key), list):
            return payload[key]
    return []


def view_as(op, token):
    try:
        session = call("POST", f"/internal/platform/operators/{op['id']}/view-as", {}, token=token) or {}
    except RuntimeError:
        return None
    return ((session.get("access") or {}).get("token")) or None


def traveller_trail(op, token):
    """The bookings in the traveller's name at this operator (read through « Ouvrir son espace »)."""
    consult = view_as(op, token)
    if not consult:
        return 0
    try:
        page = call("GET", f"/internal/reservations?q={urllib.parse.quote(PERSON)}&page=1", token=consult) or {}
        rows = items(page, "data", "reservations", "docs")
        for r in rows:
            rid = r["id"]
            print(f"\n=== Réservation {r.get('reference')} · {op.get('name')} · {r.get('customerName')} · "
                  f"{r.get('channel')} {r.get('channelDetail') or ''} · {r.get('status')} · arrivée {r.get('arrivalAt')} · retour {r.get('returnAt')}")
            paper = call("GET", f"/internal/reservations/{rid}/paperwork", token=consult) or {}
            paper = paper.get("data", paper)
            c = paper.get("contract") or {}
            s = c.get("signed")
            tpl = c.get("template") or {}
            print(f"Contrat de stationnement : {'SIGNÉ le ' + s['signedAt'] + ' par ' + s['signerName'] + ' (' + str(s.get('method')) + ')' if s else 'PAS SIGNÉ'}"
                  f" · modèle {tpl.get('title') or 'Plazo'} v{tpl.get('version') or '-'} · signable en ligne {c.get('travellerCanSign')}"
                  f" · code par SMS possible {c.get('codeAvailable')} · mobile {c.get('phoneMasked')}")
            msgs = call("GET", f"/internal/reservations/{rid}/messages", token=consult) or {}
            print("Messages envoyés au client (30 derniers jours) :")
            for m in items(msgs, "data", "messages"):
                print(f"  · {m.get('at')} · {m.get('kind')} · {m.get('channel')} · {m.get('status')}"
                      f"{' (' + m['statusAt'] + ')' if m.get('statusAt') else ''}")
            sent = call("GET", "/internal/whatsapp/sent", token=consult) or {}
            print("Textes envoyés (lien de la réservation masqué par Plazo) :")
            for m in items(sent, "data", "messages"):
                if ((m.get("reservation") or {}).get("id")) != rid:
                    continue
                print(f"  · {m.get('at') or m.get('createdAt') or m.get('sentAt')} · {m.get('kind')} · {m.get('channel')} · {m.get('status')}")
                print("    " + (m.get("text") or "(texte non gardé)").replace("\n", "\n    "))
            hist = call("GET", f"/internal/reservations/{rid}/history", token=consult) or {}
            print("Historique :")
            for h in items(hist, "data", "entries", "history"):
                who = (h.get("author") or {})
                print(f"  · {h.get('at')} · {h.get('action') or h.get('label')} · {who.get('name') or who.get('kind') or ''}")
        return len(rows)
    except RuntimeError as error:
        print(f"  {op.get('name')} : {error}")
        return 0
    finally:
        try:
            call("POST", "/internal/auth/logout", {}, token=consult)
        except RuntimeError:
            pass


def main():
    if not ADMIN_EMAIL or not ADMIN_PASSWORD or not PERSON:
        print("::error::PLAZO_ADMIN_EMAIL, PLAZO_ADMIN_PASSWORD and PERSON are required")
        sys.exit(1)
    wanted = fold(PERSON).split()
    session = call("POST", "/internal/auth/login", {"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    token = (((session or {}).get("tokenData") or {}).get("access") or {}).get("token")
    if not token:
        print("::error::login returned no token")
        sys.exit(1)
    try:
        operators = []
        for view in ("", "?view=archived"):
            operators += items(call("GET", f"/internal/platform/operators{view}", token=token), "operators", "data")
        found = 0
        for op in operators:
            detail = call("GET", f"/internal/platform/operators/{op['id']}", token=token) or {}
            detail = detail.get("data", detail)
            members = [m for m in detail.get("team") or [] if all(w in fold(m.get("name")) for w in wanted)]
            if not members:
                continue
            found += 1
            print(f"\n=== Loueur : {detail.get('name')} · état {detail.get('status')} · id {op['id']}")
            for m in members:
                print(f"Membre : {m.get('name')} · {m.get('role')} · {'actif' if m.get('isActive') else 'désactivé'} · "
                      f"{mask(m.get('email'))} · créé le {m.get('createdAt')}")
            others = [m for m in detail.get("team") or [] if m not in members and m.get("role") == "manager"]
            for m in others:
                print(f"Autre gérant : {m.get('name')} · {'actif' if m.get('isActive') else 'désactivé'} · {mask(m.get('email'))}")

            agreements = call("GET", f"/internal/platform/operators/{op['id']}/agreements", token=token) or {}
            agreements = agreements.get("data", agreements)
            print("\nContrats Plazo :")
            for a in agreements.get("agreements") or []:
                s = a.get("signed")
                state = f"SIGNÉ le {s['signedAt']} par {s['signerName']}" if s else "PAS SIGNÉ"
                print(f"  · {a.get('title')} (version {a.get('version')}) : {state}")
                for h in a.get("history") or []:
                    print(f"      version {h['version']} signée le {h['signedAt']} par {h['signerName']}")
            print(f"  À signer : {', '.join(agreements.get('toSign') or []) or 'rien'} · début : {agreements.get('startOn') or 'à la signature'}")
            invite = agreements.get("invite") or {}
            print(f"  Invitation à signer : envoyée le {invite.get('sentAt') or 'jamais'} à {invite.get('recipients') or 0} gérant(s)"
                  f" · relance prévue {invite.get('reminderAt') or '-'} · relancé le {invite.get('remindedAt') or '-'}")

            contracts = items(call("GET", f"/internal/platform/operators/{op['id']}/contracts", token=token), "data", "contracts")
            print("\nContrats PDF déposés :")
            if not contracts:
                print("  aucun")
            for c in contracts:
                signer = (c.get("signer") or {}).get("name")
                print(f"  · v{c.get('version')} « {c.get('title')} » · {c.get('status')} · déposé le {c.get('uploadedAt')}"
                      f" par {c.get('uploadedBy') or '-'} · e-mail envoyé le {c.get('notifiedAt') or '-'}"
                      f" · signé le {c.get('signedAt') or '-'}{' par ' + signer if signer else ''}")

            print("\nJournal (actions de la plateforme sur les contrats et invitations) :")
            journal = [j for j in detail.get("journal") or [] if any(k in (j.get("action") or "") for k in KEEP)]
            if not journal:
                print("  rien")
            for j in journal:
                print(f"  · {j.get('at')} · {j.get('action')} · par {j.get('by')}")
        print(f"\n{len(operators)} loueurs parcourus, {found} avec ce membre dans l'équipe.")
        booked = 0
        for op in operators:
            booked += traveller_trail(op, token)
        print(f"{booked} réservation(s) au nom de « {PERSON} ».")
    finally:
        try:
            call("POST", "/internal/auth/logout", {}, token=token)
        except RuntimeError:
            pass


if __name__ == "__main__":
    main()
