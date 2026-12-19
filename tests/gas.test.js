// 用 vm 載入 Code.gs，只測不碰 SpreadsheetApp 的純函式
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
const { resolveSpecs, pickLast, recordKey, validatePayload, effectiveLast } = ctx;
const plain = o => JSON.parse(JSON.stringify(o));

test('resolveSpecs：取生效日 ≤ 今天的最新一列，未來的忽略', () => {
  const rows = [
    [45, 'EK39-01', '2026/12/04'],
    [45, 'EK46', '2026/12/20'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 45: { spec: 'EK39-01', change: null, since: '2026/12/04', reopened: false } });
});

test('resolveSpecs：今天生效且前一規格不同 → 換規格', () => {
  const rows = [
    [58, 'EK39-01', '2026/12/04'],
    [58, 'EK39', '2026/12/11'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 58: { spec: 'EK39', change: { from: 'EK39-01', to: 'EK39' }, since: '2026/12/11', reopened: false } });
  // 隔天就不再算換規格
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/12')), { 58: { spec: 'EK39', change: null, since: '2026/12/11', reopened: false } });
});

test('resolveSpecs：前一規格空白（新裝機）→ 不算換規格', () => {
  const rows = [
    [38, '', '2026/12/04'],
    [38, 'EK46', '2026/12/11'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 38: { spec: 'EK46', change: null, since: '2026/12/11', reopened: true } });
});

test('resolveSpecs：規格空白（未裝機）→ 不列入；列順序不影響', () => {
  const rows = [
    [140, 'EK05_粉6', '2026/12/11'],
    [39, '', '2026/12/04'],
    [140, 'EK05_淺咖', '2026/12/04'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 140: { spec: 'EK05_粉6', change: { from: 'EK05_淺咖', to: 'EK05_粉6' }, since: '2026/12/11', reopened: false } });
});

test('pickLast：最新計數是前一天 → 當作上次', () => {
  const r = pickLast([94, 4450, '2026/12/10', 'EK46', 4930, '2026/12/09'], '2026/12/11');
  assert.deepEqual(plain(r), { last: { count: 4450, date: '2026/12/10' }, todayValue: null });
});

test('pickLast：今天已送過 → 上次用前次、今天的值預填', () => {
  const r = pickLast([94, 3973, '2026/12/11', 'EK46', 4450, '2026/12/10'], '2026/12/11');
  assert.deepEqual(plain(r), { last: { count: 4450, date: '2026/12/10' }, todayValue: 3973 });
});

test('pickLast：今天首次抄表又重送 → 上次仍為 null', () => {
  const r = pickLast([63, 1000, '2026/12/11', 'EK39', '', ''], '2026/12/11');
  assert.deepEqual(plain(r), { last: null, todayValue: 1000 });
});

test('pickLast：沒有紀錄 → null', () => {
  assert.deepEqual(plain(pickLast(undefined, '2026/12/11')), { last: null, todayValue: null });
});

test('recordKey', () => {
  assert.equal(recordKey('2026/12/11', 58, 'EK39'), '2026/12/11|58|EK39');
});

test('validatePayload', () => {
  assert.equal(validatePayload({ date: '2026/12/11', reader: '  ', records: [] }), '抄表人必填');
  assert.equal(validatePayload({ date: '2026/12/11', reader: '示範員A' }), '沒有資料');
  assert.equal(validatePayload({ reader: '示範員A', records: [] }), '缺少日期');
  assert.equal(validatePayload({ date: '2026/12/11', reader: '示範員A', records: [] }), null);
});

test('resolveSpecs：全新機台（只有一列）→ 不算重新開啟', () => {
  assert.deepEqual(plain(resolveSpecs([[38, 'EK46', '2026/12/11']], '2026/12/11')),
    { 38: { spec: 'EK46', change: null, since: '2026/12/11', reopened: false } });
});

test('effectiveLast：停用後重新開啟，舊計數早於生效日 → 當首次抄表', () => {
  const info = { spec: 'EK46', change: null, since: '2026/12/11', reopened: true };
  assert.equal(effectiveLast({ count: 1500, date: '2026/11/05' }, info), null);
});

test('effectiveLast：重新開啟後已抄過（計數日期 ≥ 生效日）→ 正常使用', () => {
  const info = { spec: 'EK46', change: null, since: '2026/12/11', reopened: true };
  assert.deepEqual(plain(effectiveLast({ count: 4800, date: '2026/12/11' }, info)), { count: 4800, date: '2026/12/11' });
});

test('effectiveLast：一般機台 / 換規格 → 原樣', () => {
  const last = { count: 696, date: '2026/12/10' };
  assert.equal(effectiveLast(last, { spec: 'EK39', change: { from: 'EK39-01', to: 'EK39' }, since: '2026/12/11', reopened: false }), last);
  assert.equal(effectiveLast(null, { spec: 'EK39', change: null, since: '2026/12/04', reopened: false }), null);
});

// ── 補登日期 ──
const { historyFor, pickDate, mergeLatest } = ctx;

test('pickDate：格式對且不晚於今天才採用，否則今天', () => {
  assert.equal(pickDate('2026/12/12', '2026/12/14'), '2026/12/12');
  assert.equal(pickDate('2026/12/15', '2026/12/14'), '2026/12/14');
  assert.equal(pickDate('2026-12-12', '2026/12/14'), '2026/12/14');
  assert.equal(pickDate(undefined, '2026/12/14'), '2026/12/14');
});

test('historyFor：上次＝指定日前最晚一筆；同日取最後一列；之後有紀錄標 later', () => {
  const rows = [
    ['2026/12/10', 57, 237],
    ['2026/12/11', 57, 2311],
    ['2026/12/10', 58, 226],
    ['2026/12/11', 58, 0],      // 換規格：舊規格列
    ['2026/12/11', 58, 2312],   // 新規格列（後寫）
    ['2026/12/13', 59, 100],
    ['2026/12/11', 60, ''],     // 空計數略過
  ];
  const h = plain(historyFor(rows, '2026/12/12'));
  assert.deepEqual(h[57], { last: { count: 2311, date: '2026/12/11' }, todayValue: null, later: null });
  assert.deepEqual(h[58], { last: { count: 2312, date: '2026/12/11' }, todayValue: null, later: null });
  assert.deepEqual(h[59], { last: null, todayValue: null, later: '2026/12/13' });
  assert.equal(h[60], undefined);
  const h11 = plain(historyFor(rows, '2026/12/11'));
  assert.deepEqual(h11[57], { last: { count: 237, date: '2026/12/10' }, todayValue: 2311, later: null });
});

test('mergeLatest：新日期往前推、同日覆蓋、補登較舊日期只動前次', () => {
  const row = [57, 2311, '2026/12/11', 'EK39-01', 237, '2026/12/10'];
  assert.deepEqual(plain(mergeLatest(row, 57, 900, '2026/12/12', 'EK39-01')), [57, 900, '2026/12/12', 'EK39-01', 2311, '2026/12/11']);
  assert.deepEqual(plain(mergeLatest(row, 57, 2300, '2026/12/11', 'EK39-01')), [57, 2300, '2026/12/11', 'EK39-01', 237, '2026/12/10']);
  // 目前 12/13、前次 12/11，補登 12/12 → 前次改成 12/12
  const row2 = [57, 500, '2026/12/13', 'EK39-01', 2311, '2026/12/11'];
  assert.deepEqual(plain(mergeLatest(row2, 57, 900, '2026/12/12', 'EK39-01')), [57, 500, '2026/12/13', 'EK39-01', 900, '2026/12/12']);
  // 比前次還舊 → 不動
  assert.deepEqual(plain(mergeLatest(row2, 57, 1, '2026/12/05', 'EK39-01')), row2);
  assert.deepEqual(plain(mergeLatest(null, 57, 1, '2026/12/05', 'EK39-01')), [57, 1, '2026/12/05', 'EK39-01', '', '']);
});

test('recentGaps：列出最近 7 天沒有紀錄的日期，不含今天', () => {
  const dates = ['2026/12/10', '2026/12/11', '2026/12/12', '2026/12/15'];
  assert.deepEqual(plain(ctx.recentGaps(dates, '2026/12/19', 7)),
    { days: ['2026/12/13', '2026/12/14', '2026/12/16', '2026/12/17', '2026/12/18'], lastRecord: '2026/12/15' });
});

test('recentGaps：跨年、還沒有任何紀錄、開始使用前的日期不列', () => {
  assert.deepEqual(plain(ctx.recentGaps(['2026/12/30'], '2027/01/02', 7)).days, ['2026/12/31', '2027/01/01']);
  assert.deepEqual(plain(ctx.recentGaps([], '2026/12/19', 7)), { days: [], lastRecord: '' });
  assert.deepEqual(plain(ctx.recentGaps(['2026/12/19'], '2026/12/19', 7)).days, []);
});
