// Erzeugt die App-Icons als PNG — pur in Node (zlib), ohne Abhängigkeiten.
// Motiv: dunkles, abgerundetes Feld mit einer kleinen Gedanken-Konstellation
// (Punkte + Linien in Bernstein) — das Gedankennetz des Zweitgedächtnisses.
// Einmal ausführen (`npm run icons`), Ergebnis wird committet.

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const hier = dirname(fileURLToPath(import.meta.url));
const zielOrdner = join(hier, '..', 'docs', 'icons');
mkdirSync(zielOrdner, { recursive: true });

// ---- Mini-PNG-Encoder ----
const CRC_TABELLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABELLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(typ, daten) {
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(daten.length);
  const inhalt = Buffer.concat([Buffer.from(typ, 'ascii'), daten]);
  const pruefsumme = Buffer.alloc(4);
  pruefsumme.writeUInt32BE(crc32(inhalt));
  return Buffer.concat([laenge, inhalt, pruefsumme]);
}

function schreibePng(pfad, breite, hoehe, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(breite, 0);
  ihdr.writeUInt32BE(hoehe, 4);
  ihdr[8] = 8; // Bittiefe
  ihdr[9] = 6; // RGBA
  const zeilen = Buffer.alloc(hoehe * (1 + breite * 4));
  for (let y = 0; y < hoehe; y++) {
    zeilen[y * (1 + breite * 4)] = 0; // Filter 0
    rgba.copy(zeilen, y * (1 + breite * 4) + 1, y * breite * 4, (y + 1) * breite * 4);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(zeilen, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(pfad, png);
  console.log(`${pfad} (${png.length} Bytes)`);
}

// ---- Zeichnen ----
const glatt = (kante, wert) => Math.max(0, Math.min(1, (kante - wert) + 0.5)); // 1px-Antialiasing

function zeichneIcon(groesse, { eckenRund = true } = {}) {
  const s = groesse;
  const rgba = Buffer.alloc(s * s * 4);
  const radius = eckenRund ? s * 0.22 : 0;

  // Konstellation (relative Koordinaten), Zentrum leicht größer.
  const punkte = [
    [0.30, 0.32], [0.63, 0.24], [0.76, 0.53], [0.55, 0.72], [0.30, 0.62], [0.475, 0.455],
  ];
  const kanten = [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [0, 1], [2, 3]];
  const punktRadius = (i) => (i === 5 ? 0.062 : 0.043) * s;
  const linienBreite = 0.016 * s;

  const abstandZuStrecke = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      // Abgerundetes Quadrat als Maske
      const rx = Math.max(Math.abs(x + 0.5 - s / 2) - (s / 2 - radius), 0);
      const ry = Math.max(Math.abs(y + 0.5 - s / 2) - (s / 2 - radius), 0);
      const deckung = glatt(radius, Math.hypot(rx, ry));
      if (deckung <= 0) continue;

      // Hintergrund: sanfter vertikaler Verlauf
      const v = y / s;
      let r = 24 + v * 12;
      let g = 29 + v * 14;
      let b = 40 + v * 22;

      // Linien
      let leuchte = 0;
      for (const [i, j] of kanten) {
        const d = abstandZuStrecke(x + 0.5, y + 0.5, punkte[i][0] * s, punkte[i][1] * s, punkte[j][0] * s, punkte[j][1] * s);
        leuchte = Math.max(leuchte, 0.55 * glatt(linienBreite, d));
      }
      // Punkte
      for (let i = 0; i < punkte.length; i++) {
        const d = Math.hypot(x + 0.5 - punkte[i][0] * s, y + 0.5 - punkte[i][1] * s);
        leuchte = Math.max(leuchte, glatt(punktRadius(i), d));
      }
      if (leuchte > 0) {
        // Bernstein #f0a35e, Zentrum heller
        r = r + (240 - r) * leuchte;
        g = g + (170 - g) * leuchte;
        b = b + (100 - b) * leuchte;
      }

      const o = (y * s + x) * 4;
      rgba[o] = Math.round(r);
      rgba[o + 1] = Math.round(g);
      rgba[o + 2] = Math.round(b);
      rgba[o + 3] = Math.round(255 * deckung);
    }
  }
  return rgba;
}

schreibePng(join(zielOrdner, 'icon-192.png'), 192, 192, zeichneIcon(192));
schreibePng(join(zielOrdner, 'icon-512.png'), 512, 512, zeichneIcon(512));
// iOS maskiert selbst — volle Fläche ohne Transparenz.
schreibePng(join(zielOrdner, 'apple-touch-icon.png'), 180, 180, zeichneIcon(180, { eckenRund: false }));
