// Motoboy Guanambi — servidor próprio de chamados de entrega
// Node.js + Express + WebSocket. Sem serviços pagos.
// Dados salvos em data.json, na mesma pasta.
// Limitação: no plano gratuito do Render, o disco pode ser apagado
// quando o serviço reinicia/dorme. Para dados permanentes, use um
// banco externo (ex.: Render PostgreSQL gratuito) no lugar do data.json.
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

let db = { users: [], calls: [], ratings: [] };
try {
  if (fs.existsSync(DATA_FILE)) db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
} catch (e) { console.error('Não foi possível ler data.json, começando vazio.', e.message); }
if (!Array.isArray(db.users)) db.users = [];
if (!Array.isArray(db.calls)) db.calls = [];
if (!Array.isArray(db.ratings)) db.ratings = [];

function save() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2)); } catch (e) { console.error(e.message); }
}
const uid = () => crypto.randomUUID();
const now = () => Date.now();
const cleanUser = u => ({
  id: u.id, role: u.role, name: u.name, whatsapp: u.whatsapp,
  businessType: u.businessType || '', address: u.address || '',
  plate: u.plate || '', cnh: u.cnh || '', online: !!u.online,
  lat: u.lat ?? null, lng: u.lng ?? null,
  locationUpdatedAt: u.locationUpdatedAt || null,
  createdAt: u.createdAt
});

// --- Localização e despacho para o motoboy mais próximo ---
// Distância em km entre dois pontos (fórmula de haversine).
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const OFFER_TIMEOUT_MS = 30000; // 30 s para o motoboy aceitar antes de passar ao próximo
const LOCATION_MAX_AGE_MS = 15 * 60 * 1000; // localização válida por 15 min
const wsByUser = new Map(); // userId -> ws (para tocar só no motoboy da vez)
const offerTimers = new Map(); // callId -> timeout
function sendToUser(userId, obj) {
  const ws = wsByUser.get(userId);
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}
// Motoboys online com localização recente, ordenados pela distância até (lat,lng).
function nearestMotoboys(lat, lng) {
  return db.users
    .filter(u => u.role === 'motoboy' && u.online && u.lat != null && u.lng != null
      && u.locationUpdatedAt && (now() - u.locationUpdatedAt) < LOCATION_MAX_AGE_MS)
    .map(u => ({ user: u, km: haversineKm(lat, lng, u.lat, u.lng) }))
    .sort((a, b) => a.km - b.km);
}
function clearOfferTimer(callId) {
  const t = offerTimers.get(callId);
  if (t) { clearTimeout(t); offerTimers.delete(callId); }
}
function sendOffer(call) {
  const q = call.dispatch && call.dispatch.queue;
  if (!q || call.dispatch.index >= q.length) return startBroadcast(call);
  const entry = q[call.dispatch.index];
  call.dispatch.rungMotoboyId = entry.id;
  call.dispatch.offerExpiresAt = now() + OFFER_TIMEOUT_MS;
  save();
  sendToUser(entry.id, { type: 'call-offer', call: enrichCall(call), expiresIn: 30, distanceKm: Math.round(entry.km * 10) / 10 });
  broadcast({ type: 'call', call: enrichCall(call) });
  clearOfferTimer(call.id);
  offerTimers.set(call.id, setTimeout(() => {
    const c = db.calls.find(x => x.id === call.id);
    if (!c || c.status !== 'aguardando') return;
    c.dispatch.index += 1;
    if (c.dispatch.index < c.dispatch.queue.length) sendOffer(c);
    else startBroadcast(c);
  }, OFFER_TIMEOUT_MS));
}
function startBroadcast(call) {
  clearOfferTimer(call.id);
  if (call.dispatch) { call.dispatch.mode = 'broadcast'; call.dispatch.rungMotoboyId = null; call.dispatch.offerExpiresAt = null; }
  save();
  broadcast({ type: 'call', call: enrichCall(call) });
}
// Inicia o despacho: se há motoboys com GPS, toca só no mais próximo;
// sem localização, cai no modo antigo (todos os online veem o chamado).
function startDispatch(call) {
  if (call.pickupLat != null && call.pickupLng != null) {
    const near = nearestMotoboys(call.pickupLat, call.pickupLng);
    if (near.length) {
      call.dispatch = { mode: 'nearest', queue: near.map(n => ({ id: n.user.id, name: n.user.name, km: Math.round(n.km * 10) / 10 })), index: 0, rungMotoboyId: null, offerExpiresAt: null };
      save();
      sendOffer(call);
      return;
    }
  }
  call.dispatch = { mode: 'broadcast', queue: [], index: 0, rungMotoboyId: null, offerExpiresAt: null };
  save();
  broadcast({ type: 'call', call: enrichCall(call) });
}
const userByToken = t => db.users.find(u => u.token === t);
const userByWhats = w => db.users.find(u => u.whatsapp === String(w || '').replace(/\D/g, ''));

function ratingFor(userId) {
  const rs = db.ratings.filter(r => r.motoboyId === userId);
  if (!rs.length) return { avg: null, count: 0 };
  const avg = rs.reduce((s, r) => s + r.stars, 0) / rs.length;
  return { avg: Math.round(avg * 10) / 10, count: rs.length };
}

const app = express();
app.use(express.json({ limit: '5mb' }));
// Arquivos do PWA (manifest.json, sw.js, ícones) servidos da pasta public/.
// A raiz do projeto NÃO é servida como estática — só o index.html, por rota explícita.
app.use(express.static(path.join(__dirname, 'public')));

// --- Página inicial robusta ---
// Tenta public/index.html primeiro, depois index.html solto na raiz.
// Só o index.html é servido por rota explícita — a raiz NÃO é servida
// como pasta estática, para não expor server.js / package.json.
const PUBLIC_INDEX = path.join(__dirname, 'public', 'index.html');
const ROOT_INDEX = path.join(__dirname, 'index.html');
let INDEX_FILE = null;
if (fs.existsSync(PUBLIC_INDEX)) INDEX_FILE = PUBLIC_INDEX;
else if (fs.existsSync(ROOT_INDEX)) INDEX_FILE = ROOT_INDEX;
console.log(INDEX_FILE
  ? `Página encontrada e em uso: ${INDEX_FILE}`
  : 'AVISO: index.html NÃO foi encontrado em public/index.html nem na raiz do projeto.\nArquivos em __dirname (' + __dirname + '): ' + fs.readdirSync(__dirname).join(', ') + '\nNo GitHub, server.js, package.json, render.yaml e a pasta public/ precisam estar no TOPO do repositório (não dentro de uma subpasta e não só como .zip).');

function sendIndex(req, res) {
  if (!INDEX_FILE) return res.status(500).send('Página inicial não encontrada no servidor. Verifique se o arquivo index.html foi enviado ao repositório (em public/ ou na raiz).');
  res.sendFile(INDEX_FILE);
}
app.get('/', sendIndex);

function auth(req, res, next) {
  const token = req.headers['x-token'] || req.query.token || (req.body && req.body.token);
  const user = userByToken(token);
  if (!user) return res.status(401).json({ error: 'Não autorizado. Cadastre-se ou entre novamente.' });
  req.user = user; next();
}

// --- Contas: empresa e motoboy ---
app.post('/api/register', (req, res) => {
  const { role, name, whatsapp, pin, businessType, address, plate, cnh } = req.body || {};
  if (role !== 'empresa' && role !== 'motoboy') return res.status(400).json({ error: 'Escolha empresa ou motoboy.' });
  if (!name || !whatsapp || !pin) return res.status(400).json({ error: 'Informe nome, WhatsApp e PIN.' });
  const cleanWhats = String(whatsapp).replace(/\D/g, '');
  if (cleanWhats.length < 10) return res.status(400).json({ error: 'Informe um WhatsApp válido com DDD.' });
  const cleanPin = String(pin).trim();
  if (!/^\d{4,6}$/.test(cleanPin)) return res.status(400).json({ error: 'O PIN deve ter de 4 a 6 números.' });
  if (userByWhats(cleanWhats)) return res.status(409).json({ error: 'Esse WhatsApp já está cadastrado.' });
  if (role === 'empresa' && !businessType) return res.status(400).json({ error: 'Informe o ramo (lanchonete, pizzaria etc.).' });
  if (role === 'motoboy' && (!plate || !cnh)) return res.status(400).json({ error: 'Motoboy precisa informar placa e CNH.' });
  const user = {
    id: uid(), role, name: String(name).trim(), whatsapp: cleanWhats, pin: cleanPin,
    businessType: businessType ? String(businessType).trim() : '',
    address: address ? String(address).trim() : '',
    plate: plate ? String(plate).trim().toUpperCase() : '',
    cnh: cnh ? String(cnh).trim() : '',
    online: false, token: uid(), createdAt: now()
  };
  db.users.push(user); save();
  broadcast({ type: 'users' });
  res.json({ token: user.token, user: cleanUser(user) });
});

app.post('/api/login', (req, res) => {
  const { whatsapp, pin } = req.body || {};
  // Mesma normalização do cadastro: só os dígitos do WhatsApp, PIN sem espaços.
  const cleanWhats = String(whatsapp || '').replace(/\D/g, '');
  if (cleanWhats.length < 10) return res.status(400).json({ error: 'Informe um WhatsApp válido com DDD.', code: 'invalid_whatsapp' });
  const user = userByWhats(cleanWhats);
  // Conta inexistente NESTE servidor: contas do protótipo do Muse não
  // existem aqui, e o Render gratuito pode apagar o data.json ao reiniciar.
  if (!user) return res.status(404).json({ error: 'Esse WhatsApp não está cadastrado neste servidor. Crie a conta primeiro.', code: 'not_found' });
  if (user.pin !== String(pin || '').trim()) return res.status(401).json({ error: 'PIN incorreto para esse WhatsApp.', code: 'wrong_pin' });
  res.json({ token: user.token, user: cleanUser(user) });
});

app.get('/api/me', auth, (req, res) => res.json({ user: cleanUser(req.user), rating: ratingFor(req.user.id) }));

app.post('/api/online', auth, (req, res) => {
  if (req.user.role !== 'motoboy') return res.status(400).json({ error: 'Só motoboy fica online.' });
  req.user.online = !!req.body.online; save();
  broadcast({ type: 'users' });
  res.json({ user: cleanUser(req.user) });
});

app.get('/api/motoboys', auth, (req, res) => {
  const list = db.users.filter(u => u.role === 'motoboy').map(u => ({ ...cleanUser(u), rating: ratingFor(u.id) }));
  res.json(list);
});

// --- Localização (GPS do motoboy) ---
app.post('/api/location', auth, (req, res) => {
  const { lat, lng } = req.body || {};
  const la = Number(lat), lo = Number(lng);
  if (isNaN(la) || isNaN(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
    return res.status(400).json({ error: 'Localização inválida.' });
  }
  req.user.lat = la; req.user.lng = lo; req.user.locationUpdatedAt = now(); save();
  broadcast({ type: 'users' });
  res.json({ ok: true, lat: la, lng: lo });
});

// --- Geocodificação gratuita (Nominatim / OpenStreetMap, sem chave) ---
// Busca endereço em Guanambi e região; usado para marcar retirada/entrega no mapa.
app.get('/api/geocode', auth, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.json([]);
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&viewbox=-43.3,-14.5,-42.3,-14.0&bounded=1&q=' + encodeURIComponent(q + ', Guanambi, Bahia');
    const r = await fetch(url, { headers: { 'User-Agent': 'MotoboyGuanambi/1.0 (contato local)' } });
    const data = await r.json();
    res.json((Array.isArray(data) ? data : []).map(d => ({ name: d.display_name, lat: Number(d.lat), lng: Number(d.lon) })));
  } catch (e) { res.json([]); }
});
app.get('/api/reverse', auth, async (req, res) => {
  const { lat, lng } = req.query;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
    const r = await fetch(url, { headers: { 'User-Agent': 'MotoboyGuanambi/1.0 (contato local)' } });
    const d = await r.json();
    res.json({ name: d.display_name || `${lat}, ${lng}` });
  } catch (e) { res.json({ name: `${lat}, ${lng}` }); }
});

// --- Chamados de entrega ---
// status: aguardando -> aceito -> retirado -> entregue
app.post('/api/calls', auth, (req, res) => {
  if (req.user.role !== 'empresa') return res.status(400).json({ error: 'Só a empresa cria chamados.' });
  const { pickup, deliveryAddress, fee, orderValue, cod, pickupLat, pickupLng, deliveryLat, deliveryLng } = req.body || {};
  if (!pickup || !deliveryAddress || fee === undefined || fee === null) {
    return res.status(400).json({ error: 'Informe retirada, endereço de entrega e taxa.' });
  }
  const feeNum = Number(fee);
  if (isNaN(feeNum) || feeNum <= 0) return res.status(400).json({ error: 'Informe uma taxa válida.' });
  const numOrNull = v => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? null : Number(v));
  const call = {
    id: uid(), companyId: req.user.id, motoboyId: null,
    pickup: String(pickup).trim(), deliveryAddress: String(deliveryAddress).trim(),
    pickupLat: numOrNull(pickupLat), pickupLng: numOrNull(pickupLng),
    deliveryLat: numOrNull(deliveryLat), deliveryLng: numOrNull(deliveryLng),
    fee: feeNum, orderValue: orderValue ? Number(orderValue) : 0,
    cod: !!cod, status: 'aguardando', createdAt: now(),
    acceptedAt: null, pickedAt: null, deliveredAt: null,
    dispatch: { mode: 'broadcast', queue: [], index: 0, rungMotoboyId: null, offerExpiresAt: null }
  };
  db.calls.push(call); save();
  startDispatch(call); // toca primeiro só no motoboy mais próximo (ou todos, sem GPS)
  res.json({ call: enrichCall(call) });
});

function enrichCall(c) {
  const company = db.users.find(u => u.id === c.companyId);
  const motoboy = c.motoboyId ? db.users.find(u => u.id === c.motoboyId) : null;
  return {
    ...c,
    companyName: company ? company.name : 'Empresa',
    companyWhatsapp: company ? company.whatsapp : '',
    motoboyName: motoboy ? motoboy.name : '',
    motoboyWhatsapp: motoboy ? motoboy.whatsapp : '',
    motoboyPlate: motoboy ? motoboy.plate : '',
    motoboyRating: motoboy ? ratingFor(motoboy.id) : null
  };
}

app.get('/api/calls', auth, (req, res) => {
  let list;
  if (req.user.role === 'empresa') {
    list = db.calls.filter(c => c.companyId === req.user.id);
  } else {
    // Motoboy: chamados aguardando + os que ele aceitou.
    // No despacho "mais próximo", o chamado aguardando só aparece para o
    // motoboy que está sendo chamado no momento; os demais veem depois,
    // se ele não atender, ou no modo broadcast.
    list = db.calls.filter(c => {
      if (c.motoboyId === req.user.id) return true;
      if (c.status !== 'aguardando') return false;
      if (c.dispatch && c.dispatch.mode === 'nearest' && c.dispatch.rungMotoboyId) {
        return c.dispatch.rungMotoboyId === req.user.id;
      }
      return true;
    });
  }
  res.json(list.map(enrichCall).sort((a, b) => b.createdAt - a.createdAt));
});

function changeStatus(req, res, from, to, field) {
  const c = db.calls.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Chamado não encontrado.' });
  if (c.status !== from) return res.status(400).json({ error: 'Esse chamado não está no status esperado.' });
  if (to === 'aceito' && c.motoboyId !== req.user.id) return res.status(403).json({ error: 'Só o motoboy que aceitou pode avançar.' });
  if ((to === 'retirado' || to === 'entregue') && c.motoboyId !== req.user.id) return res.status(403).json({ error: 'Só o motoboy da entrega pode avançar.' });
  c.status = to; if (field) c[field] = now(); save();
  broadcast({ type: 'call', call: enrichCall(c) });
  res.json({ call: enrichCall(c) });
}

app.post('/api/calls/:id/accept', auth, (req, res) => {
  if (req.user.role !== 'motoboy') return res.status(400).json({ error: 'Só motoboy aceita chamados.' });
  const c = db.calls.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Chamado não encontrado.' });
  if (c.status !== 'aguardando') return res.status(400).json({ error: 'Esse chamado já foi aceito.' });
  if (c.dispatch && c.dispatch.mode === 'nearest' && c.dispatch.rungMotoboyId && c.dispatch.rungMotoboyId !== req.user.id) {
    return res.status(403).json({ error: 'Esse chamado está tocando para outro motoboy no momento.' });
  }
  clearOfferTimer(c.id);
  if (c.dispatch) { c.dispatch.rungMotoboyId = null; c.dispatch.offerExpiresAt = null; }
  c.status = 'aceito'; c.motoboyId = req.user.id; c.acceptedAt = now(); save();
  broadcast({ type: 'call', call: enrichCall(c) });
  res.json({ call: enrichCall(c) });
});
// Recusar: o chamado passa imediatamente para o próximo motoboy mais próximo.
app.post('/api/calls/:id/decline', auth, (req, res) => {
  if (req.user.role !== 'motoboy') return res.status(400).json({ error: 'Só motoboy recusa chamados.' });
  const c = db.calls.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Chamado não encontrado.' });
  if (c.status !== 'aguardando') return res.status(400).json({ error: 'Esse chamado já foi aceito.' });
  if (!c.dispatch || c.dispatch.mode !== 'nearest' || c.dispatch.rungMotoboyId !== req.user.id) {
    return res.status(403).json({ error: 'Esse chamado não está tocando para você.' });
  }
  clearOfferTimer(c.id);
  c.dispatch.index += 1;
  if (c.dispatch.index < c.dispatch.queue.length) sendOffer(c);
  else startBroadcast(c);
  res.json({ call: enrichCall(c) });
});
app.post('/api/calls/:id/pickup', auth, (req, res) => changeStatus(req, res, 'aceito', 'retirado', 'pickedAt'));
app.post('/api/calls/:id/deliver', auth, (req, res) => changeStatus(req, res, 'retirado', 'entregue', 'deliveredAt'));

// --- Avaliação ---
app.post('/api/calls/:id/rate', auth, (req, res) => {
  if (req.user.role !== 'empresa') return res.status(400).json({ error: 'Só a empresa avalia.' });
  const c = db.calls.find(x => x.id === req.params.id);
  if (!c || c.companyId !== req.user.id) return res.status(404).json({ error: 'Chamado não encontrado.' });
  if (c.status !== 'entregue') return res.status(400).json({ error: 'Só dá para avaliar depois da entrega.' });
  const stars = Number(req.body.stars);
  if (!stars || stars < 1 || stars > 5) return res.status(400).json({ error: 'Avalie de 1 a 5 estrelas.' });
  const existing = db.ratings.find(r => r.callId === c.id);
  if (existing) { existing.stars = stars; existing.comment = String(req.body.comment || ''); }
  else db.ratings.push({ id: uid(), callId: c.id, motoboyId: c.motoboyId, companyId: req.user.id, stars, comment: String(req.body.comment || ''), createdAt: now() });
  save();
  res.json({ ok: true, rating: ratingFor(c.motoboyId) });
});

// --- Ganhos do motoboy ---
app.get('/api/earnings', auth, (req, res) => {
  if (req.user.role !== 'motoboy') return res.status(400).json({ error: 'Só motoboy vê ganhos.' });
  const mine = db.calls.filter(c => c.motoboyId === req.user.id && c.status === 'entregue');
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const start7 = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const today = mine.filter(c => c.deliveredAt >= startToday.getTime());
  const week = mine.filter(c => c.deliveredAt >= start7);
  res.json({
    today: { count: today.length, total: today.reduce((s, c) => s + c.fee, 0) },
    week: { count: week.length, total: week.reduce((s, c) => s + c.fee, 0) },
    total: { count: mine.length, total: mine.reduce((s, c) => s + c.fee, 0) }
  });
});

app.get('/api/health', (req, res) => res.json({
  ok: true, users: db.users.length,
  companies: db.users.filter(u => u.role === 'empresa').length,
  motoboys: db.users.filter(u => u.role === 'motoboy').length,
  calls: db.calls.length
}));

// Fallback SPA: qualquer rota que não seja /api serve o index.html
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  sendIndex(req, res);
});

// --- Tempo real ---
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
function broadcast(obj) {
  const data = JSON.stringify(obj);
  wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(data); });
}
wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'hello' }));
  ws.on('message', raw => {
    try {
      const d = JSON.parse(raw);
      if (d.type === 'auth') {
        const u = userByToken(d.token);
        if (u) { ws.userId = u.id; wsByUser.set(u.id, ws); ws.send(JSON.stringify({ type: 'authed', userId: u.id })); }
        return;
      }
      if (!ws.userId) return;
      const me = db.users.find(u => u.id === ws.userId);
      if (!me) return;
      if (d.type === 'location' && me.role === 'motoboy') {
        const la = Number(d.lat), lo = Number(d.lng);
        if (!isNaN(la) && !isNaN(lo)) { me.lat = la; me.lng = lo; me.locationUpdatedAt = now(); save(); }
      }
    } catch (e) { /* ignora */ }
  });
  ws.on('close', () => { if (ws.userId && wsByUser.get(ws.userId) === ws) wsByUser.delete(ws.userId); });
});

server.listen(PORT, () => console.log(`Motoboy Guanambi rodando na porta ${PORT}`));
