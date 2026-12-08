'use strict';
/*
 * Despensa del campo — PWA sin backend.
 * Estado: { items: { [clave]: { name, s: 'have'|'buy'|'off', t: ms } },
 *          traer: { [clave]: { name, on: bool, t: ms } } }  ← lista "Traer", independiente de las otras dos.
 * En "traer" tampoco se borra nada: on=false = quitado (sirve para fusionar y como sugerencia).
 * Sincronización: un JSON en un repo de GitHub vía Contents API.
 * Fusión: por producto, gana el cambio más reciente (t). Nunca se borra nada: "off" = en ninguna lista,
 * así que sigue sirviendo como sugerencia. Los conflictos de sha (409/422) se resuelven releyendo y fusionando.
 */
const LS_DATA = 'despensa.data', LS_CFG = 'despensa.cfg', LS_DIRTY = 'despensa.dirty';
const $ = (id) => document.getElementById(id);
const DEMO = window.DEMO === true; // versión de prueba sin sincronización
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

let data = norm(load(LS_DATA, { items: {} }));
let cfg = load(LS_CFG, { repo: '', path: 'data.json', branch: 'main', token: '' });
let dirty = store.get(LS_DIRTY) === '1';
let tab = 'have';
let lastUndo = null, toastTimer = null, syncTimer = null;
let syncing = false, again = false;

function norm(d) { if (!d.items) d.items = {}; if (!d.traer) d.traer = {}; return d; }
function load(k, def) { try { return JSON.parse(store.get(k)) || def; } catch { return def; } }
function saveLocal() { store.set(LS_DATA, JSON.stringify(data)); }
function setDirty(v) { dirty = v; store.set(LS_DIRTY, v ? '1' : '0'); }

const keyOf = (name) => name.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const other = (s) => (s === 'have' ? 'buy' : 'have');
const LABEL = { have: 'Tengo', buy: 'Comprar', traer: 'Traer', off: 'ninguna lista' };

// ---------- mutaciones ----------
function setStatus(key, s, name) {
  const prev = data.items[key] ? { ...data.items[key] } : null;
  const t = Math.max(Date.now(), (prev?.t || 0) + 1);
  data.items[key] = { name: name || prev?.name || key, s, t };
  lastUndo = { list: 'items', key, prev };
  saveLocal(); setDirty(true); render(); scheduleSync();
}

function setTraer(key, on, name) {
  const prev = data.traer[key] ? { ...data.traer[key] } : null;
  const t = Math.max(Date.now(), (prev?.t || 0) + 1);
  data.traer[key] = { name: name || prev?.name || key, on, t };
  lastUndo = { list: 'traer', key, prev };
  saveLocal(); setDirty(true); render(); scheduleSync();
}

function addByText(text) {
  const name = cap(text.trim().replace(/\s+/g, ' '));
  if (!name) return;
  const key = keyOf(name);
  if (tab === 'traer') {
    const ex = data.traer[key];
    if (ex && ex.on) { toast(`${ex.name} ya está apuntado para traer`, false); return; }
    setTraer(key, true, ex ? ex.name : name);
    toast(`Apuntado para traer: ${data.traer[key].name}`);
    return;
  }
  const existing = data.items[key];
  if (existing && existing.s === tab) { toast(`${existing.name} ya está en ${LABEL[tab]}`, false); return; }
  setStatus(key, tab, existing ? existing.name : name);
  toast(`${data.items[key].name} → ${LABEL[tab]}`);
}

function undo() {
  if (!lastUndo) return;
  const { list, key, prev } = lastUndo;
  const t = Math.max(Date.now(), data[list][key].t + 1);
  if (list === 'traer') data.traer[key] = prev ? { ...prev, t } : { name: data.traer[key].name, on: false, t };
  else data.items[key] = prev ? { ...prev, t } : { name: data.items[key].name, s: 'off', t };
  lastUndo = null;
  saveLocal(); setDirty(true); render(); scheduleSync(); hideToast();
}

// ---------- UI ----------
function render() {
  document.body.className = 'tab-' + tab;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  const all = Object.entries(data.items);
  $('nHave').textContent = `(${all.filter(([, i]) => i.s === 'have').length})`;
  $('nBuy').textContent = `(${all.filter(([, i]) => i.s === 'buy').length})`;
  $('nTraer').textContent = `(${Object.values(data.traer).filter((i) => i.on).length})`;
  if (tab === 'traer') return renderTraer();
  $('q').placeholder = tab === 'have' ? 'Añadir a Tengo…' : 'Añadir a Comprar…';
  $('hint').textContent = tab === 'have'
    ? 'Toca un producto cuando se acabe y pasará a Comprar.'
    : 'Toca lo que hayas comprado y pasará a Tengo.';

  const rows = all.filter(([, i]) => i.s === tab).sort((a, b) => a[1].name.localeCompare(b[1].name, 'es'));
  const ul = $('list');
  ul.innerHTML = '';
  if (!rows.length) {
    ul.innerHTML = `<div class="empty">${tab === 'have' ? 'No hay nada apuntado en casa.' : 'Nada que comprar.'}</div>`;
  }
  for (const [key, it] of rows) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = 'name'; b.textContent = it.name;
    b.onclick = () => { setStatus(key, other(tab)); toast(`${it.name} → ${LABEL[other(tab)]}`); };
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Quitar de la lista');
    x.onclick = () => { setStatus(key, 'off'); toast(`${it.name} quitado`); };
    li.append(b, x); ul.append(li);
  }
  renderChips();
}

function renderTraer() {
  $('q').placeholder = 'Algo de casa que subir…';
  $('hint').textContent = 'Cosas que ya tienes en casa y hay que subir al campo: cables, juguetes, adornos de Navidad, la pala de pádel… Táchalas con ✕ cuando ya estén aquí.';
  const rows = Object.entries(data.traer).filter(([, i]) => i.on).sort((a, b) => a[1].name.localeCompare(b[1].name, 'es'));
  const ul = $('list');
  ul.innerHTML = '';
  if (!rows.length) ul.innerHTML = '<div class="empty">No tienes nada pendiente de traer de casa.</div>';
  for (const [key, it] of rows) {
    const li = document.createElement('li');
    const n = document.createElement('div');
    n.className = 'name'; n.textContent = it.name;
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Ya está traído');
    x.onclick = () => { setTraer(key, false); toast(`${it.name} ya está en el campo`); };
    li.append(n, x); ul.append(li);
  }
  renderChips();
}

// Sugerencias de Traer: solo cosas que alguna vez estuvieron en Traer (no mezcla con Tengo/Comprar).
function renderTraerChips(q, box) {
  const cands = Object.entries(data.traer).filter(([, i]) => !i.on);
  const list = q
    ? cands.filter(([k]) => k.includes(q)).sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || b[1].t - a[1].t).slice(0, 12)
    : cands.sort((a, b) => b[1].t - a[1].t).slice(0, 15);
  if (!list.length && !q) return;
  const l = document.createElement('div'); l.className = 'label';
  l.textContent = q ? 'Toca para apuntarlo' : 'Cosas que has traído otras veces'; box.append(l);
  for (const [key, it] of list) {
    const c = document.createElement('button');
    c.className = 'chip'; c.textContent = it.name;
    c.onclick = () => { setTraer(key, true); toast(`Apuntado para traer: ${it.name}`); $('q').value = ''; renderChips(); };
    box.append(c);
  }
  if (q && !data.traer[q]?.on && !list.some(([k]) => k === q)) {
    const c = document.createElement('button');
    c.className = 'chip new'; c.textContent = `+ ${cap($('q').value.trim())}`;
    c.onclick = () => { addByText($('q').value); $('q').value = ''; renderChips(); };
    box.append(c);
  }
}

function renderChips() {
  const q = keyOf($('q').value);
  const box = $('chips');
  box.innerHTML = '';
  if (tab === 'traer') return renderTraerChips(q, box);
  const cands = Object.entries(data.items).filter(([, i]) => i.s !== tab);
  let list, label;
  if (q) {
    list = cands.filter(([k]) => k.includes(q))
      .sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || b[1].t - a[1].t).slice(0, 12);
    label = 'Toca para añadir';
  } else {
    list = cands.filter(([, i]) => i.s === 'off').sort((a, b) => b[1].t - a[1].t).slice(0, 15);
    label = 'Habituales que no están en ninguna lista';
  }
  if (!list.length && !q) return;
  const l = document.createElement('div'); l.className = 'label'; l.textContent = label; box.append(l);
  for (const [key, it] of list) {
    const c = document.createElement('button');
    c.className = 'chip';
    c.textContent = it.s === 'off' ? it.name : `${it.name} · en ${LABEL[it.s]}`;
    c.onclick = () => { setStatus(key, tab); toast(`${it.name} → ${LABEL[tab]}`); $('q').value = ''; renderChips(); };
    box.append(c);
  }
  if (q && !data.items[q]) {
    const c = document.createElement('button');
    c.className = 'chip new'; c.textContent = `+ ${cap($('q').value.trim())}`;
    c.onclick = () => { addByText($('q').value); $('q').value = ''; renderChips(); };
    box.append(c);
  }
}

function toast(msg, withUndo = true) {
  $('toastTxt').textContent = msg;
  $('undo').style.display = withUndo ? '' : 'none';
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 4000);
}
function hideToast() { $('toast').classList.remove('show'); }

function syncStatus(kind, txt) { $('dot').className = 'dot ' + kind; $('syncTxt').textContent = txt; }

// ---------- GitHub ----------
const b64enc = (s) => { const b = new TextEncoder().encode(s); let r = ''; for (const x of b) r += String.fromCharCode(x); return btoa(r); };
const b64dec = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

function apiUrl() {
  const path = (cfg.path || 'data.json').split('/').map(encodeURIComponent).join('/');
  return `https://api.github.com/repos/${cfg.repo}/contents/${path}`;
}
function headers() {
  return { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

async function fetchRemote() {
  const r = await fetch(`${apiUrl()}?ref=${encodeURIComponent(cfg.branch || 'main')}&_=${Date.now()}`, { headers: headers(), cache: 'no-store' });
  if (r.status === 404) return { remote: { items: {}, traer: {} }, sha: null };
  if (!r.ok) throw new Error(await errText(r));
  const j = await r.json();
  let remote;
  try { remote = JSON.parse(b64dec(j.content)) || {}; } catch { remote = {}; }
  norm(remote); // data.json antiguo sin "traer" → lista vacía
  return { remote, sha: j.sha };
}

async function putRemote(obj, sha) {
  const body = { message: 'despensa: actualizar', content: b64enc(JSON.stringify(obj, null, 1)), branch: cfg.branch || 'main' };
  if (sha) body.sha = sha;
  const r = await fetch(apiUrl(), { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
  if (r.status === 409 || r.status === 422) return false; // sha desfasado: otro móvil escribió antes
  if (!r.ok) throw new Error(await errText(r));
  return true;
}

async function errText(r) {
  let m = ''; try { m = (await r.json()).message; } catch {}
  if (r.status === 401) return 'Token no válido o caducado';
  if (r.status === 403) return 'El token no tiene permiso de escritura (Contents: read & write)';
  if (r.status === 404) return 'Repositorio no encontrado (¿nombre o permisos del token?)';
  return `GitHub ${r.status}${m ? ': ' + m : ''}`;
}

function mergeMap(a, b) {
  const out = { ...a };
  for (const [k, it] of Object.entries(b)) if (!out[k] || it.t > out[k].t) out[k] = it;
  return out;
}
function merge(a, b) { return { ...a, ...b, items: mergeMap(a.items, b.items), traer: mergeMap(a.traer, b.traer) }; }
const sameMap = (a, b) => Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([k, it]) => b[k] && b[k].t === it.t);
const sameAs = (a, b) => sameMap(a.items, b.items) && sameMap(a.traer, b.traer);

function scheduleSync(ms = 1200) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }

async function sync() {
  if (DEMO) { syncStatus('busy', 'Demo: los cambios solo se guardan en este dispositivo'); return; }
  if (!cfg.repo || !cfg.token) { syncStatus('', 'Solo en este móvil · configura la sincronización en ⚙︎'); return; }
  if (syncing) { again = true; return; }
  syncing = true; syncStatus('busy', 'Sincronizando…');
  try {
    for (let i = 0; i < 4; i++) {
      const { remote, sha } = await fetchRemote();
      const merged = merge(remote, data);
      data = merged; saveLocal(); render();
      if (sha && sameAs(merged, remote)) { setDirty(false); break; }
      if (await putRemote(merged, sha)) { setDirty(false); break; }
      if (i === 3) throw new Error('Conflicto repetido, se reintentará');
    }
    syncStatus('ok', 'Sincronizado ' + new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }));
  } catch (e) {
    const offline = !navigator.onLine || e instanceof TypeError;
    syncStatus('err', offline ? 'Sin conexión · los cambios se guardan y se subirán luego' : e.message);
  } finally {
    syncing = false;
    if (again) { again = false; scheduleSync(300); }
  }
}

// ---------- ajustes ----------
function openCfg() {
  $('cRepo').value = cfg.repo; $('cPath').value = cfg.path; $('cBranch').value = cfg.branch; $('cToken').value = cfg.token;
  $('cfgMsg').textContent = ''; $('cfg').showModal();
}
async function saveCfg() {
  cfg = {
    repo: $('cRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''),
    path: $('cPath').value.trim() || 'data.json',
    branch: $('cBranch').value.trim() || 'main',
    token: $('cToken').value.trim(),
  };
  store.set(LS_CFG, JSON.stringify(cfg));
  $('cfgMsg').textContent = 'Probando…';
  try {
    await fetchRemote();
    $('cfgMsg').textContent = '✓ Conectado'; setDirty(true); await sync();
    setTimeout(() => $('cfg').close(), 600);
  } catch (e) { $('cfgMsg').textContent = '✗ ' + (e instanceof TypeError ? 'Sin conexión' : e.message); }
}

// ---------- eventos ----------
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; $('q').value = ''; render(); }));
$('addForm').onsubmit = (e) => { e.preventDefault(); addByText($('q').value); $('q').value = ''; renderChips(); };
$('q').oninput = renderChips;
$('undo').onclick = undo;
$('openCfg').onclick = openCfg;
$('cfgClose').onclick = () => $('cfg').close();
$('cfgSave').onclick = saveCfg;
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
window.addEventListener('online', () => sync());
setInterval(() => { if (!document.hidden) sync(); }, 30000);

if (DEMO && !Object.keys(data.items).length) {
  const t = Date.now();
  ['Tomate frito', 'Aceite de oliva', 'Pasta', 'Arroz', 'Atún', 'Café', 'Sal'].forEach((n, i) => (data.items[keyOf(n)] = { name: n, s: 'have', t: t - i }));
  ['Leche', 'Huevos', 'Papel de cocina'].forEach((n, i) => (data.items[keyOf(n)] = { name: n, s: 'buy', t: t - 10 - i }));
  ['Cerveza', 'Pan de molde', 'Patatas fritas'].forEach((n, i) => (data.items[keyOf(n)] = { name: n, s: 'off', t: t - 20 - i }));
  saveLocal();
}
if (DEMO) $('openCfg').style.display = 'none';
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
sync();
