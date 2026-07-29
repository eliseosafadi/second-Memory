// DOM-Helfer. Sicherheitsregel der ganzen App: Nutzertext und KI-Text landen
// ausschließlich über textContent im DOM — niemals über innerHTML.

export function el(tag, attrs = {}, ...kinder) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, String(v));
  }
  fuege(n, kinder);
  return n;
}

function fuege(n, kinder) {
  for (const kind of kinder) {
    if (kind == null || kind === false) continue;
    if (Array.isArray(kind)) fuege(n, kind);
    else n.append(kind.nodeType ? kind : document.createTextNode(String(kind)));
  }
}

export function leere(n) {
  while (n.firstChild) n.removeChild(n.firstChild);
  return n;
}

// Anhängen mit derselben Toleranz wie el(): Arrays werden flach gemacht,
// null/false verschwinden (natives append() würde sie als Text ausgeben).
export function haengeAn(parent, ...kinder) {
  fuege(parent, kinder);
  return parent;
}
