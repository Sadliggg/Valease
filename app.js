'use strict';
// © 2026 Sadliggg — PolyForm Noncommercial License 1.0.0 (voir le fichier LICENSE)
/* =====================================================================
   Valise — préparer sa valise selon la météo, ses tenues et ses activités
   Tout est stocké sur le téléphone (IndexedDB). Rien n'est envoyé nulle part,
   sauf la recherche de ville et la météo (Open-Meteo).
   MODE 'web'    : vraie PWA, météo Open-Meteo directe.
   MODE 'claude' : version lien Claude, météo demandée à Claude (recherche web).
   ===================================================================== */
const MODE = window.WEATHER_MODE || 'web';

/* ---------- petits utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const pick = a => a[Math.floor(Math.random() * a.length)];
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return iso(d); };
const fmtDay = s => parseD(s).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtShort = s => parseD(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const plural = (n, a, b) => n + ' ' + (n > 1 ? b : a);
const HER_NAME = 'Emilie';

/* ---------- petites fleurs décoratives (SVG) ---------- */
function flower({ size = 40, petal = '#c79af0', center = '#ffd45e', n = 5, rot = 0, cls = '' } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-50 -50 100 100'); svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  for (let i = 0; i < n; i++) {
    const e = document.createElementNS(ns, 'ellipse');
    e.setAttribute('cy', '-22'); e.setAttribute('rx', '13'); e.setAttribute('ry', '22'); e.setAttribute('fill', petal); e.setAttribute('transform', 'rotate(' + (rot + i * 360 / n) + ')');
    svg.append(e);
  }
  const c = document.createElementNS(ns, 'circle'); c.setAttribute('r', '9'); c.setAttribute('fill', center); svg.append(c);
  return svg;
}
const PETALS = ['#c79af0', '#f4a6c8', '#8fd0b0', '#a98be8'];
const styleTag = x => h('span', { class: 'tag s' + ([...x].reduce((a, c) => a + c.charCodeAt(0), 0) % 6) }, x);

/* ---------- constantes ---------- */
const DEFAULT_TYPES = [
  { k: 'haut', l: 'Hauts', e: '👚', role: 'haut' }, { k: 'bas', l: 'Bas', e: '👖', role: 'bas' },
  { k: 'robe', l: 'Robes', e: '👗', role: 'robe' }, { k: 'veste', l: 'Vestes', e: '🧥', role: 'veste' },
  { k: 'chaussures', l: 'Chaussures', e: '👟', role: 'chaussures' }, { k: 'accessoire', l: 'Accessoires', e: '👜', role: 'accessoire' },
];
// « rôle » : comment la catégorie compte pour composer les tenues (une catégorie « Pulls » se comporte comme un haut)
const ROLES = [{ k: 'haut', l: 'Haut', e: '👚' }, { k: 'bas', l: 'Bas', e: '👖' }, { k: 'robe', l: 'Robe / combinaison', e: '👗' },
  { k: 'veste', l: 'Veste / manteau', e: '🧥' }, { k: 'chaussures', l: 'Chaussures', e: '👟' }, { k: 'accessoire', l: 'Accessoire', e: '👜' }];
const typeOf = k => S.types.find(t => t.k === k) || { k, l: 'Autre', e: '👕', role: 'haut' };
const TYPE = new Proxy({}, { get: (_, k) => typeOf(k) });
const roleOf = i => typeOf(i.type).role;
const TEMPS = [
  { k: 'froid', l: 'Froid', s: '< 8°' }, { k: 'frais', l: 'Frais', s: '8–15°' },
  { k: 'doux', l: 'Doux', s: '15–22°' }, { k: 'chaud', l: 'Chaud', s: '> 22°' },
];
const TEMP_LABEL = Object.fromEntries(TEMPS.map(t => [t.k, t.l]));
const DEFAULT_STYLES = ['chic', 'casual', 'chill', 'sport', 'soirée', 'rando', 'travail'];
const DEFAULT_ESSENTIALS = ['Sous-vêtements ×{n}', 'Chaussettes ×{n}', 'Pyjama', 'Trousse de toilette',
  'Chargeur de téléphone', 'Papiers / billets', 'Médicaments'];

/* ---------- stockage (IndexedDB, avec repli mémoire) ---------- */
let idb = null;
const mem = { items: [], outfits: [], trips: [], meta: [] };
function openDB() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('valise-db', 1);
      r.onupgradeneeded = () => ['items', 'outfits', 'trips', 'meta'].forEach(s => r.result.createObjectStore(s, { keyPath: 'id' }));
      r.onsuccess = () => res(r.result);
      r.onerror = r.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
}
const Store = {
  all(s) {
    if (!idb) return Promise.resolve(mem[s].slice());
    return new Promise(res => { const q = idb.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
  },
  put(s, o) {
    if (!idb) { const i = mem[s].findIndex(x => x.id === o.id); i >= 0 ? mem[s][i] = o : mem[s].push(o); return Promise.resolve(); }
    return new Promise(res => { const q = idb.transaction(s, 'readwrite').objectStore(s).put(o); q.onsuccess = q.onerror = () => res(); });
  },
  del(s, id) {
    if (!idb) { mem[s] = mem[s].filter(x => x.id !== id); return Promise.resolve(); }
    return new Promise(res => { const q = idb.transaction(s, 'readwrite').objectStore(s).delete(id); q.onsuccess = q.onerror = () => res(); });
  },
  clear(s) {
    if (!idb) { mem[s] = []; return Promise.resolve(); }
    return new Promise(res => { const q = idb.transaction(s, 'readwrite').objectStore(s).clear(); q.onsuccess = q.onerror = () => res(); });
  },
};

/* ---------- état ---------- */
const S = { types: DEFAULT_TYPES.map(t => ({ ...t })), items: [], outfits: [], trips: [], refused: [], essentials: DEFAULT_ESSENTIALS.slice(), styles: DEFAULT_STYLES.slice(),
  pendingNew: [], seenIntro: false, tab: 'trips', tripId: null, filter: 'all', installEvt: null };
const saveMeta = (id, list) => Store.put('meta', { id, list });
const itemById = id => S.items.find(i => i.id === id);
const outfitById = id => S.outfits.find(o => o.id === id);
const defaultStyle = () => (S.styles.includes('casual') ? 'casual' : S.styles[0]);
const styleOpts = () => S.styles.map(s => ({ k: s, l: s.charAt(0).toUpperCase() + s.slice(1) }));

async function loadAll() {
  idb = await openDB();
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ignore */ }
  [S.items, S.outfits, S.trips] = await Promise.all([Store.all('items'), Store.all('outfits'), Store.all('trips')]);
  const meta = await Store.all('meta');
  const m = id => (meta.find(x => x.id === id) || {}).list;
  S.types = m('types') || DEFAULT_TYPES.map(t => ({ ...t }));
  S.refused = m('refused') || [];
  S.essentials = m('essentials') || DEFAULT_ESSENTIALS.slice();
  S.styles = m('styles') || DEFAULT_STYLES.slice();
  S.seenIntro = !!m('intro');
}

/* ---------- logique : météo -> classes ---------- */
function classify(w) {
  const f = w.tmax * 0.6 + w.tmin * 0.4;
  return f < 8 ? 'froid' : f < 15 ? 'frais' : f < 22 ? 'doux' : 'chaud';
}
const isRainy = w => (w.rain || 0) >= 1 || (w.prob || 0) >= 60;
function dayInfo(day) {
  const w = day.weather || { tmax: 18, tmin: 10, rain: 0 };
  return { w, temp: day.tempOverride || classify(w), rainy: day.rainOverride != null ? day.rainOverride : isRainy(w) };
}
function wIcon(temp, rainy) { return rainy ? '🌧️' : temp === 'chaud' ? '☀️' : temp === 'doux' ? '⛅' : temp === 'frais' ? '🌥️' : '🥶'; }

/* ---------- logique : tenues ---------- */
const sigOf = ids => ids.slice().sort().join('|');
const isRefused = ids => S.refused.some(r => r.split('|').every(x => ids.includes(x)));
function tempsOfItems(ids) {
  const items = ids.map(itemById).filter(Boolean).filter(i => roleOf(i) !== 'accessoire');
  if (!items.length) return TEMPS.map(t => t.k);
  const inter = TEMPS.map(t => t.k).filter(k => items.every(i => (i.temps || []).includes(k)));
  if (inter.length) return inter;
  const union = TEMPS.map(t => t.k).filter(k => items.some(i => (i.temps || []).includes(k)));
  return union;
}
function rainOfItems(ids) {
  const items = ids.map(itemById).filter(Boolean);
  if (items.some(i => i.fragile)) return false;                 // une pièce qui craint la pluie : tenue non adaptée
  const outer = items.filter(i => roleOf(i) === 'veste');
  const shoes = items.filter(i => roleOf(i) === 'chaussures');
  return (outer.length ? outer.some(i => i.rain) : true) && (shoes.length ? shoes.every(i => i.rain) : true);
}
function randomCombo(must, exclude) {
  const by = t => S.items.filter(i => roleOf(i) === t);
  const mr = must ? roleOf(must) : null;   // pièce à inclure obligatoirement (nouveau vêtement)
  for (let n = 0; n < 300; n++) {
    const robe = mr === 'robe' ? true : (mr === 'haut' || mr === 'bas') ? false
      : by('robe').length && (!by('haut').length || !by('bas').length || Math.random() < 0.25);
    const parts = [];
    if (robe) parts.push(mr === 'robe' ? must : pick(by('robe')));
    else { if (!by('haut').length || !by('bas').length) return null; parts.push(mr === 'haut' ? must : pick(by('haut')), mr === 'bas' ? must : pick(by('bas'))); }
    if (mr === 'veste') parts.push(must); else if (by('veste').length && Math.random() < 0.7) parts.push(pick(by('veste')));
    if (mr === 'chaussures') parts.push(must); else if (by('chaussures').length) parts.push(pick(by('chaussures')));
    if (mr === 'accessoire') parts.push(must);
    const ids = parts.map(p => p.id);
    if (!tempsOfItems(ids).length || isRefused(ids)) continue;
    const sg = sigOf(ids);
    if (S.outfits.some(o => sigOf(o.items) === sg) || (exclude && exclude.has(sg))) continue;
    return ids;
  }
  return null;
}

/* ---------- logique : planification du voyage ---------- */
function tripDays(trip) {
  const out = []; let off = 0;
  trip.legs.forEach((leg, li) => {
    for (let d = 0; d < leg.days; d++) { out.push({ date: addDays(trip.start, off++), li, leg }); }
  });
  return out;
}
const outfitUsable = (trip, o) => !o.items.some(id => (trip.excluded || []).includes(id));
function autoPlan(trip) {
  const packed = new Set(); const usage = {};
  const days = [];
  const dts = tripDays(trip);
  const old = Object.fromEntries((trip.days || []).map(d => [d.date, d]));
  dts.forEach(({ date, li, leg }) => {
    const prev = old[date] || {};
    const day = { date, li, weather: (leg.weather || {})[date] || prev.weather, tempOverride: prev.tempOverride, rainOverride: prev.rainOverride, slots: [] };
    const { temp, rainy } = dayInfo(day);
    const styles = leg.styles.length ? leg.styles : ['casual'];
    styles.forEach(st => {
      const cands = S.outfits.filter(o => outfitUsable(trip, o) && o.styles.includes(st) && o.temps.includes(temp) && o.items.some(id => itemById(id)));
      let best = null, bestScore = Infinity;
      cands.forEach(o => {
        const fresh = o.items.filter(id => !packed.has(id)).length;
        const sc = fresh * 10 + (usage[o.id] || 0) * 4 + (rainy && !o.rain ? 40 : 0) + Math.random();
        if (sc < bestScore) { bestScore = sc; best = o; }
      });
      if (best) { best.items.forEach(id => packed.add(id)); usage[best.id] = (usage[best.id] || 0) + 1; }
      day.slots.push({ style: st, outfitId: best ? best.id : null });
    });
    days.push(day);
  });
  trip.days = days;
}
function packList(trip) {
  const map = new Map();
  (trip.days || []).forEach(d => d.slots.forEach(s => {
    const o = s.outfitId && outfitById(s.outfitId); if (!o) return;
    o.items.forEach(id => { const it = itemById(id); if (!it) return; if (!map.has(id)) map.set(id, { item: it, dates: [] }); const m = map.get(id); if (!m.dates.includes(d.date)) m.dates.push(d.date); });
  }));
  return map;
}
const tripTotalDays = t => t.legs.reduce((a, l) => a + l.days, 0);
const tripTitle = t => t.name || t.legs.map(l => l.city).join(' → ');
function essentialsFor(trip) {
  const n = tripTotalDays(trip) + 1;
  return S.essentials.map(s => s.replace('{n}', n));
}

/* ---------- météo saisie à la main ---------- */
const MANUAL_T = { froid: [5, 0], frais: [12, 6], doux: [19, 12], chaud: [27, 18] };   // tmax, tmin représentatifs de chaque classe
const newLeg = () => ({ id: uid(), city: '', lat: null, lon: null, days: 2, styles: [defaultStyle()], manual: !navigator.onLine, mTemp: 'doux', mRain: false });
function manualWeather(leg, dates) {
  const [mx, mn] = MANUAL_T[leg.mTemp] || MANUAL_T.doux; const out = {};
  dates.forEach(d => { out[d] = { tmax: mx, tmin: mn, rain: leg.mRain ? 5 : 0, prob: leg.mRain ? 90 : 0, src: 'manuel' }; });
  return out;
}
function wText(w, hasW) {
  if (!hasW) return 'météo non récupérée';
  if (w.src === 'manuel') return 'Météo saisie à la main';
  return Math.round(w.tmin) + '° / ' + Math.round(w.tmax) + '°' + (w.rain >= 0.5 ? ' · ' + Math.round(w.rain) + ' mm' : '') + (w.src === 'an dernier' ? ' · repère an dernier' : w.src === 'normale' ? ' · normale de saison' : '');
}

/* ---------- météo ---------- */
const Weather = {
  async geocode(q) {
    if (MODE !== 'web') return [];
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&language=fr&format=json&name=' + encodeURIComponent(q));
    const j = await r.json();
    return (j.results || []).map(x => ({ city: x.name, label: [x.name, x.admin1, x.country].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }));
  },
  async forDates(leg, dates) {
    return MODE === 'web' ? Weather.web(leg, dates) : Weather.claude(leg, dates);
  },
  async web(leg, dates) {
    const today = iso(new Date()); const horizon = addDays(today, 15);
    const out = {}; const near = dates.filter(d => d >= today && d <= horizon); const far = dates.filter(d => !near.includes(d));
    const q = 'latitude=' + leg.lat + '&longitude=' + leg.lon + '&timezone=auto';
    if (near.length) {
      const j = await (await fetch('https://api.open-meteo.com/v1/forecast?' + q + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max&start_date=' + near[0] + '&end_date=' + near[near.length - 1])).json();
      (j.daily.time || []).forEach((d, i) => { out[d] = { tmax: j.daily.temperature_2m_max[i], tmin: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_sum[i] || 0, prob: j.daily.precipitation_probability_max[i] || 0, src: 'prévision' }; });
    }
    if (far.length) {
      // au-delà de 15 jours : on prend la météo des mêmes dates l'an dernier comme repère de saison
      const ly = d => { const x = parseD(d); x.setFullYear(x.getFullYear() - 1); return iso(x); };
      const lys = far.map(ly).sort();
      const j = await (await fetch('https://archive-api.open-meteo.com/v1/archive?' + q + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&start_date=' + lys[0] + '&end_date=' + lys[lys.length - 1])).json();
      const m = {}; (j.daily.time || []).forEach((d, i) => { m[d] = { tmax: j.daily.temperature_2m_max[i], tmin: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_sum[i] || 0 }; });
      far.forEach(d => { const v = m[ly(d)]; if (v && v.tmax != null) out[d] = { ...v, prob: 0, src: 'an dernier' }; });
    }
    return out;
  },
  async claude(leg, dates) {
    const sample = await claude.use('sample');
    if (!sample) throw new Error('indisponible');
    const lim = await sample.limits().catch(() => ({}));
    const prompt = 'Donne la météo pour ' + leg.city + ' (France sauf mention contraire) pour ces dates : ' + dates.join(', ') +
      '. Utilise les prévisions officielles quand elles existent (environ 15 jours) et sinon les normales de saison. ' +
      'Réponds UNIQUEMENT par un objet JSON {"AAAA-MM-JJ":{"tmax":nombre,"tmin":nombre,"rain":mm_de_pluie,"prob":probabilite_pluie_0_100,"src":"prévision"|"normale"}} pour chaque date.';
    const v = await sample.json(prompt, lim.webSearch ? { webSearch: true } : {});
    const out = {};
    dates.forEach(d => { const x = v && v[d]; if (x && isFinite(x.tmax) && isFinite(x.tmin)) out[d] = { tmax: +x.tmax, tmin: +x.tmin, rain: +x.rain || 0, prob: +x.prob || 0, src: x.src === 'prévision' ? 'prévision' : 'normale' }; });
    return out;
  },
};

/* ---------- photo ---------- */
function fileToThumb(file, max = 640) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image')); };
    img.src = url;
  });
}

/* ---------- composants UI ---------- */
function toast(msg) { const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }
function openSheet(title, body, { footer, onClose } = {}) {
  const bg = h('div', { class: 'sheet-bg' });
  const close = () => { bg.remove(); onClose && onClose(); };
  const sheet = h('div', { class: 'sheet', role: 'dialog' },
    h('div', { class: 'sheet-h' }, h('h2', {}, title), h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Fermer' }, '✕')),
    h('div', { class: 'sheet-b' }, body), footer ? h('div', { class: 'sheet-f' }, footer) : null);
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  bg.append(sheet); document.body.append(bg);
  return { close, el: sheet };
}
function confirmSheet(msg, okLabel, onOk) {
  const s = openSheet('Confirmer', h('p', {}, msg), { footer: [
    h('button', { class: 'btn', onclick: () => s.close() }, 'Annuler'),
    h('button', { class: 'btn primary', onclick: () => { s.close(); onOk(); } }, okLabel)] });
}
function chips(opts, value, onChange, multi = true) {
  const wrap = h('div', { class: 'chips' });
  const draw = () => wrap.replaceChildren(...opts.map(o => {
    const on = multi ? value.includes(o.k) : value === o.k;
    return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), onclick: () => {
      if (multi) { const i = value.indexOf(o.k); i >= 0 ? value.splice(i, 1) : value.push(o.k); } else value = o.k;
      onChange && onChange(value); draw();
    } }, o.l, o.s ? h('small', {}, ' ' + o.s) : null);
  }));
  draw(); return wrap;
}
function thumbEl(it, extra = {}) {
  const t = TYPE[it.type] || TYPE.haut;
  return h('button', { type: 'button', class: 'thumb' + (extra.sel ? ' sel' : '') + (extra.out ? ' out' : ''), onclick: extra.onclick },
    it.photo ? h('img', { src: it.photo, alt: it.name, loading: 'lazy' }) : t.e,
    it.name ? h('span', { class: 'cap' }, it.name) : null);
}
function collage(ids) {
  const its = ids.map(itemById).filter(Boolean).slice(0, 4);
  return h('div', { class: 'collage n' + Math.min(its.length, 4) },
    its.map(i => h('div', { class: 'c' }, i.photo ? h('img', { src: i.photo, alt: '' }) : TYPE[i.type].e)));
}
const tempTags = temps => temps.map(t => h('span', { class: 'tag t-' + t }, TEMP_LABEL[t]));

/* ---------- feuille : vêtement ---------- */
function itemSheet(existing, defaults = {}) {
  const it = existing ? { ...existing, temps: [...existing.temps] } : { id: uid(), name: '', type: defaults.type || (S.types[0] && S.types[0].k) || 'haut', temps: ['frais', 'doux'], rain: false, photo: null };
  const preview = h('div', { class: 'photo-box' }, '📷 Pas encore de photo');
  const drawPhoto = () => preview.replaceChildren(...(it.photo ? [h('img', { src: it.photo, alt: '' })] : ['📷 Pas encore de photo']));
  const onFile = async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try { it.photo = await fileToThumb(f); drawPhoto(); } catch (err) { toast('Photo illisible, réessaie'); }
    e.target.value = '';
  };
  const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: onFile });
  const gal = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: onFile });
  drawPhoto();
  const name = h('input', { type: 'text', value: it.name, placeholder: 'ex. Jean droit bleu', oninput: e => it.name = e.target.value });
  const rain = h('input', { type: 'checkbox', checked: it.rain, onchange: e => it.rain = e.target.checked });
  const fragile = h('input', { type: 'checkbox', checked: !!it.fragile, onchange: e => it.fragile = e.target.checked });
  const rainBox = h('div', {});
  // vestes et chaussures : « résiste à la pluie ». Autres pièces : « craint la pluie » (matière fragile, déteint…)
  const drawRain = () => {
    const r = roleOf(it);
    rainBox.replaceChildren((r === 'veste' || r === 'chaussures')
      ? h('label', { class: 'switch' }, rain, h('span', {}, 'Résiste à la pluie' + (r === 'veste' ? ' (imperméable, coupe-vent…)' : ' (bottines, chaussures étanches…)')))
      : h('div', {}, h('label', { class: 'switch' }, fragile, h('span', {}, 'Craint vraiment la pluie')),
          h('small', {}, 'Matière sensible à l\'humidité, risque de déteindre… Les tenues avec cette pièce ne seront pas proposées les jours de pluie.')));
  };
  drawRain();
  const body = h('div', {},
    preview, cam, gal,
    h('div', { class: 'photo-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => cam.click() }, '📷 Photo'), h('button', { class: 'btn', type: 'button', onclick: () => gal.click() }, '🖼️ Galerie')),
    h('label', { class: 'f' }, 'Nom (facultatif)'), name,
    h('label', { class: 'f' }, 'Type'), chips(S.types.map(t => ({ k: t.k, l: t.e + ' ' + t.l })), it.type, v => { it.type = v; drawRain(); }, false),
    h('label', { class: 'f' }, 'Convient pour quel temps ?'), chips(TEMPS, it.temps, null),
    rainBox);
  const save = async next => {
    if (!it.photo && !it.name.trim()) { toast('Ajoute une photo ou un nom'); return; }
    if (!it.temps.length) { toast('Choisis au moins une météo'); return; }
    it.name = it.name.trim();
    { const r = roleOf(it); if (r === 'veste' || r === 'chaussures') it.fragile = false; }
    await Store.put('items', it);
    const i = S.items.findIndex(x => x.id === it.id); i >= 0 ? S.items[i] = it : S.items.push(it);
    if (!existing) S.pendingNew.push(it.id);
    s.close(); render();
    if (next) { itemSheet(null, { type: it.type }); return; }
    const fresh = S.pendingNew.filter(itemById);
    if (!existing && fresh.length && fresh.some(id => randomCombo(itemById(id)))) { S.pendingNew = []; suggestSheet({ focus: fresh }); }
    else toast('Vêtement enregistré ✓' + (existing ? '' : ' · ajoute d\'autres pièces pour voir des idées de tenues'));
  };
  const footer = [];
  if (existing) footer.push(h('button', { class: 'btn danger', onclick: () => confirmSheet('Supprimer ce vêtement ? Il sera retiré de ses tenues.', 'Supprimer', async () => {
    await Store.del('items', it.id); S.items = S.items.filter(x => x.id !== it.id);
    for (const o of S.outfits) if (o.items.includes(it.id)) { o.items = o.items.filter(x => x !== it.id); await Store.put('outfits', o); }
    s.close(); render();
  }) }, 'Supprimer'));
  footer.push(h('button', { class: 'btn primary', onclick: () => save(false) }, 'Enregistrer'));
  if (!existing) footer.push(h('button', { class: 'btn green', onclick: () => save(true) }, 'Et suivant ›'));
  const s = openSheet(existing ? 'Modifier le vêtement' : 'Nouveau vêtement', body, { footer });
}

/* ---------- feuille : tenue ---------- */
function outfitSheet(existing, preset = {}) {
  const o = existing ? { ...existing, items: [...existing.items], styles: [...existing.styles], temps: [...existing.temps] }
    : { id: uid(), name: preset.name || '', items: preset.items ? [...preset.items] : [], styles: preset.styles ? [...preset.styles] : [], temps: preset.temps ? [...preset.temps] : [], rain: !!preset.rain };
  let manual = !!existing || !!(preset.temps && preset.temps.length);
  let rainManual = !!existing;
  let filter = 'all';
  const selected = h('div', { class: 'chips' }); const warn = h('div', { class: 'warn' });
  const grid = h('div', { class: 'grid' }); const filt = h('div', { class: 'chips' });
  const tempsBox = h('div', {}); const rainBox = h('div', {});
  const refreshMeta = () => {
    tempsBox.replaceChildren(chips(TEMPS, o.temps, () => { manual = true; }));
    rainBox.replaceChildren(h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: o.rain, onchange: e => { o.rain = e.target.checked; rainManual = true; } }), h('span', {}, 'Tenue adaptée à la pluie')));
  };
  const drawSel = () => {
    selected.replaceChildren(...o.items.map(itemById).filter(Boolean).map(i => h('span', { class: 'chip on' }, (TYPE[i.type].e) + ' ' + (i.name || TYPE[i.type].l))));
    if (!o.items.length) selected.append(h('small', {}, 'Touche tes vêtements ci-dessous'));
    warn.textContent = isRefused(o.items) ? '⚠️ Tu avais refusé une de ces associations.' : '';
  };
  const drawGrid = () => {
    filt.replaceChildren(...[{ k: 'all', l: 'Tout' }, ...S.types.map(t => ({ k: t.k, l: t.e }))].map(t => h('button', { type: 'button', class: 'chip' + (filter === t.k ? ' on' : ''), onclick: () => { filter = t.k; drawGrid(); } }, t.l)));
    const list = S.items.filter(i => filter === 'all' || i.type === filter);
    grid.replaceChildren(...list.map(i => thumbEl(i, { sel: o.items.includes(i.id), onclick: () => {
      const k = o.items.indexOf(i.id); k >= 0 ? o.items.splice(k, 1) : o.items.push(i.id);
      if (!manual) o.temps = tempsOfItems(o.items);
      if (!rainManual) o.rain = rainOfItems(o.items);
      drawSel(); drawGrid(); refreshMeta();
    } })));
    if (!list.length) grid.append(h('small', {}, 'Aucun vêtement dans cette catégorie.'));
  };
  const name = h('input', { type: 'text', value: o.name, placeholder: 'ex. Jean + pull rouge', oninput: e => o.name = e.target.value });
  const newStyle = h('input', { type: 'text', placeholder: 'Nouvelle catégorie…' });
  const styleBox = h('div', {});
  const drawStyles = () => styleBox.replaceChildren(chips(styleOpts(), o.styles, null));
  drawSel(); drawGrid(); refreshMeta(); drawStyles();
  const body = h('div', {},
    h('label', { class: 'f' }, 'Pièces de la tenue'), selected, warn,
    h('div', { style: 'margin-top:10px' }, filt), h('div', { style: 'margin-top:10px' }, grid),
    h('label', { class: 'f' }, 'Style / activité'), styleBox,
    h('div', { class: 'row', style: 'margin-top:8px' }, newStyle, h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const v = newStyle.value.trim().toLowerCase(); if (!v) return;
      if (!S.styles.includes(v)) { S.styles.push(v); await saveMeta('styles', S.styles); }
      if (!o.styles.includes(v)) o.styles.push(v); newStyle.value = ''; drawStyles();
    } }, 'Ajouter')),
    h('label', { class: 'f' }, 'Quel temps ? (rempli selon les vêtements, modifiable)'), tempsBox, rainBox,
    h('label', { class: 'f' }, 'Nom (facultatif)'), name);
  const save = async () => {
    if (o.items.length < 2) { toast('Choisis au moins 2 pièces'); return; }
    if (!o.styles.length) { toast('Choisis au moins un style'); return; }
    if (!o.temps.length) { toast('Choisis au moins une météo'); return; }
    o.name = o.name.trim();
    // une tenue validée annule un éventuel refus portant sur les mêmes pièces
    const ids = o.items;
    S.refused = S.refused.filter(r => !r.split('|').every(x => ids.includes(x)));
    await saveMeta('refused', S.refused);
    await Store.put('outfits', o);
    const i = S.outfits.findIndex(x => x.id === o.id); i >= 0 ? S.outfits[i] = o : S.outfits.push(o);
    s.close(); render(); toast('Tenue enregistrée ✓');
  };
  const footer = [];
  if (existing) footer.push(h('button', { class: 'btn danger', onclick: () => confirmSheet('Supprimer cette tenue ?', 'Supprimer', async () => {
    await Store.del('outfits', o.id); S.outfits = S.outfits.filter(x => x.id !== o.id); s.close(); render();
  }) }, 'Supprimer'));
  footer.push(h('button', { class: 'btn primary', onclick: save }, 'Enregistrer'));
  const s = openSheet(existing ? 'Modifier la tenue' : 'Nouvelle tenue', body, { footer });
}

/* ---------- feuille : suggestions de tenues à valider ---------- */
function suggestSheet(opts = {}) {
  const focus = (opts.focus || []).filter(itemById);            // vêtements qui viennent d'être ajoutés
  const body = h('div', {});
  const state = { seen: new Set(), shown: 0, accepted: 0, cap: focus.length ? Math.min(12, 4 + 2 * focus.length) : Infinity };
  let rejecting = null, pairSel = [], cur = null; const styles = [];
  const nextCombo = () => {
    const k = focus.length ? state.shown % focus.length : 0;
    const order = focus.length ? focus.slice(k).concat(focus.slice(0, k)) : [null];
    for (const f of order) { const ids = randomCombo(f ? itemById(f) : null, state.seen); if (ids) return ids; }
    return null;
  };
  const endCard = capped => body.replaceChildren(h('div', { class: 'empty' }, flower({ size: 54, petal: PETALS[0], cls: 'fl' }),
    capped ? 'Voilà pour cette série ! ' + (state.accepted ? 'Tu as validé ' + plural(state.accepted, 'tenue', 'tenues') + ' 🎉' : '')
      : 'Plus de nouvelle combinaison à proposer pour l\'instant. Ajoute des vêtements pour en voir d\'autres !'),
    h('div', { class: 'row' }, h('button', { class: 'btn grow', onclick: () => s.close() }, 'Terminer'),
      capped ? h('button', { class: 'btn primary grow', onclick: () => { state.cap += 6; draw(); } }, 'Encore des idées') : null));
  const done = () => { cur = null; rejecting = null; state.shown++; draw(); };
  const accept = async ids => {
    if (!styles.length) { toast('Choisis au moins un style pour cette tenue'); return; }
    const o = { id: uid(), name: '', items: ids.slice(), styles: [...styles], temps: tempsOfItems(ids), rain: rainOfItems(ids) };
    await Store.put('outfits', o); S.outfits.push(o);
    S.refused = S.refused.filter(r => !r.split('|').every(x => ids.includes(x))); await saveMeta('refused', S.refused);
    state.accepted++; styles.length = 0; toast('Tenue enregistrée ✓'); render(); done();
  };
  const reject = async ids => { S.refused.push(sigOf(ids)); await saveMeta('refused', S.refused); toast('Noté, je ne proposerai plus ça'); done(); };
  const draw = () => {
    if (!rejecting && !cur) {
      if (state.shown >= state.cap) { endCard(true); return; }
      cur = nextCombo(); if (cur) state.seen.add(sigOf(cur));
    }
    const ids = rejecting || cur;
    if (!ids) { endCard(false); return; }
    const items = ids.map(itemById);
    if (!rejecting) {
      body.replaceChildren(h('div', { class: 'sugg-card' },
        h('small', {}, focus.length ? 'Une idée avec tes nouveaux vêtements' : 'Idée de tenue'), h('br'), h('b', {}, 'Ces pièces vont-elles bien ensemble ?'),
        h('div', { class: 'grid' }, items.map(i => thumbEl(i))),
        h('label', { class: 'f', style: 'text-align:left;margin-top:4px' }, 'Si oui, pour quelle occasion ?'), chips(styleOpts(), styles, null),
        h('div', { class: 'row', style: 'margin-top:14px' },
          h('button', { class: 'btn grow', onclick: () => { rejecting = ids; pairSel = []; draw(); } }, '👎 Non'),
          h('button', { class: 'btn grow', onclick: done }, 'Passer'),
          h('button', { class: 'btn primary grow', onclick: () => accept(ids) }, '👍 Oui')),
        h('button', { class: 'btn small', style: 'margin-top:12px', onclick: () => { s.close(); outfitSheet(null, { items: ids, styles: [...styles], temps: tempsOfItems(ids), rain: rainOfItems(ids) }); } }, 'Modifier avant d\'enregistrer')));
    } else {
      body.replaceChildren(h('div', { class: 'sugg-card' }, h('b', {}, 'Qu\'est-ce qui ne va pas ?'), h('br'), h('small', {}, 'Touche les 2 pièces qui ne vont pas ensemble, ou refuse toute la tenue.'),
        h('div', { class: 'grid' }, items.map(i => thumbEl(i, { sel: pairSel.includes(i.id), onclick: () => {
          const k = pairSel.indexOf(i.id); k >= 0 ? pairSel.splice(k, 1) : pairSel.length < 2 && pairSel.push(i.id); draw(); } }))),
        h('div', { class: 'row' },
          h('button', { class: 'btn grow', onclick: () => { rejecting = null; draw(); } }, 'Retour'),
          h('button', { class: 'btn grow', onclick: () => reject(ids) }, 'Toute la tenue'),
          h('button', { class: 'btn primary grow', disabled: pairSel.length !== 2, onclick: () => reject(pairSel) }, 'Ces 2 pièces'))));
    }
  };
  draw();
  const s = openSheet(focus.length ? 'Nouvelles idées de tenues' : 'Tenues à valider', body);
}

/* ---------- feuille : gérer les catégories de vêtements ---------- */
function typesSheet() {
  const list = h('div', {});
  const countOf = k => S.items.filter(i => i.type === k).length;
  const persist = async () => { await saveMeta('types', S.types); render(); };
  const roleSel = val => h('select', {}, ROLES.map(r => h('option', { value: r.k, selected: r.k === val }, r.l)));
  const roleEmoji = k => (ROLES.find(r => r.k === k) || ROLES[0]).e;
  const del = t => {
    if (S.types.length <= 1) { toast('Il faut garder au moins une catégorie'); return; }
    const n = countOf(t.k); const others = S.types.filter(x => x.k !== t.k);
    const dest = h('select', {}, others.map(x => h('option', { value: x.k }, x.e + ' ' + x.l)));
    const body = h('div', {}, h('p', {}, n ? 'Supprimer « ' + t.l + ' » ? Ses ' + plural(n, 'pièce', 'pièces') + ' seront déplacées vers :' : 'Supprimer la catégorie « ' + t.l + ' » ?'), n ? dest : null);
    const sh = openSheet('Supprimer la catégorie', body, { footer: [h('button', { class: 'btn', onclick: () => sh.close() }, 'Annuler'),
      h('button', { class: 'btn primary', onclick: async () => {
        for (const it of S.items.filter(i => i.type === t.k)) { it.type = dest.value; await Store.put('items', it); }
        S.types = S.types.filter(x => x.k !== t.k); sh.close(); await persist(); draw();
      } }, 'Supprimer')] });
  };
  const draw = () => list.replaceChildren(...S.types.map(t => {
    const row = h('div', { class: 'card' });
    const show = () => row.replaceChildren(h('div', { class: 'row sb' },
      h('div', { class: 'grow' }, h('b', {}, t.e + ' ' + t.l), h('div', {}, h('small', {}, plural(countOf(t.k), 'pièce', 'pièces') + ' · compte comme : ' + (ROLES.find(r => r.k === t.role) || ROLES[0]).l))),
      h('button', { class: 'btn small', onclick: edit }, 'Modifier')));
    const edit = () => {
      const nm = h('input', { type: 'text', value: t.l }); const em = h('input', { type: 'text', value: t.e, maxlength: 4, style: 'width:72px;text-align:center' }); const rs = roleSel(t.role);
      row.replaceChildren(h('div', { class: 'row' }, em, nm), h('label', { class: 'f' }, 'Compte comme (pour composer les tenues)'), rs,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn small danger', onclick: () => del(t) }, 'Supprimer'), h('button', { class: 'btn small grow', onclick: show }, 'Annuler'),
          h('button', { class: 'btn small primary grow', onclick: async () => {
            const v = nm.value.trim(); if (!v) { toast('Donne un nom'); return; }
            t.l = v; t.e = em.value.trim() || roleEmoji(rs.value); t.role = rs.value; await persist(); draw();
          } }, 'OK')));
    };
    show(); return row;
  }));
  const nName = h('input', { type: 'text', placeholder: 'ex. Pulls, T-shirts, Sacs…' }); const nEmo = h('input', { type: 'text', maxlength: 4, placeholder: '🧶', style: 'width:72px;text-align:center' }); const nRole = roleSel('haut');
  draw();
  const body = h('div', {}, h('small', {}, 'Ex. pour diviser « Hauts » : renomme-le « T-shirts », puis ajoute « Pulls » qui compte comme un haut. Les tenues et les propositions les traitent comme des hauts.'),
    h('div', { style: 'margin-top:12px' }, list),
    h('div', { class: 'section-title' }, 'Nouvelle catégorie'),
    h('div', { class: 'row' }, nEmo, nName), h('label', { class: 'f' }, 'Compte comme'), nRole,
    h('button', { class: 'btn primary block', style: 'margin-top:12px', onclick: async () => {
      const v = nName.value.trim(); if (!v) { toast('Donne un nom'); return; }
      S.types.push({ k: 'c' + uid(), l: v, e: nEmo.value.trim() || roleEmoji(nRole.value), role: nRole.value });
      nName.value = ''; nEmo.value = ''; await persist(); draw(); toast('Catégorie ajoutée ✓');
    } }, 'Ajouter la catégorie'));
  openSheet('Catégories de vêtements', body);
}


/* ---------- feuille : gérer les styles / activités ---------- */
function stylesSheet() {
  const list = h('div', {});
  const label = x => x.charAt(0).toUpperCase() + x.slice(1);
  const countOf = st => S.outfits.filter(o => o.styles.includes(st)).length;
  const persist = async () => { await saveMeta('styles', S.styles); render(); };
  const swap = (arr, a, b) => [...new Set(arr.map(x => x === a ? b : x))];
  // remplace le style a par b partout : tenues, étapes des voyages et tenues planifiées
  const changeEverywhere = async (a, b) => {
    for (const o of S.outfits) if (o.styles.includes(a)) { o.styles = swap(o.styles, a, b); await Store.put('outfits', o); }
    for (const t of S.trips) {
      let ch = false;
      t.legs.forEach(l => { if (l.styles.includes(a)) { l.styles = swap(l.styles, a, b); ch = true; } });
      (t.days || []).forEach(d => d.slots.forEach(sl => { if (sl.style === a) { sl.style = b; ch = true; } }));
      if (ch) await Store.put('trips', t);
    }
  };
  const del = st => {
    if (S.styles.length <= 1) { toast('Il faut garder au moins un style'); return; }
    const n = countOf(st); const others = S.styles.filter(x => x !== st);
    const dest = h('select', {}, others.map(x => h('option', { value: x }, label(x))));
    const body = h('div', {}, h('p', {}, 'Supprimer « ' + label(st) + ' » ? Les tenues et voyages qui l\'utilisent passeront dans le style choisi ci-dessous' + (n ? ' (' + plural(n, 'tenue concernée', 'tenues concernées') + ').' : '.')), dest);
    const sh = openSheet('Supprimer le style', body, { footer: [h('button', { class: 'btn', onclick: () => sh.close() }, 'Annuler'),
      h('button', { class: 'btn primary', onclick: async () => {
        await changeEverywhere(st, dest.value); S.styles = S.styles.filter(x => x !== st); sh.close(); await persist(); draw();
      } }, 'Supprimer')] });
  };
  const draw = () => list.replaceChildren(...S.styles.map(st => {
    const row = h('div', { class: 'card' });
    const show = () => row.replaceChildren(h('div', { class: 'row sb' },
      h('div', { class: 'grow' }, h('b', {}, label(st)), h('div', {}, h('small', {}, plural(countOf(st), 'tenue', 'tenues')))),
      h('button', { class: 'btn small', onclick: edit }, 'Modifier')));
    const edit = () => {
      const nm = h('input', { type: 'text', value: st });
      row.replaceChildren(nm, h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn small danger', onclick: () => del(st) }, 'Supprimer'), h('button', { class: 'btn small grow', onclick: show }, 'Annuler'),
        h('button', { class: 'btn small primary grow', onclick: async () => {
          const v = nm.value.trim().toLowerCase(); if (!v) { toast('Donne un nom'); return; }
          if (v !== st && S.styles.includes(v)) { toast('Ce style existe déjà'); return; }
          if (v !== st) { await changeEverywhere(st, v); S.styles = S.styles.map(x => x === st ? v : x); await persist(); }
          draw();
        } }, 'OK')));
    };
    show(); return row;
  }));
  const nName = h('input', { type: 'text', placeholder: 'ex. brunch, plage, entretien…' });
  draw();
  const body = h('div', {}, h('small', {}, 'Les styles servent à classer tes tenues (chic, casual…) et à choisir tes activités pendant un voyage.'),
    h('div', { style: 'margin-top:12px' }, list),
    h('div', { class: 'section-title' }, 'Nouveau style'),
    h('div', { class: 'row' }, nName, h('button', { class: 'btn primary', onclick: async () => {
      const v = nName.value.trim().toLowerCase(); if (!v) { toast('Donne un nom'); return; }
      if (S.styles.includes(v)) { toast('Ce style existe déjà'); return; }
      S.styles.push(v); nName.value = ''; await persist(); draw(); toast('Style ajouté ✓');
    } }, 'Ajouter')));
  openSheet('Styles et activités', body);
}

/* ---------- feuille : paramètres ---------- */
function settingsSheet() {
  const ess = h('textarea', {}, S.essentials.join('\n'));
  const body = h('div', {},
    h('label', { class: 'f' }, 'Liste des essentiels (une ligne par élément, {n} = nombre de jours + 1)'), ess,
    h('button', { class: 'btn block', style: 'margin-top:10px', onclick: async () => {
      S.essentials = ess.value.split('\n').map(x => x.trim()).filter(Boolean); await saveMeta('essentials', S.essentials); toast('Essentiels enregistrés ✓'); render();
    } }, 'Enregistrer la liste'),
    h('button', { class: 'btn block', style: 'margin-top:14px', onclick: stylesSheet }, '🏷️ Gérer les styles et activités'),
    h('div', { class: 'section-title' }, 'Sauvegarde'),
    MODE === 'web' ? h('button', { class: 'btn block', onclick: exportData }, '⬇️ Exporter mes données (fichier)') : null,
    MODE === 'web' ? h('label', { class: 'btn block', style: 'margin-top:10px;text-align:center' }, '⬆️ Importer une sauvegarde',
      h('input', { type: 'file', accept: 'application/json', hidden: true, onchange: importData })) : h('small', {}, 'Tes données restent dans ce navigateur sur cet appareil.'),
    h('button', { class: 'btn block', style: 'margin-top:10px', onclick: () => showIntro(true) }, '💌 Revoir le message d\'accueil'),
    S.installEvt ? h('button', { class: 'btn green block', style: 'margin-top:16px', onclick: async () => { S.installEvt.prompt(); S.installEvt = null; } }, '📲 Installer l\'appli sur l\'écran d\'accueil') : null,
    h('div', { class: 'section-title' }, 'Données'),
    h('small', {}, plural(S.items.length, 'vêtement', 'vêtements') + ' · ' + plural(S.outfits.length, 'tenue', 'tenues') + ' · ' + plural(S.refused.length, 'association refusée', 'associations refusées')),
    S.refused.length ? h('button', { class: 'btn block small', style: 'margin-top:8px', onclick: async () => { S.refused = []; await saveMeta('refused', []); toast('Refus réinitialisés'); } }, 'Réinitialiser les associations refusées') : null);
  body.append(h('p', { style: 'margin-top:22px;text-align:center' }, h('small', {}, '© 2026 Sadliggg · usage non commercial (PolyForm Noncommercial 1.0.0)')));
  openSheet('Réglages', body);
}
function exportData() {
  const data = { v: 1, items: S.items, outfits: S.outfits, trips: S.trips, refused: S.refused, essentials: S.essentials, styles: S.styles, types: S.types };
  try {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: 'valise-sauvegarde-' + iso(new Date()) + '.json' });
    document.body.append(a); a.click(); a.remove();
  } catch (e) { toast('Export impossible ici'); }
}
async function importData(e) {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.items) || !Array.isArray(d.outfits)) throw new Error('format');
    for (const s of ['items', 'outfits', 'trips']) { await Store.clear(s); for (const o of d[s] || []) await Store.put(s, o); }
    await saveMeta('refused', d.refused || []); await saveMeta('essentials', d.essentials || DEFAULT_ESSENTIALS); await saveMeta('styles', d.styles || DEFAULT_STYLES); await saveMeta('types', d.types || DEFAULT_TYPES);
    await loadAll(); render(); toast('Sauvegarde importée ✓');
  } catch (err) { toast('Fichier non reconnu'); }
}


/* ---------- feuille : pièces indisponibles pour ce voyage ---------- */
function excludeSheet(selected, onDone, title) {
  const out = new Set(selected || []); let filter = 'all';
  const filt = h('div', { class: 'chips' }); const grid = h('div', { class: 'grid' });
  const btn = h('button', { class: 'btn primary' }, 'Continuer');
  const label = () => { btn.textContent = out.size ? 'Écarter ' + plural(out.size, 'pièce', 'pièces') + ' et continuer' : 'Aucune, on continue'; };
  const draw = () => {
    filt.replaceChildren(...[{ k: 'all', l: 'Tout' }, ...S.types.map(t => ({ k: t.k, l: t.e }))].map(t => h('button', { type: 'button', class: 'chip' + (filter === t.k ? ' on' : ''), onclick: () => { filter = t.k; draw(); } }, t.l)));
    const list = S.items.filter(i => filter === 'all' || i.type === filter);
    grid.replaceChildren(...list.map(i => thumbEl(i, { out: out.has(i.id), onclick: () => { out.has(i.id) ? out.delete(i.id) : out.add(i.id); draw(); label(); } })));
    if (!list.length) grid.append(h('small', {}, 'Rien dans cette catégorie.'));
  };
  draw(); label();
  btn.addEventListener('click', () => { sh.close(); onDone([...out]); });
  const body = h('div', {}, h('p', { class: 'muted', style: 'margin:12px 0 10px' }, 'Y a-t-il des vêtements à laisser de côté pour ce voyage ? (au sale, restés ailleurs…) Touche-les, je ne les mettrai pas dans la valise.'), filt, h('div', { style: 'margin-top:10px' }, grid));
  const sh = openSheet(title || 'Des pièces indisponibles ?', body, { footer: [btn] });
}

/* ---------- feuille : voyage ---------- */
function tripSheet() {
  const t = { id: uid(), name: '', start: addDays(iso(new Date()), 1), legs: [newLeg()] };
  const legsBox = h('div', {}); const datesNote = h('small', {});
  const drawLegs = () => {
    let off = 0;
    legsBox.replaceChildren(...t.legs.map((leg, i) => {
      const from = addDays(t.start, off); off += leg.days; const to = addDays(t.start, off - 1);
      const sug = h('div', { class: 'suggest', hidden: true });
      let timer = null;
      const input = h('input', { type: 'text', value: leg.city, placeholder: MODE === 'web' ? 'Ville ou région (ex. Lyon)' : 'Ville ou région (ex. Strasbourg)', autocomplete: 'off', oninput: e => {
        leg.city = e.target.value; leg.lat = leg.lon = null; clearTimeout(timer);
        if (MODE !== 'web' || leg.city.length < 2) { sug.hidden = true; return; }
        timer = setTimeout(async () => {
          try {
            const r = await Weather.geocode(leg.city); sug.replaceChildren(...r.map(x => h('button', { type: 'button', onclick: () => { Object.assign(leg, { city: x.city, lat: x.lat, lon: x.lon }); input.value = x.label; sug.hidden = true; } }, x.label)));
            sug.hidden = !r.length;
          } catch (err) { sug.hidden = true; }
        }, 300);
      } });
      return h('div', { class: 'leg' },
        h('div', { class: 'row sb' }, h('b', {}, 'Étape ' + (i + 1)), t.legs.length > 1 ? h('button', { class: 'btn small danger', type: 'button', onclick: () => { t.legs.splice(i, 1); drawLegs(); } }, 'Retirer') : null),
        h('div', { class: 'chips', style: 'margin-top:8px' },
          h('button', { type: 'button', class: 'chip' + (!leg.manual ? ' on' : ''), onclick: () => { leg.manual = false; drawLegs(); } }, '🌐 Météo automatique'),
          h('button', { type: 'button', class: 'chip' + (leg.manual ? ' on' : ''), onclick: () => { leg.manual = true; drawLegs(); } }, '✋ Je saisis la météo')),
        leg.manual
          ? h('div', { style: 'margin-top:10px' },
              h('input', { type: 'text', value: leg.city, placeholder: 'Nom de l\'étape (facultatif)', oninput: e => leg.city = e.target.value }),
              h('label', { class: 'f' }, 'Quel temps prévu ?'), chips(TEMPS, leg.mTemp, v => leg.mTemp = v, false),
              h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: leg.mRain, onchange: e => leg.mRain = e.target.checked }), h('span', {}, 'Il va pleuvoir')))
          : h('div', { style: 'position:relative;margin-top:10px' }, input, sug),
        h('div', { class: 'row sb', style: 'margin-top:12px' },
          h('div', { class: 'stepper' }, h('button', { type: 'button', onclick: () => { if (leg.days > 1) { leg.days--; drawLegs(); } } }, '−'), h('b', {}, plural(leg.days, 'jour', 'jours')), h('button', { type: 'button', onclick: () => { if (leg.days < 30) { leg.days++; drawLegs(); } } }, '+')),
          h('small', {}, from === to ? fmtShort(from) : fmtShort(from) + ' → ' + fmtShort(to))),
        h('label', { class: 'f' }, 'Activités prévues (une tenue par jour et par activité)'), chips(styleOpts(), leg.styles, null));
    }));
  };
  const start = h('input', { type: 'date', value: t.start, onchange: e => { if (e.target.value) { t.start = e.target.value; drawLegs(); } } });
  const body = h('div', {},
    h('label', { class: 'f' }, 'Date de départ'), start,
    legsBox,
    h('button', { class: 'btn block', style: 'margin-top:12px', type: 'button', onclick: () => { t.legs.push(newLeg()); drawLegs(); } }, '＋ Ajouter une étape'),
    h('label', { class: 'f' }, 'Nom du voyage (facultatif)'), h('input', { type: 'text', placeholder: 'ex. Tournée famille', oninput: e => t.name = e.target.value }));
  drawLegs();
  const go = async () => {
    for (const [i, leg] of t.legs.entries()) {
      leg.city = leg.city.trim();
      if (leg.manual) { if (!leg.city) leg.city = 'Étape ' + (i + 1); }
      else {
        if (!leg.city) { toast('Indique la ville de chaque étape, ou choisis « Je saisis la météo »'); return; }
        if (MODE === 'web' && leg.lat == null) {
          try { const r = await Weather.geocode(leg.city); if (!r.length) { toast('Ville introuvable : ' + leg.city); return; } Object.assign(leg, { city: r[0].city, lat: r[0].lat, lon: r[0].lon }); }
          catch (e) { leg.manual = true; leg.city = ''; drawLegs(); toast('Pas de connexion : choisis le temps à la main pour cette étape'); return; }
        }
      }
      if (!leg.styles.length) { toast('Choisis au moins une activité pour ' + (leg.city || 'cette étape')); return; }
    }
    const proceed = async () => {
      const ld = loader('Je regarde la météo…'); let failed = [];
      let off = 0;
      for (const leg of t.legs) {
        const dates = Array.from({ length: leg.days }, (_, k) => addDays(t.start, off + k)); off += leg.days;
        if (leg.manual) { leg.weather = manualWeather(leg, dates); continue; }
        try { leg.weather = await Weather.forDates(leg, dates); } catch (e) { leg.weather = {}; }
        if (dates.some(d => !leg.weather[d])) failed.push(leg.city);
      }
      autoPlan(t);
      await Store.put('trips', t); S.trips.push(t); S.tripId = t.id; S.tab = 'trips';
      ld.remove(); s.close(); render();
      toast(failed.length ? 'Météo indisponible pour ' + failed.join(', ') + ' : ajuste-la à la main' : 'Valise prête ✓');
      window.scrollTo(0, 0);
    };
    if (S.items.length) excludeSheet(t.excluded, ids => { t.excluded = ids; proceed(); }); else proceed();
  };
  const s = openSheet('Nouveau voyage', body, { footer: [h('button', { class: 'btn primary', onclick: go }, '🧳 Préparer ma valise')] });
}
function loader(msg) { const l = h('div', { class: 'loader' }, h('div', { class: 'spin' }), h('div', {}, msg)); document.body.append(l); return l; }

/* ---------- feuille : changer la tenue d'un créneau ---------- */
function slotSheet(trip, day, slot) {
  const { temp } = dayInfo(day);
  const ok = o => outfitUsable(trip, o) && o.styles.includes(slot.style) && o.temps.includes(temp);
  const list = S.outfits.slice().sort((a, b) => (ok(b) - ok(a)));
  const body = h('div', {},
    h('small', {}, 'Style « ' + slot.style + ' » · temps ' + TEMP_LABEL[temp].toLowerCase()),
    ...list.map(o => h('div', { class: 'card tap row', style: 'margin-top:10px', onclick: async () => { slot.outfitId = o.id; await Store.put('trips', trip); s.close(); render(); } },
      collage(o.items), h('div', { class: 'grow' }, h('b', {}, o.name || o.items.map(itemById).filter(Boolean).map(i => i.name || TYPE[i.type].l).join(' + ')),
        h('div', {}, o.styles.map(styleTag), tempTags(o.temps)), ok(o) ? null : h('small', {}, outfitUsable(trip, o) ? 'Pas idéal pour ce jour' : '🚫 Une pièce est indisponible')))),
    !list.length ? h('div', { class: 'empty' }, 'Aucune tenue enregistrée.') : null);
  const s = openSheet('Choisir une tenue', body, { footer: [h('button', { class: 'btn', onclick: () => { s.close(); outfitSheet(null, { styles: [slot.style], temps: [temp] }); } }, '＋ Créer une tenue')] });
}

/* ---------- vues ---------- */
function render() {
  const view = $('#view'); view.replaceChildren();
  $('#tabs').replaceChildren(...[['trips', '🧳', 'Voyages'], ['wardrobe', '👚', 'Vêtements'], ['outfits', '✨', 'Tenues']].map(([k, e, l]) =>
    h('button', { class: S.tab === k ? 'on' : '', onclick: () => { S.tab = k; S.tripId = null; render(); window.scrollTo(0, 0); } }, h('b', {}, e), l)));
  const fab = (label, fn) => $('#fab-slot').replaceChildren(h('button', { class: 'fab', onclick: fn }, label));
  const garden = () => view.append(h('div', { class: 'garden' }, flower({ size: 24, petal: '#c79af0' }), flower({ size: 34, petal: '#f4a6c8', rot: 20 }), flower({ size: 24, petal: '#8fd0b0', rot: 10 })));
  if (S.tab === 'wardrobe') { viewWardrobe(view); fab('＋ Vêtement', () => itemSheet(null)); }
  else if (S.tab === 'outfits') { viewOutfits(view); fab('＋ Tenue', () => outfitSheet(null)); }
  else if (S.tripId && S.trips.find(t => t.id === S.tripId)) { viewTrip(view, S.trips.find(t => t.id === S.tripId)); $('#fab-slot').replaceChildren(); }
  else { viewTrips(view); fab('＋ Voyage', () => tripSheet()); }
  garden();
}

function viewWardrobe(view) {
  if (S.filter !== 'all' && !S.types.some(t => t.k === S.filter)) S.filter = 'all';
  view.append(h('div', { class: 'row sb' }, h('div', {}, h('h2', {}, 'Ma garde-robe'), h('small', {}, plural(S.items.length, 'pièce', 'pièces'))), h('button', { class: 'btn small', onclick: typesSheet }, '✏️ Catégories')));
  view.append(h('div', { style: 'margin:14px 0' }, chips([{ k: 'all', l: 'Tout' }, ...S.types.map(t => ({ k: t.k, l: t.e + ' ' + t.l }))], S.filter, v => { S.filter = v; render(); }, false)));
  const list = S.items.filter(i => S.filter === 'all' || i.type === S.filter);
  if (!list.length) { view.append(h('div', { class: 'empty' }, flower({ size: 54, petal: PETALS[1], cls: 'fl' }), S.items.length ? 'Rien dans cette catégorie.' : 'Ajoute ton premier vêtement avec le bouton ＋ : photo, type, météo. Le bouton « Et suivant » enchaîne plus vite.')); return; }
  view.append(h('div', { class: 'grid' }, list.map(i => thumbEl(i, { onclick: () => itemSheet(i) }))));
}

function viewOutfits(view) {
  view.append(h('div', { class: 'row sb' }, h('div', {}, h('h2', {}, 'Mes tenues'), h('small', {}, plural(S.outfits.length, 'tenue', 'tenues'))),
    h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn small', onclick: stylesSheet }, '🏷️ Styles'),
      S.items.length >= 3 ? h('button', { class: 'btn green small', onclick: () => suggestSheet() }, '✨ Idées') : null)));
  if (!S.outfits.length) { view.append(h('div', { class: 'empty' }, flower({ size: 54, petal: PETALS[2], cls: 'fl' }), S.items.length < 3 ? 'Ajoute d\'abord quelques vêtements, puis compose tes tenues ici.' : 'Compose une tenue avec ＋, ou touche « Valider des idées » : je propose des associations, tu dis oui ou non.')); return; }
  view.append(h('div', { style: 'margin-top:14px' }), ...S.outfits.map(o => h('div', { class: 'card tap row', onclick: () => outfitSheet(o) },
    collage(o.items), h('div', { class: 'grow' }, h('b', {}, o.name || o.items.map(itemById).filter(Boolean).map(i => i.name || TYPE[i.type].l).join(' + ')),
      h('div', {}, o.styles.map(styleTag), tempTags(o.temps), o.rain ? h('span', { class: 'tag rain' }, '☔ pluie') : null)))));
}

function viewTrips(view) {
  view.append(h('h2', {}, 'Mes voyages'));
  if (S.items.length < 3 || !S.outfits.length) view.append(h('div', { class: 'card', style: 'margin-top:12px;background:#f6efff' },
    h('b', {}, '👋 Pour commencer'), h('div', { class: 'muted', style: 'margin-top:4px' }, '1. Photographie tes vêtements (onglet Vêtements)'), h('div', { class: 'muted' }, '2. Compose des tenues avec leur style (onglet Tenues)'), h('div', { class: 'muted' }, '3. Reviens ici pour préparer ta valise !')));
  if (!S.trips.length) { view.append(h('div', { class: 'empty' }, flower({ size: 54, petal: PETALS[3], cls: 'fl' }), 'Aucun voyage pour l\'instant. Touche ＋ Voyage.')); return; }
  view.append(h('div', { style: 'margin-top:14px' }), ...S.trips.slice().reverse().map(t => {
    const pk = packList(t); const total = pk.size; const done = [...pk.keys()].filter(id => (t.checked || {})[id]).length;
    const end = addDays(t.start, tripTotalDays(t) - 1);
    return h('div', { class: 'card tap', onclick: () => { S.tripId = t.id; render(); window.scrollTo(0, 0); } },
      h('div', { class: 'row sb' }, h('b', {}, tripTitle(t)), h('small', {}, plural(tripTotalDays(t), 'jour', 'jours'))),
      h('small', {}, fmtShort(t.start) + ' → ' + fmtShort(end)),
      h('div', { class: 'progress', style: 'margin-top:10px' }, h('i', { style: 'width:' + (total ? Math.round(done / total * 100) : 0) + '%' })),
      h('small', {}, done + ' / ' + total + ' pièces dans la valise'));
  }));
}

function viewTrip(view, trip) {
  const pk = packList(trip);
  const saveTrip = () => Store.put('trips', trip);
  view.append(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'icon-btn', onclick: () => { S.tripId = null; render(); } }, '‹'),
    h('div', { class: 'grow' }, h('h2', {}, tripTitle(trip)), h('small', {}, fmtShort(trip.start) + ' → ' + fmtShort(addDays(trip.start, tripTotalDays(trip) - 1)) + ' · ' + plural(tripTotalDays(trip), 'jour', 'jours')))));
  const canFetch = l => !l.manual && (MODE === 'web' ? l.lat != null : !!l.city);
  const missing = (trip.days || []).some(d => !d.weather && canFetch(trip.legs[d.li]));
  const retryWeather = async () => {
    const ld = loader('Je regarde la météo…'); let off = 0;
    for (const leg of trip.legs) {
      const dates = Array.from({ length: leg.days }, (_, k) => addDays(trip.start, off + k)); off += leg.days;
      if (!canFetch(leg) || dates.every(d => (leg.weather || {})[d])) continue;
      try { leg.weather = { ...(leg.weather || {}), ...(await Weather.forDates(leg, dates)) }; } catch (e) { /* hors ligne */ }
    }
    trip.days.forEach(d => { const w = (trip.legs[d.li].weather || {})[d.date]; if (w) d.weather = w; });
    autoPlan(trip); await saveTrip(); ld.remove(); render();
    toast(trip.days.some(d => !d.weather && canFetch(trip.legs[d.li])) ? 'Toujours pas de météo, réessaie avec du réseau' : 'Météo récupérée ✓');
  };
  view.append(h('div', { class: 'row', style: 'margin:8px 0 4px;flex-wrap:wrap' },
    missing ? h('button', { class: 'btn small primary', onclick: retryWeather }, '🌐 Réessayer la météo') : null,
    h('button', { class: 'btn small', onclick: async () => { autoPlan(trip); await saveTrip(); render(); toast('Valise recalculée'); } }, '🔄 Recalculer'),
    h('button', { class: 'btn small', onclick: () => excludeSheet(trip.excluded, async ids => { trip.excluded = ids; autoPlan(trip); await saveTrip(); render(); toast('Valise recalculée'); }, 'Pièces indisponibles') }, '🚫 Pièces écartées' + ((trip.excluded || []).length ? ' (' + trip.excluded.length + ')' : '')),
    h('button', { class: 'btn small danger', onclick: () => confirmSheet('Supprimer ce voyage ?', 'Supprimer', async () => { await Store.del('trips', trip.id); S.trips = S.trips.filter(x => x.id !== trip.id); S.tripId = null; render(); }) }, 'Supprimer')));

  view.append(h('div', { class: 'section-title' }, 'Jour par jour'));
  let lastLi = -1;
  (trip.days || []).forEach(day => {
    if (day.li !== lastLi) { lastLi = day.li; view.append(h('h3', { style: 'margin:16px 4px 8px;font-size:18px' }, '📍 ' + trip.legs[day.li].city)); }
    const { w, temp, rainy } = dayInfo(day);
    const hasW = !!day.weather;
    const head = h('div', { class: 'day-h' }, h('span', { class: 'w' }, wIcon(temp, rainy)),
      h('div', { class: 'grow' }, h('div', { class: 'date' }, fmtDay(day.date)),
        h('small', {}, wText(w, hasW))),
      h('button', { class: 'chip on', style: 'background:var(--green)', onclick: async () => { const k = TEMPS.map(t => t.k); day.tempOverride = k[(k.indexOf(temp) + 1) % 4]; autoPlanDay(trip, day); await saveTrip(); render(); } }, TEMP_LABEL[temp]),
      h('button', { class: 'chip' + (rainy ? ' on' : ''), onclick: async () => { day.rainOverride = !rainy; autoPlanDay(trip, day); await saveTrip(); render(); } }, '☔'));
    const slots = day.slots.map((slot, si) => {
      const o = slot.outfitId && outfitById(slot.outfitId);
      if (!o) return h('div', { class: 'slot gap' }, h('div', { class: 'grow' }, h('div', { class: 'st' }, slot.style), h('div', { class: 'warn' }, 'Aucune tenue « ' + slot.style + ' » pour ce temps.')),
        h('button', { class: 'btn small', onclick: () => slotSheet(trip, day, slot) }, 'Choisir'),
        h('button', { class: 'btn small', onclick: async () => { day.slots.splice(si, 1); await saveTrip(); render(); } }, '×'));
      return h('div', { class: 'slot' }, collage(o.items), h('div', { class: 'grow' }, h('div', { class: 'st' }, slot.style),
        h('div', {}, o.name || o.items.map(itemById).filter(Boolean).map(i => i.name || TYPE[i.type].l).join(' + ')),
        rainy && !o.rain ? h('div', { class: 'warn' }, '☔ pas prévue pour la pluie') : null),
        h('button', { class: 'btn small', onclick: () => slotSheet(trip, day, slot) }, 'Changer'),
        h('button', { class: 'btn small', onclick: async () => { day.slots.splice(si, 1); await saveTrip(); render(); } }, '×'));
    });
    view.append(h('div', { class: 'card day' }, head, ...slots,
      h('div', { class: 'slot' }, h('button', { class: 'btn small', onclick: () => {
        const used = day.slots.map(s => s.style); const free = S.styles.filter(s => !used.includes(s));
        const body = h('div', {}, chips(styleOpts(), [], null)); // remplacé juste après
        const pickStyle = async st => { day.slots.push({ style: st, outfitId: null }); await saveTrip(); sh.close(); slotSheet(trip, day, day.slots[day.slots.length - 1]); render(); };
        body.replaceChildren(h('div', { class: 'chips' }, (free.length ? free : S.styles).map(st => h('button', { class: 'chip', onclick: () => pickStyle(st) }, st))));
        const sh = openSheet('Ajouter une tenue', body);
      } }, '＋ Ajouter une tenue'))));
  });

  const total = pk.size; const done = [...pk.keys()].filter(id => (trip.checked || {})[id]).length;
  view.append(h('div', { class: 'section-title' }, 'À mettre dans la valise (' + done + '/' + total + ')'));
  if (!total) view.append(h('div', { class: 'empty' }, 'Aucune pièce : crée des tenues adaptées à ce voyage.'));
  S.types.forEach(t => {
    const rows = [...pk.values()].filter(x => x.item.type === t.k);
    if (!rows.length) return;
    view.append(h('div', { class: 'card' }, h('b', {}, t.e + ' ' + t.l), ...rows.map(({ item, dates }) => checkRow(trip, item.id, item.name || t.l, item.photo, t.e, plural(dates.length, 'jour', 'jours')))));
  });
  const eList = essentialsFor(trip);
  const rainDays = (trip.days || []).filter(d => dayInfo(d).rainy);
  const umbrella = rainDays.length
    ? h('div', { class: 'umbrella' }, checkRow(trip, 'umbrella', '☂️ Parapluie', null, null, 'Pluie prévue : ' + rainDays.map(d => fmtDay(d.date)).join(', ')))
    : null;
  view.append(h('div', { class: 'section-title' }, 'Essentiels'), h('div', { class: 'card' }, umbrella, ...eList.map((txt, i) => checkRow(trip, 'e' + i + txt, txt, null, null, ''))));
}
function autoPlanDay(trip, day) {
  // si on change la météo d'un jour, on re-choisit ses tenues parmi les mieux adaptées
  const { temp, rainy } = dayInfo(day);
  const packed = new Set();
  trip.days.forEach(d => { if (d !== day) d.slots.forEach(s => { const o = s.outfitId && outfitById(s.outfitId); o && o.items.forEach(i => packed.add(i)); }); });
  day.slots.forEach(slot => {
    const c = S.outfits.filter(o => outfitUsable(trip, o) && o.styles.includes(slot.style) && o.temps.includes(temp));
    let best = null, bs = Infinity;
    c.forEach(o => { const sc = o.items.filter(i => !packed.has(i)).length * 10 + (rainy && !o.rain ? 40 : 0) + Math.random(); if (sc < bs) { bs = sc; best = o; } });
    slot.outfitId = best ? best.id : null; if (best) best.items.forEach(i => packed.add(i));
  });
}
function checkRow(trip, key, label, photo, emoji, sub) {
  const on = !!(trip.checked || {})[key];
  return h('label', { class: 'check' + (on ? ' done' : '') },
    h('input', { type: 'checkbox', checked: on, onchange: async e => { trip.checked = trip.checked || {}; trip.checked[key] = e.target.checked; await Store.put('trips', trip); const y = window.scrollY; render(); window.scrollTo(0, y); } }),
    emoji ? h('span', { class: 'mini' }, photo ? h('img', { src: photo, alt: '' }) : emoji) : null,
    h('span', { class: 'grow' }, h('span', { class: 'nm' }, label), sub ? h('div', {}, h('small', {}, sub)) : null));
}


/* ---------- écrans d'accueil ---------- */
function showIntro(full) {
  const root = h('div', {}); document.body.append(root);
  const bloom = (style, o) => { const f = flower(o); f.setAttribute('class', 'bloom'); f.style.cssText = style; return f; };
  const done = async () => { if (!root.isConnected) return; root.remove(); if (!S.seenIntro) { S.seenIntro = true; await saveMeta('intro', [1]); } };
  const screen = n => {
    const decor = n === 1
      ? [bloom('top:-46px;left:-52px;opacity:.55', { size: 200, petal: '#d4b3f5' }), bloom('top:64px;right:-46px;opacity:.5', { size: 120, petal: '#f7b6d2', rot: 15 }),
         bloom('bottom:120px;left:-34px;opacity:.5', { size: 130, petal: '#a5dcc0' }), bloom('bottom:-54px;right:-44px;opacity:.55', { size: 210, petal: '#c79af0', rot: 30 })]
      : [bloom('top:-40px;right:-50px;opacity:.55', { size: 190, petal: '#f7b6d2' }), bloom('top:90px;left:-40px;opacity:.5', { size: 110, petal: '#c79af0', rot: 20 }),
         bloom('bottom:130px;right:-36px;opacity:.5', { size: 120, petal: '#a5dcc0', rot: 8 }), bloom('bottom:-56px;left:-48px;opacity:.55', { size: 200, petal: '#d4b3f5', rot: 40 })];
    const msg = n === 1
      ? h('div', { class: 'msg' }, 'Coucou ' + HER_NAME + ', n\'oublie pas que tu es une femme exceptionnelle ! ❤️')
      : h('div', { class: 'msg' }, 'Préparer tes bagages va désormais devenir ', h('b', {}, 'un jeu d\'enfant'), '...');
    const el = h('div', { class: 'intro s' + n }, ...decor, msg);
    if (full) {
      el.append(h('div', { class: 'dots' }, h('i', { class: n === 1 ? 'on' : '' }), h('i', { class: n === 2 ? 'on' : '' })),
        h('button', { class: 'go', onclick: () => (n === 1 ? screen(2) : done()) }, n === 1 ? 'Suivant' : 'C\'est parti ✨'));
    } else {
      el.addEventListener('click', done); setTimeout(done, 3400);
    }
    root.replaceChildren(el);
  };
  screen(1);
}

/* ---------- démarrage ---------- */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; });
(async function start() {
  $('#btn-settings').addEventListener('click', settingsSheet);
  await loadAll();
  $('#logo').prepend(flower({ size: 30, petal: '#b98be8' }));
  render();
  showIntro(!S.seenIntro);
  if (MODE === 'web' && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
