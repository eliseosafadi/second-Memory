# 🧠 Zweitgedächtnis

**Dein Kopf. Ohne Vergessen.**

Ein zweites Gedächtnis für ADHS-Köpfe: Du wirfst alles rein, was dir durch den Kopf geht — Termine, Fristen, To-dos, Ideen, Erkenntnisse, Glaubenssätze, Routinen, Wissen, Theorien. Claude versteht auch chaotische, schnell getippte Eingaben, sortiert sie ein, verknüpft sie zu einem lebendigen Gedankennetz (wie ein echtes Gehirn — nur ohne den Faden zu verlieren) und zeigt dir jeden Morgen nur das, was heute zählt.

Die App läuft **kostenlos auf GitHub Pages**, deine Gedanken liegen **in deinem eigenen privaten GitHub-Repo** (mit kompletter Versionsgeschichte — es geht buchstäblich nie etwas verloren), und sie funktioniert **auf allen Geräten**, auch offline.

## Die drei Seiten

| Seite | Was sie tut |
|---|---|
| **✍️ Eingeben** | Eine Leiste für alles. Reinschreiben (oder diktieren 🎤), „Merken“ — fertig. Claude zerlegt Mehrfach-Gedanken („zahnarzt morgen 9 uhr und idee für podcast“ = 2 Gedanken), erkennt Typ, Datum, Wiederholung, korrigiert Rechtschreibung (ohne Inhalt zu verändern) und verknüpft alles mit deinen bestehenden Gedanken. |
| **☀️ Heute** | Dein Tag auf einen Blick: Überfälliges zuerst, nächster Termin, Fristen mit Countdown, „Heute wichtig“ (max. 3, von Claude geplant, mit Begründung), heutige Routinen zum Abhaken, ein Gedanke des Tages aus deinen Glaubenssätzen. Nur so viel wie nötig — Klick zeigt mehr. |
| **🕸️ Gedächtnis** | Stöbern wie im eigenen Kopf: Jeder Gedanke zeigt „Dazu fällt dir ein …“ — verwandte Gedanken quer über alle Kategorien, mit Begründung („beide kreisen um Selbstdisziplin“). Dein Gedankenpfad bleibt sichtbar, damit der Faden nie reißt. Plus umlaut-tolerante Suche und „Frag dein Gedächtnis“ (Claude antwortet aus deinen eigenen Gedanken). |

## Einrichtung (~15 Minuten, einmalig)

Du brauchst: dein GitHub-Konto und einen Anthropic-API-Schlüssel.

### 1. Dieses Repo öffentlich machen

GitHub Pages ist im Gratis-Plan nur bei öffentlichen Repos möglich. Öffentlich wird **nur der App-Code** — deine Gedanken landen hier nie.

> Repo **second-Memory** → **Settings** → ganz unten **Danger Zone** → **Change visibility** → **Make public**.

### 2. GitHub Pages aktivieren

> **Settings** → **Pages** → unter „Build and deployment“: **Source: Deploy from a branch** → Branch: `claude/adhs-memory-system-7ngff6` (bzw. `main`, sobald der Stand dort gemerged ist) und Ordner **`/docs`** → **Save**.

Nach 1–2 Minuten ist die App erreichbar unter:
**`https://eliseosafadi.github.io/second-Memory/`**

### 3. Privates Daten-Repo anlegen

Hier leben deine Gedanken — privat, nur für dich.

> [github.com/new](https://github.com/new?name=second-memory-data) öffnen → Name `second-memory-data` (vorausgefüllt) → **wichtig: „Private“ auswählen** → **Create repository**. Sonst nichts einstellen.

### 4. GitHub-Zugangsschlüssel (Fine-grained Token)

Damit die App in dein Daten-Repo schreiben darf:

> [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) → Name z. B. „Zweitgedächtnis“ → **Expiration**: längstmöglich wählen (nach Ablauf einfach einen neuen erzeugen und in ⚙️ eintragen) → **Repository access: Only select repositories** → `second-memory-data` auswählen → **Permissions → Repository permissions → Contents: Read and write** → **Generate token** → Token kopieren.

### 5. Anthropic-API-Schlüssel (für Claude)

> [console.anthropic.com](https://console.anthropic.com/settings/keys) → Konto anlegen → unter „Billing“ ein kleines Guthaben laden (5 $ reichen lange) → **API Keys → Create Key** → kopieren.

**Kosten:** Abrechnung nach Verbrauch. Jede Eingabe kostet Bruchteile eines Cents; bei normaler täglicher Nutzung landest du grob bei **1–5 € im Monat** (Standard-Modell Claude Sonnet; in ⚙️ umstellbar).

### 6. App öffnen und einrichten

Öffne `https://eliseosafadi.github.io/second-Memory/` — der Assistent führt dich durch Token, Daten-Repo und Claude-Schlüssel und zeigt dir, wie du die App aufs Handy legst:

- **iPhone/iPad:** Safari → Teilen-Symbol → **„Zum Home-Bildschirm“**
- **Android:** Browser-Menü ⋮ → **„App installieren“**

Auf jedem weiteren Gerät: dieselbe Adresse öffnen, Schlüssel eintragen — alles ist sofort da.

## Wie es innen funktioniert

- **Nichts geht je verloren.** Jede Eingabe wird sofort wörtlich lokal gespeichert (IndexedDB) — auch offline, auch wenn Claude gerade nicht erreichbar ist. Eine einfache eingebaute Erkennung (Datum, Uhrzeit, Typ, Wiederholung auf Deutsch) sortiert sofort grob vor; Claude verfeinert im Hintergrund und holt Unsortiertes später nach.
- **Ein Dokument, ein Netz.** Alle Gedanken + Verknüpfungen liegen als `memory.json` in deinem privaten Repo. Jede Änderung ist ein Commit → komplette Historie. Mehrere Geräte werden automatisch zusammengeführt (neuester Stand pro Gedanke gewinnt, nichts wird überschrieben-gelöscht).
- **Claude als Gehirn, nicht als Speicher.** Claude bekommt pro Eingabe deine Notiz plus eine kleine Auswahl vorhandener Gedanken als Kandidaten und liefert strukturiert zurück: Zerlegung, Typ, Datum, Tags, Verknüpfungen mit Begründung — oder „das ergänzt Gedanken X“ statt eines Duplikats. Alles wird geprüft; Unplausibles (halluzinierte Daten, unbekannte IDs) wird verworfen.
- **Deine Schlüssel bleiben bei dir.** GitHub-Token und Claude-Schlüssel liegen nur im Speicher deiner Geräte, nie im Code, nie in einem fremden Server. Es gibt keinen Server — nur statische Dateien, dein Repo und die APIs von GitHub und Anthropic.
- **Backup & Export:** Dein privates Repo *ist* das Backup. Zusätzlich: ⚙️ → „Alles als Datei exportieren“.

## Lokal nutzen & entwickeln

```bash
npm run dev       # lokal starten → http://localhost:8098
npm run selftest  # Logik-Tests (Datums-/Heuristik-/Merge-/Netz-Logik)
npm run verify    # End-zu-End-Test mit gemockten GitHub-/Claude-APIs (braucht Playwright + Chromium)
npm run icons     # App-Icons neu erzeugen
```

Keine Build-Schritte, keine Laufzeit-Abhängigkeiten — `docs/` ist die komplette App (ES-Module, pur).

## Grenzen & nächste Ausbaustufen

- **Noch keine Push-Benachrichtigungen** — die Heute-Seite ist der Morgen-Blick; aktive Erinnerungen aufs Handy wären der nächste Schritt.
- Fine-grained Tokens laufen nach max. 1 Jahr ab (GitHub-Vorgabe) — dann kurz neu erzeugen und in ⚙️ eintragen.
- Wächst `memory.json` Richtung ~1 MB (das sind *viele* Jahre Gedanken), meldet die App sich — dann ist eine Jahres-Archiv-Aufteilung dran.

---

*Gebaut als zweites, besseres Gedächtnis: damit kein Gedanke mehr verloren geht — und der Kopf frei wird fürs Denken statt fürs Merken.*
