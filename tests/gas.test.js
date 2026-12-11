// 用 vm 載入 Code.gs，只測不碰 SpreadsheetApp 的純函式
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
const { resolveSpecs, pickLast, recordKey, validatePayload } = ctx;
const plain = o => JSON.parse(JSON.stringify(o));

test('resolveSpecs：取生效日 ≤ 今天的最新一列，未來的忽略', () => {
  const rows = [
    [45, 'EK39-01', '2026/12/04'],
    [45, 'EK46', '2026/12/20'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 45: { spec: 'EK39-01', change: null } });
});

test('resolveSpecs：今天生效且前一規格不同 → 換規格', () => {
  const rows = [
    [58, 'EK39-01', '2026/12/04'],
    [58, 'EK39', '2026/12/11'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 58: { spec: 'EK39', change: { from: 'EK39-01', to: 'EK39' } } });
  // 隔天就不再算換規格
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/12')), { 58: { spec: 'EK39', change: null } });
});

test('resolveSpecs：前一規格空白（新裝機）→ 不算換規格', () => {
  const rows = [
    [38, '', '2026/12/04'],
    [38, 'EK46', '2026/12/11'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 38: { spec: 'EK46', change: null } });
});

test('resolveSpecs：規格空白（未裝機）→ 不列入；列順序不影響', () => {
  const rows = [
    [140, 'EK05_粉6', '2026/12/11'],
    [39, '', '2026/12/04'],
    [140, 'EK05_淺咖', '2026/12/04'],
  ];
  assert.deepEqual(plain(resolveSpecs(rows, '2026/12/11')), { 140: { spec: 'EK05_粉6', change: { from: 'EK05_淺咖', to: 'EK05_粉6' } } });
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
