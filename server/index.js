'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const nacl = require('tweetnacl');
const store = require('./store');
const bms = require('./bms');
const { withDb, explain, readHospital } = require('./db');
const plan = require('./plan');
const scheduler = require('./scheduler');

const PORT = Number(process.env.PORT) || 3511;
const KEEP_S = 400 * 86400; // ไม่มีหมดเวลา: ต่ออายุทุกครั้งที่ใช้ (400 วันคือค่าสูงสุดที่เบราว์เซอร์ยอมเก็บ cookie)
const BMS_COOKIE_S = 7 * 86400;
const app = express();
app.disable('x-powered-by');

const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, code }); };
const same = (a, b) => {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

// ---------- จำกัดการเดารหัส / token ----------
const attempts = new Map();
const WINDOW = 5 * 60e3, MAX_FAIL = 10;
function guard(req) {
  const a = attempts.get(req.ip);
  if (a && a.until > Date.now() && a.n >= MAX_FAIL) fail(429, 'ลองผิดหลายครั้งเกินไป กรุณารอ 5 นาที');
}
function strike(req) {
  const a = attempts.get(req.ip);
  if (!a || a.until <= Date.now()) attempts.set(req.ip, { n: 1, until: Date.now() + WINDOW });
  else a.n++;
}

// ---------- session ----------
// เก็บลงไฟล์ด้วย เปิดเซิร์ฟเวอร์ใหม่แล้วไม่ต้อง login ซ้ำ โดยเก็บเฉพาะค่า hash ของ sid
const sessions = new Map(store.loadSessions());
const saveSessions = () => store.saveSessions([...sessions]);
const sidKey = (sid) => crypto.createHash('sha256').update(String(sid || '')).digest('hex');
const unlocks = new Map(); // client key ที่ปลดล็อกหน้าตั้งค่าแล้ว
setInterval(() => {
  const now = Date.now();
  let gone = false;
  for (const [k, s] of sessions) if (s.seen + KEEP_S * 1000 < now) gone = sessions.delete(k);
  if (gone) saveSessions();
  for (const [k, t] of unlocks) if (t < now) unlocks.delete(k);
  for (const [k, a] of attempts) if (a.until < now) attempts.delete(k);
}, 60e3).unref();

function cookies(req) {
  const out = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1)); } catch { /* cookie เสีย ข้าม */ } }
  }
  return out;
}
function setCookie(req, res, name, value, maxAge) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.append('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict${secure}` + (maxAge === undefined ? '' : `; Max-Age=${maxAge}`));
}
function startSession(req, res, data) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sidKey(sid), { ...data, seen: Date.now() });
  saveSessions();
  setCookie(req, res, 'hny_sid', sid, KEEP_S);
}

// ---------- หน้าเว็บ ----------
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  });
  next();
});
app.get('/vendor/nacl.js', (req, res) => res.sendFile(path.join(path.dirname(require.resolve('tweetnacl')), 'nacl-fast.min.js')));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---------- API: เข้ารหัสทุกเส้น (Curve25519 + XSalsa20-Poly1305) ----------
// ไม่ใช้ WebCrypto เพราะเบราว์เซอร์ปิดไว้เมื่อเปิดผ่าน http://IP ในวง LAN
const serverKeys = nacl.box.keyPair();
const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
api.get('/handshake', (req, res) => res.json({ key: Buffer.from(serverKeys.publicKey).toString('base64') }));
api.use(express.json({ limit: '100kb' }));

const MSG_TOKEN = 'ต้องใส่ token ก่อนจึงจะเรียกข้อมูลได้ (Header: X-API-Token)';

api.use((req, res, next) => {
  const token = req.get('x-api-token') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token) {
    guard(req);
    const cfg = store.getConnection();
    if (!cfg || !same(token.trim(), cfg.token)) { strike(req); fail(401, 'token ไม่ถูกต้อง', 'TOKEN'); }
    // token ใช้อ่านข้อมูลอย่างเดียว ไม่เปิดให้แก้ไขหรือดูค่าการเชื่อมต่อ
    if (req.method !== 'GET' || !req.path.startsWith('/systems')) fail(403, 'token นี้ใช้อ่านข้อมูลได้อย่างเดียว');
    req.reply = (data) => res.json({ ok: true, data });
    return next();
  }
  let pub;
  try { pub = new Uint8Array(Buffer.from(req.get('x-client-key') || '', 'base64')); } catch { pub = []; }
  if (pub.length !== 32) fail(401, MSG_TOKEN, 'TOKEN');
  const shared = nacl.box.before(pub, serverKeys.secretKey);
  res.sealed = (obj) => {
    const n = nacl.randomBytes(24);
    const c = nacl.box.after(new Uint8Array(Buffer.from(JSON.stringify(obj), 'utf8')), n, shared);
    res.json({ n: Buffer.from(n).toString('base64'), c: Buffer.from(c).toString('base64') });
  };
  if (req.method !== 'GET') {
    let opened = null;
    try {
      opened = nacl.box.open.after(new Uint8Array(Buffer.from(req.body.c, 'base64')), new Uint8Array(Buffer.from(req.body.n, 'base64')), shared);
    } catch { /* รูปแบบผิด ถือว่าถอดรหัสไม่ได้ */ }
    if (!opened) return res.status(400).json({ ok: false, code: 'REKEY', message: 'กุญแจเข้ารหัสหมดอายุ' });
    req.body = JSON.parse(Buffer.from(opened).toString('utf8')) || {};
  }
  req.clientKey = req.get('x-client-key');
  req.reply = (data) => res.sealed({ ok: true, data });
  req.sid = cookies(req).hny_sid;
  const s = sessions.get(sidKey(req.sid));
  if (s) {
    req.session = s;
    // ต่ออายุวันละครั้งก็พอ
    if (Date.now() - s.seen > 86400e3) { s.seen = Date.now(); saveSessions(); setCookie(req, res, 'hny_sid', req.sid, KEEP_S); }
  }
  next();
});

const h = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).then((d) => { if (!res.headersSent) req.reply(d ?? null); }).catch(next);
const needConn = () => store.getConnection() || fail(409, 'ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล');
const dbTry = async (fn) => { try { return await fn(); } catch (e) { if (e.status) throw e; fail(502, explain(e)); } };

// ---------- เข้าสู่ระบบ ----------
api.get('/auth/me', h((req) => ({
  user: req.session?.user || null,
  configured: !!store.getConnection(),
  hospital: req.session ? store.getConnection()?.hospname || '' : '',
  canResumeBms: !!cookies(req).hny_bms,
})));

api.post('/auth/login', h(async (req, res) => {
  guard(req);
  const cfg = needConn();
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!username || !password) fail(400, 'กรุณากรอก username และ password');
  const rows = await dbTry(() => withDb(cfg, async (c) => (await c.query('SELECT * FROM officer WHERE officer_login_name = ?', [username])).rows));
  // MD5 ถอดกลับไม่ได้ จึงแปลงรหัสที่กรอกเป็น MD5 แล้วเทียบกัน (HOSxP บางรุ่นแปลงเป็นตัวพิมพ์ใหญ่/เล็กก่อน)
  const hashes = [password, password.toUpperCase(), password.toLowerCase()].map(md5);
  const row = rows.find((r) => {
    const stored = String(r.officer_login_password_md5 || '').trim().toLowerCase();
    return stored && hashes.some((x) => same(x, stored));
  });
  if (!row) { strike(req); fail(401, 'username หรือ password ไม่ถูกต้อง'); }
  if (String(row.officer_active || 'Y').toUpperCase() === 'N') fail(403, 'บัญชีนี้ถูกปิดการใช้งานใน HOSxP');
  const user = { username, name: row.officer_name || username, via: 'officer' };
  startSession(req, res, { user, officerId: row.officer_id });
  return { user };
}));

api.post('/auth/bms', h(async (req, res) => {
  guard(req);
  const id = String(req.body.sessionId || cookies(req).hny_bms || '').trim();
  if (!id) fail(400, 'กรุณากรอก BMS Session ID');
  let s, conn, hosp;
  try {
    s = await bms.retrieveSession(id);
    conn = await bms.openApi(s.api);
    hosp = await readHospital(conn.query);
  } catch (e) {
    strike(req);
    setCookie(req, res, 'hny_bms', '', 0);
    fail(401, e.message);
  }
  const cfg = store.getConnection();
  // กันผู้ใช้ BMS Session ของโรงพยาบาลอื่นเข้ามาแก้ข้อมูลโรงพยาบาลนี้
  if (cfg && hosp.code !== cfg.hospcode) { strike(req); fail(403, `BMS Session นี้เป็นของสถานพยาบาล ${hosp.code || '-'} ไม่ตรงกับที่ตั้งค่าไว้ (${cfg.hospcode})`); }
  startSession(req, res, { user: s.user, api: s.api });
  setCookie(req, res, 'hny_bms', id, BMS_COOKIE_S);
  return { user: s.user };
}));

api.post('/auth/logout', h((req, res) => {
  if (sessions.delete(sidKey(req.sid))) saveSessions();
  setCookie(req, res, 'hny_sid', '', 0);
  setCookie(req, res, 'hny_bms', '', 0);
}));

// ---------- ตั้งค่าการเชื่อมต่อ ----------
// ครั้งแรกเปิดได้เลย หลังจากบันทึกแล้วต้อง login หรือยืนยันด้วยรหัสฐานข้อมูล/token เดิม ไม่เช่นนั้น token จะรั่วจากหน้านี้
const canConfigure = (req) => !store.getConnection() || !!req.session || (unlocks.get(req.clientKey) || 0) > Date.now();
const needConfigure = (req) => { if (!canConfigure(req)) fail(403, 'กรุณายืนยันตัวตนก่อนแก้ไขการเชื่อมต่อ', 'LOCKED'); };

api.get('/connection', h((req) => {
  if (!canConfigure(req)) return { locked: true };
  const c = store.getConnection();
  if (!c) return { locked: false, saved: null };
  const { password, ...rest } = c;
  return { locked: false, saved: { ...rest, hasPassword: !!password } };
}));

api.post('/connection/unlock', h((req) => {
  guard(req);
  const c = needConn();
  const secret = String(req.body.secret || '');
  if (!secret || !((c.password && same(secret, c.password)) || same(secret, c.token))) { strike(req); fail(401, 'รหัสผ่านฐานข้อมูลหรือ token ไม่ถูกต้อง'); }
  unlocks.set(req.clientKey, Date.now() + 15 * 60e3);
}));

function readConn(body) {
  const c = {
    type: body.type, host: String(body.host || '').trim(), port: Number(body.port),
    database: String(body.database || '').trim(), username: String(body.username || '').trim(), password: String(body.password || ''),
  };
  if (!['mysql', 'postgresql'].includes(c.type)) fail(400, 'กรุณาเลือกชนิดฐานข้อมูล');
  if (!c.host || !c.database || !c.username) fail(400, 'กรุณากรอก IP Server, Database และ username ให้ครบ');
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) fail(400, 'Port ต้องเป็นตัวเลข 1-65535');
  const old = store.getConnection();
  if (!c.password && old?.password) {
    // ใช้รหัสเดิมได้เฉพาะปลายทางเดิม ไม่ให้รหัสถูกส่งไปเซิร์ฟเวอร์อื่น
    if (['type', 'host', 'port', 'username'].every((k) => old[k] === c[k])) c.password = old.password;
    else fail(400, 'เปลี่ยนเซิร์ฟเวอร์หรือ username แล้ว กรุณากรอก password ใหม่');
  }
  return c;
}
const probe = (c) => dbTry(() => withDb(c, async (conn) => {
  const v = await conn.query('SELECT version() AS v');
  const hosp = await readHospital(conn.query);
  if (!hosp.code) fail(422, 'เชื่อมต่อได้ แต่ไม่พบรหัสสถานพยาบาลใน opdconfig');
  return { version: String(v.rows[0].v).split(',')[0], hospcode: hosp.code, hospname: hosp.name };
}));

api.post('/connection/test', h((req) => { needConfigure(req); return probe(readConn(req.body)); }));

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const genToken = (hospcode) => hospcode + Array.from(crypto.randomBytes(10), (b) => ALPHABET[b % 32]).join('');

api.post('/connection/token', h(async (req) => {
  needConfigure(req);
  const p = await probe(readConn(req.body));
  return { ...p, token: genToken(p.hospcode) };
}));

api.post('/connection', h(async (req) => {
  needConfigure(req);
  const c = readConn(req.body);
  const p = await probe(c);
  let token = String(req.body.token || '').trim();
  if (!token) token = genToken(p.hospcode);
  if (!token.startsWith(p.hospcode) || !/^[A-Z0-9]{10}$/.test(token.slice(p.hospcode.length))) {
    fail(400, `token ต้องขึ้นต้นด้วยรหัสสถานพยาบาล ${p.hospcode} ตามด้วยรหัส 10 หลัก กรุณากดสร้าง token ใหม่`);
  }
  store.setConnection({ ...c, hospcode: p.hospcode, hospname: p.hospname, token });
  sessions.clear();
  saveSessions(); // ให้ทุกคน login ใหม่กับฐานข้อมูลที่ตั้งล่าสุด
  unlocks.clear();
  return p;
}));

// ---------- ข้อมูลปรับปีใหม่ ----------
api.use('/systems', (req, res, next) => {
  if (req.clientKey && !req.session) fail(401, 'กรุณาเข้าสู่ระบบ', 'LOGIN');
  next();
});
api.param('sys', (req, res, next, sys) => (plan.SYSTEMS[sys] ? next() : next(Object.assign(new Error('ไม่พบเมนูนี้'), { status: 404 }))));

function settingsOf(sys) {
  // ค่าของปีก่อนที่ค้างอยู่ใช้ไม่ได้แล้ว ให้กลับไปค่าเริ่มต้น
  try { return plan.cleanSettings(store.state.settings[sys]); } catch { return plan.defaultSettings(); }
}
/** ใช้การเชื่อมต่อตรงก่อน ถ้ายังไม่ได้ตั้งค่าให้อ่านผ่าน BMS Session */
async function withSource(req, fn) {
  const cfg = store.getConnection();
  if (cfg) return dbTry(() => withDb(cfg, fn));
  if (req.session?.api) return dbTry(async () => fn(await bms.openApi(req.session.api)));
  return needConn();
}

api.get('/systems/:sys/topics', h(async (req) => {
  const settings = settingsOf(req.params.sys);
  const dialect = store.getConnection()?.type || (await withSource(req, async (c) => c.dialect));
  const sql = plan.manualSql(req.params.sys, dialect, settings.year);
  const base = new Date(Date.now() + 7 * 3600e3).getUTCFullYear() + 543;
  return { system: plan.SYSTEMS[req.params.sys], dialect, settings, years: [base, base + 1], topics: plan.TOPICS[req.params.sys].map((t) => ({ ...t, sql: sql[t.id] })) };
}));

api.put('/systems/:sys/topics', h((req) => {
  const settings = plan.cleanSettings(req.body);
  store.state.settings[req.params.sys] = settings;
  store.saveState();
  return { settings, pending: scheduler.list(req.params.sys).some((s) => s.status === 'pending') };
}));

api.get('/systems/:sys/compare', h(async (req) => {
  const settings = settingsOf(req.params.sys);
  return withSource(req, async (conn) => ({ settings, dialect: conn.dialect, readAt: new Date().toISOString(), items: await plan.buildPlan(conn, req.params.sys, settings) }));
}));

/** ผู้ดูแลระบบ = อยู่ในกลุ่มที่มี officer_task_id 77 ตรวจจากฐานข้อมูลทุกครั้ง เผื่อถูกถอนสิทธิ์หลัง login */
async function isAdmin(session) {
  const cfg = store.getConnection();
  if (!cfg || !session) return false;
  return withDb(cfg, async (conn) => {
    let ids = [session.officerId];
    if (session.user.via !== 'bms') {
      // login ไม่หมดเวลา จึงต้องเช็กว่าบัญชียังไม่ถูกปิด
      const { rows } = await conn.query('SELECT * FROM officer WHERE officer_id = ?', ids);
      if (!rows.length || String(rows[0].officer_active || 'Y').toUpperCase() === 'N') return false;
    } else {
      // BMS Session ให้มาเฉพาะรหัสแพทย์/บุคลากร จึงหา officer จากรหัสนั้น
      if (!session.user.username) return false;
      const { rows } = await conn.query('SELECT officer_id, officer_active FROM officer WHERE officer_doctor_code = ?', [session.user.username]);
      ids = rows.filter((r) => String(r.officer_active || 'Y').toUpperCase() !== 'N').map((r) => r.officer_id);
      if (ids.length !== 1) return false; // รหัสซ้ำหลายบัญชี ระบุตัวไม่ได้
    }
    const { rows } = await conn.query(`SELECT count(*) AS c FROM officer_group_task_access t
      INNER JOIN officer_group g ON g.officer_group_id = t.officer_group_id
      INNER JOIN officer_group_list l ON l.officer_group_id = g.officer_group_id
      WHERE t.officer_task_id = '77' AND l.officer_id = ?`, ids);
    return Number(rows[0].c) > 0;
  });
}
async function needAdmin(req) {
  if (!(await dbTry(() => isAdmin(req.session)))) fail(403, 'เฉพาะผู้ดูแลระบบเท่านั้นที่ตั้งเวลาหรือยกเลิกได้ กรุณาติดต่อ Admin ผู้ดูแลระบบ', 'NOT_ADMIN');
}

api.get('/systems/:sys/schedules', h(async (req) => ({
  // ฐานข้อมูลล่มอยู่ก็ยังต้องดูสถานะและประวัติได้
  isAdmin: await isAdmin(req.session).catch(() => false),
  canSchedule: !!store.getConnection(), settings: settingsOf(req.params.sys), schedules: scheduler.list(req.params.sys),
})));
api.post('/systems/:sys/schedules', h(async (req) => {
  if (!store.getConnection()) fail(409, 'ต้องตั้งค่าการเชื่อมต่อฐานข้อมูลก่อน จึงจะตั้งเวลาได้');
  await needAdmin(req);
  return scheduler.create({ system: req.params.sys, date: req.body.date, time: req.body.time, settings: settingsOf(req.params.sys), user: req.session.user.name });
}));
api.delete('/systems/:sys/schedules/:id', h(async (req) => {
  await needAdmin(req);
  scheduler.cancel(req.params.sys, req.params.id, req.session.user.name);
}));

api.use(() => fail(404, 'ไม่พบเส้น API นี้'));
api.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || 500;
  if (status === 500) console.error(err);
  const body = { ok: false, code: err.code && err.status ? err.code : undefined, message: status === 500 ? 'เกิดข้อผิดพลาดในระบบ' : err.message };
  res.status(status);
  if (res.sealed) res.sealed(body); else res.json(body);
});

app.listen(PORT, () => {
  console.log(`BMS Happy Newyear พร้อมใช้งานที่ http://localhost:${PORT}`);
  scheduler.start();
}).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `port ${PORT} ถูกใช้งานอยู่แล้ว` : e); process.exit(1); });
