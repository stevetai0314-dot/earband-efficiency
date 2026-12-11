const test = require('node:test');
const assert = require('node:assert/strict');
const { calcRun, buildRecords, summarize, MAX_RUN } = require('../calc.js');

test('一般：上次 − 本次', () => {
  const r = calcRun({ last: 4450, now: '3973', cycle: 5000 });
  assert.equal(r.run, 477);
  assert.equal(r.dropped, false);
  assert.equal(r.err, false);
});

test('落帶：負數加回落帶分鐘數', () => {
  const r = calcRun({ last: 80, now: '2500', cycle: 2800 });
  assert.equal(r.run, 380);
  assert.equal(r.dropped, true);
  assert.equal(r.err, false);
});

test('差值 −1 視為誤差，不算落帶但標異常', () => {
  const r = calcRun({ last: 100, now: '101', cycle: 2800 });
  assert.equal(r.run, -1);
  assert.equal(r.dropped, false);
  assert.equal(r.err, true);
});

test('換規格：舊段 = 上次、新段 = 新落帶 − 本次', () => {
  const r = calcRun({ last: 696, now: '2500', cycle: 2800, change: { newCycle: 2800 } });
  assert.equal(r.change, true);
  assert.equal(r.oldRun, 696);
  assert.equal(r.newRun, 300);
  assert.equal(r.run, 996);
  assert.equal(r.err, false);
});

test('空白 → empty', () => {
  assert.equal(calcRun({ last: 10, now: '', cycle: 2800 }).empty, true);
  assert.equal(calcRun({ last: 10, now: undefined, cycle: 2800 }).empty, true);
});

test('首次抄表（沒有上次計數）→ run null、不標異常', () => {
  const r = calcRun({ last: null, now: '2000', cycle: 2800 });
  assert.equal(r.first, true);
  assert.equal(r.run, null);
  assert.equal(r.err, false);
});

test('超過一天 → 異常', () => {
  const r = calcRun({ last: 38, now: '200', cycle: 2800 });
  assert.equal(r.run, 2638);
  assert.equal(r.err, true);
  assert.equal(MAX_RUN, 1440);
});

const machines = [
  { id: 57, spec: 'EK39-01', cycle: 2800, change: null, last: { count: 703, date: '2026/12/10' } },
  { id: 58, spec: 'EK39', cycle: 2800, change: { from: 'EK39-01', to: 'EK39', oldCycle: 2800, newCycle: 2800 }, last: { count: 696, date: '2026/12/10' } },
  { id: 62, spec: 'EK39', cycle: 2800, change: null, last: { count: 38, date: '2026/12/10' } },
  { id: 63, spec: 'EK39', cycle: 2800, change: null, last: null },
  { id: 64, spec: 'EK39', cycle: 2800, change: null, last: { count: 500, date: '2026/12/10' } },
];
const inputs = { 57: '237', 58: '2500', 62: '200', 63: '1000' };

test('buildRecords：換規格輸出兩筆、未填不輸出、異常標待確認', () => {
  const rows = buildRecords(machines, inputs);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], { machine: 57, spec: 'EK39-01', last: 703, count: 237, run: 466, dropped: false, flag: '' });
  assert.deepEqual(rows[1], { machine: 58, spec: 'EK39-01', last: 696, count: 0, run: 696, dropped: false, flag: '' });
  assert.deepEqual(rows[2], { machine: 58, spec: 'EK39', last: 2800, count: 2500, run: 300, dropped: false, flag: '' });
  assert.equal(rows[3].flag, '待確認');
  assert.equal(rows[3].dropped, true);
  assert.deepEqual(rows[4], { machine: 63, spec: 'EK39', last: '', count: 1000, run: '', dropped: false, flag: '' });
});

test('summarize：已填、未填、異常、換規格', () => {
  const s = summarize(machines, inputs);
  assert.equal(s.total, 5);
  assert.equal(s.done, 4);
  assert.deepEqual(s.missing, [64]);
  assert.deepEqual(s.abnormal, [{ id: 62, run: 2638 }]);
  assert.deepEqual(s.changed, [{ id: 58, from: 'EK39-01', to: 'EK39' }]);
});
