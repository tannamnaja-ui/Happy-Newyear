'use strict';
const APP = 'BMS Happy Newyear';
const APP_TH = 'ปรับตั้งค่าการใช้งานเมื่อขึ้นปีใหม่';
const $ = (s, el = document) => el.querySelector(s);
const root = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- ช่องทาง API แบบเข้ารหัส ----------
const b64 = (u8) => btoa(Array.from(u8, (b) => String.fromCharCode(b)).join(''));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const keys = nacl.box.keyPair();
let shared = null;

async function handshake() {
  const r = await fetch('/api/handshake');
  shared = nacl.box.before(unb64((await r.json()).key), keys.secretKey);
}
async function api(method, path, body = {}, retry = true) {
  let res, data;
  try {
    if (!shared) await handshake();
    const opt = { method, headers: { 'X-Client-Key': b64(keys.publicKey) }, credentials: 'same-origin' };
    if (method !== 'GET') {
      const n = nacl.randomBytes(24);
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify({ n: b64(n), c: b64(nacl.box.after(new TextEncoder().encode(JSON.stringify(body)), n, shared)) });
    }
    res = await fetch('/api' + path, opt);
    data = await res.json();
  } catch { throw new Error('ติดต่อเซิร์ฟเวอร์ของโปรแกรมไม่ได้ ตรวจสอบว่าโปรแกรมยังเปิดอยู่'); }
  let out = data;
  if (data.c) {
    const plain = nacl.box.open.after(unb64(data.c), unb64(data.n), shared);
    out = plain ? JSON.parse(new TextDecoder().decode(plain)) : { code: 'REKEY' };
  }
  // เซิร์ฟเวอร์เปิดใหม่ กุญแจเปลี่ยน ให้แลกกุญแจแล้วลองอีกครั้ง
  if (out.code === 'REKEY' && retry) { shared = null; return api(method, path, body, false); }
  if (!out.ok) {
    if (out.code === 'LOGIN') { me = null; showLogin('กรุณาเข้าสู่ระบบ'); }
    throw Object.assign(new Error(out.message || 'เกิดข้อผิดพลาด'), { code: out.code });
  }
  return out.data;
}

// ---------- ส่วนช่วยหน้าจอ ----------
let toastTimer;
function toast(t) { $('#toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 3500); }
function say(el, kind, text) { el.className = `msg ${kind}`; el.textContent = text; }
async function busy(btn, fn) {
  const buttons = [...root.querySelectorAll('button')].filter((b) => !b.disabled);
  const label = btn.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  btn.textContent = 'กำลังทำงาน…';
  try { return await fn(); } finally { buttons.forEach((b) => { b.disabled = false; }); btn.textContent = label; }
}
const TZ = { timeZone: 'Asia/Bangkok' };
const thDate = (iso) => new Date(iso).toLocaleString('th-TH', { ...TZ, dateStyle: 'long', timeStyle: 'short' }) + ' น.';

let me = null, hospital = '';

// ---------- หน้า login ----------
function showLogin(note = '', kind = 'warn') {
  history.replaceState(null, '', location.pathname);
  document.title = APP;
  root.innerHTML = `<div class="center"><div class="card auth">
    <header><h1>${APP}</h1><p class="muted">${APP_TH}</p></header>
    <div class="msg ${note ? kind : ''}" id="m" role="alert">${esc(note)}</div>
    <form id="f">
      <label class="field"><span>Username</span><input name="username" autocomplete="username" required autofocus></label>
      <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn primary block">เข้าสู่ระบบ</button>
    </form>
    <div class="sep"></div>
    <form id="b">
      <label class="field"><span>BMS Session ID</span><input name="sessionId" autocomplete="off" placeholder="ไม่ต้องใส่ username และ password" required></label>
      <button class="btn block">เข้าด้วย BMS Session</button>
    </form>
    <button class="btn block" id="cfg">ตั้งค่าการเชื่อมต่อ</button>
  </div></div>`;
  const submit = (sel, path) => $(sel).addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    busy($('button', e.target), async () => {
      try { await api('POST', path, body); } catch (x) { say($('#m'), 'err', x.message); return; }
      await boot();
    });
  });
  submit('#f', '/auth/login');
  submit('#b', '/auth/bms');
  $('#cfg').onclick = showConnection;
}

// ---------- หน้าตั้งค่าการเชื่อมต่อ ----------
async function showConnection() {
  let info;
  try { info = await api('GET', '/connection'); } catch (e) { toast(e.message); return; }
  const back = () => (me ? route() : showLogin());
  if (info.locked) {
    root.innerHTML = `<div class="center"><div class="card auth">
      <header><h1>ยืนยันก่อนแก้ไข</h1><p class="muted">มีการตั้งค่าไว้แล้ว กรอกรหัสผ่านฐานข้อมูลเดิม หรือ token ของโรงพยาบาล</p></header>
      <div class="msg" id="m" role="alert"></div>
      <form id="f"><label class="field"><span>รหัสผ่านฐานข้อมูล หรือ token</span><input name="secret" type="password" autocomplete="off" required autofocus></label>
      <button class="btn primary block">ยืนยัน</button></form>
      <button class="btn block" id="back">กลับหน้าเข้าสู่ระบบ</button></div></div>`;
    $('#back').onclick = back;
    $('#f').onsubmit = (e) => {
      e.preventDefault();
      busy($('button', e.target), async () => {
        try { await api('POST', '/connection/unlock', { secret: e.target.secret.value }); } catch (x) { say($('#m'), 'err', x.message); return; }
        await showConnection();
      });
    };
    return;
  }
  const s = info.saved || { type: 'mysql', port: 3306 };
  root.innerHTML = `<div class="center"><div class="card auth wide">
    <header><h1>ตั้งค่าการเชื่อมต่อ</h1><p class="muted">ฐานข้อมูล HOSxP ของโรงพยาบาล</p></header>
    <form id="f" autocomplete="off">
      <fieldset class="dbtype" aria-label="ชนิดฐานข้อมูล">
        <label><input type="radio" name="type" value="mysql"> MySQL</label>
        <label><input type="radio" name="type" value="postgresql"> PostgreSQL</label>
      </fieldset>
      <div class="grid2">
        <label class="field"><span>IP Server</span><input name="host" value="${esc(s.host)}" placeholder="เช่น 192.168.1.10" required></label>
        <label class="field"><span>Port</span><input name="port" inputmode="numeric" value="${esc(s.port)}" required></label>
      </div>
      <label class="field"><span>Database</span><input name="database" value="${esc(s.database)}" required></label>
      <div class="half">
        <label class="field"><span>Username</span><input name="username" value="${esc(s.username)}" autocomplete="off" required></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="new-password" placeholder="${s.hasPassword ? 'บันทึกไว้แล้ว เว้นว่างเพื่อใช้ค่าเดิม' : ''}"></label>
      </div>
      <label class="field"><span>Token ของโรงพยาบาล</span>
        <div class="token"><input name="token" value="${esc(s.token)}" readonly placeholder="กดสร้าง token">
        <button type="button" class="btn" id="gen">สร้าง token</button><button type="button" class="btn" id="copy">คัดลอก</button></div></label>
      <p class="small muted">รหัสสถานพยาบาลตามด้วยรหัสสุ่ม 10 หลัก ใช้ใส่ Header <code>X-API-Token</code> เมื่อเรียก API จากโปรแกรมอื่น เช่น Postman token ใหม่เริ่มใช้หลังกดบันทึก</p>
      <div class="msg" id="m" role="alert"></div>
      <div class="row"><button type="button" class="btn" id="test">ทดสอบการเชื่อมต่อ</button>
      <button class="btn primary">บันทึกข้อมูลเชื่อมต่อ</button>
      <button type="button" class="btn" id="back">ยกเลิก</button></div>
    </form></div></div>`;
  const f = $('#f');
  f.elements.type.value = s.type;
  for (const r of f.elements.type) r.onchange = () => { if (['3306', '5432', ''].includes(f.port.value)) f.port.value = r.value === 'mysql' ? 3306 : 5432; };
  const vals = () => Object.fromEntries(new FormData(f));
  const act = (btn, fn) => { if (f.reportValidity()) busy(btn, async () => { say($('#m'), '', ''); try { await fn(); } catch (e) { say($('#m'), 'err', e.message); } }); };
  const okText = (r) => `เชื่อมต่อสำเร็จ: ${r.hospname || 'ไม่พบชื่อโรงพยาบาล'} (${r.hospcode})`;
  $('#back').onclick = back;
  $('#test').onclick = (e) => act(e.target, async () => say($('#m'), 'ok', okText(await api('POST', '/connection/test', vals()))));
  $('#gen').onclick = (e) => act(e.target, async () => {
    const r = await api('POST', '/connection/token', vals());
    f.token.value = r.token;
    say($('#m'), 'ok', 'สร้าง token แล้ว กดบันทึกเพื่อเริ่มใช้');
  });
  $('#copy').onclick = () => {
    if (!f.token.value) return toast('ยังไม่มี token');
    f.token.select(); // navigator.clipboard ใช้ไม่ได้เมื่อเปิดผ่าน http://IP
    toast(document.execCommand('copy') ? 'คัดลอก token แล้ว' : 'คัดลอกไม่ได้ กรุณาเลือกข้อความแล้วกด Ctrl+C');
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    act($('.primary', f), async () => { await api('POST', '/connection', vals()); me = null; showLogin('บันทึกการเชื่อมต่อแล้ว เข้าสู่ระบบได้เลย', 'ok'); });
  };
}

// ---------- หน้าหลัก ----------
const SYS = { xe: 'HOSxP XE', v3: 'HOSxP V3' };
const TABS = { topics: 'หัวข้อที่ตั้งค่า', compare: 'เทียบค่าเดิมกับค่าใหม่', schedule: 'ตั้งเวลาเปลี่ยน' };
const STATUS = {
  change: 'จะเปลี่ยน', done: 'เป็นค่าใหม่แล้ว', skip: 'ไม่ปรับ', blocked: 'ไม่ปรับ: เสี่ยงเลขซ้ำ', missing: 'ไม่พบข้อมูล', auto: 'อัตโนมัติ', applied: 'เปลี่ยนแล้ว',
};
const JOB = { pending: 'รอถึงเวลา', running: 'กำลังทำงาน', done: 'ทำงานเสร็จ', failed: 'ไม่สำเร็จ', missed: 'เลยเวลา', cancelled: 'ยกเลิกแล้ว' };
let poll, seq = 0;

function route() {
  clearInterval(poll);
  if (!me) return;
  let [, sys, tab] = location.hash.split('/');
  if (!SYS[sys]) sys = 'xe';
  if (!TABS[tab]) tab = 'topics';
  document.title = `${TABS[tab]} · ${SYS[sys]}`;
  root.innerHTML = `<div class="shell"><aside class="side">
    <div class="brand"><b>${APP}</b><span class="small muted">${APP_TH}</span></div>
    <nav aria-label="ระบบ">${Object.entries(SYS).map(([k, v], i) => `<a href="#/${k}/${tab}" ${k === sys ? 'aria-current="page"' : ''}>${i + 1}. ${v}</a>`).join('')}</nav>
    <div class="foot small"><div><b>${esc(me.name)}</b><br><span class="muted">${esc(hospital)}</span></div>
      <button class="btn" id="cfg">ตั้งค่าการเชื่อมต่อ</button><button class="btn" id="out">ออกจากระบบ</button></div>
  </aside><main><h1>${SYS[sys]}</h1>
    <nav class="tabs" aria-label="หัวข้อ">${Object.entries(TABS).map(([k, v], i) => `<a href="#/${sys}/${k}" ${k === tab ? 'aria-current="page"' : ''}>${i + 1}. ${v}</a>`).join('')}</nav>
    <section id="v"><p class="muted">กำลังโหลดข้อมูล…</p></section></main></div>`;
  $('#cfg').onclick = () => { clearInterval(poll); showConnection(); };
  $('#out').onclick = async () => { try { await api('POST', '/auth/logout'); } catch (e) { toast(e.message); return; } me = null; clearInterval(poll); showLogin(); };
  load({ topics, compare, schedule }[tab], sys);
}
async function load(view, sys) {
  const my = ++seq, v = $('#v');
  try { await view(v, sys, () => my === seq && v.isConnected); }
  catch (e) {
    if (my !== seq || !v.isConnected) return;
    v.innerHTML = `<div class="stack"><div class="msg err" role="alert">${esc(e.message)}</div><div><button class="btn">ลองใหม่</button></div></div>`;
    $('button', v).onclick = route;
  }
}

async function topics(v, sys, live) {
  const d = await api('GET', `/systems/${sys}/topics`);
  if (!live()) return;
  const s = d.settings;
  v.innerHTML = `<form id="f">
    <div class="row"><label class="row year"><b>ปีใหม่ที่จะใช้</b><select name="year">${d.years.map((y) => `<option value="${y}" ${y === s.year ? 'selected' : ''}>พ.ศ. ${y}</option>`).join('')}</select></label>
    <span class="muted">คำสั่งสำหรับ ${d.dialect === 'postgresql' ? 'PostgreSQL' : 'MySQL'}</span></div>
    <div class="card">${d.topics.map((t, i) => `<div class="topic"><div class="body">
        <h3>${i + 1}. ${esc(t.title)} <span class="small muted">(คู่มือ${esc(t.page)})</span></h3><p>${esc(t.note)}</p>
        ${t.modes ? `<label class="field"><span>รูปแบบการออกเลข</span><select name="${t.id}Mode">${t.modes.map(([k, l]) => `<option value="${k}" ${s[t.id + 'Mode'] === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
        ${t.sql.length ? `<pre>${esc(t.sql.join('\n'))}</pre>` : ''}</div>
      ${t.auto ? '<span class="chip">อัตโนมัติ</span>' : `<label class="switch"><input type="checkbox" name="${t.id}" ${s[t.id] ? 'checked' : ''}> ปรับหัวข้อนี้</label>`}</div>`).join('')}</div>
    <p class="muted small">คำสั่งด้านบนเป็นตัวอย่างตามคู่มือ ค่าที่จะใช้จริงคงรูปแบบและจำนวนหลักของเลขเดิม ดูได้ในหน้า "เทียบค่าเดิมกับค่าใหม่"</p>
    <div class="row"><button class="btn primary">บันทึกหัวข้อ</button></div></form>`;
  const f = $('#f');
  const save = () => {
    const body = { ...s, year: Number(f.year.value) };
    for (const t of d.topics) { if (f[t.id]) body[t.id] = f[t.id].checked; if (t.modes) body[t.id + 'Mode'] = f[t.id + 'Mode'].value; }
    return api('PUT', `/systems/${sys}/topics`, body);
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    busy($('.primary', f), async () => {
      try {
        const r = await save();
        toast(r.pending ? 'บันทึกแล้ว แต่รายการที่ตั้งเวลาไว้ยังใช้ค่าเดิม กรุณายกเลิกแล้วตั้งใหม่' : 'บันทึกหัวข้อแล้ว');
        await load(topics, sys);
      } catch (x) { toast(x.message); }
    });
  };
}

const planTable = (items) => `<div class="scroll"><table><thead><tr><th>รายการ</th><th>ที่เก็บ</th><th>ค่าเดิม</th><th>ค่าใหม่</th><th>สถานะ</th></tr></thead><tbody>
  ${items.map((i) => `<tr class="${i.status}"><td>${esc(i.label)}</td><td class="small muted">${esc(i.source)}</td><td class="val">${esc(i.current ?? (i.status === 'change' || i.status === 'applied' ? 'ยังไม่มี' : '-'))}</td>
  <td class="val new">${esc(i.next ?? '-')}</td><td><span class="chip ${i.status}">${STATUS[i.status]}</span>${i.reason ? `<div class="small muted">${esc(i.reason)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;

async function compare(v, sys, live) {
  const d = await api('GET', `/systems/${sys}/compare`);
  if (!live()) return;
  const n = d.items.filter((i) => i.status === 'change').length;
  const sql = d.items.filter((i) => i.sql).map((i) => i.sql).join('\n');
  v.innerHTML = `<div class="stack"><div class="row"><div><h2>${n ? `จะเปลี่ยน ${n} รายการ สำหรับปี ${d.settings.year}` : `ไม่มีรายการที่ต้องเปลี่ยน สำหรับปี ${d.settings.year}`}</h2>
    <p class="muted">หน้านี้แสดงเปรียบเทียบเท่านั้น ยังไม่ได้เปลี่ยนข้อมูล อ่านค่าเมื่อ ${esc(thDate(d.readAt))}</p></div></div>
    ${planTable(d.items)}
    ${sql ? `<details><summary>ดูคำสั่งที่จะใช้</summary><pre>${esc(sql)}</pre></details>` : ''}
    <div class="row">${n ? `<a class="btn primary" href="#/${sys}/schedule">ไปตั้งเวลาเปลี่ยน</a>` : ''}<button class="btn" id="re">อ่านค่าใหม่</button></div></div>`;
  $('#re').onclick = (e) => busy(e.target, () => load(compare, sys));
}

async function schedule(v, sys, live) {
  const d = await api('GET', `/systems/${sys}/schedules`);
  if (!live()) return;
  const active = d.schedules.find((s) => ['pending', 'running'].includes(s.status));
  const past = d.schedules.filter((s) => s !== active);
  const ce = d.settings.year - 543;
  v.innerHTML = `<div class="stack">${active ? `<div class="card stack"><div class="row"><h2>${esc(thDate(active.runAt))}</h2><span class="chip ${active.status}">${JOB[active.status]}</span></div>
      <p>จะปรับเป็นค่าของปี ${active.settings.year} ตั้งโดย ${esc(active.createdBy)}</p>
      ${active.message ? `<div class="msg warn">${esc(active.message)}</div>` : ''}
      <p class="muted">เครื่องที่ติดตั้งโปรแกรมต้องเปิดอยู่เมื่อถึงเวลา ปิดหน้าเว็บนี้ได้</p>
      ${active.status === 'pending' && d.isAdmin ? '<div><button class="btn" id="cancel">ยกเลิกรายการนี้</button></div>' : ''}</div>`
    : `<form class="card" id="f"><div><h2>ตั้งเวลาเปลี่ยนเป็นค่าของปี ${d.settings.year}</h2>
      <p class="muted">เมื่อถึงเวลา โปรแกรมจะอ่านค่าล่าสุดอีกครั้ง แล้วเปลี่ยนตามหน้า "เทียบค่าเดิมกับค่าใหม่"</p></div>
      ${d.canSchedule ? '' : '<div class="msg warn">ต้องตั้งค่าการเชื่อมต่อฐานข้อมูลก่อน จึงจะตั้งเวลาได้</div>'}
      ${d.canSchedule && !d.isAdmin ? '<div class="msg warn">บัญชีนี้ไม่มีสิทธิ์ตั้งเวลา หรือยังตรวจสอบสิทธิ์ไม่ได้ กรุณาติดต่อ Admin ผู้ดูแลระบบ</div>' : ''}
      <div class="half"><label class="field"><span>วันที่</span><input type="date" name="date" value="${ce}-01-01" required></label>
      <label class="field"><span>เวลา</span><input type="time" name="time" value="00:01" required></label></div>
      <div class="msg" id="when"></div><div class="msg" id="m" role="alert"></div>
      <div><button class="btn primary" ${d.canSchedule && d.isAdmin ? '' : 'disabled'}>ตั้งเวลา</button></div></form>`}
    ${past.length ? `<h2>ประวัติ</h2><div class="history">${past.map((s) => `<div class="card stack"><div class="row"><b>${esc(thDate(s.runAt))}</b><span class="chip ${s.status}">${JOB[s.status]}</span><span class="muted">ปี ${s.settings.year}</span></div>
      <p>${esc(s.message)}</p>${s.result ? `<details><summary>ดูรายการที่เปลี่ยน</summary>${planTable(s.result)}</details>` : ''}</div>`).join('')}</div>` : ''}</div>`;
  const f = $('#f');
  if (f) {
    const when = () => {
      const at = new Date(`${f.date.value}T${f.time.value}:00+07:00`);
      if (isNaN(at)) return say($('#when'), '', '');
      const early = at < new Date(`${ce}-01-01T00:00:00+07:00`);
      say($('#when'), early ? 'warn' : '', `จะเปลี่ยนวันที่ ${thDate(at)}${early ? ` ซึ่งยังไม่ถึงปี ${d.settings.year} ผู้ป่วยที่ลงทะเบียนหลังจากนั้นจะได้เลขของปีใหม่ทันที` : ''}`);
    };
    f.oninput = when;
    when();
    f.onsubmit = (e) => {
      e.preventDefault();
      busy($('.primary', f), async () => {
        try { await api('POST', `/systems/${sys}/schedules`, { date: f.date.value, time: f.time.value }); } catch (x) { if ($('#m')) say($('#m'), 'err', x.message); return; }
        toast('ตั้งเวลาแล้ว');
        await load(schedule, sys);
      });
    };
  }
  const c = $('#cancel');
  if (c) c.onclick = () => {
    if (!confirm('ยกเลิกรายการที่ตั้งเวลาไว้?')) return;
    busy(c, async () => { try { await api('DELETE', `/systems/${sys}/schedules/${active.id}`); toast('ยกเลิกแล้ว'); } catch (x) { toast(x.message); } await load(schedule, sys); });
  };
  clearInterval(poll);
  if (active) {
    const before = JSON.stringify(active);
    poll = setInterval(async () => {
      try {
        const x = await api('GET', `/systems/${sys}/schedules`);
        if (live() && JSON.stringify(x.schedules.find((s) => s.id === active.id)) !== before) load(schedule, sys);
      } catch { /* รอบหน้าลองใหม่ */ }
    }, 5000);
  }
}

// ---------- เริ่มทำงาน ----------
async function boot() {
  const u = new URL(location.href);
  const sid = u.searchParams.get('bms-session-id');
  if (sid !== null) { u.searchParams.delete('bms-session-id'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
  try {
    let r = await api('GET', '/auth/me');
    if (sid || (!r.user && r.canResumeBms)) {
      try { await api('POST', '/auth/bms', { sessionId: sid || '' }); } catch (e) { return showLogin(e.message, 'err'); }
      r = await api('GET', '/auth/me');
    }
    me = r.user;
    hospital = r.hospital;
    if (me) route();
    else showLogin(r.configured ? '' : 'ยังไม่ได้ตั้งค่าฐานข้อมูล กดปุ่ม "ตั้งค่าการเชื่อมต่อ" ก่อนเข้าสู่ระบบ');
  } catch (e) { showLogin(e.message, 'err'); }
}
window.addEventListener('hashchange', route);
boot();
