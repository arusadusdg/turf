// Parametric calculation questions. Each generator returns {prompt, answer, unit, tolerance, explain}.

const ri = (lo, hi, step = 1) => lo + step * Math.floor(Math.random() * (Math.floor((hi - lo) / step) + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const round = (x, dp = 2) => Math.round(x * 10 ** dp) / 10 ** dp;
const fmt = (n) => n.toLocaleString('en-GB');

const FIRMS = ['Kessler Bikes', 'NordBrew', 'Velora AG', 'Lumen Studio', 'Backstube Lindner', 'ReThread', 'Altmann Textil', 'Rhein Robotics'];
const PRODUCTS = { 'Kessler Bikes': 'e-bikes', NordBrew: 'bottles', 'Velora AG': 'kettles', 'Lumen Studio': 'lamps',
  'Backstube Lindner': 'loaves', ReThread: 'backpacks', 'Altmann Textil': 'shirts', 'Rhein Robotics': 'robot arms' };

export const GENERATORS = {
  defect_rate() {
    const firm = pick(FIRMS); const item = PRODUCTS[firm];
    const total = ri(2000, 40000, 100);
    const defective = Math.max(3, Math.round(total * ri(5, 80) / 1000));
    const ans = round(defective / total * 100);
    return {
      prompt: `${firm} produced ${fmt(total)} ${item} last month. Quality checks found ${fmt(defective)} defective ${item}.\nCalculate the defect rate.`,
      answer: String(ans), unit: '%', tolerance: 0.05,
      explain: `Defect rate = defective units ÷ total units × 100 = ${fmt(defective)} ÷ ${fmt(total)} × 100 = ${ans}%.`,
    };
  },
  capacity_utilisation() {
    const firm = pick(FIRMS); const item = PRODUCTS[firm];
    const cap = ri(1000, 20000, 250);
    const actual = Math.round(cap * ri(450, 990) / 1000);
    const ans = round(actual / cap * 100);
    return {
      prompt: `${firm} can make up to ${fmt(cap)} ${item} a month. Last month it made ${fmt(actual)}.\nCalculate its capacity utilisation.`,
      answer: String(ans), unit: '%', tolerance: 0.05,
      explain: `Capacity utilisation = actual output ÷ productive capacity × 100 = ${fmt(actual)} ÷ ${fmt(cap)} × 100 = ${ans}%.`,
    };
  },
  capacity_output_needed() {
    const firm = pick(FIRMS); const item = PRODUCTS[firm];
    const cap = ri(2000, 24000, 400);
    const target = pick([75, 80, 85, 90, 95]);
    const ans = round(cap * target / 100, 0);
    return {
      prompt: `${firm} has a productive capacity of ${fmt(cap)} ${item} a week. Managers want capacity utilisation of ${target}%.\nHow many ${item} must it make each week?`,
      answer: String(ans), unit: item, tolerance: 0.5,
      explain: `Output = capacity × target ÷ 100 = ${fmt(cap)} × ${target} ÷ 100 = ${fmt(ans)} ${item}.`,
    };
  },
  average_cost() {
    const firm = pick(FIRMS); const item = PRODUCTS[firm];
    const q = ri(5000, 200000, 5000);
    const ac = ri(150, 4000, 5) / 100;
    const tc = Math.round(q * ac);
    const ans = round(tc / q);
    return {
      prompt: `${firm} made ${fmt(q)} ${item} at a total cost of €${fmt(tc)}.\nCalculate the average (unit) cost.`,
      answer: String(ans), unit: '€', tolerance: 0.01,
      explain: `Average cost = total cost ÷ output = €${fmt(tc)} ÷ ${fmt(q)} = €${ans}.`,
    };
  },
  profit() {
    const qa = ri(800, 3000, 50), pa = ri(180, 450, 10) / 100;
    const qb = ri(500, 2000, 50), pb = ri(150, 400, 10) / 100;
    const rent = ri(600, 1800, 50), wages = ri(1500, 4000, 100), stock = ri(800, 3000, 100);
    const rev = round(qa * pa + qb * pb);
    const ans = round(rev - rent - wages - stock);
    return {
      prompt: `A café sold ${fmt(qa)} coffees at €${pa.toFixed(2)} and ${fmt(qb)} pastries at €${pb.toFixed(2)} this month.\nCosts: rent €${fmt(rent)}, wages €${fmt(wages)}, ingredients €${fmt(stock)}.\nCalculate the profit (use a minus sign for a loss).`,
      answer: String(ans), unit: '€', tolerance: 0.5,
      explain: `Revenue = ${fmt(qa)} × €${pa.toFixed(2)} + ${fmt(qb)} × €${pb.toFixed(2)} = €${fmt(rev)}. Costs = €${fmt(rent + wages + stock)}. Profit = €${fmt(ans)}.`,
    };
  },
  labour_productivity() {
    const firm = pick(FIRMS); const item = PRODUCTS[firm];
    const workers = ri(8, 120);
    const out = workers * ri(20, 400);
    const ans = round(out / workers);
    return {
      prompt: `${firm} employs ${workers} production workers, who made ${fmt(out)} ${item} last week.\nCalculate labour productivity (output per worker per week).`,
      answer: String(ans), unit: `${item} per worker`, tolerance: 0.05,
      explain: `Labour productivity = total output ÷ number of workers = ${fmt(out)} ÷ ${workers} = ${ans}.`,
    };
  },
};

export function generate(name) {
  const g = GENERATORS[name];
  return g ? g() : null;
}

/** Parse a user's numeric answer: "12.5%", "€1,200", "12,5", "-30", "3/4", "4.99 × 10^2", "x = 7". */
export function parseNumber(s) {
  if (s == null) return NaN;
  let t = String(s).trim().replace(/^[a-z]\s*=\s*/i, '').replace(/[€$£%\s]/g, '').replace(/[−–]/g, '-');
  t = t.replace(/,(?=\d{3}\b)/g, '').replace(',', '.');
  const sci = t.match(/^([-+]?\d*\.?\d+)(?:[x×*·]10\^?\(?([-+]?\d+)\)?|e([-+]?\d+))$/i);
  if (sci) return Number(sci[1]) * 10 ** Number(sci[2] ?? sci[3]);
  const frac = t.match(/^([-+]?\d*\.?\d+)\/([-+]?\d*\.?\d+)$/);
  if (frac) return Number(frac[2]) === 0 ? NaN : Number(frac[1]) / Number(frac[2]);
  return /^[-+]?\d*\.?\d+$/.test(t) ? Number(t) : NaN;
}

export function checkNumber(given, answer, tolerance = 0.01) {
  const g = parseNumber(given), a = parseNumber(answer);
  if (!Number.isFinite(g) || !Number.isFinite(a)) return false;
  const tol = Math.max(tolerance ?? 0.01, Math.abs(a) * 1e-9);
  return Math.abs(g - a) <= tol + 1e-9;
}
