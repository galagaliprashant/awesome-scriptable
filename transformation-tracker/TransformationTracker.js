// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: heartbeat;

/*
 * Transformation Tracker — Scriptable widget + daily check-in
 *
 * Widgets (long-press → Edit Widget → Script: TransformationTracker):
 *   Medium → "Trend"        weight, change since Day 1, 7-day avg, trend chart
 *   Large  → "Today Board"  today's 6 habits, due times, 30-day %, streaks
 *   Small  → compact weight + habits done today
 * Tapping a widget opens the check-in. Run the script in the app to
 * log in (web app URL + PIN, kept in the iOS Keychain) and log your day.
 *
 * Writes only to the WEIGHT TRACKER tab through the Apps Script in Code.gs.
 */

const KC_URL = 'transformation.url';
const KC_PIN = 'transformation.pin';
const CACHE_FILE = 'transformation-cache.json';

const HABITS = [
  { name: '4 L water', due: '5 PM', hour: 17 },
  { name: '10k steps walking', due: '9 PM', hour: 21 },
  { name: '36 min meditation', due: '9 AM', hour: 9 },
  { name: '7 hours of sleep', due: '9 AM', hour: 9 },
  { name: 'Walk after meals', due: '9 PM', hour: 21 },
  { name: '10–15 min skipping', due: '9 AM', hour: 9 },
];

const C = {
  bg: '#141416', card: '#1E1E21', track: '#2A2A2E', text: '#F4F1EC',
  muted: '#A29E97', dot: '#5C5A57', coral: '#FF8A65', blue: '#7FB2FF', ring: '#4A4845',
};
const col = (hex, a) => new Color(hex, a === undefined ? 1 : a);

// ---- STATS START (pure JS, no Scriptable APIs) ----
function isoOf(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function dateOf(iso) {
  const p = iso.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}
function addDays(iso, n) {
  const d = dateOf(iso);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}

function computeStats(rows, todayIso) {
  rows = rows.filter(r => r.date <= todayIso).sort((a, b) => (a.date < b.date ? -1 : 1));
  const byDate = {};
  rows.forEach(r => { byDate[r.date] = r; });
  const first = rows[0];
  const today = byDate[todayIso] || { date: todayIso, weight: null, habits: [false, false, false, false, false, false] };
  const dayNum = first ? Math.round((dateOf(todayIso) - dateOf(first.date)) / 86400000) + 1 : 1;

  const logged = rows.filter(r => r.weight != null);
  const startWeight = logged.length ? logged[0].weight : null;
  const latest = logged.length ? logged[logged.length - 1] : null;
  let low = null;
  logged.forEach(r => { if (low === null || r.weight < low.weight) low = r; });

  const last7 = [];
  for (let i = 0; i < 7; i++) {
    const r = byDate[addDays(todayIso, -i)];
    if (r && r.weight != null) last7.push(r.weight);
  }
  const avg7 = last7.length ? last7.reduce((a, b) => a + b, 0) / last7.length : null;

  // 30-day completion per habit, counting missing days as not done
  const pct30 = [0, 1, 2, 3, 4, 5].map(k => {
    let done = 0;
    for (let i = 0; i < 30; i++) {
      const r = byDate[addDays(todayIso, -i)];
      if (r && r.habits[k]) done++;
    }
    return Math.round(done / 30 * 100);
  });

  const perfect = r => r && r.habits.every(Boolean);
  let best = 0, run = 0, prev = null;
  rows.forEach(r => {
    const consecutive = prev && addDays(prev, 1) === r.date;
    run = perfect(r) ? (consecutive ? run + 1 : 1) : 0;
    best = Math.max(best, run);
    prev = r.date;
  });
  let current = perfect(today) ? 1 : 0;
  for (let i = 1; perfect(byDate[addDays(todayIso, -i)]); i++) current++;

  // trend series: every logged weight with a trailing 7-entry average
  const series = logged.map((r, i) => {
    const win = logged.slice(Math.max(0, i - 6), i + 1).map(x => x.weight);
    return { date: r.date, weight: r.weight, avg: win.reduce((a, b) => a + b, 0) / win.length };
  });

  return {
    todayIso, dayNum, today,
    todayLogged: today.weight != null,
    doneToday: today.habits.filter(Boolean).length,
    startWeight, latest, low, avg7, pct30, best, current, series,
    firstDate: first ? first.date : todayIso,
    delta: startWeight != null && latest ? +(startWeight - latest.weight).toFixed(2) : null,
  };
}
// ---- STATS END ----

// ---------- formatting ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const shortDate = iso => { const d = dateOf(iso); return MONTHS[d.getMonth()] + ' ' + d.getDate(); };
const kg = w => (w == null ? '—' : (Math.round(w * 100) / 100).toString());
const deltaText = s => s.delta == null ? '' : (s.delta >= 0 ? '▼ ' + s.delta.toFixed(2) : '▲ ' + Math.abs(s.delta).toFixed(2)) + ' since Day 1';

// ---------- API ----------
async function api(body) {
  const url = Keychain.contains(KC_URL) ? Keychain.get(KC_URL) : null;
  const pin = Keychain.contains(KC_PIN) ? Keychain.get(KC_PIN) : null;
  if (!url || !pin) throw new Error('not_logged_in');
  const req = new Request(url);
  req.method = 'POST';
  req.headers = { 'Content-Type': 'application/json' };
  req.body = JSON.stringify(Object.assign({ pin }, body || {}));
  req.timeoutInterval = 25;
  const res = await req.loadJSON();
  if (!res || !res.ok) throw new Error((res && res.error) || 'request_failed');
  return res.rows;
}

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
function saveCache(rows) { fm.writeString(cachePath, JSON.stringify({ at: Date.now(), rows })); }
function loadCache() { return fm.fileExists(cachePath) ? JSON.parse(fm.readString(cachePath)).rows : null; }

async function getRows() {
  try {
    const rows = await api({ action: 'read' });
    saveCache(rows);
    return { rows, offline: false };
  } catch (e) {
    if (e.message === 'not_logged_in' || e.message === 'unauthorized') throw e;
    const rows = loadCache();
    if (!rows) throw e;
    return { rows, offline: true };
  }
}

// ---------- drawing helpers ----------
function text(stack, str, size, color, weight, rounded) {
  const t = stack.addText(String(str));
  t.textColor = col(color);
  const w = weight || 'regular';
  t.font = rounded
    ? (w === 'bold' ? Font.boldRoundedSystemFont(size) : w === 'semibold' ? Font.semiboldRoundedSystemFont(size) : Font.mediumRoundedSystemFont(size))
    : (w === 'bold' ? Font.boldSystemFont(size) : w === 'semibold' ? Font.semiboldSystemFont(size) : w === 'medium' ? Font.mediumSystemFont(size) : Font.systemFont(size));
  t.lineLimit = 1;
  return t;
}
function label(stack, str) {
  return text(stack, str.toUpperCase(), 11, C.muted, 'semibold');
}
function hstack(parent) { const s = parent.addStack(); s.layoutHorizontally(); s.centerAlignContent(); return s; }
function vstack(parent) { const s = parent.addStack(); s.layoutVertically(); return s; }

function trendImage(s, w, h) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const pts = s.series;
  if (pts.length < 2) return ctx.getImage();
  const vals = pts.map(p => p.weight);
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  const t0 = dateOf(s.firstDate).getTime(), t1 = Math.max(dateOf(s.todayIso).getTime(), t0 + 86400000);
  const X = iso => 4 + (dateOf(iso).getTime() - t0) / (t1 - t0) * (w - 8);
  const Y = v => 4 + (hi - v) / (hi - lo) * (h - 8);

  // start-weight guide
  const guide = new Path();
  for (let x = 0; x < w; x += 6) { guide.move(new Point(x, Y(s.startWeight))); guide.addLine(new Point(x + 2, Y(s.startWeight))); }
  ctx.addPath(guide); ctx.setStrokeColor(col('#3A3A3F')); ctx.setLineWidth(1); ctx.strokePath();

  ctx.setFillColor(col(C.dot));
  pts.forEach(p => ctx.fillEllipse(new Rect(X(p.date) - 1.4, Y(p.weight) - 1.4, 2.8, 2.8)));

  const line = new Path();
  pts.forEach((p, i) => { const pt = new Point(X(p.date), Y(p.avg)); i ? line.addLine(pt) : line.move(pt); });
  ctx.addPath(line); ctx.setStrokeColor(col(C.coral)); ctx.setLineWidth(2.2); ctx.strokePath();

  if (s.low) {
    const lx = X(s.low.date), ly = Y(s.low.weight);
    ctx.setFillColor(col(C.bg)); ctx.fillEllipse(new Rect(lx - 3.5, ly - 3.5, 7, 7));
    ctx.setStrokeColor(col(C.blue)); ctx.setLineWidth(2); ctx.strokeEllipse(new Rect(lx - 3.5, ly - 3.5, 7, 7));
  }
  const last = pts[pts.length - 1];
  ctx.setFillColor(col(C.coral)); ctx.fillEllipse(new Rect(X(last.date) - 4, Y(last.weight) - 4, 8, 8));
  return ctx.getImage();
}

function barImage(pct, w, h) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const track = new Path(); track.addRoundedRect(new Rect(0, 0, w, h), h / 2, h / 2);
  ctx.addPath(track); ctx.setFillColor(col(C.track)); ctx.fillPath();
  if (pct > 0) {
    const fill = new Path(); fill.addRoundedRect(new Rect(0, 0, Math.max(h, w * pct / 100), h), h / 2, h / 2);
    ctx.addPath(fill); ctx.setFillColor(col(pct >= 60 ? C.coral : C.blue)); ctx.fillPath();
  }
  return ctx.getImage();
}

// Tapping a widget runs this script with ?action=… so it can skip the menu.
function runUrl(action, extra) {
  return 'scriptable:///run/' + encodeURIComponent(Script.name()) + '?action=' + action + (extra || '');
}

// Medium widget width in points for the current iPhone (iOS doesn't expose it).
function mediumWidth() {
  const sz = Device.screenSize();
  const sw = Math.min(sz.width, sz.height);
  return sw >= 428 ? 364 : sw >= 414 ? 360 : sw >= 390 ? 338 : sw >= 375 ? 329 : 292;
}

function baseWidget() {
  const w = new ListWidget();
  w.backgroundColor = col(C.bg);
  w.url = runUrl('log');
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);   // iOS may still wait longer
  return w;
}

// ---------- widgets ----------
function trendWidget(s, offline) {
  const w = baseWidget();
  w.setPadding(14, 16, 12, 16);

  const head = hstack(w);
  label(head, 'Weight');
  head.addSpacer();
  text(head, 'Day ' + s.dayNum + ' · ' + shortDate(s.todayIso) + (offline ? ' · offline' : ''), 11, C.muted, 'medium');
  w.addSpacer(6);

  const row = hstack(w);
  row.bottomAlignContent();
  text(row, kg(s.latest && s.latest.weight), 36, C.text, 'semibold', true);
  text(row, ' kg', 15, C.muted, 'medium');
  row.addSpacer(10);
  const side = vstack(row);
  text(side, deltaText(s), 12, s.delta != null && s.delta < 0 ? C.coral : C.blue, 'semibold');
  side.addSpacer(2);
  text(side, '7-day avg ' + kg(s.avg7 && +s.avg7.toFixed(2)) + ' · low ' + kg(s.low && s.low.weight), 11, C.muted);
  row.addSpacer();
  w.addSpacer(6);

  const chartW = mediumWidth() - 32, chartH = 50;
  const chart = w.addImage(trendImage(s, chartW, chartH));
  chart.imageSize = new Size(chartW, chartH);
  w.addSpacer(2);

  const axis = hstack(w);
  text(axis, shortDate(s.firstDate), 10, C.muted);
  axis.addSpacer();
  text(axis, shortDate(s.todayIso), 10, C.muted);
  return w;
}

function todayWidget(s, offline) {
  const w = baseWidget();
  w.setPadding(16, 16, 14, 16);
  const d = dateOf(s.todayIso);

  const head = hstack(w);
  head.topAlignContent();
  head.url = runUrl('weight');
  const l = vstack(head);
  label(l, WEEKDAYS[d.getDay()] + ' · ' + shortDate(s.todayIso));
  l.addSpacer(2);
  text(l, 'Day ' + s.dayNum, 22, C.text, 'semibold', true);
  head.addSpacer();
  const r = vstack(head);
  const wrow = hstack(r);
  wrow.addSpacer();
  text(wrow, s.todayLogged ? kg(s.today.weight) : kg(s.latest && s.latest.weight), 22, C.text, 'semibold', true);
  text(wrow, ' kg', 12, C.muted, 'medium');
  r.addSpacer(2);
  const srow = hstack(r);
  srow.addSpacer();
  if (s.todayLogged) text(srow, 'Logged · ' + deltaText(s), 11, C.blue, 'semibold');
  else text(srow, 'Not weighed yet today', 11, C.coral, 'semibold');
  if (offline) { r.addSpacer(2); const o = hstack(r); o.addSpacer(); text(o, 'offline', 10, C.muted); }

  w.addSpacer(10);
  const rule = w.addStack();
  rule.size = new Size(0, 1);
  rule.backgroundColor = col(C.track);
  rule.addSpacer();
  w.addSpacer(6);

  // Only habits not yet done today are listed; ticking one removes it.
  const pending = HABITS.map((h, k) => ({ h, k })).filter(x => !s.today.habits[x.k]);
  if (!pending.length) {
    w.addSpacer();
    const done = hstack(w);
    done.addSpacer();
    const sym = SFSymbol.named('checkmark.circle.fill');
    sym.applyFont(Font.mediumSystemFont(28));
    const ic = done.addImage(sym.image);
    ic.imageSize = new Size(30, 30);
    ic.tintColor = col(C.coral);
    done.addSpacer(10);
    text(done, 'All 6 habits done today', 17, C.text, 'semibold', true);
    done.addSpacer();
  }
  pending.forEach(({ h, k }) => {
    const row = hstack(w);
    row.size = new Size(0, 34);
    row.url = runUrl('toggle', '&habit=' + k);
    const sym = SFSymbol.named('circle');
    sym.applyFont(Font.mediumSystemFont(17));
    const ic = row.addImage(sym.image);
    ic.imageSize = new Size(18, 18);
    ic.tintColor = col(C.ring);
    row.addSpacer(10);
    const mid = vstack(row);
    text(mid, h.name, 13, C.text, 'medium');
    mid.addSpacer(1);
    text(mid, 'Due ' + h.due + ' · tap when done', 10, C.muted);
    row.addSpacer();
    const right = vstack(row);
    right.size = new Size(78, 0);           // fixed column so bars line up on the right
    const pr = hstack(right);
    pr.addSpacer();
    text(pr, s.pct30[k] + '% · 30d', 10, C.muted);
    right.addSpacer(3);
    const br = hstack(right);
    br.addSpacer();
    const bar = br.addImage(barImage(s.pct30[k], 70, 4));
    bar.imageSize = new Size(70, 4);
    w.addSpacer(4);
  });

  w.addSpacer();
  const foot = hstack(w);
  foot.backgroundColor = col(C.card);
  foot.cornerRadius = 12;
  foot.setPadding(9, 12, 9, 12);
  text(foot, s.doneToday + ' / 6', 15, C.text, 'semibold', true);
  text(foot, ' done today', 12, C.muted);
  foot.addSpacer();
  text(foot, 'Best streak ', 11, C.muted);
  text(foot, s.best + ' days', 11, C.coral, 'bold');
  return w;
}

function smallWidget(s, offline) {
  const w = baseWidget();
  w.setPadding(14, 14, 14, 14);
  label(w, 'Day ' + s.dayNum + (offline ? ' · offline' : ''));
  w.addSpacer(4);
  const r = hstack(w);
  r.bottomAlignContent();
  text(r, kg(s.latest && s.latest.weight), 32, C.text, 'semibold', true);
  text(r, ' kg', 13, C.muted);
  text(w, deltaText(s), 11, C.blue, 'semibold');
  w.addSpacer();
  text(w, s.doneToday + ' / 6 habits today', 12, C.text, 'medium');
  w.addSpacer(2);
  text(w, s.todayLogged ? 'Weight logged' : 'Not weighed yet', 11, s.todayLogged ? C.muted : C.coral);
  return w;
}

function messageWidget(msg) {
  const w = baseWidget();
  w.setPadding(16, 16, 16, 16);
  label(w, 'Transformation');
  w.addSpacer(6);
  const t = text(w, msg, 13, C.text, 'medium');
  t.lineLimit = 4;
  return w;
}

function buildWidget(family, s, offline) {
  if (family === 'large' || family === 'extraLarge') return todayWidget(s, offline);
  if (family === 'small') return smallWidget(s, offline);
  return trendWidget(s, offline);
}

// ---------- app: login + check-in ----------
async function login() {
  const a = new Alert();
  a.title = 'Log in';
  a.message = 'Paste the Apps Script web app URL and enter your PIN.';
  a.addTextField('https://script.google.com/macros/s/…/exec', Keychain.contains(KC_URL) ? Keychain.get(KC_URL) : '');
  a.addSecureTextField('PIN', '');
  a.addAction('Log in');
  a.addCancelAction('Cancel');
  if (await a.presentAlert() === -1) return false;
  const url = a.textFieldValue(0).trim(), pin = a.textFieldValue(1).trim();
  if (!/^https:\/\/script\.google\.com\//.test(url) || !pin) { await notice('Check the URL and PIN', 'The URL must start with https://script.google.com/'); return login(); }
  Keychain.set(KC_URL, url);
  Keychain.set(KC_PIN, pin);
  try {
    saveCache(await api({ action: 'read' }));
    return true;
  } catch (e) {
    Keychain.remove(KC_PIN);
    await notice('Login failed', e.message === 'unauthorized' ? 'Wrong PIN.' : e.message);
    return login();
  }
}

async function notice(title, msg) {
  const a = new Alert();
  a.title = title; a.message = msg || '';
  a.addAction('OK');
  await a.presentAlert();
}

async function askWeight(current) {
  const a = new Alert();
  a.title = 'Weight (kg)';
  a.addTextField('e.g. 80.5', current == null ? '' : String(current));
  a.addAction('OK');
  a.addCancelAction('Cancel');
  if (await a.presentAlert() === -1) return undefined;
  const v = a.textFieldValue(0).replace(',', '.').trim();
  if (v === '') return null;
  const n = parseFloat(v);
  if (isNaN(n) || n < 30 || n > 250) { await notice('That doesn’t look right', 'Enter a weight between 30 and 250 kg.'); return askWeight(current); }
  return n;
}

async function checkIn(rows) {
  let dateIso = isoOf(new Date());
  const entryFor = iso => {
    const r = rows.find(x => x.date === iso);
    return { weight: r ? r.weight : null, habits: r ? r.habits.slice() : [false, false, false, false, false, false] };
  };
  let entry = entryFor(dateIso);
  let saved = false;

  const table = new UITable();
  table.showSeparators = true;

  const render = () => {
    table.removeAllRows();
    const h = new UITableRow(); h.isHeader = true; h.height = 60;
    const d = dateOf(dateIso);
    h.addText(WEEKDAYS[d.getDay()] + ', ' + shortDate(dateIso), 'Tap the date to change it').titleFont = Font.boldRoundedSystemFont(22);
    h.dismissOnSelect = false;
    h.onSelect = async () => {
      const p = new DatePicker();
      p.initialDate = dateOf(dateIso);
      p.maximumDate = new Date();
      const picked = await p.pickDate();
      dateIso = isoOf(picked);
      entry = entryFor(dateIso);
      render();
    };
    table.addRow(h);

    const wr = new UITableRow(); wr.height = 56; wr.dismissOnSelect = false;
    const wl = wr.addText('Weight', 'Tap to enter'); wl.widthWeight = 60;
    const wv = wr.addText(entry.weight == null ? '—' : entry.weight + ' kg'); wv.widthWeight = 40; wv.rightAligned(); wv.titleFont = Font.semiboldRoundedSystemFont(20);
    wr.onSelect = async () => { const v = await askWeight(entry.weight); if (v !== undefined) { entry.weight = v; render(); } };
    table.addRow(wr);

    HABITS.forEach((hb, k) => {
      const r = new UITableRow(); r.height = 50; r.dismissOnSelect = false;
      const t = r.addText((entry.habits[k] ? '✓  ' : '○  ') + hb.name, 'Due ' + hb.due);
      t.widthWeight = 80;
      if (entry.habits[k]) t.titleColor = col(C.coral);
      const st = r.addText(entry.habits[k] ? 'Done' : ''); st.widthWeight = 20; st.rightAligned();
      r.onSelect = () => { entry.habits[k] = !entry.habits[k]; render(); };
      table.addRow(r);
    });

    const save = new UITableRow(); save.height = 60; save.dismissOnSelect = true;
    const sb = save.addText('Save to sheet'); sb.centerAligned();
    sb.titleFont = Font.semiboldSystemFont(17); sb.titleColor = col(C.coral);
    save.onSelect = () => { saved = true; };
    table.addRow(save);
    table.reload();
  };

  render();
  await table.present(false);
  if (!saved) return null;

  const fresh = await api({ action: 'log', date: dateIso, weight: entry.weight, habits: entry.habits });
  saveCache(fresh);
  return fresh;
}

async function ensureLogin() {
  if (Keychain.contains(KC_URL) && Keychain.contains(KC_PIN)) return true;
  return await login();
}

// Widget tap anywhere → straight to the check-in
async function quickLog() {
  if (!(await ensureLogin())) return;
  try {
    const { rows } = await getRows();
    await checkIn(rows);   // saves silently; only errors show a popup
  } catch (e) {
    await notice('Couldn’t save', e.message);
  }
}

// Widget tap on a habit → tick/untick it for today
async function quickToggle(k) {
  if (!(k >= 0 && k < HABITS.length)) return quickLog();
  if (!(await ensureLogin())) return;
  try {
    const todayIso = isoOf(new Date());
    const { rows } = await getRows();
    const r = rows.find(x => x.date === todayIso);
    const habits = r ? r.habits.slice() : [false, false, false, false, false, false];
    habits[k] = !habits[k];
    saveCache(await api({ action: 'log', date: todayIso, habits }));   // no popup on success
  } catch (e) {
    await notice('Couldn’t save', e.message);
  }
}

// Widget tap on the weight → enter today's weight
async function quickWeight() {
  if (!(await ensureLogin())) return;
  try {
    const todayIso = isoOf(new Date());
    const { rows } = await getRows();
    const r = rows.find(x => x.date === todayIso);
    const v = await askWeight(r ? r.weight : null);
    if (v === undefined || v === null) return;
    saveCache(await api({ action: 'log', date: todayIso, weight: v }));   // no popup on success
  } catch (e) {
    await notice('Couldn’t save', e.message);
  }
}

async function appMenu() {
  if (!(await ensureLogin())) return;
  const a = new Alert();
  a.title = 'Transformation Tracker';
  a.addAction('Log today');
  a.addAction('Preview Trend widget');
  a.addAction('Preview Today Board widget');
  a.addAction('Turn on daily reminders');
  a.addDestructiveAction('Log out');
  a.addCancelAction('Close');
  const choice = await a.presentSheet();

  if (choice === 0) {
    const { rows } = await getRows();
    try {
      const fresh = await checkIn(rows);
      if (fresh) {
        await notice('Saved', 'Your WEIGHT TRACKER row is updated.');
        await todayWidget(computeStats(fresh, isoOf(new Date())), false).presentLarge();
      }
    } catch (e) {
      await notice('Couldn’t save', e.message);
    }
  } else if (choice === 1 || choice === 2) {
    const { rows, offline } = await getRows();
    const s = computeStats(rows, isoOf(new Date()));
    if (choice === 1) await trendWidget(s, offline).presentMedium();
    else await todayWidget(s, offline).presentLarge();
  } else if (choice === 3) {
    await scheduleReminders();
  } else if (choice === 4) {
    Keychain.remove(KC_PIN);
    if (fm.fileExists(cachePath)) fm.remove(cachePath);
    await notice('Logged out', 'Run the script again to log in.');
  }
}

async function scheduleReminders() {
  const ids = ['tt-9', 'tt-17', 'tt-21'];
  await Promise.all(ids.map(id => Notification.removePending([id])));
  const groups = { 9: [], 17: [], 21: [] };
  HABITS.forEach(h => groups[h.hour].push(h.name));
  for (const hour of [9, 17, 21]) {
    const n = new Notification();
    n.identifier = 'tt-' + hour;
    n.title = 'Transformation check-in';
    n.body = (hour === 9 ? 'Log your weight. ' : '') + 'Due now: ' + groups[hour].join(', ') + '.';
    n.openURL = runUrl('log');
    n.setDailyTrigger(hour, 0, true);
    await n.schedule();
  }
  await notice('Reminders on', 'Daily at 9 AM, 5 PM and 9 PM.');
}

// ---------- entry ----------
if (config.runsInWidget) {
  let widget;
  try {
    const { rows, offline } = await getRows();
    widget = buildWidget(config.widgetFamily, computeStats(rows, isoOf(new Date())), offline);
  } catch (e) {
    widget = messageWidget(e.message === 'not_logged_in' || e.message === 'unauthorized'
      ? 'Open Scriptable and run TransformationTracker to log in.'
      : 'Couldn’t reach the sheet (' + e.message + ').');
  }
  Script.setWidget(widget);
} else {
  const q = (typeof args !== 'undefined' && args.queryParameters) || {};
  if (q.action === 'log') await quickLog();
  else if (q.action === 'toggle') await quickToggle(parseInt(q.habit, 10));
  else if (q.action === 'weight') await quickWeight();
  else await appMenu();
}
Script.complete();
