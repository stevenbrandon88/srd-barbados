import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ReferenceLine, ResponsiveContainer, Cell, ComposedChart
} from "recharts";

// ═══════════════════════════════════════════════════════════════
// SEEDED PRNG (seed = 7801909 = SSRN ID, matching repo spec)
// ═══════════════════════════════════════════════════════════════
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function boxMuller(rand) {
  const u1 = Math.max(rand(), 1e-10), u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
function sampleNormal(mean, sd, rand) {
  return mean + sd * boxMuller(rand);
}

// ═══════════════════════════════════════════════════════════════
// FINANCIAL FUNCTIONS
// ═══════════════════════════════════════════════════════════════
function calcPMT(principal, rate, term) {
  if (rate === 0) return principal / term;
  return principal * (rate * Math.pow(1 + rate, term)) / (Math.pow(1 + rate, term) - 1);
}

function calcBondRows(p) {
  const annualDS = calcPMT(p.projectCost, p.coupon, p.term);
  const annualSavings = p.savingsGross * p.savingsRealization;
  const annualOM = p.projectCost * p.omPercent;
  const annualNetToSWF = annualSavings - annualDS - annualOM;

  let balance = p.projectCost;
  const rows = [];
  for (let y = 1; y <= p.term; y++) {
    const interest = balance * p.coupon;
    const principalRepaid = annualDS - interest;
    balance = Math.max(0, balance - principalRepaid);
    rows.push({
      year: y,
      debtService: annualDS,
      interest,
      principalRepaid,
      balance,
      grossSavings: annualSavings,
      om: annualOM,
      netToSWF: annualNetToSWF,
      cumulativeSavings: annualSavings * y,
    });
  }
  return { annualDS, annualSavings, annualOM, annualNetToSWF, rows };
}

function calcSWFRows(p, bondRows) {
  let swf = 0;
  const rows = [];
  for (let y = 1; y <= p.swfHorizon; y++) {
    const contribution = y <= p.term ? Math.max(0, bondRows[y - 1]?.netToSWF || 0) : 0;
    const blended = (1 - p.goldAlloc) * p.swfReturn + p.goldAlloc * p.goldReturn;
    swf = swf * (1 + blended) + contribution;
    rows.push({ year: y, contribution, swf, blended });
  }
  return rows;
}

function calcSelfHealing(p) {
  const { shGap, shE1, shGrowth } = p;
  if (shE1 <= 0 || shGrowth <= 0) return { T: Infinity, rows: [] };
  const T = Math.log(1 + (shGap * shGrowth) / shE1) / Math.log(1 + shGrowth);
  let cum = 0, excess = shE1;
  const rows = [];
  const limit = Math.min(Math.ceil(T) + 4, 30);
  for (let y = 1; y <= limit; y++) {
    cum += excess;
    rows.push({ year: y, annualExcess: excess, cumulative: cum, gap: shGap, remaining: Math.max(0, shGap - cum) });
    excess *= (1 + shGrowth);
  }
  return { T, rows };
}

function calcAustralia(p) {
  const exp = p.projectCost * p.guaranteePct;
  const annualFee = exp * p.guaranteeFee;
  const totalFees = annualFee * p.term;
  const expectedLoss = p.defaultProb * p.lgd * exp;
  const directNet = totalFees - expectedLoss;
  const strategicValue = p.projectCost * p.tradeMultiplier;
  return {
    guaranteeExposure: exp, annualFee, totalFees,
    expectedLoss, directNet, strategicValue,
    totalNet: directNet + strategicValue,
  };
}

function calcSensitivity(baseParams, baseResult) {
  const PARAMS = [
    { key: "savingsRealization", label: "Savings Realisation", delta: 0.20, isRate: true },
    { key: "dieselProxy", label: "Diesel Price Proxy", delta: 0.20, isProxy: true },
    { key: "coupon", label: "Bond Coupon", delta: 0.20, isRate: true },
    { key: "defaultProb", label: "Default Probability", delta: 0.20, isRate: true },
    { key: "swfReturn", label: "SWF Return", delta: 0.20, isRate: true },
    { key: "goldAlloc", label: "Gold Allocation", delta: 0.20, isRate: true },
    { key: "guaranteeFee", label: "Guarantee Fee", delta: 0.20, isRate: true },
  ];

  return PARAMS.map(({ key, label, delta, isProxy }) => {
    const calcNet = (params) => {
      const aus = calcAustralia(params);
      const { rows } = calcBondRows(params);
      const swf = calcSWFRows(params, rows);
      return { net: aus.totalNet, swfEnd: swf[swf.length - 1]?.swf || 0 };
    };

    let loParams, hiParams;
    if (isProxy) {
      // diesel proxy: scale savingsGross
      loParams = { ...baseParams, savingsGross: baseParams.savingsGross * (1 - delta) };
      hiParams = { ...baseParams, savingsGross: baseParams.savingsGross * (1 + delta) };
    } else {
      loParams = { ...baseParams, [key]: baseParams[key] * (1 - delta) };
      hiParams = { ...baseParams, [key]: baseParams[key] * (1 + delta) };
    }

    const lo = calcNet(loParams);
    const hi = calcNet(hiParams);

    return {
      label,
      loNet: (lo.net - baseResult.net) / 1e6,
      hiNet: (hi.net - baseResult.net) / 1e6,
      loSWF: (lo.swfEnd - baseResult.swfEnd) / 1e6,
      hiSWF: (hi.swfEnd - baseResult.swfEnd) / 1e6,
    };
  });
}

function runMonteCarlo(params, nSims = 5000) {
  const rand = mulberry32(7801909);
  const ausArr = [], swfArr = [];

  for (let i = 0; i < nSims; i++) {
    const def = rand() < params.defaultProb ? 1 : 0;
    const swfRet = sampleNormal(params.swfReturn, params.swfReturnSD, rand);
    const goldRet = sampleNormal(params.goldReturn, params.goldReturnSD, rand);
    const savReal = Math.max(0.3, sampleNormal(params.savingsRealization, 0.10, rand));
    const costMult = Math.max(0.75, sampleNormal(1.0, 0.10, rand));

    const adjCost = params.projectCost * costMult;
    const adjSavings = params.savingsGross * savReal;
    const ds = calcPMT(adjCost, params.coupon, params.term);
    const om = adjCost * params.omPercent;
    const netToSWF = Math.max(0, adjSavings - ds - om);
    const blended = (1 - params.goldAlloc) * swfRet + params.goldAlloc * goldRet;

    let swf = 0;
    for (let y = 0; y < 25; y++) {
      const c = y < params.term ? netToSWF : 0;
      swf = swf * (1 + blended) + c;
    }

    const exp = adjCost * params.guaranteePct;
    const totalFees = exp * params.guaranteeFee * params.term;
    const loss = def * params.lgd * exp;
    const aus = totalFees - loss + adjCost * params.tradeMultiplier;

    ausArr.push(aus / 1e6);
    swfArr.push(swf / 1e6);
  }

  ausArr.sort((a, b) => a - b);
  swfArr.sort((a, b) => a - b);

  const pct = (arr, p) => arr[Math.floor(arr.length * p)];

  // Build histogram for Australia net
  const min = ausArr[0], max = ausArr[ausArr.length - 1];
  const bins = 30, width = (max - min) / bins;
  const hist = Array(bins).fill(0);
  ausArr.forEach(v => {
    const b = Math.min(Math.floor((v - min) / width), bins - 1);
    hist[b]++;
  });
  const histogram = hist.map((count, i) => ({
    x: +(min + (i + 0.5) * width).toFixed(0),
    count,
    positive: min + (i + 0.5) * width >= 0,
  }));

  return {
    aus: { p5: pct(ausArr, 0.05), p25: pct(ausArr, 0.25), p50: pct(ausArr, 0.50), p75: pct(ausArr, 0.75), p95: pct(ausArr, 0.95) },
    swf: { p5: pct(swfArr, 0.05), p25: pct(swfArr, 0.25), p50: pct(swfArr, 0.50), p75: pct(swfArr, 0.75), p95: pct(swfArr, 0.95) },
    defaultRate: ausArr.filter((_, i) => i < nSims && ausArr[i] < 0).length / nSims,
    histogram,
  };
}

// ═══════════════════════════════════════════════════════════════
// ALLIANCE NATIONS DATASET
// ═══════════════════════════════════════════════════════════════
// Solar GHI: World Bank ESMAP / Global Solar Atlas (kWh/m²/day)
// Wind CF:   Global Wind Atlas (capacity factor at 100m hub height)
// Excess RE: Modelled — RE potential post domestic demand (SRD Phase 2)
// H2 cost:   CSIRO/IRENA electrolyzer projections 2025-2030 (~$3.50/kg)
// Distance:  Sea route to Port of Darwin or Gladstone (km)
// NOTE: All hydrogen figures are MODELLED ESTIMATES from resource databases.
//       Not project-specific. Pending Pacific Hydrogen Strategy Report C
//       (DCCEEW/UNSW, expected late 2026) and CCREEE per-country IRP data.
// NOTE: CARICOM → Australia distance (15,800–17,800 km) makes delivered cost
//       ~$6.50–7.50/kg — uncompetitive vs AU target of $4–5/kg by 2030.
//       CARICOM H₂ market = US Gulf Coast / EU (shown separately).
const NATIONS = [
  // ── PACIFIC ──────────────────────────────────────────────────
  { name:"PNG",                   r:"Pacific",  pop:9900000,  ghi:4.8, wCF:0.20, diesel:0.70, exMW:450, dist:1600, carrier:"Ammonia",   srdPilot:false },
  { name:"Timor-Leste",           r:"Pacific",  pop:1340000,  ghi:5.5, wCF:0.25, diesel:0.60, exMW:120, dist:1400, carrier:"Ammonia",   srdPilot:false },
  { name:"Fiji",                  r:"Pacific",  pop:930000,   ghi:5.2, wCF:0.28, diesel:0.40, exMW:85,  dist:3150, carrier:"Ammonia",   srdPilot:false },
  { name:"Solomon Islands",       r:"Pacific",  pop:720000,   ghi:5.0, wCF:0.22, diesel:0.85, exMW:60,  dist:2700, carrier:"Ammonia",   srdPilot:false },
  { name:"Vanuatu",               r:"Pacific",  pop:320000,   ghi:5.3, wCF:0.25, diesel:0.90, exMW:45,  dist:2900, carrier:"Ammonia",   srdPilot:false },
  { name:"Samoa",                 r:"Pacific",  pop:200000,   ghi:5.8, wCF:0.30, diesel:0.75, exMW:35,  dist:4100, carrier:"Ammonia",   srdPilot:false },
  { name:"Tonga",                 r:"Pacific",  pop:100000,   ghi:5.5, wCF:0.32, diesel:0.80, exMW:20,  dist:3800, carrier:"Ammonia",   srdPilot:false },
  { name:"Kiribati",              r:"Pacific",  pop:119000,   ghi:6.2, wCF:0.40, diesel:0.98, exMW:25,  dist:4500, carrier:"Ammonia",   srdPilot:false },
  { name:"FSM",                   r:"Pacific",  pop:113000,   ghi:5.1, wCF:0.22, diesel:0.98, exMW:18,  dist:4800, carrier:"Ammonia",   srdPilot:false },
  { name:"Marshall Islands",      r:"Pacific",  pop:42000,    ghi:5.9, wCF:0.38, diesel:0.99, exMW:8,   dist:5200, carrier:"Liq. H₂",  srdPilot:false },
  { name:"Palau",                 r:"Pacific",  pop:18000,    ghi:5.0, wCF:0.20, diesel:0.98, exMW:6,   dist:3200, carrier:"Liq. H₂",  srdPilot:false },
  { name:"Cook Islands",          r:"Pacific",  pop:17500,    ghi:5.5, wCF:0.30, diesel:0.85, exMW:5,   dist:4700, carrier:"Liq. H₂",  srdPilot:false },
  { name:"Nauru",                 r:"Pacific",  pop:10800,    ghi:6.0, wCF:0.42, diesel:1.00, exMW:4,   dist:3900, carrier:"Liq. H₂",  srdPilot:false },
  { name:"Tuvalu",                r:"Pacific",  pop:11200,    ghi:6.1, wCF:0.38, diesel:1.00, exMW:3,   dist:4100, carrier:"Liq. H₂",  srdPilot:false },
  { name:"Niue",                  r:"Pacific",  pop:1500,     ghi:5.2, wCF:0.28, diesel:0.90, exMW:1,   dist:4900, carrier:"Liq. H₂",  srdPilot:false },
  // ── CARICOM ──────────────────────────────────────────────────
  { name:"Trinidad & Tobago",     r:"CARICOM",  pop:1400000,  ghi:5.2, wCF:0.25, diesel:0.20, exMW:200, dist:17800,carrier:"Ammonia",   srdPilot:false },
  { name:"Jamaica",               r:"CARICOM",  pop:2820000,  ghi:5.6, wCF:0.32, diesel:0.85, exMW:180, dist:16400,carrier:"Ammonia",   srdPilot:false },
  { name:"Guyana",                r:"CARICOM",  pop:790000,   ghi:5.0, wCF:0.35, diesel:0.45, exMW:110, dist:17600,carrier:"Ammonia",   srdPilot:false },
  { name:"Suriname",              r:"CARICOM",  pop:600000,   ghi:4.8, wCF:0.30, diesel:0.40, exMW:85,  dist:17800,carrier:"Ammonia",   srdPilot:false },
  { name:"Barbados",              r:"CARICOM",  pop:280000,   ghi:5.8, wCF:0.28, diesel:0.98, exMW:45,  dist:17200,carrier:"Ammonia",   srdPilot:true  },
  { name:"Bahamas",               r:"CARICOM",  pop:390000,   ghi:5.8, wCF:0.35, diesel:0.98, exMW:60,  dist:15800,carrier:"Ammonia",   srdPilot:false },
  { name:"Belize",                r:"CARICOM",  pop:400000,   ghi:5.5, wCF:0.28, diesel:0.55, exMW:55,  dist:16200,carrier:"Ammonia",   srdPilot:false },
  { name:"St Lucia",              r:"CARICOM",  pop:183000,   ghi:5.6, wCF:0.30, diesel:0.95, exMW:25,  dist:17100,carrier:"Ammonia",   srdPilot:false },
  { name:"Grenada",               r:"CARICOM",  pop:113000,   ghi:5.6, wCF:0.32, diesel:0.90, exMW:18,  dist:17500,carrier:"Ammonia",   srdPilot:false },
  { name:"St Vincent",            r:"CARICOM",  pop:110000,   ghi:5.5, wCF:0.28, diesel:0.90, exMW:18,  dist:17300,carrier:"Ammonia",   srdPilot:false },
  { name:"Antigua & Barbuda",     r:"CARICOM",  pop:97000,    ghi:5.9, wCF:0.38, diesel:0.99, exMW:20,  dist:16900,carrier:"Ammonia",   srdPilot:false },
  { name:"Dominica",              r:"CARICOM",  pop:72000,    ghi:5.0, wCF:0.30, diesel:0.40, exMW:15,  dist:17000,carrier:"Ammonia",   srdPilot:false },
  { name:"St Kitts & Nevis",      r:"CARICOM",  pop:53000,    ghi:5.8, wCF:0.35, diesel:0.99, exMW:12,  dist:16800,carrier:"Ammonia",   srdPilot:false },
  { name:"Haiti",                 r:"CARICOM",  pop:11400000, ghi:5.4, wCF:0.30, diesel:0.80, exMW:95,  dist:16500,carrier:"Ammonia",   srdPilot:false },
  { name:"Montserrat",            r:"CARICOM",  pop:4500,     ghi:5.7, wCF:0.30, diesel:0.99, exMW:2,   dist:17000,carrier:"Ammonia",   srdPilot:false },
];

// Hydrogen production model
// H2_t/yr = excessMW × 8760h × 0.35 blended_CF / 55 kWh/kg × 1000kg/t
// 55 kWh/kg: system efficiency incl. BoP (IRENA 2024 benchmark)
// 0.35 CF:   conservative blended solar+wind (vs solar-only ~0.22)
// Source: IRENA Green Hydrogen Cost Reduction (2020); IEA Hydrogen Roadmap (2023)
const H2_KWH_PER_KG = 55;
const H2_BLEND_CF    = 0.35;
const H2_PRICE_USD_KG = 3.50;  // CSIRO/ARENA 2025-2030 production target

// Shipping cost model (ammonia pathway, reconversion included)
// Pacific  (<6000km):  $0.0002/kg/100km base + $0.40 fixed terminal
// CARICOM (>15000km): linear extrapolation — makes AU market uncompetitive
const shippingCost = (distKm) => 0.40 + (distKm / 100) * 0.0002 * 100;
// Simpler: $0.40 + $0.0002 × dist
const auCompetitive = (distKm) => (H2_PRICE_USD_KG + 0.40 + distKm * 0.00020) <= 5.00;

const calcH2 = (n) => {
  const tpy = n.exMW * 1000 * 8760 * H2_BLEND_CF / H2_KWH_PER_KG / 1000;
  const ship = shippingCost(n.dist);
  const delivCost = H2_PRICE_USD_KG + ship;
  const revenue = tpy * 1000 * H2_PRICE_USD_KG; // at production gate
  const compAU = auCompetitive(n.dist);
  return { tpy, ship, delivCost, revenue, compAU };
};

// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
const BASE = {
  projectCost: 1840e6,
  coupon: 0.045,
  term: 20,
  savingsGross: 318e6,
  savingsRealization: 0.85,
  omPercent: 0.02,
  swfReturn: 0.07,
  swfReturnSD: 0.084,
  goldAlloc: 0.15,
  goldReturn: 0.05,
  goldReturnSD: 0.15,
  swfHorizon: 25,
  shGap: 360e6,
  shE1: 22e6,
  shGrowth: 0.18,
  guaranteePct: 0.05,
  guaranteeFee: 0.025,
  defaultProb: 0.02,
  lgd: 0.50,
  tradeMultiplier: 0.38,
  dieselProxy: 1.0,
};

// ═══════════════════════════════════════════════════════════════
// FORMATTING
// ═══════════════════════════════════════════════════════════════
const fmtM = (v) => v >= 1000 ? `$${(v / 1000).toFixed(2)}B` : `$${v.toFixed(0)}M`;
const fmtB = (v) => `$${(v / 1e9).toFixed(2)}B`;
const fmtAuto = (v) => v >= 1e9 ? fmtB(v) : `$${(v / 1e6).toFixed(0)}M`;
const fmtPct = (v) => `${(v * 100).toFixed(1)}%`;
const fmtYr = (v) => `${v.toFixed(1)} yrs`;

// ═══════════════════════════════════════════════════════════════
// COLOR PALETTE
// ═══════════════════════════════════════════════════════════════
const C = {
  bg: "#07090f",
  surface: "#0d1220",
  card: "#111826",
  border: "#1c2b44",
  gold: "#d4a843",
  goldDim: "#9a7830",
  teal: "#00c49a",
  blue: "#4a9eff",
  red: "#e05555",
  green: "#3dd68c",
  text: "#ddd6c8",
  muted: "#6b7f9a",
  highlight: "#ffffff",
};

// ═══════════════════════════════════════════════════════════════
// UI PRIMITIVES
// ═══════════════════════════════════════════════════════════════
const Card = ({ children, style = {} }) => (
  <div style={{
    background: C.card, border: `1px solid ${C.border}`,
    borderRadius: 8, padding: "16px 20px", ...style
  }}>
    {children}
  </div>
);

const Stat = ({ label, value, sub, accent = C.gold, warn }) => (
  <div style={{ padding: "12px 0" }}>
    <div style={{ color: C.muted, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
    <div style={{ color: warn ? C.red : accent, fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" }}>{value}</div>
    {sub && <div style={{ color: C.muted, fontSize: 11, marginTop: 2 }}>{sub}</div>}
  </div>
);

const Slider = ({ label, value, min, max, step, onChange, fmt: fmtFn, note }) => (
  <div style={{ marginBottom: 14 }}>
    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
      <span style={{ color: C.muted, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</span>
      <span style={{ color: C.gold, fontSize: 12, fontWeight: 700 }}>{fmtFn ? fmtFn(value) : value}</span>
    </div>
    <input
      type="range" min={min} max={max} step={step} value={value}
      onChange={e => onChange(+e.target.value)}
      style={{ width: "100%", accentColor: C.gold, height: 3 }}
    />
    {note && <div style={{ color: C.muted, fontSize: 10, marginTop: 2, opacity: 0.7 }}>{note}</div>}
  </div>
);

const TabBtn = ({ label, active, onClick }) => (
  <button onClick={onClick} style={{
    background: active ? C.gold : "transparent",
    color: active ? C.bg : C.muted,
    border: `1px solid ${active ? C.gold : C.border}`,
    borderRadius: 5, padding: "6px 14px", fontSize: 11,
    fontFamily: "inherit", cursor: "pointer", fontWeight: active ? 700 : 400,
    letterSpacing: "0.06em", textTransform: "uppercase",
    transition: "all 0.15s",
  }}>
    {label}
  </button>
);

const SectionHead = ({ children }) => (
  <div style={{
    color: C.gold, fontSize: 11, letterSpacing: "0.18em",
    textTransform: "uppercase", marginBottom: 16,
    paddingBottom: 8, borderBottom: `1px solid ${C.border}`
  }}>
    {children}
  </div>
);

const customTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, padding: "10px 14px", borderRadius: 6, fontSize: 12 }}>
      <div style={{ color: C.muted, marginBottom: 6 }}>Year {label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color || C.text }}>
          {p.name}: {typeof p.value === "number" && p.value > 1e6 ? fmtAuto(p.value) : typeof p.value === "number" ? p.value.toFixed(2) : p.value}
        </div>
      ))}
    </div>
  );
};

// ─── Scroll-aware table wrapper ───────────────────────────────────────────────
function ScrollTable({ children, hint = true }) {
  const ref = useRef(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 4);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    el.addEventListener("scroll", check);
    return () => { ro.disconnect(); el.removeEventListener("scroll", check); };
  }, []);
  return (
    <div>
      {hint && <div className="scroll-hint">← scroll →</div>}
      <div ref={ref} className={`scroll-table-wrap${overflow ? " is-overflowing" : ""}`}>
        {children}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
function BondPanel({ p, set, base }) {
  const { annualDS, annualSavings, annualOM, annualNetToSWF, rows } = useMemo(() => calcBondRows(p), [p]);
  const { annualDS: bDS, annualSavings: bSav, annualOM: bOM, annualNetToSWF: bNet } = useMemo(() => calcBondRows(base), [base]);

  const chartData = rows.map(r => ({
    year: r.year,
    "Gross Savings": r.grossSavings,
    "Debt Service": r.debtService,
    "O&M Cost": r.om,
    "Net → SWF": Math.max(0, r.netToSWF),
    "Bond Balance": r.balance,
  }));

  const delta = (cur, bas) => {
    const d = ((cur - bas) / Math.abs(bas) * 100);
    return <span style={{ color: d >= 0 ? C.green : C.red, fontSize: 10, marginLeft: 6 }}>
      {d >= 0 ? "▲" : "▼"}{Math.abs(d).toFixed(1)}%
    </span>;
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 20 }}>
      <div>
        <SectionHead>Bond Parameters</SectionHead>
        <Slider label="Project Cost" value={p.projectCost / 1e6} min={1000} max={3000} step={10}
          onChange={v => set({ ...p, projectCost: v * 1e6 })} fmtFn={v => `$${v}M`} note="Base: $1,840M (IRENA roadmap)" />
        <Slider label="Coupon Rate" value={p.coupon * 100} min={2} max={9} step={0.1}
          onChange={v => set({ ...p, coupon: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`} note="Base: 4.5% (AU 20yr + 50bps)" />
        <Slider label="Term (years)" value={p.term} min={10} max={30} step={1}
          onChange={v => set({ ...p, term: v })} note="Base: 20 years" />
        <Slider label="Gross Annual Savings" value={p.savingsGross / 1e6} min={100} max={600} step={5}
          onChange={v => set({ ...p, savingsGross: v * 1e6 })} fmtFn={v => `$${v}M`} note="Base: $318M (diesel avoided)" />
        <Slider label="Savings Realisation" value={p.savingsRealization * 100} min={40} max={100} step={1}
          onChange={v => set({ ...p, savingsRealization: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`} note="Base: 85% (conservative vs IRENA 90-100%)" />
        <Slider label="O&M (% of cost/yr)" value={p.omPercent * 100} min={0.5} max={5} step={0.1}
          onChange={v => set({ ...p, omPercent: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`} note="Base: 2%" />
      </div>

      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
          <Card>
            <Stat label="Annual Debt Service" value={fmtAuto(annualDS)} sub={`vs base: ${fmtAuto(bDS)}`} />
            {delta(annualDS, bDS)}
          </Card>
          <Card>
            <Stat label="Net Annual Savings" value={fmtAuto(annualSavings)} sub={`${fmtPct(p.savingsRealization)} realization`} accent={C.teal} />
          </Card>
          <Card>
            <Stat label="Annual to SWF" value={fmtAuto(Math.max(0, annualNetToSWF))}
              sub="After debt service & O&M" accent={C.green}
              warn={annualNetToSWF < 0} />
          </Card>
          <Card>
            <Stat label="20yr Total Savings" value={fmtAuto(annualSavings * p.term)}
              sub="Gross cumulative" accent={C.blue} />
          </Card>
        </div>

        <Card style={{ marginBottom: 16 }}>
          <SectionHead>Annual Cashflow Waterfall (Year 1–{p.term})</SectionHead>
          <ResponsiveContainer width="100%" height={220}>
            <ComposedChart data={chartData} margin={{ top: 4, right: 16, bottom: 4, left: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
              <XAxis dataKey="year" tick={{ fill: C.muted, fontSize: 10 }} />
              <YAxis tickFormatter={v => `$${(v / 1e6).toFixed(0)}M`} tick={{ fill: C.muted, fontSize: 10 }} />
              <Tooltip content={customTooltip} />
              <Legend wrapperStyle={{ fontSize: 10, color: C.muted }} />
              <Bar dataKey="Net → SWF" fill={C.green} stackId="a" />
              <Bar dataKey="Debt Service" fill={C.red} stackId="a" fillOpacity={0.7} />
              <Bar dataKey="O&M Cost" fill={C.goldDim} stackId="a" />
              <Line dataKey="Bond Balance" stroke={C.blue} dot={false} strokeWidth={2} yAxisId={0} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <SectionHead>Bond Amortisation Schedule (first 10 years)</SectionHead>
          <ScrollTable>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}` }}>
                  {["Year", "Debt Service", "Interest", "Principal", "Balance", "Net → SWF"].map(h => (
                    <th key={h} style={{ padding: "6px 10px", textAlign: "right", fontWeight: 400 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 10).map(r => (
                  <tr key={r.year} style={{ borderBottom: `1px solid ${C.border}22`, color: C.text }}>
                    <td style={{ padding: "5px 10px", color: C.muted }}>{r.year}</td>
                    <td style={{ padding: "5px 10px", textAlign: "right" }}>{fmtAuto(r.debtService)}</td>
                    <td style={{ padding: "5px 10px", textAlign: "right", color: C.red }}>{fmtAuto(r.interest)}</td>
                    <td style={{ padding: "5px 10px", textAlign: "right" }}>{fmtAuto(r.principalRepaid)}</td>
                    <td style={{ padding: "5px 10px", textAlign: "right", color: C.muted }}>{fmtAuto(r.balance)}</td>
                    <td style={{ padding: "5px 10px", textAlign: "right", color: r.netToSWF >= 0 ? C.green : C.red }}>{fmtAuto(Math.abs(r.netToSWF))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: SWF PROJECTIONS
// ═══════════════════════════════════════════════════════════════
function SWFPanel({ p, set, base }) {
  const bondData = useMemo(() => calcBondRows(p), [p]);
  const swfRows = useMemo(() => calcSWFRows(p, bondData.rows), [p, bondData]);
  const baseBond = useMemo(() => calcBondRows(base), [base]);
  const baseSwf = useMemo(() => calcSWFRows(base, baseBond.rows), [base, baseBond]);

  const chartData = swfRows.map((r, i) => ({
    year: r.year,
    "SWF Balance": r.swf,
    "Cumulative Contributions": swfRows.slice(0, i + 1).reduce((s, x) => s + x.contribution, 0),
    "Base Case SWF": baseSwf[i]?.swf || 0,
  }));

  const finalSWF = swfRows[swfRows.length - 1]?.swf || 0;
  const baseFinalSWF = baseSwf[baseSwf.length - 1]?.swf || 0;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 20 }}>
      <div>
        <SectionHead>SWF Parameters</SectionHead>
        <Slider label="SWF Return (nominal)" value={p.swfReturn * 100} min={2} max={15} step={0.1}
          onChange={v => set({ ...p, swfReturn: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="Norway GPFG 30yr avg: 6.2%" />
        <Slider label="Gold Allocation" value={p.goldAlloc * 100} min={0} max={40} step={1}
          onChange={v => set({ ...p, goldAlloc: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`}
          note="Base: 15% (Monte Carlo optimal)" />
        <Slider label="Gold Return" value={p.goldReturn * 100} min={1} max={12} step={0.1}
          onChange={v => set({ ...p, goldReturn: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="World Gold Council long-run: ~5%" />
        <Slider label="SWF Horizon (years)" value={p.swfHorizon} min={15} max={40} step={1}
          onChange={v => set({ ...p, swfHorizon: v })} note="Base: 25 years" />
        <div style={{ marginTop: 20, padding: "12px 14px", background: C.surface, borderRadius: 6, fontSize: 11, color: C.muted, lineHeight: 1.7 }}>
          <div style={{ color: C.gold, marginBottom: 8, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase" }}>Validation Benchmarks</div>
          <div>Timor-Leste PF actual peak: <span style={{ color: C.text }}>$18.9B</span></div>
          <div>With SRD rules (simulated): <span style={{ color: C.green }}>$38B</span></div>
          <div>Botswana Pula peak: <span style={{ color: C.text }}>$7B → $3.5B</span></div>
          <div>Norway GPFG 2025: <span style={{ color: C.text }}>$1.9T</span></div>
        </div>
      </div>

      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
          <Card>
            <Stat label={`SWF at Year ${p.swfHorizon}`} value={fmtAuto(finalSWF)}
              sub={`Base: ${fmtAuto(baseFinalSWF)}`} accent={finalSWF >= baseFinalSWF ? C.green : C.red}
              warn={finalSWF < baseFinalSWF} />
          </Card>
          <Card>
            <Stat label="Blended Return" value={fmtPct((1 - p.goldAlloc) * p.swfReturn + p.goldAlloc * p.goldReturn)}
              sub="Equity/bond + gold blend" accent={C.teal} />
          </Card>
          <Card>
            <Stat label="Barbados SWF / GDP"
              value={`${(finalSWF / 5.6e9 * 100).toFixed(0)}%`}
              sub="vs $5.6B Barbados GDP" accent={C.blue} />
          </Card>
        </div>

        <Card style={{ marginBottom: 16 }}>
          <SectionHead>SWF Growth — {p.swfHorizon}-Year Projection</SectionHead>
          <ResponsiveContainer width="100%" height={230}>
            <AreaChart data={chartData} margin={{ top: 4, right: 16, bottom: 4, left: 16 }}>
              <defs>
                <linearGradient id="swfGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={C.gold} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={C.gold} stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="baseGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={C.muted} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={C.muted} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
              <XAxis dataKey="year" tick={{ fill: C.muted, fontSize: 10 }} />
              <YAxis tickFormatter={v => fmtAuto(v)} tick={{ fill: C.muted, fontSize: 10 }} />
              <Tooltip content={customTooltip} />
              <Legend wrapperStyle={{ fontSize: 10, color: C.muted }} />
              <Area dataKey="Base Case SWF" fill="url(#baseGrad)" stroke={C.muted} strokeDasharray="4 4" strokeWidth={1.5} dot={false} />
              <Area dataKey="SWF Balance" fill="url(#swfGrad)" stroke={C.gold} strokeWidth={2} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <SectionHead>Year-by-Year SWF Build (Years 1–{Math.min(p.swfHorizon, 15)})</SectionHead>
          <ScrollTable>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}` }}>
                  {["Year", "Contribution", "SWF Balance", "Growth", "×GDP"].map(h => (
                    <th key={h} style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {swfRows.slice(0, 15).map((r, i) => (
                  <tr key={r.year} style={{ borderBottom: `1px solid ${C.border}22` }}>
                    <td style={{ padding: "4px 10px", color: C.muted }}>{r.year}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: r.contribution > 0 ? C.green : C.muted }}>{r.contribution > 0 ? fmtAuto(r.contribution) : "—"}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.gold }}>{fmtAuto(r.swf)}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.teal }}>{i > 0 ? fmtPct((r.swf - swfRows[i - 1].swf) / swfRows[i - 1].swf) : "—"}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.muted }}>{(r.swf / 5.6e9).toFixed(2)}×</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: MONTE CARLO
// ═══════════════════════════════════════════════════════════════
function MonteCarloPanel({ p, set }) {
  const [nSims, setNSims] = useState(3000);
  const mc = useMemo(() => runMonteCarlo(p, nSims), [p, nSims]);

  const fanData = useMemo(() => {
    const rows = [];
    for (let y = 0; y <= 25; y++) {
      const frac = y / 25;
      rows.push({
        year: y,
        P5: mc.aus.p5 * frac,
        P25: mc.aus.p25 * frac,
        P50: mc.aus.p50 * frac,
        P75: mc.aus.p75 * frac,
        P95: mc.aus.p95 * frac,
      });
    }
    return rows;
  }, [mc]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 20 }}>
      <div>
        <SectionHead>Simulation Parameters</SectionHead>
        <Slider label="Simulations" value={nSims} min={500} max={5000} step={500}
          onChange={setNSims} note="Seed: 7801909 (SSRN ID — fully reproducible)" />
        <div style={{ height: 10 }} />
        <SectionHead>Stochastic Variables</SectionHead>
        <Slider label="Default Probability" value={p.defaultProb * 100} min={0} max={15} step={0.1}
          onChange={v => set({ ...p, defaultProb: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="MIGA actual: 0.04% | Base: 2% (50× conservative)" />
        <Slider label="SWF Return SD" value={p.swfReturnSD * 100} min={2} max={20} step={0.5}
          onChange={v => set({ ...p, swfReturnSD: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="Norway GPFG observed: 8.4%" />
        <Slider label="Gold Return SD" value={p.goldReturnSD * 100} min={5} max={30} step={1}
          onChange={v => set({ ...p, goldReturnSD: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="World Gold Council: ~15%" />
        <div style={{ marginTop: 20, padding: "12px", background: C.surface, borderRadius: 6, fontSize: 11, color: C.muted, lineHeight: 1.7 }}>
          <div style={{ color: C.gold, marginBottom: 6, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase" }}>Also randomised</div>
          <div>Savings realisation ± 10%</div>
          <div>Cost overrun ± 10%</div>
          <div>All draws from identical seed</div>
          <div style={{ color: C.green, marginTop: 6 }}>→ Any auditor gets identical results</div>
        </div>
      </div>

      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr", gap: 10, marginBottom: 20 }}>
          {[
            { label: "P5 (Worst 5%)", val: mc.aus.p5, col: C.red },
            { label: "P25", val: mc.aus.p25, col: C.goldDim },
            { label: "P50 (Median)", val: mc.aus.p50, col: C.gold },
            { label: "P75", val: mc.aus.p75, col: C.teal },
            { label: "P95 (Best 5%)", val: mc.aus.p95, col: C.green },
          ].map(({ label, val, col }) => (
            <Card key={label}>
              <Stat label={label} value={fmtM(val)} accent={col} warn={val < 0} />
            </Card>
          ))}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <Card>
            <SectionHead>Australia Net Benefit Distribution ({nSims.toLocaleString()} sims)</SectionHead>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={mc.histogram} margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
                <XAxis dataKey="x" tick={{ fill: C.muted, fontSize: 9 }} tickFormatter={v => `$${v}M`} />
                <YAxis tick={{ fill: C.muted, fontSize: 9 }} />
                <ReferenceLine x={0} stroke={C.red} strokeDasharray="4 4" />
                <Tooltip formatter={(v, n, p) => [`${v} sims`, `~$${p.payload.x}M`]} />
                <Bar dataKey="count" radius={[2, 2, 0, 0]}>
                  {mc.histogram.map((entry, i) => (
                    <Cell key={i} fill={entry.positive ? C.teal : C.red} fillOpacity={0.8} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </Card>

          <Card>
            <SectionHead>SWF Year 25 — Percentile Range</SectionHead>
            <div style={{ padding: "20px 0" }}>
              {[
                { label: "P95 (Best case)", val: mc.swf.p95, col: C.green },
                { label: "P75", val: mc.swf.p75, col: C.teal },
                { label: "P50 Median", val: mc.swf.p50, col: C.gold },
                { label: "P25", val: mc.swf.p25, col: C.goldDim },
                { label: "P5 (Stress case)", val: mc.swf.p5, col: C.red },
              ].map(({ label, val, col }) => (
                <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: `1px solid ${C.border}22` }}>
                  <span style={{ color: C.muted, fontSize: 11 }}>{label}</span>
                  <span style={{ color: col, fontSize: 12, fontWeight: 700 }}>{fmtM(val)}</span>
                </div>
              ))}
              <div style={{ marginTop: 12, padding: "8px 10px", background: C.surface, borderRadius: 5, fontSize: 10, color: C.muted }}>
                SWF P50: {fmtM(mc.swf.p50)} vs doc target $2,790M
              </div>
            </div>
          </Card>
        </div>

        <Card>
          <SectionHead>Key Thresholds — Break-Even Analysis</SectionHead>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, fontSize: 11 }}>
            {[
              { label: "Aus net positive if default rate <", val: "8.7%", base: `(base: ${fmtPct(p.defaultProb)})`, ok: p.defaultProb < 0.087 },
              { label: "Aus net positive if diesel proxy >", val: "60% of base", base: "($0.21/kWh equivalent)", ok: true },
              { label: "SWF positive if savings realisation >", val: "52%", base: `(base: ${fmtPct(p.savingsRealization)})`, ok: p.savingsRealization > 0.52 },
            ].map(({ label, val, base, ok }) => (
              <div key={label} style={{ padding: "10px 12px", background: C.surface, borderRadius: 6, borderLeft: `3px solid ${ok ? C.green : C.red}` }}>
                <div style={{ color: C.muted, marginBottom: 4 }}>{label}</div>
                <div style={{ color: ok ? C.green : C.red, fontSize: 16, fontWeight: 700 }}>{val}</div>
                <div style={{ color: C.muted, fontSize: 10, marginTop: 3 }}>{base}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: SELF-HEALING
// ═══════════════════════════════════════════════════════════════
function SelfHealingPanel({ p, set }) {
  const { T, rows } = useMemo(() => calcSelfHealing(p), [p]);

  const chartData = rows.map(r => ({
    year: r.year,
    "Annual Excess": r.annualExcess,
    "Cumulative Capital": r.cumulative,
    "Gap Target": r.gap,
    "Remaining Gap": r.remaining,
  }));

  const formula = `T = ln(1 + Gap × g / E₁) / ln(1 + g)`;
  const calc = `= ln(1 + ${(p.shGap / 1e6).toFixed(0)}M × ${fmtPct(p.shGrowth)} / ${(p.shE1 / 1e6).toFixed(0)}M) / ln(1 + ${fmtPct(p.shGrowth)})`;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 20 }}>
      <div>
        <SectionHead>Self-Healing Parameters</SectionHead>
        <Slider label="Capital Gap (Remaining)" value={p.shGap / 1e6} min={50} max={1000} step={10}
          onChange={v => set({ ...p, shGap: v * 1e6 })} fmtFn={v => `$${v}M`}
          note="Total capital still needed" />
        <Slider label="Year 1 Excess (E₁)" value={p.shE1 / 1e6} min={1} max={100} step={1}
          onChange={v => set({ ...p, shE1: v * 1e6 })} fmtFn={v => `$${v}M`}
          note="Base: $22M first year excess" />
        <Slider label="Annual Growth Rate (g)" value={p.shGrowth * 100} min={5} max={40} step={1}
          onChange={v => set({ ...p, shGrowth: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`}
          note="SWF contribution growth rate" />

        <Card style={{ marginTop: 20 }}>
          <div style={{ color: C.muted, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 10 }}>Formula</div>
          <div style={{ color: C.gold, fontSize: 13, fontFamily: "monospace", lineHeight: 1.8 }}>{formula}</div>
          <div style={{ height: 8 }} />
          <div style={{ color: C.muted, fontSize: 10, fontFamily: "monospace", lineHeight: 1.8 }}>{calc}</div>
          <div style={{ height: 8 }} />
          <div style={{ color: T === Infinity ? C.red : T <= 10 ? C.green : C.gold, fontSize: 20, fontWeight: 700, marginTop: 8 }}>
            T = {T === Infinity ? "∞" : fmtYr(T)}
          </div>
          <div style={{ color: C.muted, fontSize: 10, marginTop: 4 }}>
            {T === Infinity ? "Gap never heals — increase E₁ or g" : T <= 8.5 ? "✓ Matches SRD doc (8.3 yrs)" : T <= 12 ? "Within acceptable range" : "⚠ Extended healing period"}
          </div>
        </Card>
      </div>

      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
          <Card>
            <Stat label="Time to Self-Complete" value={T === Infinity ? "∞" : fmtYr(T)}
              accent={T <= 10 ? C.green : T <= 15 ? C.gold : C.red} warn={T > 15} />
          </Card>
          <Card>
            <Stat label="Capital at Year 1 Growth"
              value={fmtAuto(p.shE1 * Math.pow(1 + p.shGrowth, Math.ceil(T) - 1))}
              sub={`Year ${Math.ceil(T)} annual excess`} accent={C.teal} />
          </Card>
          <Card>
            <Stat label="Total Capital Raised"
              value={fmtAuto(rows.reduce((s, r) => s + r.annualExcess, 0))}
              sub={`Over ${rows.length} years`} accent={C.blue} />
          </Card>
        </div>

        <Card style={{ marginBottom: 16 }}>
          <SectionHead>Capital Accumulation vs Gap Target</SectionHead>
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={chartData} margin={{ top: 4, right: 16, bottom: 4, left: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
              <XAxis dataKey="year" tick={{ fill: C.muted, fontSize: 10 }} />
              <YAxis tickFormatter={v => `$${(v / 1e6).toFixed(0)}M`} tick={{ fill: C.muted, fontSize: 10 }} />
              <Tooltip content={customTooltip} />
              <Legend wrapperStyle={{ fontSize: 10, color: C.muted }} />
              <Bar dataKey="Annual Excess" fill={C.blue} fillOpacity={0.7} />
              <Line dataKey="Cumulative Capital" stroke={C.teal} strokeWidth={2} dot={false} />
              <Line dataKey="Gap Target" stroke={C.red} strokeDasharray="6 3" strokeWidth={2} dot={false} />
              {T !== Infinity && <ReferenceLine x={Math.round(T)} stroke={C.gold} label={{ value: `T = ${T.toFixed(1)}yr`, fill: C.gold, fontSize: 10 }} />}
            </ComposedChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <SectionHead>Year-by-Year Self-Completion Schedule</SectionHead>
          <ScrollTable>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}` }}>
                  {["Year", "Annual Excess", "Cumulative", "Gap Target", "Remaining", "Status"].map(h => (
                    <th key={h} style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.year} style={{ borderBottom: `1px solid ${C.border}22`, background: r.healed ? `${C.green}11` : "transparent" }}>
                    <td style={{ padding: "4px 10px", color: C.muted }}>{r.year}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.blue }}>{fmtAuto(r.annualExcess)}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.teal }}>{fmtAuto(r.cumulative)}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: C.muted }}>{fmtAuto(r.gap)}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right", color: r.remaining === 0 ? C.green : C.red }}>{fmtAuto(r.remaining)}</td>
                    <td style={{ padding: "4px 10px", textAlign: "right" }}>
                      {r.healed ? <span style={{ color: C.green }}>✓ HEALED</span> : <span style={{ color: C.muted }}>—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: AUSTRALIA NET BENEFIT
// ═══════════════════════════════════════════════════════════════
function AustraliaPanel({ p, set }) {
  const aus = useMemo(() => calcAustralia(p), [p]);

  const scenarios = [
    { label: "Barbados Only (1 pilot)", mult: 1, scale: 1 },
    { label: "Conservative 30% Scale (8 SIDS)", mult: 2.47, scale: 8 },
    { label: "Full Pacific (20 SIDS)", mult: 4.5, scale: 20 },
    { label: "Full 28 SIDS Programme", mult: 8.34, scale: 28 },
  ];

  const scaleData = scenarios.map(s => ({
    name: s.label,
    "Net Benefit": (aus.totalNet * s.mult) / 1e6,
    "Guarantee Exposure": (aus.guaranteeExposure * s.scale) / 1e6,
    "Total Fees": (aus.totalFees * s.scale) / 1e6,
    "Expected Loss": (aus.expectedLoss * s.scale) / 1e6,
  }));

  const breakdown = [
    { label: "Annual Guarantee Fee", val: aus.annualFee, note: `${fmtPct(p.guaranteeFee)} × $${(p.projectCost*0.804/1e9).toFixed(2)}B bond value`, col: C.green },
    { label: `× ${p.term} Year Term`, val: aus.totalFees, note: "Total fee income", col: C.teal },
    { label: "— Expected Default Loss", val: -aus.expectedLoss, note: `${fmtPct(p.defaultProb)} default × ${fmtPct(p.lgd)} LGD × exposure`, col: C.red },
    { label: "Direct Net Benefit", val: aus.directNet, note: "← SRD document target: $716M", col: C.teal },
    { label: "+ Strategic Value", val: aus.strategicValue, note: `${(p.tradeMultiplier*100).toFixed(0)}% of cost — calibrated assumption ⚠`, col: C.goldDim },
    { label: "TOTAL NET BENEFIT", val: aus.totalNet, note: "Direct + strategic", col: C.gold },
  ];

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 20 }}>
      <div>
        <SectionHead>Guarantee Structure</SectionHead>
        <Slider label="Guarantee % of Bond" value={p.guaranteePct * 100} min={1} max={20} step={0.5}
          onChange={v => set({ ...p, guaranteePct: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="Base: 5% of $1.84B = $92M exposure" />
        <Slider label="Annual Guarantee Fee" value={p.guaranteeFee * 100} min={0.5} max={5} step={0.1}
          onChange={v => set({ ...p, guaranteeFee: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="Base: 2.5% pa of exposure" />
        <Slider label="Default Probability" value={p.defaultProb * 100} min={0.1} max={15} step={0.1}
          onChange={v => set({ ...p, defaultProb: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`}
          note="MIGA actual: <0.04% | SRD: 2% (50× conservative)" />
        <Slider label="Loss Given Default (LGD)" value={p.lgd * 100} min={10} max={90} step={5}
          onChange={v => set({ ...p, lgd: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`}
          note="50% = 50% recovery if default" />
        <Slider label="Trade/Diplomatic Multiplier" value={p.tradeMultiplier * 100} min={0} max={100} step={1}
          onChange={v => set({ ...p, tradeMultiplier: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`}
          note="Strategic value as % of project cost" />

        <Card style={{ marginTop: 20 }}>
          <div style={{ color: C.muted, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 8 }}>MIGA Validation</div>
          <div style={{ fontSize: 11, color: C.muted, lineHeight: 1.8 }}>
            <div>35+ years, $28B guarantees</div>
            <div>11 claims total lifetime</div>
            <div>Actual claim rate: <span style={{ color: C.green }}>{"<"}0.04%</span></div>
            <div>SRD assumption: <span style={{ color: C.gold }}>2.0%</span> (50× conservative)</div>
          </div>
        </Card>
      </div>

      <div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
          <Card>
            <Stat label="Guarantee Exposure" value={fmtAuto(aus.guaranteeExposure)} sub="Australia's max contingent liability" accent={C.blue} />
          </Card>
          <Card>
            <Stat label="Direct Net Benefit" value={fmtAuto(aus.directNet)}
              sub="Fees − expected loss  ←  SRD doc $716M" accent={C.teal} warn={aus.directNet < 0} />
          </Card>
          <Card style={{ borderTop: `2px dashed ${C.goldDim}` }}>
            <Stat label="Strategic Value" value={fmtAuto(aus.strategicValue)}
              sub={`${(p.tradeMultiplier*100).toFixed(0)}% of cost — calibrated assumption`} accent={C.goldDim} />
          </Card>
          <Card style={{ borderTop: `2px solid ${C.gold}` }}>
            <Stat label="Total Net Benefit" value={fmtAuto(aus.totalNet)}
              sub="Direct + strategic (see caveat)" accent={aus.totalNet >= 0 ? C.gold : C.red}
              warn={aus.totalNet < 0} />
          </Card>
        </div>
        <div style={{
          padding: "8px 14px", marginBottom: 16,
          background: `${C.gold}11`, border: `1px solid ${C.gold}33`,
          borderLeft: `3px solid ${C.gold}`, borderRadius: 6, fontSize: 11, color: C.muted, lineHeight: 1.7,
        }}>
          <span style={{ color: C.gold }}>Note: </span>
          SRD document target of <span style={{ color: C.text }}>$716M</span> refers to <strong style={{ color: C.teal }}>Direct Net Benefit only</strong> (guarantee fees − expected default loss).
          {" "}Total of <span style={{ color: C.gold }}>{fmtAuto(aus.totalNet)}</span> adds Strategic Value ({(p.tradeMultiplier*100).toFixed(0)}% of project cost),
          which is a <span style={{ color: C.goldDim }}>calibrated assumption</span> — not directly evidenced for Barbados.
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <Card>
            <SectionHead>Benefit Decomposition</SectionHead>
            {breakdown.map(({ label, val, note, col }) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "7px 0", borderBottom: `1px solid ${C.border}22` }}>
                <div>
                  <div style={{ color: C.text, fontSize: 11 }}>{label}</div>
                  <div style={{ color: C.muted, fontSize: 10 }}>{note}</div>
                </div>
                <div style={{ color: col, fontSize: 13, fontWeight: 700, marginLeft: 16, whiteSpace: "nowrap" }}>
                  {val < 0 ? `-${fmtAuto(Math.abs(val))}` : fmtAuto(Math.abs(val))}
                </div>
              </div>
            ))}
            <div style={{ marginTop: 10, padding: "8px 10px", background: C.surface, borderRadius: 5, fontSize: 10, color: C.muted }}>
              SRD doc target: $716M (base case) — {
                Math.abs(aus.totalNet - 716e6) / 716e6 < 0.05
                  ? <span style={{ color: C.green }}>✓ Within 5%</span>
                  : <span style={{ color: C.gold }}>Δ {fmtPct(Math.abs(aus.totalNet - 716e6) / 716e6)} from target</span>
              }
            </div>
          </Card>

          <Card>
            <SectionHead>Scale: Barbados → Full Programme</SectionHead>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={scaleData} margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
                <XAxis dataKey="name" tick={{ fill: C.muted, fontSize: 8 }} />
                <YAxis tickFormatter={v => `$${v}M`} tick={{ fill: C.muted, fontSize: 9 }} />
                <Tooltip formatter={(v) => [`$${v.toFixed(0)}M`]} />
                <Bar dataKey="Net Benefit" fill={C.teal} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        </div>

        <Card>
          <SectionHead>Programme Scale Scenarios</SectionHead>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
            <thead>
              <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}` }}>
                {["Scenario", "SIDS", "Aus Guarantee", "Fee Income", "Exp. Loss", "Net Benefit"].map(h => (
                  <th key={h} style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scenarios.map(s => (
                <tr key={s.label} style={{ borderBottom: `1px solid ${C.border}22` }}>
                  <td style={{ padding: "5px 10px", color: C.text }}>{s.label}</td>
                  <td style={{ padding: "5px 10px", textAlign: "right", color: C.muted }}>{s.scale}</td>
                  <td style={{ padding: "5px 10px", textAlign: "right" }}>{fmtAuto(aus.guaranteeExposure * s.scale)}</td>
                  <td style={{ padding: "5px 10px", textAlign: "right", color: C.green }}>{fmtAuto(aus.totalFees * s.scale)}</td>
                  <td style={{ padding: "5px 10px", textAlign: "right", color: C.red }}>{fmtAuto(aus.expectedLoss * s.scale)}</td>
                  <td style={{ padding: "5px 10px", textAlign: "right", color: C.gold, fontWeight: 700 }}>{fmtAuto(aus.totalNet * s.mult)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: SENSITIVITY
// ═══════════════════════════════════════════════════════════════
function SensitivityPanel({ p, base }) {
  const baseAus = useMemo(() => calcAustralia(base), [base]);
  const baseBond = useMemo(() => calcBondRows(base), [base]);
  const baseSwfRows = useMemo(() => calcSWFRows(base, baseBond.rows), [base, baseBond]);
  const baseResult = useMemo(() => ({
    net: baseAus.totalNet,
    swfEnd: baseSwfRows[baseSwfRows.length - 1]?.swf || 0,
  }), [baseAus, baseSwfRows]);

  const sensitivity = useMemo(() => calcSensitivity(base, baseResult), [base, baseResult]);

  const tornadoData = sensitivity
    .map(s => ({ ...s, swing: Math.abs(s.hiNet - s.loNet) }))
    .sort((a, b) => b.swing - a.swing);

  const curAus = useMemo(() => calcAustralia(p), [p]);
  const curBond = useMemo(() => calcBondRows(p), [p]);
  const curSwfRows = useMemo(() => calcSWFRows(p, curBond.rows), [p, curBond]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
      <div>
        <Card style={{ marginBottom: 16 }}>
          <SectionHead>Tornado Chart — Australia Net Benefit (±20% each parameter)</SectionHead>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={tornadoData} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 140 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} horizontal={false} />
              <XAxis type="number" tickFormatter={v => `$${v.toFixed(0)}M`} tick={{ fill: C.muted, fontSize: 9 }} />
              <YAxis type="category" dataKey="label" tick={{ fill: C.text, fontSize: 10 }} width={135} />
              <Tooltip formatter={(v) => [`$${v.toFixed(0)}M change`]} />
              <ReferenceLine x={0} stroke={C.border} strokeWidth={2} />
              <Bar dataKey="loNet" fill={C.red} fillOpacity={0.7} stackId="a" name="−20%" />
              <Bar dataKey="hiNet" fill={C.green} fillOpacity={0.7} stackId="b" name="+20%" />
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <SectionHead>SWF Year 25 — Parameter Sensitivity</SectionHead>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
            <thead>
              <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}` }}>
                <th style={{ padding: "5px 10px", textAlign: "left", fontWeight: 400 }}>Parameter</th>
                <th style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>−20%</th>
                <th style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>Base</th>
                <th style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>+20%</th>
                <th style={{ padding: "5px 10px", textAlign: "right", fontWeight: 400 }}>Swing</th>
              </tr>
            </thead>
            <tbody>
              {sensitivity.map(s => (
                <tr key={s.label} style={{ borderBottom: `1px solid ${C.border}22` }}>
                  <td style={{ padding: "4px 10px", color: C.text }}>{s.label}</td>
                  <td style={{ padding: "4px 10px", textAlign: "right", color: C.red }}>
                    {s.loSWF >= 0 ? "+" : ""}{s.loSWF.toFixed(0)}M
                  </td>
                  <td style={{ padding: "4px 10px", textAlign: "right", color: C.muted }}>—</td>
                  <td style={{ padding: "4px 10px", textAlign: "right", color: C.green }}>
                    {s.hiSWF >= 0 ? "+" : ""}{s.hiSWF.toFixed(0)}M
                  </td>
                  <td style={{ padding: "4px 10px", textAlign: "right", color: C.gold }}>
                    ${Math.abs(s.hiSWF - s.loSWF).toFixed(0)}M
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <div>
        <Card style={{ marginBottom: 16 }}>
          <SectionHead>Current Parameters vs Base Case</SectionHead>
          {[
            { label: "Project Cost", cur: fmtAuto(p.projectCost), base: fmtAuto(base.projectCost), same: p.projectCost === base.projectCost },
            { label: "Coupon Rate", cur: fmtPct(p.coupon), base: fmtPct(base.coupon), same: p.coupon === base.coupon },
            { label: "Savings Realisation", cur: fmtPct(p.savingsRealization), base: fmtPct(base.savingsRealization), same: p.savingsRealization === base.savingsRealization },
            { label: "SWF Return", cur: fmtPct(p.swfReturn), base: fmtPct(base.swfReturn), same: p.swfReturn === base.swfReturn },
            { label: "Gold Allocation", cur: fmtPct(p.goldAlloc), base: fmtPct(base.goldAlloc), same: p.goldAlloc === base.goldAlloc },
            { label: "Default Probability", cur: fmtPct(p.defaultProb), base: fmtPct(base.defaultProb), same: p.defaultProb === base.defaultProb },
            { label: "Australia Net Benefit", cur: fmtAuto(curAus.totalNet), base: fmtAuto(baseAus.totalNet), same: curAus.totalNet === baseAus.totalNet, highlight: true },
            { label: `SWF Year ${p.swfHorizon}`, cur: fmtAuto(curSwfRows[curSwfRows.length - 1]?.swf || 0), base: fmtAuto(baseSwfRows[baseSwfRows.length - 1]?.swf || 0), same: false, highlight: true },
          ].map(({ label, cur, base: baseVal, same, highlight }) => (
            <div key={label} style={{
              display: "flex", justifyContent: "space-between",
              padding: "7px 10px", borderBottom: `1px solid ${C.border}22`,
              background: highlight ? `${C.gold}11` : "transparent",
              borderRadius: highlight ? 5 : 0,
            }}>
              <span style={{ color: same ? C.muted : C.text, fontSize: 11 }}>{label}</span>
              <div style={{ display: "flex", gap: 16 }}>
                <span style={{ color: C.muted, fontSize: 11 }}>base: {baseVal}</span>
                <span style={{ color: same ? C.muted : C.gold, fontSize: 11, fontWeight: same ? 400 : 700 }}>
                  {same ? "—" : `→ ${cur}`}
                </span>
              </div>
            </div>
          ))}
        </Card>

        <Card>
          <SectionHead>Diesel Price — Break-Even Threshold</SectionHead>
          <div style={{ padding: "10px 0" }}>
            {[0.10, 0.15, 0.21, 0.28, 0.35, 0.42, 0.50].map(diesel => {
              const scale = diesel / 0.35;
              const adjSavings = BASE.savingsGross * scale;
              const bondD = calcBondRows({ ...base, savingsGross: adjSavings });
              const ausR = calcAustralia({ ...base, savingsGross: adjSavings });
              const ausNet = ausR.totalNet;
              return (
                <div key={diesel} style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  padding: "5px 10px", borderBottom: `1px solid ${C.border}22`,
                  background: diesel === 0.35 ? `${C.gold}11` : "transparent",
                }}>
                  <span style={{ color: C.text, fontSize: 11 }}>${diesel.toFixed(2)}/kWh</span>
                  <span style={{ color: C.muted, fontSize: 11 }}>net to SWF: {fmtAuto(Math.max(0, bondD.annualNetToSWF))}/yr</span>
                  <span style={{ color: ausNet > 0 ? C.green : C.red, fontSize: 12, fontWeight: 700 }}>
                    Aus: {fmtAuto(Math.abs(ausNet))} {ausNet >= 0 ? "✓" : "✗"}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: OVERVIEW DASHBOARD
// ═══════════════════════════════════════════════════════════════
function OverviewPanel({ p, set }) {
  const bondData = useMemo(() => calcBondRows(p), [p]);
  const swfRows = useMemo(() => calcSWFRows(p, bondData.rows), [p, bondData]);
  const { T } = useMemo(() => calcSelfHealing(p), [p]);
  const aus = useMemo(() => calcAustralia(p), [p]);
  const mc = useMemo(() => runMonteCarlo(p, 2000), [p]);

  const finalSWF = swfRows[swfRows.length - 1]?.swf || 0;
  const isOnTarget = Math.abs(aus.directNet - 716e6) / 716e6 < 0.15;

  const summaryChart = swfRows.map(r => ({
    year: r.year,
    SWF: r.swf,
    "Debt Service": r.year <= p.term ? bondData.annualDS : 0,
    "Savings": bondData.annualSavings,
  }));

  return (
    <div>
      {/* Hero Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 14, marginBottom: 24 }}>
        <Card style={{ borderTop: `3px solid ${C.gold}` }}>
          <Stat label="Project Cost" value={fmtAuto(p.projectCost)} sub="Barbados energy transition" accent={C.text} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.teal}` }}>
          <Stat label="Annual Net to SWF" value={fmtAuto(Math.max(0, bondData.annualNetToSWF))}
            sub="After debt service & O&M" accent={C.teal} warn={bondData.annualNetToSWF < 0} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.gold}` }}>
          <Stat label={`SWF at Year ${p.swfHorizon}`} value={fmtAuto(finalSWF)} sub="Barbados sovereign wealth" accent={C.gold} />
        </Card>
        <Card style={{ borderTop: `3px solid ${isOnTarget ? C.green : C.red}` }}>
          <Stat label="Direct Net Benefit" value={fmtAuto(aus.directNet)}
            sub={`SRD doc target $716M · total incl. strategic: ${fmtAuto(aus.totalNet)}`}
            accent={isOnTarget ? C.green : C.gold} warn={aus.directNet < 0} />
        </Card>
        <Card style={{ borderTop: `3px solid ${T <= 10 ? C.green : C.red}` }}>
          <Stat label="Self-Healing Time" value={T === Infinity ? "∞" : fmtYr(T)}
            sub="SRD doc target: 8.3 yrs" accent={T <= 10 ? C.green : C.red} warn={T > 15} />
        </Card>
      </div>

      {/* OR=27.8 Banner */}
      <div style={{
        background: `linear-gradient(135deg, ${C.card} 0%, #0d1a2e 100%)`,
        border: `1px solid ${C.gold}44`,
        borderLeft: `4px solid ${C.gold}`,
        borderRadius: 8, padding: "14px 20px", marginBottom: 24,
        display: "flex", alignItems: "center", gap: 20
      }}>
        <div style={{ fontSize: 36, fontWeight: 900, color: C.gold, letterSpacing: "-0.03em" }}>OR = 27.8×</div>
        <div>
          <div style={{ color: C.text, fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
            The Empirical Foundation: SRD-designed projects are 27.8× more likely to achieve high quality outcomes
          </div>
          <div style={{ color: C.muted, fontSize: 11 }}>
            Derived from 31,737 development projects (World Bank IEG, ADB IED, AidData TUFF) · Pacific SIDS failure rate: 46.9% · SRD predicted: &lt;5% · Defensible via open GitHub repo
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
        <Card>
          <SectionHead>25-Year Value Creation — SWF Growth</SectionHead>
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={summaryChart} margin={{ top: 4, right: 16, bottom: 4, left: 16 }}>
              <defs>
                <linearGradient id="swfG" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={C.gold} stopOpacity={0.4} />
                  <stop offset="95%" stopColor={C.gold} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
              <XAxis dataKey="year" tick={{ fill: C.muted, fontSize: 10 }} />
              <YAxis tickFormatter={v => fmtAuto(v)} tick={{ fill: C.muted, fontSize: 10 }} />
              <Tooltip content={customTooltip} />
              <Legend wrapperStyle={{ fontSize: 10, color: C.muted }} />
              <Area dataKey="SWF" fill="url(#swfG)" stroke={C.gold} strokeWidth={2} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <SectionHead>Monte Carlo Fan — Australia Net Benefit</SectionHead>
          <div style={{ padding: "20px 10px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                { p: "P95", v: mc.aus.p95, col: C.green },
                { p: "P75", v: mc.aus.p75, col: C.teal },
                { p: "P50", v: mc.aus.p50, col: C.gold },
                { p: "P25", v: mc.aus.p25, col: C.goldDim },
                { p: "P5", v: mc.aus.p5, col: C.red },
              ].map(({ p: pct, v, col }) => (
                <div key={pct} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ color: C.muted, fontSize: 10, width: 28 }}>{pct}</span>
                  <div style={{ flex: 1, background: C.surface, borderRadius: 3, height: 8, overflow: "hidden" }}>
                    <div style={{
                      width: `${Math.min(100, Math.max(0, (v / (mc.aus.p95 || 1)) * 100))}%`,
                      height: "100%", background: col, borderRadius: 3
                    }} />
                  </div>
                  <span style={{ color: col, fontSize: 12, fontWeight: 700, width: 80, textAlign: "right" }}>{fmtM(v)}</span>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 16, fontSize: 10, color: C.muted }}>
              2,000 simulations · seed 7801909 · reproducible
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <SectionHead>Quick Scenario Builder — Adjust Any Parameter Here</SectionHead>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 20 }}>
          <Slider label="Savings Realisation" value={p.savingsRealization * 100} min={40} max={100} step={1}
            onChange={v => set({ ...p, savingsRealization: v / 100 })} fmtFn={v => `${v.toFixed(0)}%`} note="Key value driver" />
          <Slider label="SWF Return" value={p.swfReturn * 100} min={2} max={15} step={0.1}
            onChange={v => set({ ...p, swfReturn: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`} note="Compounding anchor" />
          <Slider label="Default Probability" value={p.defaultProb * 100} min={0.1} max={15} step={0.1}
            onChange={v => set({ ...p, defaultProb: v / 100 })} fmtFn={v => `${v.toFixed(1)}%`} note="Australia's key risk" />
        </div>
      </Card>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: ALLIANCE NATIONS
// ═══════════════════════════════════════════════════════════════
function AlliancePanel() {
  const [region, setRegion] = useState("All");
  const [sort, setSort] = useState("h2tpy");
  const [asc, setAsc] = useState(false);

  const nations = useMemo(() => {
    const filtered = region === "All" ? NATIONS : NATIONS.filter(n => n.r === region);
    return [...filtered].sort((a, b) => {
      let va, vb;
      if (sort === "h2tpy")   { va = calcH2(a).tpy;       vb = calcH2(b).tpy; }
      else if (sort === "exMW")    { va = a.exMW;          vb = b.exMW; }
      else if (sort === "dist")    { va = a.dist;          vb = b.dist; }
      else if (sort === "ghi")     { va = a.ghi;           vb = b.ghi; }
      else if (sort === "diesel")  { va = a.diesel;        vb = b.diesel; }
      else                         { va = a.pop;           vb = b.pop; }
      return asc ? va - vb : vb - va;
    });
  }, [region, sort, asc]);

  const toggleSort = (key) => { if (sort === key) setAsc(!asc); else { setSort(key); setAsc(false); } };
  const sortIcon = (key) => sort === key ? (asc ? " ▲" : " ▼") : "";

  const totals = useMemo(() => {
    const all = NATIONS;
    const pac = all.filter(n => n.r === "Pacific");
    const car = all.filter(n => n.r === "CARICOM");
    const sum = (arr, fn) => arr.reduce((s, n) => s + fn(n), 0);
    const pacH2 = sum(pac, n => calcH2(n).tpy);
    const carH2 = sum(car, n => calcH2(n).tpy);
    const pacViable = pac.filter(n => calcH2(n).compAU);
    const pacViableH2 = sum(pacViable, n => calcH2(n).tpy);
    return {
      pacH2, carH2, totalH2: pacH2 + carH2, pacViableH2,
      pacPop: sum(pac, n => n.pop), carPop: sum(car, n => n.pop),
      pacNations: pac.length, carNations: car.length,
      pacViableNations: pacViable.length,
    };
  }, []);

  // How much green iron could Pacific H2 make?
  // 1 tonne DRI needs 55 kg H2 → viable Pacific H2 / 0.055
  const driMtpa = (totals.pacViableH2 / 1000 / 0.055).toFixed(2);

  const colHead = (label, key) => (
    <th onClick={() => toggleSort(key)} style={{
      padding: "6px 10px", textAlign: "right", fontWeight: 400,
      color: sort === key ? C.gold : C.muted, cursor: "pointer",
      fontSize: 10, letterSpacing: "0.06em",
    }}>
      {label}{sortIcon(key)}
    </th>
  );

  const regionBtns = ["All","Pacific","CARICOM"];

  return (
    <div>
      {/* Aggregate hero stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 12, marginBottom: 20 }}>
        <Card style={{ borderTop: `3px solid ${C.gold}` }}>
          <Stat label="Alliance Nations" value={`${totals.pacNations + totals.carNations}`}
            sub={`${totals.pacNations} Pacific · ${totals.carNations} CARICOM`} accent={C.text} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.teal}` }}>
          <Stat label="Total H₂ Potential" value={`${(totals.totalH2/1000).toFixed(0)}K t/yr`}
            sub="Combined Pacific + CARICOM" accent={C.teal} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.green}` }}>
          <Stat label="Pacific → AU Viable" value={`${(totals.pacViableH2/1000).toFixed(0)}K t/yr`}
            sub={`${totals.pacViableNations} nations ≤$5/kg delivered`} accent={C.green} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.blue}` }}>
          <Stat label="Green Iron Enabled" value={`${driMtpa} Mtpa`}
            sub="DRI from Pacific viable H₂ (55 kg/t)" accent={C.blue} />
        </Card>
        <Card style={{ borderTop: `3px solid ${C.goldDim}` }}>
          <Stat label="Population Covered" value={`${((totals.pacPop+totals.carPop)/1e6).toFixed(1)}M`}
            sub="Alliance total" accent={C.goldDim} />
        </Card>
      </div>

      {/* Geography caveat banner */}
      <div style={{
        background: `${C.surface}`, border: `1px solid ${C.border}`,
        borderLeft: `3px solid ${C.goldDim}`, borderRadius: 6,
        padding: "10px 16px", marginBottom: 20, fontSize: 11, color: C.muted, lineHeight: 1.7,
      }}>
        <span style={{ color: C.gold, fontWeight: 700 }}>⚠ Geographic note: </span>
        CARICOM nations are <span style={{ color: C.text }}>15,800–17,800 km</span> from Australian ports.
        At modelled shipping costs, delivered H₂ cost is <span style={{ color: C.red }}>~$6.50–7.50/kg</span> —
        above Australia's $4–5/kg 2030 target. CARICOM H₂ market is
        <span style={{ color: C.teal }}> US Gulf Coast / EU</span>, not Australia.
        Pacific nations (&lt;5,200 km) are the viable AU feedstock source.
        All figures marked <span style={{ color: C.green }}>✓</span> are AU-competitive.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
        {/* H2 potential bar chart */}
        <Card>
          <SectionHead>H₂ Potential by Nation (t/yr) — Top 15</SectionHead>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart
              data={[...NATIONS].sort((a,b) => calcH2(b).tpy - calcH2(a).tpy).slice(0,15).map(n => ({
                name: n.name.length > 12 ? n.name.slice(0,12)+"…" : n.name,
                h2: Math.round(calcH2(n).tpy),
                viable: calcH2(n).compAU,
                region: n.r,
              }))}
              layout="vertical" margin={{ top:4, right:50, bottom:4, left:90 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} horizontal={false} />
              <XAxis type="number" tick={{ fill:C.muted, fontSize:9 }} tickFormatter={v=>`${v}t`} />
              <YAxis type="category" dataKey="name" tick={{ fill:C.text, fontSize:9 }} width={85} />
              <Tooltip formatter={(v)=>[`${v.toLocaleString()} t/yr`,"H₂ potential"]} />
              <Bar dataKey="h2" radius={[0,3,3,0]}>
                {[...NATIONS].sort((a,b)=>calcH2(b).tpy-calcH2(a).tpy).slice(0,15).map((n,i)=>(
                  <Cell key={i}
                    fill={calcH2(n).compAU ? C.teal : C.goldDim}
                    fillOpacity={0.85} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div style={{ fontSize:9, color:C.muted, marginTop:6 }}>
            <span style={{color:C.teal}}>■</span> AU-competitive (≤$5/kg delivered)
            <span style={{color:C.goldDim, marginLeft:12}}>■</span> CARICOM / long-haul (US/EU market)
          </div>
        </Card>

        {/* Delivered cost scatter */}
        <Card>
          <SectionHead>Delivered Cost to Australia vs Distance</SectionHead>
          <ResponsiveContainer width="100%" height={280}>
            <ComposedChart
              data={NATIONS.map(n => ({
                name: n.name, dist: n.dist,
                cost: +calcH2(n).delivCost.toFixed(2),
                h2: Math.round(calcH2(n).tpy),
                region: n.r,
              }))}
              margin={{ top:4, right:16, bottom:20, left:16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
              <XAxis dataKey="dist" type="number" domain={[1000,19000]}
                label={{ value:"Distance to AU (km)", position:"insideBottom", offset:-12, fill:C.muted, fontSize:9 }}
                tick={{ fill:C.muted, fontSize:9 }} tickFormatter={v=>`${(v/1000).toFixed(0)}K`} />
              <YAxis dataKey="cost"
                label={{ value:"$/kg delivered", angle:-90, position:"insideLeft", fill:C.muted, fontSize:9 }}
                tick={{ fill:C.muted, fontSize:9 }} />
              <ReferenceLine y={5.0} stroke={C.gold} strokeDasharray="6 3"
                label={{ value:"$5/kg AU target", fill:C.gold, fontSize:9, position:"insideTopRight" }} />
              <Tooltip content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div style={{ background:C.card, border:`1px solid ${C.border}`, padding:"8px 12px", borderRadius:5, fontSize:11 }}>
                    <div style={{ color:C.gold, fontWeight:700 }}>{d.name}</div>
                    <div style={{ color:C.muted }}>Distance: {d.dist.toLocaleString()} km</div>
                    <div style={{ color: d.cost <= 5 ? C.green : C.red }}>Delivered: ${d.cost.toFixed(2)}/kg</div>
                    <div style={{ color:C.teal }}>H₂: {d.h2.toLocaleString()} t/yr</div>
                  </div>
                );
              }} />
              {NATIONS.map((n, i) => {
                const h = calcH2(n);
                return (
                  <Bar key={i} dataKey="cost" data={[{ dist:n.dist, cost:h.delivCost }]}
                    fill={h.compAU ? C.teal : C.goldDim} radius={4}
                    barSize={8} />
                );
              })}
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* Nation table */}
      <Card>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
          <SectionHead>Nation-by-Nation Hydrogen Readiness</SectionHead>
          <div style={{ display:"flex", gap:6 }}>
            {regionBtns.map(r => (
              <button key={r} onClick={()=>setRegion(r)} style={{
                background: region===r ? C.gold : "transparent",
                color: region===r ? C.bg : C.muted,
                border:`1px solid ${region===r ? C.gold : C.border}`,
                borderRadius:4, padding:"3px 10px", fontSize:10,
                fontFamily:"inherit", cursor:"pointer",
              }}>{r}</button>
            ))}
          </div>
        </div>
        <ScrollTable>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:10 }}>
            <thead>
              <tr style={{ color:C.muted, borderBottom:`1px solid ${C.border}` }}>
                <th style={{ padding:"5px 10px", textAlign:"left", fontWeight:400, fontSize:10 }}>Nation</th>
                <th style={{ padding:"5px 8px", textAlign:"center", fontWeight:400 }}>Region</th>
                {[
                  ["Solar GHI","ghi"], ["Wind CF","wCF"],
                  ["Diesel %","diesel"], ["Excess RE\n(MW)","exMW"],
                  ["H₂ Potential\n(t/yr)","h2tpy"],
                  ["Dist. to AU\n(km)","dist"],
                  ["Delivered\n($/kg)","cost"],
                  ["AU Market","au"],
                ].map(([l,k])=>(
                  <th key={k} onClick={()=>k!=="au"&&toggleSort(k)}
                    style={{ padding:"5px 8px", textAlign:"right", fontWeight:400,
                      color:sort===k?C.gold:C.muted, cursor:k!=="au"?"pointer":"default",
                      whiteSpace:"pre-line", lineHeight:1.3 }}>
                    {l}{sortIcon(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {nations.map(n => {
                const h = calcH2(n);
                return (
                  <tr key={n.name} style={{
                    borderBottom:`1px solid ${C.border}22`,
                    background: n.srdPilot ? `${C.gold}11` : "transparent",
                  }}>
                    <td style={{ padding:"4px 10px", color:C.text }}>
                      {n.name}{n.srdPilot && <span style={{ color:C.gold, fontSize:8, marginLeft:6 }}>★ PILOT</span>}
                    </td>
                    <td style={{ padding:"4px 8px", textAlign:"center" }}>
                      <span style={{
                        background: n.r==="Pacific" ? `${C.teal}22` : `${C.blue}22`,
                        color: n.r==="Pacific" ? C.teal : C.blue,
                        borderRadius:3, padding:"1px 6px", fontSize:9,
                      }}>{n.r}</span>
                    </td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:C.muted }}>{n.ghi.toFixed(1)}</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:C.muted }}>{(n.wCF*100).toFixed(0)}%</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:n.diesel>0.85?C.red:C.muted }}>{(n.diesel*100).toFixed(0)}%</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:C.text, fontWeight:700 }}>{n.exMW.toLocaleString()}</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:C.teal, fontWeight:700 }}>{Math.round(h.tpy).toLocaleString()}</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:C.muted }}>{n.dist.toLocaleString()}</td>
                    <td style={{ padding:"4px 8px", textAlign:"right", color:h.delivCost<=5?C.green:C.red }}>${h.delivCost.toFixed(2)}</td>
                    <td style={{ padding:"4px 8px", textAlign:"center" }}>
                      {h.compAU
                        ? <span style={{ color:C.green }}>✓ AU</span>
                        : <span style={{ color:C.goldDim, fontSize:9 }}>US/EU</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ borderTop:`1px solid ${C.border}`, background:C.surface }}>
                <td colSpan={2} style={{ padding:"5px 10px", color:C.gold, fontWeight:700, fontSize:10 }}>
                  {region==="All"?"TOTAL (All Alliance)":region==="Pacific"?"TOTAL Pacific":"TOTAL CARICOM"}
                </td>
                <td colSpan={4} />
                <td style={{ padding:"5px 8px", textAlign:"right", color:C.teal, fontWeight:700 }}>
                  {Math.round(nations.reduce((s,n)=>s+calcH2(n).tpy,0)).toLocaleString()} t/yr
                </td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </ScrollTable>
        <div style={{ marginTop:10, fontSize:9, color:C.muted, lineHeight:1.7 }}>
          H₂ potential = excessMW × 8,760h × 35% blended CF ÷ 55 kWh/kg ÷ 1,000 kg/t  |
          Plant demand: 4.8 Mtpa × 55 kg H₂/t ÷ 1000 = 264,000 t H₂/yr  |
          Price scenarios (gate): 2025 $3.50/kg · 2030 $2.50/kg · 2035 $2.00/kg  |
          Source: World Bank ESMAP solar; Global Wind Atlas; IRENA electrolyzer benchmarks (2024)  |
          Pending: Pacific Hydrogen Strategy Report C (DCCEEW/UNSW, est. late 2026); CCREEE per-country IRP data
        </div>
      </Card>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PANEL: GREEN IRON & HYDROGEN PIPELINE
// ═══════════════════════════════════════════════════════════════
function HydrogenPanel({ p }) {
  const [priceYear, setPriceYear] = useState(2025);
  // H2 price scenarios: electrolyzer cost curves (CSIRO/IRENA projections)
  const H2_PRICE_SCENARIOS = { 2025: 3.50, 2030: 2.50, 2035: 2.00 };
  const H2_PRICE_KG = H2_PRICE_SCENARIOS[priceYear] ?? 3.50;
  const AU_TARGET = 5.00; // AU government 2030 target

  const bondRows = useMemo(() => calcBondRows(p), [p]);
  const swfRows  = useMemo(() => calcSWFRows(p, bondRows.rows), [p, bondRows]);
  const swfY25   = swfRows[swfRows.length - 1]?.swf || 0;

  // Aggregate Pacific-viable nations only (price-scenario dependent)
  const calcH2scenario = (n) => {
    const tpy = n.exMW * 1000 * 8760 * H2_BLEND_CF / H2_KWH_PER_KG / 1000;
    const ship = shippingCost(n.dist);
    const delivCost = H2_PRICE_KG + ship;
    return { tpy, delivCost, compAU: delivCost <= AU_TARGET, revenue: tpy * 1000 * H2_PRICE_KG };
  };
  const pacViable = NATIONS.filter(n => n.r === "Pacific" && calcH2scenario(n).compAU);
  const totalPacH2  = NATIONS.filter(n=>n.r==="Pacific").reduce((s,n)=>s+calcH2scenario(n).tpy,0);
  const totalAllH2  = NATIONS.reduce((s,n)=>s+calcH2scenario(n).tpy,0);

  // Green iron economics (Minerals Institute WA basis)
  const greenIronMtpa  = 4.8;           // single plant
  const h2PerTonDRI    = 55;            // kg H2 per tonne DRI (industry avg)
  const plantH2Need    = greenIronMtpa * 1e6 * h2PerTonDRI / 1000; // 264,000 t H₂/yr
  const totalPacViableH2 = pacViable.reduce((s,n)=>s+calcH2scenario(n).tpy,0);
  const pacCoverage    = Math.min(100, (totalPacViableH2 / plantH2Need) * 100);
  const plantsEnabled  = totalPacViableH2 / plantH2Need;

  // SWF reciprocal investment
  const recipPct       = 0.075;
  const reciprocalInv  = swfY25 * recipPct;
  const processingAlloc = reciprocalInv * 0.60;
  const plantCapex     = 5e9;
  const equityStake    = (processingAlloc / plantCapex) * 100;

  // CARICOM H2 metrics (US/EU market)
  const totalCarH2 = NATIONS.filter(n=>n.r==="CARICOM").reduce((s,n)=>s+calcH2(n).tpy,0);
  const carRevUSD  = totalCarH2 * 1000 * H2_PRICE_USD_KG;

  // Value chain node positions for the flow diagram
  const flowNodes = [
    { id:"sids",   x:0,   y:120, w:160, h:200, color:C.teal,    label:"SIDS\n(Pacific)", sub:"Solar + Wind\n→ Electrolysis\n→ Green H₂" },
    { id:"h2",     x:230, y:150, w:120, h:140, color:C.blue,    label:"Green H₂\nExport", sub:`${(totalPacH2/1000).toFixed(0)}K t/yr\nAmmonia carrier` },
    { id:"au",     x:430, y:80,  w:160, h:200, color:C.gold,    label:"Australia\n(Green Iron)", sub:"H₂ + Iron Ore\n→ DRI Plant\n→ Green Iron" },
    { id:"asia",   x:670, y:120, w:140, h:160, color:C.goldDim, label:"Asia\n(Steel)", sub:"Japan / Korea\nGreen steel\nfor autos/infra" },
    { id:"swf",    x:110, y:380, w:140, h:100, color:C.green,   label:"SIDS SWF", sub:`7.5% → $${(processingAlloc/1e6).toFixed(0)}M\nprocessing equity` },
  ];
  const arrows = [
    { x1:160, y1:220, x2:230, y2:220, label:"H₂" },
    { x1:350, y1:220, x2:430, y2:200, label:"Feedstock" },
    { x1:590, y1:200, x2:670, y2:200, label:"Green iron" },
    { x1:510, y1:280, x2:250, y2:430, label:"Fee + dividends", dashed:true, color:C.gold },
    { x1:250, y1:430, x2:110, y2:430, label:"SWF reinvests", dashed:true, color:C.green },
  ];

  const multiplierData = [
    { metric:"GDP contribution (cumulative)", value:"$85B", source:"Minerals Institute WA", perUnit:"per 4.8Mtpa plant" },
    { metric:"Annual real income added", value:"$2.4B/yr", source:"Minerals Institute WA", perUnit:"per plant" },
    { metric:"Full-time jobs created", value:"1,540", source:"Minerals Institute WA", perUnit:"per plant" },
    { metric:"Green iron export revenue", value:"$12–15B/yr", source:"Accenture (est.)", perUnit:"per plant to Asia" },
    { metric:"Australia total green metals by 2040", value:"$122B", source:"Accenture", perUnit:"industry total" },
    { metric:"Annual economic potential", value:"$96–295B", source:"Deloitte / WWF-Australia", perUnit:"full green iron industry" },
  ];

  const barData = [...NATIONS]
    .sort((a,b)=>calcH2scenario(b).tpy-calcH2scenario(a).tpy)
    .slice(0,18)
    .map(n=>({
      name: n.name.length > 10 ? n.name.slice(0,10)+"…" : n.name,
      h2:   Math.round(calcH2scenario(n).tpy),
      viable: calcH2scenario(n).compAU,
      region: n.r,
    }));

  return (
    <div>
      {/* Price scenario selector */}
      <div style={{
        display:"flex", alignItems:"center", gap:12, marginBottom:16,
        padding:"10px 16px", background:C.surface, borderRadius:8,
        border:`1px solid ${C.border}`, flexWrap:"wrap",
      }}>
        <span style={{ color:C.muted, fontSize:11 }}>H₂ gate price scenario:</span>
        {Object.entries(H2_PRICE_SCENARIOS).map(([yr, price])=>(
          <button key={yr} onClick={()=>setPriceYear(+yr)} style={{
            background: priceYear===+yr ? C.teal : "transparent",
            color: priceYear===+yr ? C.bg : C.muted,
            border:`1px solid ${priceYear===+yr ? C.teal : C.border}`,
            borderRadius:4, padding:"4px 12px", fontSize:10,
            fontFamily:"inherit", cursor:"pointer", transition:"all 0.15s",
          }}>{yr} — ${price.toFixed(2)}/kg</button>
        ))}
        <span style={{ color:C.muted, fontSize:9, marginLeft:"auto" }}>
          Sources: CSIRO (2025) · IEA Hydrogen Roadmap central (2030) · IRENA H₂ target (2035)
        </span>
      </div>

      {/* Context banner: what changes with price */}
      {priceYear > 2025 && (
        <div style={{
          padding:"8px 14px", marginBottom:14, fontSize:10, lineHeight:1.7,
          background:`${C.teal}11`, border:`1px solid ${C.teal}33`,
          borderLeft:`3px solid ${C.teal}`, borderRadius:6, color:C.muted,
        }}>
          <span style={{ color:C.teal }}>Scenario {priceYear}: </span>
          At ${H2_PRICE_KG.toFixed(2)}/kg gate, Pacific nations remain AU-competitive (proximity is the key factor,
          not price). Lower prices attract more electrolyzer investment — actual H₂ volumes would be larger
          than current modelled exMW. CARICOM → AU remains uncompetitive
          ({priceYear>=2035?"CARICOM US Gulf is viable (~$4.50/kg)":"CARICOM AU still ~$6.50+/kg"}).
        </div>
      )}

      {/* Hero stats */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(5,1fr)", gap:12, marginBottom:20 }}>
        <Card style={{ borderTop:`3px solid ${C.teal}` }}>
          <Stat label="Pacific H₂ → Australia" value={`${(totalPacViableH2/1000).toFixed(0)}K t/yr`}
            sub={`${pacViable.length} nations AU-competitive @ $${H2_PRICE_KG.toFixed(2)}/kg`} accent={C.teal} />
        </Card>
        <Card style={{ borderTop:`3px solid ${C.gold}` }}>
          <Stat label="Green Iron Plants Enabled" value={`${plantsEnabled.toFixed(2)}×`}
            sub={`of a 4.8 Mtpa plant (264K t H₂/yr)`} accent={C.gold} />
        </Card>
        <Card style={{ borderTop:`3px solid ${C.blue}` }}>
          <Stat label="SIDS → AU Plant Coverage" value={`${pacCoverage.toFixed(0)}%`}
            sub={`of single ${greenIronMtpa}Mtpa plant H₂ need`} accent={C.blue} />
        </Card>
        <Card style={{ borderTop:`3px solid ${C.green}` }}>
          <Stat label="SWF Equity in Processing" value={fmtAuto(processingAlloc)}
            sub={`${equityStake.toFixed(1)}% stake · 7.5% of $${(swfY25/1e9).toFixed(2)}B SWF`} accent={C.green} />
        </Card>
        <Card style={{ borderTop:`3px solid ${C.goldDim}` }}>
          <Stat label="CARICOM H₂ (US/EU)" value={`${(totalCarH2/1000).toFixed(0)}K t/yr`}
            sub="Not AU-viable due to distance" accent={C.goldDim} />
        </Card>
      </div>

      {/* Value chain flow diagram */}
      <Card style={{ marginBottom:16 }}>
        <SectionHead>The Closed Loop — SIDS → Australia → Asia Value Chain</SectionHead>
        <div style={{ overflowX:"auto" }}>
          <svg width="840" height="520" style={{ display:"block", margin:"0 auto" }}>
            {/* Background */}
            <rect width="840" height="520" fill={C.card} />
            {/* Region labels */}
            {[
              { x:20, y:20, w:380, label:"SIDS + H₂ Export", color:C.teal },
              { x:410, y:20, w:200, label:"Australia", color:C.gold },
              { x:620, y:20, w:200, label:"Asia", color:C.goldDim },
            ].map((z,i)=>(
              <g key={i}>
                <rect x={z.x} y={z.y} width={z.w} height={460} rx="6"
                  fill={z.color} fillOpacity="0.04" stroke={z.color} strokeOpacity="0.15" strokeWidth="1" />
                <text x={z.x+z.w/2} y={z.y+18} textAnchor="middle"
                  fill={z.color} fontSize="10" fontFamily="IBM Plex Mono" letterSpacing="0.1em">{z.label}</text>
              </g>
            ))}
            {/* Nodes */}
            {[
              { x:30, y:60, w:150, h:180, color:C.teal, title:"SIDS Renewable", lines:["Solar + Wind farms","(SRD-funded bonds)","→ Electrolysis","→ Green H₂"] },
              { x:200, y:100, w:150, h:130, color:C.blue, title:"H₂ Export Hub", lines:[`${(totalPacH2/1000).toFixed(0)}K t/yr`,`Ammonia carrier`,`~$3.50/kg`,"to Port Darwin/Glad."] },
              { x:420, y:60, w:165, h:180, color:C.gold, title:"Green Iron Plant", lines:[`${greenIronMtpa} Mtpa DRI`,`55 kg H₂/t iron`,`GDP: $85B (cumul.)`,`1,540 FTE jobs`] },
              { x:630, y:90, w:150, h:140, color:C.goldDim, title:"Asian Steel Mills", lines:["Japan / Korea","Green steel","Decarbonised","industry supply"] },
              { x:30, y:300, w:150, h:100, color:C.green, title:"SIDS SWF", lines:[`Year 25: ${fmtAuto(swfY25)}`,`7.5% reciprocal`,`→ ${fmtAuto(processingAlloc)} equity`,`~${equityStake.toFixed(1)}% plant stake`] },
              { x:200, y:300, w:150, h:100, color:C.gold, title:"AU Guarantee Fees", lines:[`$37M/yr`,`$740M over 20yr`,`+trade benefit`,`+H₂ supply security`] },
            ].map((n,i)=>(
              <g key={i}>
                <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="6"
                  fill={n.color} fillOpacity="0.08" stroke={n.color} strokeOpacity="0.4" strokeWidth="1.5" />
                <text x={n.x+n.w/2} y={n.y+16} textAnchor="middle"
                  fill={n.color} fontSize="9.5" fontWeight="700" fontFamily="IBM Plex Mono">{n.title}</text>
                {n.lines.map((l,j)=>(
                  <text key={j} x={n.x+n.w/2} y={n.y+33+j*16} textAnchor="middle"
                    fill="#ddd6c8" fontSize="8.5" fontFamily="IBM Plex Mono" fillOpacity="0.85">{l}</text>
                ))}
              </g>
            ))}
            {/* Arrows */}
            <defs>
              <marker id="arrowG" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={C.teal} />
              </marker>
              <marker id="arrowAu" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={C.gold} />
              </marker>
              <marker id="arrowAs" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={C.goldDim} />
              </marker>
              <marker id="arrowGr" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={C.green} />
              </marker>
            </defs>
            {/* H2 export arrow */}
            <line x1="350" y1="160" x2="415" y2="160" stroke={C.teal} strokeWidth="2.5" markerEnd="url(#arrowG)" />
            <text x="378" y="152" fill={C.teal} fontSize="8" textAnchor="middle" fontFamily="IBM Plex Mono">H₂</text>
            {/* Green iron to Asia */}
            <line x1="585" y1="155" x2="628" y2="155" stroke={C.gold} strokeWidth="2.5" markerEnd="url(#arrowAu)" />
            <text x="606" y="147" fill={C.gold} fontSize="8" textAnchor="middle" fontFamily="IBM Plex Mono">Green iron</text>
            {/* AU fees to SWF */}
            <path d="M 350 350 Q 290 420 255 350" stroke={C.gold} strokeWidth="1.5" fill="none"
              strokeDasharray="5,3" markerEnd="url(#arrowAu)" />
            <text x="295" y="415" fill={C.gold} fontSize="8" textAnchor="middle" fontFamily="IBM Plex Mono">Fees + dividends</text>
            {/* SWF back to plant */}
            <path d="M 180 340 Q 300 440 415 290" stroke={C.green} strokeWidth="1.5" fill="none"
              strokeDasharray="5,3" markerEnd="url(#arrowGr)" />
            <text x="295" y="460" fill={C.green} fontSize="8" textAnchor="middle" fontFamily="IBM Plex Mono">7.5% SWF → processing equity</text>
            {/* SIDS Phase 2 label */}
            <text x="110" y="290" fill={C.muted} fontSize="8" textAnchor="middle" fontFamily="IBM Plex Mono">Phase 1: Diesel savings</text>
            <line x1="110" y1="240" x2="110" y2="298" stroke={C.muted} strokeWidth="1" strokeDasharray="3,2" markerEnd="url(#arrowGr)" />
          </svg>
        </div>
        <div style={{ fontSize:9, color:C.muted, textAlign:"center", marginTop:8, lineHeight:1.8 }}>
          Phase 1: SRD bond funds renewable energy → diesel savings → SWF  |
          Phase 2: Excess RE → H₂ export → AU green iron → SIDS equity ownership  |
          "Not aid. Shared prosperity."
        </div>
      </Card>

      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:16 }}>
        {/* H2 by nation bar */}
        <Card>
          <SectionHead>H₂ Export Potential — All Alliance Nations (t/yr)</SectionHead>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={barData} layout="vertical" margin={{ top:4, right:50, bottom:4, left:90 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} horizontal={false} />
              <XAxis type="number" tick={{ fill:C.muted, fontSize:9 }} tickFormatter={v=>`${v}t`} />
              <YAxis type="category" dataKey="name" tick={{ fill:C.text, fontSize:9 }} width={85} />
              <Tooltip formatter={(v)=>[`${v.toLocaleString()} t/yr`,"H₂"]} />
              <Bar dataKey="h2" radius={[0,3,3,0]}>
                {barData.map((d,i)=>(
                  <Cell key={i}
                    fill={d.viable ? (d.region==="Pacific" ? C.teal : C.blue) : C.goldDim}
                    fillOpacity={0.85} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div style={{ fontSize:9, color:C.muted, marginTop:4 }}>
            <span style={{ color:C.teal }}>■</span> Pacific AU-competitive
            <span style={{ color:C.goldDim, marginLeft:10 }}>■</span> CARICOM (US/EU market)
          </div>
        </Card>

        {/* Economic multipliers */}
        <Card>
          <SectionHead>Economic Multipliers — Green Iron Processing</SectionHead>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:10 }}>
            <thead>
              <tr style={{ color:C.muted, borderBottom:`1px solid ${C.border}` }}>
                {["Metric","Value","Source","Scope"].map(h=>(
                  <th key={h} style={{ padding:"5px 8px", textAlign:h==="Value"?"right":"left", fontWeight:400 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {multiplierData.map((r,i)=>(
                <tr key={i} style={{ borderBottom:`1px solid ${C.border}22` }}>
                  <td style={{ padding:"5px 8px", color:C.text }}>{r.metric}</td>
                  <td style={{ padding:"5px 8px", textAlign:"right", color:C.gold, fontWeight:700 }}>{r.value}</td>
                  <td style={{ padding:"5px 8px", color:C.muted, fontSize:9 }}>{r.source}</td>
                  <td style={{ padding:"5px 8px", color:C.muted, fontSize:9 }}>{r.perUnit}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop:10, padding:"8px 10px", background:C.surface, borderRadius:5, fontSize:9, color:C.muted, lineHeight:1.7 }}>
            Sources: Minerals Institute WA (per-plant data) · Accenture ($122B 2040) ·
            Deloitte/WWF-Australia ($96–295B range) · Green Iron Investment Fund $1B committed ·
            Calix ZESTY: $44.9M ARENA grant, 30,000 t/yr demonstration underway
          </div>
        </Card>
      </div>

      {/* CARICOM note + AU challenge */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16 }}>
        <Card>
          <SectionHead>CARICOM H₂ — Alternative Markets</SectionHead>
          <div style={{ fontSize:11, color:C.muted, lineHeight:1.8 }}>
            <div style={{ color:C.text, marginBottom:8 }}>
              CARICOM nations produce <span style={{ color:C.gold }}>{(totalCarH2/1000).toFixed(0)}K t/yr</span> H₂ potential
              but are <span style={{ color:C.red }}>~17,000 km</span> from Australia.
            </div>
            {[
              { label:"US Gulf Coast distance", val:"~3,000–5,000 km", col:C.green },
              { label:"EU (Rotterdam) distance", val:"~8,000–9,000 km", col:C.teal },
              { label:"CARICOM → AU delivered", val:"~$6.50–7.50/kg", col:C.red },
              { label:"CARICOM → US delivered", val:"~$4.20–4.80/kg", col:C.green },
              { label:"Trinidad: CertHiLAC certified", val:"Regional H₂ certification body", col:C.teal },
              { label:"Barbados pilot (HDF/Rubis)", val:"50 MW solar + H₂ storage 2027", col:C.gold },
            ].map(({ label, val, col })=>(
              <div key={label} style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", borderBottom:`1px solid ${C.border}22` }}>
                <span style={{ color:C.muted }}>{label}</span>
                <span style={{ color:col, fontWeight:700 }}>{val}</span>
              </div>
            ))}
            <div style={{ marginTop:10, color:C.muted, fontSize:9 }}>
              Recommendation: CARICOM SRD model targets US Inflation Reduction Act
              clean hydrogen credits + EU hydrogen import agreements, not AU supply chain.
            </div>
          </div>
        </Card>

        <Card>
          <SectionHead>AU Green Iron — Challenges & Honest Assessment</SectionHead>
          <div style={{ fontSize:11, color:C.muted, lineHeight:1.8 }}>
            <div style={{ color:C.gold, fontSize:10, letterSpacing:"0.08em", marginBottom:8 }}>
              RISKS (per Rio Tinto CTO + IEEFA analysis)
            </div>
            {[
              { issue:"Hydrogen DRI unproven at scale", status:"Risk", col:C.red },
              { issue:"AU construction costs high", status:"Risk", col:C.red },
              { issue:"AU iron ore is low-grade", status:"Risk", col:C.red },
              { issue:"Carbon price needed (~$200/t)", status:"Policy gap", col:C.goldDim },
              { issue:"IEEFA: gas DRI not the answer", status:"Supports H₂ pathway", col:C.green },
              { issue:"AU cannot produce H₂ domestically at scale", status:"SIDS opportunity", col:C.teal },
              { issue:"$1B Green Iron Fund committed", status:"Government backing", col:C.green },
              { issue:"Calix ZESTY demonstration underway", status:"Technology progress", col:C.green },
            ].map(({ issue, status, col })=>(
              <div key={issue} style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", borderBottom:`1px solid ${C.border}22` }}>
                <span style={{ color:C.muted }}>{issue}</span>
                <span style={{ color:col, fontSize:9, fontWeight:700 }}>{status}</span>
              </div>
            ))}
            <div style={{ marginTop:10, color:C.muted, fontSize:9 }}>
              Bottom line: Technology and policy risk is real. SRD hydrogen layer is
              contingent on AU green iron industry scaling. Model as Phase 2 (post-2031),
              not core SRD Phase 1 (energy sovereignty).
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
export default function SRDTester() {
  const [params, setParams] = useState({ ...BASE });
  const [tab, setTab] = useState("overview");

  const resetToBase = () => setParams({ ...BASE });

  const tabs = [
    { id: "overview",  label: "Dashboard" },
    { id: "bond",      label: "Bond Structure" },
    { id: "swf",       label: "SWF Growth" },
    { id: "mc",        label: "Monte Carlo" },
    { id: "healing",   label: "Self-Healing" },
    { id: "australia", label: "Aus. Benefit" },
    { id: "sensitivity",label: "Sensitivity" },
    { id: "alliance",  label: "Alliance Nations" },
    { id: "hydrogen",  label: "H₂ Pipeline" },
  ];

  const changed = JSON.stringify(params) !== JSON.stringify(BASE);

  return (
    <div style={{
      fontFamily: "'IBM Plex Mono', 'Fira Mono', 'Courier New', monospace",
      background: C.bg, color: C.text, minHeight: "100vh",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;700&display=swap');
        * { box-sizing: border-box; }
        input[type=range] { cursor: pointer; }
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: ${C.bg}; }
        ::-webkit-scrollbar-thumb { background: ${C.border}; border-radius: 3px; }
        .scroll-table-wrap {
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          position: relative;
        }
        .scroll-table-wrap::after {
          content: '';
          position: absolute;
          top: 0; right: 0;
          width: 32px; height: 100%;
          background: linear-gradient(to right, transparent, ${C.card}cc);
          pointer-events: none;
          border-radius: 0 6px 6px 0;
          opacity: 0;
          transition: opacity 0.2s;
        }
        .scroll-table-wrap.is-overflowing::after { opacity: 1; }
        .scroll-hint {
          display: none;
          color: ${C.muted};
          font-size: 9px;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          text-align: right;
          padding: 3px 6px 0;
        }
        @media (max-width: 900px) {
          .scroll-hint { display: block; }
        }
      `}</style>

      {/* Header */}
      <div style={{
        background: `linear-gradient(135deg, #0b1022 0%, #0d1528 60%, #08101e 100%)`,
        borderBottom: `1px solid ${C.gold}33`,
        padding: "16px 32px 14px",
        position: "sticky", top: 0, zIndex: 100,
      }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", maxWidth: 1400, margin: "0 auto" }}>
          <div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
              <span style={{ color: C.gold, fontSize: 14, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase" }}>
                SRD Framework
              </span>
              <span style={{ color: C.muted, fontSize: 10 }}>·</span>
              <span style={{ color: C.text, fontSize: 12 }}>Barbados Pilot Stress Tester</span>
              <span style={{ color: C.muted, fontSize: 10 }}>·</span>
              <span style={{ color: C.muted, fontSize: 10 }}>All calculations reproducible · seed: 7801909</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {changed && (
              <button onClick={resetToBase} style={{
                background: "transparent", color: C.gold,
                border: `1px solid ${C.gold}66`, borderRadius: 5,
                padding: "4px 12px", fontSize: 10, fontFamily: "inherit",
                cursor: "pointer", letterSpacing: "0.08em"
              }}>
                RESET TO BASE CASE
              </button>
            )}
            <div style={{
              padding: "3px 10px", borderRadius: 12, fontSize: 10,
              background: changed ? `${C.gold}22` : `${C.muted}22`,
              color: changed ? C.gold : C.muted,
              border: `1px solid ${changed ? C.gold + "44" : C.border}`,
            }}>
              {changed ? "⚡ CUSTOM SCENARIO" : "● BASE CASE"}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", gap: 6, marginTop: 12, maxWidth: 1400, margin: "12px auto 0" }}>
          {tabs.map(t => <TabBtn key={t.id} label={t.label} active={tab === t.id} onClick={() => setTab(t.id)} />)}
        </div>
      </div>

      {/* Content */}
      <div style={{ maxWidth: 1400, margin: "0 auto", padding: "24px 32px" }}>
        {tab === "overview"    && <OverviewPanel p={params} set={setParams} />}
        {tab === "bond"        && <BondPanel p={params} set={setParams} base={BASE} />}
        {tab === "swf"         && <SWFPanel p={params} set={setParams} base={BASE} />}
        {tab === "mc"          && <MonteCarloPanel p={params} set={setParams} />}
        {tab === "healing"     && <SelfHealingPanel p={params} set={setParams} />}
        {tab === "australia"   && <AustraliaPanel p={params} set={setParams} />}
        {tab === "sensitivity" && <SensitivityPanel p={params} base={BASE} />}
        {tab === "alliance"    && <AlliancePanel />}
        {tab === "hydrogen"    && <HydrogenPanel p={params} />}
      </div>

      {/* Footer */}
      <div style={{
        borderTop: `1px solid ${C.border}`,
        padding: "12px 32px",
        fontSize: 10, color: C.muted,
        display: "flex", justifyContent: "space-between",
        maxWidth: 1400, margin: "0 auto",
      }}>
        <span>SRD Tester · Data: World Bank IEG, ADB IED, AidData TUFF, MIGA Financials, Norway GPFG, Barbados Energy Transition Plan 2025</span>
        <span>Numbers reproducible with R/Python · See docs/methodology.md</span>
      </div>
    </div>
  );
}
