const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, unsentIds } = require('../draft.js');

const fakeStorage = (init = {}) => {
  const m = { ...init };
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, m };
};

test('隔天打開：前一天的草稿還在，列為未送出', () => {
  const s = createStore(fakeStorage());
  s.save('2026/12/18', { reader: 'A', inputs: { 57: '100', 58: '' }, n: 1 });
  assert.equal(s.load('2026/12/19'), null);
  assert.deepEqual(s.pending('2026/12/19'), [{ date: '2026/12/18', n: 1 }]);
  assert.equal(s.load('2026/12/18').inputs[57], '100');
});

test('舊版單日草稿會搬到新格式', () => {
  const st = fakeStorage({ 'earband-draft': JSON.stringify({ date: '2026/12/18', reader: 'A', inputs: { 57: '100', 58: '', 59: '5' } }) });
  const s = createStore(st);
  assert.deepEqual(s.pending('2026/12/19'), [{ date: '2026/12/18', n: 2 }]);
  assert.equal(s.load('2026/12/18').reader, 'A');
  assert.equal(st.getItem('earband-draft'), null);
});

test('各日期互不影響，最早的排前面；n=0 不列', () => {
  const s = createStore(fakeStorage());
  s.save('2026/12/18', { inputs: {}, n: 3 });
  s.save('2026/12/16', { inputs: {}, n: 2 });
  s.save('2026/12/17', { inputs: {}, n: 0 });
  s.save('2026/12/19', { inputs: {}, n: 1 });
  assert.deepEqual(s.pending('2026/12/19').map(p => p.date), ['2026/12/16', '2026/12/18']);
  s.remove('2026/12/16');
  assert.deepEqual(s.pending('2026/12/19').map(p => p.date), ['2026/12/18']);
});

test('示範模式用不同 key，不碰真的草稿', () => {
  const st = fakeStorage();
  createStore(st, '-demo').save('2026/12/11', { inputs: {}, n: 1 });
  assert.deepEqual(createStore(st).pending(''), []);
});

test('內容壞掉不會當掉', () => {
  assert.deepEqual(createStore(fakeStorage({ 'earband-drafts': '{x', 'earband-draft': 'y' })).pending(''), []);
});

test('unsentIds：和已送出相同的不算、空白不算、0 要算', () => {
  const ms = [{ id: 1, todayValue: 100 }, { id: 2, todayValue: 100 }, { id: 3, todayValue: null }, { id: 4, todayValue: null }, { id: 5, todayValue: null }];
  assert.deepEqual(unsentIds(ms, { 1: '100', 2: '101', 3: '', 4: '0' }), [2, 4]);
});
