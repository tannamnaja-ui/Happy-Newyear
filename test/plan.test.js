'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildPlan, defaultSettings, cleanSettings } = require('../server/plan');

/** ฐานข้อมูลจำลองขนาดเล็ก */
function fake({ serial = {}, hnstart = '690000000', used = 0 }) {
  return {
    dialect: 'mysql',
    async query(sql, p = []) {
      if (/FROM serial/.test(sql)) return { rows: p[0] in serial ? [{ serial_no: serial[p[0]] }] : [] };
      if (/FROM opdconfig/.test(sql)) return { rows: [{ hnstartnumber: hnstart }] };
      if (/information_schema/.test(sql)) return { rows: [{ t: p[0] }] };
      if (/count\(\*\)/.test(sql)) return { rows: [{ c: used }] };
      throw new Error(sql);
    },
  };
}
const S = { ...defaultSettings(), year: 2570 };
const run = async (sys, db, set = {}) => Object.fromEntries((await buildPlan(fake(db), sys, { ...S, ...set })).map((i) => [i.source, i]));

test('XE: ค่าใหม่ตามคู่มือ', async () => {
  const r = await run('xe', { serial: { HN: 690012345, i_refer_number: 690456 } });
  assert.equal(r['serial: HN'].next, '700000000');
  assert.equal(r['opdconfig.hnstartnumber'].next, '700000000');
  assert.equal(r['serial: i_refer_number'].next, '700000');
  assert.equal(r['serial: refer_out_number_70'].next, '1');
  assert.equal(r['serial: xn-2027'].next, '7000000');
});
test('V3: AN/DN/refer out และ xn เป็น พ.ศ.', async () => {
  const r = await run('v3', { serial: { HN: 690012345, AN: 690004321, i_refer_number: 6900456, o_refer_number: 6900111 } });
  assert.equal(r['serial: HN'].next, '700000000');
  assert.equal(r['serial: AN'].next, '700000000');
  assert.equal(r['serial: dn-2570'].next, '7000000');
  assert.equal(r['serial: i_refer_number'].next, '7000000');
  assert.equal(r['serial: o_refer_number'].next, '7000000');
  assert.equal(r['serial: xn-2570'].next, '7000000');
  assert.equal(r['opdconfig.hnstartnumber'], undefined);
});
test('ปีถัดไปยังตรวจพบ HN แบบ พ.ศ. จากเลขเริ่มต้นที่ลงท้ายด้วย 1', async () => {
  const r = await run('xe', { serial: { HN: 6900123 }, hnstart: '6900001' });
  assert.equal(r['serial: HN'].next, '7000000');
});
test('HN ที่รันต่อเนื่องไม่ถูกปรับ แม้เลขจะบังเอิญขึ้นต้นด้วย 69', async () => {
  for (const hn of [123456, 691234, 6912345]) {
    assert.equal((await run('xe', { serial: { HN: hn }, hnstart: '1' }))['serial: HN'].status, 'skip');
  }
});
test('ไม่ลดเลขที่รันอยู่', async () => {
  assert.equal((await run('xe', { serial: { HN: 700000055, i_refer_number: 700012 } }))['serial: HN'].status, 'done');
  assert.equal((await run('xe', { serial: { HN: 1, i_refer_number: 9123456 } }))['serial: i_refer_number'].status, 'skip');
  assert.equal((await run('xe', { serial: { HN: 999999999 } }, { hnMode: 'yes' }))['serial: HN'].status, 'blocked');
});
test('มี HN ของปีใหม่ถูกใช้แล้ว ต้องไม่ปรับ', async () => {
  const r = await run('xe', { serial: { HN: 690012345 }, used: 3 });
  assert.equal(r['serial: HN'].status, 'blocked');
  assert.equal(r['opdconfig.hnstartnumber'].status, 'blocked');
});
test('ปิดหัวข้อแล้วไม่ปรับ และปฏิเสธปีที่ผิด', async () => {
  assert.equal((await buildPlan(fake({ serial: {} }), 'v3', { ...S, hn: false, an: false, dn: false, refer: false, xn: false })).filter((i) => i.status === 'change').length, 0);
  assert.throws(() => cleanSettings({ ...S, year: 2500 }));
});
test('ค่าใหม่คงรูปแบบเดิมของโรงพยาบาล', async () => {
  let r = await run('xe', { serial: { 'xn-2026': 69000123, refer_out_number_69: 6900045, i_refer_number: 69000456 } });
  assert.equal(r['serial: xn-2027'].next, '70000000');
  assert.equal(r['serial: refer_out_number_70'].next, '7000000');
  assert.equal(r['serial: i_refer_number'].next, '70000000');
  r = await run('xe', { serial: { 'xn-2026': 5294, refer_out_number_69: 812, i_refer_number: 12345 } });
  assert.equal(r['serial: xn-2027'].next, '0');
  assert.equal(r['serial: refer_out_number_70'].next, '1');
  assert.equal(r['serial: i_refer_number'].status, 'skip');
  r = await run('v3', { serial: { 'dn-2569': 690012, i_refer_number: 6800999, o_refer_number: 0 } });
  assert.equal(r['serial: dn-2570'].next, '700000');
  assert.equal(r['serial: i_refer_number'].next, '7000000');
  assert.equal(r['serial: o_refer_number'].next, '7000000');
});
test('refer: ขึ้นต้นด้วย พ.ศ. ให้เปลี่ยน ไม่ใช่ พ.ศ. ให้คงเดิม', async () => {
  for (const sys of ['xe', 'v3']) {
    for (const [old, next] of [[69012, '70000'], [690456, '700000'], [6900456, '7000000'], [2569123, '2570000'], [25690123, '25700000'], [2569000123, '2570000000']]) {
      const i = (await run(sys, { serial: { i_refer_number: old } }))['serial: i_refer_number'];
      assert.deepEqual([i.status, i.next], ['change', next]);
      assert.match(i.sql, new RegExp("'" + next + "'"));
    }
    for (const old of [3192, 812, 12345]) assert.equal((await run(sys, { serial: { i_refer_number: old } }))['serial: i_refer_number'].status, 'skip');
    for (const old of [700012, 25700012]) assert.equal((await run(sys, { serial: { i_refer_number: old } }))['serial: i_refer_number'].status, 'done');
  }
  assert.equal((await run('v3', { serial: { o_refer_number: 25690123 } }))['serial: o_refer_number'].next, '25700000');
  assert.equal((await run('xe', { serial: { refer_out_number_69: 25690045 } }))['serial: refer_out_number_70'].next, '25700000');
});
