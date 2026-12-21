#!/usr/bin/env python3
"""Prüft n8n-Workflow-Dateien unter workflows/*.json.

Kontrolliert gültiges JSON, die n8n-Grundstruktur und typische
Secrets oder unanonymisierte IDs. Nur Python-Standardbibliothek.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS_DIR = REPO_ROOT / "workflows"

# Node-IDs in n8n sind UUIDs. Die gehören zur internen Struktur und
# sind keine Notion-Datenbank-IDs.
NODE_ID_PATH = re.compile(r"^nodes\[\d+\]\.id$")

TELEGRAM_TOKEN = re.compile(r"\d{8,10}:[A-Za-z0-9_-]{35}")
NOTION_TOKEN = re.compile(r"(?:secret_|ntn_)[A-Za-z0-9]{20,}")
OPENAI_KEY = re.compile(r"sk-[A-Za-z0-9_-]{20,}")
EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
UUID = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
HEX32 = re.compile(r"\b[0-9a-fA-F]{32}\b")

PLACEHOLDER_EMAIL_MARKERS = (
    "example.com",
    "example.org",
    "example.net",
    "example.invalid",
    "placeholder",
    "your_",
    "platzhalter",
)


def ist_platzhalter_email(adresse: str) -> bool:
    lower = adresse.lower()
    return any(marker in lower for marker in PLACEHOLDER_EMAIL_MARKERS)


def lade_json(pfad: Path) -> tuple[object | None, list[str]]:
    try:
        text = pfad.read_text(encoding="utf-8")
    except OSError as exc:
        return None, [f"{pfad.name}: Datei nicht lesbar ({exc})"]

    try:
        return json.loads(text), []
    except json.JSONDecodeError as exc:
        return None, [f"{pfad.name}: ungültiges JSON ({exc})"]


def pruefe_struktur(daten: object, dateiname: str) -> list[str]:
    fehler: list[str] = []

    if not isinstance(daten, dict):
        return [f"{dateiname}: Top-Level muss ein Objekt sein"]

    name = daten.get("name")
    if not isinstance(name, str) or not name.strip():
        fehler.append(f'{dateiname}: "name" fehlt oder ist leer')

    nodes = daten.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        fehler.append(f'{dateiname}: "nodes" fehlt oder ist keine nicht-leere Liste')
    else:
        for index, node in enumerate(nodes):
            prefix = f"{dateiname}: nodes[{index}]"
            if not isinstance(node, dict):
                fehler.append(f"{prefix} ist kein Objekt")
                continue
            for feld in ("name", "type", "parameters"):
                if feld not in node:
                    fehler.append(f'{prefix} ohne "{feld}"')
            if "name" in node and (
                not isinstance(node["name"], str) or not node["name"].strip()
            ):
                fehler.append(f'{prefix}: "name" fehlt oder ist leer')
            if "type" in node and (
                not isinstance(node["type"], str) or not node["type"].strip()
            ):
                fehler.append(f'{prefix}: "type" fehlt oder ist leer')
            if "parameters" in node and not isinstance(node["parameters"], dict):
                fehler.append(f'{prefix}: "parameters" ist kein Objekt')

    connections = daten.get("connections")
    if not isinstance(connections, dict):
        fehler.append(f'{dateiname}: "connections" fehlt oder ist kein Objekt')

    return fehler


def gehe_werte(obj: object, pfad: str = ""):
    if isinstance(obj, dict):
        for key, value in obj.items():
            child = f"{pfad}.{key}" if pfad else str(key)
            yield from gehe_werte(value, child)
    elif isinstance(obj, list):
        for index, value in enumerate(obj):
            yield from gehe_werte(value, f"{pfad}[{index}]")
    else:
        yield pfad, obj


def pruefe_geheimnisse(daten: object, dateiname: str) -> list[str]:
    fehler: list[str] = []

    for pfad, wert in gehe_werte(daten):
        if not isinstance(wert, str) or not wert:
            continue

        if TELEGRAM_TOKEN.search(wert):
            fehler.append(f"{dateiname}: Telegram-Bot-Token in {pfad}")
        if NOTION_TOKEN.search(wert):
            fehler.append(f"{dateiname}: Notion-Token in {pfad}")
        if OPENAI_KEY.search(wert):
            fehler.append(f"{dateiname}: OpenAI-Key in {pfad}")

        for adresse in EMAIL.findall(wert):
            if not ist_platzhalter_email(adresse):
                fehler.append(f"{dateiname}: E-Mail-Adresse in {pfad}")

        if NODE_ID_PATH.match(pfad):
            continue

        if UUID.search(wert) or HEX32.search(wert):
            fehler.append(
                f"{dateiname}: unanonymisierte ID (UUID oder 32 Hex-Zeichen) in {pfad}"
            )

    return fehler


def pruefe_datei(pfad: Path) -> list[str]:
    daten, fehler = lade_json(pfad)
    if fehler:
        return fehler

    fehler.extend(pruefe_struktur(daten, pfad.name))
    # Geheimnisse nur prüfen, wenn die Datei ein Objekt ist.
    if isinstance(daten, dict):
        fehler.extend(pruefe_geheimnisse(daten, pfad.name))
    return fehler


def main() -> int:
    if not WORKFLOWS_DIR.is_dir():
        print(f"Verzeichnis fehlt: {WORKFLOWS_DIR}", file=sys.stderr)
        return 1

    dateien = sorted(WORKFLOWS_DIR.glob("*.json"))
    if not dateien:
        print(f"Keine JSON-Dateien in {WORKFLOWS_DIR}", file=sys.stderr)
        return 1

    alle_fehler: list[str] = []
    for pfad in dateien:
        datei_fehler = pruefe_datei(pfad)
        if datei_fehler:
            alle_fehler.extend(datei_fehler)
        else:
            print(f"OK  {pfad.name}")

    if alle_fehler:
        print("Prüfung fehlgeschlagen:", file=sys.stderr)
        for eintrag in alle_fehler:
            print(f"  {eintrag}", file=sys.stderr)
        return 1

    print(f"{len(dateien)} Workflow-Datei(en) geprüft.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
