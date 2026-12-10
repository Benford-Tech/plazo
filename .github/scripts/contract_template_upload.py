"""Uploads a new version of a parking's contract (10/12/2026, « voici le changement du contrat de aeroport parking lyon a
intégrer ») and places the pre-filled fields on its blanks, as the platform admin through « Ouvrir son espace ».

Inputs (environment): OPERATOR (part of the operator's name), PDF_GZ_B64 (the PDF, `gzip -c f.pdf | base64 -w0`), TITLE,
FILE_NAME, FIELDS (JSON list of fields, see backend/src/domain/contract-fields.ts). Writes the version in force and an
example of the pre-filled PDF to out/. Without APPLY=true, only prints the operator and the version in force.
"""
import base64
import gzip
import hashlib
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
OPERATOR = os.environ.get("OPERATOR", "").strip()
APPLY = os.environ.get("APPLY", "").strip() == "true"


def call(method, path, body=None, token=None, raw=None, content_type="application/json", binary=False):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    request = urllib.request.Request(f"{API}{path}", data=data, method=method)
    request.add_header("content-type", content_type)
    request.add_header("user-agent", "plazo-contract-template")
    if token:
        request.add_header("authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            payload = response.read()
            if binary:
                return payload
            return json.loads(payload.decode()) if payload else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")[:300]
        raise RuntimeError(f"{method} {path.split('?')[0]} → {error.code} {detail}") from None


def fold(text):
    text = unicodedata.normalize("NFD", text or "").lower()
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).split())


def show(view):
    current = (view or {}).get("current")
    if not current:
        print("En vigueur : le modèle Plazo")
        return None
    print(f"En vigueur : « {current['title']} » v{current['version']} · {current['pageCount']} p. · "
          f"{current['signedCount']} signé(s) · déposé le {current['uploadedAt']} · champs : "
          f"{', '.join(f['key'] for f in current.get('fields') or []) or 'aucun'} · empreinte {current['sha256'][:12]}")
    return current


def main():
    if not ADMIN_EMAIL or not ADMIN_PASSWORD or not OPERATOR:
        print("::error::PLAZO_ADMIN_EMAIL, PLAZO_ADMIN_PASSWORD and OPERATOR are required")
        sys.exit(1)
    session = call("POST", "/internal/auth/login", {"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    token = (((session or {}).get("tokenData") or {}).get("access") or {}).get("token")
    consult = None
    try:
        listing = call("GET", "/internal/platform/operators", token=token) or {}
        operators = listing.get("operators") or listing.get("data") or []
        matches = [o for o in operators if fold(OPERATOR) in fold(o.get("name"))]
        if len(matches) != 1:
            print(f"::error::{len(matches)} loueur(s) pour « {OPERATOR} » : {', '.join(o.get('name') for o in matches)}")
            sys.exit(1)
        op = matches[0]
        print(f"Loueur : {op['name']} · id {op['id']}")
        consult = ((call("POST", f"/internal/platform/operators/{op['id']}/view-as", {}, token=token) or {}).get("access") or {}).get("token")
        before = show(call("GET", "/internal/contract-template", token=consult))
        if before:
            print("Champs de la version en vigueur :", json.dumps(before.get("fields")))
        if not APPLY:
            print("Aperçu seulement (appliquer = false) : rien n'a été déposé.")
            return
        pdf = gzip.decompress(base64.b64decode(os.environ["PDF_GZ_B64"]))
        print(f"PDF fourni : empreinte {hashlib.sha256(pdf).hexdigest()[:12]}")
        if before and before.get("sha256") == hashlib.sha256(pdf).hexdigest():
            print("Ce PDF est déjà la version en vigueur : seuls les champs sont placés.")
            after = before
        else:
            after = None
        query = urllib.parse.urlencode({"fileName": os.environ.get("FILE_NAME", "contrat.pdf"), "title": os.environ.get("TITLE", "")})
        if not after:
            after = show(call("POST", f"/internal/contract-template?{query}", token=consult, raw=pdf, content_type="application/pdf"))
        fields = json.loads(os.environ.get("FIELDS") or "[]")
        if fields:
            after = show(call("PUT", f"/internal/contract-template/{after['id']}/fields", {"fields": fields}, token=consult))
        os.makedirs("out", exist_ok=True)
        example = call("POST", f"/internal/contract-template/{after['id']}/preview", {"fields": fields}, token=consult, binary=True)
        with open("out/apercu-pre-rempli.pdf", "wb") as f:
            f.write(example)
        print(f"Aperçu pré-rempli : {len(example)} octets (artefact)")
    finally:
        for t in (consult, token):
            if t:
                try:
                    call("POST", "/internal/auth/logout", {}, token=t)
                except RuntimeError:
                    pass


if __name__ == "__main__":
    main()
