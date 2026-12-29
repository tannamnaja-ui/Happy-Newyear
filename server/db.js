'use strict';
/** ชั้นเชื่อมต่อฐานข้อมูล MySQL / PostgreSQL ใช้ ? เป็นตัวแทนพารามิเตอร์เหมือนกันทั้งสองแบบ */
const mysql = require('mysql2/promise');
const { Client } = require('pg');

const CONNECT_MS = 8000;
const QUERY_MS = 30000;

async function openConn(cfg) {
  if (cfg.type === 'postgresql') {
    const c = new Client({
      host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.username, password: cfg.password,
      connectionTimeoutMillis: CONNECT_MS, statement_timeout: QUERY_MS, application_name: 'BMS Happy Newyear',
    });
    c.on('error', () => {}); // การหลุดกลางคันจะไปโผล่เป็น error ของ query อยู่แล้ว
    await c.connect();
    return {
      dialect: 'postgresql',
      async query(sql, params = []) {
        let i = 0;
        const r = await c.query(sql.replace(/\?/g, () => '$' + ++i), params);
        return { rows: r.rows || [], affected: r.rowCount };
      },
      close: () => c.end().catch(() => {}),
    };
  }
  const c = await mysql.createConnection({
    host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.username, password: cfg.password,
    connectTimeout: CONNECT_MS, charset: 'utf8', supportBigNumbers: true, bigNumberStrings: true, dateStrings: true,
  });
  c.on('error', () => {});
  return {
    dialect: 'mysql',
    async query(sql, params = []) {
      const [r] = await c.query({ sql, timeout: QUERY_MS }, params);
      return Array.isArray(r) ? { rows: r, affected: r.length } : { rows: [], affected: r.affectedRows };
    },
    close: async () => { try { await c.end(); } catch { c.destroy(); } },
  };
}

async function withDb(cfg, fn) {
  const conn = await openConn(cfg);
  try { return await fn(conn); } finally { await conn.close(); }
}

/** แปล error ของไดรเวอร์เป็นข้อความที่คนใช้งานแก้ไขต่อได้ */
function explain(err) {
  const code = err && (err.code || (err.errors && err.errors[0] && err.errors[0].code));
  const map = {
    ECONNREFUSED: 'เซิร์ฟเวอร์ปฏิเสธการเชื่อมต่อ ตรวจสอบ IP Server และ Port',
    ETIMEDOUT: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ภายในเวลาที่กำหนด ตรวจสอบ IP Server และ Firewall',
    EHOSTUNREACH: 'ไปไม่ถึง IP Server ตรวจสอบระบบเครือข่าย',
    ENOTFOUND: 'ไม่พบ IP Server นี้',
    ER_ACCESS_DENIED_ERROR: 'username หรือ password ของฐานข้อมูลไม่ถูกต้อง',
    ER_DBACCESS_DENIED_ERROR: 'ผู้ใช้นี้ไม่มีสิทธิ์เข้าฐานข้อมูลที่ระบุ',
    ER_BAD_DB_ERROR: 'ไม่พบชื่อ Database นี้',
    '28P01': 'username หรือ password ของฐานข้อมูลไม่ถูกต้อง',
    '28000': 'เซิร์ฟเวอร์ไม่อนุญาตให้ผู้ใช้/เครื่องนี้เชื่อมต่อ (pg_hba.conf)',
    '3D000': 'ไม่พบชื่อ Database นี้',
    '42P01': 'ไม่พบตารางที่ต้องใช้ ฐานข้อมูลนี้อาจไม่ใช่ HOSxP',
    ER_NO_SUCH_TABLE: 'ไม่พบตารางที่ต้องใช้ ฐานข้อมูลนี้อาจไม่ใช่ HOSxP',
    '42501': 'ผู้ใช้ฐานข้อมูลนี้ไม่มีสิทธิ์ทำรายการ',
    ER_TABLEACCESS_DENIED_ERROR: 'ผู้ใช้ฐานข้อมูลนี้ไม่มีสิทธิ์ทำรายการ',
  };
  if (map[code]) return map[code];
  if (/timeout/i.test((err && err.message) || '')) return map.ETIMEDOUT;
  return (err && err.message) || 'เกิดข้อผิดพลาดกับฐานข้อมูล';
}

async function readHospital(query) {
  const { rows } = await query('SELECT hospitalcode, hospitalname FROM opdconfig LIMIT 1');
  const r = rows[0] || {};
  return { code: String(r.hospitalcode || '').trim(), name: String(r.hospitalname || '').trim() };
}

module.exports = { withDb, explain, readHospital };
