// 耳帶機台計數 — 計算核心（前端與測試共用）
// 規則見 docs/計算邏輯說明.md
(function (root) {
  const MAX_RUN = 1440; // 一天抄一次，運轉超過一天視為異常

  const isBlank = v => v === undefined || v === null || String(v).trim() === '';

  // 計算一台機台的運轉分鐘
  // last: 上次計數（null = 首次抄表）；now: 本次輸入字串；cycle: 目前規格落帶分鐘
  // change: 換規格時 { newCycle }
  function calcRun({ last, now, cycle, change }) {
    if (isBlank(now)) return { empty: true };
    const n = Number(now);
    if (last === null || last === undefined) {
      return { first: true, run: null, dropped: false, change: false, err: false };
    }
    if (change) {
      // 舊規格必跑到 0：舊段 = 上次計數；新段 = 新規格落帶分鐘 − 本次
      const oldRun = last, newRun = change.newCycle - n, run = oldRun + newRun;
      return { run, oldRun, newRun, change: true, dropped: false, err: newRun < 0 || run < 0 || run > MAX_RUN };
    }
    let run = last - n, dropped = false;
    if (run < -1) { run += cycle; dropped = true; }
    return { run, dropped, change: false, err: run < 0 || run > MAX_RUN };
  }

  const runOf = (m, inputs) => calcRun({
    last: m.last ? m.last.count : null,
    now: inputs[m.id],
    cycle: m.cycle,
    change: m.change ? { newCycle: m.change.newCycle } : null,
  });

  // 轉成要寫入試算表的資料列；換規格機台拆成舊、新兩列
  function buildRecords(machines, inputs) {
    const rows = [];
    machines.forEach(m => {
      const r = runOf(m, inputs);
      if (r.empty) return;
      const count = Number(inputs[m.id]), flag = r.err ? '待確認' : '';
      if (r.change) {
        rows.push({ machine: m.id, spec: m.change.from, last: m.last.count, count: 0, run: r.oldRun, dropped: false, flag });
        rows.push({ machine: m.id, spec: m.change.to, last: m.change.newCycle, count, run: r.newRun, dropped: false, flag });
      } else {
        rows.push({
          machine: m.id, spec: m.spec,
          last: r.first ? '' : m.last.count, count,
          run: r.first ? '' : r.run, dropped: !!r.dropped, flag,
        });
      }
    });
    return rows;
  }

  function summarize(machines, inputs) {
    const s = { total: machines.length, done: 0, missing: [], abnormal: [], changed: [] };
    machines.forEach(m => {
      const r = runOf(m, inputs);
      if (r.empty) { s.missing.push(m.id); return; }
      s.done++;
      if (r.err) s.abnormal.push({ id: m.id, run: r.run });
      if (r.change) s.changed.push({ id: m.id, from: m.change.from, to: m.change.to });
    });
    return s;
  }

  const api = { MAX_RUN, calcRun, buildRecords, summarize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EarCalc = api;
})(this);
