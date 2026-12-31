'use strict';
const APP_VERSION = 10;
/* TrainLog – offline training log. Data lives in IndexedDB on the device. */

const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const p2 = n => String(n).padStart(2, '0');
const fmtDate = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => fmtDate(new Date());
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? n : null; };
const tsOf = ds => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const niceDate = ds => new Date(tsOf(ds)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = (t, y) => new Date(t).toLocaleDateString('en-GB', y ? { day: 'numeric', month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
const fmtNum = n => Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);

/* ---------- storage (IndexedDB) ---------- */
let db;
const openDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('trainlog', 2);
  r.onupgradeneeded = e => {
    const d = r.result;
    if (e.oldVersion < 1) {
      d.createObjectStore('strength', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('cardio', { keyPath: 'id', autoIncrement: true });
    }
    if (e.oldVersion < 2) {
      d.createObjectStore('templates', { keyPath: 'id', autoIncrement: true });
    }
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
  r.onblocked = () => alert('Another TrainLog window is open. Close it (and any other TrainLog tab), then reopen the app.');
  r.onerror = () => rej(r.error);
});
const tx = (store, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(store, mode);
  const out = fn(t.objectStore(store));
  t.oncomplete = () => res(out && out.result);
  t.onerror = () => rej(t.error);
});
const dbAll = s => tx(s, 'readonly', o => o.getAll());
const dbAdd = (s, v) => tx(s, 'readwrite', o => o.add(v));
const dbPut = (s, v) => tx(s, 'readwrite', o => o.put(v));
const dbDel = (s, id) => tx(s, 'readwrite', o => o.delete(id));
const dbBulkPut = (s, arr) => new Promise((res, rej) => {
  const t = db.transaction(s, 'readwrite'); const o = t.objectStore(s);
  arr.forEach(v => o.put(v));
  t.oncomplete = () => res(); t.onerror = () => rej(t.error);
});
const dbClear = s => tx(s, 'readwrite', o => o.clear());
const dbBulk = (s, arr) => new Promise((res, rej) => {
  const t = db.transaction(s, 'readwrite'); const o = t.objectStore(s);
  arr.forEach(v => o.add(v));
  t.oncomplete = () => res(); t.onerror = () => rej(t.error);
});

const S = { strength: [], cardio: [], templates: [] };
const ui = { tpl: '', tplVals: {}, tab: 'log', mode: 'strength', metric: 'top', range: 0, hist: 40, pEx: '', sel: null };

async function reload() {
  S.strength = await dbAll('strength');
  S.cardio = await dbAll('cardio');
  S.templates = await dbAll('templates');
}

/* ---------- helpers ---------- */
function exNames() {
  const last = new Map(); // lower -> {name, date, id}
  for (const e of S.strength) {
    const k = e.exercise.toLowerCase(); const cur = last.get(k);
    if (!cur || e.date > cur.date || (e.date === cur.date && e.id > cur.id)) last.set(k, { name: e.exercise, date: e.date, id: e.id });
  }
  return [...last.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id)).map(x => x.name);
}
function canonName(raw) {
  const n = String(raw).trim().replace(/\s+/g, ' ');
  const hit = exNames().find(x => x.toLowerCase() === n.toLowerCase());
  return hit || n;
}
function lastFor(name) {
  const k = name.toLowerCase(); let best = null;
  for (const e of S.strength) if (e.exercise.toLowerCase() === k)
    if (!best || e.date > best.date || (e.date === best.date && e.id > best.id)) best = e;
  return best;
}
const fmtStrength = e => `${fmtNum(e.kg)} kg · ${e.sets} sets${e.reps ? ' × ' + e.reps + ' reps' : ''}`;
const fmtCardio = e => `${e.minutes} min${e.km ? ' · ' + fmtNum(e.km) + ' km' : ''}`;

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800);
}
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

/* ---------- LOG tab ---------- */
function renderLog() {
  $$('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === ui.mode));
  $('#strengthWrap').hidden = ui.mode !== 'strength';
  $('#cardioForm').hidden = ui.mode !== 'cardio';
  $('#exList').innerHTML = exNames().map(n => `<option value="${esc(n)}">`).join('');
  const sel = $('#sExSel'), cur = sel.value;
  const sorted = [...exNames()].sort((a, b) => a.localeCompare(b, 'nb'));
  sel.innerHTML = '<option value="">Choose exercise…</option>' +
    sorted.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
    '<option value="__new__">＋ New exercise…</option>';
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';

  renderTemplates();
  const d = $('#logDate').value || today();
  const rows = [
    ...S.strength.filter(e => e.date === d).map(e => ({ k: 'strength', e })),
    ...S.cardio.filter(e => e.date === d).map(e => ({ k: 'cardio', e })),
  ].sort((a, b) => a.e.id - b.e.id);
  $('#dayList').innerHTML = rows.length ? rows.map(({ k, e }) =>
    `<div class="item" data-k="${k}" data-id="${e.id}"><div><b>${esc(k === 'strength' ? e.exercise : e.type)}</b>
     <small>${k === 'strength' ? fmtStrength(e) : fmtCardio(e)}</small></div>
     <span class="tag">${k === 'cardio' ? 'cardio' : ''}</span></div>`).join('')
    : '<p class="muted">Nothing logged for this day yet.</p>';
}

function prefillFromLast(name) {
  const last = name ? lastFor(name) : null;
  $('#sLast').textContent = last ? `Last time (${shortDate(tsOf(last.date), true)}): ${fmtStrength(last)}` : '';
  if (last) {
    $('#sKg').value = fmtNum(last.kg);
    $('#sSets').value = last.sets;
    $('#sReps').value = last.reps || '';
  }
}

$('#sExSel').addEventListener('change', () => {
  const v = $('#sExSel').value, isNew = v === '__new__';
  $('#newExWrap').hidden = !isNew;
  $('#sLast').textContent = '';
  if (isNew) $('#sEx').focus(); else prefillFromLast(v);
});
$('#sEx').addEventListener('input', () => {
  const n = $('#sEx').value.trim().toLowerCase();
  const hit = exNames().find(x => x.toLowerCase() === n);
  $('#sLast').textContent = hit ? `"${hit}" already exists, so it will be used.` : '';
});

$('#strengthForm').addEventListener('submit', async e => {
  e.preventDefault();
  const picked = $('#sExSel').value;
  const exercise = canonName(picked === '__new__' ? $('#sEx').value : picked);
  const kg = num($('#sKg').value);
  const sets = parseInt($('#sSets').value, 10);
  const reps = parseInt($('#sReps').value, 10) || null;
  if (!exercise || kg === null || !sets) return toast('Fill in exercise, kg and sets');
  await dbAdd('strength', { date: $('#logDate').value, exercise, kg, sets, reps });
  await reload();
  $('#sEx').value = $('#sKg').value = $('#sSets').value = $('#sReps').value = '';
  $('#sExSel').value = ''; $('#newExWrap').hidden = true;
  $('#sLast').textContent = '';
  askPersist(); renderAll(); toast('Saved ✓'); $('#sExSel').focus();
});

$('#cardioForm').addEventListener('submit', async e => {
  e.preventDefault();
  const minutes = num($('#cMin').value);
  if (!minutes) return toast('Enter minutes');
  await dbAdd('cardio', { date: $('#logDate').value, type: $('#cType').value, minutes, km: num($('#cKm').value) });
  await reload();
  $('#cMin').value = $('#cKm').value = '';
  askPersist(); renderAll(); toast('Saved ✓');
});

$$('[data-mode]').forEach(b => b.addEventListener('click', () => { ui.mode = b.dataset.mode; renderLog(); }));
$('#logDate').addEventListener('change', renderLog);
$('#dayList').addEventListener('click', clickEntry);


/* ---------- workout templates ---------- */
const tplById = id => S.templates.find(t => t.id === Number(id));
function renderTemplates() {
  const sel = $('#tplSel');
  const sorted = [...S.templates].sort((a, b) => a.name.localeCompare(b.name, 'nb'));
  sel.innerHTML = '<option value="">Choose a workout…</option>' + sorted.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  if (!tplById(ui.tpl)) ui.tpl = '';
  sel.value = ui.tpl;
  const t = tplById(ui.tpl), box = $('#tplRows');
  if (!t) { box.innerHTML = S.templates.length ? '' : '<p class="muted tiny">No templates yet. Tap “Manage templates” to create your own, for example one per training day.</p>'; return; }
  const d = $('#logDate').value || today();
  box.innerHTML = t.exercises.map(name => {
    const ex = canonName(name), last = lastFor(ex);
    const v = ui.tplVals[ex.toLowerCase()] || { kg: last ? fmtNum(last.kg) : '', sets: last ? last.sets : '', reps: last && last.reps ? last.reps : '' };
    const done = S.strength.some(e => e.date === d && e.exercise.toLowerCase() === ex.toLowerCase());
    return `<div class="trow${done ? ' done' : ''}" data-ex="${esc(ex)}">
      <div class="tname"><b>${done ? '✓ ' : ''}${esc(ex)}</b><small>${last ? 'Last: ' + fmtStrength(last) : 'No history yet'}</small></div>
      <div class="tin">
        <input data-f="kg" inputmode="decimal" placeholder="kg" value="${esc(v.kg)}">
        <input data-f="sets" type="number" inputmode="numeric" min="1" placeholder="sets" value="${esc(v.sets)}">
        <input data-f="reps" type="number" inputmode="numeric" min="1" placeholder="reps" value="${esc(v.reps)}">
        <button type="button" class="tok" aria-label="Log ${esc(ex)}">✓</button>
      </div></div>`;
  }).join('');
}
$('#tplSel').addEventListener('change', e => { ui.tpl = e.target.value; ui.tplVals = {}; renderTemplates(); });
$('#tplRows').addEventListener('input', e => {
  const row = e.target.closest('.trow'); if (!row || !e.target.dataset.f) return;
  const k = row.dataset.ex.toLowerCase();
  const v = ui.tplVals[k] ||= {};
  row.querySelectorAll('input').forEach(i => v[i.dataset.f] = i.value);
});
$('#tplRows').addEventListener('click', async e => {
  const btn = e.target.closest('.tok'); if (!btn) return;
  const row = btn.closest('.trow'), f = n => row.querySelector(`[data-f="${n}"]`).value;
  const sets = parseInt(f('sets'), 10);
  if (!sets) return toast('Enter sets');
  const kg = num(f('kg')) ?? 0;   // empty kg = bodyweight (0)
  await dbAdd('strength', { date: $('#logDate').value, exercise: canonName(row.dataset.ex), kg, sets, reps: parseInt(f('reps'), 10) || null });
  delete ui.tplVals[row.dataset.ex.toLowerCase()];
  await reload(); askPersist(); renderAll(); toast('Saved ✓');
});
$('#tplManage').addEventListener('click', openTplList);

function dlgShow() { const d = $('#dlg'); if (!d.open) d.showModal(); }
function openTplList() {
  const f = $('#dlgForm'); f.onsubmit = e => e.preventDefault();
  const list = [...S.templates].sort((a, b) => a.name.localeCompare(b.name, 'nb'));
  f.innerHTML = `<h3>Workout templates</h3>` + (list.length ? list.map(t =>
    `<div class="hrow" data-t="${t.id}"><div><b>${esc(t.name)}</b><small>${t.exercises.length} exercises</small></div><button type="button" class="ghost" style="width:auto;margin:0;padding:8px 14px">Edit</button></div>`).join('')
    : '<p class="muted">No templates yet.</p>') + `
    <button type="button" class="primary" id="tNew">＋ New template</button>
    <button type="button" class="ghost" id="tFromDay">Save this day's exercises as template</button>
    <button type="button" class="ghost" id="tClose">Close</button>`;
  f.querySelectorAll('[data-t]').forEach(r => r.querySelector('button').onclick = () => openTplEdit(Number(r.dataset.t)));
  $('#tNew').onclick = () => openTplEdit(null, []);
  $('#tFromDay').onclick = () => {
    const d = $('#logDate').value || today(), seen = new Set(), names = [];
    S.strength.filter(e => e.date === d).sort((a, b) => a.id - b.id).forEach(e => { const k = e.exercise.toLowerCase(); if (!seen.has(k)) { seen.add(k); names.push(e.exercise); } });
    if (!names.length) return toast('Nothing logged on the selected date');
    openTplEdit(null, names);
  };
  $('#tClose').onclick = () => $('#dlg').close();
  dlgShow();
}
function openTplEdit(id, names) {
  const t = id ? tplById(id) : null, f = $('#dlgForm');
  const items = (names != null ? names : (t ? t.exercises : [])).slice();
  f.innerHTML = `<h3>${t ? 'Edit template' : 'New template'}</h3>
    <label>Template name <input name="name" required value="${esc(t ? t.name : '')}" placeholder="e.g. Upper body"></label>
    <div class="sub" style="margin-top:4px">Exercises in this template</div>
    <div id="tItems"></div>
    <label>Add exercise
      <select id="tAdd"><option value="">Choose from your exercises…</option>${[...exNames()].sort((a, b) => a.localeCompare(b, 'nb')).map(n => `<option>${esc(n)}</option>`).join('')}</select></label>
    <label>Or type a new exercise
      <input id="tNewName" placeholder="e.g. Incline bench press" autocapitalize="sentences"></label>
    <button type="button" class="ghost" id="tNewBtn">＋ Add typed exercise</button>
    <button class="primary" type="submit">Save template</button>
    ${t ? '<button class="danger" type="button" id="tDel">Delete template</button>' : ''}
    <button class="ghost" type="button" id="tBack">Back</button>`;
  const draw = () => {
    $('#tItems').innerHTML = items.length ? items.map((n, i) =>
      `<div class="titem"><span>${i + 1}. ${esc(n)}</span><span>
        <button type="button" data-a="up" data-i="${i}" ${i ? '' : 'disabled'}>↑</button>
        <button type="button" data-a="dn" data-i="${i}" ${i < items.length - 1 ? '' : 'disabled'}>↓</button>
        <button type="button" data-a="rm" data-i="${i}">✕</button></span></div>`).join('')
      : '<p class="muted tiny">No exercises yet. Add as many as you like below.</p>';
  };
  const add = raw => {
    const n = canonName(raw); if (!n) return;
    if (items.some(x => x.toLowerCase() === n.toLowerCase())) return toast('Already in the template');
    items.push(n); draw();
  };
  draw();
  $('#tItems').onclick = e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const i = Number(b.dataset.i), a = b.dataset.a;
    if (a === 'rm') items.splice(i, 1);
    else { const k = a === 'up' ? i - 1 : i + 1; [items[i], items[k]] = [items[k], items[i]]; }
    draw();
  };
  $('#tAdd').onchange = e => {
    const v = e.target.value;
    if (v) add(v);
    e.target.value = '';
  };
  const addNew = () => { const v = $('#tNewName').value; if (v.trim()) add(v); $('#tNewName').value = ''; $('#tNewName').focus(); };
  $('#tNewBtn').onclick = addNew;
  $('#tNewName').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addNew(); } };
  $('#tBack').onclick = openTplList;
  if (t) $('#tDel').onclick = async () => {
    if (!confirm('Delete this template? Your logged workouts are not affected.')) return;
    await dbDel('templates', t.id); await reload(); renderAll(); openTplList();
  };
  f.onsubmit = async e => {
    e.preventDefault();
    if ($('#tNewName').value.trim()) addNew();
    const name = String(new FormData(f).get('name')).trim();
    if (!items.length) return toast('Add at least one exercise');
    const rec = { ...(t || {}), name, exercises: items.slice() };
    if (t) await dbPut('templates', rec); else await dbAdd('templates', rec);
    await reload(); renderAll(); toast('Template saved ✓'); openTplList();
  };
  dlgShow();
}


/* ---------- merge / rename exercises ---------- */
function openMerge() {
  const f = $('#dlgForm'); f.onsubmit = e => e.preventDefault();
  const counts = new Map();
  S.strength.forEach(e => { const k = e.exercise.toLowerCase(); const c = counts.get(k) || { name: e.exercise, n: 0 }; c.n++; counts.set(k, c); });
  const list = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, 'nb'));
  const picked = new Set();
  f.innerHTML = `<h3>Rename or merge exercises</h3>
    <p class="muted tiny"><b>Rename:</b> tick one exercise and type the new name. <b>Merge:</b> tick several and type the one name to keep. All history moves to that name, and templates are updated too.</p>
    <input id="mFilter" placeholder="Search exercises…" autocomplete="off">
    <div id="mList">${list.map(c => `<label class="mrow" data-k="${esc(c.name.toLowerCase())}"><input type="checkbox" value="${esc(c.name)}"><span>${esc(c.name)}</span><small>${c.n}</small></label>`).join('')}</div>
    <label>New name <input id="mTarget" list="exList" placeholder="e.g. Knebøy" autocomplete="off"></label>
    <div id="mInfo" class="hint"></div>
    <button class="primary" type="button" id="mGo">Rename</button>
    <button class="ghost" type="button" id="mClose">Close</button>`;
  const info = () => {
    $('#mInfo').textContent = picked.size ? `${picked.size} selected, ${[...picked].reduce((a, k) => a + counts.get(k).n, 0)} entries` : '';
    $('#mGo').textContent = picked.size > 1 ? 'Merge' : 'Rename';
  };
  $('#mFilter').oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('#mList .mrow').forEach(r => r.hidden = q && !r.dataset.k.includes(q));
  };
  $('#mList').onchange = e => {
    const c = e.target; if (c.type !== 'checkbox') return;
    const k = c.value.toLowerCase(); c.checked ? picked.add(k) : picked.delete(k);
    if (picked.size === 1 && !$('#mTarget').value.trim()) $('#mTarget').value = counts.get([...picked][0]).name;   // start from the current name
    info();
  };
  $('#mClose').onclick = () => $('#dlg').close();
  $('#mGo').onclick = async () => {
    const typed = $('#mTarget').value.trim().replace(/\s+/g, ' ');
    // reuse an existing exercise's spelling, but not one that is itself being renamed (allows case-only renames)
    const target = exNames().find(x => x.toLowerCase() === typed.toLowerCase() && !picked.has(x.toLowerCase())) || typed;
    if (!picked.size) return toast('Tick at least one exercise');
    if (!target) return toast('Type the name to merge into');
    const hits = S.strength.filter(e => picked.has(e.exercise.toLowerCase()) && e.exercise !== target);
    if (!hits.length) return toast('Nothing to change');
    if (!confirm(`Change ${hits.length} entries (${picked.size} exercise name${picked.size > 1 ? 's' : ''}) to "${target}"?\n\nThis cannot be undone. Export a backup first if you are unsure.`)) return;
    await dbBulkPut('strength', hits.map(e => ({ ...e, exercise: target })));
    const tpls = [];
    S.templates.forEach(t => {
      const seen = new Set(), ex = [];
      t.exercises.forEach(n => { const m = picked.has(n.toLowerCase()) ? target : n; if (!seen.has(m.toLowerCase())) { seen.add(m.toLowerCase()); ex.push(m); } });
      if (JSON.stringify(ex) !== JSON.stringify(t.exercises)) tpls.push({ ...t, exercises: ex });
    });
    if (tpls.length) await dbBulkPut('templates', tpls);
    await reload(); renderAll(); toast(`Saved as ${target} ✓`); openMerge();
  };
  dlgShow();
}
$('#mergeBtn').addEventListener('click', openMerge);

/* ---------- edit dialog ---------- */
function clickEntry(ev) {
  const it = ev.target.closest('[data-id]'); if (!it) return;
  openEdit(it.dataset.k, Number(it.dataset.id));
}
function openEdit(kind, id) {
  const r = S[kind].find(x => x.id === id); if (!r) return;
  const f = $('#dlgForm');
  const cardioTypes = ['Run', 'Bike', 'Stair master', 'Rowing', 'Walk', 'Elliptical', 'Swim', 'Other'];
  if (kind === 'strength') {
    f.innerHTML = `<h3>Edit set</h3>
      <label>Date <input name="date" type="date" required value="${r.date}"></label>
      <label>Exercise <input name="exercise" list="exList" required value="${esc(r.exercise)}"></label>
      <div class="row3">
        <label>Kg <input name="kg" inputmode="decimal" required value="${r.kg}"></label>
        <label>Sets <input name="sets" type="number" min="1" required value="${r.sets}"></label>
        <label>Reps <input name="reps" type="number" min="1" value="${r.reps || ''}"></label>
      </div>`;
  } else {
    const types = cardioTypes.includes(r.type) ? cardioTypes : [...cardioTypes, r.type];
    f.innerHTML = `<h3>Edit cardio</h3>
      <label>Date <input name="date" type="date" required value="${r.date}"></label>
      <label>Type <select name="type">${types.map(t => `<option ${t === r.type ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <div class="row2">
        <label>Minutes <input name="minutes" inputmode="decimal" required value="${r.minutes}"></label>
        <label>Km <input name="km" inputmode="decimal" value="${r.km ?? ''}"></label>
      </div>`;
  }
  f.insertAdjacentHTML('beforeend', `<button class="primary" value="save">Save</button>
    <button class="danger" type="button" id="dlgDel">Delete</button>
    <button class="ghost" type="button" id="dlgCancel">Cancel</button>`);
  const dlg = $('#dlg');
  $('#dlgCancel').onclick = () => dlg.close();
  $('#dlgDel').onclick = async () => {
    if (!confirm('Delete this entry?')) return;
    await dbDel(kind, id); await reload(); dlg.close(); renderAll(); toast('Deleted');
  };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    let upd;
    if (kind === 'strength') {
      const kg = num(fd.kg), sets = parseInt(fd.sets, 10);
      if (kg === null || !sets) return toast('Check kg and sets');
      upd = { ...r, date: fd.date, exercise: canonName(fd.exercise), kg, sets, reps: parseInt(fd.reps, 10) || null };
    } else {
      const minutes = num(fd.minutes); if (!minutes) return toast('Check minutes');
      upd = { ...r, date: fd.date, type: fd.type, minutes, km: num(fd.km) };
    }
    await dbPut(kind, upd); await reload(); dlg.close(); renderAll(); toast('Updated ✓');
  };
  dlg.showModal();
}

/* ---------- charts (plain SVG, no libraries) ---------- */
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw))); const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function lineChart(el, pts) {
  if (!pts.length) { el.innerHTML = '<p class="muted">No data yet for this selection.</p>'; return; }
  const W = 360, H = 230, L = 38, R = 12, T = 12, B = 26;
  let x0 = Math.min(...pts.map(p => p.t)), x1 = Math.max(...pts.map(p => p.t));
  if (x0 === x1) { x0 -= 3 * 864e5; x1 += 3 * 864e5; }
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  const step = niceStep(((hi - lo) || Math.max(hi, 1) * 0.2) / 4);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (hi === lo) hi = lo + step;
  const X = t => L + (t - x0) / (x1 - x0) * (W - L - R);
  const Y = v => H - B - (v - lo) / (hi - lo) * (H - T - B);
  let g = '';
  for (let v = lo; v <= hi + 1e-9; v += step)
    g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 5}" y="${Y(v) + 3}" text-anchor="end">${fmtNum(v)}</text>`;
  const yr = (x1 - x0) > 300 * 864e5;
  [[x0, 'start'], [(x0 + x1) / 2, 'middle'], [x1, 'end']].forEach(([t, a]) => {
    g += `<text x="${X(t)}" y="${H - 8}" text-anchor="${a}">${shortDate(t, yr)}</text>`;
  });
  const maxV = Math.max(...pts.map(p => p.v));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join('');
  const dots = pts.map((p, i) => {
    const cls = i === ui.sel ? 'sel' : p.v === maxV ? 'pr' : 'pt';
    return `<circle class="${cls}" cx="${X(p.t)}" cy="${Y(p.v)}" r="4"/><circle class="hit" data-i="${i}" cx="${X(p.t)}" cy="${Y(p.v)}" r="14"/>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}<path class="ln" d="${line}"/>${dots}</svg>`;
}
function barChart(el, bars) {
  const W = 360, H = 170, L = 32, R = 8, T = 10, B = 22;
  const max = Math.max(...bars.map(b => b.v), 0);
  if (!max) { el.innerHTML = '<p class="muted">No cardio logged in the last 12 weeks.</p>'; return; }
  const step = niceStep(max / 3), top = Math.ceil(max / step) * step;
  const Y = v => H - B - v / top * (H - T - B);
  const bw = (W - L - R) / bars.length;
  let g = '';
  for (let v = 0; v <= top + 1e-9; v += step)
    g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end">${fmtNum(v)}</text>`;
  bars.forEach((b, i) => {
    const x = L + i * bw + bw * 0.15;
    g += `<rect class="bar" x="${x}" y="${Y(b.v)}" width="${bw * 0.7}" height="${H - B - Y(b.v)}" rx="2"/>`;
    if (i % 3 === 0 || i === bars.length - 1) g += `<text x="${x + bw * 0.35}" y="${H - 8}" text-anchor="middle">${b.label}</text>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`;
}

/* ---------- PROGRESS tab ---------- */
function dayAgg(name) {
  const k = name.toLowerCase(), m = new Map();
  for (const e of S.strength) {
    if (e.exercise.toLowerCase() !== k) continue;
    let a = m.get(e.date); if (!a) m.set(e.date, a = { date: e.date, top: 0, e1rm: 0, vol: 0 });
    a.top = Math.max(a.top, e.kg);
    a.e1rm = Math.max(a.e1rm, e.reps > 1 ? e.kg * (1 + e.reps / 30) : e.kg);
    a.vol += e.kg * e.sets * (e.reps || 1);
  }
  return [...m.values()].sort((a, b) => a.date < b.date ? -1 : 1);
}
const weekStart = ts => { const d = new Date(ts); d.setDate(d.getDate() - (d.getDay() + 6) % 7); d.setHours(0, 0, 0, 0); return d; };

function ptsFor(name) {
  let agg = name ? dayAgg(name) : [];
  if (ui.range) { const cut = fmtDate(new Date(Date.now() - ui.range * 864e5)); agg = agg.filter(a => a.date >= cut); }
  return agg.map(a => ({ t: tsOf(a.date), v: Math.round(a[ui.metric] * 10) / 10, date: a.date }));
}
function renderProgress() {
  // A-Z; exercises without usable data (none in this period, or only 0 kg) go to the bottom
  const all = [...exNames()].sort((a, b) => a.localeCompare(b, 'nb'));
  const withData = all.filter(n => ptsFor(n).some(p => p.v > 0));
  const noData = all.filter(n => !withData.includes(n));
  const sel = $('#pEx');
  if (!ui.pEx || !all.some(n => n.toLowerCase() === ui.pEx.toLowerCase())) {
    const recent = exNames().find(n => withData.includes(n));
    ui.pEx = recent || withData[0] || all[0] || '';
  }
  const opt = n => `<option ${n.toLowerCase() === ui.pEx.toLowerCase() ? 'selected' : ''}>${esc(n)}</option>`;
  sel.innerHTML = all.length
    ? withData.map(opt).join('') + (noData.length ? `<optgroup label="No data${ui.range ? ' in this period' : ''}">${noData.map(opt).join('')}</optgroup>` : '')
    : '<option>No exercises yet</option>';
  $$('#metricSeg button').forEach(b => b.classList.toggle('on', b.dataset.metric === ui.metric));
  $$('#rangeSeg button').forEach(b => b.classList.toggle('on', Number(b.dataset.range) === ui.range));

  const pts = ptsFor(ui.pEx);
  window.__pts = pts;
  if (ui.sel !== null && ui.sel >= pts.length) ui.sel = null;
  lineChart($('#chart'), pts);
  $('#readout').textContent = ui.sel !== null && pts[ui.sel] ? `${niceDate(pts[ui.sel].date)}: ${fmtNum(pts[ui.sel].v)}` : (pts.length ? 'Tap a point to see the value.' : '');

  if (pts.length) {
    const best = pts.reduce((a, b) => b.v >= a.v ? b : a);
    const first = pts[0], lastP = pts[pts.length - 1];
    const diff = lastP.v - first.v, pct = first.v ? diff / first.v * 100 : 0;
    $('#stats').innerHTML = `
      <div class="stat"><small>Best</small><b>${fmtNum(best.v)}</b><small>${shortDate(best.t, true)}</small></div>
      <div class="stat"><small>Latest</small><b>${fmtNum(lastP.v)}</b><small>${shortDate(lastP.t, true)}</small></div>
      <div class="stat"><small>Change</small><b class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '+' : ''}${fmtNum(diff)} (${pct > 0 ? '+' : ''}${Math.round(pct)}%)</b></div>
      <div class="stat"><small>Sessions</small><b>${pts.length}</b></div>`;
  } else $('#stats').innerHTML = '';

  // cardio: minutes per week, last 12 weeks
  const w0 = weekStart(Date.now()); w0.setDate(w0.getDate() - 11 * 7);
  const bars = Array.from({ length: 12 }, (_, i) => { const d = new Date(w0); d.setDate(d.getDate() + i * 7); return { key: fmtDate(d), label: shortDate(d.getTime()), v: 0 }; });
  for (const c of S.cardio) { const k = fmtDate(weekStart(tsOf(c.date))); const b = bars.find(x => x.key === k); if (b) b.v += c.minutes; }
  barChart($('#cardioChart'), bars);
  const cut = fmtDate(new Date(Date.now() - 30 * 864e5)), by = {};
  for (const c of S.cardio) if (c.date >= cut) { const a = by[c.type] ||= { min: 0, km: 0, n: 0 }; a.min += c.minutes; a.km += c.km || 0; a.n++; }
  const keys = Object.keys(by);
  $('#cardioStats').innerHTML = keys.length ? `<div class="muted tiny" style="margin:8px 0 4px">Last 30 days</div>` + keys.map(k =>
    `<div class="hrow"><div><b>${esc(k)}</b><small>${by[k].n} sessions</small></div><div>${fmtNum(by[k].min)} min${by[k].km ? ' · ' + fmtNum(by[k].km) + ' km' : ''}</div></div>`).join('') : '';
}
$('#pEx').addEventListener('change', e => { ui.pEx = e.target.value; ui.sel = null; renderProgress(); });
$('#metricSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.metric = b.dataset.metric; ui.sel = null; renderProgress(); } });
$('#rangeSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.range = Number(b.dataset.range); ui.sel = null; renderProgress(); } });
$('#chart').addEventListener('click', e => { const h = e.target.closest('[data-i]'); if (h) { ui.sel = Number(h.dataset.i); renderProgress(); } });

/* ---------- HISTORY tab ---------- */
function renderHistory() {
  const byDate = {};
  S.strength.forEach(e => (byDate[e.date] ||= []).push({ k: 'strength', e }));
  S.cardio.forEach(e => (byDate[e.date] ||= []).push({ k: 'cardio', e }));
  const dates = Object.keys(byDate).sort().reverse();
  const shown = dates.slice(0, ui.hist);
  $('#histList').innerHTML = shown.length ? shown.map(d => `<div class="dayhead">${niceDate(d)}</div>` +
    byDate[d].sort((a, b) => a.e.id - b.e.id).map(({ k, e }) =>
      `<div class="hrow" data-k="${k}" data-id="${e.id}"><div><b>${esc(k === 'strength' ? e.exercise : e.type)}</b><small>${k === 'strength' ? fmtStrength(e) : fmtCardio(e)}</small></div><span class="tag" style="color:var(--accent)">${k === 'cardio' ? 'cardio' : ''}</span></div>`).join('')
  ).join('') : '<p class="muted">No history yet. Log your first workout!</p>';
  $('#moreBtn').hidden = dates.length <= ui.hist;
}
$('#histList').addEventListener('click', clickEntry);
$('#moreBtn').addEventListener('click', () => { ui.hist += 40; renderHistory(); });

/* ---------- export / import ---------- */
async function saveFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
const stamp = () => fmtDate(new Date());
const csvCell = v => { v = v ?? ''; v = String(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const csvNum = n => n == null ? '' : String(n).replace('.', ',');  // decimal comma + ';' opens correctly in Norwegian Excel
const toCSV = (head, rows) => '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');

$('#expJson').onclick = async () => {
  const strip = ({ id, ...r }) => r;
  const data = { app: 'trainlog', version: 1, exported: new Date().toISOString(), strength: S.strength.map(strip), cardio: S.cardio.map(strip), templates: S.templates.map(strip) };
  if (await saveFile(`trainlog-backup-${stamp()}.json`, JSON.stringify(data), 'application/json')) { lsSet('lastBackup', new Date().toISOString()); renderData(); }
};
$('#expStrCsv').onclick = () => saveFile(`trainlog-strength-${stamp()}.csv`,
  toCSV(['date', 'exercise', 'kg', 'sets', 'reps'], [...S.strength].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id).map(e => [e.date, e.exercise, csvNum(e.kg), e.sets, e.reps])), 'text/csv');
$('#expCarCsv').onclick = () => saveFile(`trainlog-cardio-${stamp()}.csv`,
  toCSV(['date', 'type', 'minutes', 'km'], [...S.cardio].sort((a, b) => a.date < b.date ? -1 : 1).map(e => [e.date, e.type, csvNum(e.minutes), csvNum(e.km)])), 'text/csv');

function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const cnt = ch => first.split(ch).length - 1;
  const delim = [';', '\t', ','].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}
function parseDate(v) {
  v = String(v ?? '').trim(); let m, out = null;
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) out = [+m[1], +m[2], +m[3]];
  else if ((m = v.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/))) out = [+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]];
  else if (/^\d{5}(\.\d+)?$/.test(v)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+v) * 864e5); out = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; }
  if (!out || out[1] < 1 || out[1] > 12 || out[2] < 1 || out[2] > 31) return null;
  return `${out[0]}-${p2(out[1])}-${p2(out[2])}`;
}
const HEAD = {
  date: ['date', 'data', 'dato'], exercise: ['exercise', 'exersice', 'exercize', 'ovelse', 'øvelse'],
  kg: ['kg', 'weight', 'vekt'], sets: ['sets', 'set', 'sett', 'serier'], reps: ['reps', 'rep', 'repetitions', 'repetisjoner'],
  type: ['type', 'activity', 'aktivitet'], minutes: ['minutes', 'min', 'minutter', 'duration'], km: ['km', 'distance', 'distanse'],
};
function csvToRecords(text) {
  const rows = parseCSV(text); if (!rows.length) return { strength: [], cardio: [] };
  const norm = s => s.trim().toLowerCase();
  const idx = {}; let hasHead = false;
  rows[0].forEach((h, i) => { for (const [k, names] of Object.entries(HEAD)) if (names.includes(norm(h)) && !(k in idx)) { idx[k] = i; hasHead = true; } });
  let body = rows;
  if (hasHead) body = rows.slice(1);
  else Object.assign(idx, { date: 0, exercise: 1, kg: 2, sets: 3, reps: 4 });
  const strength = [], cardio = [];
  const cardioMode = 'minutes' in idx && !('kg' in idx);
  for (const r of body) {
    const date = parseDate(r[idx.date]); if (!date) continue;
    if (cardioMode) {
      const minutes = num(r[idx.minutes]); if (!minutes) continue;
      cardio.push({ date, type: (r[idx.type] || 'Other').trim(), minutes, km: num(r[idx.km]) });
    } else {
      const exercise = String(r[idx.exercise] ?? '').trim().replace(/\s+/g, ' '), kg = num(r[idx.kg]);
      if (!exercise || kg === null) continue;
      strength.push({ date, exercise, kg, sets: Math.round(num(r[idx.sets]) || 1), reps: idx.reps != null ? Math.round(num(r[idx.reps]) || 0) || null : null });
    }
  }
  return { strength, cardio };
}
async function importText(text) {
  let rec;
  const t = text.trim();
  if (t.startsWith('{')) {
    const j = JSON.parse(t);
    const clean = r => { const { id, ...x } = r; return x; };
    rec = { strength: (j.strength || []).map(clean), cardio: (j.cardio || []).map(clean), templates: (j.templates || []).map(clean) };
  } else rec = csvToRecords(text);
  const kS = e => [e.date, e.exercise.toLowerCase(), e.kg, e.sets, e.reps || ''].join('|');
  const kC = e => [e.date, e.type.toLowerCase(), e.minutes, e.km || ''].join('|');
  const haveS = new Set(S.strength.map(kS)), haveC = new Set(S.cardio.map(kC));
  const names = exNames(); const canon = n => names.find(x => x.toLowerCase() === n.toLowerCase()) || n;
  const newS = rec.strength.filter(e => e.date && e.exercise && Number.isFinite(e.kg) && !haveS.has(kS(e))).map(e => ({ ...e, exercise: canon(e.exercise) }));
  const newC = rec.cardio.filter(e => e.date && e.type && Number.isFinite(e.minutes) && !haveC.has(kC(e)));
  const haveT = new Set(S.templates.map(t => t.name.toLowerCase()));
  const newT = (rec.templates || []).filter(t => t && t.name && Array.isArray(t.exercises) && !haveT.has(t.name.toLowerCase()));
  await dbBulk('strength', newS); await dbBulk('cardio', newC); await dbBulk('templates', newT);
  await reload();
  return { s: newS.length, c: newC.length, t: newT.length };
}
$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const r = await importText(await file.text());
    renderAll(); toast(r.s + r.c + r.t ? `Imported ${r.s} sets, ${r.c} cardio${r.t ? ', ' + r.t + ' templates' : ''}` : 'Nothing new to import');
  } catch (err) { console.error(err); alert('Could not read that file. Use a TrainLog backup (.json) or a CSV with date, exercise, kg, sets.'); }
  e.target.value = '';
});
$('#wipeBtn').onclick = async () => {
  if (!confirm('Delete ALL your training data on this device? Export a backup first!')) return;
  if (!confirm('Really delete everything?')) return;
  await dbClear('strength'); await dbClear('cardio'); await reload(); renderAll(); toast('All data deleted');
};

/* ---------- DATA tab ---------- */
async function renderData() {
  const days = new Set([...S.strength, ...S.cardio].map(e => e.date)).size;
  $('#counts').textContent = `${S.strength.length} strength entries, ${S.cardio.length} cardio entries, ${days} training days.`;
  $('#ver').textContent = `App version ${APP_VERSION}`;
  const lb = lsGet('lastBackup');
  $('#lastBackup').textContent = lb ? `Last backup export: ${new Date(lb).toLocaleDateString('en-GB')}` : 'You have not exported a backup yet. Do it now and then, in case you lose your phone.';
  let p = null; try { p = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch { /* ignore */ }
  $('#persist').textContent = p === true ? 'Storage: protected from automatic cleanup.' : 'Storage: normal. Install the app to your home screen to make it more durable, and export backups.';
}
function askPersist() { try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { /* ignore */ } }

let deferredInstall;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; $('#installBtn').hidden = true; } };

/* ---------- navigation / boot ---------- */
function renderAll() {
  renderLog();
  if (ui.tab === 'progress') renderProgress();
  if (ui.tab === 'history') renderHistory();
  if (ui.tab === 'data') renderData();
}
$$('nav button').forEach(b => b.addEventListener('click', () => {
  ui.tab = b.dataset.tab;
  $$('nav button').forEach(x => x.classList.toggle('on', x === b));
  $$('main > section').forEach(s => s.hidden = s.id !== 'tab-' + ui.tab);
  window.scrollTo(0, 0); renderAll();
}));

/* ---------- auto update ---------- */
function busy() {
  return $('#dlg').open || $$('#strengthForm input, #cardioForm input, #tplRows input').some(i => i.value && i.type !== 'date');
}
function setupAutoUpdate() {
  const hadController = !!navigator.serviceWorker.controller;   // false on the very first install
  let pending = false;
  const reloadNow = () => { toast('Updating…'); setTimeout(() => location.reload(), 300); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (busy()) pending = true; else reloadNow();            // never wipe something you are typing
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && pending) location.reload();        // apply when you leave the app
    else if (!document.hidden) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
  });
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(console.error);
}

(async function init() {
  $('#logDate').value = today();
  try { db = await openDB(); await reload(); }
  catch (e) { alert('Could not open local storage. Private browsing mode can cause this.'); console.error(e); }
  renderAll(); askPersist();
  if ('serviceWorker' in navigator) setupAutoUpdate();
})();
