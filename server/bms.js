'use strict';
/** BMS Session ตาม BMS-SESSION-SPECIFICATION.md (ใช้อ่านข้อมูลเท่านั้น ไม่ส่งคำสั่งแก้ไขผ่านช่องทางนี้) */
const PASTE_URL = process.env.BMS_PASTEJSON_URL || 'https://hosxp.net/phapi/PasteJSON';
const TIMEOUT = 30000;

async function getJson(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    throw new Error('ติดต่อ HOSxP API ไม่ได้ ตรวจสอบอินเทอร์เน็ตของเครื่องเซิร์ฟเวอร์');
  }
  if (res.status === 401) throw new Error('BMS Session ไม่ได้รับอนุญาต (401)');
  if (res.status === 502) throw new Error('เชื่อมต่อ tunnel ของโรงพยาบาลไม่ได้ (502)');
  try { return await res.json(); } catch { throw new Error('HOSxP API ตอบกลับในรูปแบบที่อ่านไม่ได้'); }
}

async function retrieveSession(id) {
  const body = await getJson(`${PASTE_URL}?Action=GET&code=${encodeURIComponent(id)}`);
  const code = Number(body.MessageCode);
  if (code === 500) throw new Error('BMS Session หมดอายุหรือไม่ถูกต้อง');
  if (code !== 200) throw new Error(body.Message || `ตรวจสอบ BMS Session ไม่สำเร็จ (${code})`);
  const kv = body.result?.key_value || {};
  const ui = body.result?.user_info || {};
  const url = kv['hosxp.api_url'] || ui['hosxp.api_url'] || ui.bms_url;
  const key = kv['hosxp.api_auth_key'] || ui['hosxp.api_auth_key'] || ui.bms_session_code;
  if (!url || !key) throw new Error('BMS Session นี้ไม่มีข้อมูลการเชื่อมต่อฐานข้อมูล');
  return {
    api: { url: String(url).replace(/\/+$/, ''), key: String(key) },
    user: { username: String(ui.doctor_code || ''), name: ui.name || 'ผู้ใช้ BMS Session', via: 'bms' },
  };
}

function literal(v) {
  if (typeof v === 'number') return String(v);
  const s = String(v);
  // ค่าที่ระบบนี้ส่งเป็นชื่อ serial / ตัวเลขเท่านั้น อย่างอื่นไม่ให้ผ่าน
  if (!/^[\w\-]*$/.test(s)) throw new Error('พารามิเตอร์ไม่ถูกต้อง');
  return `'${s}'`;
}

/** สร้างตัว query หน้าตาเดียวกับ db.js แต่วิ่งผ่าน HOSxP API */
async function openApi(api) {
  const query = async (sql, params = []) => {
    let i = 0;
    const text = sql.replace(/\?/g, () => literal(params[i++])).replace(/\s+/g, ' ').trim();
    if (!/^select\b/i.test(text)) throw new Error('BMS Session ใช้อ่านข้อมูลได้อย่างเดียว');
    const body = await getJson(`${api.url}/api/sql?sql=${encodeURIComponent(text)}&app=BMS.Dashboard.React`,
      { Authorization: `Bearer ${api.key}` });
    if (Number(body.MessageCode) !== 200) throw new Error(body.Message || 'HOSxP API ตอบกลับผิดพลาด');
    const rows = Array.isArray(body.data) ? body.data : [];
    return { rows, affected: rows.length };
  };
  const { rows } = await query('SELECT VERSION() AS v');
  return { dialect: /postgres/i.test(rows[0]?.v || '') ? 'postgresql' : 'mysql', query };
}

module.exports = { retrieveSession, openApi };
