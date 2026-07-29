// Mini-Webserver für lokale Nutzung & Tests: serviert den docs/-Ordner.
// Start: npm run dev  →  http://localhost:8098

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname } from 'node:path';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const port = Number(process.env.PORT || 8098);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

createServer(async (req, res) => {
  try {
    let pfad = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pfad.endsWith('/')) pfad += 'index.html';
    const datei = normalize(join(wurzel, pfad));
    if (!datei.startsWith(wurzel)) throw new Error('raus hier');
    const inhalt = await readFile(datei);
    res.writeHead(200, { 'Content-Type': MIME[extname(datei)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(inhalt);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  }
}).listen(port, () => {
  console.log(`Zweitgedächtnis lokal: http://localhost:${port}`);
});
