// 示範資料：GAS_URL 尚未設定或網址加 ?demo=1 時使用，形狀與 doGet 回傳相同
window.EAR_DEMO = (function () {
  const specs = {
    'EK05_淺咖': { cycle: 2800, kgHr: 0.514 }, 'EK05_粉6': { cycle: 2800, kgHr: 0.514 },
    'EK39': { cycle: 2800, kgHr: 0.514 }, 'EK39_24H': { cycle: 2800, kgHr: 0.514 }, 'EK39-01': { cycle: 2800, kgHr: 0.514 },
    'EK46': { cycle: 5000, kgHr: 0.288 }, 'EK53-01': { cycle: 2800, kgHr: 0.514 },
    'EK57': { cycle: 5000, kgHr: 0.18 }, 'EK57_24h': { cycle: 5000, kgHr: 0.18 }, 'EK61': { cycle: 3500, kgHr: 0.257 },
  };
  const specOf = {};
  const set = (a, b, s) => { for (let i = a; i <= b; i++) specOf[i] = s; };
  set(31, 36, 'EK57'); specOf[37] = 'EK57_24h';
  set(45, 58, 'EK39-01'); set(59, 64, 'EK39'); specOf[65] = 'EK39_24H'; set(66, 72, 'EK39');
  set(73, 76, 'EK53-01'); set(77, 86, 'EK61'); set(87, 93, 'EK39'); set(94, 134, 'EK46');
  specOf[135] = 'EK05_淺咖'; specOf[140] = 'EK05_粉6'; specOf[141] = 'EK05_粉6'; specOf[142] = 'EK05_淺咖';

  const LAST = { 57: 703, 58: 696, 59: 80, 60: 45, 61: 49, 62: 38, 63: 74, 66: 1518, 67: 1615, 68: 1520, 69: 1540, 70: 1523, 71: 1521, 72: 1586,
    74: 1708, 75: 1622, 90: 2482, 91: 2485, 92: 2482, 94: 4450, 95: 4450, 96: 4450, 97: 4450, 98: 4450, 99: 4450, 100: 4450 };
  let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;

  const machines = Object.keys(specOf).map(Number).sort((a, b) => a - b).map(id => {
    const spec = specOf[id];
    const change = id === 58 ? { from: 'EK39-01', to: 'EK39', oldCycle: 2800, newCycle: 2800 } : null;
    const count = LAST[id] !== undefined ? LAST[id] : Math.floor(rnd() * specs[spec].cycle);
    return {
      id, spec: change ? change.to : spec, cycle: specs[change ? change.to : spec].cycle, change,
      last: id === 142 ? null : { count, date: '2026/12/10' }, todayValue: null,
    };
  });
  return { status: 'ok', today: '2026/12/11', readers: ['示範員A', '示範員B'], specs, machines, warnings: [] };
})();
