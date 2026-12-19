// 耳帶機台計數登記系統 — Google Apps Script 後端
// 部署方式：綁定在試算表（擴充功能 → Apps Script），見 README.md
// 計算規則：docs/計算邏輯說明.md

const TZ = 'Asia/Taipei';
const TAB = {
  SPEC: '規格參數',
  MACHINE: '機台規格',
  READER: '抄表人',
  DAILY: '每日紀錄',
  LATEST: '最新計數',
  MONTH: '月效率表',
};

const DAILY_HEADER = ['時間戳記', '日期', '抄表人', '機台號', '規格', '上次計數', '本次計數', '運轉分鐘', '落帶', '標記',
  '開始時間', '結束時間', '理論分鐘', '效率', 'kg/hr', '預估產量kg',
  '斷OP(次)', '斷DTY(次)', '斷針(次)', '換OP(眼)', '換DTY(眼)', '廢品kg', '備註'];
const SYS_COLS = 10;          // A–J 系統寫入
const RECENT_ROWS = 800;      // 重複送出時只往回找這麼多列
const GAP_DAYS = 7;           // 網頁提醒最近幾天沒有紀錄

// ═════════════ 純函式（tests/gas.test.js 測試） ═════════════

function toDateStr(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, TZ, 'yyyy/MM/dd');
  return String(v).trim();
}

// specRows: [[機台號, 規格, 生效日期字串]]
// 回傳 { 機台號: { spec, change: {from,to} | null, since: 目前規格生效日, reopened: 上一列規格空白（停用後重新開啟） } }
// 規格空白（未裝機）不列入
function resolveSpecs(specRows, today) {
  const byId = {};
  specRows.forEach(r => {
    const id = Number(r[0]);
    const date = String(r[2]);
    if (!id || !date || date > today) return;
    (byId[id] = byId[id] || []).push({ spec: String(r[1] || '').trim(), date });
  });
  const out = {};
  Object.keys(byId).forEach(id => {
    const list = byId[id].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const cur = list[list.length - 1];
    if (!cur.spec) return;
    const prev = list.length > 1 ? list[list.length - 2] : null;
    const change = cur.date === today && prev && prev.spec && prev.spec !== cur.spec
      ? { from: prev.spec, to: cur.spec } : null;
    out[id] = { spec: cur.spec, change, since: cur.date, reopened: !!(prev && !prev.spec) };
  });
  return out;
}

// 停用後重新開啟：停用前留下的舊計數不能當「上次計數」，當作首次抄表
function effectiveLast(last, info) {
  if (last && info && info.reopened && last.date < info.since) return null;
  return last;
}

// row: 最新計數分頁一列 [機台號, 計數, 日期, 規格, 前次計數, 前次日期]（日期已轉字串）
function pickLast(row, today) {
  if (!row) return { last: null, todayValue: null };
  const has = v => v !== '' && v !== null && v !== undefined;
  if (row[2] === today) {
    return {
      last: has(row[4]) ? { count: Number(row[4]), date: String(row[5]) } : null,
      todayValue: has(row[1]) ? Number(row[1]) : null,
    };
  }
  return { last: has(row[1]) ? { count: Number(row[1]), date: String(row[2]) } : null, todayValue: null };
}

// 補登用：從每日紀錄算出指定日期的上次計數
// rows: [[日期字串, 機台號, 本次計數]]（試算表順序）
// 回傳 { 機台號: { last: {count,date}|null, todayValue, later: 指定日之後最晚一筆的日期|null } }
function historyFor(rows, date) {
  const out = {};
  rows.forEach(r => {
    const id = Number(r[1]), d = String(r[0]);
    if (!id || !d || r[2] === '' || r[2] === null || r[2] === undefined) return;
    const o = out[id] || (out[id] = { last: null, todayValue: null, later: null });
    const count = Number(r[2]);
    if (d < date) {
      if (!o.last || d >= o.last.date) o.last = { count, date: d };
    } else if (d === date) {
      o.todayValue = count;
    } else if (!o.later || d > o.later) {
      o.later = d;
    }
  });
  return out;
}

// 日期參數：yyyy/MM/dd 且不晚於今天，否則用今天
function pickDate(param, today) {
  const d = String(param || '').trim();
  return /^\d{4}\/\d{2}\/\d{2}$/.test(d) && d <= today ? d : today;
}

// 最近 n 天（不含今天）完全沒有紀錄的日期；第一筆紀錄之前的日期不列
// dates: 有紀錄的日期字串。回傳 { days: [日期], lastRecord: 最後有紀錄的日期 }
function recentGaps(dates, today, n) {
  const has = {};
  dates.forEach(d => { if (d) has[d] = true; });
  const all = Object.keys(has).sort();
  if (!all.length) return { days: [], lastRecord: '' };
  const p = today.split('/').map(Number);
  const days = [];
  for (let k = n; k >= 1; k--) {
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] - k)).toISOString().slice(0, 10).replace(/-/g, '/');
    if (d > all[0] && !has[d]) days.push(d);
  }
  return { days, lastRecord: all[all.length - 1] };
}

// 最新計數一列（日期已轉字串）收到 date 的計數後應變成什麼；補登較舊日期不動目前計數，只可能更新前次
// row: [機台號, 計數, 日期, 規格, 前次計數, 前次日期]
function mergeLatest(row, id, count, date, spec) {
  if (!row) return [id, count, date, spec, '', ''];
  const cur = String(row[2]), prev = String(row[5] || '');
  if (date === cur) return [id, count, date, spec, row[4], row[5]];
  if (date > cur) return [id, count, date, spec, row[1], row[2]];
  if (!prev || date >= prev) return [row[0], row[1], row[2], row[3], count, date];
  return row.slice();
}

function recordKey(date, machine, spec) {
  return date + '|' + Number(machine) + '|' + spec;
}

function validatePayload(body) {
  if (!body || !body.date) return '缺少日期';
  if (!body.reader || !String(body.reader).trim()) return '抄表人必填';
  if (!Array.isArray(body.records)) return '沒有資料';
  return null;
}

// ═════════════ Web App ═════════════

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function todayStr() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy/MM/dd');
}

function readRows(sheet, cols) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, cols).getValues();
}

function readHistory(ss) {
  return readRows(ss.getSheetByName(TAB.DAILY), 7).map(r => [toDateStr(r[1]), r[3], r[6]]);
}

// 每日紀錄最後 RECENT_ROWS 列裡，有計數的日期（不重複）
function recentDates(ss) {
  const sh = ss.getSheetByName(TAB.DAILY);
  if (!sh || sh.getLastRow() < 2) return [];
  const last = sh.getLastRow(), start = Math.max(2, last - RECENT_ROWS + 1);
  const seen = {};
  sh.getRange(start, 2, last - start + 1, 6).getValues().forEach(r => {
    if (r[0] !== '' && r[5] !== '') seen[+r[0] || r[0]] = r[0];
  });
  return Object.keys(seen).map(k => toDateStr(seen[k]));
}

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const realToday = todayStr();
    const today = pickDate(e && e.parameter && e.parameter.date, realToday);
    const backfill = today !== realToday;
    const warnings = [];

    const specs = {};
    readRows(ss.getSheetByName(TAB.SPEC), 4).forEach(r => {
      const name = String(r[0]).trim();
      if (name) specs[name] = { cycle: Number(r[2]) || null, kgHr: Number(r[3]) || null };
    });

    const specRows = readRows(ss.getSheetByName(TAB.MACHINE), 3).map(r => [r[0], r[1], toDateStr(r[2])]);
    const resolved = resolveSpecs(specRows, today);

    const latest = {};
    const hist = backfill ? historyFor(readHistory(ss), today) : null;
    if (!backfill) {
      readRows(ss.getSheetByName(TAB.LATEST), 6).forEach(r => {
        latest[Number(r[0])] = [r[0], r[1], toDateStr(r[2]), r[3], r[4], toDateStr(r[5])];
      });
    }
    const locked = [];

    const readers = readRows(ss.getSheetByName(TAB.READER), 1)
      .map(r => String(r[0]).trim()).filter(Boolean);

    const machines = Object.keys(resolved).map(Number).sort((a, b) => a - b).filter(id => {
      // 補登：之後已有紀錄的機台不能補（會讓後面那筆的上次計數對不上）
      if (hist && hist[id] && hist[id].later) { locked.push({ id, later: hist[id].later, todayValue: hist[id].todayValue }); return false; }
      return true;
    }).map(id => {
      const { spec, change } = resolved[id];
      const cyc = s => (specs[s] ? specs[s].cycle : null);
      if (!cyc(spec)) warnings.push(`${id} 號的規格 ${spec} 不在「${TAB.SPEC}」或缺少落帶分鐘`);
      const p = hist ? (hist[id] || { last: null, todayValue: null }) : pickLast(latest[id], today);
      return {
        id, spec, cycle: cyc(spec),
        change: change ? { from: change.from, to: change.to, oldCycle: cyc(change.from), newCycle: cyc(change.to) } : null,
        last: effectiveLast(p.last, resolved[id]), todayValue: p.todayValue,
      };
    });

    return jsonOut({ status: 'ok', today, realToday, backfill, readers, specs, machines, locked, warnings,
      gaps: recentGaps(recentDates(ss), realToday, GAP_DAYS) });
  } catch (err) {
    return jsonOut({ status: 'error', message: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse(e.postData.contents);
    const bad = validatePayload(body);
    if (bad) return jsonOut({ status: 'error', message: bad });

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const daily = ss.getSheetByName(TAB.DAILY);
    if (!daily) return jsonOut({ status: 'error', message: '尚未初始化，請在試算表執行「耳帶系統 → 初始化分頁」' });

    const date = String(body.date);
    const realToday = todayStr();
    if (pickDate(date, realToday) !== date) return jsonOut({ status: 'error', message: '日期不正確：' + date });
    const dateVal = Utilities.parseDate(date, TZ, 'yyyy/MM/dd');
    const reader = String(body.reader).trim();
    const now = new Date();

    // 補登：之後已有紀錄的機台拒收
    if (date !== realToday) {
      const hist = historyFor(readHistory(ss), date);
      const bad = body.records.filter(r => hist[Number(r.machine)] && hist[Number(r.machine)].later).map(r => r.machine);
      if (bad.length) return jsonOut({ status: 'error', message: '這些機台在 ' + date + ' 之後已有紀錄，不能補登：' + bad.join('、') });
    }

    // 找今天已存在的列（重複送出時覆蓋系統欄，保留主管欄）
    const last = daily.getLastRow();
    const start = Math.max(2, last - RECENT_ROWS + 1);
    const index = {};
    if (last >= 2) {
      daily.getRange(start, 2, last - start + 1, 4).getValues().forEach((r, i) => {
        index[recordKey(toDateStr(r[0]), r[2], String(r[3]))] = start + i;
      });
    }

    let next = last + 1;
    const placed = []; // { rec, row }
    body.records.forEach(rec => {
      const sys = [now, dateVal, reader, Number(rec.machine), rec.spec, rec.last, rec.count, rec.run, rec.dropped ? 1 : 0, rec.flag || ''];
      const key = recordKey(date, rec.machine, rec.spec);
      let row = index[key];
      if (row) {
        daily.getRange(row, 1, 1, SYS_COLS).setValues([sys]);
      } else {
        row = next++;
        daily.getRange(row, 1, 1, SYS_COLS).setValues([sys]);
        daily.getRange(row, 13, 1, 4).setFormulas([rowFormulas(row)]);
        index[key] = row;
      }
      placed.push({ rec, row });
    });

    // 換規格：新規格列的開始時間 = 舊規格列的結束時間（換規格時間），並保護
    for (let i = 1; i < placed.length; i++) {
      const a = placed[i - 1], b = placed[i];
      if (a.rec.machine === b.rec.machine && a.rec.count === 0) {
        const cell = daily.getRange(b.row, 11);
        cell.setFormula('=L' + a.row).setBackground('#eceff1');
        cell.protect().setDescription('換規格：開始時間 = 換規格時間（固定）').setWarningOnly(true);
      }
    }

    updateLatest(ss, date, placed.map(p => p.rec));
    return jsonOut({ status: 'ok', written: placed.length });
  } catch (err) {
    return jsonOut({ status: 'error', message: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function rowFormulas(r) {
  return [
    `=IF(OR(K${r}="",L${r}=""),"",ROUND(IF(L${r}<=K${r},L${r}-K${r}+1,L${r}-K${r})*1440,0))`,
    `=IF(OR(H${r}="",M${r}="",M${r}=0),"",H${r}/M${r})`,
    `=IFERROR(VLOOKUP(E${r},'${TAB.SPEC}'!A:D,4,FALSE),"")`,
    `=IF(OR(H${r}="",O${r}=""),"",H${r}/60*O${r})`,
  ];
}

// 每台只留最後一筆（換規格日 = 新規格那筆）
function updateLatest(ss, date, records) {
  const sheet = ss.getSheetByName(TAB.LATEST);
  const rows = readRows(sheet, 6);
  const pos = {};
  rows.forEach((r, i) => { pos[Number(r[0])] = i; });
  const finalRec = {};
  records.forEach(rec => { finalRec[Number(rec.machine)] = rec; });

  // 日期一律先轉字串比較，寫回前再轉成日期
  const toStrRow = r => [r[0], r[1], toDateStr(r[2]), r[3], r[4], toDateStr(r[5])];
  const d = s => (s ? Utilities.parseDate(String(s), TZ, 'yyyy/MM/dd') : '');
  Object.keys(finalRec).forEach(id => {
    const rec = finalRec[id];
    const i = pos[id];
    const merged = mergeLatest(i === undefined ? null : toStrRow(rows[i]), Number(id), rec.count, date, rec.spec);
    const out = [merged[0], merged[1], d(merged[2]), merged[3], merged[4], d(merged[5])];
    if (i === undefined) { rows.push(out); pos[id] = rows.length - 1; } else rows[i] = out;
  });
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  if (rows.length) sheet.getRange(2, 1, rows.length, 6).setValues(rows);
}

// ═════════════ 試算表建置 ═════════════

function onOpen() {
  SpreadsheetApp.getUi().createMenu('耳帶系統')
    .addItem('初始化分頁', 'setupSheets')
    .addItem('重建月效率表', 'buildMonthSheet')
    .addItem('重建最新計數', 'rebuildLatest')
    .addToUi();
}

const SPEC_SEED = [
  // 規格, 重量kg, 落帶分鐘, kg/hr(單台), 備註
  ['EK05', 4, 2800, 0.514286, ''],
  ['EK34', 4, 1800, 0.8, ''],
  ['EK39', 4, 2800, 0.514286, '原 Excel 另有一列 2650 分 / 0.543396，未採用'],
  ['EK39-01', 4, 2800, 0.514286, ''],
  ['EK43', 4, 1900, 0.757895, ''],
  ['EK45', 4, 2760, 0.521739, ''],
  ['EK46', 4, 5000, 0.288, ''],
  ['EK51', 4, 1900, 0.757895, ''],
  ['EK53', 4, 2800, 0.514286, ''],
  ['EK53-01', 4, 2800, 0.514286, ''],
  ['EK57', 2.5, 5000, 0.18, ''],
  ['EK61', 2.5, 3500, 0.257143, ''],
  ['EK61-01', 4, 3300, 0.436364, ''],
  ['EK62', 4, 3200, 0.45, ''],
  ['EK63-01', 4, 3200, 0.45, ''],
  ['EK64', 4, 2900, 0.248276, ''],
];

function machineSeed() {
  // 規格只用基本名稱；紙本上的 _24h、顏色等改放「備註」欄（主管維護）
  const m = {}, note = { 37: '24h', 65: '24H', 135: '淺咖', 140: '粉6', 141: '粉6', 142: '淺咖' };
  const set = (a, b, s) => { for (let i = a; i <= b; i++) m[i] = s; };
  set(31, 37, 'EK57');
  set(38, 44, '');
  set(45, 58, 'EK39-01');
  set(59, 72, 'EK39');
  set(73, 76, 'EK53-01');
  set(77, 86, 'EK61');
  set(87, 93, 'EK39');
  set(94, 134, 'EK46');
  m[135] = 'EK05'; set(136, 139, ''); set(140, 142, 'EK05');
  const since = Utilities.parseDate('2026/12/04', TZ, 'yyyy/MM/dd');
  return Object.keys(m).map(id => [Number(id), m[id], since, note[id] || '']);
}

function ensureSheet(ss, name, header) {
  let sh = ss.getSheetByName(name);
  const created = !sh;
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#e0f2f1');
    sh.setFrozenRows(1);
  }
  return { sh, created };
}

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);

  const spec = ensureSheet(ss, TAB.SPEC, ['規格', '重量kg', '落帶分鐘', 'kg/hr（單台）', '備註']).sh;
  if (spec.getLastRow() < 2) spec.getRange(2, 1, SPEC_SEED.length, 5).setValues(SPEC_SEED);

  const mac = ensureSheet(ss, TAB.MACHINE, ['機台號', '規格', '生效日期', '備註']).sh;
  if (mac.getLastRow() < 2) {
    const seed = machineSeed();
    mac.getRange(2, 1, seed.length, 4).setValues(seed);
    mac.getRange('B1').setNote('只填基本規格名稱（須與「規格參數」一致），24h、顏色等寫在備註欄。規格空白 = 未裝機（畫面隱藏）。');
    mac.getRange('C1').setNote('換規格：新增一列（機台號、新規格、生效日期 = 換規格後第一次抄表的日期）。');
  }
  mac.getRange('C:C').setNumberFormat('yyyy/MM/dd');

  const reader = ensureSheet(ss, TAB.READER, ['姓名']).sh;
  if (reader.getLastRow() < 2) reader.getRange('A2').setNote('在 A 欄往下輸入抄表人姓名');

  const daily = ensureSheet(ss, TAB.DAILY, DAILY_HEADER).sh;
  daily.getRange('A:A').setNumberFormat('yyyy/MM/dd HH:mm');
  daily.getRange('B:B').setNumberFormat('yyyy/MM/dd');
  daily.getRange('K:L').setNumberFormat('HH:mm');
  daily.getRange('N:N').setNumberFormat('0.0%');
  daily.getRange('P:P').setNumberFormat('0.00');
  daily.getRange(1, 1, 1, SYS_COLS).setBackground('#cfd8dc');
  daily.getRange(1, 11, 1, 2).setBackground('#fff59d');
  daily.getRange(1, 13, 1, 4).setBackground('#cfd8dc');
  daily.getRange(1, 17, 1, 7).setBackground('#fff59d');
  if (!daily.getProtections(SpreadsheetApp.ProtectionType.RANGE).length) {
    daily.getRange('A:J').protect().setDescription('系統欄位（網頁寫入）').setWarningOnly(true);
    daily.getRange('M:P').protect().setDescription('公式欄位').setWarningOnly(true);
  }
  const rule = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$J2="待確認"').setBackground('#ffcdd2')
    .setRanges([daily.getRange('A2:W')]).build();
  // 效率 < 90% 標淺紅（排在最前面，優先於待確認整列底色）
  const lowEff = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(ISNUMBER($N2),$N2<0.9)').setBackground('#f4cccc')
    .setRanges([daily.getRange('N2:N')]).build();
  // 效率 > 100% 標淺藍（多半是抄表跨天或時間填錯）
  const highEff = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(ISNUMBER($N2),$N2>1)').setBackground('#c9daf8')
    .setRanges([daily.getRange('N2:N')]).build();
  daily.setConditionalFormatRules([lowEff, highEff, rule]);

  const latest = ensureSheet(ss, TAB.LATEST, ['機台號', '計數', '日期', '規格', '前次計數', '前次日期']).sh;
  latest.getRange('C:C').setNumberFormat('yyyy/MM/dd');
  latest.getRange('F:F').setNumberFormat('yyyy/MM/dd');

  buildMonthSheet();
  SpreadsheetApp.getActiveSpreadsheet().toast('分頁建立完成');
}

function colLetter(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// 月效率表：B1 填月份（該月任一天），公式依 B1 計算
function buildMonthSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TAB.MONTH);
  const keepMonth = sh ? sh.getRange('B1').getValue() : '';
  if (!sh) sh = ss.insertSheet(TAB.MONTH);
  sh.clear();

  const specs = readRows(ss.getSheetByName(TAB.SPEC), 1).map(r => String(r[0]).trim()).filter(Boolean);
  const D = `'${TAB.DAILY}'!`;
  const first = '$B$2';

  sh.getRange('A1').setValue('月份');
  sh.getRange('B1').setValue(keepMonth || new Date()).setNumberFormat('yyyy/MM').setBackground('#fff59d');
  sh.getRange('C1').setValue('← 改這格切換月份');
  sh.getRange('A2').setValue('月初');
  sh.getRange('B2').setFormula('=DATE(YEAR(B1),MONTH(B1),1)').setNumberFormat('yyyy/MM/dd');

  const head = ['日期'].concat(specs, ['當日總效率', '廢品kg', '斷OP(次)', '斷DTY(次)', '落帶(次)', '效率及其它說明']);
  sh.getRange(3, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#e0f2f1').setWrap(true);
  sh.setFrozenRows(3);

  const nSpec = specs.length;
  const totalCol = 2 + nSpec;
  const eff = (cond) => `IFERROR(SUMIFS(${D}$H:$H,${cond},${D}$M:$M,">0")/SUMIFS(${D}$M:$M,${cond},${D}$M:$M,">0"),"")`;
  const sum = (col, cond) => `SUMIFS(${D}$${col}:$${col},${cond})`;

  const rows = [];
  for (let d = 0; d < 31; d++) {
    const r = 4 + d;
    const dayCond = `${D}$B:$B,$A${r}`;
    const row = [`=IF(MONTH(${first}+${d})=MONTH(${first}),${first}+${d},"")`];
    for (let k = 0; k < nSpec; k++) {
      const c = colLetter(2 + k);
      row.push(`=IF($A${r}="","",${eff(`${dayCond},${D}$E:$E,${c}$3`)})`);
    }
    row.push(`=IF($A${r}="","",${eff(dayCond)})`);
    row.push(`=IF($A${r}="","",${sum('V', dayCond)})`);
    row.push(`=IF($A${r}="","",${sum('Q', dayCond)})`);
    row.push(`=IF($A${r}="","",${sum('R', dayCond)})`);
    row.push(`=IF($A${r}="","",${sum('I', dayCond)})`);
    row.push('');
    rows.push(row);
  }
  sh.getRange(4, 1, 31, head.length).setFormulas(rows);

  const tr = 35;
  const monthCond = `${D}$B:$B,">="&${first},${D}$B:$B,"<"&EDATE(${first},1)`;
  const total = ['總計'];
  for (let k = 0; k < nSpec; k++) total.push(`=${eff(`${monthCond},${D}$E:$E,${colLetter(2 + k)}$3`)}`);
  total.push(`=${eff(monthCond)}`, `=${sum('V', monthCond)}`, `=${sum('Q', monthCond)}`, `=${sum('R', monthCond)}`, `=${sum('I', monthCond)}`, '');
  sh.getRange(tr, 1, 1, head.length).setFormulas([total]).setFontWeight('bold').setBackground('#f5f5f5');
  sh.getRange(tr, 1).setValue('總計');

  [1, 2].forEach((back, i) => {
    const r = tr + 1 + i;
    const s = `EDATE(${first},-${back})`;
    const cond = `${D}$B:$B,">="&${s},${D}$B:$B,"<"&EDATE(${s},1)`;
    sh.getRange(r, 1).setFormula(`=TEXT(${s},"M")&"月平均效率"`);
    sh.getRange(r, totalCol).setFormula(`=${eff(cond)}`);
  });

  sh.getRange(4, 1, 31, 1).setNumberFormat('M月d日');
  sh.getRange(4, 2, 34, nSpec + 1).setNumberFormat('0.00%');
  sh.getRange(4, totalCol + 1, 32, 1).setNumberFormat('0.0');
  sh.setColumnWidths(2, nSpec + 1, 78);
}

// 從每日紀錄重算最新計數（主管手動刪改紀錄後使用）
function rebuildLatest() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rows = readRows(ss.getSheetByName(TAB.DAILY), 7);
  const hist = {}; // id -> [{date, count, spec}] 依日期，同日取最後一筆
  rows.forEach(r => {
    const id = Number(r[3]);
    if (!id || r[6] === '') return;
    const date = toDateStr(r[1]);
    const list = (hist[id] = hist[id] || []);
    if (list.length && list[list.length - 1].date === date) list[list.length - 1] = { date, count: r[6], spec: r[4] };
    else list.push({ date, count: r[6], spec: r[4] });
  });
  const out = Object.keys(hist).map(Number).sort((a, b) => a - b).map(id => {
    const list = hist[id].sort((a, b) => (a.date < b.date ? -1 : 1));
    const cur = list[list.length - 1], prev = list.length > 1 ? list[list.length - 2] : null;
    const d = s => Utilities.parseDate(s, TZ, 'yyyy/MM/dd');
    return [id, cur.count, d(cur.date), cur.spec, prev ? prev.count : '', prev ? d(prev.date) : ''];
  });
  const sh = ss.getSheetByName(TAB.LATEST);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 6).clearContent();
  if (out.length) sh.getRange(2, 1, out.length, 6).setValues(out);
  ss.toast('最新計數已重建：' + out.length + ' 台');
}
