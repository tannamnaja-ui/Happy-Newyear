'use strict';
/** ตัวตั้งเวลา ทำงานในเซิร์ฟเวอร์ ไม่ต้องเปิดหน้าเว็บค้างไว้ */
const crypto = require('crypto');
const store = require('./store');
const { withDb, explain, readHospital } = require('./db');
const { applyPlan } = require('./plan');

const GRACE_MS = 12 * 3600e3; // ถ้าเครื่องปิดอยู่ตอนถึงเวลา เปิดกลับมาภายใน 12 ชม. ยังรันให้
const RETRY_MS = 60e3;
let busy = false;

const list = (system) => store.state.schedules.filter((s) => s.system === system).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

function create({ system, date, time, settings, user }) {
  const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) fail('กรุณาระบุวันที่และเวลาให้ครบ');
  const at = new Date(`${date}T${time}:00+07:00`);
  // JS เลื่อนวันที่ที่ไม่มีจริงให้เอง (31 ก.พ. -> 3 มี.ค.) จึงต้องเทียบกลับ
  if (isNaN(at) || new Date(at.getTime() + 7 * 3600e3).toISOString().slice(0, 16) !== `${date}T${time}`) fail('วันที่หรือเวลาไม่ถูกต้อง');
  if (at <= new Date()) fail('เวลาที่ตั้งผ่านไปแล้ว กรุณาเลือกเวลาในอนาคต');
  if (list(system).some((s) => ['pending', 'running'].includes(s.status))) fail('มีรายการที่ตั้งเวลาไว้แล้ว กรุณายกเลิกรายการเดิมก่อน');
  const item = {
    id: crypto.randomUUID(), system, runAt: at.toISOString(), settings, hospcode: store.getConnection().hospcode,
    status: 'pending', createdAt: new Date().toISOString(), createdBy: user, message: '', result: null,
  };
  store.state.schedules.push(item);
  store.saveState();
  return item;
}

function cancel(system, id, user) {
  const s = store.state.schedules.find((x) => x.id === id && x.system === system);
  if (!s || s.status !== 'pending') throw Object.assign(new Error('ยกเลิกไม่ได้ รายการนี้ไม่ได้อยู่ในสถานะรอ'), { status: 409 });
  Object.assign(s, { status: 'cancelled', finishedAt: new Date().toISOString(), message: `ยกเลิกโดย ${user}` });
  store.saveState();
}

async function run(s) {
  const finish = (status, message, result = null) => Object.assign(s, { status, message, result, finishedAt: new Date().toISOString() });
  const cfg = store.getConnection();
  if (Date.now() - new Date(s.runAt) > GRACE_MS) return finish('missed', 'เลยเวลาเกิน 12 ชั่วโมง จึงไม่รันให้ กรุณาตรวจสอบแล้วตั้งเวลาใหม่');
  if (!cfg || cfg.hospcode !== s.hospcode) return finish('failed', 'การเชื่อมต่อถูกเปลี่ยนเป็นคนละโรงพยาบาลหลังตั้งเวลา จึงไม่รัน');
  s.status = 'running';
  store.saveState();
  let connected = false;
  try {
    const items = await withDb(cfg, async (conn) => {
      const h = await readHospital(conn.query);
      connected = true;
      if (h.code !== s.hospcode) throw new Error('รหัสสถานพยาบาลในฐานข้อมูลไม่ตรงกับตอนตั้งเวลา จึงไม่รัน');
      return applyPlan(conn, s.system, s.settings);
    });
    const n = items.filter((i) => i.status === 'applied').length;
    const b = items.filter((i) => ['blocked', 'missing'].includes(i.status)).length;
    finish('done', `เปลี่ยนข้อมูลแล้ว ${n} รายการ${b ? ` มี ${b} รายการที่ไม่ได้ปรับ กรุณาตรวจสอบ` : ''}`, items);
  } catch (e) {
    if (!connected) {
      s.status = 'pending';
      s.nextTry = Date.now() + RETRY_MS;
      s.message = `เชื่อมต่อไม่ได้ กำลังลองใหม่ทุก 1 นาที: ${explain(e)}`;
    } else finish('failed', `ไม่สำเร็จ และยกเลิกการเปลี่ยนแปลงแล้ว: ${explain(e)}`);
  }
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    for (const s of store.state.schedules) {
      if (s.status !== 'pending' || new Date(s.runAt) > new Date() || (s.nextTry || 0) > Date.now()) continue;
      await run(s);
      store.saveState();
      console.log(`[ตั้งเวลา] ${s.system} ${s.status}: ${s.message}`);
    }
  } catch (e) { console.error('[ตั้งเวลา]', e); } finally { busy = false; }
}

function start() {
  // โปรแกรมปิดไประหว่างรัน: กลับไปรันใหม่ได้ เพราะรายการที่ปรับแล้วจะถูกข้ามเอง
  for (const s of store.state.schedules) if (s.status === 'running') s.status = 'pending';
  tick();
  setInterval(tick, 5000);
}

module.exports = { list, create, cancel, start };
