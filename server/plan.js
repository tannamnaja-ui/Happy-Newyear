'use strict';
/**
 * กติกาปรับเลขขึ้นปีใหม่ ใช้ตัวเดียวกันทั้งตอนแสดงเปรียบเทียบและตอนรันจริง อ้างอิง
 *  - คู่มือการปรับตั้งค่าเริ่มต้นโปรแกรม HOSxP XE เมื่อขึ้นปีใหม่ (manual_bms-hosxpxe_66)
 *  - คู่มือการปรับตั้งค่าเริ่มต้นโปรแกรม BMS-HOSxP เมื่อขึ้นปีใหม่ (manual_bms-hosxpv3_66)
 *  - คำสั่งสำหรับปรับ Serial เมื่อขึ้นปีใหม่ BMS-HOSxP XE (ส่วน serial HN และ sequence ของ PostgreSQL)
 *
 * หลักสำคัญ: ไม่ลดค่าเลขที่รันอยู่เด็ดขาด เพราะจะทำให้เลขซ้ำ
 */
const SYSTEMS = { xe: 'HOSxP XE', v3: 'HOSxP V3' };

const MODE_XE = [['auto', 'ตรวจให้อัตโนมัติจากเลขล่าสุด'], ['yes', 'HN ขึ้นต้นด้วย พ.ศ. (ปรับ)'], ['no', 'HN ไม่ขึ้นต้นด้วย พ.ศ. (ไม่ปรับ)']];
const MODE_V3 = [['auto', 'ตรวจให้อัตโนมัติจากเลขล่าสุด'], ['yes', 'ใช้ Serial Counter (ปรับ)'], ['no', 'ใช้ปี พ.ศ. นำหน้า โปรแกรมเปลี่ยนให้เอง (ไม่ปรับ)']];
const TOPICS = {
  xe: [
    { id: 'hn', title: 'หมายเลข HN', page: 'หน้า 2-3', note: 'กำหนด HN เริ่มต้นของปีที่ opdconfig.hnstartnumber และเลขล่าสุดในตาราง serial ถ้า HN ไม่ขึ้นต้นด้วย พ.ศ. ไม่ต้องปรับ จะรันต่อไปเรื่อย ๆ', modes: MODE_XE },
    { id: 'an', title: 'หมายเลข AN', page: 'หน้า 4', note: 'ถึงวันที่ 1 มกราคม โปรแกรมเปลี่ยนให้อัตโนมัติ ไม่ต้องกำหนดเพิ่ม', auto: true },
    { id: 'dn', title: 'หมายเลข DN', page: 'หน้า 4', note: 'ถึงวันที่ 1 มกราคม โปรแกรมเปลี่ยนให้อัตโนมัติ ไม่ต้องกำหนดเพิ่ม', auto: true },
    { id: 'refer', title: 'หมายเลข REFER', page: 'หน้า 4-6', note: 'เลขรับเข้า (refer in) ตั้งที่ i_refer_number ส่วนเลขส่งต่อ (refer out) เพิ่มแถว refer_out_number_ปี ใช้เมื่อเปิดค่า "เลขที่ Refer ไปสถานพยาบาลอื่น ออกตามปีงบประมาณ" เป็น Y ถ้าใช้ PostgreSQL แล้วเลขส่งต่อไม่ขึ้น ให้ใช้คำสั่ง CREATE SEQUENCE ในคู่มือหน้า 6' },
    { id: 'xn', title: 'หมายเลข XN', page: 'หน้า 7', note: 'เพิ่มแถว xn-ปี ค.ศ. ในตาราง serial' },
  ],
  v3: [
    { id: 'hn', title: 'หมายเลข HN', page: 'หน้า 2-3', note: 'ดูที่ system setting: ถ้าใช้ปี พ.ศ. ตามด้วยลำดับ โปรแกรมเปลี่ยนให้เอง ถ้าใช้ Serial Counter ต้องกำหนดเลขใหม่ในตาราง serial', modes: MODE_V3 },
    { id: 'an', title: 'หมายเลข AN', page: 'หน้า 4-5', note: 'ดูที่ system setting: ถ้าใช้ปี พ.ศ. นำหน้า โปรแกรมเปลี่ยนให้เอง ถ้าใช้ Serial Counter ต้องกำหนดเลขใหม่ในตาราง serial', modes: MODE_V3 },
    { id: 'dn', title: 'หมายเลข DN', page: 'หน้า 6', note: 'เพิ่มแถว dn-ปี พ.ศ. ในตาราง serial' },
    { id: 'refer', title: 'หมายเลข REFER', page: 'หน้า 7-10', note: 'เลขรับเข้า (refer in) ตั้งที่ i_refer_number และเลขส่งต่อ (refer out) ตั้งที่ o_refer_number' },
    { id: 'xn', title: 'หมายเลข XN', page: 'หน้า 11', note: 'เพิ่มแถว xn-ปี พ.ศ. ในตาราง serial' },
  ],
};

function thaiNow() {
  const d = new Date(Date.now() + 7 * 3600e3);
  return { year: d.getUTCFullYear() + 543, month: d.getUTCMonth() + 1 };
}
/** ครึ่งปีหลัง = เตรียมปีหน้า, ครึ่งปีแรก = ปีปัจจุบัน (เผื่อปรับย้อนหลัง) */
function defaultSettings() {
  const { year, month } = thaiNow();
  return { year: month >= 7 ? year + 1 : year, hnMode: 'auto', anMode: 'auto', hn: true, an: true, dn: true, refer: true, xn: true };
}
function cleanSettings(input) {
  const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
  const { year } = thaiNow();
  const y = Number(input?.year);
  if (y !== year && y !== year + 1) bad(`เลือกปีได้เฉพาะ ${year} หรือ ${year + 1}`);
  const out = { year: y };
  for (const k of ['hnMode', 'anMode']) {
    if (!['auto', 'yes', 'no'].includes(input[k])) bad('รูปแบบการออกเลขไม่ถูกต้อง');
    out[k] = input[k];
  }
  for (const k of ['hn', 'an', 'dn', 'refer', 'xn']) out[k] = !!input[k];
  return out;
}

const digits = (v) => (v === null || v === undefined ? '' : String(v).trim().replace(/\.0*$/, ''));
const isNum = (s) => /^\d+$/.test(s);
const yearParts = (be) => ({ yy: String(be % 100).padStart(2, '0'), prev: String((be - 1) % 100).padStart(2, '0'), ce: be - 543 });

/**
 * เลขแรกที่ออกจริงต้องเป็น ...001 เสมอ
 *  - ตาราง serial / hnstartnumber: HOSxP บวก 1 ให้ก่อนใช้ จึงตั้งเป็นเลขก่อนหน้า เช่น 7000000
 *  - sequence ของ PostgreSQL: ใช้เลขที่ตั้งเป็นเลขแรกเลย จึงตั้งเป็น 7000001
 */
const startNo = (yy, len) => yy + '0'.repeat(len - 2);
const seqNo = (no) => no.slice(0, -1) + '1';

/** เลขขึ้นต้นด้วย พ.ศ. หรือไม่ ดูจากเลขล่าสุด (9 หลัก) หรือเทียบกับเลขเริ่มต้นที่เคยตั้งไว้ */
function isYearPrefixed(cur, start, { yy, prev }) {
  const prefix = [prev, yy].find((p) => cur.startsWith(p));
  if (!prefix || cur.length < 7) return false;
  return cur.length === 9 || (start.length === cur.length && new RegExp(`^(${prev}|${yy})0+1?$`).test(start));
}

async function hasTable(conn, name) {
  const schema = conn.dialect === 'postgresql' ? 'table_schema = ANY (current_schemas(false))' : 'table_schema = database()';
  const { rows } = await conn.query(`SELECT table_name AS t FROM information_schema.tables WHERE ${schema} AND table_name = ?`, [name]);
  return rows.length > 0;
}

/** คำสั่งตามคู่มือสำหรับแสดงในหน้าหัวข้อ (ยังไม่ได้อิงค่าจริงในฐานข้อมูล) */
function manualSql(system, dialect, be) {
  const { yy, ce } = yearParts(be);
  const set = (name, no) => `update serial set serial_no='${no}' where name='${name}';`;
  const ins = (name, no) => `insert into serial (name,serial_no) values ('${name}',${no});`;
  const seq = (name, no) => (dialect === 'postgresql' ? [`alter sequence ${name} restart with ${seqNo(no)};`] : []);
  if (system === 'v3') {
    return {
      hn: [set('HN', startNo(yy, 9)), ...seq('hosxp_seqhn', startNo(yy, 9))],
      an: [set('AN', startNo(yy, 9)), ...seq('hosxp_seqan', startNo(yy, 9))], dn: [ins('dn-' + be, startNo(yy, 7))],
      refer: [set('i_refer_number', startNo(yy, 7)), ...seq('hosxp_seqi_refer_number', startNo(yy, 7)),
        set('o_refer_number', startNo(yy, 7)), ...seq('hosxp_seqo_refer_number', startNo(yy, 7))], xn: [ins('xn-' + be, startNo(yy, 7))],
    };
  }
  return {
    hn: [`update opdconfig set hnstartnumber='${startNo(yy, 9)}';`, set('HN', startNo(yy, 9)), ...seq('hosxp_seqhn', startNo(yy, 9))],
    an: [], dn: [],
    refer: [set('i_refer_number', startNo(yy, 6)), ...seq('hosxp_seqi_refer_number', startNo(yy, 6)), ins('refer_out_number_' + yy, 1)],
    xn: [ins('xn-' + ce, startNo(yy, 7))],
  };
}

/**
 * เลขที่ขึ้นต้นด้วย พ.ศ. (เต็ม 2569... หรือย่อ 69...) คืนเลขเริ่มต้นของปีใหม่ในรูปแบบเดิม ถ้าไม่ใช่คืน null
 * maxAge = รับเลขของปีเก่าย้อนหลังได้กี่ปี เผื่อปีก่อน ๆ ไม่ได้ปรับ
 */
function yearStart(old, year, maxAge) {
  const within = (age, max) => age >= 0 && age <= max;
  if (old.length >= 7 && within(year - Number(old.slice(0, 4)), maxAge)) return year + '0'.repeat(old.length - 4);
  const age = (year % 100) - Number(old.slice(0, 2));
  if (old.length >= 5 && within(age, old.length === 5 ? Math.min(1, maxAge) : maxAge)) return startNo(String(year % 100).padStart(2, '0'), old.length);
  return null;
}

/**
 * อ่านค่าปัจจุบันแล้วคำนวณค่าใหม่
 * status: change = จะเปลี่ยน | done = เป็นค่าใหม่แล้ว | skip = ไม่ต้องทำ | blocked = ไม่ทำเพราะเสี่ยงเลขซ้ำ
 *         missing = ไม่พบแถว | auto = ระบบปรับเอง
 */
async function buildPlan(conn, system, settings, { lock = false } = {}) {
  const pg = conn.dialect === 'postgresql';
  const parts = yearParts(settings.year);
  const { yy, ce } = parts;
  const items = [];
  const add = (topic, label, source, current, next, status, reason, sql = '', extra = {}) =>
    items.push({ topic, label, source, current: current || null, next: next || null, status, reason, sql, ...extra });

  const readSerial = async (name) => {
    const { rows } = await conn.query(`SELECT serial_no FROM serial WHERE name = ?${lock ? ' FOR UPDATE' : ''}`, [name]);
    return rows.length ? digits(rows[0].serial_no) || '0' : null;
  };

  /** ปรับค่าขึ้น โดยไม่ยอมให้ลดลง */
  const raise = (topic, label, source, current, next, sql, extra) => {
    if (current === null) return add(topic, label, source, null, next, 'missing', 'ไม่พบแถวนี้ในฐานข้อมูล คำสั่งตามคู่มือจะไม่มีผล');
    if (current !== '' && !isNum(current)) return add(topic, label, source, current, next, 'blocked', 'ค่าปัจจุบันไม่ใช่ตัวเลข กรุณาตรวจสอบเอง');
    const cur = BigInt(current || 0), nxt = BigInt(next);
    if (cur === nxt || (cur > nxt && current.length === next.length && current.startsWith(next.startsWith(yy) ? yy : String(settings.year)))) {
      return add(topic, label, source, current, current, 'done', 'เป็นเลขของปีใหม่แล้ว');
    }
    if (cur > nxt) return add(topic, label, source, current, next, 'blocked', 'ค่าปัจจุบันสูงกว่าค่าใหม่ ถ้าปรับลงเลขจะซ้ำ จึงไม่ปรับ');
    add(topic, label, source, current, next, 'change', '', sql, extra);
  };

  const sequence = async (topic, seqName, next) => {
    if (!pg) return;
    const label = `sequence ${seqName}`;
    const { rows } = await conn.query('SELECT sequence_schema AS s, sequence_name AS n FROM information_schema.sequences WHERE lower(sequence_name) = ?', [seqName]);
    if (!rows.length) return add(topic, label, 'sequence', null, null, 'skip', 'ไม่มี sequence นี้ ข้ามได้ตามคู่มือ');
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const full = `${q(rows[0].s)}.${q(rows[0].n)}`;
    const cur = await conn.query(`SELECT last_value AS v FROM ${full}`);
    raise(topic, label, 'sequence', digits(cur.rows[0].v), next, `ALTER SEQUENCE ${full} RESTART WITH ${next};`, { optional: true });
  };

  const insertSerial = async (topic, label, name, prevName, manual, plain) => {
    const cur = await readSerial(name);
    if (cur !== null) return add(topic, label, `serial: ${name}`, cur, cur, 'done', 'มีเลขของปีใหม่อยู่แล้ว');
    // ใช้รูปแบบเดียวกับแถวของปีก่อน ถ้าไม่มีแถวปีก่อนจึงใช้รูปแบบตามคู่มือ
    const old = await readSerial(prevName);
    let value = manual;
    let how = `เพิ่มแถวใหม่ ใช้รูปแบบตามคู่มือ (ไม่พบ ${prevName})`;
    if (old !== null && isNum(old)) {
      // XN/DN 5 หลักอาจเป็นจำนวนจริงของทั้งปี จึงถือเป็น พ.ศ. นำหน้าตั้งแต่ 6 หลัก ส่วน refer ตั้งแต่ 5 หลัก
      value = (old.length >= 6 || topic === 'refer') && yearStart(old, settings.year, 1) || plain;
      how = `เพิ่มแถวใหม่ รูปแบบเดียวกับปีก่อน (${prevName} = ${old})`;
    }
    add(topic, label, `serial: ${name}`, null, value, 'change', how, `INSERT INTO serial (name, serial_no) VALUES ('${name}', ${value});`);
  };

  const off = (topic, label) => add(topic, label, '-', null, null, 'skip', 'ปิดหัวข้อนี้ไว้');
  const autoItem = (topic, label) => add(topic, label, '-', null, null, 'auto', 'ไม่ต้องปรับ ขึ้นปีใหม่โปรแกรมปรับให้เอง');
  const raiseSerial = (topic, label, name, current, next) =>
    raise(topic, label, `serial: ${name}`, current, next, `UPDATE serial SET serial_no = '${next}' WHERE name = '${name}';`);

  /** HN และ AN: ปรับเฉพาะแห่งที่เลขขึ้นต้นด้วย พ.ศ. คงจำนวนหลักเดิม และไม่ปรับถ้ามีเลขของปีใหม่ถูกใช้ไปแล้ว */
  const yearNumber = async (topic, name, mode, table, withStart) => {
    const cur = await readSerial(name);
    let start = null;
    if (withStart) {
      const { rows } = await conn.query('SELECT hnstartnumber FROM opdconfig LIMIT 1');
      if (rows.length) start = digits(rows[0].hnstartnumber);
    }
    if (mode === 'no' || (mode === 'auto' && !isYearPrefixed(cur || '', start || '', parts))) {
      return add(topic, `เลข ${name} ล่าสุด`, `serial: ${name}`, cur, null, 'skip', mode === 'no'
        ? 'เลือกไว้ว่าไม่ต้องปรับ' : `ตรวจแล้วเลขล่าสุดไม่ได้ขึ้นต้นด้วย พ.ศ. (${parts.prev}) จึงไม่ปรับ`);
    }
    const len = cur && cur.length >= 5 ? cur.length : 9;
    const next = startNo(yy, len);
    const from = items.length;
    if (withStart) raise(topic, `เลข ${name} เริ่มต้น`, 'opdconfig.hnstartnumber', start, next, `UPDATE opdconfig SET hnstartnumber = '${next}';`);
    const serialAt = items.length;
    raiseSerial(topic, `เลข ${name} ล่าสุด`, name, cur, next);
    await sequence(topic, `hosxp_seq${name.toLowerCase()}`, seqNo(next));
    if (items[serialAt].status === 'change' && await hasTable(conn, table)) {
      const col = name.toLowerCase();
      const r = await conn.query(`SELECT count(*) AS c FROM ${table} WHERE ${col} >= ? AND ${col} <= ? AND length(${col}) = ${len}`, [next, yy + '9'.repeat(len - 2)]);
      const n = Number(r.rows[0].c);
      if (n) for (const it of items.slice(from)) if (it.status === 'change') {
        Object.assign(it, { status: 'blocked', sql: '', reason: `มี ${name} ขึ้นต้นด้วย ${yy} ถูกใช้แล้ว ${n} รายการ ถ้าปรับเลขอาจซ้ำ` });
      }
    }
  };

  /** เลข refer: พ.ศ. นำหน้า = ขึ้นปีใหม่โดยคงจำนวนหลักเดิม, เลขรันต่อเนื่อง = คงไว้ไม่ปรับ, ยังไม่เคยใช้ = ตามคู่มือ */
  const refer = async (label, name, manualLen) => {
    const cur = await readSerial(name);
    const used = cur !== null && isNum(cur) && BigInt(cur) > 0n;
    const next = used ? yearStart(cur, settings.year, 5) : startNo(yy, manualLen);
    if (!next) {
      return add('refer', label, `serial: ${name}`, cur, null, 'skip', 'เลขเดิมไม่ได้ขึ้นต้นด้วย พ.ศ. คงรูปแบบเดิมให้รันต่อไป');
    }
    raiseSerial('refer', label, name, cur, next);
    await sequence('refer', `hosxp_seq${name}`, seqNo(next));
  };

  const v3 = system === 'v3';
  if (!settings.hn) off('hn', 'HN');
  else await yearNumber('hn', 'HN', settings.hnMode, 'patient', !v3);

  if (!v3) autoItem('an', 'AN');
  else if (!settings.an) off('an', 'AN');
  else await yearNumber('an', 'AN', settings.anMode, 'ipt', false);

  if (!v3) autoItem('dn', 'DN');
  else if (!settings.dn) off('dn', 'DN');
  else await insertSerial('dn', `เลข DN ปี ${settings.year}`, `dn-${settings.year}`, `dn-${settings.year - 1}`, startNo(yy, 7), '0');

  if (!settings.refer) off('refer', 'REFER');
  else {
    await refer('เลขรับเข้า (refer in)', 'i_refer_number', v3 ? 7 : 6);
    if (v3) {
      await refer('เลขส่งต่อ (refer out)', 'o_refer_number', 7);
    } else {
      await insertSerial('refer', `เลขส่งต่อ (refer out) ปี ${settings.year}`, `refer_out_number_${yy}`, `refer_out_number_${parts.prev}`, '1', '1');
    }
  }

  if (!settings.xn) off('xn', 'XN');
  else await insertSerial('xn', `เลข XN ปี ${settings.year}`, `xn-${v3 ? settings.year : ce}`, `xn-${(v3 ? settings.year : ce) - 1}`, startNo(yy, 7), '0');
  return items;
}

/** รันจริงใน transaction เดียว อ่านค่าล่าสุดใหม่อีกครั้งก่อนเปลี่ยนเสมอ */
async function applyPlan(conn, system, settings) {
  await conn.query(conn.dialect === 'postgresql' ? 'BEGIN' : 'START TRANSACTION');
  try {
    const items = await buildPlan(conn, system, settings, { lock: true });
    for (const it of items) {
      if (it.status !== 'change') continue;
      const sql = it.sql.replace(/;$/, '');
      if (it.optional) {
        // คู่มือ: ถ้า alter sequence แล้ว error ให้ข้ามไปได้เลย
        await conn.query('SAVEPOINT seq');
        try { await conn.query(sql); it.status = 'applied'; }
        catch (e) { await conn.query('ROLLBACK TO SAVEPOINT seq'); it.status = 'skip'; it.reason = `ข้ามตามคู่มือ: ${e.message}`; }
      } else {
        const r = await conn.query(sql);
        if (!r.affected) throw new Error(`คำสั่งไม่มีผลกับข้อมูล: ${it.label}`);
        it.status = 'applied';
      }
    }
    await conn.query('COMMIT');
    return items;
  } catch (e) {
    await conn.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

module.exports = { SYSTEMS, TOPICS, defaultSettings, cleanSettings, manualSql, buildPlan, applyPlan, isYearPrefixed };
