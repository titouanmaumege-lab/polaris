// Reviews de période (mois, trimestre, année). Logique pure.
// Clés : mensuel "YYYY-MM", trimestriel "YYYY-Qn" (n = 1..4), annuel "YYYY".
// Stockage : dans lp_monthly_reviews (déjà synchronisé), avec level + periodKey.
// Les reviews mensuelles gardent monthKey pour rester lues par l'ancien code et l'API.
import { pad, lastDayOfMonth, MONTH_FR, computeCloture } from "./date.js";

export const REVIEW_LEVELS = ["mensuel", "trimestriel", "annuel"];
export const REVIEW_NAME = { mensuel: "mensuelle", trimestriel: "trimestrielle", annuel: "annuelle" };
// Niveaux au-dessus d'une review : ceux dont on vérifie l'alignement.
export const ALIGN_LEVELS = {
  mensuel: ["lt", "annuel", "trimestriel"],
  trimestriel: ["lt", "annuel"],
  annuel: ["lt"],
};

export const keyOfDate = (level, ds) => {
  const y = Number(ds.slice(0, 4)), m = Number(ds.slice(5, 7));
  if (level === "mensuel") return `${y}-${pad(m)}`;
  if (level === "trimestriel") return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
  return `${y}`;
};

const parse = key => {
  const y = Number(key.slice(0, 4));
  if (/^\d{4}-Q\d$/.test(key)) return { y, q: Number(key.slice(6)) };
  if (/^\d{4}-\d{2}$/.test(key)) return { y, m: Number(key.slice(5, 7)) };
  return { y };
};

export const lastDayOf = (level, key) => {
  const p = parse(key);
  if (level === "mensuel") return lastDayOfMonth(p.y, p.m - 1);
  if (level === "trimestriel") return lastDayOfMonth(p.y, p.q * 3 - 1);
  return `${p.y}-12-31`;
};

export const firstDayOf = (level, key) => {
  const p = parse(key);
  if (level === "mensuel") return `${p.y}-${pad(p.m)}-01`;
  if (level === "trimestriel") return `${p.y}-${pad(p.q * 3 - 2)}-01`;
  return `${p.y}-01-01`;
};

export const shiftKey = (level, key, dir) => {
  const p = parse(key);
  if (level === "mensuel") { const d = new Date(p.y, p.m - 1 + dir, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
  if (level === "trimestriel") { const i = p.y * 4 + (p.q - 1) + dir; return `${Math.floor(i / 4)}-Q${(i % 4) + 1}`; }
  return `${p.y + dir}`;
};

export const periodLabel = (level, key) => {
  const p = parse(key);
  if (level === "mensuel") return `${MONTH_FR[p.m - 1]} ${p.y}`;
  if (level === "trimestriel") return `T${p.q} ${p.y}`;
  return `${p.y}`;
};

// Période au format des objectifs (pour créer ceux de la période suivante).
export const periodeOf = (level, key) => {
  const p = parse(key);
  if (level === "mensuel") return { type: "month", year: p.y, month: p.m - 1 };
  if (level === "trimestriel") return { type: "quarter", year: p.y, quarter: p.q - 1 };
  return { type: "year", year: p.y };
};

// Clé de période d'un objectif : sa période, sinon sa date de clôture.
export const goalKey = (o, level) => {
  const per = o?.periode;
  if (level === "mensuel" && per?.type === "month") return `${per.year}-${pad(per.month + 1)}`;
  if (level === "trimestriel" && per?.type === "quarter") return `${per.year}-Q${per.quarter + 1}`;
  if (level === "annuel" && per?.type === "year") return `${per.year}`;
  const d = o?.dateCloture || computeCloture(per);
  return d ? keyOfDate(level, d) : null;
};

export const goalsOfPeriod = (goals, level, key) => (goals?.[level] || []).filter(o => goalKey(o, level) === key);

// Reviews qui tombent ce jour-là (dernier jour du mois / trimestre / année).
export const reviewsOn = ds => {
  const y = Number(ds.slice(0, 4)), m = Number(ds.slice(5, 7));
  if (ds !== lastDayOfMonth(y, m - 1)) return [];
  const out = [{ level: "mensuel", key: keyOfDate("mensuel", ds) }];
  if (m % 3 === 0) out.push({ level: "trimestriel", key: keyOfDate("trimestriel", ds) });
  if (m === 12) out.push({ level: "annuel", key: `${y}` });
  return out;
};

export const findReview = (all, level, key) => (all || []).find(r =>
  level === "mensuel"
    ? r.monthKey === key && (!r.level || r.level === "mensuel")
    : r.level === level && r.periodKey === key);

// Jours de la période jusqu'à aujourd'hui (stats d'habitudes en direct).
export const daysOf = (level, key, today) => {
  const out = [];
  const end = lastDayOf(level, key);
  const d = new Date(firstDayOf(level, key) + "T12:00:00");
  for (;;) {
    const ds = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (ds > end || ds > today) break;
    out.push(ds);
    d.setDate(d.getDate() + 1);
  }
  return out;
};
