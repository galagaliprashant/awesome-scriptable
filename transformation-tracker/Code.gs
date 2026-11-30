/**
 * Transformation Tracker — Google Apps Script backend.
 *
 * Create this as a STANDALONE project in your own Google account
 * (script.google.com → New project), not via Extensions → Apps Script,
 * so the project belongs to you and not to the sheet's owner.
 * Set a PIN in Project Settings → Script properties (key: PIN), then
 * Deploy → Web app (Execute as: Me, Who has access: Anyone). See README.md.
 *
 * It only ever touches the "WEIGHT TRACKER" tab, columns B–K:
 *   B Day #  C Date  D Weight  E Unit  F–K six habit checkboxes
 */

// The spreadsheet ID from its URL: docs.google.com/spreadsheets/d/<ID>/edit
const SPREADSHEET_ID = '1ao-6DdEnae7g2gwVt-FoAfeVCISFwYddo8a7Q3u1ABU';
const SHEET_NAME = 'WEIGHT TRACKER';
const FIRST_ROW = 5;      // first data row (Day 1)
const FIRST_COL = 2;      // column B
const NUM_COLS = 10;      // B..K
const HABITS = 6;         // F..K
const UNIT = 'kg ';       // matches what the sheet already uses

function doGet(e) {
  return handle_(e && e.parameter ? e.parameter : {});
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }
  return handle_(body);
}

function handle_(req) {
  const pin = String(PropertiesService.getScriptProperties().getProperty('PIN') || '').trim();
  if (!pin) return json_({ ok: false, error: 'pin_not_configured' });
  const sent = String(req.pin === undefined || req.pin === null ? '' : req.pin).trim();
  if (!sent) return json_({ ok: false, error: 'unauthorized', detail: 'no_pin_received' });
  if (sent !== pin) {
    return json_({ ok: false, error: 'unauthorized', detail: 'pin_mismatch', sent_length: sent.length, saved_length: pin.length });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sh = ss.getSheetByName(SHEET_NAME);
    if (!sh) return json_({ ok: false, error: 'sheet_not_found' });
    const tz = ss.getSpreadsheetTimeZone();

    if (req.action === 'log') {
      const err = writeDay_(sh, tz, req);
      if (err) return json_({ ok: false, error: err });
    }
    return json_({ ok: true, rows: readRows_(sh, tz) });
  } finally {
    lock.releaseLock();
  }
}

/** All data rows as [{day, date:'yyyy-MM-dd', weight:number|null, habits:[bool x6]}]. */
function readRows_(sh, tz) {
  const last = sh.getLastRow();
  if (last < FIRST_ROW) return [];
  const values = sh.getRange(FIRST_ROW, FIRST_COL, last - FIRST_ROW + 1, NUM_COLS).getValues();
  const rows = [];
  values.forEach(function (v) {
    const date = toIso_(v[1], tz);
    if (!date) return;
    const w = parseFloat(v[2]);
    rows.push({
      day: parseInt(String(v[0]).replace(/[^0-9]/g, ''), 10) || null,
      date: date,
      weight: isNaN(w) ? null : w,
      habits: v.slice(4, 4 + HABITS).map(function (x) { return x === true || x === 'TRUE'; })
    });
  });
  return rows;
}

/** Writes weight/habits for req.date; adds rows after the last date when needed. */
function writeDay_(sh, tz, req) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.date || ''))) return 'bad_date';
  const weight = req.weight === null || req.weight === undefined || req.weight === '' ? null : Number(req.weight);
  if (weight !== null && (isNaN(weight) || weight < 30 || weight > 250)) return 'bad_weight';
  const habits = Array.isArray(req.habits) ? req.habits : null;
  if (habits && habits.length !== HABITS) return 'bad_habits';

  let row = findRow_(sh, tz, req.date);
  if (!row) {
    row = extendTo_(sh, tz, req.date);
    if (!row) return 'date_before_program_or_gap_too_large';
  }
  if (weight !== null) sh.getRange(row, FIRST_COL + 2, 1, 2).setValues([[weight, UNIT]]);
  if (habits) {
    sh.getRange(row, FIRST_COL + 4, 1, HABITS).setValues([habits.map(function (h) { return h === true; })]);
  }
  return null;
}

function findRow_(sh, tz, iso) {
  const last = sh.getLastRow();
  if (last < FIRST_ROW) return null;
  const dates = sh.getRange(FIRST_ROW, FIRST_COL + 1, last - FIRST_ROW + 1, 1).getValues();
  for (let i = 0; i < dates.length; i++) {
    if (toIso_(dates[i][0], tz) === iso) return FIRST_ROW + i;
  }
  return null;
}

/** Appends one row per day after the last dated row until `iso`; returns iso's row. */
function extendTo_(sh, tz, iso) {
  let last = sh.getLastRow();
  // walk up to the last row that really has a date (other columns may run longer)
  while (last >= FIRST_ROW && !toIso_(sh.getRange(last, FIRST_COL + 1).getValue(), tz)) last--;
  if (last < FIRST_ROW) return null;
  const lastVals = sh.getRange(last, FIRST_COL, 1, NUM_COLS).getValues()[0];
  const lastIso = toIso_(lastVals[1], tz);
  if (!lastIso || iso <= lastIso) return null;
  const gap = daysBetween_(lastIso, iso);
  if (gap > 60) return null;

  let day = parseInt(String(lastVals[0]).replace(/[^0-9]/g, ''), 10) || (last - FIRST_ROW + 1);
  let date = isoToDate_(lastIso);
  for (let i = 0; i < gap; i++) {
    if (last >= sh.getMaxRows()) sh.insertRowAfter(last);
    const src = sh.getRange(last, FIRST_COL, 1, NUM_COLS);
    const dst = sh.getRange(last + 1, FIRST_COL, 1, NUM_COLS);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    src.copyTo(dst, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    day += 1;
    date = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    dst.setValues([[day, date, '', UNIT, false, false, false, false, false, false]]);
    last += 1;
  }
  return last;
}

/** Date cell (real date or text like "Jul/8/2026", "7/8/2026", "08/07/2026") → yyyy-MM-dd. */
function toIso_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  if (!s) return null;
  const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  let m = s.match(/^([A-Za-z]{3})[a-z]*[\/\s-](\d{1,2})[\/,\s-]+(\d{4})$/);
  if (m && months[m[1].toLowerCase()]) return pad_(m[3], months[m[1].toLowerCase()], m[2]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const a = +m[1], b = +m[2];
    return a > 12 ? pad_(m[3], b, a) : pad_(m[3], a, b);   // month-first unless impossible
  }
  return null;
}

function pad_(y, mo, d) {
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

function isoToDate_(iso) {
  const p = iso.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function daysBetween_(a, b) {
  return Math.round((isoToDate_(b) - isoToDate_(a)) / 86400000);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
