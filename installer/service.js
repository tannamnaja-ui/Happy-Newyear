'use strict';
/** ตัวเริ่มโปรแกรมเมื่อติดตั้งด้วย setup: เก็บข้อมูลไว้ที่ ProgramData และเขียน log ลงไฟล์แทนหน้าต่าง command prompt */
const fs = require('fs');
const path = require('path');
const util = require('util');

const base = process.env.HNY_HOME || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Happy-Newyear');
process.env.DATA_DIR = path.join(base, 'data');
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });

const LOG = path.join(base, 'service.log');
try { if (fs.statSync(LOG).size > 5e6) fs.renameSync(LOG, LOG + '.old'); } catch { /* ยังไม่มี log */ }
const write = (...a) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${util.format(...a)}\n`); } catch { /* เขียน log ไม่ได้ ไม่ให้กระทบงานหลัก */ } };
console.log = write;
console.error = write;
process.on('uncaughtException', (e) => { write(e); process.exit(1); });

require('../server/index.js');
