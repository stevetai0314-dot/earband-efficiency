// 草稿（未送出的輸入）— 依日期分開存，前端與測試共用
// 原則：沒送出的數字絕不自動刪除；只有送出成功、與已送出的數字相同、或使用者按「不要了」才清掉
(function (root) {
  const KEY = 'earband-drafts';     // { 'yyyy/MM/dd': { reader, inputs, n } }
  const OLD_KEY = 'earband-draft';  // 舊版只存一天：{ date, reader, inputs }

  const filled = v => v !== undefined && v !== null && String(v).trim() !== '';
  const same = (v, saved) => filled(saved) && Number(v) === Number(saved);

  // 有輸入、而且和試算表上已送出的數字不同的機台
  // machines / locked: [{ id, todayValue }]
  function unsentIds(machines, inputs) {
    return machines.filter(m => filled(inputs[m.id]) && !same(inputs[m.id], m.todayValue)).map(m => m.id);
  }

  function createStore(storage, suffix) {
    const key = KEY + (suffix || ''), oldKey = OLD_KEY + (suffix || '');
    const parse = k => { try { return JSON.parse(storage.getItem(k) || 'null'); } catch (e) { return null; } };
    const count = d => (d.n !== undefined ? d.n : Object.values(d.inputs || {}).filter(filled).length);

    function readAll() {
      const all = parse(key) || {};
      const old = parse(oldKey);
      if (old && old.date) {   // 舊版草稿搬過來
        if (!all[old.date]) all[old.date] = { reader: old.reader || '', inputs: old.inputs || {} };
        storage.setItem(key, JSON.stringify(all));
        storage.removeItem(oldKey);
      }
      return all;
    }
    function save(date, draft) {
      const all = readAll();
      all[date] = draft;
      storage.setItem(key, JSON.stringify(all));
    }
    function remove(date) {
      const all = readAll();
      delete all[date];
      storage.setItem(key, JSON.stringify(all));
    }
    // 其他日期還沒送出的草稿，最早的在前
    function pending(exceptDate) {
      const all = readAll();
      return Object.keys(all).filter(d => d !== exceptDate && count(all[d]) > 0).sort()
        .map(date => ({ date, n: count(all[date]) }));
    }
    return { load: date => readAll()[date] || null, save, remove, pending };
  }

  const api = { createStore, unsentIds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EarDraft = api;
})(this);
