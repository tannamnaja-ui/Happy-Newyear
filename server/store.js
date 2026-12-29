'use strict';
/** เก็บค่าการเชื่อมต่อ / ค่าหัวข้อ / ตารางเวลา ลงไฟล์ในโฟลเดอร์ data (ค่าลับเข้ารหัส AES-256-GCM) */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DIR, { recursive: true });

const KEY_FILE = path.join(DIR, 'secret.key');
const CONFIG_FILE = path.join(DIR, 'connection.json');
const STATE_FILE = path.join(DIR, 'state.json');
const SESSION_FILE = path.join(DIR, 'sessions.json');

function loadKey() {
  if (!fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
}
const KEY = loadKey();

function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function open(b64) {
  const raw = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

/** เขียนไฟล์ชั่วคราวแล้วค่อย rename เพื่อไม่ให้ไฟล์เสียถ้าไฟดับกลางคัน */
function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

let connection = null;
{
  const raw = readJson(CONFIG_FILE, null);
  if (raw) {
    try {
      connection = { ...raw, password: open(raw.password), token: open(raw.token) };
    } catch {
      console.error('อ่านค่าการเชื่อมต่อเดิมไม่ได้ (secret.key ไม่ตรงกัน) กรุณาตั้งค่าใหม่');
    }
  }
}
const state = readJson(STATE_FILE, { settings: {}, schedules: [] });

module.exports = {
  getConnection: () => connection,
  setConnection(c) {
    writeJson(CONFIG_FILE, { ...c, password: seal(c.password), token: seal(c.token) });
    connection = c;
  },
  state,
  /** การ login ที่จำไว้ เข้ารหัสทั้งก้อน ไฟล์เสียให้เริ่มใหม่ (ต้อง login อีกครั้ง) */
  loadSessions() {
    try { return JSON.parse(open(readJson(SESSION_FILE, null).sealed)); } catch { return []; }
  },
  saveSessions: (entries) => writeJson(SESSION_FILE, { sealed: seal(JSON.stringify(entries)) }),
  saveState: () => writeJson(STATE_FILE, state),
};
