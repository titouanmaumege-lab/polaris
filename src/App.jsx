import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import FinancesModule from "./components/finances/FinancesModule";
import { LegalFooter } from "./components/legal/LegalPages";
import { hasHealthConsent, onConsentChange, setHealthConsent } from "./state/consent";
import { exportAllData, deleteAccount } from "./state/account";
import { supabase, syncToSupabase } from "./supabase";
import { pullApiOps, listApiKeys, createApiKey, revokeApiKey } from "./state/apiAccess";
import PolarisLogo from "./PolarisLogo";
import { PlanDuJour, BilanPlan, slotsOf } from "./components/timebox/PlanDuJour";
import {
  pad, todayStr, weekDates, weekStart, weekEnd, isWeekLocked, isReviewLocked,
  DAY_LABELS, MONTH_FR, MONTHS_FR, QUARTERS_FR, monthDates, fmtDate,
  periodeTypeForLevel, lastDayOfMonth, computeCloture, periodeLabel, defaultPeriode,
  fmtMin, fmtHM, formatElapsed,
} from "./utils/date";
import { uid } from "./utils/id";
import { calculateNextOccurrence, toggleDoneIn, applyOps } from "./utils/todoOps";
import { applyGoalOps } from "./utils/goalOps";
import { REVIEW_LEVELS, REVIEW_NAME, ALIGN_LEVELS, keyOfDate, lastDayOf, firstDayOf, shiftKey, periodLabel, periodeOf, goalKey, goalsOfPeriod, reviewsOn, findReview, daysOf } from "./utils/periodReview";
import { runningGoals, isGoalRunning, todoGoalId } from "./utils/goalLinks";
import { clamp, pct, krPct, KR_BONUS_MAX, krsProgress } from "./utils/math";
import { getLS, setLS, setSyncContext } from "./utils/storage";
import {
  habitValidated, habitsPctOn, habitsAllDoneDays, habitsPctByHabit,
  sessionsOn, workMinutes, minutesBy, monthDaysLocal, monthOkrs, mondaysOfMonth, okrMonthKey,
} from "./utils/reviewStats";
import {
  cumulTotal, startDay, habitUnit,
  heatmapData, heatmapWeeks, rollingRateSeries, rate28WithDelta, weakestWeekday, topLinks,
} from "./utils/cumul";
import { P, applyPerso } from "./state/perso";
import { PictoPicker, pictoOf } from "./components/timebox/pictos";
import {
  C, GRAD, GLOW, GLOW_SM, TR, SPACES, STATUTS, OBJ_STATUSES, OBJ_CLOSED,
  isObjClosed, isObjAchieved, STATUS_MIGRATE, normObjStatus,
  LEVELS, LEVEL_PARENT, LEVEL_CHILD, STATUS_OPTIONS_BASE,
  WP_EFFICIENCE, WP_TYPE_C, DJ_ENERGY, DJ_FOCUS, DJ_STRESS, DJ_HAPPY, ITEM_COLORS,
} from "./ui/tokens";
import {
  CircularProgress, Pill, StatusPill, SpacePill, ProgressBar, Select, Input, Btn, Card,
  PageHeader, cycleHabitStatus, HabitToggle,
} from "./ui/primitives";
// Helpers date/semaine/mois/période/format → src/utils/date.js
// Helpers numériques + progression OKR → src/utils/math.js
function useElapsedTimer(startTime) {
  const [elapsed, setElapsed] = useState(startTime ? Date.now() - startTime : 0);
  useEffect(() => {
    if (!startTime) { setElapsed(0); return; }
    setElapsed(Date.now() - startTime);
    const id = setInterval(() => setElapsed(Date.now() - startTime), 1000);
    return () => clearInterval(id);
  }, [startTime]);
  return elapsed;
}
function useElapsedWithPause(session) {
  const [elapsed, setElapsed] = useState(0);
  const startTime = session?.startTime;
  const pausedAt  = session?.pausedAt ?? null;
  const totalPausedMs = session?.totalPausedMs ?? 0;
  useEffect(() => {
    if (!startTime) { setElapsed(0); return; }
    const calc = () => Math.max(0, (pausedAt || Date.now()) - startTime - totalPausedMs);
    setElapsed(calc());
    if (pausedAt) return;
    const id = setInterval(() => setElapsed(calc()), 1000);
    return () => clearInterval(id);
  }, [startTime, pausedAt, totalPausedMs]);
  return elapsed;
}
const LS_SESSION_KEY = 'LE_PLAN_ACTIVE_SESSION';
// Consentement bien-être (art. 9 RGPD) — lecture réactive pour l'UI.
function useHealthConsent() {
  const [, force] = useState(0);
  useEffect(() => onConsentChange(() => force(x => x + 1)), []);
  return hasHealthConsent();
}
// Affiché à la place des jauges bien-être tant que le consentement art. 9 n'est pas donné.
function HealthConsentPrompt() {
  const [busy, setBusy] = useState(false);
  const grant = async () => {
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) await setHealthConsent(user.id, true);
    } catch (e) { console.error(e); }
    setBusy(false);
  };
  return (
    <div style={{ padding: "16px 18px", background: C.surface2, border: `1px dashed ${C.borderMid}`, borderRadius: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 6 }}>Suivi bien-être désactivé</div>
      <p style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, margin: "0 0 12px" }}>
        Les jauges énergie, focus, stress et bonheur sont des <b style={{ color: C.text }}>données de bien-être</b> (données
        de santé au sens de l'art. 9 RGPD). Elles nécessitent ton consentement explicite, retirable à tout moment
        dans « Le Poste ». <a href="/confidentialite" target="_blank" rel="noreferrer" style={{ color: C.accent }}>En savoir plus</a>
      </p>
      <button onClick={grant} disabled={busy} style={{
        padding: "9px 16px", borderRadius: 10, border: "none", background: GRAD, color: "#fff",
        fontSize: 12.5, fontWeight: 700, fontFamily: "inherit", cursor: busy ? "wait" : "pointer", opacity: busy ? 0.6 : 1,
      }}>{busy ? "Activation…" : "J'active le suivi bien-être (je consens)"}</button>
    </div>
  );
}
// Store personnalisation (P + applyPerso) → src/state/perso.js
function getISOWeekId(date = new Date()) {
  const d = new Date(date); d.setHours(0,0,0,0);
  d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
  const week1 = new Date(d.getFullYear(), 0, 4);
  const weekNum = 1 + Math.round(((d.getTime() - week1.getTime()) / 86400000 - 3 + (week1.getDay() + 6) % 7) / 7);
  return `${d.getFullYear()}-W${String(weekNum).padStart(2,'0')}`;
}
function getNextWeekId(weekId) {
  const [y,w]=weekId.split('-W').map(Number);
  const jan4=new Date(y,0,4);
  const startOfW1=new Date(jan4);
  startOfW1.setDate(jan4.getDate()-(jan4.getDay()+6)%7);
  const ms=startOfW1.getTime()+(w-1)*7*86400000+7*86400000;
  return getISOWeekId(new Date(ms));
}
// habitValidated → src/utils/reviewStats.js
// cycleHabitStatus, HabitToggle → src/ui/primitives.jsx

// ─────────────────────────────────────────────────────────────────────────────
// DESIGN
// ─────────────────────────────────────────────────────────────────────────────
// Tokens design (C, GRAD, GLOW, GLOW_SM, TR) → src/ui/tokens.js

// SPACES, STATUTS, OBJ_STATUSES, OBJ_CLOSED, isObjClosed/isObjAchieved,
// STATUS_MIGRATE, normObjStatus → src/ui/tokens.js

// ─────────────────────────────────────────────────────────────────────────────
// DATA
// ─────────────────────────────────────────────────────────────────────────────
const NOTION_GOALS = {
  lt: [
    { id: "n_lt1", titre: "Bâtir une esthétique inspirante et des capacités impressionnantes", statut: "En cours", spaces: ["Sport & Santé"], krs: [] },
    { id: "n_lt2", titre: "Construire ma réalité grâce à une liberté financière", statut: "En cours", spaces: ["Business"], krs: [] },
    { id: "n_lt3", titre: "Un des meilleurs PP de France", statut: "En cours", spaces: ["Etudes et Pro"], krs: [] },
  ],
  annuel: [
    { id: "n_a1", titre: "Prêt pour l'été avec shape et cardio de fou", statut: "En cours", spaces: ["Sport & Santé"], krs: [] },
    { id: "n_a2", titre: "Avoir construit les 2èmes fondations de mon Business", statut: "En cours", spaces: ["Business"], krs: [] },
    { id: "n_a3", titre: "Etre prêt à intégrer un projet club (structure amateur reconnue)", statut: "En cours", spaces: ["Etudes et Pro"], krs: [] },
  ],
  trimestriel: [
    { id: "n_t1", titre: "Sécuriser mes emplois (PP + Coach)", statut: "On-track", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_t2", titre: "Valider le Master", statut: "On-track", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_t3", titre: "Le prime avant juillet", statut: "On-track", spaces: ["Sport & Santé"], krs: [] },
    { id: "n_t4", titre: "Créer et diffuser l'offre Pré-Saison Football", statut: "On-track", spaces: ["Business"], krs: [] },
  ],
  mensuel: [
    { id: "n_m1", titre: "2 rendus + Stats mémoire finies", statut: "On-track", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m2", titre: "Décision géographique + prospection clubs lancée", statut: "On-track", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m3", titre: "20 pages mémoire rédigées", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m4", titre: "Matières du Master validées à 100%", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m5", titre: "Logement post-22 juin trouvé", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m6", titre: "Réponse positive d'un club", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m7", titre: "Club rémunéré signé et confirmé", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m8", titre: "Déménagement organisé et logistique réglée", statut: "Dans les blocs", spaces: ["Etudes et Pro"], krs: [] },
    { id: "n_m9", titre: "Premier client joueur payant", statut: "Dans les blocs", spaces: ["Business"], krs: [] },
    { id: "n_m10", titre: "Acquisition de 3 joueurs individuel lancée", statut: "Dans les blocs", spaces: ["Business"], krs: [] },
  ],
  hebdo: [
    { id: "n_h1", titre: "Prog Max et Harris", statut: "On track", spaces: [], krs: [], avec: "Solo" },
    { id: "n_h2", titre: "Décision Géographique - Prospection", statut: "On track", spaces: [], krs: [], avec: "Solo" },
    { id: "n_h3", titre: "Finir Prog Annuelle + Etude de cas L.MARIN", statut: "On track", spaces: [], krs: [], avec: "Solo" },
    { id: "n_h4", titre: "4 salles - 2 courses - Surplus moyen entre 5 et 10%", statut: "On track", spaces: [], krs: [], avec: "Solo" },
  ],
};
(function seedGoals() {
  const stored = getLS("lp_goals", null);
  const hasLT = stored && Array.isArray(stored.lt) && stored.lt.length > 0;
  if (!stored || !hasLT) setLS("lp_goals", NOTION_GOALS);
})();

// LEVELS, LEVEL_PARENT, LEVEL_CHILD, STATUS_OPTIONS_BASE → src/ui/tokens.js

// WP_EFFICIENCE, WP_TYPE_C → src/ui/tokens.js ; WP_TYPES/WP_DOMAINES → state/perso (P)

// DJ_ENERGY/DJ_FOCUS/DJ_STRESS/DJ_HAPPY → src/ui/tokens.js ; DJ_TYPES → state/perso (P)
const DJ_EMPTY   = () => ({ morning:"",noon:"",evening:"",focus:"",stress:"",happy:"",type:"Journée classique",remark:"",win:"",loss:"",ameliorer:"",customItems:[] });
const djEntry    = raw => !raw ? DJ_EMPTY() : typeof raw === "string" ? { ...DJ_EMPTY(), reflexions: raw } : { ...DJ_EMPTY(), ...raw };
// ITEM_COLORS → src/ui/tokens.js

// ─────────────────────────────────────────────────────────────────────────────
// BOTTOM NAV
// ─────────────────────────────────────────────────────────────────────────────
const BOTTOM_NAV = [
  { id: "dashboard", icon: "🏠", label: "Home" },
  { id: "todo",      icon: "✅", label: "Todo" },
  { id: "habitudes", icon: "🔥", label: "Habits" },
  { id: "workperf",  icon: "⏱️️", label: "Work" },
  { id: "daily",     icon: "📓", label: "Daily" },
  { id: "objectifs", icon: "⭐", label: "Goals" },
  { id: "finances",  icon: "💰", label: "Finances" },
];

// Onglets épinglés en mode compact (2 à gauche, 2 à droite du hub)
const NAV_PINNED_LEFT  = ["dashboard", "todo"];
const NAV_PINNED_RIGHT = ["daily", "habitudes"];

// Icônes dessinées (trait 1.75, même famille partout) : les emojis variaient
// d'un OS à l'autre et chargeaient visuellement la barre.
const NAV_ICON_PATHS = {
  dashboard: "M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z",
  todo:      "M9 11.5l2.2 2.2L15.5 9.5M5 4.5h14a.5.5 0 0 1 .5.5v14a.5.5 0 0 1-.5.5H5a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5z",
  habitudes: "M12 20.5c3.6 0 6-2.5 6-6 0-3.2-2.2-5.4-3.6-7.2-.3 1.9-1.2 3-2.4 3.4.3-2.8-.9-5.6-3.2-7.2.2 3-1.6 4.8-2.9 6.6C5 11.5 6 20.5 12 20.5z",
  workperf:  "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 1.8M9.5 2.5h5",
  daily:     "M6 3.5h11.5a.5.5 0 0 1 .5.5v16a.5.5 0 0 1-.5.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5zM8.5 8h6M8.5 11.5h6",
  objectifs: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1z",
  finances:  "M3.5 7.5h17v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1zM3.5 7.5 6 4.5h12l2.5 3M16 13h1.5",
};
function NavIcon({ id, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={NAV_ICON_PATHS[id]} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BottomNav({ current, onNav, mobile, onPerso }) {
  const [vw, setVw] = useState(window.innerWidth);
  const [hubOpen, setHubOpen] = useState(false);
  useEffect(() => {
    const h = () => setVw(window.innerWidth);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  const compact = mobile || vw < 600; // canvas 390 simulé OU vrai téléphone
  const pos = mobile ? { left:"50%", transform:"translateX(-50%)", width:390 } : { left:0, right:0 };
  const go = id => { setHubOpen(false); onNav(id); };

  // Compact : icône au-dessus du libellé. Desktop : icône et libellé côte à côte.
  const tab = n => {
    const active = current === n.id;
    return (
      <button key={n.id} onClick={() => go(n.id)} aria-current={active ? "page" : undefined}
        className={`bnav-tab${active ? " is-active" : ""}${compact ? " is-compact" : ""}`}>
        <NavIcon id={n.id} size={compact ? 19 : 17} />
        <span>{n.label}</span>
      </button>
    );
  };

  const barSt = {
    position: "fixed", bottom: 0, zIndex: 50, ...pos,
    height: `calc(${compact ? 58 : 48}px + env(safe-area-inset-bottom))`,
    background: "rgba(11,10,22,0.92)", backdropFilter: "blur(20px)",
    borderTop: "1px solid rgba(255,255,255,0.05)",
    display: "flex", alignItems: "stretch", justifyContent: "center",
    paddingBottom: "env(safe-area-inset-bottom)",
  };

  // ── Desktop large : onglets groupés au centre, pas étirés sur toute la largeur ──
  if (!compact) return <nav style={barSt}><div className="bnav-row">{BOTTOM_NAV.map(tab)}</div></nav>;

  // ── Compact : 4 onglets + hub central ✦ (launcher plein écran) ──
  const byId = id => BOTTOM_NAV.find(n => n.id === id);
  return (
    <>
      {/* Launcher */}
      {hubOpen && (
        <div onClick={() => setHubOpen(false)} style={{ position:"fixed", inset:0, zIndex:49, background:"rgba(5,4,15,0.72)", backdropFilter:"blur(10px)" }}>
          <div className="slide-up" onClick={e=>e.stopPropagation()} style={{
            position:"absolute", bottom:58, ...(mobile ? { left:"50%", transform:"translateX(-50%)", width:390 } : { left:0, right:0 }),
            padding:"22px 18px calc(18px + env(safe-area-inset-bottom))",
            background:"rgba(13,13,26,0.97)", borderTop:`1px solid ${C.borderMid}`,
            borderRadius:"22px 22px 0 0", boxShadow:"0 -18px 60px rgba(0,0,0,0.55)",
          }}>
            <div style={{ fontSize:10, color:C.accent, textTransform:"uppercase", letterSpacing:"0.16em", fontWeight:700, marginBottom:14, textAlign:"center" }}>✦ Toutes les pages</div>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10 }}>
              {BOTTOM_NAV.map(n => {
                const active = current === n.id;
                return (
                  <div key={n.id} onClick={() => go(n.id)} style={{
                    display:"flex", flexDirection:"column", alignItems:"center", gap:6,
                    padding:"14px 4px", borderRadius:14, cursor:"pointer", userSelect:"none",
                    background: active ? C.accentBg : C.surface2,
                    border: `1px solid ${active ? C.accent : C.border}`,
                    boxShadow: active ? GLOW_SM : "none",
                  }}>
                    <NavIcon id={n.id} size={22} />
                    <span style={{ fontSize:10, fontWeight:active?700:500, color:active?C.accent:C.muted }}>{n.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* Barre 2+hub+2 */}
      <div style={barSt}>
        {NAV_PINNED_LEFT.map(id => tab(byId(id)))}
        <div onClick={() => setHubOpen(o => !o)} style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", userSelect:"none" }}>
          <div style={{
            width:42, height:42, borderRadius:"50%",
            background:GRAD, boxShadow:GLOW_SM,
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:19, color:"#fff", lineHeight:1,
            transform: hubOpen ? "rotate(180deg) scale(1.06)" : "none", transition:"transform 0.25s ease",
          }}>✦</div>
        </div>
        {NAV_PINNED_RIGHT.map(id => tab(byId(id)))}
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DASHBOARD
// ─────────────────────────────────────────────────────────────────────────────

// ── MonthCalendar ──
function MonthCalendar() {
  const {todos, getProjectsForCalendar, getMemosForDate} = useTodos();
  const now = new Date();
  const [year, setYear]   = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [showMemos, setShowMemos]     = useState(true);
  const [showWaiting, setShowWaiting] = useState(true);
  const [showProjets, setShowProjets] = useState(true);

  const today = todayStr();
  const MONTH_NAMES = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
  const DAY_LABELS  = ["L","M","M","J","V","S","D"];

  const firstDay = new Date(year, month, 1);
  const totalDays = new Date(year, month+1, 0).getDate();
  const startDow = (firstDay.getDay()+6)%7; // Mon=0

  const dateStr = d => `${year}-${pad(month+1)}-${pad(d)}`;

  const prevMonth = () => { if(month===0){setMonth(11);setYear(y=>y-1);}else setMonth(m=>m-1); };
  const nextMonth = () => { if(month===11){setMonth(0);setYear(y=>y+1);}else setMonth(m=>m+1); };
  const goToday   = () => { setYear(now.getFullYear()); setMonth(now.getMonth()); };

  const projetsThisMonth = getProjectsForCalendar(month, year);

  const projBars = projetsThisMonth.map(p => {
    const s = new Date(p.dateDebut+"T12:00:00");
    const e = new Date(p.dateFin+"T12:00:00");
    const startD = s.getFullYear()===year&&s.getMonth()===month ? s.getDate() : 1;
    const endD   = e.getFullYear()===year&&e.getMonth()===month ? e.getDate() : totalDays;
    return {...p, startD, endD};
  });

  const monthFirst = `${year}-${pad(month+1)}-01`;
  const monthLast  = `${year}-${pad(month+1)}-${pad(new Date(year,month+1,0).getDate())}`;
  const recurByDate = {};
  todos.filter(t=>t.recurrence?.enabled&&!t.done&&t.gtd!=="check").forEach(t => {
    getRecurOccurrences(t, monthFirst, monthLast).forEach(ds => {
      if (!recurByDate[ds]) recurByDate[ds] = [];
      recurByDate[ds].push(t);
    });
  });

  const cells = [];
  for(let i=0;i<startDow;i++) cells.push(null);
  for(let d=1;d<=totalDays;d++) cells.push(d);

  return (
    <div style={{background:C.surface2,borderRadius:18,border:`1px solid ${C.border}`,padding:16,marginTop:8}}>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <button onClick={prevMonth} style={{background:"none",border:"none",color:C.muted,fontSize:18,cursor:"pointer",padding:"4px 8px"}}>‹</button>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <span style={{fontSize:14,fontWeight:700,color:C.text}}>{MONTH_NAMES[month]} {year}</span>
          {(year!==now.getFullYear()||month!==now.getMonth())&&(
            <button onClick={goToday} style={{fontSize:10,color:C.accent,background:C.accentBg,border:`1px solid ${C.accent}44`,borderRadius:999,padding:"2px 8px",fontFamily:"inherit",cursor:"pointer"}}>Aujourd'hui</button>
          )}
        </div>
        <button onClick={nextMonth} style={{background:"none",border:"none",color:C.muted,fontSize:18,cursor:"pointer",padding:"4px 8px"}}>›</button>
      </div>

      {/* Filter toggles */}
      <div style={{display:"flex",gap:6,marginBottom:12,flexWrap:"wrap"}}>
        {[
          [showMemos,    setShowMemos,    "📅 Mémos",   "#6366f1"],
          [showWaiting,  setShowWaiting,  "⏳ Waiting", "#f59e0b"],
          [showProjets,  setShowProjets,  "🔴 Projets", C.red   ],
        ].map(([on,set,label,c])=>(
          <button key={label} onClick={()=>set(v=>!v)} style={{padding:"4px 10px",borderRadius:999,border:`1px solid ${on?c:C.border}`,background:on?c+"22":"transparent",color:on?c:C.muted,fontSize:11,fontFamily:"inherit",cursor:"pointer"}}>{label}</button>
        ))}
      </div>

      {/* Day-of-week header */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",marginBottom:4}}>
        {DAY_LABELS.map((d,i)=>(
          <div key={i} style={{textAlign:"center",fontSize:10,color:C.faint,padding:"2px 0"}}>{d}</div>
        ))}
      </div>

      {/* Grid */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2}}>
        {cells.map((d,i)=>{
          if(!d) return <div key={`e${i}`}/>;
          const ds = dateStr(d);
          const isToday = ds===today;
          const memos    = showMemos   ? getMemosForDate(ds) : [];
          const waiting  = showWaiting ? todos.filter(t=>t.gtd==="waiting"&&t.dateAssignee===ds&&!t.done&&!t.recurrence?.enabled) : [];
          const myProjets= showProjets ? projBars.filter(p=>p.startD<=d&&p.endD>=d) : [];
          const recurHere = recurByDate[ds] || [];
          const hasItems = memos.length||waiting.length||myProjets.length||recurHere.length;

          return (
            <div key={ds} style={{minHeight:36,borderRadius:8,padding:"3px 2px",background:isToday?"rgba(139,92,246,0.15)":hasItems?"rgba(255,255,255,0.03)":"transparent",border:isToday?`1px solid ${C.accent}55`:"1px solid transparent",position:"relative",textAlign:"center"}}>
              <div style={{fontSize:11,fontWeight:isToday?700:400,color:isToday?C.accent:C.muted,marginBottom:2}}>{d}</div>
              {myProjets.map(p=>{
                const sc=SPHERES[p.sphere]?.c||C.accent;
                return <div key={p.id} style={{fontSize:8,background:sc+"33",color:sc,borderRadius:3,padding:"1px 3px",marginBottom:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{p.name}</div>;
              })}
              {memos.map(m=>(
                <div key={m.id} style={{fontSize:8,background:"#6366f133",color:"#6366f1",borderRadius:3,padding:"1px 3px",marginBottom:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>📝</div>
              ))}
              {waiting.map(w=>(
                <div key={w.id} style={{fontSize:8,background:"#f59e0b33",color:"#f59e0b",borderRadius:3,padding:"1px 3px",marginBottom:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>⏳</div>
              ))}
              {recurHere.map(r=>(
                <div key={r.id+ds} style={{fontSize:8,background:"rgba(139,92,246,0.2)",color:C.accent,borderRadius:3,padding:"1px 3px",marginBottom:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>🔄</div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Helpers dates ISO (YYYY-MM-DD) pour drag & drop calendrier
const addDaysISO = (ds, n) => {
  const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
};
const diffDaysISO = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 86400000);

function WeeklyCalendar() {
  const { todos, addTodo, updateTodo, deleteTodo, toggleDone, toggleSousTache } = useTodos();
  const today = todayStr();
  const [offset, setOffset] = useState(0);
  // Téléphone (≤ 760 px) : une journée à la fois au lieu du plateau 7 colonnes.
  const [isPhone, setIsPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 760px)");
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [selIdx, setSelIdx] = useState(() => (new Date().getDay() + 6) % 7);
  const [checkOpen, setCheckOpen] = useState(false);
  const [rz, setRz] = useState(null); // étirement en cours : { id, kind: "start"|"end", ds }
  const swipeRef = useRef(null);
  const [editId, setEditId] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [addDate, setAddDate] = useState(null);
  const [addType, setAddType] = useState(null);
  const [toast, setToast] = useState(null); // { id, name }
  const [listSheet, setListSheet] = useState(null); // { title, items }
  const [periodReview, setPeriodReview] = useState(null); // { level, key }
  const [boardMeasureRef, boardW] = useBoxWidth();
  const toastTimer = useRef(null);
  // DnD : payload dans un ref (dataTransfer illisible pendant dragover)
  const dragRef = useRef(null); // { kind:'move'|'resize-start'|'resize-end', id, originDay }
  const boardRef = useRef(null);
  const [, boardSize] = useBoxSize(boardRef);
  // Hauteurs mesurées dans le DOM (0 = pas encore rendu → constante de repli)
  const [calMetrics, setCalMetrics] = useState({ head: 0, clot: 0, recur: 0, line: 0, card: 0, hint: 0, lane: 0 });
  const [dragOverDay, setDragOverDay] = useState(null);
  const [overCheck, setOverCheck] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Projets dont les sous-tâches sont dépliées (repliées par défaut)
  const [openSubs, setOpenSubs] = useState(() => new Set());
  const toggleOpenSubs = id => setOpenSubs(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const editItem = editId ? todos.find(t => t.id === editId) : null;
  const closeModal = () => { setEditId(null); setEditMode(false); };
  const toggleSub = (todoId, stId) => {
    const tt = todos.find(x => x.id === todoId); if (!tt) return;
    updateTodo(todoId, { sousTaches: (tt.sousTaches || []).map(s => s.id === stId ? { ...s, done: !s.done } : s) });
  };
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  const markDone = it => {
    toggleDone(it.id);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: it.id, name: it.name });
    toastTimer.current = setTimeout(() => setToast(null), 10000);
  };
  const undoDone = () => {
    if (!toast) return;
    toggleDone(toast.id);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
  };

  const now = new Date();
  const dow = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() - dow + offset * 7);

  const days7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    return d.toISOString().split("T")[0];
  });
  const weekStart = days7[0], weekEnd = days7[6];

  const DAY_SHORT = ["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"];

  // ── Clôtures OKR de la semaine (depuis lp_goals) — DA spéciale combinée
  // Dates locales (évite le décalage UTC de toISOString utilisé par days7)
  const _pad2 = n => String(n).padStart(2, "0");
  const days7Local = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return `${d.getFullYear()}-${_pad2(d.getMonth() + 1)}-${_pad2(d.getDate())}`; });
  const _goals = getLS("lp_goals", {});
  const closuresByCol = {};
  ["annuel","trimestriel","mensuel"].forEach(lvl => {
    (_goals[lvl] || []).forEach(o => {
      if (o.archived) return;
      const date = o.dateCloture || computeCloture(o.periode);
      if (!date) return;
      const ci = days7Local.indexOf(date);
      if (ci < 0) return;
      if (!closuresByCol[ci]) closuresByCol[ci] = { levels: new Set(), items: [] };
      closuresByCol[ci].levels.add(lvl);
      closuresByCol[ci].items.push(o);
    });
  });
  // Reviews automatiques : dernier jour du mois / trimestre / année, même sans OKR.
  days7Local.forEach((ds, ci) => {
    const rv = reviewsOn(ds);
    if (!rv.length) return;
    if (!closuresByCol[ci]) closuresByCol[ci] = { levels: new Set(), items: [] };
    closuresByCol[ci].reviews = rv;
    rv.forEach(r => closuresByCol[ci].levels.add(r.level));
  });
  const closureCols = Object.keys(closuresByCol).map(Number);
  const CLOTURE_DA = {
    annee:     { ic:"🏁", label:"CLÔTURE ANNÉE",     sub:"Année · Trimestre · Mois", grad:"linear-gradient(100deg,#FBBF24,#F472B6,#A855F7)", c:"#FBBF24" },
    trimestre: { ic:"🎯", label:"CLÔTURE TRIMESTRE", sub:"Trimestre · Mois",          grad:"linear-gradient(100deg,#A855F7,#10b981)",         c:"#A855F7" },
    mois:      { ic:"🗻", label:"CLÔTURE MOIS",       sub:"Objectif mensuel",          grad:"linear-gradient(100deg,#F59E0B,#F97316)",         c:"#F59E0B" },
  };
  const closureKind = lv => lv.has("annuel") ? "annee" : lv.has("trimestriel") ? "trimestre" : "mois";

  // Couleur = celle de l'objectif du mois (mêmes couleurs que l'arbre de Home), gris sinon.
  const goalColor = Object.fromEntries(buildCap(_goals, todos, today).cols.map(c => [c.m.id, c.color]));
  const colorOf = it => goalColor[todoGoalId(it)] || HM_GREY;

  // ── Rubans multi-jours : toute tâche datée (dateDebut→dateFin) qui chevauche la semaine
  // (projets + tâches étendues par drag ; ISO YYYY-MM-DD → comparaison lexicographique sûre)
  const spanItems = todos
    .filter(it => it.gtd !== "check" && !it.recurrence?.enabled && it.dateDebut && it.dateFin && !it.done)
    .map(it => rz && rz.id === it.id ? (rz.kind === "end" ? { ...it, dateFin:rz.ds } : { ...it, dateDebut:rz.ds }) : it)
    .filter(it => it.dateFin >= weekStart && it.dateDebut <= weekEnd)
    .map(it => {
      let startCol = days7.findIndex(ds => ds >= it.dateDebut);   // 0-based, premier jour visible couvert
      if (startCol < 0) startCol = 0;
      let endCol = -1;
      for (let i = 6; i >= 0; i--) { if (days7[i] <= it.dateFin) { endCol = i; break; } }
      return {
        it, startCol, endCol,
        continuesLeft:  it.dateDebut < weekStart,
        continuesRight: it.dateFin   > weekEnd,
      };
    })
    .filter(s => s.endCol >= s.startCol)
    .sort((a, b) => a.startCol - b.startCol || b.endCol - a.endCol);

  // packing greedy en lanes (pas de chevauchement horizontal sur une même lane)
  const lanes = [];
  spanItems.forEach(s => {
    let lane = lanes.findIndex(rows => rows.every(r => s.endCol < r.startCol || s.startCol > r.endCol));
    if (lane < 0) { lanes.push([]); lane = lanes.length - 1; }
    lanes[lane].push(s);
    s.lane = lane;
  });
  // Au-delà de 3 lanes on n'empile plus : le reste part dans un chip « +N projets ».
  const visibleSpans = spanItems.filter(s => s.lane < 3);
  const hiddenSpans  = spanItems.filter(s => s.lane >= 3);
  const visibleLanes = Math.min(lanes.length, 3);

  // ── Tâches simples par jour : daté (dateAssignee) sans span + récurrences.
  // Exclut check tasks (panneau de gauche) et tâches étendues (rubans).
  const dayTasks = Object.fromEntries(days7.map(ds => [ds, []]));
  todos.forEach(it => {
    if (it.done || it.gtd === "projet" || it.gtd === "check" || it.recurrence?.enabled || (it.dateDebut && it.dateFin)) return;
    if (it.dateAssignee && dayTasks[it.dateAssignee] !== undefined) dayTasks[it.dateAssignee].push(it);
  });

  // ── Check tasks (panneau de gauche, à cocher) — les récurrentes ont leur propre bandeau
  const checkTasks = todos.filter(t => t.gtd === "check" && !t.done && !t.blockOf && !t.recurrence?.enabled)
    .sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));

  // ── Récurrentes : une série = la tâche ouverte (prochaine occurrence) + l'historique des occurrences faites
  // (cocher une occurrence clôt la tâche et en crée la suivante, cf. toggleDoneIn : l'historique garde la date du jour fait).
  const recurDoneBy = {};
  todos.forEach(t => { if (t.done && t.recurrence?.enabled && t.dateAssignee) (recurDoneBy[t.name] = recurDoneBy[t.name] || new Set()).add(t.dateAssignee); });
  const recurRank = { day: 0, week: 1, month: 2, year: 3 };
  const recurSeries = [];
  const recurSeen = new Set();
  todos.filter(t => t.recurrence?.enabled && !t.done && t.dateAssignee).forEach(a => {
    if (recurSeen.has(a.name)) return;
    recurSeen.add(a.name);
    recurSeries.push({ a, occ: new Set(getRecurOccurrences(a, weekStart, weekEnd)), done: recurDoneBy[a.name] || new Set() });
  });
  recurSeries.sort((x, y) => (recurRank[x.a.recurrence.unit] - recurRank[y.a.recurrence.unit]) || x.a.name.localeCompare(y.a.name, "fr"));
  const recurDueNow = recurSeries.filter(sr => sr.a.dateAssignee <= today).length;
  const recurCadence = r => {
    const n = r.interval || 1;
    if (r.unit === "day")   return n === 1 ? "Chaque jour" : `Tous les ${n} jours`;
    if (r.unit === "week")  return (n === 1 ? "Chaque semaine" : `Toutes les ${n} sem.`) + (r.dayOfWeek !== undefined ? ` · ${REC_DAYS_FULL[r.dayOfWeek]}` : "");
    if (r.unit === "month") return n === 1 ? "Chaque mois" : `Tous les ${n} mois`;
    return n === 1 ? "Chaque an" : `Tous les ${n} ans`;
  };
  const RECUR_C = "#8B5CF6", RECUR_C2 = "#22D3EE";
  // Occurrences par jour : faite (historique) ou prévue (à partir de la prochaine occurrence)
  const recurByDay = Object.fromEntries(days7.map(ds => [ds, recurSeries.filter(sr => sr.done.has(ds) || sr.occ.has(ds))]));
  const recurAny = days7.some(ds => recurByDay[ds].length > 0);

  // ── Drag & drop ───────────────────────────────────────────────
  const startDrag = (e, payload) => {
    dragRef.current = payload;
    setDragging(true);
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", payload.id); } catch {}
  };
  const endDrag = () => { dragRef.current = null; setDragging(false); setDragOverDay(null); setOverCheck(false); };
  // Colonne (0-6) sous le curseur — pour connaître le jour saisi sur un ruban
  const colFromEvent = e => {
    const el = boardRef.current; if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(6, Math.floor((e.clientX - r.left) / (r.width / 7))));
  };

  // Étirer / raccourcir un projet en tirant sa poignée : la date s'accroche au jour sous le pointeur,
  // la barre suit en direct, la date n'est écrite qu'au relâchement. Souris et tactile (pas de HTML5 drag).
  const startResize = (e, it, kind) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const bar = e.currentTarget.closest(".cal-ribbon");
    if (bar) bar.draggable = false;               // sinon le navigateur lance le déplacement de la barre
    const startDs = it.dateDebut, endDs = it.dateFin;
    const orig = kind === "end" ? endDs : startDs;
    let cur = orig;
    const move = ev => {
      let ds = days7[colFromEvent(ev)];
      if (kind === "end" && ds < startDs) ds = startDs;     // au moins 1 jour
      if (kind === "start" && ds > endDs) ds = endDs;
      if (ds !== cur) { cur = ds; setRz({ id: it.id, kind, ds }); }
    };
    const finish = commit => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      document.body.style.userSelect = "";
      if (bar) bar.draggable = true;
      setRz(null);
      if (commit && cur !== orig) updateTodo(it.id, kind === "end" ? { dateFin:cur } : { dateDebut:cur });
    };
    const up = () => finish(true), cancel = () => finish(false);
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    setRz({ id: it.id, kind, ds: cur });
  };

  const dropOnDay = ds => {
    const d = dragRef.current; if (!d) return;
    const it = todos.find(t => t.id === d.id); if (!it) return;
    const hasSpan = !!(it.dateDebut && it.dateFin);

    if (d.kind === "move") {
      if (it.recurrence?.enabled) {
        // Récurrente : décale l'ancre de la série du même delta que l'occurrence déplacée
        const delta = diffDaysISO(ds, d.originDay);
        if (delta !== 0 && it.dateAssignee) updateTodo(it.id, { dateAssignee: addDaysISO(it.dateAssignee, delta) });
      } else if (hasSpan) {
        const delta = diffDaysISO(ds, d.originDay);
        if (delta !== 0) updateTodo(it.id, { dateDebut: addDaysISO(it.dateDebut, delta), dateFin: addDaysISO(it.dateFin, delta) });
      } else {
        updateTodo(it.id, { dateAssignee: ds });
      }
    } else if (d.kind === "resize-end") {
      const start = hasSpan ? it.dateDebut : (it.dateAssignee || d.originDay);
      if (ds === start && it.gtd !== "projet") {
        // Réduit à un seul jour → redevient une simple tâche
        updateTodo(it.id, { dateDebut: undefined, dateFin: undefined, dateAssignee: start });
      } else if (ds < start) {
        updateTodo(it.id, { dateDebut: ds, dateFin: start });
      } else {
        updateTodo(it.id, { dateDebut: start, dateFin: ds });
      }
    } else if (d.kind === "resize-start") {
      const end = it.dateFin || d.originDay;
      if (ds === end && it.gtd !== "projet") {
        updateTodo(it.id, { dateDebut: undefined, dateFin: undefined, dateAssignee: end });
      } else if (ds > end) {
        updateTodo(it.id, { dateDebut: end, dateFin: ds });
      } else {
        updateTodo(it.id, { dateDebut: ds, dateFin: end });
      }
    }
    endDrag();
  };

  const dropOnCheck = () => {
    const d = dragRef.current; if (!d) return;
    const it = todos.find(t => t.id === d.id); if (!it) return;
    updateTodo(it.id, { gtd: "check", dateDebut: undefined, dateFin: undefined });
    endDrag();
  };

  const wkLabel = offset === 0 ? "Cette semaine"
    : offset === 1 ? "Semaine prochaine"
    : offset === -1 ? "Semaine précédente"
    : (() => {
        const end = new Date(monday); end.setDate(monday.getDate() + 6);
        return `${monday.toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} – ${end.toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}`;
      })();

  const NavBtn = ({ dir }) => (
    <button onClick={() => setOffset(o => o + dir)} className="tap44" aria-label={dir < 0 ? "Semaine précédente" : "Semaine suivante"} style={{
      background:"transparent", border:`1px solid var(--c-border)`, borderRadius:9,
      color:"var(--c-muted)", fontSize:16, cursor:"pointer", width:34, height:34, fontFamily:"inherit", lineHeight:1,
    }}>{dir < 0 ? "‹" : "›"}</button>
  );

  // ── Trois bandes : Mémos en haut, Projets au centre, Waiting en bas ───────
  const PROJ_GRAD = "linear-gradient(90deg, #7c3aed, #4f46e5)";
  const CYAN      = "#22D3EE";
  const AMBER     = "#F59E0B";
  const RED       = "#ef4444";

  const daysTo    = d => diffDaysISO(d, today);
  const daysSince = iso => { const d = (iso || "").slice(0, 10); return d ? Math.max(0, diffDaysISO(today, d)) : 0; };

  // Cible tactile 44 px obtenue par pseudo-élément (.cal-hit::after) :
  // des marges négatives faisaient déborder la coche hors de la colonne.
  const CheckDot = ({ onDone, color, size = 17, label }) => (
    <span className="cal-hit" role="button" tabIndex={0}
      aria-label={label ? `Marquer fait : ${label}` : "Marquer fait"}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onDone(); } }}
      onClick={e => { e.stopPropagation(); onDone(); }} title="Marquer fait"
      style={{ width:size, height:size, borderRadius:"50%", border:`1.5px solid ${color}`,
        color, fontSize:9, lineHeight:1 }}>✓</span>
  );

  // ── Projet : barre pleine, progression, prochaine action, sous-tâches ─────
  const ProjectBar = ({ s }) => {
    const it = s.it;
    const { continuesLeft: cl, continuesRight: cr } = s;
    const subs = it.sousTaches || [];
    const done = subs.filter(x => x.done).length;
    const pct  = subs.length ? Math.round(done / subs.length * 100) : 0;
    const next = subs.find(x => !x.done);
    const late = it.dateFin && it.dateFin < today && !it.done;
    const dLeft = it.dateFin ? daysTo(it.dateFin) : null;
    const open  = subs.length > 0 && openSubs.has(it.id);
    const pc    = colorOf(it);   // couleur de la sphère (violet par défaut)

    // Largeur réelle de la barre : le nom doit rester lisible même sur un
    // projet d'une seule journée, donc c'est le reste qui disparaît.
    const span = s.endCol - s.startCol + 1;
    const barPx = s.px ?? (boardW ? (boardW / 7) * span - 6 : 200);
    const mid   = barPx >= 190;

    const deadline = !it.dateFin || cr ? null
      : late ? `Retard ${Math.abs(dLeft)} j` : dLeft === 0 ? "Aujourd'hui" : `J-${dLeft}`;
    // Une phrase à gauche, l'échéance à droite : la chaîne jointe par points
    // médians était un tic de mise en page, pas une information.
    const lead = mid && next ? `Ensuite ${next.name}`
      : subs.length ? `${subs.length - done} sur ${subs.length} à faire`
      : null;

    const Grip = ({ kind, edgeSide }) => (
      <span onPointerDown={e => startResize(e, it, kind)} onClick={e => e.stopPropagation()}
        title={kind === "end" ? "Tirer pour étirer ou raccourcir la fin" : "Tirer pour étirer ou raccourcir le début"}
        className="cal-drag-handle"
        style={{ position:"absolute", top:0, bottom:0, [edgeSide]:0, width:18, zIndex:2, opacity:0.85, cursor:"ew-resize", touchAction:"none",
          display:"flex", alignItems:"center", justifyContent:"center" }}>
        <span style={{ width:3, height:14, borderRadius:2, background:"rgba(255,255,255,0.7)" }} />
      </span>
    );

    return (
      <div className="cal-ribbon" draggable
        onDragStart={e => startDrag(e, { kind:"move", id: it.id, originDay: days7[colFromEvent(e)] })}
        onDragEnd={endDrag}
        onClick={() => setEditId(it.id)}
        title={`${it.name}${deadline ? " — " + deadline : ""}`}
        style={{
          gridColumn: `${s.startCol + 1} / ${s.endCol + 2}`, gridRow: s.lane + 1,
          position:"relative", overflow:"hidden", minWidth:0,
          display:"flex", flexDirection:"column", justifyContent:"center", gap:2,
          margin:"0 4px", padding:"7px 8px 9px", minHeight:38, boxSizing:"border-box",
          fontFamily:"inherit", cursor:"grab", textAlign:"left", color:"#f4f2ff",
          background:`linear-gradient(90deg, ${pc}33, ${pc}14), #120f22`,
          border:`1px solid ${late ? RED : pc + "8c"}`,
          borderLeftWidth: cl ? 0 : 1, borderRightWidth: cr ? 0 : 1,
          borderTopLeftRadius: cl ? 0 : 10, borderBottomLeftRadius: cl ? 0 : 10,
          borderTopRightRadius: cr ? 0 : 10, borderBottomRightRadius: cr ? 0 : 10,
          boxShadow: late ? `0 0 12px ${RED}44` : `0 0 14px ${pc}22`,
        }}>
        {/* Progression : fine jauge en bas de la barre */}
        {subs.length > 0 && (
          <span aria-hidden="true" style={{ position:"absolute", left:0, right:0, bottom:0, height:2, background:"rgba(255,255,255,0.06)", pointerEvents:"none" }}>
            <span style={{ display:"block", height:"100%", width:`${pct}%`, background:pc, boxShadow:`0 0 6px ${pc}` }} />
          </span>
        )}
        {!cl && !isPhone && <Grip kind="start" edgeSide="left" />}
        {!cr && !isPhone && <Grip kind="end" edgeSide="right" />}

        {/* Ligne 1 — le nom, et lui seul, plus la coche */}
        <span style={{ position:"relative", display:"flex", alignItems:"center", gap: mid ? 8 : 5, minWidth:0, paddingLeft: cl || isPhone || !mid ? 4 : 16, paddingRight: cr || isPhone || !mid ? 2 : 16 }}>
          {cl && <span style={{ fontSize:10, opacity:0.75 }}>‹</span>}
          <span style={{ width:7, height:7, borderRadius:"50%", flexShrink:0, background:pc, boxShadow:`0 0 6px ${pc}` }} />
          <span style={mid
            ? { flex:1, minWidth:0, fontSize:12.5, fontWeight:600, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }
            : { flex:1, minWidth:0, fontSize:11.5, fontWeight:600, lineHeight:1.2, overflow:"hidden", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical", wordBreak:"break-word" }}>{it.name}</span>
          {deadline && !lead && mid && (
            <span style={{ flexShrink:0, fontSize:10.5, fontVariantNumeric:"tabular-nums", fontWeight: late ? 700 : 500, color: late ? "#FFB4B4" : "rgba(244,242,255,0.7)" }}>{deadline}</span>
          )}
          {subs.length > 0 && (
            <span role="button" tabIndex={0}
              aria-expanded={open} aria-label={open ? "Replier les sous-tâches" : "Déplier les sous-tâches"} className="tap44"
              title={open ? "Replier les sous-tâches" : "Voir les sous-tâches"}
              onClick={e => { e.stopPropagation(); toggleOpenSubs(it.id); }}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); toggleOpenSubs(it.id); } }}
              style={{ flexShrink:0, display:"inline-flex", alignItems:"center", gap:3, cursor:"pointer", padding:"4px 2px",
                fontSize:10, fontWeight:600, color:"rgba(255,255,255,0.8)", fontVariantNumeric:"tabular-nums" }}>
              {mid && <span>{done}/{subs.length}</span>}
              <span aria-hidden="true" style={{ display:"inline-block", fontSize:9, transition:"transform .15s",
                transform: open ? "rotate(90deg)" : "none" }}>▸</span>
            </span>
          )}
          <CheckDot onDone={() => markDone(it)} color={pc} size={16} label={it.name} />
        </span>

        {/* Ligne 2 — la prochaine action à gauche, l'échéance à droite */}
        {lead && (
          <span style={{ position:"relative", display:"flex", alignItems:"baseline", gap:10, minWidth:0,
            paddingLeft: cl || isPhone ? 21 : 31, paddingRight: cr || isPhone ? 6 : 16, fontSize:10.5,
            color: late ? "#FFD4D4" : "rgba(244,242,255,0.62)" }}>
            <span style={{ flex:1, minWidth:0, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{lead}</span>
            {deadline && (
              <span style={{ flexShrink:0, fontVariantNumeric:"tabular-nums", fontWeight: late ? 700 : 500 }}>{deadline}</span>
            )}
          </span>
        )}

        {/* Sous-tâches repliées par défaut, dépliables via le chevron */}
        {open && (
          <span style={{ position:"relative", display:"flex", flexDirection:"column", gap:1, marginTop:3, paddingLeft: cl ? 6 : 4 }}>
            {subs.map(st => (
              <span key={st.id} onClick={e => { e.stopPropagation(); toggleSub(it.id, st.id); }}
                title={st.name}
                style={{ display:"flex", alignItems:"center", gap:6, minWidth:0, cursor:"pointer",
                  minHeight:18, borderRadius:4, opacity: st.done ? 0.65 : 1 }}>
                <span style={{ flexShrink:0, width:9, height:9, borderRadius:"50%", boxSizing:"border-box",
                  border:"1.5px solid rgba(255,255,255,0.85)", background: st.done ? "rgba(255,255,255,0.85)" : "transparent" }} />
                <span style={{ flex:1, minWidth:0, fontSize:10.5, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis",
                  textDecoration: st.done ? "line-through" : "none" }}>{st.name}</span>
              </span>
            ))}
          </span>
        )}
      </div>
    );
  };

  // ── Waiting For : en bas, émoji personne, relance visible ────────────────
  const WaitingCard = ({ it, day }) => {
    const age = daysSince(it.createdAt);
    const urge = age >= 5;
    return (
      <div className="cal-chip-wrap" draggable
        onDragStart={e => { e.stopPropagation(); startDrag(e, { kind:"move", id: it.id, originDay: day }); }}
        onDragEnd={endDrag}
        onClick={e => { e.stopPropagation(); setEditId(it.id); }}
        title={`En attente${it.waitingFor ? " de " + it.waitingFor : ""} — ${it.name}`}
        style={{
          display:"flex", alignItems:"center", gap:6, width:"100%", boxSizing:"border-box",
          minHeight:40, padding:"4px 6px 4px 7px", borderRadius:9,
          background:"#120f22", border:`1px dashed ${CYAN}77`,
          cursor:"grab", fontFamily:"inherit", minWidth:0,
        }}>
        <span aria-hidden="true" style={{ fontSize:12, flexShrink:0 }}>👤</span>
        <span style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column" }}>
          <span style={{ fontSize:11, fontWeight:600, color:"var(--c-text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{it.name}</span>
          {it.waitingFor && (
            <span style={{ fontSize:9.5, color:CYAN, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{it.waitingFor}</span>
          )}
        </span>
        <span style={{ flexShrink:0, fontSize:9, fontWeight:800, fontVariantNumeric:"tabular-nums",
          color: urge ? "#0d0700" : CYAN, background: urge ? AMBER : `${CYAN}22`,
          border:`1px solid ${urge ? AMBER : CYAN + "55"}`, borderRadius:999, padding:"1px 5px" }}>J+{age}</span>
        <CheckDot onDone={() => markDone(it)} color={CYAN} size={15} label={it.name} />
      </div>
    );
  };

  // ── Mémo / tâche simple : ligne fine, puce colorée, aucun badge ──────────
  const ItemLine = ({ it, day }) => {
    const col = colorOf(it);
    return (
      <div className="cal-chip-wrap" draggable
        onDragStart={e => { e.stopPropagation(); startDrag(e, { kind:"move", id: it.id, originDay: day }); }}
        onDragEnd={endDrag}
        onClick={e => { e.stopPropagation(); setEditId(it.id); }}
        title={it.name}
        style={{
          display:"flex", alignItems:"center", gap:7, width:"100%", boxSizing:"border-box",
          minHeight:28, padding:"2px 3px 2px 6px", borderRadius:7,
          background:"transparent", cursor:"grab", fontFamily:"inherit", minWidth:0,
        }}>
        <span style={{ width:6, height:6, borderRadius:"50%", background:col, boxShadow:`0 0 5px ${col}`, flexShrink:0 }} />
        <span style={{ flex:1, minWidth:0, fontSize:11.5, color:"var(--c-text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{it.name}</span>
        {it.recurrence?.enabled && <span aria-hidden="true" style={{ fontSize:9, flexShrink:0, opacity:0.75 }}>🔄</span>}
        <CheckDot onDone={() => markDone(it)} color={col} size={15} label={it.name} />
      </div>
    );
  };

  // ── Récurrente : pastille violet/cyan, 🔄, contour pointillé tant que pas faite
  const RecurChip = ({ sr, ds }) => {
    const { a, occ, done } = sr;
    const isDone = done.has(ds);
    const actionable = !isDone && occ.has(ds) && ds === a.dateAssignee && ds <= today;
    const missed = !isDone && occ.has(ds) && ds < today;
    const col = missed ? RED : RECUR_C2;
    return (
      <div className="cal-chip-wrap" onClick={e => { e.stopPropagation(); setEditId(a.id); }}
        title={`${a.name} — ${recurCadence(a.recurrence)}`}
        style={{
          display:"flex", alignItems:"center", gap:5, width:"100%", boxSizing:"border-box", minHeight:26, minWidth:0,
          padding:"2px 4px 2px 7px", borderRadius:999, cursor:"pointer", fontFamily:"inherit",
          background: (isDone ? `linear-gradient(90deg, ${RECUR_C}4d, ${RECUR_C2}38)` : `linear-gradient(90deg, ${RECUR_C}29, ${RECUR_C2}12)`) + ', #120f22',
          border: isDone ? `1px solid ${RECUR_C}` : `1px dashed ${missed ? RED + "99" : RECUR_C + "99"}`,
          opacity: isDone ? 0.72 : 1,
        }}>
        <span aria-hidden="true" style={{ fontSize:9, flexShrink:0 }}>🔄</span>
        <span style={{ flex:1, minWidth:0, fontSize:11, fontWeight:600, color:"var(--c-text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", textDecoration: isDone ? "line-through" : "none" }}>{a.name}</span>
        {isDone
          ? <span style={{ flexShrink:0, width:15, height:15, borderRadius:"50%", display:"inline-flex", alignItems:"center", justifyContent:"center", fontSize:9, color:"#fff", background:`linear-gradient(135deg, ${RECUR_C}, ${RECUR_C2})` }}>✓</span>
          : actionable
            ? <CheckDot onDone={() => toggleDone(a.id)} color={col} size={15} label={a.name} />
            : <span aria-hidden="true" style={{ flexShrink:0, width:13, height:13, borderRadius:"50%", boxSizing:"border-box", border:`1.5px dashed ${col}88` }} />}
      </div>
    );
  };

  // Mémos + tâches simples en haut, Waiting en bas.
  const bucketsOf = ds => {
    const items = dayTasks[ds] || [];
    return {
      top:  items.filter(x => x.gtd !== "waiting"),
      wait: items.filter(x => x.gtd === "waiting"),
    };
  };
  // ── Nombre de lignes affichables, calculé sur la place réelle du plateau ──
  // Même valeur pour les 7 jours (alignement de la grille). Au-delà : chip « +N ».
  const BAND_GAP = 6;
  const needTop  = Math.max(0, ...days7.map(ds => bucketsOf(ds).top.length));
  const needWait = Math.max(0, ...days7.map(ds => bucketsOf(ds).wait.length));
  let maxTop = 4, maxWait = 2;   // repli tant que le plateau n'est pas mesuré
  if (boardSize.h > 0) {
    const m = calMetrics;
    const lineH = (m.line || 28) + BAND_GAP;
    const cardH = (m.card || 40) + BAND_GAP;
    const topOver  = 10 + (m.hint || 17);   // padding de cellule + repère « + »
    const waitOver = 13;                    // padding haut 5 + bas 8
    // Projets : garder ~2 lanes visibles (ou le min-height de .cal-projects)
    const laneH = (m.lane || 40) + BAND_GAP;
    const projMin = Math.max(56, Math.min(visibleLanes, 2) * laneH + 8) + (hiddenSpans.length ? 26 : 0);
    const avail = boardSize.h - (m.head || 48) - m.clot - m.recur - projMin;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    // Waiting ne doit pas affamer la bande du haut : on lui garde jusqu'à 4 lignes.
    const topKeep = Math.max(2, Math.min(needTop, 4));
    maxWait = clamp(Math.floor((avail - topOver - topKeep * lineH - waitOver) / cardH), 1, 6);
    const waitRows = Math.min(needWait, maxWait);
    const waitH = waitOver + waitRows * cardH;
    maxTop = clamp(Math.floor((avail - waitH - topOver) / lineH), 2, 12);
  }
  // Tout tient → tout afficher ; sinon max − 1 lignes + le chip.
  const fitList = (list, max) => list.length <= max
    ? { shown: list, rest: 0 }
    : { shown: list.slice(0, max - 1), rest: list.length - (max - 1) };

  const MoreChip = ({ n, onClick }) => (
    <button onClick={e => { e.stopPropagation(); onClick(); }}
      style={{ alignSelf:"flex-start", padding:"1px 7px", borderRadius:999, cursor:"pointer", fontFamily:"inherit",
        fontSize:10, fontWeight:700, color:"var(--c-muted)",
        background:"rgba(255,255,255,0.06)", border:"1px solid var(--c-border)" }}>+{n}</button>
  );
  // Handlers de dépôt partagés par les trois bandes.
  const dayDrop = ds => ({
    onClick: () => setAddDate(ds),
    onDragOver: e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDragOverDay(ds); } },
    onDragLeave: () => setDragOverDay(d => d === ds ? null : d),
    onDrop: e => { e.preventDefault(); dropOnDay(ds); },
  });
  // Carte de clôture OKR d'une colonne (plateau semaine et vue jour).
  const closureCard = ci => {
    const cell = closuresByCol[ci];
    const da = CLOTURE_DA[closureKind(cell.levels)];
    return (
      <div onClick={e => e.stopPropagation()} style={{ cursor: "default",
        position:"relative", overflow:"hidden", borderRadius:14, padding:"12px 12px 11px", minHeight:92,
        display:"flex", flexDirection:"column", justifyContent:"center",
        background:`linear-gradient(${da.c}22, ${da.c}22), #120f22`, border:`1px solid ${da.c}77`, boxShadow:`0 0 14px ${da.c}2e`,
      }}>
        <div style={{ position:"absolute", top:0, left:0, right:0, height:5, background:da.grad }} />
        <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:5 }}>
          <span style={{ fontSize:24, lineHeight:1, filter:`drop-shadow(0 0 7px ${da.c}cc)` }}>{da.ic}</span>
          <span style={{ fontSize:12, fontWeight:900, letterSpacing:"0.03em", color:da.c, lineHeight:1.1 }}>{da.label}</span>
        </div>
        <div style={{ fontSize:10, color:"var(--c-muted)", lineHeight:1.2 }}>{da.sub}</div>
        {cell.items.length > 0 && <div style={{ fontSize:10, fontWeight:700, color:da.c, marginTop:3 }}>{cell.items.length} OKR{cell.items.length>1?"s":""}</div>}
        {(cell.reviews || []).length > 0 && (
          <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginTop:6 }}>
            {cell.reviews.map(r => (
              <button key={r.level} onClick={e => { e.stopPropagation(); setPeriodReview(r); }} title={`Faire la review ${REVIEW_NAME[r.level]}`}
                style={{ fontSize:10.5, fontWeight:800, padding:"4px 9px", borderRadius:999, border:`1px solid ${da.c}88`, background:`${da.c}22`, color:"#fff", cursor:"pointer", fontFamily:"inherit" }}>
                🧭 {r.level === "mensuel" ? "Mois" : r.level === "trimestriel" ? "Trimestre" : "Année"}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  // ── Téléphone : une journée à la fois ────────────────────────────────────
  const selDs = days7[selIdx];
  const stepDay = dir => {
    const n = selIdx + dir;
    if (n < 0) { setOffset(o => o - 1); setSelIdx(6); }
    else if (n > 6) { setOffset(o => o + 1); setSelIdx(0); }
    else setSelIdx(n);
  };
  const spansOn = ci => spanItems.filter(s => s.startCol <= ci && s.endCol >= ci);
  const dayLoaded = ci => (recurByDay[days7[ci]] || []).length > 0 || (dayTasks[days7[ci]] || []).length > 0 || spansOn(ci).length > 0 || !!closuresByCol[ci];
  const onSwipeStart = e => { const t = e.touches[0]; swipeRef.current = { x: t.clientX, y: t.clientY }; };
  const onSwipeEnd = e => {
    const s = swipeRef.current; swipeRef.current = null; if (!s) return;
    const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepDay(dx < 0 ? 1 : -1);
  };
  const DayArrow = ({ dir }) => (
    <button onClick={() => stepDay(dir)} aria-label={dir < 0 ? "Jour précédent" : "Jour suivant"}
      className="cal-day-arrow">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={dir < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
      </svg>
    </button>
  );
  const phoneDay = () => {
    const { top, wait } = bucketsOf(selDs);
    const spans = spansOn(selIdx);
    const isToday = selDs === today;
    return (
      <div className="cal-day">
        {/* Bandeau des 7 jours, point sur les jours chargés */}
        <div className="cal-day-strip" role="tablist" aria-label="Jours de la semaine">
          {days7.map((ds, i) => {
            const on = i === selIdx, td = ds === today;
            return (
              <button key={ds} role="tab" aria-selected={on} onClick={() => setSelIdx(i)}
                className={`cal-day-pill${on ? " is-on" : ""}${td ? " is-today" : ""}`}>
                <span className="cal-day-pill-dn">{DAY_SHORT[i]}</span>
                <span className="cal-day-pill-n">{new Date(ds + "T12:00:00").getDate()}</span>
                <span className="cal-day-pill-dot" style={{ opacity: dayLoaded(i) ? 1 : 0 }} />
              </button>
            );
          })}
        </div>

        <div className="cal-day-head">
          <DayArrow dir={-1} />
          <span className="cal-day-title">{isToday ? "Aujourd'hui" : fmtDate(selDs)}</span>
          <DayArrow dir={1} />
        </div>

        <div className="cal-day-body" onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
          {recurByDay[selDs].length > 0 && (
            <div className="cal-day-sec">
              <div className="cal-day-label" style={{ color:RECUR_C }}>Récurrentes</div>
              {recurByDay[selDs].map(sr => <RecurChip key={sr.a.id} sr={sr} ds={selDs} />)}
            </div>
          )}

          {closuresByCol[selIdx] && <div className="cal-day-sec">{closureCard(selIdx)}</div>}

          {top.length > 0 && (
            <div className="cal-day-sec">
              {top.map((it, k) => <ItemLine key={it.id + "_" + k} it={it} day={selDs} />)}
            </div>
          )}

          {spans.length > 0 && (
            <div className="cal-day-sec cal-day-proj">
              {spans.map((s, i) => (
                <ProjectBar key={s.it.id} s={{ ...s, startCol: 0, endCol: 0, lane: i, px: 320,
                  continuesLeft: s.it.dateDebut < selDs, continuesRight: s.it.dateFin > selDs }} />
              ))}
            </div>
          )}

          {wait.length > 0 && (
            <div className="cal-day-sec">
              <div className="cal-day-label">En attente</div>
              {wait.map((it, k) => <WaitingCard key={it.id + "_" + k} it={it} day={selDs} />)}
            </div>
          )}

          {top.length + spans.length + wait.length + recurByDay[selDs].length === 0 && !closuresByCol[selIdx] && (
            <div className="cal-day-empty">Rien de prévu ce jour-là.</div>
          )}

          <button className="cal-day-add-btn" onClick={() => setAddDate(selDs)}>+ Ajouter une tâche ce jour</button>
        </div>
      </div>
    );
  };

  // Mesure après rendu : setState seulement si une hauteur change (pas de boucle).
  useLayoutEffect(() => {
    const b = boardRef.current;
    if (!b) return;
    const hOf = sel => { const el = b.querySelector(sel); return el ? el.offsetHeight : 0; };
    const next = {
      head: hOf(".cal-head"),
      clot: hOf(".cal-clotures"),
      recur: hOf(".cal-band-recur"),
      line: hOf(".cal-band-top .cal-chip-wrap"),
      card: hOf(".cal-band-wait .cal-chip-wrap"),
      hint: hOf(".cal-band-top .cal-add-hint"),
      lane: Math.max(0, ...Array.from(b.querySelectorAll(".cal-ribbon"), el => el.offsetHeight)),
    };
    // Lignes/cartes/rubans : on garde la dernière mesure tant qu'aucun n'est rendu.
    const STICKY = ["line", "card", "hint", "lane"];
    setCalMetrics(prev => {
      const merged = { ...prev };
      Object.keys(next).forEach(k => { if (!STICKY.includes(k) || next[k]) merged[k] = next[k]; });
      return Object.keys(merged).every(k => merged[k] === prev[k]) ? prev : merged;
    });
  });

  return (
    <>
      <div className="cal-root">
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
          <span style={{ fontSize:12.5, color:"var(--c-muted)", fontWeight:600 }}>{wkLabel}</span>
          <span style={{ flex:1, height:1, background:"var(--c-border)", margin:"0 14px" }} />
          <div style={{ display:"flex", gap:8 }}><NavBtn dir={-1} /><NavBtn dir={1} /></div>
        </div>

        <div className="cal-layout">
          {/* Panneau Check Tasks — à cocher, drop target */}
          <div
            className={`check-panel${overCheck && dragging ? " drag-over" : ""}`}
            onDragOver={e => { if (dragRef.current) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOverCheck(true); } }}
            onDragLeave={() => setOverCheck(false)}
            onDrop={e => { e.preventDefault(); dropOnCheck(); }}
          >
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
              {isPhone ? (
                <button onClick={() => setCheckOpen(o => !o)} aria-expanded={checkOpen} className="check-panel-toggle">
                  ✓ Check Tasks
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                    style={{ transform: checkOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }}><path d="M6 9l6 6 6-6" /></svg>
                </button>
              ) : (
                <span style={{ fontSize:10, color:"#34D399", fontWeight:800, textTransform:"uppercase", letterSpacing:"0.14em" }}>✓ Check Tasks</span>
              )}
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:11, color:"var(--c-muted)", fontVariantNumeric:"tabular-nums" }}>{checkTasks.length}</span>
                <button onClick={() => { setAddType("check"); setAddDate(today); }} title="Nouvelle check task" aria-label="Nouvelle check task" className="tap44"
                  style={{ width:22, height:22, borderRadius:7, cursor:"pointer", fontFamily:"inherit", fontSize:13, lineHeight:1,
                    display:"inline-flex", alignItems:"center", justifyContent:"center",
                    background:"rgba(52,211,153,0.14)", border:"1px solid rgba(52,211,153,0.4)", color:"#34D399" }}>+</button>
              </div>
            </div>
            {(!isPhone || checkOpen) && <div className="check-panel-list">
              {checkTasks.map(it => {
                const col = colorOf(it);
                return (
                  <div key={it.id} onClick={() => setEditId(it.id)} title={it.name} style={{
                    display:"flex", alignItems:"center", gap:9, padding:"8px 9px", borderRadius:10,
                    cursor:"pointer", background:"var(--c-surface-3, rgba(255,255,255,0.03))",
                    border:`1px solid ${col}33`,
                  }}>
                    <span onClick={e => { e.stopPropagation(); markDone(it); }} title="Cocher"
                      style={{ flexShrink:0, width:17, height:17, borderRadius:"50%", display:"inline-flex", alignItems:"center", justifyContent:"center",
                        border:`1.5px solid #34D399`, color:"#34D399", fontSize:9, lineHeight:1, cursor:"pointer" }} />
                    <span style={{ flex:1, minWidth:0, fontSize:12.5, fontWeight:600, color:"var(--c-text)", lineHeight:1.3,
                      overflow:"hidden", textOverflow:"ellipsis", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical" }}>{it.name}</span>
                    {it.recurrence?.enabled && <span style={{ fontSize:10, flexShrink:0 }}>🔄</span>}
                    <span style={{ width:6, height:6, borderRadius:"50%", background:col, boxShadow:`0 0 5px ${col}`, flexShrink:0 }} />
                  </div>
                );
              })}
              {checkTasks.length === 0 && (
                <div style={{ fontSize:11.5, color:"var(--c-faint)", lineHeight:1.5, padding:"8px 4px" }}>
                  Aucune check task.<br />Glisse une tâche du calendrier ici, ou crée-en une avec +.
                </div>
              )}
            </div>}
          </div>

          {isPhone ? phoneDay() : (
          <div className="cal-board-wrap" ref={boardMeasureRef}>
          <div className="cal-board" ref={boardRef}>
            {/* Grille des jours en fond : traits continus sur toute la hauteur,
                colonne du jour accentuée, y compris derrière les barres projets. */}
            <div className="cal-colbg" aria-hidden="true">
              {days7.map(ds => (
                <div key={ds} className={ds === today ? "is-today" : ""} />
              ))}
            </div>

            {/* En-tête jours */}
            <div className="cal-head">
              {days7.map((ds, i) => {
                const isToday = ds === today;
                const dn = new Date(ds + "T12:00:00").getDate();
                return (
                  <div key={ds} className="cal-head-cell">
                    <span style={{ fontSize:10, color:"var(--c-faint)", textTransform:"uppercase", letterSpacing:"0.06em", fontWeight:700 }}>{DAY_SHORT[i]}</span>
                    <span style={{
                      width:28, height:28, borderRadius:"50%",
                      display:"inline-flex", alignItems:"center", justifyContent:"center",
                      fontFamily:"var(--font-display)", fontSize:14, fontWeight:isToday?700:600,
                      lineHeight:1, fontVariantNumeric:"tabular-nums",
                      background:isToday?"#b066ff":"transparent",
                      color:isToday?"#fff":"var(--c-text)",
                      boxShadow:"none",
                    }}>{dn}</span>
                  </div>
                );
              })}
            </div>

            {/* Bande Récurrentes — tout en haut, sous les jours, visuel violet/cyan */}
            {recurAny && (
              <div className="cal-band cal-band-recur">
                {days7.map(ds => {
                  const { shown, rest } = fitList(recurByDay[ds], 5);
                  return (
                    <div key={ds} className="cal-band-cell" style={{ gap:4, paddingTop:6, paddingBottom:6 }}>
                      {shown.map(sr => <RecurChip key={sr.a.id} sr={sr} ds={ds} />)}
                      {rest > 0 && <MoreChip n={rest} onClick={() => setListSheet({ title: fmtDate(ds), items: recurByDay[ds].map(x => x.a) })} />}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Lane clôtures OKR */}
            {closureCols.length > 0 && (
              <div className="cal-clotures">
                {closureCols.map(ci => (
                  <div key={ci} style={{ gridColumn: `${ci + 1} / ${ci + 2}`, margin: "0 3px" }}>{closureCard(ci)}</div>
                ))}
              </div>
            )}

            {/* Bande 1 — Mémos et tâches simples, juste sous les jours */}
            <div className="cal-band cal-band-top">
              {days7.map(ds => {
                const { top } = bucketsOf(ds);
                const { shown, rest } = fitList(top, maxTop);
                return (
                  <div key={ds} className={`cal-band-cell cal-day-add${dragOverDay === ds && dragging ? " drag-over" : ""}`}
                    title="Ajouter une tâche ce jour" {...dayDrop(ds)}>
                    {shown.map((it, k) => <ItemLine key={it.id + "_" + k} it={it} day={ds} />)}
                    {rest > 0 && <MoreChip n={rest} onClick={() => setListSheet({ title: fmtDate(ds), items: top })} />}
                    <span className="cal-add-hint" style={{ fontSize:11, color:"var(--c-faint)", textAlign:"center" }}>+</span>
                  </div>
                );
              })}
            </div>

            {/* Bande 2 — Projets, au centre, avec leurs sous-tâches */}
            <div className="cal-projects">
              <div className="cal-projdrop">
                {days7.map(ds => (
                  <div key={ds} className={dragOverDay === ds && dragging ? "drag-over" : ""} {...dayDrop(ds)} />
                ))}
              </div>
              {visibleLanes > 0 && (
                <div className="cal-ribbons" style={{ gridTemplateRows:`repeat(${visibleLanes}, min-content)` }}>
                  {visibleSpans.map(s => <ProjectBar key={s.it.id} s={s} />)}
                </div>
              )}
              {hiddenSpans.length > 0 && (
                <div className="cal-projmore">
                  <button onClick={() => setListSheet({ title:"Projets de la semaine", items: hiddenSpans.map(s => s.it) })}
                    style={{ padding:"3px 10px", borderRadius:999, cursor:"pointer", fontFamily:"inherit",
                      fontSize:10.5, fontWeight:700, color:"#A5B4FC",
                      background:"rgba(99,102,241,0.16)", border:"1px solid rgba(99,102,241,0.45)" }}>
                    +{hiddenSpans.length} projet{hiddenSpans.length > 1 ? "s" : ""}
                  </button>
                </div>
              )}
            </div>

            {/* Bande 3 — Waiting For, en bas */}
            <div className="cal-band cal-band-wait">
              {days7.map(ds => {
                const { wait } = bucketsOf(ds);
                const { shown, rest } = fitList(wait, maxWait);
                return (
                  <div key={ds} className={`cal-band-cell cal-day-add${dragOverDay === ds && dragging ? " drag-over" : ""}`}
                    {...dayDrop(ds)}>
                    {shown.map((it, k) => <WaitingCard key={it.id + "_" + k} it={it} day={ds} />)}
                    {rest > 0 && <MoreChip n={rest} onClick={() => setListSheet({ title: fmtDate(ds), items: wait })} />}
                  </div>
                );
              })}
            </div>
          </div>
          </div>
          )}
        </div>
      </div>

      {periodReview && <PeriodReviewModal level={periodReview.level} pkey={periodReview.key} onClose={() => setPeriodReview(null)} />}

      {/* Liste d'un jour / des projets masqués */}
      {listSheet && (
        <div onClick={() => setListSheet(null)} style={{ position:"fixed", inset:0, zIndex:2000, background:"rgba(5,4,15,0.72)", backdropFilter:"blur(6px)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={listSheet.title} className="pop-in theme-light" style={{
            width:"100%", maxWidth:420, maxHeight:"calc(80vh * var(--zk))", overflowY:"auto", boxSizing:"border-box",
            background:"var(--c-surface-2)", borderRadius:22, border:"1px solid var(--c-border-mid)",
            padding:"14px 16px 16px",
          }}>
            <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:12 }}>
              <span style={{ flex:1, fontSize:15, fontWeight:700, color:"var(--c-text)", textTransform:"capitalize" }}>{listSheet.title}</span>
              <button onClick={() => setListSheet(null)} style={{ width:36, height:36, borderRadius:10, background:"transparent", border:"none", color:"var(--c-muted)", fontSize:17, cursor:"pointer", fontFamily:"inherit" }}>✕</button>
            </div>
            {listSheet.items.map(it => (
              <div key={it.id} onClick={() => { setListSheet(null); setEditId(it.id); }} style={{
                display:"flex", alignItems:"center", gap:10, minHeight:46, padding:"8px 10px", marginBottom:6, borderRadius:11,
                background:"var(--c-surface-3)", border:"1px solid var(--c-border)",
                borderLeft:`3px solid ${it.gtd === "waiting" ? CYAN : it.gtd === "memo" ? AMBER : colorOf(it)}`,
                cursor:"pointer",
              }}>
                <span style={{ flex:1, minWidth:0, fontSize:13, color:"var(--c-text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{it.name}</span>
                {it.gtd === "waiting" && it.waitingFor && <span style={{ flexShrink:0, fontSize:10.5, color:CYAN }}>{it.waitingFor}</span>}
                <CheckDot onDone={() => markDone(it)} color={it.gtd === "waiting" ? CYAN : it.gtd === "memo" ? AMBER : colorOf(it)} size={17} />
              </div>
            ))}
            {listSheet.items.length === 0 && <div style={{ fontSize:12.5, color:"var(--c-faint)", padding:"12px 2px" }}>Rien ce jour-là.</div>}
          </div>
        </div>
      )}

      {editItem && !editMode && (
        <TaskSummaryModal
          item={editItem}
          onClose={closeModal}
          onToggleSousTache={(todoId, stId) => toggleSousTache(todoId, stId)}
          onEdit={() => setEditMode(true)}
        />
      )}
      {editItem && editMode && (
        <EditModal
          item={editItem}
          onSave={u => updateTodo(editItem.id, u)}
          onDelete={id => { deleteTodo(id); closeModal(); }}
          onToggleDone={id => toggleDone(id)}
          onClose={() => setEditMode(false)}
        />
      )}
      {addDate && (
        <DayCreateModal
          date={addDate}
          initialType={addType}
          onCreate={obj => { addTodo(obj); setAddDate(null); setAddType(null); }}
          onClose={() => { setAddDate(null); setAddType(null); }}
        />
      )}

      {toast && (
        <div key={toast.id} className="cal-toast" style={{
          position:"fixed", left:"50%", bottom:24, transform:"translateX(-50%)", zIndex:3000,
          minWidth:280, maxWidth:"92vw", borderRadius:14, overflow:"hidden",
          background:"var(--c-surface-2, #1a1830)", border:`1px solid ${C.green}55`,
          boxShadow:`0 16px 40px rgba(0,0,0,0.5), 0 0 24px ${C.green}33`,
        }}>
          <div style={{ display:"flex", alignItems:"center", gap:12, padding:"13px 16px" }}>
            <span style={{ width:22, height:22, borderRadius:"50%", flexShrink:0, display:"inline-flex", alignItems:"center", justifyContent:"center",
              background:C.green, color:"#04130d", fontSize:13, fontWeight:900 }}>✓</span>
            <span style={{ flex:1, minWidth:0, fontSize:13.5, fontWeight:600, color:"var(--c-text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
              Tâche faite · <span style={{ color:"var(--c-muted)", fontWeight:500 }}>{toast.name}</span>
            </span>
            <button onClick={undoDone} style={{ flexShrink:0, padding:"6px 14px", borderRadius:999, cursor:"pointer", fontFamily:"inherit",
              background:"transparent", border:`1px solid ${C.borderMid}`, color:C.accent, fontSize:12, fontWeight:700 }}>Annuler</button>
          </div>
          <div style={{ height:3, background:`${C.green}22` }}>
            <div className="cal-toast-bar" style={{ height:"100%", background:C.green, boxShadow:`0 0 8px ${C.green}` }} />
          </div>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// HOME — « Cascade » : à gauche le cap (vision → année → trimestre → mois) et
// les prochaines étapes de l'objectif choisi ; à droite la colonne Aujourd'hui
// (temps de travail, habitudes, clôture). Maquette validée le 17/11/2026.
// ─────────────────────────────────────────────────────────────────────────────
const HM_COLORS = ["#b066ff", "#ff4fa3", "#2ee59d", "#1fd5f0", "#ffc53d", "#4f9dff"];
const HM_GREY = "#7d7896";   // tâche sans objectif du mois
const HM_MONTHS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];

// % d'atteinte d'un objectif : progression de ses KR (null s'il n'en a pas).
const hmPct = g => ((g?.krs || []).length ? krsProgress(g.krs) : null);

// Colonnes = objectifs du mois en cours, rangés pour que chaque parent couvre
// des colonnes voisines ; chaque niveau devient des « travées » (a → z).
function buildCap(goals, todos, today) {
  const lts  = (goals.lt || []).filter(g => !g.archived);
  const anns = (goals.annuel || []).filter(g => isGoalRunning(g, today));
  const tris = (goals.trimestriel || []).filter(g => isGoalRunning(g, today));
  const idx = (arr, id) => { const i = arr.findIndex(x => x.id === id); return i < 0 ? 999 : i; };
  const raw = runningGoals(goals, today).map(m => {
    const tri = tris.find(x => x.id === m.parentId) || null;
    const ann = tri ? anns.find(x => x.id === tri.parentId) || null : null;
    const lt  = ann ? lts.find(x => x.id === ann.parentId) || null : null;
    return { m, tri, ann, lt };
  });
  const size = (key, id) => id ? raw.filter(c => c[key]?.id === id).length : 0;
  const cols = raw.sort((a, b) =>
    size("lt", b.lt?.id) - size("lt", a.lt?.id) || idx(lts, a.lt?.id) - idx(lts, b.lt?.id) ||
    size("ann", b.ann?.id) - size("ann", a.ann?.id) || idx(anns, a.ann?.id) - idx(anns, b.ann?.id) ||
    size("tri", b.tri?.id) - size("tri", a.tri?.id) || idx(tris, a.tri?.id) - idx(tris, b.tri?.id)
  ).map((c, i) => {
    const linked = todos.filter(t => todoGoalId(t) === c.m.id);
    const done = linked.filter(t => t.done).length;
    const total = linked.length;
    const pct = hmPct(c.m) ?? (total ? Math.round(done / total * 100) : 0);
    return { ...c, color: HM_COLORS[i % HM_COLORS.length], done, total, pct };
  });
  const spans = key => {
    const out = [];
    cols.forEach((c, i) => {
      const g = c[key];
      const last = out[out.length - 1];
      if (g && last && last.goal.id === g.id && last.z === i - 1) last.z = i;
      else if (g) out.push({ goal: g, a: i, z: i });
    });
    return out;
  };
  const d = new Date(today + "T12:00:00");
  return {
    cols,
    rows: [
      { key: "lt",  icon: "👁️", label: "VISION", sub: "long terme", spans: spans("lt") },
      { key: "ann", icon: "🌌", label: String(d.getFullYear()), sub: "année", spans: spans("ann") },
      { key: "tri", icon: "🌍", label: `T${Math.floor(d.getMonth() / 3) + 1}`, sub: "trimestre", spans: spans("tri") },
    ],
    monthLabel: HM_MONTHS[d.getMonth()].toUpperCase(),
  };
}

// Étoile Polaire (La Cible) : mission centrée en haut de la Home. Clic = fenêtre avec
// le mantra (texte) et/ou l'image ; on y modifie aussi le texte et l'image.
const MISSION_DEFAULT = { mission: "Vivre une existence libérée, riche en bien-être, en relation et en transmission", vision: "", image: "" };
// Réduit la photo (1000 px max, JPEG) pour qu'elle reste légère à synchroniser.
const shrinkImage = file => new Promise((ok, ko) => {
  const r = new FileReader();
  r.onerror = ko;
  r.onload = () => {
    const im = new Image();
    im.onerror = ko;
    im.onload = () => {
      const k = Math.min(1, 1000 / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      ok(c.toDataURL("image/jpeg", 0.8));
    };
    im.src = r.result;
  };
  r.readAsDataURL(file);
});
function HomeMission() {
  const [m, setM] = useState(() => ({ ...MISSION_DEFAULT, ...getLS("lp_mission", {}) }));
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(m);
  const [err, setErr] = useState("");
  const close = () => { setOpen(false); setEdit(false); setErr(""); };
  const save = () => {
    const v = { mission: draft.mission.trim() || MISSION_DEFAULT.mission, vision: draft.vision.trim(), image: draft.image || "" };
    setM(v); setLS("lp_mission", v); setEdit(false);
  };
  const pick = async e => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    try { const d = await shrinkImage(f); setDraft(x => ({ ...x, image: d })); setErr(""); } catch { setErr("Image illisible, essaie un autre fichier."); }
  };
  useEffect(() => {
    if (!open) return;
    const kd = e => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", kd);
    return () => window.removeEventListener("keydown", kd);
  }, [open]);
  const hasContent = m.vision || m.image;
  return (
    <>
      <section className="hm-mission" onClick={() => setOpen(true)} title="Ouvrir ma mission" role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter") setOpen(true); }}>
        <span className="hm-mission-k">✦ MISSION</span>
        <p className="hm-mission-t">{m.mission}</p>
      </section>
      {open && createPortal(
        <div className="hm-mp-bg" onClick={close}>
          <div className="hm-mp" onClick={e => e.stopPropagation()} role="dialog" aria-label="Ma mission">
            <button type="button" className="hm-mp-x" onClick={close} aria-label="Fermer">×</button>
            {!edit ? (
              <>
                <span className="hm-mission-k">✦ MISSION</span>
                <p className="hm-mp-m">{m.mission}</p>
                {m.image && <img className="hm-mp-img" src={m.image} alt="Ma mission" />}
                {m.vision && <p className="hm-mp-t">{m.vision}</p>}
                {!hasContent && <p className="hm-mp-empty">Ajoute ton mantra (texte à te répéter chaque matin) ou une image.</p>}
                <button type="button" className="hm-mp-edit" onClick={() => { setDraft(m); setEdit(true); }}>Modifier</button>
              </>
            ) : (
              <>
                <label>Mission <small>(une phrase, affichée sur la Home)</small></label>
                <textarea rows={2} value={draft.mission} onChange={e => setDraft(d => ({ ...d, mission: e.target.value }))} />
                <label>Mantra / texte <small>(à te répéter chaque matin)</small></label>
                <textarea rows={6} value={draft.vision} onChange={e => setDraft(d => ({ ...d, vision: e.target.value }))} placeholder="Écris ici ton mantra, ta vision, ton héritage…" />
                <label>Image <small>(optionnelle)</small></label>
                {draft.image && <img className="hm-mp-img" src={draft.image} alt="" />}
                <div className="hm-mission-btns">
                  <label className="hm-mp-file">{draft.image ? "Changer l'image" : "Ajouter une image"}<input type="file" accept="image/*" onChange={pick} hidden /></label>
                  {draft.image && <button type="button" onClick={() => setDraft(d => ({ ...d, image: "" }))}>Retirer l'image</button>}
                </div>
                {err && <p className="hm-mp-err">{err}</p>}
                <div className="hm-mission-btns">
                  <button type="button" className="is-main" onClick={save}>Enregistrer</button>
                  <button type="button" onClick={() => setEdit(false)}>Annuler</button>
                </div>
              </>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

function HomeCap({ cap, sel, onSelect }) {
  const n = cap.cols.length;
  if (n === 0) {
    return (
      <section className="hm-cap">
        <p className="hm-empty">Aucun objectif du mois en cours. Crée-les dans Goals : ta Home se construit à partir d'eux.</p>
      </section>
    );
  }
  const covers = (row, c) => row.spans.some(s => s.a <= c && c <= s.z);
  const R = 2 * Math.PI * 17;
  const items = [];
  cap.rows.forEach((row, r) => {
    const gr = r * 2 + 1;
    row.spans.forEach(s => {
      const on = sel >= s.a && sel <= s.z;
      const col = on ? cap.cols[sel].color : null;
      items.push(
        <div key={`${row.key}-${s.goal.id}`} className={`hm-node hm-node-${row.key}${on ? " is-on" : ""}`}
          style={{ gridColumn: `${s.a + 2} / ${s.z + 3}`, gridRow: gr, ...(on ? { borderColor: col, background: `${col}22`, boxShadow: `0 0 18px ${col}2e` } : {}) }}>
          {row.key === "lt" && (
            <svg className="hm-vstar" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 1.5 L14.3 9.7 L22.5 12 L14.3 14.3 L12 22.5 L9.7 14.3 L1.5 12 L9.7 9.7 Z" fill={on ? col : "rgba(255,255,255,0.16)"} />
            </svg>
          )}
          <span className="hm-node-t">{s.goal.titre}</span>
          {row.key === "tri" && hmPct(s.goal) !== null && <span className="hm-node-k">{hmPct(s.goal)} %</span>}
          {row.key === "tri" && hmPct(s.goal) !== null && (
            <span className="hm-node-bar"><span style={{ width: `${hmPct(s.goal)}%`, background: on ? col : "rgba(255,255,255,0.18)" }} /></span>
          )}
        </div>
      );
    });
    items.push(
      <div key={`scale-${row.key}`} className="hm-scale" style={{ gridColumn: 1, gridRow: gr }}>
        <span className="hm-scale-i" aria-hidden="true">{row.icon}</span>
        <span><b>{row.label}</b><small>{row.sub}</small></span>
      </div>
    );
    // Traits verticaux entre ce niveau et le suivant, colonne par colonne.
    const next = cap.rows[r + 1];
    for (let c = 0; c < n; c++) {
      if (!covers(row, c) || (next && !covers(next, c))) continue;
      items.push(
        <div key={`link-${row.key}-${c}`} className="hm-link" style={{ gridColumn: c + 2, gridRow: gr + 1 }}>
          <span style={c === sel ? { background: cap.cols[sel].color, boxShadow: `0 0 8px ${cap.cols[sel].color}` } : undefined} className={c === sel ? "is-on" : ""} />
        </div>
      );
    }
  });
  const mRow = cap.rows.length * 2 + 1;
  cap.cols.forEach((c, i) => {
    const on = i === sel;
    const p = c.pct;
    items.push(
      <button key={`m-${c.m.id}`} onClick={() => onSelect(i)} className={`hm-month${on ? " is-on" : ""}`}
        style={{ gridColumn: i + 2, gridRow: mRow, ...(on ? { borderColor: c.color, background: `${c.color}2b`, boxShadow: `0 0 20px ${c.color}38` } : {}) }}>
        <span className="hm-ring">
          <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
            <circle cx="20" cy="20" r="17" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3" />
            <circle cx="20" cy="20" r="17" fill="none" stroke={c.color} strokeWidth="3.5" strokeLinecap="round"
              strokeDasharray={`${(R * p / 100).toFixed(1)} ${R.toFixed(1)}`} transform="rotate(-90 20 20)" />
          </svg>
          <span>{p}</span>
        </span>
        <span className="hm-month-t">{c.m.titre}</span>
      </button>
    );
  });
  items.push(
    <div key="scale-m" className="hm-scale" style={{ gridColumn: 1, gridRow: mRow }}>
      <span className="hm-scale-i" aria-hidden="true">🗻</span>
      <span><b>{cap.monthLabel}</b><small>mois en cours</small></span>
    </div>
  );

  const cur = cap.cols[sel];
  const branch = [["👁️", cur.lt], ["🌌", cur.ann], ["🌍", cur.tri]].filter(([, g]) => g);
  return (
    <section className="hm-cap">
      <div className="hm-tree" style={{ gridTemplateColumns: `140px repeat(${n}, minmax(0, 1fr))` }}>{items}</div>
      {/* Téléphone : la branche choisie, puis les objectifs du mois en pastilles. */}
      <div className="hm-cap-phone">
        {branch.map(([ic, g]) => (
          <div key={g.id} className="hm-branch"><span aria-hidden="true">{ic}</span><span>{g.titre}</span></div>
        ))}
        <div className="hm-chips">
          {cap.cols.map((c, i) => (
            <button key={c.m.id} onClick={() => onSelect(i)} className={`hm-chip${i === sel ? " is-on" : ""}`}
              style={i === sel ? { borderColor: c.color, background: `${c.color}1f` } : undefined}>
              <span className="hm-dot" style={{ background: c.color }} />{c.m.titre}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// Sous le cap : double vue, « Étapes » (tâches de l'objectif choisi) ou « Semaine »
// (le calendrier de Todo, identique). À gauche, « TO-DO ».
const HM_STEPS_MAX = 4;
const HM_VIEW_KEY = "lp_home_view";   // préférence d'affichage locale, non synchronisée

// Colonne de gauche : le mois en deux anneaux (temps écoulé / résultats des
// objectifs du mois, J-X au centre) et les heures travaillées de la semaine.
const HM_WEEK_DAYS = ["L", "M", "M", "J", "V", "S", "D"];
function HomeMonthWeek({ today, week }) {
  const total = week.reduce((a, x) => a + x.min, 0);
  return (
    <div className="hm-mw">
      <h2 className="hm-h"><span>Cette semaine</span><b>{total ? fmtMin(total) : "0 min"}</b></h2>
      <div className="hm-mw-chart">
        {[8, 6, 4, 2].map(h => (
          <span key={h} className="hm-mw-grid" style={{ bottom: `${h / 8 * 100}%` }}><em>{h}h</em></span>
        ))}
        {week.map((x, i) => (
          <div key={x.ds} className="hm-mw-col" title={`${x.ds} · ${x.min ? fmtMin(x.min) : "0 min"}`}>
            <span className={`hm-mw-bar${x.ds === today ? " is-today" : ""}`}
              style={{ height: `${Math.max(x.min ? 4 : 2, Math.min(x.min / 480, 1) * 100)}%`, opacity: x.ds > today ? 0.35 : 1 }} />
            <small className={x.ds === today ? "is-today" : ""}>{HM_WEEK_DAYS[i]}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

// Détail du temps d’une tâche : créneaux prévus et déjà faits (pour un projet : ses blocs).
const fmtSlotMin = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + String(m % 60).padStart(2, "0") : ""}` : `${m} min`;
const fmtSlotHour = m => `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`;
const fmtSlotDay = ds => new Date(ds + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
function slotDetail(t, todos, today) {
  const blocks = t.gtd === "projet" ? todos.filter(b => b.blockOf === t.id && b.slotDate && b.slotMin) : (t.slotDate && t.slotMin ? [t] : []);
  const byTime = (a, b) => (a.slotDate + String(a.slotStart).padStart(4, "0")).localeCompare(b.slotDate + String(b.slotStart).padStart(4, "0"));
  const todo = blocks.filter(b => !b.done).sort(byTime);
  const done = blocks.filter(b => b.done).sort(byTime);
  const sum = a => a.reduce((n, b) => n + b.slotMin, 0);
  return { todo, done, mTodo: sum(todo), mDone: sum(done), n: blocks.length };
}
function HomeSteps({ today, col, todos, results, week, cal, onDone, onOpen, onAdd }) {
  const [all, setAll] = useState(false);
  const [view, setView] = useState(() => { try { return localStorage.getItem(HM_VIEW_KEY) || "steps"; } catch { return "steps"; } });
  const pickView = v => { setView(v); try { localStorage.setItem(HM_VIEW_KEY, v); } catch {} };
  useEffect(() => { setAll(false); }, [col?.m?.id]);
  const tomorrow = addDaysISO(today, 1);
  const dateOf = t => t.dateAssignee || t.dateFin || t.dateDebut || "";
  const whenOf = t => {
    const d = dateOf(t);
    if (!d) return t.gtd === "projet" ? "projet" : "";
    if (d < today) return "À reprendre";
    if (d === today) return "Aujourd'hui";
    if (d === tomorrow) return "Demain";
    return new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  };
  const list = col
    ? todos.filter(t => !t.done && !t.blockOf && todoGoalId(t) === col.m.id) // les blocs d’un projet restent dans le calendrier, pas en double ici
    : todos.filter(t => !t.done && !t.blockOf && t.gtd !== "projet" && !t.recurrence?.enabled && dateOf(t) && dateOf(t) <= today);
  list.sort((a, b) => (dateOf(a) || "9999").localeCompare(dateOf(b) || "9999"));
  const shown = all ? list : list.slice(0, HM_STEPS_MAX);
  const color = col?.color || "#a78bfa";
  const isWeek = view === "week";

  return (
    <section className="hm-steps-wrap">
      <div className="hm-steps">
        <div className="hm-steps-head">
          <div className="hm-seg" role="tablist" aria-label="Vue">
            <button role="tab" aria-selected={!isWeek} onClick={() => pickView("steps")} className={!isWeek ? "is-on" : ""}><span aria-hidden="true">👁️</span> Plan</button>
            <button role="tab" aria-selected={isWeek} onClick={() => pickView("week")} className={isWeek ? "is-on" : ""}><span aria-hidden="true">📅</span> Calendrier</button>
            <span className="hm-seg-thumb" style={{ transform: isWeek ? "translateX(100%)" : "none" }} aria-hidden="true" />
          </div>
          <button onClick={onAdd} className="hm-add" title="Ajouter une tâche à l’inbox"><span aria-hidden="true">+</span> Ajouter</button>
          {!isWeek && col && <><span className="hm-dot" style={{ background: color }} /><span className="hm-steps-goal">{col.m.titre}</span></>}
          {!isWeek && list.length > HM_STEPS_MAX && (
            <button onClick={() => setAll(v => !v)} className="hm-link-btn">
              {all ? "Replier" : `+ ${list.length - HM_STEPS_MAX} autre${list.length - HM_STEPS_MAX > 1 ? "s" : ""}`}
            </button>
          )}
        </div>

        <div key={view} className={`hm-view${isWeek ? " is-week" : ""}`}>
          {isWeek ? (
            <div className="hm-week-full"><PlanDuJour embedded today={today} todos={todos} {...cal} /></div>
          ) : (<>
            {col && (col.m.krs || []).length > 0 && (
              <div className="hm-krs">
                <div className="hm-sec">🎯 Key results</div>
                {col.m.krs.map(k => {
                  const p = Math.max(0, Math.min(100, Math.round(krPct(k))));
                  const fmtN = n => (n == null || n === "" ? "" : String(Math.round(Number(n) * 100) / 100));
                  return (
                    <div key={k.id} className="hm-kr">
                      <span className="hm-kr-name">{k.nom}</span>
                      <span className="hm-kr-val">{fmtN(k.actuelle ?? k.depart)} / {fmtN(k.cible)}</span>
                      <div className="hm-kr-bar" aria-hidden="true"><i style={{ width: p + "%", background: color }} /></div>
                      <span className="hm-kr-pct">{p}%</span>
                    </div>
                  );
                })}
              </div>
            )}
            {col && list.length > 0 && <div className="hm-sec">🗓️ Tâches &amp; créneaux</div>}
            {list.length === 0 && (
              <p className="hm-empty">{col ? "Aucune étape pour cet objectif. Écris la prochaine action." : "Rien d'autre aujourd'hui."}</p>
            )}
            {shown.map(t => {
              const w = whenOf(t);
              const d = slotDetail(t, todos, today);
              const chips = [...d.done.map(b => ({ b, st: "done" })), ...d.todo.map(b => ({ b, st: b.slotDate < today ? "late" : "todo" }))];
              return (
                <div key={t.id} className="hm-row hm-row-rich">
                  <span className="hm-dot" style={{ background: color }} />
                  <div className="hm-row-main">
                    <button onClick={() => onOpen(t.id)} className="hm-row-name">{t.name}</button>
                    <div className="hm-slots">
                      {d.n === 0 ? <span className="hm-slot is-none">Pas encore planifiée</span> : <>
                        <span className="hm-slot-sum"><b>{d.todo.length}</b> créneau{d.todo.length > 1 ? "x" : ""} prévu{d.todo.length > 1 ? "s" : ""} · {fmtSlotMin(d.mTodo)}{d.done.length ? <> · <em>{fmtSlotMin(d.mDone)} fait{d.mDone > 0 ? "es" : ""}</em></> : null}</span>
                        {chips.slice(0, 5).map(({ b, st }) => (
                          <span key={b.id} className={"hm-slot is-" + st} title={st === "done" ? "Fait" : st === "late" ? "Créneau passé, pas fait" : "Prévu"}>
                            {st === "done" ? "✓ " : st === "late" ? "⚠ " : ""}{fmtSlotDay(b.slotDate)} · {fmtSlotHour(b.slotStart)}–{fmtSlotHour(b.slotStart + b.slotMin)}
                          </span>
                        ))}
                        {chips.length > 5 && <span className="hm-slot is-more">+{chips.length - 5}</span>}
                      </>}
                    </div>
                    {d.n > 0 && d.mDone > 0 && <div className="hm-slot-bar" aria-hidden="true"><i style={{ width: Math.round(d.mDone / (d.mDone + d.mTodo) * 100) + "%" }} /></div>}
                  </div>
                  {w && <span className={`hm-when${w === "À reprendre" ? " is-late" : ""}`}>{w}</span>}
                  <button onClick={() => onDone(t.id)} className="hm-box" aria-label={`Marquer fait : ${t.name}`} />
                </div>
              );
            })}
          </>)}
        </div>
      </div>
    </section>
  );
}

// Colonne Aujourd'hui : temps de travail (système Work existant), habitudes, clôture.
function HomeToday({ week, plan, onPlan, onBilan, onStartBlock, minutes, goalMin, onSetGoal, sessionsToday, active, onPause, onResume, onStop, onLive, onLog, habits, today, animating, onToggleHabit, onOpenHabit, onClose }) {
  const [editGoal, setEditGoal] = useState(false);
  const [goalH, setGoalH] = useState(String(goalMin / 60));
  const elapsed = useElapsedWithPause(active);
  const paused = !!active?.pausedAt;
  const p = Math.min(100, Math.round(minutes / goalMin * 100));
  const reached = minutes >= goalMin;
  const saveGoal = () => {
    const h = parseFloat(String(goalH).replace(",", "."));
    if (h > 0 && h <= 16) onSetGoal(Math.round(h * 60));
    setEditGoal(false);
  };
  const doneH = habits.filter(h => habitValidated(h, today)).length;
  return (
    <aside className="hm-today">
      <section className="hm-work">
        <h2 className="hm-h">Temps de travail</h2>
        <div className="hm-work-num">
          <span className={reached ? "is-reached" : ""}>{minutes ? fmtMin(minutes) : "0 min"}</span>
          {editGoal ? (
            <span className="hm-goal-edit">/ <input autoFocus type="number" step="0.5" min="0.5" max="16" value={goalH}
              onChange={e => setGoalH(e.target.value)} onBlur={saveGoal}
              onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} /> h</span>
          ) : (
            <button onClick={() => { setGoalH(String(goalMin / 60)); setEditGoal(true); }} className="hm-goal" title="Changer l'objectif d'aujourd'hui">/ {fmtMin(goalMin)}</button>
          )}
        </div>
        <div className="hm-bar"><span style={{ width: `${p}%`, background: reached ? "#34d399" : "#a855f7" }} /></div>
        {active ? (
          <div className={`hm-live${paused ? " is-paused" : ""}`}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="hm-live-k">{paused ? "En pause" : "En cours"} · {active.category}</div>
              <div className="hm-live-n">{active.name}</div>
            </div>
            <span className="hm-live-t">{formatElapsed(elapsed)}</span>
            <button onClick={paused ? onResume : onPause} className="hm-live-btn" aria-label={paused ? "Reprendre" : "Pause"}>{paused ? "▶" : "⏸"}</button>
            <button onClick={() => onStop(elapsed)} className="hm-live-btn is-stop" aria-label="Terminer la session">✓</button>
          </div>
        ) : (
          <div className="hm-work-btns">
            <button onClick={onLive} className="hm-ghost">Démarrer une session</button>
            <button onClick={onLog} className="hm-ghost is-muted">Logger</button>
          </div>
        )}
        {sessionsToday.length > 0 && (
          <div className="hm-sessions">
            {sessionsToday.slice(-3).reverse().map(s => (
              <div key={s.id}><span>{s.tache}</span><span>{fmtMin(s.temps)}</span><span>{s.efficience}</span></div>
            ))}
          </div>
        )}
      </section>

      <section className="hm-week"><HomeMonthWeek today={today} week={week} /></section>

      <section className="hm-habits">
        <div className="hm-habits-head"><h2 className="hm-h">Habitudes</h2><span>{doneH} / {habits.length}</span></div>
        {habits.length === 0 && <p className="hm-empty">Aucune habitude. Crée-les dans l'onglet Habits.</p>}
        <div className="hm-habits-list">
          {habits.map(h => {
            const st = (h.dailyStatus || {})[today] ?? null;
            const ok = st === "validated", ko = st === "invalidated";
            const items = h.items || [];
            const dayItems = (h.itemStatus || {})[today] || {};
            const nItems = items.filter(it => dayItems[it.id] === "validated").length;
            return (
              <div key={h.id} className="hm-habit" onClick={() => onOpenHabit(h.id)} title={`${h.name} : voir les stats`}>
                <span className="hm-habit-e">{h.emoji}</span>
                <span className={`hm-habit-n${ok ? " is-done" : ""}${ko ? " is-ko" : ""}`}>{h.name}</span>
                {h.multiple && items.length > 0 && <span className="hm-habit-c">{nItems}/{items.length}</span>}
                <button onClick={e => { e.stopPropagation(); onToggleHabit(h.id); }}
                  className={`hm-check${ok ? " is-ok" : ""}${ko ? " is-ko" : ""}${animating.has(h.id) ? " habit-pop" : ""}`}
                  aria-label={`${ok ? "Annuler" : "Valider"} : ${h.name}`}>{ok ? "✓" : ko ? "✕" : ""}</button>
              </div>
            );
          })}
        </div>
      </section>

      <div className="hm-close-wrap">
        <button onClick={onClose} className="hm-ghost hm-close"><span>Clôturer la journée</span><span aria-hidden="true">›</span></button>
      </div>
    </aside>
  );
}

function Dashboard({ onNavigate, onOpenMenu, activeSession, onStartLive, onLogSession, onPauseSession, onResumeSession, onStopSession }) {
  const t = todayStr();
  const { todos, addTodo, updateTodo, deleteTodo, batchTodos, toggleDone } = useTodos();
  const [creating, setCreating]   = useState(false);
  const [creatingFor, setCreatingFor] = useState(null);
  const [editId, setEditId]       = useState(null);
  const [habits, setHabits]       = useState(() => getLS("lp_habits", []));
  const [habitSheetId, setHabitSheetId] = useState(null);
  const [animating, setAnimating] = useState(new Set());
  const [dailyTick, setDailyTick] = useState(0);
  const [selId, setSelId]         = useState(null);
  const [showBilan, setShowBilan] = useState(false);
  const appName = (() => { const v = getLS("lp_app_name", "POLARIS"); return (v === "LE PLAN" || v === "Le Plan") ? "POLARIS" : v; })();
  const goals = getLS("lp_goals", {});
  const saveHabits = d => { setHabits(d); setLS("lp_habits", d); };

  // Même cycle qu'ailleurs : rien → validé → invalidé → rien.
  const toggleHabit = id => {
    setAnimating(s => new Set([...s, id]));
    setTimeout(() => setAnimating(s => { const n = new Set(s); n.delete(id); return n; }), 350);
    saveHabits(habits.map(h => {
      if (h.id !== id) return h;
      const ds = { ...(h.dailyStatus || {}) };
      const next = cycleHabitStatus(ds[t] ?? null);
      if (next === null) delete ds[t]; else ds[t] = next;
      const logs = (h.logs || []).filter(x => x !== t);
      if (next === "validated") logs.push(t);
      return { ...h, dailyStatus: ds, logs };
    }));
  };

  // Cap : l'objectif du mois choisi (le premier par défaut).
  const cap = buildCap(goals, todos, t);
  const sel = Math.max(0, cap.cols.findIndex(c => c.m.id === selId));
  const col = cap.cols[sel] || null;

  // « À améliorer » du Daily Paper : celui d'aujourd'hui, sinon le plus récent rempli.
  const daily = getLS("lp_daily", {});
  const amDay = Object.keys(daily).filter(k => k <= t && (djEntry(daily[k]).ameliorer || "").trim()).sort().pop();
  const ameliorer = amDay ? djEntry(daily[amDay]).ameliorer.trim().split("\n")[0] : "";

  // Temps de travail : total du jour ; objectif du jour (sinon le dernier fixé, sinon 4 h).
  const sessionsToday = getLS("lp_workperf", []).filter(s => s.date === t);
  const workMin = sessionsToday.reduce((a, s) => a + (s.temps || 0), 0);
  void dailyTick;
  const goalDays = Object.keys(daily).filter(k => k <= t && daily[k] && typeof daily[k] === "object" && daily[k].workGoalMin).sort();
  const goalMin = goalDays.length ? daily[goalDays[goalDays.length - 1]].workGoalMin : 240;
  const setWorkGoal = m => {
    const d = getLS("lp_daily", {});
    const raw = d[t];
    d[t] = { ...(raw && typeof raw === "object" ? raw : djEntry(raw)), workGoalMin: m };
    setLS("lp_daily", d);
    setDailyTick(x => x + 1);
  };

  // Résultats du mois : moyenne de l'avancement des objectifs du mois (KR, sinon étapes).
  const results = cap.cols.length
    ? Math.round(cap.cols.reduce((a, c) => a + c.pct, 0) / cap.cols.length)
    : 0;
  // Heures travaillées par jour de la semaine en cours (lundi → dimanche).
  const monday = addDaysISO(t, -((new Date(t + "T12:00:00").getDay() + 6) % 7));
  const allSessions = getLS("lp_workperf", []);
  const week = Array.from({ length: 7 }, (_, i) => {
    const ds = addDaysISO(monday, i);
    return { ds, min: allSessions.filter(x => x.date === ds).reduce((a, x) => a + (x.temps || 0), 0) };
  });

  const editItem = editId ? todos.find(x => x.id === editId) : null;
  const sessionName = "";

  return (
    <div className="theme-light hm-page" style={{ fontFamily: "var(--font-body)" }}>
      <header className="hm-head">
        <PolarisLogo size={26} style={{ flexShrink: 0 }} />
        <span className="hm-word">{appName}</span>
        <span style={{ flex: 1 }} />
        {ameliorer && (
          <button onClick={() => onNavigate?.("daily")} className="hm-ameliorer" title="Ton « à améliorer » du Daily Paper">
            <span className="hm-dot" style={{ background: "#60a5fa" }} />
            <span className="hm-am-k">{amDay === t ? "Aujourd'hui" : "Hier"}, à améliorer :</span>
            <span className="hm-am-v">{ameliorer}</span>
          </button>
        )}
        <button onClick={onOpenMenu} className="hm-menu" aria-label="Ouvrir Le Poste" title="Le Poste">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
      </header>

      <div className="hm-grid">
        <main className="hm-left">
          <HomeMission />
          <HomeCap cap={cap} sel={sel} onSelect={i => setSelId(cap.cols[i].m.id)} />
          <HomeSteps
            today={t} col={col} todos={todos} results={results} week={week}
            cal={{ updateTodo, addTodo, batchTodos, toggleDone, cap, focusGoalId: col?.m.id }}
            onDone={toggleDone}
            onOpen={setEditId}
            onAdd={() => (col ? setCreatingFor(col.m.id) : setCreating(true))}
          />
        </main>

        <HomeToday week={week}
          plan={slotsOf(todos, t)} onBilan={() => setShowBilan(true)} onStartBlock={b => onStartLive?.(b.name)}
          minutes={workMin} goalMin={goalMin} onSetGoal={setWorkGoal} sessionsToday={sessionsToday}
          active={activeSession} onPause={onPauseSession} onResume={onResumeSession} onStop={onStopSession}
          onLive={() => onStartLive?.(sessionName)} onLog={() => onLogSession?.(sessionName)}
          habits={habits} today={t} animating={animating} onToggleHabit={toggleHabit} onOpenHabit={setHabitSheetId}
          onClose={() => onNavigate?.("daily")}
        />
      </div>

      {showBilan && <BilanPlan today={t} todos={todos} batchTodos={batchTodos} toggleDone={toggleDone} sessions={getLS("lp_workperf", [])} onClose={() => setShowBilan(false)} />}
      {(creating || creatingFor) && (
        <TaskCaptureModal
          onCreate={o => { addTodo(creatingFor ? { ...o, objectifId: creatingFor } : o); setCreating(false); setCreatingFor(null); }}
          onClose={() => { setCreating(false); setCreatingFor(null); }}
        />
      )}
      {habitSheetId && (() => {
        const h = habits.find(x => x.id === habitSheetId);
        if (!h) return null;
        return (
          <HabitSheet
            habit={h} habits={habits} goals={goals}
            onClose={() => setHabitSheetId(null)}
            onSavePourquoi={v => saveHabits(habits.map(x => x.id === h.id ? { ...x, pourquoi: v || undefined } : x))}
            onOpenHabit={id => setHabitSheetId(id)}
          />
        );
      })()}
      {editItem && (
        <EditModal
          item={editItem}
          onSave={p => updateTodo(editItem.id, p)}
          onDelete={id => { deleteTodo(id); setEditId(null); }}
          onToggleDone={id => toggleDone(id)}
          onClose={() => setEditId(null)}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// OBJECTIFS
// ─────────────────────────────────────────────────────────────────────────────
function KRCard({ kr, onUpdate, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [nom, setNom] = useState(kr.nom || "");
  const [d, setD] = useState({ depart: String(kr.depart ?? 0), actuelle: String(kr.actuelle ?? kr.depart ?? 0), cible: String(kr.cible ?? 0) });
  const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
  // % live : pendant l'édition depuis les champs, sinon depuis le KR enregistré
  const p = editing
    ? pct(num(d.depart), num(d.actuelle), num(d.cible))
    : krPct(kr);
  const lc = p >= 100 ? C.green : p >= 60 ? C.accent : p >= 30 ? C.amber : C.red;
  const startEdit = () => { setNom(kr.nom || ""); setD({ depart: String(kr.depart ?? 0), actuelle: String(kr.actuelle ?? kr.depart ?? 0), cible: String(kr.cible ?? 0) }); setEditing(true); };
  const save = () => { onUpdate({ ...kr, nom: nom.trim() || kr.nom, depart: num(d.depart), actuelle: num(d.actuelle), cible: num(d.cible) }); setEditing(false); };
  // Sauvegarde auto : chaque frappe remonte à l'objectif (lui-même enregistré en continu).
  useEffect(() => { if (editing) onUpdate({ ...kr, nom: nom.trim() || kr.nom, depart: num(d.depart), actuelle: num(d.actuelle), cible: num(d.cible) }); }, [nom, d]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ background: C.surface3, borderRadius: 12, padding: "12px 14px", marginBottom: 8, border: `1px solid ${editing ? lc + "66" : C.border}` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ fontSize: 13, color: C.text, flex: 1 }}>{kr.nom}</span>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 13, color: lc, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{p}%</span>
          <span onClick={() => editing ? setEditing(false) : startEdit()} style={{ fontSize: 12, color: editing ? C.accent : C.muted, cursor: "pointer" }}>✎</span>
          <span onClick={() => onDelete(kr.id)} style={{ fontSize: 12, color: C.muted, cursor: "pointer" }}>✕</span>
        </div>
      </div>
      <ProgressBar value={p} color={lc} height={5} />
      {editing ? (
        <>
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 10, color: C.muted, marginBottom: 3 }}>Nom</div>
            <input type="text" value={nom} onChange={e => setNom(e.target.value)} onKeyDown={e => e.key === "Enter" && save()}
              style={{ width: "100%", boxSizing: "border-box", background: C.surface2, border: `1px solid ${C.borderMid}`, color: C.text, padding: "6px 8px", borderRadius: 8, fontSize: 12, fontFamily: "inherit", outline: "none" }} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 8 }}>
            {[["depart", "Départ"], ["actuelle", "Actuelle"], ["cible", "Cible"]].map(([k, l]) => (
              <div key={k}>
                <div style={{ fontSize: 10, color: C.muted, marginBottom: 3 }}>{l}</div>
                <input type="number" value={d[k]} onChange={e => setD(p2 => ({ ...p2, [k]: e.target.value }))} onKeyDown={e => e.key === "Enter" && save()}
                  style={{ width: "100%", boxSizing: "border-box", background: C.surface2, border: `1px solid ${C.borderMid}`, color: C.text, padding: "6px 8px", borderRadius: 8, fontSize: 12, fontFamily: "inherit", outline: "none" }} />
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
            <button onClick={save} style={{ flex: 1, background: GRAD, color: "#fff", border: "none", padding: "6px 10px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>OK</button>
            <button onClick={() => setEditing(false)} style={{ background: "transparent", color: C.muted, border: `1px solid ${C.border}`, padding: "6px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Annuler</button>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
          <span style={{ fontSize: 11, color: C.muted }}>Départ : {kr.depart ?? 0}</span>
          <span style={{ fontSize: 11, color: C.text, fontWeight: 600 }}>{kr.actuelle ?? kr.depart ?? 0} / {kr.cible ?? 0}</span>
        </div>
      )}
    </div>
  );
}

// Ferme seulement si le clic a commencé ET fini sur le fond : une sélection de texte
// qui déborde de la fenêtre ne doit plus la fermer.
function useBackdropClose(onClose) {
  const down = useRef(false);
  return {
    onMouseDown: e => { down.current = e.target === e.currentTarget; },
    onClick: e => { if (down.current && e.target === e.currentTarget) onClose(); down.current = false; },
  };
}

function ObjectifEditModal({ obj, levelId, allGoals, onUpdate, onAutoSave, onDelete, onClose, onRequestCloture }) {
  const [titre, setTitre]   = useState(obj.titre||"");
  const [statut, setStatut] = useState(normObjStatus(obj.statut));
  const [spaces, setSpaces] = useState(obj.spaces||[]);
  const [parentId, setParentId] = useState(obj.parentId||"");
  const [krs, setKrs]       = useState(obj.krs||[]);
  const [newKR, setNewKR]   = useState({nom:"",depart:"",actuelle:"",cible:""});
  const [addingKR, setAddingKR] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const ptype = periodeTypeForLevel(levelId);
  const [periode, setPeriode] = useState(obj.periode || (ptype ? defaultPeriode(levelId) : null));
  const [dateCloture, setDateCloture] = useState(obj.dateCloture || (ptype ? computeCloture(obj.periode || defaultPeriode(levelId)) : ""));
  const setPer = patch => { const np = { ...periode, ...patch }; setPeriode(np); setDateCloture(computeCloture(np)); };
  const yearOpts = (() => { const y = new Date().getFullYear(); return [y-1, y, y+1, y+2]; })();
  const level         = LEVELS.find(l=>l.id===levelId);
  const parentLevelId = LEVEL_PARENT[levelId];
  const parentLevel   = LEVELS.find(l=>l.id===parentLevelId);
  // Seulement les parents en cours ; le parent déjà lié reste affiché pour ne pas disparaître en silence.
  const parentOptions = parentLevelId?(allGoals[parentLevelId]||[]).filter(p=>p.id===obj.parentId||isGoalRunning(p,todayStr())):[];
  const childLevelId  = LEVEL_CHILD[levelId];
  const childLevel    = LEVELS.find(l=>l.id===childLevelId);
  const children      = childLevelId?(allGoals[childLevelId]||[]).filter(o=>o.parentId===obj.id):[];
  const linkedProjects = levelId==="mensuel"
    ? (()=>{const s=getLS("leplan_todos",null)||getLS("lp_todos",[]);return(s||[]).map(migrateOneTodo).filter(Boolean).filter(t=>t.gtd==="projet"&&todoGoalId(t)===obj.id&&!t.done);})()
    : [];
  const addKR = () => {
    if(!newKR.nom.trim()) return;
    const kr={id:uid(),nom:newKR.nom.trim(),depart:parseFloat(newKR.depart)||0,actuelle:parseFloat(newKR.actuelle)||parseFloat(newKR.depart)||0,cible:parseFloat(newKR.cible)||0};
    setKrs(ks=>[...ks,kr]); setNewKR({nom:"",depart:"",actuelle:"",cible:""}); setAddingKR(false);
  };
  const build = () => ({...obj,titre:titre.trim()||obj.titre,statut,spaces,parentId:parentId||undefined,krs,...(ptype?{periode,dateCloture:dateCloture||undefined}:{})});
  const save = () => { onUpdate(build()); onClose(); };
  // Sauvegarde auto à chaque changement (titre, statut, sphères, rattachement, KR, période).
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    onAutoSave?.(build());
  }, [titre, statut, spaces, parentId, krs, periode, dateCloture]); // eslint-disable-line react-hooks/exhaustive-deps
  const bd = useBackdropClose(onClose);
  return (
    <div {...bd} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.65)",zIndex:300,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div onClick={e=>e.stopPropagation()} className="slide-up" style={{width:"100%",maxWidth:520,background:C.surface,borderRadius:20,border:`1px solid ${C.border}`,padding:20,maxHeight:"calc(90vh * var(--zk))",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
          <div style={{fontSize:10,color:level?.c,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em"}}>{level?.icon} {level?.label}</div>
          <button onClick={onClose} style={{width:30,height:30,borderRadius:"50%",border:`1px solid ${C.border}`,background:C.surface2,color:C.muted,cursor:"pointer",fontSize:13,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,padding:0}}>✕</button>
        </div>
        <input value={titre} onChange={e=>setTitre(e.target.value)}
          style={{width:"100%",background:"transparent",border:"none",borderBottom:`2px solid ${C.accent}`,color:C.text,fontSize:17,fontWeight:700,fontFamily:"inherit",outline:"none",padding:"4px 0",boxSizing:"border-box",marginBottom:18}}/>

        {/* % global de l'objectif (live, moyenne KR + bonus complétion) */}
        {krs.length>0&&(()=>{
          const objP = krsProgress(krs);
          const oc = objP>=100?C.green:objP>=60?(level?.c||C.accent):objP>=30?C.amber:C.red;
          const doneKr = krs.filter(k=>krPct(k)>=100).length;
          return (
            <div style={{display:"flex",alignItems:"center",gap:14,marginBottom:18,padding:"14px 16px",borderRadius:14,background:`${oc}12`,border:`1px solid ${oc}33`}}>
              <div style={{fontFamily:"var(--font-display)",fontSize:32,fontWeight:800,color:oc,lineHeight:1,fontVariantNumeric:"tabular-nums",flexShrink:0}}>{objP}<span style={{fontSize:18}}>%</span></div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:11,color:C.muted,marginBottom:6}}>Progression · {krs.length} KR{krs.length>1?"s":""} · {doneKr} fini{doneKr>1?"s":""}</div>
                <ProgressBar value={objP} color={oc} height={6}/>
              </div>
            </div>
          );
        })()}

        {/* Période liée + date de clôture (auto, éditable) — sauf Long Terme */}
        {ptype&&(
          <div style={{marginBottom:16,padding:"13px 14px",borderRadius:14,background:C.surface2,border:`1px solid ${C.border}`}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:9}}>📅 Période liée</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10}}>
              {yearOpts.map(y=>(
                <button key={y} onClick={()=>setPer({year:y})} style={{padding:"5px 12px",borderRadius:999,fontSize:12,fontFamily:"inherit",cursor:"pointer",border:`1px solid ${periode.year===y?(level?.c||C.accent):C.border}`,background:periode.year===y?(level?.c||C.accent)+"22":"transparent",color:periode.year===y?(level?.c||C.accent):C.muted,fontWeight:periode.year===y?700:400}}>{y}</button>
              ))}
            </div>
            {ptype==="month"&&(
              <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:6,marginBottom:10}}>
                {MONTHS_FR.map((m,i)=>(
                  <button key={i} onClick={()=>setPer({month:i})} style={{padding:"7px 4px",borderRadius:9,fontSize:11,fontFamily:"inherit",cursor:"pointer",border:`1px solid ${periode.month===i?(level?.c||C.accent):C.border}`,background:periode.month===i?(level?.c||C.accent)+"22":"transparent",color:periode.month===i?(level?.c||C.accent):C.muted,fontWeight:periode.month===i?700:400}}>{m.slice(0,4)}</button>
                ))}
              </div>
            )}
            {ptype==="quarter"&&(
              <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:6,marginBottom:10}}>
                {QUARTERS_FR.map(([q,r],i)=>(
                  <button key={i} onClick={()=>setPer({quarter:i})} style={{padding:"8px 4px",borderRadius:10,fontSize:11,fontFamily:"inherit",cursor:"pointer",textAlign:"center",border:`1px solid ${periode.quarter===i?(level?.c||C.accent):C.border}`,background:periode.quarter===i?(level?.c||C.accent)+"22":"transparent",color:periode.quarter===i?(level?.c||C.accent):C.muted,fontWeight:periode.quarter===i?700:400}}>{q}<div style={{fontSize:9,color:C.faint,marginTop:1}}>{r}</div></button>
                ))}
              </div>
            )}
            <div style={{display:"flex",alignItems:"center",gap:10}}>
              <div style={{flex:1}}>
                <div style={{fontSize:10,color:C.muted,marginBottom:4}}>Date de clôture (auto, éditable)</div>
                <input type="date" value={dateCloture} onChange={e=>setDateCloture(e.target.value)} style={{width:"100%",boxSizing:"border-box",background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:8,borderRadius:9,fontSize:12,fontFamily:"inherit",outline:"none"}}/>
              </div>
              <div style={{textAlign:"right",fontSize:11,color:C.muted,paddingTop:14}}>{periodeLabel(periode)}</div>
            </div>
          </div>
        )}

        <div style={{marginBottom:16}}>
          <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:9}}>Statut</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:7}}>
            {OBJ_STATUSES.map(({k,c,icon})=>{
              const sel=statut===k;
              return (
                <button key={k} onClick={()=>setStatut(k)} style={{
                  display:"flex",alignItems:"center",justifyContent:"center",gap:5,
                  padding:"8px 6px",borderRadius:11,fontSize:11.5,fontWeight:sel?700:500,fontFamily:"inherit",cursor:"pointer",
                  border:`1px solid ${sel?c:C.border}`,
                  background:sel?`linear-gradient(180deg, ${c}2e, ${c}14)`:"transparent",
                  color:sel?c:C.muted,
                  boxShadow:sel?`0 0 14px ${c}33`:"none",transition:TR,
                }}>
                  <span style={{fontSize:13,filter:sel?`drop-shadow(0 0 4px ${c}aa)`:"grayscale(0.4) opacity(0.7)"}}>{icon}</span>
                  <span style={{whiteSpace:"nowrap"}}>{k}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{marginBottom:14}}>
          <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Sphères</div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            {Object.entries(SPACES).map(([sp,{c,icon}])=>{
              const sel=spaces.includes(sp);
              return <button key={sp} onClick={()=>setSpaces(s=>s.includes(sp)?s.filter(x=>x!==sp):[...s,sp])} style={{padding:"5px 12px",borderRadius:999,fontSize:12,border:`1px solid ${sel?c:C.border}`,background:sel?c+"20":"transparent",color:sel?c:C.muted,fontFamily:"inherit",cursor:"pointer"}}>{icon} {sp}</button>;
            })}
          </div>
        </div>

        {parentOptions.length>0&&(()=>{
          const pc = parentLevel?.c || C.accent;
          return (
            <div style={{marginBottom:16}}>
              <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:9}}>
                <span style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em"}}>Rattaché à l'objectif</span>
                <span style={{fontSize:10,fontWeight:700,color:pc,padding:"2px 8px",borderRadius:999,background:`${pc}1f`,border:`1px solid ${pc}40`}}>{parentLevel?.icon} {parentLevel?.label}</span>
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                <button onClick={()=>setParentId("")} style={{display:"flex",alignItems:"center",gap:10,textAlign:"left",padding:"10px 12px",borderRadius:12,border:`1px ${!parentId?"solid":"dashed"} ${!parentId?pc:C.border}`,background:!parentId?`${pc}14`:"transparent",color:!parentId?pc:C.muted,fontSize:12.5,fontFamily:"inherit",cursor:"pointer"}}>
                  <span style={{fontSize:15,opacity:0.6}}>∅</span>
                  <span>Aucun rattachement</span>
                </button>
                {parentOptions.map(p=>{
                  const sel=parentId===p.id;
                  return (
                    <button key={p.id} onClick={()=>setParentId(p.id)} style={{
                      display:"flex",alignItems:"center",gap:11,textAlign:"left",padding:"11px 13px",borderRadius:12,fontFamily:"inherit",cursor:"pointer",
                      border:`1px solid ${sel?pc:C.border}`,
                      background:sel?`linear-gradient(110deg, ${pc}24, ${pc}0a)`:C.surface3,
                      boxShadow:sel?`0 0 16px ${pc}2e`:"none",transition:TR,
                    }}>
                      <span style={{width:34,height:34,flexShrink:0,borderRadius:10,display:"inline-flex",alignItems:"center",justifyContent:"center",fontSize:18,background:`${pc}22`,border:`1px solid ${pc}44`,boxShadow:sel?`0 0 10px ${pc}55`:"none"}}>{parentLevel?.icon}</span>
                      <span style={{flex:1,minWidth:0,fontSize:12.5,fontWeight:sel?700:500,color:sel?C.text:C.muted,lineHeight:1.3,overflow:"hidden",textOverflow:"ellipsis"}}>{p.titre}</span>
                      {sel&&<span style={{color:pc,fontSize:15,flexShrink:0}}>✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {children.length>0&&(
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>↓ Décliné en ({childLevel?.label})</div>
            {children.map(ch=><div key={ch.id} style={{padding:"6px 10px",borderRadius:8,background:C.surface2,fontSize:12,color:C.muted,marginBottom:4}}>• {ch.titre}</div>)}
          </div>
        )}

        {linkedProjects.length>0&&(
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>🔴 Projets liés</div>
            {linkedProjects.map(p=><div key={p.id} style={{padding:"6px 10px",borderRadius:8,background:C.surface2,fontSize:12,color:C.text,marginBottom:4}}>• {p.name}</div>)}
          </div>
        )}

        <div style={{marginBottom:14}}>
          <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Key Results</div>
          {krs.map(kr=>(
            <KRCard key={kr.id} kr={kr}
              onUpdate={u=>setKrs(ks=>ks.map(k=>k.id===u.id?u:k))}
              onDelete={id=>setKrs(ks=>ks.filter(k=>k.id!==id))}
            />
          ))}
          {addingKR?(
            <div style={{background:C.surface3,borderRadius:12,padding:12,border:`1px solid ${C.border}`}}>
              <div style={{fontSize:11,color:C.muted,marginBottom:8,fontWeight:500}}>Nouveau Key Result</div>
              <div style={{display:"flex",flexDirection:"column",gap:8}}>
                <input placeholder="Nom du KR..." value={newKR.nom} onChange={e=>setNewKR(p=>({...p,nom:e.target.value}))}
                  style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"8px 12px",borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none"}}/>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
                  {[["depart","Départ"],["actuelle","Actuelle"],["cible","Cible"]].map(([k,l])=>(
                    <div key={k}>
                      <div style={{fontSize:10,color:C.muted,marginBottom:3}}>{l}</div>
                      <input type="number" placeholder="0" value={newKR[k]} onChange={e=>setNewKR(p=>({...p,[k]:e.target.value}))}
                        style={{width:"100%",boxSizing:"border-box",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"7px 8px",borderRadius:8,fontSize:12,fontFamily:"inherit",outline:"none"}}/>
                    </div>
                  ))}
                </div>
                <div style={{display:"flex",gap:8,marginTop:4}}>
                  <Btn onClick={addKR} variant="accent">Ajouter</Btn>
                  <Btn onClick={()=>setAddingKR(false)} variant="ghost">Annuler</Btn>
                </div>
              </div>
            </div>
          ):(
            <button onClick={()=>setAddingKR(true)} style={{background:"transparent",border:`1px dashed ${C.borderMid}`,color:C.muted,padding:"8px 14px",borderRadius:10,fontSize:12,cursor:"pointer",fontFamily:"inherit",width:"100%",marginTop:4}}>+ Key Result</button>
          )}
        </div>

        <div style={{display:"flex",flexDirection:"column",gap:8,marginTop:8}}>
          <Btn onClick={save} variant="accent" style={{width:"100%"}}>Enregistrer</Btn>
          {onRequestCloture&&(
            <Btn onClick={()=>{save();onRequestCloture(obj,levelId);}} style={{width:"100%",color:C.amber,border:`1px solid ${C.amber}55`,background:`${C.amber}10`}}>🔒 Clôturer l'OKR</Btn>
          )}
          {confirmDel
            ?<Btn onClick={()=>{onDelete(obj.id);onClose();}} style={{width:"100%",color:C.red,border:`1px solid ${C.red}44`}}>Confirmer suppression ✕</Btn>
            :<Btn onClick={()=>setConfirmDel(true)} style={{width:"100%",color:C.red,border:`1px solid ${C.red}44`}}>Supprimer</Btn>
          }
        </div>
      </div>
    </div>
  );
}

// ── ClotureModal — questions de bilan + archivage de l'OKR
function ClotureModal({ obj, levelId, onArchive, onClose }) {
  const lv = LEVELS.find(l => l.id === levelId);
  const p = krsProgress(obj.krs || []);
  const reached = p !== null && p >= 100;
  const [outcome, setOutcome] = useState(isObjAchieved(obj.statut) ? "Atteint" : reached ? "Atteint" : isObjClosed(obj.statut) ? obj.statut : "Atteint");
  const a0 = obj.clotureAnswers || {};
  const [why, setWhy]       = useState(a0.why || "");
  const [learned, setLearned] = useState(a0.learned || "");
  const [how, setHow]       = useState(a0.how || "");
  const [failWhy, setFailWhy] = useState(a0.failWhy || "");
  const failed = outcome === "Échoué" || outcome === "Abandonné";
  const OUTCOMES = [["Atteint",C.green,"🏆"],["Échoué",C.red,"💥"],["Abandonné",C.red,"🏳️"]];
  const field = (label, value, onChange, ph) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, color: C.muted, marginBottom: 6, fontWeight: 500 }}>{label}</div>
      <textarea value={value} onChange={e => onChange(e.target.value)} placeholder={ph} rows={2}
        style={{ width: "100%", boxSizing: "border-box", background: C.surface2, border: `1px solid ${C.border}`, color: C.text, padding: "9px 12px", borderRadius: 10, fontSize: 13, fontFamily: "inherit", outline: "none", resize: "vertical" }} />
    </div>
  );
  const archive = () => {
    onArchive(obj.id, levelId, {
      statut: outcome,
      clotureAnswers: { why: why.trim(), learned: learned.trim(), how: how.trim(), failWhy: failWhy.trim() },
      clotureDate: todayStr(),
      clotureProgress: p,
    });
  };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(5,4,15,0.72)", backdropFilter: "blur(6px)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={e => e.stopPropagation()} className="slide-up" style={{ width: "100%", maxWidth: 480, background: C.surface, borderRadius: 22, border: `1px solid ${C.amber}55`, padding: 22, maxHeight: "calc(90vh * var(--zk))", overflowY: "auto", boxShadow: `0 24px 60px rgba(0,0,0,0.55), 0 0 40px ${C.amber}22` }}>
        <div style={{ fontSize: 10, color: C.amber, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: 4 }}>🔒 Clôture · {lv?.icon} {lv?.label}</div>
        <div style={{ fontSize: 17, fontWeight: 700, color: C.text, marginBottom: 16 }}>{obj.titre}</div>

        <div style={{ fontSize: 11, color: C.muted, marginBottom: 8 }}>Résultat final</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          {OUTCOMES.map(([k, c, ic]) => (
            <button key={k} onClick={() => setOutcome(k)} style={{ flex: 1, padding: "10px 6px", borderRadius: 12, fontSize: 12, fontWeight: outcome === k ? 700 : 500, fontFamily: "inherit", cursor: "pointer", border: `1px solid ${outcome === k ? c : C.border}`, background: outcome === k ? `${c}22` : "transparent", color: outcome === k ? c : C.muted }}>{ic} {k}</button>
          ))}
        </div>

        {field("Pourquoi avoir créé cet OKR ?", why, setWhy, "L'intention de départ...")}
        {field("Qu'as-tu appris de cet OKR ?", learned, setLearned, "Le principal apprentissage...")}
        {!failed
          ? field("Grâce à quelle action / habitude principale ?", how, setHow, "Le levier clé de la réussite...")
          : field("Pourquoi échoué / abandonné ?", failWhy, setFailWhy, "La cause principale...")}

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
          <Btn onClick={archive} variant="accent" style={{ width: "100%", background: C.amber, color: "#1a1200" }}>🔒 Clôturer & archiver</Btn>
          <Btn onClick={onClose} variant="ghost" style={{ width: "100%" }}>Annuler</Btn>
        </div>
      </div>
    </div>
  );
}

// Art de fond par niveau (basé sur l'émoji du niveau). Bandeau dédié, rien ne passe dessus.
function LevelArt({ levelId, color, reached, idKey, fit = "slice" }) {
  const lc = color;
  const glow = reached ? C.green : color;
  const id = `${levelId}-${idKey}`;
  const pa = fit === "meet" ? "xMidYMid meet" : fit === "cover" ? "xMidYMid slice" : "xMidYMax slice";
  const svg = { display: "block", width: "100%", height: "100%" };
  const Star = ({ x, y, r }) => <circle cx={x} cy={y} r={r} fill={glow} />;

  if (levelId === "mensuel") return ( // 🗻 montagnes
    <svg viewBox="0 0 300 110" preserveAspectRatio={pa} style={svg}>
      <defs>
        <linearGradient id={`mt-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={`${lc}55`} /><stop offset="100%" stopColor={`${lc}10`} /></linearGradient>
      </defs>
      <circle cx="252" cy="26" r="9" fill={`${glow}26`} /><circle cx="252" cy="26" r="5.5" fill={glow} opacity="0.9" />
      <path d="M0,110 L58,58 L108,80 L160,44 L214,74 L262,52 L300,78 L300,110 Z" fill={`${lc}1a`} />
      <path d="M0,110 L48,72 L100,40 L150,66 L196,30 L246,64 L300,48 L300,110 Z" fill={`url(#mt-${id})`} stroke={`${lc}40`} strokeWidth="0.7" />
      <path d="M196,30 L186,46 L206,46 Z" fill={glow} opacity="0.95" />
      <path d="M100,40 L92,52 L108,52 Z" fill={`${glow}cc`} />
      <path d="M0,110 L72,82 L138,64 L190,80 L252,60 L300,80 L300,110 Z" fill="rgba(0,0,0,0.34)" />
    </svg>
  );
  if (levelId === "trimestriel") return ( // 🌍 planète
    <svg viewBox="0 0 300 110" preserveAspectRatio={pa} style={svg}>
      <defs>
        <radialGradient id={`atm-${id}`} cx="50%" cy="100%" r="70%"><stop offset="55%" stopColor={`${lc}00`} /><stop offset="85%" stopColor={`${glow}26`} /><stop offset="100%" stopColor={`${glow}00`} /></radialGradient>
        <radialGradient id={`pl-${id}`} cx="38%" cy="34%" r="80%"><stop offset="0%" stopColor={`${lc}40`} /><stop offset="100%" stopColor={`${lc}0d`} /></radialGradient>
      </defs>
      <rect x="0" y="0" width="300" height="110" fill={`url(#atm-${id})`} />
      <Star x="40" y="26" r="1.6" /><Star x="250" y="20" r="2.2" /><Star x="200" y="36" r="1.2" /><Star x="80" y="44" r="1.3" />
      <circle cx="150" cy="178" r="128" fill={`url(#pl-${id})`} stroke={`${lc}55`} strokeWidth="1" />
      <path d="M44,92 Q150,74 256,92" fill="none" stroke={`${lc}55`} strokeWidth="0.8" />
      <path d="M30,108 Q150,86 270,108" fill="none" stroke={`${lc}40`} strokeWidth="0.8" />
      <path d="M150,52 Q96,98 150,150" fill="none" stroke={`${lc}33`} strokeWidth="0.7" />
      <path d="M150,52 Q204,98 150,150" fill="none" stroke={`${lc}33`} strokeWidth="0.7" />
      <ellipse cx="150" cy="96" rx="142" ry="18" fill="none" stroke={`${glow}40`} strokeWidth="0.9" />
      <circle cx="288" cy="86" r="3" fill={glow} />
    </svg>
  );
  if (levelId === "annuel") return ( // 🌌 galaxie
    <svg viewBox="0 0 300 110" preserveAspectRatio={pa} style={svg}>
      <defs>
        <radialGradient id={`neb-${id}`} cx="52%" cy="62%" r="60%"><stop offset="0%" stopColor={`${lc}40`} /><stop offset="100%" stopColor={`${lc}00`} /></radialGradient>
        <radialGradient id={`core-${id}`} cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="#fff" /><stop offset="40%" stopColor={glow} /><stop offset="100%" stopColor={`${glow}00`} /></radialGradient>
      </defs>
      <ellipse cx="158" cy="68" rx="150" ry="46" fill={`url(#neb-${id})`} />
      <path d="M20,74 Q110,30 168,62 Q224,90 296,58" fill="none" stroke={`${lc}66`} strokeWidth="1" />
      <path d="M16,58 Q120,92 170,64 Q226,40 300,72" fill="none" stroke={`${lc}3a`} strokeWidth="0.9" />
      <ellipse cx="158" cy="64" rx="16" ry="9" fill={`url(#core-${id})`} />
      {[[42,40,2],[84,26,1.4],[120,50,1.6],[176,28,2.1],[214,46,1.4],[150,64,1.4],[96,70,1.6],[244,62,1.4],[60,58,1.3],[268,34,1.6],[30,90,1.2]].map(([x,y,r],i)=><Star key={i} x={x} y={y} r={r} />)}
    </svg>
  );
  return ( // 👁️ œil (Long Terme — vision)
    <svg viewBox="0 0 300 110" preserveAspectRatio={pa} style={svg}>
      <defs>
        <radialGradient id={`iris-${id}`} cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor={`${glow}`} /><stop offset="55%" stopColor={`${lc}55`} /><stop offset="100%" stopColor={`${lc}14`} /></radialGradient>
      </defs>
      <Star x="46" y="30" r="1.5" /><Star x="256" y="30" r="1.5" /><Star x="150" y="14" r="1.3" />
      <path d="M8,66 Q150,2 292,66 Q150,128 8,66 Z" fill={`${lc}10`} stroke={`${lc}45`} strokeWidth="0.9" />
      {Array.from({length:14}).map((_,i)=>{const a=(i/14)*Math.PI*2;return <line key={i} x1={150+Math.cos(a)*16} y1={66+Math.sin(a)*16} x2={150+Math.cos(a)*32} y2={66+Math.sin(a)*32} stroke={`${lc}33`} strokeWidth="0.7" />;})}
      <circle cx="150" cy="66" r="32" fill={`url(#iris-${id})`} stroke={`${lc}66`} strokeWidth="0.9" />
      <circle cx="150" cy="66" r="12" fill="#05040f" />
      <circle cx="150" cy="66" r="12" fill="none" stroke={glow} strokeWidth="1" />
      <circle cx="142" cy="58" r="4" fill={`${glow}cc`} />
    </svg>
  );
}

function ObjectifCard({ obj, levelColor, levelId, allGoals, onOpenEdit }) {
  const krs = obj.krs||[];
  const avgPct = krsProgress(krs);
  const reached = avgPct!==null && avgPct>=100;
  const isDone = isObjAchieved(obj.statut);
  const parentLevelId = LEVEL_PARENT[levelId];
  const parentLevel   = LEVELS.find(l=>l.id===parentLevelId);
  const parentObj     = obj.parentId?(allGoals[parentLevelId]||[]).find(p=>p.id===obj.parentId):null;
  const childLevelId  = LEVEL_CHILD[levelId];
  const childCount    = childLevelId?(allGoals[childLevelId]||[]).filter(o=>o.parentId===obj.id).length:0;
  const accent = isDone ? C.green : levelColor;
  const doneKr = krs.filter(k=>krPct(k)>=100).length;
  const isMtn = levelId==="mensuel";
  const artFit = isMtn ? "slice" : "cover";
  const artMask = isMtn
    ? "radial-gradient(125% 145% at 50% 112%, #000 54%, rgba(0,0,0,0) 100%)"
    : "radial-gradient(ellipse 86% 86% at 50% 46%, #000 36%, rgba(0,0,0,0) 88%)";
  const TS = "0 1px 6px rgba(0,0,0,0.6)";
  return (
    <div onClick={()=>onOpenEdit(obj)} style={{
      position:"relative", overflow:"hidden", borderRadius:18, minHeight:248,
      display:"flex", flexDirection:"column", cursor:"pointer", opacity:isDone?0.62:1,
      background:`linear-gradient(180deg, ${levelColor}18, ${C.surface2} 58%)`,
      border:`1px solid ${levelColor}30`, boxShadow:`0 0 16px ${levelColor}18`,
    }}>
      {/* Art en fond pleine carte, fondu (émerge du fond), décalé vers le bas */}
      <div style={{position:"absolute", inset:0, zIndex:0, transform:"translateY(16%)", WebkitMaskImage:artMask, maskImage:artMask}}>
        <LevelArt levelId={levelId} color={levelColor} reached={reached} idKey={obj.id} fit={artFit} />
      </div>

      {/* Contenu par-dessus */}
      <div style={{position:"relative", zIndex:1, display:"flex", flexDirection:"column", flex:1, padding:"15px 16px 12px"}}>
        {/* Haut : % / statut (pas d'emoji sur les cartes) */}
        <div style={{display:"flex", alignItems:"center", justifyContent:"flex-end", marginBottom:9, minHeight:22}}>
          {avgPct!==null
            ? <span style={{fontFamily:"var(--font-display)", fontSize:22, fontWeight:800, color:accent, fontVariantNumeric:"tabular-nums", lineHeight:1, textShadow:TS}}>{reached?"🏔 ":""}{avgPct}<span style={{fontSize:13}}>%</span></span>
            : <StatusPill statut={obj.statut}/>}
        </div>

        {/* Titre */}
        <div style={{fontSize:14.5, fontWeight:700, color:isDone?C.muted:C.text, textDecoration:isDone?"line-through":"none", lineHeight:1.32, overflow:"hidden", textOverflow:"ellipsis", display:"-webkit-box", WebkitLineClamp:3, WebkitBoxOrient:"vertical", textShadow:TS}}>{obj.titre}</div>

        <div style={{flex:1, minHeight:36}} />

        {/* Barre de progression */}
        {avgPct!==null&&(
          <div style={{height:5, borderRadius:3, background:"rgba(0,0,0,0.5)", overflow:"hidden"}}>
            <div style={{height:"100%", width:`${avgPct}%`, background:`linear-gradient(90deg, ${levelColor}, ${accent})`, borderRadius:3, boxShadow:`0 0 8px ${accent}66`, transition:"width 0.5s"}}/>
          </div>
        )}

      </div>
    </div>
  );
}

// ── LIFE PLAN — tout le plan sur un écran : Long Terme → Annuel → Trimestre → Mensuel → projets liés.
// Arbre vertical repliable (pas de défilement horizontal), résultats clés et projets visibles sous chaque objectif.
const LP_MATRICE_COLOR = { ui: "red", uni: "amber", nui: "blue", nuni: "faint" };
const lpDate = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");

function LifePlanTree({ goals, onOpenEdit }) {
  const [showArch, setShowArch] = useState(false);
  const [openMap, setOpenMap] = useState({});
  const [editTodoId, setEditTodoId] = useState(null);
  const { todos, updateTodo, deleteTodo, toggleDone } = useTodos();
  const editTodo = editTodoId ? todos.find(t => t.id === editTodoId) : null;

  const live = l => (goals[l] || []).filter(o => !o.archived);
  const childrenOf = (o, level) => (LEVEL_CHILD[level] ? live(LEVEL_CHILD[level]).filter(c => c.parentId === o.id) : []);

  // Projets (hors récurrentes) rattachés à un objectif mensuel vivant ; les autres = « sans objectif »
  const liveMensuelIds = new Set(live("mensuel").map(o => o.id));
  const projects = todos.filter(t => t.gtd === "projet" && !t.recurrence?.enabled);
  const byGoal = {};
  projects.forEach(p => { const g = todoGoalId(p); if (g && liveMensuelIds.has(g)) (byGoal[g] = byGoal[g] || []).push(p); });
  const orphans = projects.filter(p => !p.done && !liveMensuelIds.has(todoGoalId(p)));

  // Racines : les Long Terme + tout objectif dont le parent n'existe plus
  const roots = [
    ...live("lt").map(o => ({ o, level: "lt" })),
    ...["annuel", "trimestriel", "mensuel"].flatMap(l =>
      live(l).filter(o => !live(LEVEL_PARENT[l]).some(p => p.id === o.parentId)).map(o => ({ o, level: l }))),
  ];

  const allIds = [];
  const collect = (o, level) => { allIds.push(o.id); childrenOf(o, level).forEach(c => collect(c, LEVEL_CHILD[level])); };
  roots.forEach(r => collect(r.o, r.level));

  const archived = ["lt", "annuel", "trimestriel", "mensuel"].flatMap(lvl => (goals[lvl] || []).filter(o => o.archived).map(o => ({ o, lvl })))
    .sort((a, b) => (b.o.clotureDate || "").localeCompare(a.o.clotureDate || ""));

  const defaultOpen = (o, level) => (level === "mensuel" ? o.statut === "En cours" || o.statut === "C'est chaud" : !isObjClosed(o.statut));
  const isOpen = (o, level) => (openMap[o.id] !== undefined ? openMap[o.id] : defaultOpen(o, level));
  const toggle = (o, level) => setOpenMap(m => ({ ...m, [o.id]: !isOpen(o, level) }));
  const setAll = v => setOpenMap(Object.fromEntries(allIds.map(id => [id, v])));

  const runningCount = ["lt", "annuel", "trimestriel", "mensuel"].reduce((n, l) => n + live(l).filter(o => o.statut === "En cours").length, 0);
  const linkedCount = Object.values(byGoal).flat().filter(p => !p.done).length;

  const Chip = ({ children, c = C.muted }) => (
    <span style={{ fontSize: 11, fontWeight: 700, color: c, background: `${c}1c`, border: `1px solid ${c}33`, borderRadius: 999, padding: "3px 10px", whiteSpace: "nowrap" }}>{children}</span>
  );

  const renderProject = p => {
    const mc = C[LP_MATRICE_COLOR[p.matrice]] || C.faint;
    const st = PROJ_STATUTS[getProjectStatus(p)];
    const subs = p.sousTaches || [];
    const subDone = subs.filter(s => s.done).length;
    return (
      <div key={p.id} onClick={() => setEditTodoId(p.id)} title="Ouvrir le projet" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 9, padding: "8px 11px", borderRadius: 11, background: C.surface3, border: `1px solid ${C.border}`, opacity: p.done ? 0.55 : 1 }}>
        <span title={MATRICES[p.matrice]?.label || "Sans matrice"} style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0, background: mc, boxShadow: `0 0 6px ${mc}99` }} />
        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: C.text, lineHeight: 1.3, textDecoration: p.done ? "line-through" : "none" }}>{p.name}</span>
        {subs.length > 0 && <span style={{ fontSize: 10.5, color: C.muted, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>{subDone}/{subs.length}</span>}
        <span style={{ fontSize: 10.5, color: C.muted, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>{p.dateDebut && p.dateDebut !== p.dateFin ? `${lpDate(p.dateDebut)} → ` : ""}{lpDate(p.dateFin)}</span>
        {p.done
          ? <span style={{ fontSize: 11, color: C.green, flexShrink: 0 }}>✓</span>
          : <span style={{ fontSize: 10, fontWeight: 700, color: st.c, flexShrink: 0 }}>{st.label}</span>}
      </div>
    );
  };

  const renderNode = (o, level) => {
    const lv = LEVELS.find(l => l.id === level);
    const kids = childrenOf(o, level);
    const projs = level === "mensuel" ? (byGoal[o.id] || []).slice().sort((a, b) => (a.done - b.done) || (a.dateFin || "").localeCompare(b.dateFin || "")) : [];
    const p = krsProgress(o.krs || []);
    const reached = p !== null && p >= 100;
    const closed = isObjClosed(o.statut);
    const open = isOpen(o, level);
    const hasBody = kids.length > 0 || (o.krs || []).length > 0 || projs.length > 0;
    const ac = reached ? C.green : lv.c;
    const periode = periodeLabel(o.periode);
    return (
      <div key={o.id}>
        <div style={{ borderRadius: 16, background: `linear-gradient(110deg, ${lv.c}22, ${C.surface2} 68%)`, border: `1px solid ${lv.c}44`, boxShadow: `0 0 18px ${lv.c}14`, opacity: closed && !reached ? 0.65 : 1, overflow: "hidden" }}>
          <div onClick={() => hasBody && toggle(o, level)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 12px 11px 14px", cursor: hasBody ? "pointer" : "default" }}>
            <span style={{ fontSize: 15, flexShrink: 0, filter: `drop-shadow(0 0 5px ${lv.c}aa)` }}>{lv.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 9.5, fontWeight: 800, color: lv.c, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 2 }}>
                {lv.label}{periode ? ` · ${periode}` : ""}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: C.text, lineHeight: 1.3, textDecoration: closed && !reached ? "line-through" : "none" }}>{o.titre}</div>
            </div>
            {p !== null
              ? <span style={{ flexShrink: 0, fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 800, color: ac, fontVariantNumeric: "tabular-nums" }}>{reached ? "🏆" : ""}{p}<span style={{ fontSize: 10 }}>%</span></span>
              : <StatusPill statut={o.statut} />}
            <button aria-label="Modifier l'objectif" title="Modifier" onClick={e => { e.stopPropagation(); onOpenEdit(o, level); }}
              style={{ flexShrink: 0, width: 32, height: 32, borderRadius: 10, border: `1px solid ${C.border}`, background: "transparent", color: C.muted, cursor: "pointer", fontSize: 12, fontFamily: "inherit" }}>✏️</button>
            {hasBody && <span style={{ flexShrink: 0, color: C.muted, fontSize: 11, width: 12, textAlign: "center" }}>{open ? "▲" : "▼"}</span>}
          </div>
          {p !== null && (
            <div style={{ height: 3, background: "rgba(0,0,0,0.35)" }}>
              <div style={{ height: "100%", width: `${Math.min(100, p)}%`, background: `linear-gradient(90deg, ${lv.c}, ${ac})`, transition: "width .4s" }} />
            </div>
          )}
          {open && ((o.krs || []).length > 0 || projs.length > 0) && (
            <div style={{ padding: "10px 14px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
              {(o.krs || []).length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {(o.krs || []).map(kr => {
                    const k = krPct(kr);
                    return (
                      <div key={kr.id}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8, fontSize: 12 }}>
                          <span style={{ flex: 1, minWidth: 0, color: C.text }}>{kr.nom}</span>
                          <span style={{ color: C.muted, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>{kr.actuelle ?? kr.depart} / {kr.cible}</span>
                          <span style={{ color: k >= 100 ? C.green : lv.c, fontWeight: 700, fontVariantNumeric: "tabular-nums", width: 38, textAlign: "right", flexShrink: 0 }}>{k}%</span>
                        </div>
                        <div style={{ height: 3, borderRadius: 2, background: "rgba(255,255,255,0.08)", marginTop: 3 }}>
                          <div style={{ height: "100%", width: `${Math.min(100, k)}%`, background: k >= 100 ? C.green : lv.c, borderRadius: 2 }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {projs.length > 0 && (
                <div>
                  <div style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 6 }}>🔴 Projets · {projs.filter(x => !x.done).length} à faire</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>{projs.map(renderProject)}</div>
                </div>
              )}
            </div>
          )}
        </div>
        {open && kids.length > 0 && (
          <div style={{ marginLeft: 14, paddingLeft: 12, borderLeft: `1.5px solid ${lv.c}55`, display: "flex", flexDirection: "column", gap: 9, marginTop: 9 }}>
            {kids.map(c => renderNode(c, LEVEL_CHILD[level]))}
          </div>
        )}
      </div>
    );
  };

  const btn = { background: C.surface2, color: C.muted, border: `1px solid ${C.border}`, borderRadius: 999, padding: "6px 13px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" };

  return (
    <div style={{ width: "100%" }}>
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 800, color: C.text, letterSpacing: "-0.01em" }}>🌳 Life Plan</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>Du Long Terme au mensuel, avec résultats clés et projets liés. Touche une carte pour la déplier.</div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <Chip c={C.accent}>{runningCount} en cours</Chip>
        <Chip c={C.purple}>{linkedCount} projet{linkedCount > 1 ? "s" : ""} lié{linkedCount > 1 ? "s" : ""}</Chip>
        {orphans.length > 0 && <Chip c={C.amber}>{orphans.length} sans objectif</Chip>}
        <span style={{ flex: 1 }} />
        <button onClick={() => setAll(true)} style={btn}>Tout déplier</button>
        <button onClick={() => setAll(false)} style={btn}>Tout replier</button>
      </div>

      {roots.length === 0
        ? <div style={{ fontSize: 13, color: C.muted, textAlign: "center", padding: "48px 0" }}>Aucun objectif. Crée-en et relie-les via « Lié à » entre chronologies.</div>
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 460px), 1fr))", gap: 12, alignItems: "start" }}>{roots.map(r => renderNode(r.o, r.level))}</div>}

      {orphans.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <div style={{ fontSize: 10, fontWeight: 800, color: C.amber, textTransform: "uppercase", letterSpacing: "0.09em", marginBottom: 4 }}>⚠️ Projets sans objectif mensuel en cours</div>
          <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 8 }}>Touche un projet pour l'ouvrir : planifier, modifier, le rattacher à un objectif mensuel.</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 380px), 1fr))", gap: 5 }}>{orphans.map(renderProject)}</div>
        </div>
      )}

      {editTodo && (
        <EditModal item={editTodo} onSave={p => updateTodo(editTodo.id, p)} onDelete={id => deleteTodo(id)} onToggleDone={id => toggleDone(id)} onClose={() => setEditTodoId(null)} />
      )}

      {/* ── ARCHIVE — OKR clôturés (anciens objectifs + key results) */}
      {archived.length > 0 && (
        <div style={{ marginTop: 28, borderTop: `1px solid ${C.border}`, paddingTop: 18 }}>
          <button onClick={() => setShowArch(s => !s)} style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0, marginBottom: showArch ? 14 : 0 }}>
            <span style={{ fontSize: 14, fontWeight: 800, color: C.text }}>📦 Archive</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: C.muted, background: C.surface3, borderRadius: 999, padding: "2px 9px" }}>{archived.length}</span>
            <span style={{ color: C.muted, fontSize: 12 }}>{showArch ? "▲" : "▼"}</span>
          </button>
          {showArch && (
            <div className="goals-grid">
              {archived.map(({ o, lvl }) => {
                const lv = LEVELS.find(l => l.id === lvl);
                const oc = STATUTS[o.statut] || { c: C.muted };
                const a = o.clotureAnswers || {};
                return (
                  <div key={o.id} onClick={() => onOpenEdit(o, lvl)} style={{ cursor: "pointer", borderRadius: 16, padding: "13px 15px", background: C.surface2, border: `1px solid ${C.border}`, opacity: 0.96 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: C.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.titre}</span>
                      <StatusPill statut={o.statut} />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: C.muted, marginBottom: 8 }}>
                      <span>{periodeLabel(o.periode) || lv?.label}</span>
                      {o.clotureProgress != null && <span style={{ color: oc.c, fontWeight: 700 }}>· {o.clotureProgress}%</span>}
                      {o.clotureDate && <span style={{ marginLeft: "auto", color: C.faint }}>clôturé {o.clotureDate}</span>}
                    </div>
                    {(o.krs || []).length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 3, marginBottom: a.why || a.learned ? 8 : 0 }}>
                        {(o.krs || []).map(kr => (
                          <div key={kr.id} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5 }}>
                            <span style={{ width: 6, height: 6, borderRadius: "50%", flexShrink: 0, background: krPct(kr) >= 100 ? C.green : C.muted }} />
                            <span style={{ flex: 1, minWidth: 0, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{kr.nom}</span>
                            <span style={{ color: C.faint, fontVariantNumeric: "tabular-nums" }}>{krPct(kr)}%</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {(a.why || a.learned || a.how || a.failWhy) && (
                      <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 8, display: "flex", flexDirection: "column", gap: 5 }}>
                        {a.why && <div style={{ fontSize: 11 }}><span style={{ color: C.faint }}>Pourquoi : </span><span style={{ color: C.muted }}>{a.why}</span></div>}
                        {a.learned && <div style={{ fontSize: 11 }}><span style={{ color: C.faint }}>Appris : </span><span style={{ color: C.muted }}>{a.learned}</span></div>}
                        {a.how && <div style={{ fontSize: 11 }}><span style={{ color: C.green }}>Levier : </span><span style={{ color: C.muted }}>{a.how}</span></div>}
                        {a.failWhy && <div style={{ fontSize: 11 }}><span style={{ color: C.red }}>Cause : </span><span style={{ color: C.muted }}>{a.failWhy}</span></div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const OBJ_MAX_PER_LEVEL = 6;
// La Cible : 3 objectifs annuels maximum (priorisation).
const OBJ_MAX = { annuel: 3 };
// Instances montées qui tiennent une copie de lp_goals : les opérations de l'API
// (applyApiOpsToStore) les rafraîchissent pour qu'elles n'écrasent pas le nouvel état.
const _goalSubs = new Set();

function ObjectifsModule({ initialTab = "lt" }) {
  const [goals, setGoals]   = useState(()=>getLS("lp_goals",NOTION_GOALS));
  useEffect(() => { _goalSubs.add(setGoals); return () => { _goalSubs.delete(setGoals); }; }, []);
  const [tab, setTab]       = useState(initialTab);
  useEffect(()=>{ if(initialTab) setTab(initialTab); }, [initialTab]);
  const [newTitre, setNewTitre] = useState("");
  const [newSpaces, setNewSpaces] = useState([]);
  const [newParentId, setNewParentId] = useState("");
  const [editObj, setEditObj]   = useState(null);
  const [editLevel, setEditLevel] = useState("lt");
  const [showAdd, setShowAdd]   = useState(false);
  const [cloture, setCloture]   = useState(null); // { obj, lvl }
  const [toast, setToast]       = useState(null); // { id, lvl, prev }
  const toastTimer = useRef(null);
  const openEdit = (o, lvl) => { setEditObj(o); setEditLevel(lvl); };
  const save = d=>{setGoals(d);setLS("lp_goals",d);};
  const level = LEVELS.find(l=>l.id===tab);
  const items = (goals[tab]||[]).filter(o=>!o.archived);
  const parentLevelId = LEVEL_PARENT[tab];
  const parentLevel   = LEVELS.find(l=>l.id===parentLevelId);
  const parentOptions = parentLevelId?(goals[parentLevelId]||[]).filter(o=>isGoalRunning(o,todayStr())):[];
  const atMax = items.length >= (OBJ_MAX[tab] || OBJ_MAX_PER_LEVEL);
  const add = () => {
    if(!newTitre.trim() || atMax) return;
    const obj={id:uid(),titre:newTitre.trim(),statut:"Ça arrive",spaces:newSpaces,krs:[],...(newParentId?{parentId:newParentId}:{})};
    save({...goals,[tab]:[...(goals[tab]||[]),obj]}); setNewTitre(""); setNewSpaces([]); setNewParentId(""); setShowAdd(false);
  };
  const activeCount = items.filter(o=>!isObjClosed(o.statut)).length;
  const doneCount   = items.filter(o=>isObjAchieved(o.statut)).length;
  useEffect(()=>()=>{ if(toastTimer.current) clearTimeout(toastTimer.current); },[]);
  const [monthReview, setMonthReview] = useState(null); // 'YYYY-MM'
  const [periodReview, setPeriodReview] = useState(null); // { level, key }
  const [reviewVer, setReviewVer] = useState(0);
  const archiveObj = (id, lvl, patch) => {
    const cur = (goals[lvl]||[]).find(o=>o.id===id);
    const next = {...goals,[lvl]:(goals[lvl]||[]).map(o=>o.id===id?{...o,...patch,archived:true}:o)};
    save(next);
    setCloture(null); setEditObj(null);
    if(toastTimer.current) clearTimeout(toastTimer.current);
    // Dernier OKR mensuel du mois clôturé → on propose la review du mois.
    const mk = lvl==="mensuel" ? okrMonthKey(cur) : null;
    setToast({ id, lvl, prev: cur, reviewMonth: mk && monthOkrsAllClosed(next, mk) ? mk : null });
    toastTimer.current = setTimeout(()=>setToast(null), 10000);
  };
  const undoArchive = () => {
    if(!toast) return;
    save({...goals,[toast.lvl]:(goals[toast.lvl]||[]).map(o=>o.id===toast.id?toast.prev:o)});
    if(toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
  };
  return (
    <div className="theme-light" style={{minHeight:"calc(100dvh * var(--zk))"}}>
      <CFHeader eyebrow="Vision &amp; cap" title="Objectifs" />
      <div style={{padding:"4px 16px 100px"}}>
        <div style={{display:"flex",gap:6,overflowX:"auto",marginBottom:20,paddingBottom:4}}>
          {(() => { const lp=tab==="lifeplan"; return (
            <button onClick={()=>setTab("lifeplan")} style={{flexShrink:0,padding:"8px 16px",borderRadius:999,fontSize:12,fontFamily:"inherit",cursor:"pointer",border:`1px solid ${lp?C.accent:C.borderMid}`,background:lp?GRAD:C.surface2,color:lp?"#fff":C.accent,fontWeight:700,display:"flex",alignItems:"center",gap:6,boxShadow:lp?GLOW_SM:"none"}}>
              <span>🌳</span><span>Life Plan</span>
            </button>
          );})()}
          {(() => { const rv=tab==="review"; return (
            <button onClick={()=>setTab("review")} style={{flexShrink:0,padding:"8px 16px",borderRadius:999,fontSize:12,fontFamily:"inherit",cursor:"pointer",border:`1px solid ${rv?C.accent:C.borderMid}`,background:rv?GRAD:C.surface2,color:rv?"#fff":C.accent,fontWeight:700,display:"flex",alignItems:"center",gap:6,boxShadow:rv?GLOW_SM:"none"}}>
              <span>🧭</span><span>Review</span>
            </button>
          );})()}
          {LEVELS.map(l=>{
            const cnt=(goals[l.id]||[]).filter(o=>!isObjClosed(o.statut)&&!o.archived).length;
            const active=tab===l.id;
            return (
              <button key={l.id} onClick={()=>setTab(l.id)} style={{flexShrink:0,padding:"8px 16px",borderRadius:999,fontSize:12,fontFamily:"inherit",border:`1px solid ${active?l.c:C.border}`,background:active?l.c+"18":C.surface2,color:active?l.c:C.muted,fontWeight:active?600:400,display:"flex",alignItems:"center",gap:6}}>
                <span>{l.icon}</span><span>{l.label}</span>
                {cnt>0&&<span style={{background:l.c+"30",color:l.c,padding:"1px 7px",borderRadius:999,fontSize:10,fontWeight:700}}>{cnt}</span>}
              </button>
            );
          })}
        </div>

        {tab==="review" ? (
          <ReviewTimeline goals={goals} version={reviewVer} onOpen={(level,key)=>setPeriodReview({level,key})} />
        ) : tab==="lifeplan" ? (
          <LifePlanTree goals={goals} onOpenEdit={openEdit} />
        ) : (<>
        {/* En-tête niveau + crayon d'ajout */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
          <span style={{fontSize:14,fontWeight:700,color:level.c,display:"flex",alignItems:"center",gap:8}}>
            <span style={{fontSize:17,filter:`drop-shadow(0 0 5px ${level.c}aa)`}}>{level.icon}</span>{level.label}
            <span style={{fontSize:10,fontWeight:700,color:atMax?C.amber:C.faint,fontVariantNumeric:"tabular-nums"}}>{items.length}/{(OBJ_MAX[tab] || OBJ_MAX_PER_LEVEL)}</span>
          </span>
          <button className="tap44" aria-label="Ajouter un objectif" onClick={()=>{ if(!atMax) setShowAdd(s=>!s); }} title={atMax?`Maximum ${(OBJ_MAX[tab] || OBJ_MAX_PER_LEVEL)} atteint`:"Ajouter un objectif"} style={{width:38,height:38,borderRadius:12,cursor:atMax?"not-allowed":"pointer",fontFamily:"inherit",fontSize:15,display:"inline-flex",alignItems:"center",justifyContent:"center",border:`1px solid ${showAdd?C.accent:C.borderMid}`,background:showAdd?GRAD:C.surface2,color:atMax?C.faint:showAdd?"#fff":C.accent,opacity:atMax?0.5:1,boxShadow:showAdd?GLOW_SM:"none"}}>{showAdd?"✕":"✏️"}</button>
        </div>
        {atMax&&<div style={{fontSize:12,color:C.amber,marginBottom:14}}>⚠️ Maximum {(OBJ_MAX[tab] || OBJ_MAX_PER_LEVEL)} objectifs {level.label.toLowerCase()} par période. Clôture ou supprime-en un pour en ajouter.</div>}
        {showAdd&&!atMax&&(
          <div className="slide-up" style={{background:C.surface2,border:`1px solid ${C.borderMid}`,borderRadius:18,padding:16,marginBottom:20}}>
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            <Input value={newTitre} onChange={setNewTitre} onKeyDown={e=>e.key==="Enter"&&add()} placeholder="Titre de l'objectif..." autoFocus/>
            {parentOptions.length>0&&(
              <div>
                <div style={{fontSize:10,color:C.muted,marginBottom:6}}>↑ Lié à ({parentLevel?.label})</div>
                <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                  <button onClick={()=>setNewParentId("")} style={{padding:"5px 12px",borderRadius:999,fontSize:11,border:`1px solid ${!newParentId?C.accent:C.border}`,background:!newParentId?C.accentBg:"transparent",color:!newParentId?C.accent:C.muted,fontFamily:"inherit",cursor:"pointer"}}>Aucun</button>
                  {parentOptions.map(p=>(
                    <button key={p.id} onClick={()=>setNewParentId(p.id)} style={{padding:"5px 12px",borderRadius:999,fontSize:11,border:`1px solid ${newParentId===p.id?C.accent:C.border}`,background:newParentId===p.id?C.accentBg:"transparent",color:newParentId===p.id?C.accent:C.muted,fontFamily:"inherit",cursor:"pointer"}}>{p.titre.length>28?p.titre.slice(0,28)+"…":p.titre}</button>
                  ))}
                </div>
              </div>
            )}
            <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
              {Object.entries(SPACES).map(([sp,{c,icon}])=>{
                const sel=newSpaces.includes(sp);
                return <button key={sp} onClick={()=>setNewSpaces(s=>s.includes(sp)?s.filter(x=>x!==sp):[...s,sp])} style={{padding:"6px 12px",borderRadius:999,border:`1px solid ${sel?c:C.border}`,background:sel?c+"20":"transparent",color:sel?c:C.muted,cursor:"pointer",fontSize:12,fontFamily:"inherit"}}>{icon} {sp}</button>;
              })}
            </div>
            <Btn onClick={add} variant="accent" style={{width:"100%"}}>+ Ajouter</Btn>
          </div>
          </div>
        )}

        {items.length>0&&(
          <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:16}}>
            <span style={{fontSize:12,color:C.muted}}>{doneCount}/{items.length} terminés · {activeCount} actifs</span>
            <div style={{flex:1,maxWidth:160}}><ProgressBar value={items.length?doneCount/items.length*100:0} color={level.c}/></div>
          </div>
        )}
        {items.length===0
          ?<div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Aucun objectif {level.label.toLowerCase()}.</div>
          :<div className="goals-grid">{items.map(obj=><ObjectifCard key={obj.id} obj={obj} levelColor={level.c} levelId={tab} allGoals={goals} onOpenEdit={o=>openEdit(o,tab)}/>)}</div>
        }
        </>)}
      </div>

      {editObj&&(
        <ObjectifEditModal
          obj={editObj} levelId={editLevel} allGoals={goals}
          onUpdate={u=>{save({...goals,[editLevel]:(goals[editLevel]||[]).map(o=>o.id===u.id?u:o)});setEditObj(null);}}
          onAutoSave={u=>{const cur=getLS("lp_goals",NOTION_GOALS);save({...cur,[editLevel]:(cur[editLevel]||[]).map(o=>o.id===u.id?u:o)});}}
          onDelete={id=>{save({...goals,[editLevel]:(goals[editLevel]||[]).filter(o=>o.id!==id)});setEditObj(null);}}
          onClose={()=>setEditObj(null)}
          onRequestCloture={(o,lvl)=>setCloture({id:o.id,lvl})}
        />
      )}

      {monthReview&&<MonthlyReviewModal monthKey={monthReview} onClose={()=>setMonthReview(null)} />}
      {periodReview&&<PeriodReviewModal level={periodReview.level} pkey={periodReview.key} onClose={()=>{setPeriodReview(null);setReviewVer(v=>v+1);setGoals(getLS("lp_goals",NOTION_GOALS));}} onSaved={()=>setReviewVer(v=>v+1)} />}
      {cloture&&(()=>{ const o=(goals[cloture.lvl]||[]).find(x=>x.id===cloture.id); if(!o) return null; return (
        <ClotureModal obj={o} levelId={cloture.lvl} onArchive={archiveObj} onClose={()=>setCloture(null)} />
      );})()}

      {toast&&(
        <div key={toast.id} className="cal-toast" style={{position:"fixed",left:"50%",bottom:24,transform:"translateX(-50%)",zIndex:3000,minWidth:300,maxWidth:"92vw",borderRadius:14,overflow:"hidden",background:C.surface2,border:`1px solid ${C.amber}55`,boxShadow:`0 16px 40px rgba(0,0,0,0.5), 0 0 24px ${C.amber}33`}}>
          <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:"10px 12px",padding:"13px 16px"}}>
            <span style={{width:22,height:22,borderRadius:"50%",flexShrink:0,display:"inline-flex",alignItems:"center",justifyContent:"center",background:C.amber,color:"#1a1200",fontSize:12,fontWeight:900}}>🔒</span>
            <span style={{flex:1,minWidth:0,fontSize:13.5,fontWeight:600,color:C.text}}>OKR archivé · <span style={{color:C.muted,fontWeight:500}}>{toast.prev?.titre}</span></span>
            {toast.reviewMonth&&(
              <button onClick={()=>{ const mk=toast.reviewMonth; if(toastTimer.current) clearTimeout(toastTimer.current); setToast(null); setMonthReview(mk); }} style={{flexShrink:0,minHeight:36,padding:"6px 14px",borderRadius:999,cursor:"pointer",fontFamily:"inherit",background:GRAD,border:"none",color:"#fff",fontSize:12,fontWeight:700}}>Faire la review du mois</button>
            )}
            <button onClick={undoArchive} style={{flexShrink:0,padding:"6px 14px",borderRadius:999,cursor:"pointer",fontFamily:"inherit",background:"transparent",border:`1px solid ${C.borderMid}`,color:C.amber,fontSize:12,fontWeight:700}}>Annuler</button>
          </div>
          <div style={{height:3,background:`${C.amber}22`}}><div className="cal-toast-bar" style={{height:"100%",background:C.amber,boxShadow:`0 0 8px ${C.amber}`}}/></div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TODO — GTD v2 + CALENDAR
// ─────────────────────────────────────────────────────────────────────────────
let SPHERES       = P.spheres;
let WP_CATEGORIES = P.wpCategories;
let WP_DOMAINES   = P.domaines;
let WP_TYPES      = P.wpTypes;
let DJ_TYPES      = P.djTypes;
const MATRICES = {
  ui:   { label: "🔴 Urgent · Important",     short: "UI" },
  uni:  { label: "🟡 Urgent · Secondaire",    short: "U·S" },
  nui:  { label: "🔵 Important · Pas urgent", short: "I·PU" },
  nuni: { label: "⚫ Ni urgent ni important",  short: "—" },
};
const PROJ_STATUTS = {
  a_planifier: { label: "À planifier", c: C.faint },
  planifie:    { label: "Planifié",    c: C.blue },
  en_cours:    { label: "En cours",    c: C.green },
  depasse:     { label: "Dépassé",     c: C.red },
};
const getProjectStatus = (item) => {
  const today = todayStr();
  if (!item.dateFin) return "a_planifier";
  if (item.dateFin < today) return "depasse";
  const debut = item.dateDebut || item.dateFin;
  if (debut <= today && today <= item.dateFin) return "en_cours";
  return "planifie";
};
const migrateOneTodo = raw => {
  if (!raw) return null;
  // already new format
  if (raw.gtd && ("createdAt" in raw) && !("text" in raw) && !("domaine" in raw)) return raw;
  // old format
  const gtdMap = { projet:"projet", memo:"memo", check:"check", someday:"someday", waiting:"waiting", highlight:"inbox", inbox:"inbox" };
  return {
    id: raw.id || uid(),
    name: raw.name || raw.text || "",
    gtd: gtdMap[raw.gtd || raw.type] || "inbox",
    sphere: raw.sphere || raw.domaine || undefined,
    matrice: raw.matrice || undefined,
    statut: raw.statut === "termine" || raw.status === "done" ? "termine" : raw.statut === "en_cours" || raw.status === "doing" ? "en_cours" : "a_planifier",
    sousTaches: raw.sousTaches || [],
    done: raw.done || raw.status === "done" || false,
    createdAt: raw.createdAt || (raw.date ? raw.date + "T00:00:00.000Z" : new Date().toISOString()),
  };
};
const loadTodos = () => {
  const stored = getLS("leplan_todos", null) || getLS("lp_todos", []);
  return (stored || []).map(migrateOneTodo).filter(Boolean);
};

// ── useTodos hook ──
// Plusieurs écrans montent useTodos en parallèle (Home + calendrier de la semaine).
// Sans ce registre, cocher une tâche d'un côté laissait l'autre copie périmée.
const _todoSubs = new Set();
function useTodos() {
  const [todos, setTodosState] = useState(loadTodos);
  useEffect(() => { _todoSubs.add(setTodosState); return () => { _todoSubs.delete(setTodosState); }; }, []);
  const save = d => { setLS("leplan_todos", d); _todoSubs.forEach(fn => fn(d)); };
  const addTodo      = o => { const t={id:uid(),name:"",gtd:"inbox",done:false,createdAt:new Date().toISOString(),...o}; save([...todos,t]); return t; };
  const updateTodo   = (id,p) => save(todos.map(t=>t.id===id?{...t,...p}:t));
  const deleteTodo   = id => save(todos.filter(t=>t.id!==id));
  // Plusieurs changements d'un coup (des appels updateTodo en boucle s'écrasent entre eux).
  const batchTodos   = (patches={}, removeIds=[]) => save(todos.filter(t=>!removeIds.includes(t.id)).map(t=>patches[t.id]?{...t,...patches[t.id]}:t));
  const toggleDone = id => save(toggleDoneIn(todos, id, uid));
  const restoreTodo  = id => save(todos.map(t=>t.id===id?{...t,done:false,doneAt:undefined}:t));
  const classifyInbox= (id,p) => updateTodo(id,p);
  const addSousTache = (todoId,name) => { const todo=todos.find(t=>t.id===todoId); if(!todo) return; updateTodo(todoId,{sousTaches:[...(todo.sousTaches||[]),{id:uid(),name,done:false}]}); };
  const toggleSousTache = (todoId,stId) => { const todo=todos.find(t=>t.id===todoId); if(!todo) return; updateTodo(todoId,{sousTaches:(todo.sousTaches||[]).map(s=>s.id===stId?{...s,done:!s.done}:s)}); };
  const getByGTD     = g => todos.filter(t=>t.gtd===g);
  const getByMatrice = m => todos.filter(t=>t.matrice===m&&!t.done);
  const getBySphere  = s => todos.filter(t=>t.sphere===s);
  const getDoneItems = ({period='week',gtd='all',sphere='all'}={}) => {
    const now=new Date();
    const weekAgo=new Date(now); weekAgo.setDate(now.getDate()-7);
    const mStart=new Date(now.getFullYear(),now.getMonth(),1);
    const pmStart=new Date(now.getFullYear(),now.getMonth()-1,1);
    const pmEnd=new Date(now.getFullYear(),now.getMonth(),0);
    return todos.filter(item=>{
      if(!item.done) return false;
      if(gtd!=='all'&&item.gtd!==gtd) return false;
      if(sphere!=='all'&&item.sphere!==sphere) return false;
      const d=new Date(item.doneAt||item.createdAt);
      if(period==='week') return d>=weekAgo;
      if(period==='month') return d>=mStart;
      if(period==='prev_month') return d>=pmStart&&d<=pmEnd;
      return true;
    }).sort((a,b)=>(b.doneAt||b.createdAt)>(a.doneAt||a.createdAt)?1:-1);
  };
  const getProjectsForCalendar = (month,year) => todos.filter(t=>{
    if(t.gtd!=="projet"||!t.dateDebut||!t.dateFin) return false;
    const s=new Date(t.dateDebut+"T12:00:00"), e=new Date(t.dateFin+"T12:00:00");
    return s<=new Date(year,month+1,0) && e>=new Date(year,month,1);
  });
  const getMemosForDate = date => todos.filter(t=>t.gtd==="memo"&&t.dateAssignee===date&&!t.done&&!t.recurrence?.enabled);
  return {todos,addTodo,updateTodo,deleteTodo,batchTodos,toggleDone,restoreTodo,classifyInbox,addSousTache,toggleSousTache,getByGTD,getByMatrice,getBySphere,getDoneItems,getProjectsForCalendar,getMemosForDate};
}

// Opérations de l'API externe (src/state/apiAccess.js) : appliquées sur l'état
// stocké le plus récent, puis diffusées à toutes les instances de useTodos.
async function applyApiOpsToStore(ops, userId) {
  const next = applyOps(loadTodos(), ops, uid);
  setLS("leplan_todos", next);
  _todoSubs.forEach(fn => fn(next));
  // Objectifs (OKR) : mêmes ops, autres types (add_goal, update_goal).
  const goalOps = ops.filter(o => o.type === "add_goal" || o.type === "update_goal");
  if (goalOps.length) {
    const goals = applyGoalOps(getLS("lp_goals", NOTION_GOALS), goalOps);
    setLS("lp_goals", goals);
    _goalSubs.forEach(fn => fn(goals));
  }
  // Envoi immédiat plutôt que le debounce de 1,5 s : les ops sont déjà
  // marquées appliquées côté serveur, un onglet fermé entre-temps les perdrait.
  if (userId) await syncToSupabase(userId).catch(() => {});
}

// ── ObjectifLinkPicker — rattache un projet à un objectif mensuel en cours
// Un lien vers un objectif désormais clos reste affiché (« clos ») pour ne pas disparaître en silence.
function ObjectifLinkPicker({ value, onChange, required = false, colors = C }) {
  const goals = getLS("lp_goals", {});
  const running = runningGoals(goals, todayStr());
  const stale = value && !running.some(g => g.id === value)
    ? (goals.mensuel || []).find(g => g.id === value)
    : null;
  const btn = on => ({ textAlign:"left", padding:"7px 12px", borderRadius:10, border:`1px solid ${on ? colors.accent : colors.border}`, background:on ? colors.accentBg : "transparent", color:on ? colors.accent : colors.text, fontSize:12, fontFamily:"inherit", cursor:"pointer" });
  return (
    <div style={{ marginBottom:14 }}>
      <div style={{ fontSize:10, color:colors.muted, textTransform:"uppercase", letterSpacing:"0.1em", marginBottom:8 }}>⭐ Objectif en cours{required && running.length ? " *" : ""}</div>
      {!running.length && !stale && <div style={{ fontSize:12, color:colors.muted }}>Aucun objectif en cours. Passe un objectif en « En cours » dans Objectifs pour y rattacher ce projet.</div>}
      <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
        {(!required || !running.length) && (running.length > 0 || stale) && <button onClick={() => onChange("")} style={btn(!value)}>— Aucun</button>}
        {stale && <button onClick={() => onChange(stale.id)} style={btn(true)}>{stale.titre} <span style={{ color:colors.muted }}>(clos)</span></button>}
        {running.map(g => (
          <button key={g.id} onClick={() => onChange(g.id)} style={btn(value === g.id)}>
            {g.titre}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── TaskSummaryModal ──
// ── Création de tâche, logique GTD : capture = un nom (→ inbox) ; tri = le strict minimum par type.
// Tout le reste (sphère, matrice, récurrence…) est replié sous « Plus ».
const taskReady = (f, needGoal) => !!f.gtd && f.name.trim() &&
  (f.gtd !== "projet"  || (f.dateFin && (!needGoal || f.objectifId))) &&
  (f.gtd !== "memo"    || f.dateAssignee) &&
  (f.gtd !== "waiting" || f.waitingFor.trim());

const taskFromForm = (f, sousTaches = []) => {
  const u = { name:f.name.trim(), gtd:f.gtd, sphere:f.sphere || undefined };
  if (f.gtd === "projet") Object.assign(u, { matrice:f.matrice || undefined, dateDebut:undefined, dateFin:f.dateFin, dateFinType:"deadline", statut:f.statut || "a_planifier", sousTaches, objectifId:f.objectifId || undefined, objectifMensuelId:undefined });
  else if (f.gtd === "memo")    u.dateAssignee = f.dateAssignee;
  else if (f.gtd === "check")   u.dateAssignee = f.dateAssignee || undefined;
  else if (f.gtd === "waiting") Object.assign(u, { waitingFor:f.waitingFor.trim(), waitingNote:f.waitingNote || undefined, dateAssignee:f.dateAssignee || undefined });
  if (f.recurrence?.enabled && f.gtd !== "someday") u.recurrence = f.recurrence;
  return u;
};

const TRIAGE_TYPES = [
  ["memo",    "📝 Mémo",     "#6366f1"],
  ["projet",  "🔴 Projet",   null],
  ["waiting", "⏳ Waiting",  null],
  ["check",   "✅ Check",    null],
  ["someday", "💭 Someday",  null],
];

// Calendrier toujours visible pour choisir des dates : 1 clic = début, 1 clic = fin ; double-clic (ou 2 clics sur le même jour) = 1 seul jour.
function DateRangePicker({ start, end, onChange }) {
  const today = todayStr();
  const [ym, setYm] = useState((start || end || today).slice(0, 7));
  const [hover, setHover] = useState("");
  const [y, m] = ym.split("-").map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const dim = new Date(y, m, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length:dim }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`)];
  const awaiting = !!start && !end;
  const shiftMonth = n => { const d = new Date(y, m - 1 + n, 1); setYm(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); };
  const pick = ds => {
    if (awaiting) { if (ds < start) onChange(ds, start); else onChange(start, ds); }
    else onChange(ds, "");
  };
  const edge = awaiting && hover ? hover : (end || start);
  const lo = start && edge ? (start < edge ? start : edge) : start;
  const hi = start && edge ? (start < edge ? edge : start) : start;
  const fmt = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "…");
  const label = new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month:"long", year:"numeric" });
  const nav = { width:34, height:34, borderRadius:10, border:`1px solid ${C.border}`, background:"transparent", color:C.muted, fontSize:16, cursor:"pointer", fontFamily:"inherit" };
  return (
    <div style={{ background:C.surface2, border:`1px solid ${C.border}`, borderRadius:16, padding:10 }} onMouseLeave={() => setHover("")}>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
        <button type="button" aria-label="Mois précédent" onClick={() => shiftMonth(-1)} style={nav}>‹</button>
        <span style={{ fontSize:13, fontWeight:700, color:C.text, textTransform:"capitalize" }}>{label}</span>
        <button type="button" aria-label="Mois suivant" onClick={() => shiftMonth(1)} style={nav}>›</button>
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(7, 1fr)", gap:2 }}>
        {["L", "M", "M", "J", "V", "S", "D"].map((d, i) => <span key={i} style={{ textAlign:"center", fontSize:10, fontWeight:700, color:C.faint, padding:"4px 0" }}>{d}</span>)}
        {cells.map((ds, i) => {
          if (!ds) return <span key={"e" + i} />;
          const isEdge = ds === lo || ds === hi;
          const inRange = lo && hi && ds >= lo && ds <= hi;
          return (
            <button type="button" key={ds} onClick={() => pick(ds)} onMouseEnter={() => setHover(ds)}
              style={{
                height:38, borderRadius:isEdge ? 10 : 6, fontSize:13, fontFamily:"inherit", cursor:"pointer", padding:0,
                fontWeight: isEdge || ds === today ? 700 : 500, fontVariantNumeric:"tabular-nums",
                border: ds === today && !isEdge ? `1px solid ${C.accent}` : "1px solid transparent",
                background: isEdge ? C.accent : inRange ? C.accentBg : "transparent",
                color: isEdge ? "#fff" : C.text,
              }}>{Number(ds.slice(8))}</button>
          );
        })}
      </div>
      <div style={{ marginTop:8, fontSize:11.5, color: awaiting ? C.accent : C.muted, textAlign:"center" }}>
        {awaiting ? `Début ${fmt(start)} : clique la date de fin` : start ? `${fmt(start)} → ${fmt(end)}${start === end ? " (1 jour)" : ""} · clique pour recommencer` : "Clique le début, puis la fin · double-clic = 1 jour"}
      </div>
    </div>
  );
}

// Champs d'une tâche à trier : essentiels visibles selon le type, le reste sous « Plus ».
function TaskTriageFields({ form, set }) {
  const [more, setMore] = useState(false);
  const g = form.gtd;
  // Un seul objectif mensuel en cours : pas besoin de le choisir.
  useEffect(() => {
    if (g !== "projet" || form.objectifId) return;
    const r = runningGoals(getLS("lp_goals", {}), todayStr());
    if (r.length === 1) set({ objectifId:r[0].id });
  }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!g) return null;

  const lbl = { fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:"0.1em", marginBottom:8 };
  const inp = { width:"100%", background:C.surface2, border:`1px solid ${C.border}`, color:C.text, padding:9, borderRadius:10, fontSize:13, fontFamily:"inherit", outline:"none", boxSizing:"border-box" };
  const addDays = n => { const d = new Date(todayStr() + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().split("T")[0]; };
  const dateField = (k, label) => (
    <div style={{ marginBottom:14 }}>
      <div style={lbl}>{label}</div>
      <div style={{ display:"flex", gap:6, marginBottom:6, flexWrap:"wrap" }}>
        {[["Aujourd'hui", 0], ["Demain", 1], ["+1 sem.", 7]].map(([l, n]) => (
          <button key={l} onClick={() => set({ [k]:addDays(n) })} style={{ padding:"5px 11px", borderRadius:999, border:`1px solid ${form[k] === addDays(n) ? C.accent : C.border}`, background:form[k] === addDays(n) ? C.accentBg : "transparent", color:form[k] === addDays(n) ? C.accent : C.muted, fontSize:12, fontFamily:"inherit", cursor:"pointer" }}>{l}</button>
        ))}
      </div>
      <input type="date" value={form[k]} onChange={e => set({ [k]:e.target.value })} style={inp} />
    </div>
  );

  return (<>
    {g === "memo" && dateField("dateAssignee", "Quel jour ? *")}
    {g === "projet" && dateField("dateFin", "🔴 Deadline *")}
    {g === "projet" && <ObjectifLinkPicker value={form.objectifId} onChange={v => set({ objectifId:v })} required />}
    {g === "waiting" && (
      <div style={{ marginBottom:14 }}>
        <div style={lbl}>Qui ? *</div>
        <Input value={form.waitingFor} onChange={v => set({ waitingFor:v })} placeholder="Nom de la personne ou entité..." />
      </div>
    )}

    <button onClick={() => setMore(m => !m)} style={{ display:"inline-flex", alignItems:"center", gap:6, marginBottom:more ? 12 : 4, background:"transparent", border:"none", color:C.muted, fontSize:12, fontFamily:"inherit", cursor:"pointer", padding:0 }}>
      {more ? "▾" : "▸"} Plus <span style={{ color:C.faint }}>(sphère{g === "projet" ? ", matrice" : ""}{g !== "someday" ? ", récurrence" : ""})</span>
    </button>

    {more && (<>
      <div style={{ marginBottom:14 }}>
        <div style={lbl}>Sphère</div>
        <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
          {Object.entries(SPHERES).map(([k, v]) => (
            <button key={k} onClick={() => set({ sphere:form.sphere === k ? null : k })} style={{ padding:"6px 12px", borderRadius:999, border:`1px solid ${form.sphere === k ? v.c : C.border}`, background:form.sphere === k ? v.c + "22" : "transparent", color:form.sphere === k ? v.c : C.muted, fontSize:12, fontFamily:"inherit", cursor:"pointer" }}>{v.label}</button>
          ))}
        </div>
      </div>
      {g === "projet" && (<>
        <div style={{ marginBottom:14 }}>
          <div style={lbl}>Matrice</div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
            {Object.entries(MATRICES).map(([k, v]) => (
              <button key={k} onClick={() => set({ matrice:form.matrice === k ? null : k })} style={{ padding:"10px", borderRadius:12, border:`1px solid ${form.matrice === k ? C.accent : C.border}`, background:form.matrice === k ? C.accentBg : C.surface2, color:form.matrice === k ? C.accent : C.muted, fontSize:11, fontFamily:"inherit", cursor:"pointer", textAlign:"center" }}>{v.label}</button>
            ))}
          </div>
        </div>
      </>)}
      {(g === "check" || g === "waiting") && (
        <div style={{ marginBottom:14 }}>
          <div style={{ fontSize:10, color:C.muted, marginBottom:6 }}>{g === "waiting" ? "Date de relance" : "Date"}</div>
          <input type="date" value={form.dateAssignee} onChange={e => set({ dateAssignee:e.target.value })} style={inp} />
        </div>
      )}
      {g === "waiting" && (
        <div style={{ marginBottom:14 }}>
          <div style={{ fontSize:10, color:C.muted, marginBottom:6 }}>Note</div>
          <Input value={form.waitingNote} onChange={v => set({ waitingNote:v })} placeholder="Contexte..." />
        </div>
      )}
      {g !== "someday" && <RecurrenceToggle value={form.recurrence} onChange={r => set({ recurrence:r })} />}
    </>)}
  </>);
}

// Choix du type en une rangée de puces
function TaskTypeChips({ value, onChange }) {
  return (
    <div style={{ display:"flex", gap:6, overflowX:"auto", paddingBottom:4, marginBottom:14 }}>
      {TRIAGE_TYPES.map(([k, l]) => (
        <button key={k} onClick={() => onChange(k)} style={{ flexShrink:0, padding:"8px 14px", borderRadius:999, border:`1px solid ${value === k ? C.accent : C.border}`, background:value === k ? C.accentBg : "transparent", color:value === k ? C.accent : C.muted, fontSize:13, fontFamily:"inherit", cursor:"pointer", minHeight:36 }}>{l}</button>
      ))}
    </div>
  );
}

// ── DayCreateModal — clic sur un jour → nom + type (Mémo par défaut) ; la date du jour est pré-remplie
// initialType : ouvre directement avec un type donné (ex. le « + » du panneau Check Tasks).
function DayCreateModal({ date, initialType = null, onCreate, onClose }) {
  const [form, setForm] = useState({
    name:"", gtd:initialType || "memo", sphere:null, matrice:null,
    dateDebut:date, dateFin:date, dateFinType:"duedate",
    dateAssignee:date, waitingFor:"", waitingNote:"",
    recurrence:null, objectifId:"",
  });
  const set = p => setForm(f => ({ ...f, ...p }));
  const needGoal = runningGoals(getLS("lp_goals", {}), todayStr()).length > 0;
  const ready = taskReady(form, needGoal);
  const submit = () => { if (ready) onCreate(taskFromForm(form)); };
  const dateLong = new Date(date + "T12:00:00").toLocaleDateString("fr-FR", { weekday:"long", day:"numeric", month:"long" });

  return (
    <div onClick={onClose} style={{
      position:"fixed", inset:0, background:"rgba(5,4,15,0.72)", backdropFilter:"blur(6px)",
      display:"flex", alignItems:"center", justifyContent:"center", zIndex:2000, padding:16,
    }}>
      <div onClick={e => e.stopPropagation()} className="slide-up" style={{
        position:"relative", background:C.surface, border:`1px solid ${C.accent}55`, borderRadius:22,
        width:"100%", maxWidth:440, maxHeight:"calc(88vh * var(--zk))", overflowY:"auto",
        boxShadow:`0 24px 60px rgba(0,0,0,0.55), 0 0 40px ${C.accent}22`,
      }}>
        <div style={{ padding:22 }}>
          <div style={{ display:"flex", alignItems:"flex-start", gap:10, marginBottom:16 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:17, fontWeight:700, color:C.text }}>Nouvelle tâche</div>
              <div style={{ fontSize:12, color:C.accent, fontWeight:600, marginTop:3, textTransform:"capitalize" }}>{dateLong}</div>
            </div>
            <button onClick={onClose} title="Fermer" style={{ width:32, height:32, borderRadius:10, flexShrink:0, cursor:"pointer", fontFamily:"inherit", display:"inline-flex", alignItems:"center", justifyContent:"center", fontSize:14, background:"transparent", border:"none", color:C.muted }}>✕</button>
          </div>
          <div style={{ marginBottom:14 }}>
            <Input value={form.name} onChange={v => set({ name:v })} onKeyDown={e => e.key === "Enter" && submit()} placeholder="Nom de la tâche..." autoFocus />
          </div>
          <TaskTypeChips value={form.gtd} onChange={gtd => set({ gtd })} />
          <TaskTriageFields form={form} set={set} />
          <Btn onClick={submit} variant="accent" disabled={!ready} style={{ width:"100%", marginTop:4 }}>Créer la tâche</Btn>
        </div>
      </div>
    </div>
  );
}

function TaskSummaryModal({ item, onClose, onToggleSousTache, onEdit }) {
  const today = todayStr();
  const goals = getLS("lp_goals", {});
  const linkedObj = todoGoalId(item) ? (goals.mensuel || []).find(o => o.id === todoGoalId(item)) : null;
  const daysLeft = item.dateFin
    ? Math.ceil((new Date(item.dateFin + "T12:00:00") - new Date(today + "T12:00:00")) / 86400000)
    : null;
  const subs = item.sousTaches || [];
  const doneSubs = subs.filter(s => s.done);
  const pct = subs.length ? Math.round(doneSubs.length / subs.length * 100) : 0;

  const TYPE_META = {
    projet:  { l:"Projet",     c:C.purple },
    memo:    { l:"Mémo",       c:C.blue   },
    waiting: { l:"Waiting",    c:C.amber  },
    someday: { l:"Someday",    c:C.faint  },
    inbox:   { l:"Inbox",      c:C.muted  },
    check:   { l:"Check Task", c:C.green  },
  };
  const tm = TYPE_META[item.gtd] || { l:"Tâche", c:C.accent };
  const sc = SPHERES[item.sphere]?.c || tm.c;
  const statut = item.gtd === "projet" ? PROJ_STATUTS[getProjectStatus(item)] : null;
  const mat = MATRICES[item.matrice];
  const recur = item.recurrence?.enabled ? describeRecurrence(item.recurrence) : null;
  const fmtD = d => d ? new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day:"numeric", month:"short" }) : "—";

  const Pill = ({ c, children }) => (
    <span style={{ fontSize:10.5, fontWeight:700, padding:"3px 9px", borderRadius:999,
      color:c, background:`${c}1f`, border:`1px solid ${c}40`, whiteSpace:"nowrap" }}>{children}</span>
  );
  const IconBtn = ({ onClick, title, children, danger }) => (
    <button onClick={onClick} title={title} style={{
      width:32, height:32, borderRadius:10, flexShrink:0, cursor:"pointer", fontFamily:"inherit",
      display:"inline-flex", alignItems:"center", justifyContent:"center", fontSize:14,
      background: danger ? "transparent" : C.surface3,
      border:`1px solid ${danger ? "transparent" : C.border}`, color: C.muted,
    }}>{children}</button>
  );

  return (
    <div onClick={onClose} style={{
      position:"fixed", inset:0, background:"rgba(5,4,15,0.72)", backdropFilter:"blur(6px)",
      display:"flex", alignItems:"center", justifyContent:"center", zIndex:2000, padding:16,
    }}>
      <div onClick={e => e.stopPropagation()} className="slide-up" style={{
        position:"relative", background: C.surface, border: `1px solid ${sc}55`,
        borderRadius: 22, width: "100%", maxWidth: 400, overflow:"hidden",
        boxShadow:`0 24px 60px rgba(0,0,0,0.55), 0 0 40px ${sc}22`,
      }}>
        {/* Accent glow bar */}
        <div style={{ height:4, background:`linear-gradient(90deg, ${sc}, ${sc}00)` }} />

        <div style={{ padding:22 }}>
          {/* Header */}
          <div style={{ display:"flex", alignItems:"flex-start", gap:10, marginBottom:14 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:9 }}>
                <Pill c={tm.c}>{tm.l}</Pill>
                {item.sphere && <Pill c={sc}>{SPHERES[item.sphere]?.label}</Pill>}
                {statut && <Pill c={statut.c}>{statut.label}</Pill>}
              </div>
              <div style={{ fontSize:18, fontWeight:700, color:C.text, lineHeight:1.3, letterSpacing:"-0.01em" }}>{item.name}</div>
            </div>
            <div style={{ display:"flex", gap:6 }}>
              <IconBtn onClick={onEdit} title="Modifier">✏️</IconBtn>
              <IconBtn onClick={onClose} title="Fermer" danger>✕</IconBtn>
            </div>
          </div>

          {/* Secondary chips */}
          {(mat || recur) && (
            <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:14 }}>
              {mat && <Pill c={C.muted}>{mat.label}</Pill>}
              {recur && <Pill c={C.accent}>🔄 {recur}</Pill>}
            </div>
          )}

          {/* Time remaining */}
          {daysLeft !== null && (() => {
            const urgent = daysLeft < 0 ? C.red : daysLeft <= 3 ? C.amber : C.green;
            return (
              <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:14, padding:"12px 16px",
                borderRadius:14, background:`${urgent}14`, border:`1px solid ${urgent}33` }}>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:"0.08em", marginBottom:3 }}>Temps restant</div>
                  <div style={{ fontSize:21, fontWeight:800, color:urgent, fontFamily:"var(--font-display)", lineHeight:1 }}>
                    {daysLeft < 0 ? `${Math.abs(daysLeft)} j. dépassé` : daysLeft === 0 ? "Aujourd'hui" : `${daysLeft} j.`}
                  </div>
                </div>
                {(item.dateDebut || item.dateFin) && (
                  <div style={{ textAlign:"right", fontSize:11.5, color:C.faint, lineHeight:1.5, fontVariantNumeric:"tabular-nums" }}>
                    {item.dateDebut && <div>{fmtD(item.dateDebut)} →</div>}
                    <div style={{ color:C.muted, fontWeight:600 }}>{fmtD(item.dateFin)}</div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Memo date / waiting */}
          {(item.gtd === "memo" || item.gtd === "check") && item.dateAssignee && (
            <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:12, background:C.surface2, border:`1px solid ${C.border}` }}>
              <span style={{ fontSize:11, color:C.muted }}>Assigné au </span>
              <span style={{ fontSize:13, color:C.text, fontWeight:600 }}>{fmtD(item.dateAssignee)}</span>
            </div>
          )}
          {item.gtd === "waiting" && item.waitingFor && (
            <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:12, background:C.amberBg, border:`1px solid ${C.amber}33` }}>
              <div style={{ fontSize:11, color:C.muted, marginBottom:2 }}>En attente de</div>
              <div style={{ fontSize:13, color:C.text, fontWeight:600 }}>{item.waitingFor}</div>
              {item.waitingNote && <div style={{ fontSize:12, color:C.muted, marginTop:4 }}>{item.waitingNote}</div>}
            </div>
          )}

          {/* Linked monthly objective */}
          {linkedObj && (
            <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:12, background:C.amberBg, border:`1px solid ${C.amber}33` }}>
              <div style={{ fontSize:10, color:C.amber, textTransform:"uppercase", letterSpacing:"0.08em", marginBottom:4 }}>⭐ Objectif mensuel</div>
              <div style={{ fontSize:13, color:C.text, fontWeight:500 }}>{linkedObj.titre || linkedObj.text || linkedObj.name}</div>
            </div>
          )}

          {/* Sub-tasks (interactive) */}
          {subs.length > 0 && (
            <div>
              <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                <div style={{ fontSize:11, color:C.muted, fontWeight:600 }}>Sous-tâches</div>
                <div style={{ flex:1, height:5, borderRadius:3, background:C.surface3, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${pct}%`, background:`linear-gradient(90deg, ${sc}, ${C.pink})`, borderRadius:3, transition:"width 0.35s", boxShadow:`0 0 8px ${sc}66` }}/>
                </div>
                <span style={{ fontSize:11, color:C.muted, flexShrink:0, fontVariantNumeric:"tabular-nums" }}>{doneSubs.length}/{subs.length}</span>
              </div>
              <div style={{ display:"flex", flexDirection:"column", gap:2 }}>
                {subs.map(s => (
                  <div key={s.id} onClick={() => onToggleSousTache(item.id, s.id)} style={{
                    display:"flex", alignItems:"center", gap:10, padding:"8px 10px", borderRadius:10,
                    cursor:"pointer", opacity: s.done ? 0.5 : 1, background: s.done ? "transparent" : C.surface2,
                    border:`1px solid ${s.done ? "transparent" : C.border}`,
                  }}>
                    <span style={{ fontSize:15, color: s.done ? C.green : C.borderMid, flexShrink:0 }}>{s.done ? "●" : "○"}</span>
                    <span style={{ fontSize:13, color:C.text, textDecoration: s.done ? "line-through" : "none" }}>{s.name}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── ProjectCard ──
function ProjectCard({item, todos, onUpdate, onDelete, onToggleDone, onEdit}) {
  const [expanded, setExpanded] = useState(false);
  const [newSubName, setNewSubName] = useState("");
  const sc = SPHERES[item.sphere]?.c || C.border;
  const st = PROJ_STATUTS[getProjectStatus(item)];
  const mat = MATRICES[item.matrice];
  const subs = item.sousTaches || [];
  const doneSubs = subs.filter(s=>s.done);
  const today = todayStr();
  const over = item.dateFin && item.dateFin < today && !item.done;
  const dateFinBadge = item.dateFin
    ? (item.dateFinType==="deadline"
        ? <span style={{fontSize:11,color:over?C.red:C.muted}}>🔴 Deadline · {item.dateFin}</span>
        : <span style={{fontSize:11,color:"#3b82f6"}}>🔵 Due · {item.dateFin}</span>)
    : null;
  const addSub = () => {
    if(!newSubName.trim()) return;
    onUpdate(item.id, {sousTaches:[...subs,{id:uid(),name:newSubName.trim(),done:false}]});
    setNewSubName("");
  };
  return (
    <div style={{marginBottom:10,background:C.surface2,border:`1px solid ${C.border}`,borderLeft:`4px solid ${sc}`,borderRadius:16,overflow:"hidden",opacity:item.done?0.45:1}}>
      <div style={{padding:"14px 16px"}}>
        <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
          <div style={{flex:1}}>
            <div onClick={()=>onEdit&&onEdit()} style={{fontSize:15,fontWeight:600,color:item.done?C.muted:C.text,textDecoration:item.done?"line-through":"none",marginBottom:6,lineHeight:1.35,cursor:onEdit?"pointer":"default"}}>{item.name}</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:4}}>
              {mat&&<span style={{fontSize:10,padding:"2px 7px",borderRadius:999,background:C.surface3,color:C.muted,border:`1px solid ${C.border}`}}>{mat.label}</span>}
              {item.sphere&&<span style={{fontSize:10,padding:"2px 7px",borderRadius:999,background:sc+"22",color:sc}}>{SPHERES[item.sphere]?.label}</span>}
              <span style={{fontSize:10,padding:"2px 7px",borderRadius:999,background:st.c+"22",color:st.c}}>{st.label}</span>
              {item.recurrence?.enabled&&<span style={{fontSize:10,padding:"2px 7px",borderRadius:999,background:C.accentBg,color:C.accent}}>🔄 {describeRecurrence(item.recurrence)}</span>}
            </div>
            {item.dateDebut&&item.dateFin
              ? <div style={{fontSize:11,color:C.muted}}>Du {item.dateDebut} au {item.dateFin}</div>
              : dateFinBadge&&<div style={{marginTop:2}}>{dateFinBadge}</div>
            }
          </div>
          <span onClick={()=>onToggleDone(item.id)} style={{fontSize:20,cursor:"pointer",color:item.done?C.green:C.borderMid,flexShrink:0,marginTop:2}}>{item.done?"●":"○"}</span>
          <span onClick={()=>onDelete(item.id)} style={{fontSize:13,cursor:"pointer",color:C.faint,flexShrink:0,marginTop:4}}>✕</span>
        </div>
        {subs.length>0&&(
          <div style={{marginTop:10}}>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
              <div style={{flex:1,height:3,borderRadius:2,background:"rgba(139,92,246,0.1)"}}>
                <div style={{height:"100%",width:`${doneSubs.length/subs.length*100}%`,background:sc,borderRadius:2,transition:"width 0.4s ease"}}/>
              </div>
              <span style={{fontSize:11,color:C.muted,flexShrink:0}}>{doneSubs.length}/{subs.length}</span>
              <span onClick={()=>setExpanded(x=>!x)} style={{fontSize:11,color:C.accent,cursor:"pointer",flexShrink:0}}>{expanded?"▲":"▼"}</span>
            </div>
          </div>
        )}
        {subs.length===0&&<div onClick={()=>setExpanded(x=>!x)} style={{marginTop:8,fontSize:12,color:C.faint,cursor:"pointer"}}>+ Sous-tâche</div>}
      </div>
      {expanded&&(
        <div style={{borderTop:`1px solid ${C.border}`,padding:"10px 16px"}}>
          {subs.map(s=>(
            <div key={s.id} style={{display:"flex",alignItems:"center",gap:10,padding:"7px 0",borderBottom:`1px solid rgba(139,92,246,0.08)`,opacity:s.done?0.5:1}}>
              <span onClick={()=>onUpdate(item.id,{sousTaches:subs.map(x=>x.id===s.id?{...x,done:!x.done}:x)})} style={{fontSize:16,cursor:"pointer",color:s.done?C.green:C.borderMid}}>{s.done?"●":"○"}</span>
              <span style={{fontSize:13,color:C.text,flex:1,textDecoration:s.done?"line-through":"none"}}>{s.name}</span>
              <span onClick={()=>onUpdate(item.id,{sousTaches:subs.filter(x=>x.id!==s.id)})} style={{fontSize:12,cursor:"pointer",color:C.faint}}>✕</span>
            </div>
          ))}
          <div style={{display:"flex",gap:8,marginTop:10}}>
            <Input value={newSubName} onChange={setNewSubName} onKeyDown={e=>e.key==="Enter"&&addSub()} placeholder="Nouvelle sous-tâche..." style={{flex:1,minHeight:36,padding:"6px 12px",fontSize:13}}/>
            <Btn onClick={addSub} variant="ghost" style={{padding:"6px 14px",fontSize:12,minHeight:36}}>+</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

// ── ClarifyModal — tri d'une tâche de l'inbox : un type, ses champs essentiels, le reste sous « Plus » ──
function ClarifyModal({item, onSave, onClose}) {
  const [form, setForm] = useState({
    gtd: item.gtd==="inbox"?"":item.gtd, name:item.name,
    sphere:item.sphere||null, matrice:item.matrice||null,
    dateDebut:item.dateDebut||"", dateFin:item.dateFin||"",
    dateFinType:item.dateFinType||"duedate", statut:item.statut||"a_planifier",
    dateAssignee:item.dateAssignee||"", waitingFor:item.waitingFor||"", waitingNote:item.waitingNote||"",
    objectifId:todoGoalId(item), recurrence:item.recurrence||null,
  });
  const set = p => setForm(f=>({...f,...p}));
  const needGoal = runningGoals(getLS("lp_goals",{}),todayStr()).length>0;
  const ready = taskReady(form, needGoal);
  const handleSave = () => {
    if(!ready) return;
    onSave(taskFromForm(form, item.sousTaches||[])); onClose();
  };
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.65)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:"16px"}}>
      <div onClick={e=>e.stopPropagation()} className="slide-up" style={{width:"100%",maxWidth:480,background:C.surface,borderRadius:24,border:`1px solid ${C.border}`,padding:20,maxHeight:"calc(90vh * var(--zk))",overflowY:"auto"}}>
        <div style={{fontSize:16,fontWeight:700,color:C.text,marginBottom:12}}>Classifier cette tâche</div>
        <div style={{marginBottom:14}}>
          <Input value={form.name} onChange={v=>set({name:v})} placeholder="Nom de la tâche..."/>
        </div>
        <TaskTypeChips value={form.gtd} onChange={gtd=>set({gtd})}/>
        <TaskTriageFields form={form} set={set}/>
        {form.gtd&&<Btn onClick={handleSave} variant="accent" disabled={!ready} style={{width:"100%",marginTop:4}}>Confirmer</Btn>}
      </div>
    </div>
  );
}

// ── EditModal ──
function EditModal({item, onSave, onDelete, onToggleDone, onClose}) {
  const [form, setForm] = useState({
    name:item.name, gtd:item.gtd, sphere:item.sphere||null, matrice:item.matrice||null,
    dateDebut:item.dateDebut||"", dateFin:item.dateFin||"", dateFinType:item.dateFinType||"duedate",
    statut:item.statut||"a_planifier", dateAssignee:item.dateAssignee||"",
    waitingFor:item.waitingFor||"", waitingNote:item.waitingNote||"", sousTaches:item.sousTaches||[],
    objectifId:todoGoalId(item),
  });
  const [newSubName, setNewSubName] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const set = p => setForm(f=>({...f,...p}));

  const handleSave = () => {
    const u={name:form.name,gtd:form.gtd,sphere:form.sphere||undefined};
    if(form.gtd==="projet") Object.assign(u,{matrice:form.matrice,dateDebut:undefined,dateFin:form.dateFin||undefined,dateFinType:"deadline",statut:form.statut,sousTaches:form.sousTaches,objectifId:form.objectifId||undefined,objectifMensuelId:undefined});
    else if(form.gtd==="memo"||form.gtd==="check") u.dateAssignee=form.dateAssignee||undefined;
    else if(form.gtd==="waiting") Object.assign(u,{waitingFor:form.waitingFor,waitingNote:form.waitingNote||undefined});
    onSave(u); onClose();
  };
  const addSub = () => {
    if(!newSubName.trim()) return;
    set({sousTaches:[...form.sousTaches,{id:uid(),name:newSubName.trim(),done:false}]});
    setNewSubName("");
  };
  const GTD_TYPES=[["inbox","📥 Inbox"],["projet","🔴 Projet"],["memo","📝 Mémo"],["check","✅ Check Task"],["waiting","⏳ Waiting For"],["someday","💭 Someday"]];
  const bd = useBackdropClose(onClose);

  return (
    <div {...bd} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.65)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:"16px"}}>
      <div onClick={e=>e.stopPropagation()} className="slide-up" style={{width:"100%",maxWidth:520,background:C.surface,borderRadius:20,border:`1px solid ${C.border}`,padding:20,maxHeight:"calc(85vh * var(--zk))",overflowY:"auto"}}>
        <input autoFocus value={form.name} onChange={e=>set({name:e.target.value})}
          style={{width:"100%",background:"transparent",border:"none",borderBottom:`1px solid ${C.borderMid}`,color:C.text,fontSize:17,fontWeight:600,fontFamily:"inherit",outline:"none",padding:"4px 0",boxSizing:"border-box",marginBottom:16}}/>

        <div style={{marginBottom:14}}>
          <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Type</div>
          <div style={{display:"flex",gap:6,overflowX:"auto",paddingBottom:4}}>
            {GTD_TYPES.map(([k,l])=>(
              <button key={k} onClick={()=>set({gtd:k})} style={{flexShrink:0,padding:"6px 12px",borderRadius:999,border:`1px solid ${form.gtd===k?C.accent:C.border}`,background:form.gtd===k?C.accentBg:"transparent",color:form.gtd===k?C.accent:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer"}}>{l}</button>
            ))}
          </div>
        </div>

        <div style={{marginBottom:14}}>
          <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Sphère</div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            {Object.entries(SPHERES).map(([k,v])=>(
              <button key={k} onClick={()=>set({sphere:form.sphere===k?null:k})} style={{padding:"6px 12px",borderRadius:999,border:`1px solid ${form.sphere===k?v.c:C.border}`,background:form.sphere===k?v.c+"22":"transparent",color:form.sphere===k?v.c:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer"}}>{v.label}</button>
            ))}
          </div>
        </div>

        {form.gtd==="projet"&&(<>
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Matrice</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              {Object.entries(MATRICES).map(([k,v])=>(
                <button key={k} onClick={()=>set({matrice:form.matrice===k?null:k})} style={{padding:"10px",borderRadius:12,border:`1px solid ${form.matrice===k?C.accent:C.border}`,background:form.matrice===k?C.accentBg:C.surface2,color:form.matrice===k?C.accent:C.muted,fontSize:11,fontFamily:"inherit",cursor:"pointer",textAlign:"center"}}>{v.label}</button>
              ))}
            </div>
          </div>
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>🔴 Deadline</div>
            <input type="date" value={form.dateFin} onChange={e=>set({dateFin:e.target.value,dateDebut:""})} style={{width:"100%",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:9,borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none",boxSizing:"border-box"}}/>
          </div>
          <ObjectifLinkPicker value={form.objectifId} onChange={v=>set({objectifId:v})}/>
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8}}>Sous-tâches</div>
            {form.sousTaches.map(s=>(
              <div key={s.id} style={{display:"flex",alignItems:"center",gap:8,padding:"6px 0",borderBottom:`1px solid ${C.border}22`}}>
                <span onClick={()=>set({sousTaches:form.sousTaches.map(x=>x.id===s.id?{...x,done:!x.done}:x)})} style={{fontSize:16,cursor:"pointer",color:s.done?C.green:C.borderMid}}>{s.done?"●":"○"}</span>
                <span style={{flex:1,fontSize:13,color:s.done?C.muted:C.text,textDecoration:s.done?"line-through":"none"}}>{s.name}</span>
                <span onClick={()=>set({sousTaches:form.sousTaches.filter(x=>x.id!==s.id)})} style={{fontSize:12,color:C.faint,cursor:"pointer"}}>✕</span>
              </div>
            ))}
            <div style={{display:"flex",gap:8,marginTop:8}}>
              <Input value={newSubName} onChange={setNewSubName} onKeyDown={e=>e.key==="Enter"&&addSub()} placeholder="Nouvelle sous-tâche..." style={{flex:1,minHeight:36,padding:"6px 12px",fontSize:13}}/>
              <Btn onClick={addSub} variant="ghost" style={{padding:"6px 14px",fontSize:12,minHeight:36}}>+</Btn>
            </div>
          </div>
        </>)}

        {(form.gtd==="memo"||form.gtd==="check")&&(
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,marginBottom:6}}>{form.recurrence?.enabled?"Date de la 1ère récurrence":form.gtd==="check"?"Date (optionnel)":"Date assignée"}</div>
            <input type="date" value={form.dateAssignee} onChange={e=>set({dateAssignee:e.target.value})} style={{width:"100%",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:9,borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none",boxSizing:"border-box"}}/>
          </div>
        )}

        {form.gtd==="waiting"&&(<>
          <div style={{marginBottom:12}}>
            <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Qui ?</div>
            <Input value={form.waitingFor} onChange={v=>set({waitingFor:v})} placeholder="Nom de la personne ou entité..."/>
          </div>
          <div style={{marginBottom:14}}>
            <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Note</div>
            <Input value={form.waitingNote} onChange={v=>set({waitingNote:v})} placeholder="Contexte..."/>
          </div>
        </>)}

        <div style={{display:"flex",flexDirection:"column",gap:8,marginTop:8}}>
          <Btn onClick={handleSave} variant="accent" style={{width:"100%"}}>Enregistrer</Btn>
          <div style={{display:"flex",gap:8}}>
            <Btn onClick={()=>{onToggleDone(item.id);onClose();}} variant="ghost" style={{flex:1,color:item.done?C.accent:C.green}}>{item.done?"↩ Restaurer":"✓ Marquer fait"}</Btn>
            {confirmDel
              ? <Btn onClick={()=>{onDelete(item.id);onClose();}} style={{flex:1,color:C.red,border:`1px solid ${C.red}44`}}>Confirmer ✕</Btn>
              : <Btn onClick={()=>setConfirmDel(true)} style={{flex:1,color:C.red,border:`1px solid ${C.red}44`}}>Supprimer</Btn>
            }
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Recurrence helpers ──
const REC_DAYS_FR = ['dim','lun','mar','mer','jeu','ven','sam'];
const REC_DAYS_FULL = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
const REC_MONTHS_SHORT = ['jan','fév','mar','avr','mai','jun','jul','aoû','sep','oct','nov','déc'];
function describeRecurrence(r) {
  if (!r || !r.enabled) return null;
  const units = {day:'jour',week:'semaine',month:'mois',year:'an'};
  let s = `Tous les ${r.interval > 1 ? r.interval + ' ' : ''}${units[r.unit]}${r.interval > 1 && r.unit !== 'mois' ? 's' : ''}`;
  if (r.unit === 'week' && r.dayOfWeek !== undefined) s += ` le ${REC_DAYS_FULL[r.dayOfWeek]}`;
  if ((r.unit === 'month' || r.unit === 'year') && r.dayOfMonth) s += ` le ${r.dayOfMonth}`;
  if (r.unit === 'year' && r.monthOfYear) s += ` de ${REC_MONTHS_SHORT[r.monthOfYear-1]}`;
  if (r.durationCount && r.durationUnit) {
    const du = {day:'jour',week:'semaine',month:'mois',year:'an'};
    const pl = r.durationCount > 1 && r.durationUnit !== 'month';
    s += ` · pendant ${r.durationCount} ${du[r.durationUnit]}${pl?'s':''}`;
  }
  return s;
}
function getRecurOccurrences(todo, fromStr, toStr) {
  if (!todo.recurrence?.enabled || !todo.dateAssignee) return [];
  const from = new Date(fromStr + 'T00:00:00');
  const to   = new Date(toStr  + 'T23:59:59');
  let recEnd = to;
  if (todo.recurrence.durationCount && todo.recurrence.durationUnit) {
    const ed = new Date(todo.dateAssignee + 'T12:00:00');
    const dc = todo.recurrence.durationCount, du = todo.recurrence.durationUnit;
    if (du==='day')   ed.setDate(ed.getDate() + dc);
    else if (du==='week')  ed.setDate(ed.getDate() + dc*7);
    else if (du==='month') ed.setMonth(ed.getMonth() + dc);
    else if (du==='year')  ed.setFullYear(ed.getFullYear() + dc);
    if (ed < recEnd) recEnd = ed;
  }
  const dates = [];
  let cur = new Date(todo.dateAssignee + 'T12:00:00');
  let safety = 0;
  while (cur <= recEnd && cur <= to && safety < 500) {
    const ds = cur.toISOString().split('T')[0];
    if (cur >= from) dates.push(ds);
    const next = calculateNextOccurrence(new Date(cur), todo.recurrence);
    if (next <= cur) break;
    cur = next;
    safety++;
  }
  return dates;
}
function RecurrenceToggle({ value, onChange }) {
  const r = value || {enabled:false,unit:'week',interval:1};
  const update = patch => onChange({...r,...patch});
  return (
    <div style={{background:C.surface2,border:`1px solid ${C.border}`,borderRadius:14,padding:14,marginBottom:10}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:r.enabled?14:0}}>
        <span style={{fontSize:13,color:C.text,fontWeight:500}}>🔄 Récurrence</span>
        <div onClick={()=>update({enabled:!r.enabled})} style={{
          width:40,height:22,borderRadius:999,background:r.enabled?C.accent:'rgba(139,92,246,0.2)',
          display:'flex',alignItems:'center',padding:'0 3px',cursor:'pointer',transition:TR,
        }}>
          <div style={{width:16,height:16,borderRadius:'50%',background:'#fff',transform:r.enabled?'translateX(18px)':'translateX(0)',transition:TR}} />
        </div>
      </div>
      {r.enabled && (
        <div>
          <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:10}}>
            <span style={{fontSize:13,color:C.muted}}>Tous les</span>
            <input type="number" min="1" max="99" value={r.interval} onChange={e=>update({interval:Math.max(1,parseInt(e.target.value)||1)})}
              style={{width:54,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 8px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none',textAlign:'center'}} />
            <select value={r.unit} onChange={e=>update({unit:e.target.value})}
              style={{flex:1,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 10px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none'}}>
              <option value="day">Jours</option>
              <option value="week">Semaines</option>
              <option value="month">Mois</option>
              <option value="year">Années</option>
            </select>
          </div>
          {r.unit==='week' && (
            <div style={{display:'flex',gap:5,marginBottom:10}}>
              {REC_DAYS_FR.map((d,i)=>(
                <button key={i} onClick={()=>update({dayOfWeek:r.dayOfWeek===i?undefined:i})}
                  style={{flex:1,padding:'5px 2px',borderRadius:8,border:`1px solid ${r.dayOfWeek===i?C.accent:C.border}`,background:r.dayOfWeek===i?C.accentBg:'transparent',color:r.dayOfWeek===i?C.accent:C.muted,fontSize:11,cursor:'pointer',fontFamily:'inherit'}}>{d}</button>
              ))}
            </div>
          )}
          {(r.unit==='month'||r.unit==='year') && (
            <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:10}}>
              <span style={{fontSize:13,color:C.muted}}>Le</span>
              <input type="number" min="1" max="31" value={r.dayOfMonth||1} onChange={e=>update({dayOfMonth:Math.min(31,Math.max(1,parseInt(e.target.value)||1))})}
                style={{width:54,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 8px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none',textAlign:'center'}} />
              <span style={{fontSize:13,color:C.muted}}>du mois</span>
              {r.unit==='year' && (
                <select value={r.monthOfYear||1} onChange={e=>update({monthOfYear:parseInt(e.target.value)})}
                  style={{flex:1,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 10px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none'}}>
                  {REC_MONTHS_SHORT.map((m,i)=><option key={i} value={i+1}>{m}</option>)}
                </select>
              )}
            </div>
          )}
          <div style={{display:'flex',gap:8,alignItems:'center',marginTop:10}}>
            <span style={{fontSize:13,color:C.muted,flexShrink:0}}>Pendant</span>
            <input type="number" min="1" max="999" value={r.durationCount||1} onChange={e=>update({durationCount:Math.max(1,parseInt(e.target.value)||1)})}
              style={{width:54,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 8px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none',textAlign:'center'}} />
            <select value={r.durationUnit||'week'} onChange={e=>update({durationUnit:e.target.value})}
              style={{flex:1,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:'6px 10px',borderRadius:8,fontSize:13,fontFamily:'inherit',outline:'none'}}>
              <option value="day">Jours</option>
              <option value="week">Semaines</option>
              <option value="month">Mois</option>
              <option value="year">Ans</option>
            </select>
          </div>
          <div style={{fontSize:11,color:C.accent,fontStyle:'italic',marginTop:8}}>{describeRecurrence(r)}</div>
        </div>
      )}
    </div>
  );
}

// ── TodoModule ──
// ── TaskCaptureModal — capture GTD : un nom, Entrée, c'est dans l'inbox (le tri se fait ensuite).
// Partagé par TodoModule, Home et le sélecteur de highlight.
function TaskCaptureModal({ initialName = "", onCreate, onClose }) {
  const C = CF;
  const [name, setName] = useState(initialName);
  const submit = () => {
    if (!name.trim()) return;
    onCreate({ name:name.trim(), gtd:"inbox" });
  };
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:2100,display:"flex",alignItems:"center",justifyContent:"center",padding:"16px"}}>
      <div onClick={e=>e.stopPropagation()} className="slide-up theme-light" style={{width:"100%",maxWidth:480,background:C.surface,borderRadius:24,border:`1px solid ${C.border}`,padding:20}}>
        <div style={{fontSize:15,fontWeight:700,color:C.text,marginBottom:14,textAlign:"center"}}>Capturer</div>
        <Input autoFocus value={name} onChange={setName} onKeyDown={e=>e.key==="Enter"&&submit()} placeholder="Qu'est-ce qui te passe par la tête ?"/>
        <div style={{fontSize:11,color:C.muted,margin:"8px 2px 0"}}>Va dans l'inbox. Tu la classes ensuite en un tap.</div>
        <div style={{marginTop:16,display:"flex",gap:8}}>
          <Btn onClick={onClose} variant="ghost" style={{flex:1}}>Annuler</Btn>
          <Btn onClick={submit} variant="accent" disabled={!name.trim()} style={{flex:2}}>Capturer →</Btn>
        </div>
      </div>
    </div>
  );
}

function TodoModule() {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const {todos,addTodo,updateTodo,deleteTodo,toggleDone,restoreTodo,classifyInbox,getDoneItems,getByGTD} = useTodos();
  const [tab, setTab]               = useState("tout");
  const [showCapture, setShowCapture]= useState(false);
  const [clarifyId, setClarifyId]   = useState(null);
  const [editId, setEditId]         = useState(null);
  const [sphereFilter, setSphereFilter] = useState("all");
  const [projSubTab, setProjSubTab]  = useState("tous");
  const [sortMode, setSortMode]     = useState("dateFin");
  const [somedayQ, setSomedayQ]     = useState("");
  const [inboxText, setInboxText]   = useState("");
  const [donePeriod, setDonePeriod] = useState("week");
  const [doneGTD, setDoneGTD]       = useState("all");
  const [doneSphere, setDoneSphere] = useState("all");
  const [toast, setToast]           = useState(null);
  const [toutFilter, setToutFilter] = useState("all");
  const [projCalMonth, setProjCalMonth] = useState(todayStr().slice(0,7));
  const [projCalSel, setProjCalSel] = useState(todayStr());

  const today = todayStr();

  const showToast = msg => { setToast(msg); setTimeout(()=>setToast(null),2000); };

  const handleInboxAdd = () => {
    if(!inboxText.trim()) return;
    addTodo({name:inboxText.trim(),gtd:"inbox"}); setInboxText(""); showToast("Capturé.");
  };

  const recurringItems = todos.filter(t=>t.recurrence?.enabled&&!t.done);
  const inboxItems   = getByGTD("inbox").filter(t=>!t.done&&!t.recurrence?.enabled);
  const projets      = todos.filter(t=>t.gtd==="projet"&&!t.done&&!t.recurrence?.enabled);
  const waitingItems = getByGTD("waiting").filter(t=>!t.done&&!t.recurrence?.enabled);
  const memos        = todos.filter(t=>t.gtd==="memo"&&!t.done&&!t.recurrence?.enabled).sort((a,b)=>(a.dateAssignee||"9999")>(b.dateAssignee||"9999")?1:-1);
  const somedayItems = getByGTD("someday").filter(t=>!t.done&&!t.recurrence?.enabled);
  const memosUrgentCnt = memos.filter(t=>t.dateAssignee===today).length;
  const projEnCours    = projets.filter(t=>getProjectStatus(t)==="en_cours");
  const projAPlanifier = projets.filter(t=>getProjectStatus(t)==="a_planifier");
  const projSubFiltered = projSubTab==="en_cours" ? projEnCours : projSubTab==="a_planifier" ? projAPlanifier : projets;
  const filteredP    = (sphereFilter==="all"?projSubFiltered:projSubFiltered.filter(t=>t.sphere===sphereFilter)).sort((a,b)=>{
    if(sortMode==="matrice") return (a.matrice||"z")>(b.matrice||"z")?1:-1;
    if(sortMode==="sphere") return (a.sphere||"z")>(b.sphere||"z")?1:-1;
    return (a.dateFin||"9999")>(b.dateFin||"9999")?1:-1;
  });
  const doneItems = getDoneItems({period:donePeriod,gtd:doneGTD,sphere:doneSphere});
  const clarifyItem = todos.find(t=>t.id===clarifyId);
  const editItem    = todos.find(t=>t.id===editId);

  const memoGroups = (() => {
    const g={};
    memos.forEach(m=>{const d=m.dateAssignee||"zzz";if(!g[d])g[d]=[];g[d].push(m);});
    return Object.entries(g).sort(([a],[b])=>a>b?1:-1);
  })();
  const groupLabel = ds => {
    if(ds==="zzz") return "Sans date";
    if(ds===today) return "Aujourd'hui";
    const tom=new Date(); tom.setDate(tom.getDate()+1);
    if(ds===tom.toISOString().split("T")[0]) return "Demain";
    return fmtDate(ds);
  };

  const allItems = todos.filter(t=>!t.done&&!t.blockOf&&!t.recurrence?.enabled).sort((a,b)=>((b.updatedAt||b.createdAt||'')).localeCompare(a.updatedAt||a.createdAt||''));
  const BADGE_COLORS = {inbox:C.accent,projet:'#6366f1',waiting:'#f97316',memo:'#64748b',someday:'#374151'};
  const TOUT_FILTERS = [["all","Tous"],["projet","Projets"],["waiting","Waiting"],["memo","Mémos"],["someday","Someday"]];
  const toutItems = toutFilter==="all" ? allItems : allItems.filter(t=>t.gtd===toutFilter);

  const TABS=[
    {id:"tout",      label:"TOUT",       cnt:allItems.length},
    {id:"inbox",     label:"Inbox",      cnt:inboxItems.length},
    {id:"projets",   label:"Projets",    cnt:projets.length},
    {id:"waiting",   label:"Waiting",    cnt:waitingItems.length},
    {id:"memo",      label:"Mémo",       cnt:memos.length, urgent:memosUrgentCnt>0},
    {id:"someday",   label:"Someday",    cnt:somedayItems.length},
    {id:"recurrent", label:"🔄 Récurr.", cnt:recurringItems.length},
    {id:"fait",      label:"✅ Fait",    cnt:null},
  ];

  return (
    <div className="theme-light" style={{minHeight:"calc(100dvh * var(--zk))",fontFamily:"var(--font-body)",color:C.text}}>
      <CFHeader eyebrow="Get Things Done" title="Todo" />


      {/* Tab bar */}
      <div style={{padding:"4px 16px 10px"}}>
        <div style={{display:"flex",gap:4,overflowX:"auto",paddingBottom:2}}>
          {TABS.map(({id,label,cnt,urgent})=>{
            const isActive=tab===id;
            return (
              <button key={id} onClick={()=>setTab(id)} style={{flexShrink:0,padding:"7px 12px",borderRadius:999,border:"none",background:isActive?GRAD:"transparent",color:isActive?"#fff":C.muted,fontSize:12,fontFamily:"inherit",fontWeight:isActive?600:400,boxShadow:isActive?GLOW_SM:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:4}}>
                {label}
                {cnt!=null&&cnt>0&&<span style={{fontSize:10,background:isActive?"rgba(255,255,255,0.25)":urgent?C.red+"30":C.accentBg,color:isActive?"#fff":urgent?C.red:C.accent,borderRadius:999,padding:"1px 6px"}}>{cnt}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{padding:"16px 16px 120px"}}>

        {/* ── TOUT ── */}
        {tab==="tout"&&(
          <div>
            <div style={{display:"flex",gap:6,marginBottom:16,overflowX:"auto",paddingBottom:4}}>
              {TOUT_FILTERS.map(([k,l])=>(
                <button key={k} onClick={()=>setToutFilter(k)} style={{flexShrink:0,padding:"6px 14px",borderRadius:999,border:`1px solid ${toutFilter===k?C.accent:C.border}`,background:toutFilter===k?C.accentBg:"transparent",color:toutFilter===k?C.accent:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer",whiteSpace:"nowrap"}}>{l}</button>
              ))}
            </div>
            {toutItems.length===0
              ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"48px 0"}}>Aucun élément.</div>
              : toutItems.map(item=>{
                  const bc=BADGE_COLORS[item.gtd]||C.muted;
                  const gtdLabel={inbox:"INBOX",projet:"PROJET",waiting:"WAITING",memo:"MÉMO",someday:"SOMEDAY"}[item.gtd]||item.gtd?.toUpperCase();
                  return (
                    <div key={item.id} onClick={()=>setEditId(item.id)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`,cursor:"pointer"}}>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:14,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.name}</div>
                        <div style={{display:"flex",gap:6,marginTop:4,alignItems:"center"}}>
                          <span style={{background:bc,color:"#fff",fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:999,textTransform:"uppercase"}}>{gtdLabel}</span>
                          {item.sphere&&<span style={{fontSize:11,color:SPHERES[item.sphere]?.c||C.muted}}>{SPHERES[item.sphere]?.label}</span>}
                          {item.dateFin&&<span style={{fontSize:11,color:C.faint}}>{item.dateFin}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })
            }
          </div>
        )}

        {/* ── INBOX ── */}
        {tab==="inbox"&&(
          <div>
            <div style={{background:C.surface2,border:`1px solid ${C.borderMid}`,borderRadius:18,padding:16,marginBottom:20}}>
              <div style={{fontSize:11,color:C.accent,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>📥 Capture rapide</div>
              <div style={{display:"flex",gap:8}}>
                <Input value={inboxText} onChange={setInboxText} onKeyDown={e=>{if(e.key==="Enter")handleInboxAdd();}} placeholder="Capture une idée ou tâche..." style={{flex:1}}/>
                <Btn onClick={handleInboxAdd} variant="accent" style={{whiteSpace:"nowrap"}}>+ Ajouter</Btn>
              </div>
            </div>
            {inboxItems.length===0
              ? <div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Inbox zéro.</div>
              : inboxItems.map(item=>(
                <div key={item.id} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`}}>
                  <div style={{flex:1,cursor:"pointer"}} onClick={()=>setEditId(item.id)}>
                    <div style={{fontSize:14,color:C.text}}>{item.name}</div>
                    <span style={{fontSize:11,fontWeight:600,color:C.amber}}>À clarifier</span>
                  </div>
                  <Btn onClick={()=>setClarifyId(item.id)} variant="ghost" style={{fontSize:12,padding:"6px 12px",whiteSpace:"nowrap"}}>Clarifier →</Btn>
                  <span onClick={()=>deleteTodo(item.id)} style={{fontSize:14,color:C.faint,cursor:"pointer"}}>✕</span>
                </div>
              ))
            }
          </div>
        )}

        {/* ── PROJETS ── */}
        {tab==="projets"&&(
          <div>
            {/* Sous-onglets */}
            <div style={{display:"flex",gap:6,marginBottom:12}}>
              {[["tous","Tous",projets.length],["en_cours","En cours",projEnCours.length],["a_planifier","À planifier",projAPlanifier.length]].map(([k,l,cnt])=>(
                <button key={k} onClick={()=>setProjSubTab(k)} style={{flex:1,padding:"8px 0",borderRadius:10,border:`1px solid ${projSubTab===k?C.accent:C.border}`,background:projSubTab===k?C.accentBg:"transparent",color:projSubTab===k?C.accent:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer",fontWeight:projSubTab===k?600:400}}>
                  {l} {cnt>0&&<span style={{fontSize:10,opacity:0.7}}>({cnt})</span>}
                </button>
              ))}
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10,gap:8}}>
              <div style={{display:"flex",gap:6,overflowX:"auto",flex:1,paddingBottom:4}}>
                {[["all","Tous",C.accent],...Object.entries(SPHERES).map(([k,v])=>[k,v.label,v.c])].map(([k,l,c])=>(
                  <button key={k} onClick={()=>setSphereFilter(k)} style={{flexShrink:0,padding:"6px 12px",borderRadius:999,border:`1px solid ${sphereFilter===k?c:C.border}`,background:sphereFilter===k?c+"22":C.surface2,color:sphereFilter===k?c:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer"}}>{l}</button>
                ))}
              </div>
              <select value={sortMode} onChange={e=>setSortMode(e.target.value)} style={{flexShrink:0,background:C.surface2,border:`1px solid ${C.border}`,color:C.muted,padding:"6px 8px",borderRadius:8,fontSize:11,fontFamily:"inherit",outline:"none"}}>
                <option value="dateFin">Date ↑</option>
                <option value="matrice">Matrice</option>
                <option value="sphere">Sphère</option>
              </select>
            </div>

            {filteredP.length===0&&(
              <div style={{textAlign:"center",padding:"60px 0",fontSize:13,color:C.faint}}>
                Aucun projet. <span onClick={()=>setShowCapture(true)} style={{color:C.accent,cursor:"pointer"}}>+ Créer</span>
              </div>
            )}

            {filteredP.map(item=>(
              <ProjectCard key={item.id} item={item} todos={todos} onUpdate={updateTodo} onDelete={deleteTodo} onToggleDone={id=>{toggleDone(id);showToast("Terminé.");}} onEdit={()=>setEditId(item.id)}/>
            ))}
          </div>
        )}

        {/* ── WAITING FOR ── */}
        {tab==="waiting"&&(
          <div>
            {waitingItems.length===0
              ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"48px 0"}}>Rien en attente.</div>
              : waitingItems.map(item=>{
                  const sc=SPHERES[item.sphere]?.c||C.border;
                  return (
                    <div key={item.id} onClick={()=>setEditId(item.id)} style={{padding:"14px 16px",borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`,borderLeft:"3px solid #f59e0b",cursor:"pointer"}}>
                      <div style={{display:"flex",alignItems:"center",gap:10}}>
                        <div style={{flex:1}}>
                          <div style={{fontSize:14,color:C.text,marginBottom:4}}>⏳ {item.name}</div>
                          {item.waitingFor&&<div style={{fontSize:12,color:C.amber}}>Attend : {item.waitingFor}</div>}
                          {item.waitingNote&&<div style={{fontSize:11,color:C.faint,marginTop:2}}>{item.waitingNote}</div>}
                          {item.sphere&&<span style={{fontSize:10,color:sc,marginTop:4,display:"block"}}>{SPHERES[item.sphere]?.label}</span>}
                        </div>
                        <span onClick={e=>{e.stopPropagation();toggleDone(item.id);showToast("Reçu.");}} style={{fontSize:16,cursor:"pointer",color:C.borderMid}}>○</span>
                        <span onClick={e=>{e.stopPropagation();deleteTodo(item.id);}} style={{fontSize:13,color:C.faint,cursor:"pointer"}}>✕</span>
                      </div>
                    </div>
                  );
                })
            }
          </div>
        )}

        {/* ── MÉMO ── */}
        {tab==="memo"&&(
          <div>
            {memos.length===0
              ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"48px 0"}}>Aucun mémo planifié.</div>
              : memoGroups.map(([date,items])=>(
                  <div key={date} style={{marginBottom:16}}>
                    <div style={{fontSize:10,color:date===today?C.red:C.faint,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:8,fontWeight:date===today?700:400}}>── {groupLabel(date)} ──</div>
                    {items.map(item=>{
                      const sc=SPHERES[item.sphere]?.c||C.accent;
                      return (
                        <div key={item.id} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:6,background:C.surface2,border:`1px solid ${C.border}`,borderLeft:"3px solid #6366f1"}}>
                          <div style={{flex:1,cursor:"pointer"}} onClick={()=>setEditId(item.id)}>
                            <div style={{fontSize:14,color:C.text}}>📝 {item.name}</div>
                            {item.sphere&&<span style={{fontSize:11,color:sc}}>{SPHERES[item.sphere]?.label}</span>}
                          </div>
                          <div onClick={()=>{toggleDone(item.id);showToast("Mémo fait.");}} style={{width:26,height:26,borderRadius:"50%",border:`2px solid ${C.borderMid}`,cursor:"pointer",flexShrink:0}}/>
                        </div>
                      );
                    })}
                  </div>
                ))
            }
          </div>
        )}

        {/* ── SOMEDAY-MAYBE ── */}
        {tab==="someday"&&(
          <div>
            <div style={{marginBottom:16}}><Input value={somedayQ} onChange={setSomedayQ} placeholder="Rechercher..."/></div>
            <div style={{fontSize:13,color:C.muted,marginBottom:16}}>💭 Un jour, peut-être... <span style={{color:C.faint}}>({somedayItems.length})</span></div>
            {somedayItems.filter(t=>!somedayQ||t.name.toLowerCase().includes(somedayQ.toLowerCase())).length===0
              ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"32px 0"}}>Aucune idée capturée.</div>
              : somedayItems.filter(t=>!somedayQ||t.name.toLowerCase().includes(somedayQ.toLowerCase())).map(item=>(
                <div key={item.id} onClick={()=>setEditId(item.id)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`,opacity:0.8,cursor:"pointer"}}>
                  <div style={{flex:1}}>
                    <div style={{fontSize:14,color:C.muted}}>{item.name}</div>
                    <div style={{display:"flex",gap:8,marginTop:4}}>
                      {item.sphere&&<span style={{fontSize:11,color:SPHERES[item.sphere]?.c}}>{SPHERES[item.sphere]?.label}</span>}
                      <span style={{fontSize:11,color:C.faint}}>{item.createdAt?.slice(0,10)}</span>
                    </div>
                  </div>
                  <Btn onClick={e=>{e.stopPropagation();updateTodo(item.id,{gtd:"inbox"});showToast("Déplacé vers Inbox.");}} variant="ghost" style={{fontSize:11,padding:"5px 10px"}}>→ Inbox</Btn>
                  <span onClick={e=>{e.stopPropagation();deleteTodo(item.id);}} style={{fontSize:14,color:C.faint,cursor:"pointer"}}>✕</span>
                </div>
              ))
            }
          </div>
        )}

        {/* ── RÉCURRENTS ── */}
        {tab==="recurrent"&&(
          <div>
            <div style={{fontSize:13,color:C.muted,marginBottom:16}}>🔄 Tâches récurrentes <span style={{color:C.faint}}>({recurringItems.length})</span></div>
            {recurringItems.length===0
              ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"48px 0"}}>Aucune tâche récurrente.</div>
              : recurringItems.map(item=>{
                  const bc=BADGE_COLORS[item.gtd]||C.muted;
                  const gtdLabel={inbox:"INBOX",projet:"PROJET",waiting:"WAITING",memo:"MÉMO",someday:"SOMEDAY"}[item.gtd]||item.gtd?.toUpperCase();
                  return (
                    <div key={item.id} onClick={()=>setEditId(item.id)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`,cursor:"pointer"}}>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:14,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.name}</div>
                        <div style={{display:"flex",gap:6,marginTop:4,alignItems:"center",flexWrap:"wrap"}}>
                          <span style={{background:bc,color:"#fff",fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:999,textTransform:"uppercase"}}>{gtdLabel}</span>
                          <span style={{fontSize:10,padding:"2px 8px",borderRadius:999,background:C.accentBg,color:C.accent,fontWeight:600}}>🔄 {describeRecurrence(item.recurrence)}</span>
                          {item.dateAssignee&&<span style={{fontSize:11,color:C.faint}}>Début: {item.dateAssignee}</span>}
                        </div>
                      </div>
                      <button onClick={e=>{e.stopPropagation();toggleDone(item.id);}} style={{flexShrink:0,width:28,height:28,borderRadius:"50%",background:"transparent",border:`2px solid ${C.border}`,color:C.muted,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",fontSize:13}}>✓</button>
                    </div>
                  );
                })
            }
          </div>
        )}

        {/* ── FAIT ── */}
        {tab==="fait"&&(()=>{
          const [cy,cm]=projCalMonth.split("-").map(Number);
          const dstr=d=>`${cy}-${pad(cm)}-${pad(d)}`;
          const startDow=(new Date(cy,cm-1,1).getDay()+6)%7;
          const nb=new Date(cy,cm,0).getDate();
          const doneProj=todos.filter(t=>t.done&&t.doneAt&&(doneGTD==="all"||t.gtd===doneGTD));
          const byDate={}; doneProj.forEach(p=>{const d=p.doneAt.slice(0,10);(byDate[d]=byDate[d]||[]).push(p);});
          const shift=delta=>{const d=new Date(cy,cm-1+delta,1);setProjCalMonth(`${d.getFullYear()}-${pad(d.getMonth()+1)}`);};
          const monthTotal=doneProj.filter(p=>p.doneAt.slice(0,7)===projCalMonth).length;
          const selList=byDate[projCalSel]||[];
          const cells=[]; for(let i=0;i<startDow;i++)cells.push(null); for(let d=1;d<=nb;d++)cells.push(d);
          const DL=["L","M","M","J","V","S","D"];
          const TYPES=[["all","Tous"],["projet","Projets"],["memo","Mémos"],["waiting","Waiting"],["someday","Someday"],["inbox","Tâches"]];
          return (
            <div>
              <div style={{display:"flex",gap:6,overflowX:"auto",marginBottom:14,paddingBottom:4}}>
                {TYPES.map(([k,l])=>(
                  <button key={k} onClick={()=>setDoneGTD(k)} style={{flexShrink:0,padding:"6px 14px",borderRadius:999,border:`1px solid ${doneGTD===k?C.accent:C.border}`,background:doneGTD===k?C.accentBg:"transparent",color:doneGTD===k?C.accent:C.muted,fontSize:12,fontFamily:"inherit",cursor:"pointer",fontWeight:doneGTD===k?600:400}}>{l}</button>
                ))}
              </div>
              <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:16,marginBottom:8}}>
                <button onClick={()=>shift(-1)} className="tap44" style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,width:36,height:36,borderRadius:10,cursor:"pointer",fontSize:16}}>‹</button>
                <span style={{fontFamily:FONT_D,fontSize:15,fontWeight:700,color:C.text,minWidth:130,textAlign:"center"}}>{MONTH_FR[cm-1]} {cy}</span>
                <button onClick={()=>shift(1)} className="tap44" style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,width:36,height:36,borderRadius:10,cursor:"pointer",fontSize:16}}>›</button>
              </div>
              <div style={{fontSize:12,color:C.muted,textAlign:"center",marginBottom:14}}><span style={{color:C.green,fontWeight:600}}>{monthTotal}</span> accomplie{monthTotal>1?"s":""} ce mois</div>
              <div style={{background:C.surface2,border:`1px solid ${C.border}`,borderRadius:16,boxShadow:"0 2px 12px rgba(0,0,0,0.35)",padding:10,marginBottom:16}}>
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3,marginBottom:4}}>
                  {DL.map((d,i)=><div key={i} style={{textAlign:"center",fontSize:9,color:C.faint,fontWeight:700}}>{d}</div>)}
                </div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3}}>
                  {cells.map((d,i)=>{
                    if(!d) return <div key={i}/>;
                    const ds=dstr(d); const has=(byDate[ds]||[]).length>0; const isSel=ds===projCalSel; const isToday=ds===today;
                    return (
                      <button key={i} onClick={()=>setProjCalSel(ds)} style={{height:38,borderRadius:9,cursor:"pointer",fontFamily:"inherit",padding:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:2,background:isSel?C.accentBg:"transparent",border:`1px solid ${isSel?C.accent:isToday?C.borderMid:"transparent"}`,transition:TR}}>
                        <span style={{fontFamily:FONT_D,fontSize:12,fontWeight:isToday?800:600,color:isToday?C.accent:C.text,fontVariantNumeric:"tabular-nums",lineHeight:1}}>{d}</span>
                        <span style={{width:5,height:5,borderRadius:"50%",background:has?C.green:"transparent",boxShadow:has?`0 0 5px ${C.green}`:"none"}}/>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{fontSize:11,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",fontWeight:700,marginBottom:8,padding:"0 4px"}}>{fmtDate(projCalSel)}</div>
              {selList.length===0
                ? <div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"24px 0"}}>Rien d'accompli ce jour.</div>
                : selList.map(p=>{
                    const sc=SPHERES[p.sphere]?.c||C.border;
                    return (
                      <div key={p.id} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",borderRadius:14,marginBottom:6,background:C.surface2,border:`1px solid ${C.border}`,borderLeft:`3px solid ${sc}`}}>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:13,color:C.text,fontWeight:600}}>{p.name}</div>
                          {p.sphere&&<span style={{fontSize:10,color:sc}}>{SPHERES[p.sphere]?.label}</span>}
                        </div>
                        <Btn onClick={()=>{restoreTodo(p.id);showToast("Projet restauré.");}} variant="ghost" style={{fontSize:11,padding:"5px 10px",color:C.muted,flexShrink:0}}>↩</Btn>
                      </div>
                    );
                  })
              }
            </div>
          );
        })()}

      </div>


      {/* TOAST */}
      {toast&&<div style={{position:"fixed",top:72,left:"50%",transform:"translateX(-50%)",zIndex:200,background:C.surface3,border:`1px solid ${C.borderMid}`,borderRadius:999,padding:"8px 20px",fontSize:13,color:C.text,boxShadow:"0 4px 24px rgba(0,0,0,0.4)",whiteSpace:"nowrap",pointerEvents:"none"}}>{toast}</div>}

      {/* QUICK CAPTURE MODAL */}
      {showCapture&&(
        <TaskCaptureModal
          onCreate={o=>{ addTodo(o); setShowCapture(false); showToast("Capturé."); }}
          onClose={()=>setShowCapture(false)}
        />
      )}

      {/* CLARIFY MODAL */}
      {clarifyItem&&(
        <ClarifyModal item={clarifyItem} onSave={p=>{updateTodo(clarifyId,p);setClarifyId(null);showToast("Classifié.");}} onClose={()=>setClarifyId(null)}/>
      )}

      {/* EDIT MODAL */}
      {editItem&&(
        <EditModal item={editItem} onSave={p=>updateTodo(editId,p)} onDelete={id=>{deleteTodo(id);showToast("Supprimé.");}} onToggleDone={id=>{toggleDone(id);showToast(editItem.done?"Restauré.":"Fait.");}} onClose={()=>setEditId(null)}/>
      )}
    </div>
  );
}

function EmojiInput({ value, onSave }) {
  const [local, setLocal] = useState(value);
  return (
    <input value={local} onChange={e=>setLocal(e.target.value)} onBlur={() => { const v=local.trim(); if(v) onSave(v); else setLocal(value); }}
      style={{ width:48,textAlign:"center",background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:"6px",borderRadius:10,fontSize:22,fontFamily:"inherit",outline:"none",cursor:"text" }} />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// HABITUDES
// ─────────────────────────────────────────────────────────────────────────────
// ── Fiche habitude : régularité réelle, aucune extrapolation ────────────────
const fmtFrDay   = iso => new Date(iso + "T12:00:00").toLocaleDateString("fr-FR", { day:"numeric", month:"long" });
const fmtFrMonth = iso => new Date(iso + "T12:00:00").toLocaleDateString("fr-FR", { month:"short" });
const fmtNum1    = n => n.toFixed(1).replace(".", ",");
const WEEKDAY_FR = ["Lun.","Mar.","Mer.","Jeu.","Ven.","Sam.","Dim."];
const SHEET_GAP  = 26;   // rythme vertical unique entre les sections de la fiche

// Taille réelle (largeur + hauteur) d'un conteneur. Mise à jour limitée à
// une par frame et seulement si la valeur change : pas de rendu en boucle.
function useBoxSize(extRef) {
  const ownRef = useRef(null);
  const ref = extRef || ownRef;
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const w = Math.floor(r.width), h = Math.floor(r.height);
      setSize(prev => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(measure); });
    ro.observe(el);
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [ref]);
  return [ref, size];
}

// Largeur réelle du conteneur : les carrés et la courbe s'y adaptent au lieu
// de déborder ou d'imposer un défilement horizontal.
function useBoxWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(Math.floor(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// Titre de section — même style partout (petites capitales atténuées).
function SheetTitle({ children, right }) {
  const C = CF;
  return (
    <div style={{ display:"flex", alignItems:"baseline", gap:8, marginBottom:10 }}>
      <span style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:"0.12em", fontWeight:700 }}>{children}</span>
      {right && <span style={{ marginLeft:"auto", fontSize:10, color:C.faint }}>{right}</span>}
    </div>
  );
}

// Calendrier en carrés — lundi→dimanche en lignes, semaines en colonnes,
// la plus récente à droite. Le carré est calculé sur la largeur dispo.
function HabitHeatmap({ habit, today }) {
  const C = CF;
  const [ref, W] = useBoxWidth();
  const weeks = heatmapWeeks(habit, today, 8, 26);
  const cells = heatmapData(habit, today, weeks);

  const GAP = 3;
  const cell = W > 0 ? Math.max(6, Math.min(18, Math.floor((W - (weeks - 1) * GAP) / weeks))) : 0;
  const step = cell + GAP;
  const gridW = weeks * cell + (weeks - 1) * GAP;

  const cols = Array.from({ length: weeks }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  // Un label par colonne qui contient un 1er du mois, placé pile au-dessus d'elle.
  const months = cols
    .map((col, i) => { const first = col.find(c => c.date.slice(8) === "01"); return first ? { i, label: fmtFrMonth(first.date) } : null; })
    .filter(Boolean);

  const bg = st => st === "done" ? C.accent : st === "missed" ? C.surface3 : "transparent";
  const border = st => st === "today" ? `1px solid ${C.accent}` : "1px solid transparent";

  return (
    <div ref={ref} style={{ width:"100%", overflow:"hidden" }}>
      {cell > 0 && (
        <div style={{ width:gridW, marginLeft:"auto" }}>
          <div style={{ position:"relative", height:12, marginBottom:4 }}>
            {months.map(({ i, label }) => (
              <span key={i} style={{ position:"absolute", left:i * step, top:0, fontSize:9, lineHeight:"12px", color:C.faint, whiteSpace:"nowrap" }}>{label}</span>
            ))}
          </div>
          <div style={{ display:"flex", gap:GAP }}>
            {cols.map((col, i) => (
              <div key={i} style={{ display:"flex", flexDirection:"column", gap:GAP }}>
                {col.map(c => (
                  <div key={c.date} title={c.date} style={{
                    width:cell, height:cell, borderRadius:3, boxSizing:"border-box",
                    background:bg(c.state), border:border(c.state),
                  }} />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Régularité glissante 28 j. Pointillés tant qu'on a moins de 28 jours de recul,
// trait plein ensuite. Aucune extrapolation : la courbe s'arrête à hier.
function RollingRateChart({ habit, today }) {
  const C = CF, FONT_D = CF_FONT;
  const [ref, W] = useBoxWidth();
  const s = rollingRateSeries(habit, today, 28, 7);

  if (!s.length) return (
    <div style={{ fontSize:12.5, color:C.faint, lineHeight:1.5 }}>
      Pas encore assez de recul — la courbe démarre au 7ᵉ jour.
    </div>
  );
  if (W <= 0) return <div ref={ref} style={{ width:"100%", height:150 }} />;

  const H = 150, ML = 4, MR = 10, MT = 16, MB = 4;
  const n = s.length;
  const innerW = Math.max(1, W - ML - MR);
  const innerH = H - MT - MB;
  const x = i => ML + (n === 1 ? innerW : (i / (n - 1)) * innerW);
  const y = r => MT + (1 - r) * innerH;
  const pt = (p, i) => `${x(i).toFixed(1)},${y(p.rate).toFixed(1)}`;
  const line = arr => arr.map((c, k) => `${k ? "L" : "M"}${c}`).join(" ");

  // Le premier point à fenêtre complète est partagé pour que les deux tracés se rejoignent.
  const firstFull = s.findIndex(p => p.full);
  const cut = firstFull < 0 ? n - 1 : firstFull;
  const dashed = line(s.slice(0, cut + 1).map(pt));
  const solid  = cut < n - 1 ? line(s.slice(cut).map((p, k) => pt(p, cut + k))) : "";
  const area   = `${line(s.map(pt))} L${x(n - 1).toFixed(1)},${(H - MB).toFixed(1)} L${x(0).toFixed(1)},${(H - MB).toFixed(1)} Z`;

  const last = s[n - 1];
  const lx = x(n - 1), ly = y(last.rate);
  const labelY = Math.max(MT + 9, ly - 10);   // au-dessus du point, jamais hors cadre
  const gid = `rr-${habit.id}`;

  return (
    <div>
      <div ref={ref} style={{ width:"100%" }}>
        <svg width={W} height={H} style={{ display:"block" }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={C.accent} stopOpacity="0.26" />
              <stop offset="100%" stopColor={C.accent} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Repère 50 % */}
          <line x1={ML} y1={y(0.5)} x2={W - MR} y2={y(0.5)} stroke={C.border} strokeWidth="1" strokeDasharray="3 4" />
          <text x={ML} y={y(0.5) - 4} fontSize="9" fill={C.faint}>50 %</text>

          <path d={area} fill={`url(#${gid})`} stroke="none" />
          {cut > 0 && <path d={dashed} fill="none" stroke={C.accent} strokeWidth="2" strokeDasharray="4 4" strokeOpacity="0.65" strokeLinecap="round" />}
          {solid && <path d={solid} fill="none" stroke={C.accent} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}

          <circle cx={lx} cy={ly} r="4" fill={C.accent} stroke={C.surface} strokeWidth="1.5" />
          <text x={lx - 7} y={labelY} textAnchor="end" fontSize="13" fontWeight="800"
            fill={C.accent} fontFamily={FONT_D} style={{ fontVariantNumeric:"tabular-nums" }}>
            {Math.round(last.rate * 100)} %
          </text>
        </svg>
      </div>
      <div style={{ display:"flex", justifyContent:"space-between", fontSize:10, color:C.faint, marginTop:6 }}>
        <span>{fmtFrDay(s[0].date)}</span><span>{fmtFrDay(last.date)}</span>
      </div>
      {!last.full && <div style={{ fontSize:10.5, color:C.faint, marginTop:4 }}>Moins de 28 j de recul</div>}
    </div>
  );
}

// Liens : associations observées, jamais des causes.
function HabitLinks({ habit, habits, today, onOpenHabit }) {
  const C = CF, FONT_D = CF_FONT;
  const dailyEntries = (() => {
    const raw = getLS("lp_daily", {}) || {};
    return Object.keys(raw).map(date => {
      const e = djEntry(raw[date]);
      return {
        date,
        energy: emojiVal(DJ_ENERGY, e.morning),
        focus:  emojiVal(DJ_FOCUS,  e.focus),
        stress: emojiVal(DJ_STRESS, e.stress),
        happy:  emojiVal(DJ_HAPPY,  e.happy),
      };
    });
  })();
  const links = topLinks(habit, habits || [], dailyEntries, today, 3);

  const note = (
    <div style={{ fontSize:10.5, color:C.faint, marginTop:10, lineHeight:1.5 }}>
      Associations observées dans tes données, pas des causes.
    </div>
  );

  if (!links.length) return (
    <div>
      <SheetTitle>Liens</SheetTitle>
      <div style={{ fontSize:12.5, color:C.faint, lineHeight:1.5 }}>Pas encore assez de données communes (minimum 10 jours de chaque côté).</div>
      {note}
    </div>
  );

  return (
    <div>
      <SheetTitle>Liens</SheetTitle>
      {links.map(l => {
        const up = l.diff > 0;
        // Pour le stress, une valeur plus basse est la bonne.
        const good = l.lowerIsBetter ? !up : up;
        const col = good ? C.green : C.red;
        const isHabit = l.kind === "habit";
        const title = isHabit ? `${l.habit.emoji || "•"} ${l.habit.name}` : l.label;
        const vA = isHabit ? `${Math.round(l.rateA * 100)} %` : fmtNum1(l.avgA);
        const vB = isHabit ? `${Math.round(l.rateB * 100)} %` : fmtNum1(l.avgB);
        return (
          <div key={l.id}
            onClick={isHabit && onOpenHabit ? () => onOpenHabit(l.habit.id) : undefined}
            style={{
              display:"flex", alignItems:"center", gap:10, minHeight:46, padding:"9px 12px", marginBottom:6,
              borderRadius:12, background:C.surface2, border:`1px solid ${C.border}`, borderLeft:`3px solid ${col}`,
              cursor: isHabit && onOpenHabit ? "pointer" : "default",
            }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:13.5, color:C.text, fontWeight:600, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{title}</div>
              {isHabit && <div style={{ fontSize:10, color:C.faint, marginTop:2 }}>quand tu fais ton habitude / quand tu ne la fais pas</div>}
            </div>
            <div style={{ flexShrink:0, display:"flex", alignItems:"center", gap:6 }}>
              <span style={{ fontSize:12, color:col, fontWeight:800 }}>{up ? "↑" : "↓"}</span>
              <span style={{ fontFamily:FONT_D, fontSize:13, fontWeight:800, color:col, fontVariantNumeric:"tabular-nums" }}>{vA}</span>
              <span style={{ fontSize:11, color:C.faint }}>vs</span>
              <span style={{ fontFamily:FONT_D, fontSize:13, fontWeight:700, color:C.muted, fontVariantNumeric:"tabular-nums" }}>{vB}</span>
            </div>
          </div>
        );
      })}
      {note}
    </div>
  );
}

// Calendrier d'une habitude : vue Mois / Trimestre / Année, avec navigation.
const HP_MONTHS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
function HabitMonthGrid({ y, m, map, today, cell, showNum, habit }) {
  const C = CF;
  const first = new Date(y, m, 1);
  const offset = (first.getDay() + 6) % 7;
  const n = new Date(y, m + 1, 0).getDate();
  const GAP = cell >= 24 ? 4 : 3;
  const items = Array.from({ length: offset }, () => null).concat(Array.from({ length: n }, (_, i) => i + 1));
  const pad2 = v => String(v).padStart(2, "0");
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: showNum ? 13 : 11, fontWeight: 700, color: C.muted, marginBottom: 6, textTransform: "capitalize" }}>{HP_MONTHS[m]} {y}</div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(7, ${cell}px)`, gap: GAP }}>
        {items.map((d, i) => {
          if (d == null) return <div key={i} />;
          const date = `${y}-${pad2(m + 1)}-${pad2(d)}`;
          let st = map[date] || "before";
          if (date > today) st = "future";
          if (date === today) st = habitValidated(habit, date) ? "done" : "today";
          const done = st === "done";
          return (
            <div key={i} title={date} style={{
              width: cell, height: cell, borderRadius: cell > 20 ? 7 : 3, boxSizing: "border-box",
              background: done ? C.accent : st === "missed" ? C.surface3 : "transparent",
              border: date === today ? `1px solid ${C.accent}` : (st === "before" || st === "future") ? `1px solid ${C.border}` : "1px solid transparent",
              opacity: st === "before" || st === "future" ? 0.45 : 1,
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 11, color: done ? "#fff" : C.faint, fontWeight: 600,
            }}>{showNum ? d : ""}</div>
          );
        })}
      </div>
    </div>
  );
}

function HabitPeriodView({ habit, today }) {
  const C = CF;
  const [mode, setMode] = useState("mois");
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)) - 1;
  const [anchor, setAnchor] = useState({ y: ty, m: tm });
  const [ref, W] = useBoxWidth();
  const map = (() => {
    const o = {};
    heatmapData(habit, today, 160).forEach(c => { o[c.date] = c.state; });
    return o;
  })();
  const shift = dir => setAnchor(a => {
    const step = mode === "mois" ? 1 : mode === "trimestre" ? 3 : 12;
    const idx = a.y * 12 + a.m + dir * step;
    return { y: Math.floor(idx / 12), m: ((idx % 12) + 12) % 12 };
  });
  // Mois à afficher + libellé
  let months, label;
  if (mode === "mois") { months = [{ y: anchor.y, m: anchor.m }]; label = `${HP_MONTHS[anchor.m]} ${anchor.y}`; }
  else if (mode === "trimestre") {
    const q = Math.floor(anchor.m / 3);
    months = [0, 1, 2].map(k => ({ y: anchor.y, m: q * 3 + k }));
    label = `T${q + 1} ${anchor.y}`;
  } else { months = Array.from({ length: 12 }, (_, k) => ({ y: anchor.y, m: k })); label = String(anchor.y); }

  // Chiffres de la période
  let done = 0, tracked = 0;
  months.forEach(({ y, m }) => {
    const n = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= n; d++) {
      const date = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (date > today) continue;
      const st = date === today ? (habitValidated(habit, date) ? "done" : "today") : (map[date] || "before");
      if (st === "done") { done++; tracked++; } else if (st === "missed") tracked++;
    }
  });
  const pct = tracked ? Math.round(done / tracked * 100) : null;

  const cols = mode === "mois" ? 1 : mode === "trimestre" ? 3 : 4;
  const GAPC = 18;
  const avail = Math.max(0, W - GAPC * (cols - 1));
  const per = cols ? avail / cols : 0;
  const cell = W <= 0 ? 0 : Math.max(10, Math.min(mode === "mois" ? 46 : mode === "trimestre" ? 30 : 22, Math.floor((per - 6 * 4) / 7)));
  const tabBtn = (k, l) => (
    <button key={k} onClick={() => { setMode(k); setAnchor({ y: ty, m: tm }); }}
      style={{ flex: 1, minHeight: 36, borderRadius: 10, border: `1px solid ${mode === k ? C.accent : C.border}`, background: mode === k ? C.accent : "transparent", color: mode === k ? "#fff" : C.muted, fontWeight: 700, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}>{l}</button>
  );
  const nav = (dir, l) => (
    <button onClick={() => shift(dir)} aria-label={l} style={{ width: 36, height: 36, borderRadius: 10, border: `1px solid ${C.border}`, background: "transparent", color: C.text, fontSize: 15, cursor: "pointer" }}>{dir < 0 ? "‹" : "›"}</button>
  );
  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>{tabBtn("mois", "Mois")}{tabBtn("trimestre", "Trimestre")}{tabBtn("annee", "Année")}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        {nav(-1, "Précédent")}
        <div style={{ flex: 1, textAlign: "center", fontWeight: 800, fontSize: 15, color: C.text, textTransform: "capitalize" }}>{label}</div>
        {nav(1, "Suivant")}
      </div>
      <div ref={ref} style={{ width: "100%" }}>
        {cell > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, ${cols === 1 ? "auto" : "1fr"})`, gap: `${GAPC}px`, justifyContent: "center" }}>
            {months.map(({ y, m }) => <HabitMonthGrid key={`${y}-${m}`} y={y} m={m} map={map} today={today} habit={habit} cell={cell} showNum={mode !== "annee"} />)}
          </div>
        )}
      </div>
      <div style={{ marginTop: 12, fontSize: 12.5, color: C.muted, textAlign: "center" }}>
        {pct == null ? "Rien de suivi sur cette période." : <><b style={{ color: C.text }}>{done}</b> jours validés sur {tracked} suivis · <b style={{ color: C.accent }}>{pct} %</b></>}
      </div>
    </div>
  );
}

// ── Fiche habitude (popup centré) — ce que l'habitude a déjà accumulé.
function HabitSheet({ habit, habits, goals, onClose, onEdit, onSavePourquoi, onOpenHabit }) {
  const C = CF, FONT_D = CF_FONT;
  const t = todayStr();
  const [editingWhy, setEditingWhy] = useState(false);
  const [why, setWhy] = useState(habit.pourquoi || "");
  const total = cumulTotal(habit, t);
  const start = startDay(habit, t);
  const { rate, delta } = rate28WithDelta(habit, t);
  const weak  = weakestWeekday(habit, t);
  const goal  = habit.goalId ? (goals?.lt || []).find(g => g.id === habit.goalId) : null;

  const Stat = ({ label, value, sub, badge }) => (
    <div style={{ flex:1, minWidth:0, textAlign:"center" }}>
      <div style={{ display:"flex", alignItems:"baseline", justifyContent:"center", gap:5, flexWrap:"wrap" }}>
        <span style={{ fontFamily:FONT_D, fontSize:20, fontWeight:800, color:C.text, fontVariantNumeric:"tabular-nums", lineHeight:1.1 }}>{value}</span>
        {badge}
      </div>
      <div style={{ fontSize:10, color:C.muted, marginTop:6 }}>{label}</div>
      {sub && <div style={{ fontSize:9.5, color:C.faint, marginTop:2, fontVariantNumeric:"tabular-nums" }}>{sub}</div>}
    </div>
  );
  const deltaBadge = delta == null ? null : (
    <span style={{ fontSize:10.5, fontWeight:800, color: delta >= 0 ? C.green : C.red, whiteSpace:"nowrap" }}>
      {delta >= 0 ? "↑ +" : "↓ −"}{Math.abs(Math.round(delta * 100))}
    </span>
  );

  return (
    <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:2000, background:"rgba(5,4,15,0.72)", backdropFilter:"blur(6px)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div onClick={e => e.stopPropagation()} className="slide-up theme-light" style={{
        width:"min(900px, 100%)", maxHeight:"calc(92vh * var(--zk))", overflowY:"auto", overflowX:"hidden", boxSizing:"border-box",
        background:C.surface, borderRadius:24, border:`1px solid ${C.borderMid}`,
        boxShadow:"0 24px 80px rgba(0,0,0,0.7)", padding:"24px 28px 26px",
      }}>

        {/* En-tête */}
        <div style={{ display:"flex", alignItems:"flex-start", gap:12 }}>
          <span style={{ fontSize:30, flexShrink:0, lineHeight:1.1 }}>{habit.emoji}</span>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontFamily:FONT_D, fontSize:19, fontWeight:800, color:C.text, lineHeight:1.2 }}>{habit.name}</div>
            {goal && <div style={{ fontSize:12, color:C.accent, marginTop:5, overflow:"hidden", textOverflow:"ellipsis" }}>→ {goal.titre}</div>}
          </div>
          <button onClick={onClose} style={{ width:36, height:36, borderRadius:10, background:"transparent", border:"none", color:C.muted, fontSize:18, cursor:"pointer", fontFamily:"inherit", flexShrink:0 }}>✕</button>
        </div>

        {/* Total cumulé */}
        <div style={{ display:"flex", alignItems:"baseline", gap:8, flexWrap:"wrap", marginTop:SHEET_GAP - 8 }}>
          <span style={{ fontFamily:FONT_D, fontSize:52, fontWeight:800, color:C.text, lineHeight:1, fontVariantNumeric:"tabular-nums" }}>{total}</span>
          <span style={{ fontSize:15, color:C.muted, fontWeight:600 }}>{habitUnit(habit)}</span>
          {start && <span style={{ marginLeft:"auto", fontSize:11, color:C.faint, whiteSpace:"nowrap" }}>depuis le {fmtFrDay(start)}</span>}
        </div>

        {/* Calendrier */}
        <div style={{ marginTop:SHEET_GAP }}>
          <SheetTitle>Calendrier</SheetTitle>
          <HabitPeriodView habit={habit} today={t} />
        </div>

        {/* Régularité glissante */}
        <div style={{ marginTop:SHEET_GAP }}>
          <SheetTitle>Régularité</SheetTitle>
          <RollingRateChart habit={habit} today={t} />
        </div>

        {/* Deux chiffres */}
        <div style={{ display:"flex", gap:8, marginTop:SHEET_GAP, paddingTop:16, paddingBottom:16, borderTop:`1px solid ${C.border}`, borderBottom:`1px solid ${C.border}` }}>
          <Stat label="Régularité 28 j" value={`${Math.round(rate * 100)} %`} badge={deltaBadge} />
          <Stat
            label="Jour faible"
            value={weak == null ? "—" : `${WEEKDAY_FR[weak.weekday]} · ${Math.round(weak.rate * 100)} %`}
            sub={weak == null ? null : `${weak.hits}/${weak.total}`}
          />
        </div>

        {/* Pourquoi */}
        <div style={{ marginTop:SHEET_GAP }}>
          <SheetTitle>Pourquoi</SheetTitle>
          {editingWhy ? (
            <div style={{ display:"flex", gap:8 }}>
              <Input value={why} onChange={v => setWhy(v.slice(0, 120))} placeholder="En une phrase..." autoFocus
                onKeyDown={e => { if (e.key === "Enter") { onSavePourquoi(why.trim()); setEditingWhy(false); } }} />
              <Btn onClick={() => { onSavePourquoi(why.trim()); setEditingWhy(false); }} variant="accent" style={{ whiteSpace:"nowrap" }}>OK</Btn>
            </div>
          ) : habit.pourquoi ? (
            <div onClick={() => setEditingWhy(true)} style={{ fontSize:14, color:C.text, lineHeight:1.5, cursor:"text" }}>{habit.pourquoi}</div>
          ) : (
            <div onClick={() => setEditingWhy(true)} style={{ fontSize:13, color:C.accent, cursor:"pointer", minHeight:44, display:"flex", alignItems:"center" }}>+ Ajouter ton pourquoi</div>
          )}
        </div>

        {onEdit && (
          <button onClick={onEdit} style={{
            width:"100%", minHeight:46, marginTop:SHEET_GAP, borderRadius:12, background:"transparent", border:`1px solid ${C.borderMid}`,
            color:C.accent, fontSize:13, fontWeight:600, fontFamily:"inherit", cursor:"pointer",
          }}>Modifier</button>
        )}
      </div>
    </div>
  );
}

function HabitudesModule() {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const [habits, setHabits] = useState(() => getLS("lp_habits", []));
  const [view, setView]     = useState("today");
  const [newName, setNewName]  = useState("");
  const [newEmoji, setNewEmoji]= useState("⭐");
  const [mYear, setMYear]   = useState(new Date().getFullYear());
  const [mMonth, setMMonth] = useState(new Date().getMonth());
  const [animating, setAnimating] = useState(new Set());
  const [editHabitId, setEditHabitId] = useState(null);
  const [editHabitName, setEditHabitName] = useState("");
  const [newMultiple, setNewMultiple] = useState(false);
  const [newItemText, setNewItemText] = useState("");
  const [newItems, setNewItems] = useState([]);
  const [expandedHabitId, setExpandedHabitId] = useState(null);
  const [editItemText, setEditItemText] = useState("");
  // Effet cumulé
  const [sheetId, setSheetId]   = useState(null);
  const [newGoalId, setNewGoalId] = useState("");
  const goals = getLS("lp_goals", {});
  const ltGoals = (goals.lt || []).filter(o => !o.archived && !isObjClosed(o.statut));
  const triGoals = (goals.trimestriel || []).filter(o => !o.archived && isGoalRunning(o, todayStr()));

  const save = d => { setHabits(d); setLS("lp_habits", d); };
  const add  = () => {
    if(!newName.trim()) return;
    save([...habits,{id:uid(),name:newName.trim(),emoji:newEmoji||"⭐",logs:[],dailyStatus:{},
      multiple:newMultiple, items:newMultiple?[...newItems]:[], itemStatus:{},
      createdAt:new Date().toISOString(), ...(newGoalId?{goalId:newGoalId}:{})}]);
    setNewName(""); setNewEmoji("⭐"); setNewMultiple(false); setNewItems([]); setNewItemText(""); setNewGoalId("");
  };
  const toggle = (id, date) => {
    const d = date || todayStr();
    save(habits.map(h => {
      if(h.id!==id) return h;
      const ds = h.dailyStatus || {};
      const cur = ds[d] ?? null;
      if (!date) {
        setAnimating(s => new Set([...s, id]));
        setTimeout(() => setAnimating(s => { const n=new Set(s); n.delete(id); return n; }), 350);
      }
      const next = cycleHabitStatus(cur);
      const newDs = {...ds};
      if (next === null) delete newDs[d]; else newDs[d] = next;
      const logs = (h.logs||[]).filter(x=>x!==d);
      if (next === 'validated') logs.push(d);
      return {...h, dailyStatus:newDs, logs};
    }));
  };
  const toggleItem = (habitId, itemId, date) => {
    const d = date || todayStr();
    if (!date) {
      setAnimating(s => new Set([...s, habitId]));
      setTimeout(() => setAnimating(s => { const n=new Set(s); n.delete(habitId); return n; }), 350);
    }
    save(habits.map(h => {
      if (h.id !== habitId) return h;
      const is = { ...(h.itemStatus || {}) };
      const dayItems = { ...(is[d] || {}) };
      dayItems[itemId] = cycleHabitStatus(dayItems[itemId] ?? null);
      if (dayItems[itemId] === null) delete dayItems[itemId];
      is[d] = dayItems;
      const items = h.items || [];
      const allDone = items.length > 0 && items.every(it => dayItems[it.id] === 'validated');
      const anyInvalid = items.some(it => dayItems[it.id] === 'invalidated');
      const ds = { ...(h.dailyStatus || {}) };
      const logs = (h.logs||[]).filter(x=>x!==d);
      if (allDone) { ds[d] = 'validated'; logs.push(d); }
      else if (anyInvalid) { ds[d] = 'invalidated'; }
      else delete ds[d];
      return { ...h, itemStatus: is, dailyStatus: ds, logs };
    }));
  };
  const del    = id => save(habits.filter(h=>h.id!==id));
  const update = (id,patch) => save(habits.map(h=>h.id===id?{...h,...patch}:h));
  const move = (id,dir) => {
    const i = habits.findIndex(h=>h.id===id), j = i+dir;
    if (i<0 || j<0 || j>=habits.length) return;
    const a = [...habits]; [a[i],a[j]] = [a[j],a[i]]; save(a);
  };
  const streak = h => {
    let n=0; const d=new Date();
    if(!habitValidated(h,todayStr())) d.setDate(d.getDate()-1);
    while(true) { const k=d.toISOString().split("T")[0]; if(!habitValidated(h,k)) break; n++; d.setDate(d.getDate()-1); }
    return n;
  };
  const prevMonth = () => { if(mMonth===0){setMYear(y=>y-1);setMMonth(11);}else setMMonth(m=>m-1); };
  const nextMonth = () => { if(mMonth===11){setMYear(y=>y+1);setMMonth(0);}else setMMonth(m=>m+1); };

  const t=todayStr(), week=weekDates();
  const done=habits.filter(h=>habitValidated(h,t)).length;
  const VIEWS=[["today","Aujourd'hui"],["week","Semaine"],["mois","Mois"],["manage","Gérer"]];

  const dayPct = habits.length ? Math.round(done/habits.length*100) : 0;
  const RING=44, RSW=4, RR=(RING-RSW)/2, RC=2*Math.PI*RR;
  return (
    <div className="theme-light" style={{minHeight:"calc(100dvh * var(--zk))",fontFamily:"var(--font-body)",color:C.text}}>
      <CFHeader eyebrow="Discipline" title="Habitudes"
        action={
          <div style={{position:"relative",width:RING,height:RING,flexShrink:0}}>
            <svg width={RING} height={RING} style={{transform:"rotate(-90deg)",display:"block"}}>
              <circle cx={RING/2} cy={RING/2} r={RR} fill="none" stroke={C.surface3} strokeWidth={RSW} />
              <circle cx={RING/2} cy={RING/2} r={RR} fill="none" stroke={dayPct>=100?C.green:C.accent} strokeWidth={RSW}
                strokeDasharray={RC} strokeDashoffset={RC*(1-dayPct/100)} strokeLinecap="round"
                style={{transition:"stroke-dashoffset 0.5s cubic-bezier(0.4,0,0.2,1)",filter:`drop-shadow(0 0 4px ${dayPct>=100?C.green:C.accent})`}} />
            </svg>
            <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",fontFamily:FONT_D,fontSize:12,fontWeight:800,color:dayPct>=100?C.green:C.text,fontVariantNumeric:"tabular-nums"}}>{dayPct}</div>
          </div>
        }
      />
      <div style={{ padding:"4px 16px 100px" }}>
        {/* View tabs */}
        <div style={{ display:"flex", gap:6, marginBottom:20, overflowX:"auto", paddingBottom:4 }}>
          {VIEWS.map(([id,label]) => {
            const active=view===id;
            return (
              <button key={id} onClick={() => setView(id)} style={{
                flexShrink:0,padding:"8px 18px",borderRadius:999,border:`1px solid ${active?C.accent:C.border}`,
                background:active?C.accentBg:C.surface2,color:active?C.accent:C.muted,
                cursor:"pointer",fontSize:13,fontFamily:"inherit",fontWeight:active?600:400,
              }}>{label}</button>
            );
          })}
        </div>

        {/* TODAY */}
        {view==="today" && (
          <div>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
              <span style={{ fontSize:12,color:C.muted }}>{fmtDate(t)}</span>
              {habits.length>0 && <span style={{ fontSize:13,fontWeight:700,color:done===habits.length?C.green:C.accent }}>{done}/{habits.length}</span>}
            </div>
            {habits.length>0 && <div style={{marginBottom:16}}><ProgressBar value={habits.length?done/habits.length*100:0} color={done===habits.length?C.green:C.accent} height={5} /></div>}
            {habits.length===0
              ? <div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Aucune habitude. <span onClick={()=>setView("manage")} style={{color:C.accent,cursor:"pointer"}}>→ Gérer</span></div>
              : habits.map(h => {
                  const status=(h.dailyStatus||{})[t] ?? null;
                  const isDone=status==='validated';
                  const isInvalid=status==='invalidated';
                  const s=streak(h);
                  const isExpanded = expandedHabitId === h.id;
                  if (h.multiple) {
                    const dayItems = (h.itemStatus||{})[t] || {};
                    const validatedCount = (h.items||[]).filter(it=>dayItems[it.id]==='validated').length;
                    const hasInvalid = (h.items||[]).some(it=>dayItems[it.id]==='invalidated');
                    const total = (h.items||[]).length;
                    const badgeColor = isDone?C.green:hasInvalid?C.red:C.accent;
                    const badgeBg = isDone?"rgba(16,185,129,0.18)":hasInvalid?"rgba(239,68,68,0.15)":"rgba(139,92,246,0.12)";
                    const badgeBorder = isDone?"rgba(16,185,129,0.3)":hasInvalid?"rgba(239,68,68,0.3)":C.border;
                    return (
                      <div key={h.id} style={{marginBottom:8}}>
                        <div style={{
                          display:"flex",alignItems:"center",gap:14,padding:"14px 16px",borderRadius:isExpanded?"16px 16px 0 0":16,
                          background:isDone?"rgba(16,185,129,0.07)":hasInvalid?"rgba(239,68,68,0.07)":C.surface2,
                          border:`1px solid ${isDone?"rgba(16,185,129,0.25)":hasInvalid?"rgba(239,68,68,0.25)":C.border}`,
                          borderBottom:isExpanded?`1px solid ${C.border}`:undefined,
                          transition:TR, cursor:"pointer",
                        }} onClick={()=>setExpandedHabitId(isExpanded?null:h.id)}>
                          <div onClick={e=>{e.stopPropagation();setSheetId(h.id);}} style={{display:"flex",alignItems:"center",gap:14,flex:1,minWidth:0,cursor:"pointer"}}>
                            <span style={{fontSize:24,flexShrink:0}}>{h.emoji}</span>
                            <div style={{flex:1,minWidth:0}}>
                              <div style={{fontSize:15,fontWeight:500,color:isDone?C.muted:C.text,textDecoration:isDone?"line-through":"none"}}>{h.name}</div>
                              {s>0&&<div style={{fontSize:11,color:C.amber,marginTop:2}}>🔥 {s} jour{s>1?"s":""}</div>}
                            </div>
                          </div>
                          <div style={{display:"flex",alignItems:"center",gap:8}}>
                            <span className={animating.has(h.id)?"habit-pop":""} title="Total cumulé" style={{fontSize:12,fontWeight:700,color:C.faint,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap"}}>
                              {cumulTotal(h,t)} <span style={{fontWeight:500,fontSize:10.5}}>{habitUnit(h)}</span>
                            </span>
                            <div style={{padding:"4px 10px",borderRadius:999,fontSize:13,fontWeight:700,background:badgeBg,color:badgeColor,border:`1px solid ${badgeBorder}`}}>{validatedCount}/{total}</div>
                            <span style={{fontSize:12,color:C.muted,transition:"transform 0.2s",transform:isExpanded?"rotate(180deg)":"rotate(0deg)"}}>▼</span>
                          </div>
                        </div>
                        {isExpanded && (
                          <div style={{background:C.surface2,borderRadius:"0 0 16px 16px",border:`1px solid ${C.border}`,borderTop:"none",padding:"8px 16px 12px"}}>
                            {(h.items||[]).map(item => {
                              const itemStatus = dayItems[item.id] ?? null;
                              const isVal = itemStatus==='validated';
                              const isInv = itemStatus==='invalidated';
                              return (
                                <div key={item.id} onClick={()=>toggleItem(h.id,item.id)} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",cursor:"pointer",borderBottom:`1px solid rgba(139,92,246,0.07)`}}>
                                  <div style={{
                                    width:20,height:20,borderRadius:5,flexShrink:0,
                                    background:isVal?C.green:isInv?C.red:"transparent",
                                    border:`2px solid ${isVal?C.green:isInv?C.red:"rgba(139,92,246,0.35)"}`,
                                    display:"flex",alignItems:"center",justifyContent:"center",
                                    color:"#fff",fontSize:13,fontWeight:700,transition:TR,
                                  }}>{isVal?"✓":isInv?"✕":null}</div>
                                  <span style={{fontSize:14,color:isVal?C.muted:isInv?C.red:C.text,textDecoration:isVal?"line-through":"none"}}>{item.name}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div key={h.id} style={{
                      display:"flex",alignItems:"center",gap:14,padding:"14px 16px",borderRadius:16,marginBottom:8,
                      background:isDone?"rgba(16,185,129,0.07)":isInvalid?"rgba(239,68,68,0.05)":C.surface2,
                      border:`1px solid ${isDone?"rgba(16,185,129,0.25)":isInvalid?"rgba(239,68,68,0.2)":C.border}`,
                      transition:TR,
                    }}>
                      <div onClick={()=>setSheetId(h.id)} style={{display:"flex",alignItems:"center",gap:14,flex:1,minWidth:0,cursor:"pointer"}}>
                        <span style={{fontSize:24,flexShrink:0}}>{h.emoji}</span>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:15,fontWeight:500,color:isDone?C.muted:isInvalid?"#ef4444":C.text,textDecoration:isDone?"line-through":"none"}}>{h.name}</div>
                          {s>0&&<div style={{fontSize:11,color:C.amber,marginTop:2}}>🔥 {s} jour{s>1?"s":""}</div>}
                        </div>
                      </div>
                      <span className={animating.has(h.id)?"habit-pop":""} title="Total cumulé" style={{fontSize:12,fontWeight:700,color:C.faint,fontVariantNumeric:"tabular-nums",flexShrink:0,whiteSpace:"nowrap"}}>
                        {cumulTotal(h,t)} <span style={{fontWeight:500,fontSize:10.5}}>{habitUnit(h)}</span>
                      </span>
                      <HabitToggle status={status} onToggle={()=>toggle(h.id)} />
                    </div>
                  );
                })
            }
          </div>
        )}

        {/* WEEK — dot grid */}
        {view==="week" && (
          <div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr repeat(7,36px)", gap:6, alignItems:"center", marginBottom:10 }}>
              <div />
              {DAY_LABELS.map((d,i) => (
                <div key={i} style={{ fontSize:11,fontWeight:600,textAlign:"center",color:week[i]===t?C.accent:C.muted }}>{d}</div>
              ))}
            </div>
            {habits.length===0&&<div style={{fontSize:13,color:C.muted}}>Aucune habitude.</div>}
            {habits.map(h => (
              <div key={h.id} style={{ display:"grid", gridTemplateColumns:"1fr repeat(7,36px)", gap:6, alignItems:"center", marginBottom:8 }}>
                <div style={{ fontSize:13,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",paddingRight:8 }}>{h.emoji} {h.name}</div>
                {week.map((d,i) => {
                  const status=(h.dailyStatus||{})[d] ?? null;
                  const isDone=status==='validated';
                  const isInvalid=status==='invalidated';
                  const isToday=d===t;
                  const canClick=d<=t;
                  return (
                    <div key={i} onClick={() => canClick&&toggle(h.id,d)} style={{
                      width:32,height:32,borderRadius:"50%",margin:"0 auto",
                      background:isDone?"rgba(16,185,129,0.6)":isInvalid?"rgba(239,68,68,0.6)":isToday?"rgba(139,92,246,0.08)":"rgba(139,92,246,0.05)",
                      border:`2px solid ${isToday?C.accent:isDone?"#10b981":isInvalid?"#ef4444":"transparent"}`,
                      display:"flex",alignItems:"center",justifyContent:"center",
                      fontSize:11,color:isDone||isInvalid?"#fff":C.faint,
                      cursor:canClick?"pointer":"default",transition:TR,
                    }}>
                      {isDone&&"✓"}{isInvalid&&"✕"}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {/* MONTH — contribution grid */}
        {view==="mois" && (
          <div>
            <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:20, justifyContent:"center" }}>
              <button onClick={prevMonth} style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"7px 14px",borderRadius:10,cursor:"pointer",fontFamily:"inherit",fontSize:14}}>←</button>
              <span style={{fontSize:14,fontWeight:700,color:C.text,minWidth:140,textAlign:"center"}}>{MONTH_FR[mMonth]} {mYear}</span>
              <button onClick={nextMonth} style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"7px 14px",borderRadius:10,cursor:"pointer",fontFamily:"inherit",fontSize:14}}>→</button>
            </div>
            {habits.length===0&&<div style={{fontSize:13,color:C.muted}}>Aucune habitude.</div>}
            {habits.map(h => {
              const days = monthDates(mYear, mMonth);
              return (
                <div key={h.id} style={{marginBottom:20}}>
                  <div style={{fontSize:13,fontWeight:500,color:C.text,marginBottom:8}}>{h.emoji} {h.name}</div>
                  <div style={{display:"flex",flexWrap:"wrap",gap:3}}>
                    {days.map(d => {
                      const status=(h.dailyStatus||{})[d] ?? null;
                      const isDone=status==='validated';
                      const isInvalid=status==='invalidated';
                      const isToday=d===t;
                      const canClick=d<=t;
                      return (
                        <div key={d} onClick={() => canClick&&toggle(h.id,d)} title={d.split("-")[2]} style={{
                          width:18,height:18,borderRadius:4,flexShrink:0,
                          background:isDone?"rgba(16,185,129,0.7)":isInvalid?"rgba(239,68,68,0.5)":"rgba(139,92,246,0.07)",
                          border:`1px solid ${isToday?C.accent:isDone?"#10b981":isInvalid?"#ef4444":"transparent"}`,
                          cursor:canClick?"pointer":"default",transition:TR,
                        }} />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* MANAGE */}
        {view==="manage" && (
          <div>
            {/* Alerte : un objectif long terme qu'aucune habitude ne nourrit */}
            {(() => {
              const orphans = ltGoals.filter(g => !habits.some(h => h.goalId === g.id));
              if (!orphans.length) return null;
              return (
                <div style={{marginBottom:14,padding:"12px 14px",borderRadius:14,background:C.amberBg,border:`1px solid ${C.amber}44`}}>
                  {orphans.map(g => (
                    <div key={g.id} onClick={()=>setNewGoalId(g.id)} title="Créer une habitude pour cet objectif"
                      style={{fontSize:12.5,color:C.text,lineHeight:1.5,cursor:"pointer",minHeight:32,display:"flex",alignItems:"center",gap:6}}>
                      <span style={{flexShrink:0}}>⚠️</span>
                      <span>Aucune habitude ne nourrit : <b style={{color:C.amber}}>{g.titre}</b></span>
                    </div>
                  ))}
                </div>
              );
            })()}
            <div style={{display:"flex",gap:8,marginBottom:8}}>
              <input value={newEmoji} onChange={e=>setNewEmoji(e.target.value)}
                style={{width:54,textAlign:"center",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"10px 4px",borderRadius:12,fontSize:20,fontFamily:"inherit",outline:"none"}} />
              <Input value={newName} onChange={setNewName} onKeyDown={e=>e.key==="Enter"&&!newMultiple&&add()} placeholder="Nom de l'habitude..." />
              {!newMultiple && <Btn onClick={add} variant="accent" style={{whiteSpace:"nowrap"}}>+</Btn>}
            </div>
            {ltGoals.length>0 && (
              <div style={{marginBottom:10}}>
                <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Objectif lié</div>
                <select value={newGoalId} onChange={e=>setNewGoalId(e.target.value)}
                  style={{width:"100%",minHeight:44,background:C.surface2,border:`1px solid ${newGoalId?C.accent:C.border}`,color:newGoalId?C.text:C.muted,padding:"10px 12px",borderRadius:12,fontSize:13,fontFamily:"inherit",outline:"none",cursor:"pointer"}}>
                  <option value="">Aucun</option>
                  {ltGoals.map(g=><option key={g.id} value={g.id}>{g.titre}</option>)}
                </select>
              </div>
            )}
            <div onClick={()=>setNewMultiple(v=>!v)} style={{display:"flex",alignItems:"center",gap:7,marginBottom:newMultiple?10:16,cursor:"pointer",userSelect:"none"}}>
              <div style={{
                width:18,height:18,borderRadius:4,flexShrink:0,
                background:newMultiple?C.accent:"transparent",
                border:`2px solid ${newMultiple?C.accent:"rgba(139,92,246,0.35)"}`,
                display:"flex",alignItems:"center",justifyContent:"center",
                color:"#fff",fontSize:12,fontWeight:700,transition:TR,
              }}>{newMultiple&&"✓"}</div>
              <span style={{fontSize:13,color:C.muted}}>Habitude multiple</span>
            </div>
            {newMultiple && (
              <div style={{background:C.surface3,borderRadius:12,padding:"12px 14px",marginBottom:16,border:`1px solid ${C.border}`}}>
                <div style={{fontSize:12,color:C.muted,marginBottom:8,fontWeight:600}}>Items de l'habitude</div>
                {newItems.map(item=>(
                  <div key={item.id} style={{display:"flex",alignItems:"center",gap:8,padding:"5px 0",borderBottom:`1px solid rgba(139,92,246,0.07)`}}>
                    <span style={{fontSize:13,color:C.text,flex:1}}>· {item.name}</span>
                    <button onClick={()=>setNewItems(newItems.filter(i=>i.id!==item.id))} style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:14,padding:"0 4px"}}>×</button>
                  </div>
                ))}
                <div style={{display:"flex",gap:8,marginTop:8}}>
                  <Input value={newItemText} onChange={setNewItemText}
                    onKeyDown={e=>{if(e.key==="Enter"&&newItemText.trim()){setNewItems(v=>[...v,{id:uid(),name:newItemText.trim()}]);setNewItemText("");}}}
                    placeholder="Ajouter un item..." />
                  <Btn onClick={()=>{if(newItemText.trim()){setNewItems(v=>[...v,{id:uid(),name:newItemText.trim()}]);setNewItemText("");}}} variant="ghost">+</Btn>
                </div>
                <Btn onClick={add} variant="accent" style={{width:"100%",marginTop:10}}>Créer l'habitude</Btn>
              </div>
            )}
            {habits.length===0&&<div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Aucune habitude définie.</div>}
            {habits.map((h, hi) => {
              const isEditing = editHabitId === h.id;
              return (
              <div key={h.id} style={{marginBottom:8}}>
                <div style={{display:"flex",alignItems:"center",gap:14,padding:"14px 16px",borderRadius:isEditing?"16px 16px 0 0":16,background:C.surface2,border:`1px solid ${C.border}`,borderBottom:isEditing?`1px solid ${C.border}`:undefined}}>
                  <EmojiInput value={h.emoji} onSave={v=>update(h.id,{emoji:v})} />
                  <div style={{flex:1,minWidth:0}}>
                    {isEditing ? (
                      <div style={{display:'flex',alignItems:'center',gap:6}}>
                        <input autoFocus value={editHabitName} onChange={e=>setEditHabitName(e.target.value)}
                          onBlur={()=>update(h.id,{name:editHabitName.trim()||h.name})}
                          onKeyDown={e=>{if(e.key==='Enter')update(h.id,{name:editHabitName.trim()||h.name});if(e.key==='Escape'){update(h.id,{name:editHabitName.trim()||h.name});setEditHabitId(null);}}}
                          style={{flex:1,background:'transparent',border:'none',borderBottom:`1px solid ${C.accent}`,color:C.text,fontSize:14,fontWeight:500,fontFamily:'inherit',outline:'none',padding:'2px 0'}} />
                        <span onClick={()=>setEditHabitId(null)} style={{fontSize:12,color:C.accent,cursor:'pointer',flexShrink:0}}>✓</span>
                      </div>
                    ) : (
                      <div style={{display:'flex',alignItems:'center',gap:6,cursor:'pointer'}} onClick={()=>{setEditHabitId(h.id);setEditHabitName(h.name);setEditItemText("");}}>
                        <div style={{fontSize:14,fontWeight:500,color:C.text}}>{h.name}</div>
                        {h.multiple && <span style={{fontSize:10,padding:"1px 6px",borderRadius:999,background:C.purpleBg,color:C.accent,border:`1px solid ${C.border}`}}>multiple</span>}
                        <span style={{fontSize:12,color:C.faint,flexShrink:0}}>✏️</span>
                      </div>
                    )}
                    <div style={{fontSize:11,color:C.muted,marginTop:3}}>{cumulTotal(h,t)} {habitUnit(h)} cumulés · {streak(h)} j. série</div>
                  </div>
                  <div style={{display:"flex",flexDirection:"column",gap:2,flexShrink:0}}>
                    <button onClick={()=>move(h.id,-1)} disabled={hi===0} aria-label="Monter" style={{width:30,height:24,borderRadius:6,border:`1px solid ${C.border}`,background:"transparent",color:hi===0?C.faint:C.text,cursor:hi===0?"default":"pointer",fontSize:12,lineHeight:1}}>▲</button>
                    <button onClick={()=>move(h.id,1)} disabled={hi===habits.length-1} aria-label="Descendre" style={{width:30,height:24,borderRadius:6,border:`1px solid ${C.border}`,background:"transparent",color:hi===habits.length-1?C.faint:C.text,cursor:hi===habits.length-1?"default":"pointer",fontSize:12,lineHeight:1}}>▼</button>
                  </div>
                  <Btn onClick={()=>del(h.id)} variant="ghost" style={{fontSize:12,color:C.red,borderColor:C.red+"40",padding:"6px 14px"}}>Suppr.</Btn>
                </div>
                {isEditing && (
                  <div style={{background:C.surface3,borderRadius:"0 0 16px 16px",border:`1px solid ${C.border}`,borderTop:"none",padding:"12px 16px"}}>
                    {/* ── La Cible : une habitude sert un objectif trimestriel, avec une fréquence cible ── */}
                    <div style={{marginBottom:10}}>
                      <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Objectif trimestriel servi {!h.okrId && <span style={{color:C.amber}}>· à choisir</span>}</div>
                      <select value={h.okrId||""} onChange={e=>update(h.id,{okrId:e.target.value||undefined})}
                        style={{width:"100%",minHeight:40,background:C.surface2,border:`1px solid ${h.okrId?C.border:C.amber}`,color:h.okrId?C.text:C.muted,padding:"9px 12px",borderRadius:10,fontSize:12.5,fontFamily:"inherit",outline:"none",cursor:"pointer"}}>
                        <option value="">Aucun</option>
                        {triGoals.map(g=><option key={g.id} value={g.id}>{g.titre}</option>)}
                      </select>
                    </div>
                    <div style={{marginBottom:10}}>
                      <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Fréquence cible (jours par semaine)</div>
                      <div style={{display:"flex",gap:6}}>
                        {[1,2,3,4,5,6,7].map(n=>(
                          <button key={n} onClick={()=>update(h.id,{freq:h.freq===n?undefined:n})}
                            style={{flex:1,minHeight:36,borderRadius:8,border:`1px solid ${h.freq===n?C.accent:C.border}`,background:h.freq===n?C.accent:"transparent",color:h.freq===n?"#fff":C.muted,fontWeight:700,fontSize:12.5,cursor:"pointer"}}>{n}</button>
                        ))}
                      </div>
                    </div>
                    {/* ── Effet cumulé : objectif, pourquoi, type, unité ── */}
                    {ltGoals.length>0 && (
                      <div style={{marginBottom:10}}>
                        <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Objectif lié</div>
                        <select value={h.goalId||""} onChange={e=>update(h.id,{goalId:e.target.value||undefined})}
                          style={{width:"100%",minHeight:40,background:C.surface2,border:`1px solid ${C.border}`,color:h.goalId?C.text:C.muted,padding:"9px 12px",borderRadius:10,fontSize:12.5,fontFamily:"inherit",outline:"none",cursor:"pointer"}}>
                          <option value="">Aucun</option>
                          {ltGoals.map(g=><option key={g.id} value={g.id}>{g.titre}</option>)}
                        </select>
                      </div>
                    )}
                    <div style={{marginBottom:10}}>
                      <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Pourquoi (1 phrase)</div>
                      <input value={h.pourquoi||""} maxLength={120} onChange={e=>update(h.id,{pourquoi:e.target.value})}
                        placeholder="Pourquoi cette habitude compte..."
                        style={{width:"100%",minHeight:40,boxSizing:"border-box",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"9px 12px",borderRadius:10,fontSize:12.5,fontFamily:"inherit",outline:"none"}} />
                    </div>
                    <div style={{display:"flex",gap:10,marginBottom:12}}>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Type</div>
                        <div style={{display:"flex",gap:6}}>
                          {[["construire","Construire"],["eliminer","Éliminer"]].map(([k,l])=>{
                            const sel=(h.kind||"construire")===k;
                            return <button key={k} onClick={()=>update(h.id,{kind:k})} style={{flex:1,minHeight:40,borderRadius:10,fontSize:12,fontFamily:"inherit",cursor:"pointer",border:`1px solid ${sel?C.accent:C.border}`,background:sel?C.accentBg:"transparent",color:sel?C.accent:C.muted}}>{l}</button>;
                          })}
                        </div>
                      </div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Unité</div>
                        <input value={h.unitLabel||""} onChange={e=>update(h.id,{unitLabel:e.target.value})}
                          placeholder={h.kind==="eliminer"?"jours sans":"jours"}
                          style={{width:"100%",minHeight:40,boxSizing:"border-box",background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"9px 12px",borderRadius:10,fontSize:12.5,fontFamily:"inherit",outline:"none"}} />
                      </div>
                    </div>
                    <div onClick={()=>update(h.id,{multiple:!h.multiple,items:h.multiple?[]:(h.items||[]),itemStatus:h.itemStatus||{}})} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginBottom:h.multiple?10:0}}>
                      <div style={{
                        width:18,height:18,borderRadius:4,flexShrink:0,
                        background:h.multiple?C.accent:"transparent",
                        border:`2px solid ${h.multiple?C.accent:"rgba(139,92,246,0.35)"}`,
                        display:"flex",alignItems:"center",justifyContent:"center",
                        color:"#fff",fontSize:12,fontWeight:700,transition:TR,
                      }}>{h.multiple&&"✓"}</div>
                      <span style={{fontSize:13,color:C.muted}}>Habitude multiple</span>
                    </div>
                    {h.multiple && (
                      <div>
                        <div style={{fontSize:12,color:C.muted,marginBottom:6,fontWeight:600}}>Items</div>
                        {(h.items||[]).map(item=>(
                          <div key={item.id} style={{display:"flex",alignItems:"center",gap:8,padding:"5px 0",borderBottom:`1px solid rgba(139,92,246,0.07)`}}>
                            <span style={{fontSize:13,color:C.text,flex:1}}>· {item.name}</span>
                            <button onClick={()=>update(h.id,{items:(h.items||[]).filter(i=>i.id!==item.id)})} style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:14,padding:"0 4px"}}>×</button>
                          </div>
                        ))}
                        <div style={{display:"flex",gap:8,marginTop:8}}>
                          <Input value={editItemText} onChange={setEditItemText}
                            onKeyDown={e=>{if(e.key==="Enter"&&editItemText.trim()){update(h.id,{items:[...(h.items||[]),{id:uid(),name:editItemText.trim()}]});setEditItemText("");}}}
                            placeholder="Ajouter un item..." />
                          <Btn onClick={()=>{if(editItemText.trim()){update(h.id,{items:[...(h.items||[]),{id:uid(),name:editItemText.trim()}]});setEditItemText("");}}} variant="ghost">+</Btn>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {(() => {
        const h = habits.find(x => x.id === sheetId);
        if (!h) return null;
        return (
          <HabitSheet
            habit={h} habits={habits} goals={goals}
            onClose={() => setSheetId(null)}
            onEdit={() => { setSheetId(null); setView("manage"); setEditHabitId(h.id); setEditHabitName(h.name); setEditItemText(""); }}
            onSavePourquoi={v => update(h.id, { pourquoi: v || undefined })}
            onOpenHabit={id => setSheetId(id)}
          />
        );
      })()}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// WORKPERF — Live session widget + modals
// ─────────────────────────────────────────────────────────────────────────────
function ActiveSessionWidget({ session, onStop, onPause, onResume }) {
  const elapsed = useElapsedWithPause(session);
  if (!session) return null;
  const paused = !!session.pausedAt;
  return (
    <div style={{
      position:'fixed', bottom:64, left:0, right:0, zIndex:100,
      background: paused ? 'rgba(30,28,20,0.97)' : 'rgba(26,24,48,0.97)',
      borderTop: `1px solid ${paused ? 'rgba(245,158,11,0.5)' : 'rgba(139,92,246,0.4)'}`,
      borderBottom:'1px solid rgba(0,0,0,0.1)', padding:'10px 16px',
      display:'flex', alignItems:'center', justifyContent:'space-between',
      backdropFilter:'blur(12px)',
    }}>
      <div>
        <div style={{fontSize:11,color: paused ? '#f59e0b' : '#9391b5',textTransform:'uppercase',letterSpacing:'0.08em'}}>
          {paused ? '⏸ EN PAUSE' : '⏱ EN COURS'} — {session.category}
        </div>
        <div style={{fontWeight:700,color:'#f1f0ff',fontSize:14}}>{session.name}</div>
      </div>
      <div style={{display:'flex',alignItems:'center',gap:8}}>
        <span style={{fontSize:18,fontWeight:700,color: paused ? '#f59e0b' : '#8b5cf6',fontVariantNumeric:'tabular-nums',letterSpacing:'0.02em'}}>
          {formatElapsed(elapsed)}
        </span>
        <button
          onClick={paused ? onResume : onPause}
          style={{background: paused ? '#f59e0b' : 'rgba(139,92,246,0.2)',color: paused ? '#fff' : '#a78bfa',border:`1px solid ${paused?'#f59e0b':'rgba(139,92,246,0.4)'}`,borderRadius:8,padding:'6px 12px',fontWeight:700,fontSize:12,cursor:'pointer',minHeight:36}}
        >
          {paused ? '▶ Reprendre' : '⏸ Pause'}
        </button>
        <button onClick={()=>onStop(elapsed)} style={{background:'#ef4444',color:'#fff',border:'none',borderRadius:8,padding:'6px 12px',fontWeight:700,fontSize:12,cursor:'pointer',minHeight:36}}>
          ✓ Fini
        </button>
      </div>
    </div>
  );
}

function LiveStopModal({ session, elapsed, onConfirm, onCancel }) {
  const [type, setType] = useState('DEEP');
  const [efficience, setEfficience] = useState('💡💡💡');
  return (
    <div style={{position:'fixed',inset:0,zIndex:500,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
      <div onClick={onCancel} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}} />
      <div className="slide-up" style={{position:'relative',width:'min(480px,100%)',background:'#12112a',borderRadius:24,border:'1px solid rgba(139,92,246,0.25)',padding:'24px'}}>
        <div style={{fontSize:14,fontWeight:700,color:'#f1f0ff',textAlign:'center',marginBottom:4,textTransform:'uppercase',letterSpacing:'0.08em'}}>⏹ Fin de session</div>
        <div style={{fontSize:13,color:'#9391b5',textAlign:'center',marginBottom:20}}>{session?.name} · {formatElapsed(elapsed)}</div>
        <div style={{fontSize:10,color:'#9391b5',marginBottom:6,textTransform:'uppercase',letterSpacing:'0.08em'}}>Type</div>
        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:16}}>
          {WP_TYPES.map(tp=>(
            <button key={tp} onClick={()=>setType(tp)} style={{padding:'7px 15px',borderRadius:999,fontSize:12,border:`1px solid ${type===tp?WP_TYPE_C[tp]:'rgba(139,92,246,0.2)'}`,background:type===tp?WP_TYPE_C[tp]+'22':'transparent',color:type===tp?WP_TYPE_C[tp]:'#9391b5',fontFamily:'inherit',cursor:'pointer',fontWeight:type===tp?600:400}}>{tp}</button>
          ))}
        </div>
        <div style={{fontSize:10,color:'#9391b5',marginBottom:6,textTransform:'uppercase',letterSpacing:'0.08em'}}>Efficience</div>
        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:20}}>
          {WP_EFFICIENCE.map(e=>(
            <button key={e} onClick={()=>setEfficience(e)} style={{padding:'7px 12px',borderRadius:999,fontSize:15,border:`1px solid ${efficience===e?'#8b5cf6':'rgba(139,92,246,0.2)'}`,background:efficience===e?'rgba(139,92,246,0.15)':'transparent',fontFamily:'inherit',cursor:'pointer'}}>{e}</button>
          ))}
        </div>
        <button onClick={()=>onConfirm({type,efficience})} style={{width:'100%',background:'linear-gradient(135deg,#8b5cf6,#6366f1)',color:'#fff',border:'none',borderRadius:14,padding:'14px',fontSize:14,fontWeight:700,cursor:'pointer'}}>
          Enregistrer la session
        </button>
      </div>
    </div>
  );
}

function SessionChoiceModal({ onClose, onLive, onLog }) {
  return (
    <div style={{position:'fixed',inset:0,zIndex:400,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
      <div onClick={onClose} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}} />
      <div className="slide-up" style={{
        position:'relative',width:'min(480px,100%)',background:'#12112a',
        borderRadius:24,border:'1px solid rgba(139,92,246,0.25)',
        padding:'28px 24px',
      }}>
        <div style={{fontSize:14,fontWeight:700,color:'#f1f0ff',textAlign:'center',marginBottom:24,textTransform:'uppercase',letterSpacing:'0.08em'}}>Nouvelle Session</div>
        <button onClick={onLive} style={{
          width:'100%',background:'linear-gradient(135deg,#8b5cf6,#6366f1)',color:'#fff',
          border:'none',borderRadius:16,padding:'18px 20px',fontSize:15,fontWeight:700,
          cursor:'pointer',marginBottom:12,textAlign:'left',
        }}>
          <div style={{fontSize:22,marginBottom:4}}>▶</div>
          <div>Démarrer en live</div>
          <div style={{fontSize:12,fontWeight:400,opacity:0.8,marginTop:2}}>Chrono Clockify-style</div>
        </button>
        <button onClick={onLog} style={{
          width:'100%',background:'transparent',color:'#9391b5',
          border:'1px solid rgba(139,92,246,0.3)',borderRadius:16,padding:'18px 20px',fontSize:15,fontWeight:600,
          cursor:'pointer',textAlign:'left',
        }}>
          <div style={{fontSize:22,marginBottom:4}}>📝</div>
          <div>Logger une session</div>
          <div style={{fontSize:12,fontWeight:400,opacity:0.7,marginTop:2}}>Session passée</div>
        </button>
      </div>
    </div>
  );
}

function LiveStartForm({ onClose, onLaunch, initialName = '' }) {
  const [name, setName] = useState(initialName);
  const [cat, setCat] = useState('BUSINESS');
  return (
    <div style={{position:'fixed',inset:0,zIndex:400,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
      <div onClick={onClose} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}} />
      <div className="slide-up" style={{
        position:'relative',width:'min(480px,100%)',background:'#12112a',
        borderRadius:24,border:'1px solid rgba(139,92,246,0.25)',
        padding:'24px',
      }}>
        <div style={{fontSize:14,fontWeight:700,color:'#f1f0ff',textAlign:'center',marginBottom:20,textTransform:'uppercase',letterSpacing:'0.08em'}}>▶ Session Live</div>
        <input value={name} onChange={e=>setName(e.target.value)} placeholder="Nom de la session..."
          style={{width:'100%',background:'#1a1830',border:'1px solid rgba(139,92,246,0.3)',color:'#f1f0ff',padding:'12px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:12}} />
        <select value={cat} onChange={e=>setCat(e.target.value)}
          style={{width:'100%',background:'#1a1830',border:'1px solid rgba(139,92,246,0.3)',color:'#f1f0ff',padding:'12px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:20}}>
          {WP_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
        </select>
        <button onClick={()=>{ if(!name.trim()) return; onLaunch(name.trim(),cat); onClose(); }}
          style={{width:'100%',background:'linear-gradient(135deg,#8b5cf6,#6366f1)',color:'#fff',border:'none',borderRadius:14,padding:'15px',fontSize:15,fontWeight:700,cursor:'pointer'}}>
          ▶ Lancer la session
        </button>
      </div>
    </div>
  );
}

function SessionLogForm({ onClose, initialName = '' }) {
  const [form, setForm] = useState({tache:initialName,temps:'',type:'DEEP',domaine:'BUSINESS',efficience:'💡💡💡'});
  const set = p => setForm(f=>({...f,...p}));
  const save = () => {
    if (!form.tache.trim() || !form.temps) return;
    const sessions = getLS("lp_workperf", []);
    setLS("lp_workperf", [...sessions, {id:uid(),tache:form.tache.trim(),date:todayStr(),temps:parseInt(form.temps),type:form.type,domaine:form.domaine,efficience:form.efficience}]);
    onClose();
  };
  return (
    <div style={{position:'fixed',inset:0,zIndex:400,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
      <div onClick={onClose} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}} />
      <div className="slide-up" style={{position:'relative',width:'min(480px,100%)',background:C.surface,borderRadius:24,border:`1px solid ${C.borderMid}`,padding:'24px'}}>
        <div style={{fontSize:14,fontWeight:700,color:C.text,textAlign:'center',marginBottom:20,textTransform:'uppercase',letterSpacing:'0.08em'}}>📝 Logger une session</div>
        <input value={form.tache} onChange={e=>set({tache:e.target.value})} placeholder="Nom de la session / tâche..."
          style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'11px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:10}} />
        <div style={{display:'flex',gap:8,marginBottom:10}}>
          <div style={{flex:1}}>
            <div style={{fontSize:10,color:C.muted,marginBottom:5}}>Durée (minutes)</div>
            <input type="number" min="1" value={form.temps} onChange={e=>set({temps:e.target.value})} placeholder="min"
              style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'11px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box'}} />
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:10,color:C.muted,marginBottom:5}}>Domaine</div>
            <select value={form.domaine} onChange={e=>set({domaine:e.target.value})}
              style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'11px 14px',borderRadius:12,fontSize:13,fontFamily:'inherit',outline:'none',boxSizing:'border-box'}}>
              {WP_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Type</div>
        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:12}}>
          {WP_TYPES.map(tp=>(
            <button key={tp} onClick={()=>set({type:tp})} style={{padding:'6px 13px',borderRadius:999,fontSize:12,border:`1px solid ${form.type===tp?WP_TYPE_C[tp]:C.border}`,background:form.type===tp?WP_TYPE_C[tp]+'20':'transparent',color:form.type===tp?WP_TYPE_C[tp]:C.muted,fontFamily:'inherit',cursor:'pointer'}}>{tp}</button>
          ))}
        </div>
        <div style={{fontSize:10,color:C.muted,marginBottom:6}}>Efficience</div>
        <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:16}}>
          {WP_EFFICIENCE.map(e=>(
            <button key={e} onClick={()=>set({efficience:e})} style={{padding:'6px 12px',borderRadius:999,fontSize:14,border:`1px solid ${form.efficience===e?C.accent:C.border}`,background:form.efficience===e?C.accentBg:'transparent',fontFamily:'inherit',cursor:'pointer'}}>{e}</button>
          ))}
        </div>
        <button onClick={save} disabled={!form.tache.trim()||!form.temps}
          style={{width:'100%',background:GRAD,color:'#fff',border:'none',borderRadius:14,padding:'13px',fontSize:14,fontWeight:700,cursor:'pointer',opacity:form.tache.trim()&&form.temps?1:0.5}}>
          Enregistrer
        </button>
      </div>
    </div>
  );
}

function WPReview({ sessions, onDelete, onEdit }) {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const [expanded, setExpanded] = useState({});
  const toggle = d => setExpanded(e => ({...e,[d]:!e[d]}));

  const total = sessions.reduce((a,s)=>a+s.temps,0);
  const byType = sessions.reduce((acc,s)=>{ acc[s.type]=(acc[s.type]||0)+s.temps; return acc; },{});
  const byDomaine = sessions.reduce((acc,s)=>{ acc[s.domaine]=(acc[s.domaine]||0)+s.temps; return acc; },{});
  const domaines = Object.keys(byDomaine).sort((a,b)=>byDomaine[b]-byDomaine[a]);

  if (!sessions.length) return <div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Aucune session sur cette période.</div>;

  return (
    <div>
      {/* Total + type pills */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <span style={{fontSize:22,fontWeight:700,color:C.accent}}>{fmtMin(total)}</span>
        <div style={{display:"flex",gap:6,flexWrap:"wrap",justifyContent:"flex-end"}}>
          {WP_TYPES.filter(t=>byType[t]).map(t=>{
            const pct=Math.round(byType[t]/total*100);
            return <span key={t} style={{fontSize:11,fontWeight:600,color:WP_TYPE_C[t],background:WP_TYPE_C[t]+"18",padding:"3px 9px",borderRadius:999}}>{t} {pct}%</span>;
          })}
        </div>
      </div>

      {/* Domaine breakdown */}
      {domaines.map(d => {
        const pct = Math.round(byDomaine[d]/total*100);
        const open = expanded[d];
        const ds = sessions.filter(s=>s.domaine===d).sort((a,b)=>b.date.localeCompare(a.date));
        return (
          <div key={d} style={{marginBottom:8}}>
            <div onClick={()=>toggle(d)} style={{
              background:C.surface2,border:`1px solid ${open?C.borderMid:C.border}`,borderRadius:open?"14px 14px 0 0":14,
              padding:"12px 14px",cursor:"pointer",
            }}>
              <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:7}}>
                <span style={{fontSize:13,fontWeight:600,color:C.text,flex:1}}>{d}</span>
                <span style={{fontSize:12,color:C.accent,fontWeight:700}}>{fmtMin(byDomaine[d])}</span>
                <span style={{fontSize:12,color:C.muted,minWidth:34,textAlign:"right"}}>{pct}%</span>
                <span style={{fontSize:11,color:C.muted,marginLeft:2}}>{open?"▲":"▼"}</span>
              </div>
              <div style={{height:5,borderRadius:999,background:C.surface3,overflow:"hidden"}}>
                <div style={{height:"100%",width:`${pct}%`,background:C.accent,borderRadius:999,transition:"width 0.4s ease"}} />
              </div>
            </div>
            {open && (
              <div style={{background:C.surface,border:`1px solid ${C.borderMid}`,borderTop:"none",borderRadius:"0 0 14px 14px",padding:"8px 8px 4px"}}>
                {ds.map(s=>(
                  <div key={s.id}>
                    <div style={{fontSize:10,color:C.muted,paddingLeft:8,paddingTop:4,paddingBottom:2}}>{fmtDate(s.date)}</div>
                    <WPCard s={s} onDelete={onDelete} onEdit={onEdit} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Tokens DA Cyber Focus (theme-light) — partagés par les modules reskinnés ──
const CF = {
  bg:"#0B0714", surface:"#181225", surface2:"#181225", surface3:"#221A36",
  border:"rgba(168,85,247,0.18)", borderMid:"rgba(168,85,247,0.38)",
  accent:"#A855F7", accent2:"#EC4899", accentBg:"rgba(168,85,247,0.16)",
  text:"#F4F2FF", muted:"#9990C0", faint:"#6B6390",
  green:"#34D399", greenBg:"rgba(52,211,153,0.14)",
  red:"#FB7185", redBg:"rgba(251,113,133,0.14)",
  blue:"#60A5FA", blueBg:"rgba(96,165,250,0.14)",
  purple:"#A855F7", purpleBg:"rgba(168,85,247,0.16)",
  amber:"#FBBF24", amberBg:"rgba(251,191,36,0.16)",
  orange:"#FB923C", pink:"#EC4899", cyan:"#22D3EE",
};
const CF_GRAD = "linear-gradient(135deg,#A855F7,#EC4899)";
const CF_GLOW = "0 0 28px rgba(168,85,247,0.45)";
const CF_GLOW_SM = "0 0 16px rgba(168,85,247,0.40)";
const CF_FONT = "var(--font-display)";

// En-tête réutilisable nouvelle DA — transparent, fondu dans le fond commun (aucun ruban)
function CFHeader({ eyebrow, title, action }) {
  return (
    <div className="page-head" style={{ padding:"22px 16px 12px", display:"flex", alignItems:"flex-end", justifyContent:"space-between", gap:12 }}>
      <div>
        {eyebrow && <div style={{ fontSize:10, color:CF.accent, textTransform:"uppercase", letterSpacing:"0.18em", fontWeight:700, marginBottom:4 }}>{eyebrow}</div>}
        <div style={{ fontFamily:CF_FONT, fontSize:26, fontWeight:800, color:CF.text, letterSpacing:"-0.02em", lineHeight:1 }}>{title}</div>
      </div>
      {action}
    </div>
  );
}

function WorkPerfModule({ activeSession, onSessionStart, onSessionStop }) {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const [sessions, setSessions] = useState(() => getLS("lp_workperf", []));
  const [view, setView] = useState("today");
  const [form, setForm] = useState({ tache:"",temps:"",type:"DEEP",domaine:"BUSINESS",efficience:"💡💡💡" });
  const [showForm, setShowForm] = useState(false);
  const [showChoice, setShowChoice] = useState(false);
  const [showLive, setShowLive] = useState(false);
  const save = d => { setSessions(d); setLS("lp_workperf", d); };
  const add  = () => {
    if(!form.tache.trim()||!form.temps) return;
    save([...sessions,{id:uid(),tache:form.tache.trim(),date:todayStr(),temps:parseInt(form.temps),type:form.type,domaine:form.domaine,efficience:form.efficience}]);
    setForm(f=>({...f,tache:"",temps:""})); setShowForm(false);
  };
  const del  = id => save(sessions.filter(s=>s.id!==id));
  const edit = (id, patch) => save(sessions.map(s=>s.id===id?{...s,...patch}:s));
  const t=todayStr();
  const currentMonth=t.slice(0,7); // "YYYY-MM"
  const todaySessions=sessions.filter(s=>s.date===t);
  const weekSessions=sessions.filter(s=>weekDates().includes(s.date));
  const monthSessions=sessions.filter(s=>s.date.startsWith(currentMonth));
  const totalToday=todaySessions.reduce((a,s)=>a+s.temps,0);
  const deepToday=todaySessions.filter(s=>s.type==="DEEP").reduce((a,s)=>a+s.temps,0);
  const weekTotal=weekSessions.reduce((a,s)=>a+s.temps,0);
  return (
    <div className="theme-light" style={{minHeight:"calc(100dvh * var(--zk))",fontFamily:"var(--font-body)",color:C.text}}>
      <CFHeader eyebrow="Deep Work" title="WorkPerf" action={<button onClick={()=>setShowChoice(true)} style={{background:GRAD,color:"#fff",border:"none",padding:"10px 20px",borderRadius:12,fontSize:13,fontWeight:700,cursor:"pointer",boxShadow:GLOW_SM,fontFamily:"inherit",minHeight:44}}>+ Session</button>}/>
      {showChoice && <SessionChoiceModal onClose={()=>setShowChoice(false)} onLive={()=>{setShowChoice(false);setShowLive(true);}} onLog={()=>{setShowChoice(false);setShowForm(true);}} />}
      {showLive && <LiveStartForm onClose={()=>setShowLive(false)} onLaunch={(name,cat)=>{onSessionStart({name,category:cat,startTime:Date.now()});}} />}
      <div style={{padding:"16px 16px 100px"}}>
        {/* HERO focus — boxless, anneau dégradé (qualité Deep) */}
        {view==="today" && (()=>{
          const deepShare = totalToday>0 ? Math.round(deepToday/totalToday*100) : 0;
          const RING=148, SW=12, R=(RING-SW)/2, CIRC=2*Math.PI*R, off=CIRC*(1-deepShare/100);
          const Metric = ({value,label,color}) => (
            <div style={{textAlign:"center",minWidth:74}}>
              <div style={{fontFamily:FONT_D,fontSize:22,fontWeight:800,color:color||C.text,lineHeight:1,fontVariantNumeric:"tabular-nums"}}>{value}</div>
              <div style={{fontSize:10,color:C.muted,marginTop:6,textTransform:"uppercase",letterSpacing:"0.08em",fontWeight:600}}>{label}</div>
            </div>
          );
          return (
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:16,margin:"10px 0 30px",flexWrap:"wrap"}}>
              <Metric value={fmtMin(totalToday)||"—"} label="Total auj." color={C.accent} />
              <div style={{position:"relative",width:RING,height:RING,flexShrink:0}}>
                <svg width={RING} height={RING} style={{transform:"rotate(-90deg)",display:"block"}}>
                  <defs>
                    <linearGradient id="wpRing" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#22D3EE"/><stop offset="55%" stopColor="#A855F7"/><stop offset="100%" stopColor="#EC4899"/>
                    </linearGradient>
                  </defs>
                  <circle cx={RING/2} cy={RING/2} r={R} fill="none" stroke={C.surface3} strokeWidth={SW}/>
                  <circle cx={RING/2} cy={RING/2} r={R} fill="none" stroke="url(#wpRing)" strokeWidth={SW}
                    strokeDasharray={CIRC} strokeDashoffset={off} strokeLinecap="round"
                    style={{transition:"stroke-dashoffset 0.6s cubic-bezier(0.4,0,0.2,1)",filter:"drop-shadow(0 0 6px rgba(168,85,247,0.7))"}}/>
                </svg>
                <div style={{position:"absolute",inset:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
                  <div style={{fontFamily:FONT_D,fontSize:36,fontWeight:800,color:C.text,lineHeight:1,fontVariantNumeric:"tabular-nums"}}>{deepShare}<span style={{fontSize:18,fontWeight:600}}>%</span></div>
                  <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginTop:4,fontWeight:700}}>Deep</div>
                </div>
              </div>
              <Metric value={fmtMin(weekTotal)||"—"} label="Semaine" color={C.blue} />
            </div>
          );
        })()}

        {/* Inline add form */}
        {showForm && (
          <div className="slide-up" style={{background:C.surface2,border:`1px solid ${C.borderMid}`,borderRadius:18,padding:16,marginBottom:16}}>
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <Input value={form.tache} onChange={v=>setForm(f=>({...f,tache:v}))} onKeyDown={e=>e.key==="Enter"&&add()} placeholder="Tâche..." style={{flex:1}} />
              <input type="number" min="1" placeholder="min" value={form.temps} onChange={e=>setForm(f=>({...f,temps:e.target.value}))}
                style={{width:70,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:"10px 8px",borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none"}} />
            </div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10}}>
              {WP_TYPES.map(tp=>(
                <button key={tp} onClick={()=>setForm(f=>({...f,type:tp}))} style={{
                  padding:"6px 14px",borderRadius:999,fontSize:12,border:`1px solid ${form.type===tp?WP_TYPE_C[tp]:C.border}`,
                  background:form.type===tp?WP_TYPE_C[tp]+"22":"transparent",color:form.type===tp?WP_TYPE_C[tp]:C.muted,
                  fontFamily:"inherit",fontWeight:form.type===tp?600:400,
                }}>{tp}</button>
              ))}
            </div>
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <Select value={form.domaine} options={WP_DOMAINES} onChange={v=>setForm(f=>({...f,domaine:v}))} style={{flex:1}} />
              <Select value={form.efficience} options={WP_EFFICIENCE} onChange={v=>setForm(f=>({...f,efficience:v}))} />
            </div>
            <Btn onClick={add} variant="accent" style={{width:"100%"}}>+ Enregistrer</Btn>
          </div>
        )}

        {/* View tabs */}
        <div style={{display:"flex",gap:6,marginBottom:16,flexWrap:"wrap"}}>
          {[["today","Aujourd'hui"],["week","Cette semaine"],["month","Ce mois"]].map(([id,label])=>{
            const active=view===id;
            return <button key={id} onClick={()=>setView(id)} style={{padding:"8px 18px",borderRadius:999,border:`1px solid ${active?C.accent:C.border}`,background:active?C.accentBg:C.surface2,color:active?C.accent:C.muted,cursor:"pointer",fontSize:13,fontFamily:"inherit",fontWeight:active?600:400}}>{label}</button>;
          })}
        </div>

        {view==="today" && (todaySessions.length===0
          ? <div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"48px 0"}}>Aucune session aujourd'hui.</div>
          : todaySessions.map(s=><WPCard key={s.id} s={s} onDelete={del} onEdit={edit} />)
        )}

        {view==="week" && <WPReview sessions={weekSessions} onDelete={del} onEdit={edit} />}

        {view==="month" && <WPReview sessions={monthSessions} onDelete={del} onEdit={edit} />}
      </div>
    </div>
  );
}

function WPCard({ s, onDelete, onEdit }) {
  const C = CF, GRAD = CF_GRAD, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const tc = WP_TYPE_C[s.type] || C.muted;

  const startEdit = () => {
    setDraft({ tache: s.tache, temps: s.temps, type: s.type, domaine: s.domaine, efficience: s.efficience });
    setEditing(true);
  };
  const saveEdit = () => {
    if (!draft.tache.trim() || !draft.temps) return;
    onEdit(s.id, { ...draft, temps: parseInt(draft.temps) });
    setEditing(false);
  };
  const cancel = () => setEditing(false);

  if (editing) {
    const dtc = WP_TYPE_C[draft.type] || C.muted;
    return (
      <div className="slide-up" style={{borderRadius:14,marginBottom:8,background:C.surface2,border:`1px solid ${C.borderMid}`,borderLeft:`3px solid ${dtc}`,padding:"12px 16px"}}>
        <div style={{display:"flex",gap:8,marginBottom:8}}>
          <input
            autoFocus
            value={draft.tache}
            onChange={e=>setDraft(d=>({...d,tache:e.target.value}))}
            placeholder="Tâche..."
            style={{flex:1,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:"8px 10px",borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none"}}
          />
          <input
            type="number" min="1"
            value={draft.temps}
            onChange={e=>setDraft(d=>({...d,temps:e.target.value}))}
            placeholder="min"
            style={{width:64,background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:"8px 8px",borderRadius:10,fontSize:13,fontFamily:"inherit",outline:"none"}}
          />
        </div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
          {WP_TYPES.map(tp=>(
            <button key={tp} onClick={()=>setDraft(d=>({...d,type:tp}))} style={{
              padding:"5px 12px",borderRadius:999,fontSize:12,border:`1px solid ${draft.type===tp?WP_TYPE_C[tp]:C.border}`,
              background:draft.type===tp?WP_TYPE_C[tp]+"22":"transparent",color:draft.type===tp?WP_TYPE_C[tp]:C.muted,
              fontFamily:"inherit",fontWeight:draft.type===tp?600:400,cursor:"pointer",
            }}>{tp}</button>
          ))}
        </div>
        <div style={{display:"flex",gap:8,marginBottom:10}}>
          <Select value={draft.domaine} options={WP_DOMAINES} onChange={v=>setDraft(d=>({...d,domaine:v}))} style={{flex:1}} />
          <Select value={draft.efficience} options={WP_EFFICIENCE} onChange={v=>setDraft(d=>({...d,efficience:v}))} />
        </div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={saveEdit} style={{flex:1,background:C.accent,color:"#fff",border:"none",padding:"8px 0",borderRadius:10,fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:"inherit"}}>Enregistrer</button>
          <button onClick={cancel} style={{flex:1,background:C.surface3,color:C.muted,border:`1px solid ${C.border}`,padding:"8px 0",borderRadius:10,fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>Annuler</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{display:"flex",alignItems:"center",gap:12,padding:"13px 6px",borderBottom:`1px solid ${C.border}`}}>
      <div style={{width:8,height:8,borderRadius:"50%",background:tc,boxShadow:`0 0 8px ${tc}`,flexShrink:0}}/>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:14,fontWeight:600,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{s.tache}</div>
        <div style={{display:"flex",gap:8,marginTop:3}}>
          <span style={{fontSize:11,color:tc,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.05em"}}>{s.type}</span>
          <span style={{fontSize:11,color:C.muted}}>{s.domaine}</span>
          <span style={{fontSize:11,color:C.muted}}>{s.efficience}</span>
        </div>
      </div>
      <div style={{textAlign:"right",flexShrink:0}}>
        <div style={{fontFamily:FONT_D,fontSize:17,fontWeight:800,color:C.text,fontVariantNumeric:"tabular-nums"}}>{fmtMin(s.temps)}</div>
        <div style={{display:"flex",gap:12,justifyContent:"flex-end",marginTop:2}}>
          <span onClick={startEdit} style={{fontSize:12,color:C.muted,cursor:"pointer"}}>✎</span>
          <span onClick={()=>onDelete(s.id)} style={{fontSize:12,color:C.muted,cursor:"pointer"}}>✕</span>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DAILY PAPER
// ─────────────────────────────────────────────────────────────────────────────
function DJRating({ label, options, value, onChange }) {
  const C = CF, GRAD = CF_GRAD, GLOW_SM = CF_GLOW_SM;
  const idx = options.indexOf(value);
  return (
    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
      <span style={{fontSize:11,color:C.muted,minWidth:44}}>{label}</span>
      <div style={{display:"flex",gap:4}}>
        {options.map((o,i) => (
          <div key={i} onClick={()=>onChange(value===o?"":o)} style={{
            width:30,height:30,borderRadius:9,cursor:"pointer",
            background:idx>=i?GRAD:"transparent",
            border:`1px solid ${idx>=i?"transparent":C.border}`,
            display:"flex",alignItems:"center",justifyContent:"center",
            fontSize:12,fontWeight:700,
            color:idx>=i?"#fff":C.faint,
            boxShadow:idx>=i&&i===idx?GLOW_SM:"none",
            transition:TR,
          }}>{i+1}</div>
        ))}
      </div>
    </div>
  );
}

// Carte de ressenti — jauge équalizer 5 crans, un tap règle le niveau (re-tap efface).
// Chaque métrique a sa teinte : le ressenti du jour se lit d'un coup d'œil en couleur.
function RitualGauge({ glyph, label, color, options, value, onChange }) {
  const C = CF;
  const idx = options.indexOf(value); // -1 si vide
  const set = idx >= 0;
  return (
    <div style={{background:C.surface2,border:`1px solid ${set?`${color}44`:C.border}`,borderRadius:14,padding:"10px 12px",transition:"border-color 0.2s"}}>
      <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:8}}>
        <span style={{fontSize:13,color:set?color:C.faint,lineHeight:1}}>{glyph}</span>
        <span style={{flex:1,fontSize:11,color:C.muted,fontWeight:600}}>{label}</span>
        <span style={{fontFamily:CF_FONT,fontSize:11,fontWeight:800,color:set?color:C.faint,fontVariantNumeric:"tabular-nums"}}>{set?`${idx+1}/5`:"—"}</span>
      </div>
      <div style={{display:"flex",gap:4,alignItems:"flex-end",height:24}}>
        {options.map((o,i)=>(
          <div key={i} onClick={()=>onChange(value===o?"":o)} style={{
            flex:1,height:9+i*3.5,borderRadius:3,cursor:"pointer",
            background:set&&idx>=i?(i===idx?color:`${color}88`):C.surface3,
            boxShadow:set&&i===idx?`0 0 10px ${color}66`:"none",
            transition:"background 0.15s, box-shadow 0.15s",
          }} />
        ))}
      </div>
    </div>
  );
}

// Blocs récurrents du Daily Paper : un bloc (nom + couleur) apparaît chaque jour
// à partir de sa création, jusqu'à sa suppression (archivedAt). Le contenu écrit
// reste dans chaque jour (entry.customItems) : supprimer un bloc garde l'historique.
const blockStart = g => g.from || (g.createdAt || "").slice(0, 10);
const blockVisibleOn = (g, date, entry) => {
  const to = g.archivedAt || "";
  if (to && date >= to) return false;
  const from = blockStart(g);
  if (!from || date >= from) return true;
  return (entry?.customItems || []).some(tc => tc.itemId === g.id);
};

function RetrospectiveCards({ entry, date, onFieldChange, customGlobalItems, onAddCustomItem, onRemoveCustomItem, onUpdateCustomContent, onEditGlobalItem, onNav }) {
  const C = CF;
  const [showItemModal, setShowItemModal] = useState(false);
  const FIXED = [
    { key:'win',      label:'WIN',        icon:'🏆', color:'#34D399' },
    { key:'loss',     label:'LOSS',       icon:'💔', color:'#FB7185' },
    { key:'ameliorer',label:'À AMÉLIORER',icon:'🔧', color:'#60A5FA' },
  ];
  const todayCustomFull = customGlobalItems
    .filter(g => blockVisibleOn(g, date, entry))
    .map(g => ({ ...g, content: (entry.customItems || []).find(tc => tc.itemId === g.id)?.content || "" }));
  const block = (color, head, value, onChange, placeholder) => (
    <div style={{display:'flex',gap:12,paddingBottom:16,marginBottom:16,borderBottom:`1px solid ${C.border}`}}>
      <div style={{width:3,borderRadius:3,background:color,flexShrink:0,boxShadow:`0 0 8px ${color}`}}/>
      <div style={{flex:1,minWidth:0}}>
        <div style={{marginBottom:6}}>{head}</div>
        <textarea value={value} onChange={onChange} placeholder={placeholder} rows={2}
          style={{width:'100%',background:'transparent',border:'none',color:C.text,resize:'vertical',fontFamily:'inherit',fontSize:14,lineHeight:1.6,outline:'none',boxSizing:'border-box'}} />
      </div>
    </div>
  );
  return (
    <div>
      {FIXED.map(({key,label,icon,color})=>block(
        color,
        <span style={{color,fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.12em'}}>{icon} {label}</span>,
        entry[key]||'', e=>onFieldChange(key,e.target.value),
        key==='win'?'Qu\'est-ce qui t\'a rendu fier aujourd\'hui ?':key==='loss'?'Qu\'est-ce qui n\'a pas marché ?':'Que feras-tu mieux demain ?'
      ))}
      {todayCustomFull.map(item=>block(
        item.color,
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <span style={{color:item.color,fontWeight:700,fontSize:11,textTransform:'uppercase',letterSpacing:'0.12em'}}>{item.name}</span>
          <div style={{display:'flex',gap:10}}>
            <span onClick={()=>onEditGlobalItem(item.id)} style={{fontSize:13,cursor:'pointer',color:C.muted}}>✏️</span>
            <span onClick={()=>{ if(window.confirm(`Supprimer le bloc « ${item.name} » ? Il n'apparaîtra plus les jours suivants (l'historique est conservé).`)) onRemoveCustomItem(item.id); }} style={{fontSize:13,cursor:'pointer',color:C.faint}}>🗑️</span>
          </div>
        </div>,
        item.content||'', e=>onUpdateCustomContent(item.id,e.target.value), ''
      ))}
      <button onClick={()=>setShowItemModal(true)} style={{width:'100%',padding:'12px',borderRadius:12,border:`1px dashed ${C.borderMid}`,background:'transparent',color:C.accent,fontSize:13,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>
        + Ajouter un bloc
      </button>
      <button onClick={()=>onNav?.("finances")} style={{width:'100%',marginTop:10,padding:'12px 14px',borderRadius:12,border:`1px solid ${C.amber}55`,background:`linear-gradient(135deg, ${C.amber}1f, transparent 70%)`,color:C.amber,fontSize:13,fontWeight:700,cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:8}}>
        <span style={{fontSize:16}}>💰</span> N'oublie pas de mettre à jour tes comptes du jour
        <span style={{marginLeft:'auto',opacity:0.7}}>→</span>
      </button>
      {showItemModal && (
        <ItemAddModal globalItems={customGlobalItems.filter(g=>g.archivedAt)} onClose={()=>setShowItemModal(false)}
          onAdd={(itemId)=>{ onAddCustomItem(itemId); setShowItemModal(false); }}
          onCreateAndAdd={(name,color)=>{ const id=onAddCustomItem(null,name,color); setShowItemModal(false); return id; }} />
      )}
    </div>
  );
}

function ItemAddModal({ globalItems, onClose, onAdd, onCreateAndAdd }) {
  const C = CF, GRAD = CF_GRAD, GLOW_SM = CF_GLOW_SM;
  const [tab, setTab] = useState('nouveau');
  const [name, setName] = useState('');
  const [color, setColor] = useState(ITEM_COLORS[0]);
  const [hexInput, setHexInput] = useState(ITEM_COLORS[0]);
  const [query, setQuery] = useState('');
  const filtered = globalItems.filter(i=>i.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div style={{position:'fixed',inset:0,zIndex:400,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
      <div onClick={onClose} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}} />
      <div className="slide-up" style={{position:'relative',width:'min(480px,100%)',background:C.surface,borderRadius:24,border:`1px solid ${C.borderMid}`,padding:'24px 20px',maxHeight:'calc(85vh * var(--zk))',display:'flex',flexDirection:'column'}}>
        <div style={{fontSize:14,fontWeight:700,color:C.text,textAlign:'center',marginBottom:16,textTransform:'uppercase',letterSpacing:'0.08em'}}>Ajouter un bloc</div>
        <div style={{fontSize:11,color:C.muted,textAlign:'center',marginTop:-8,marginBottom:14}}>Il revient chaque jour jusqu'à ce que tu le supprimes.</div>
        <div style={{display:'flex',gap:4,marginBottom:20}}>
          {[['nouveau','Nouveau'],['existant','Supprimés']].map(([id,label])=>(
            <button key={id} onClick={()=>setTab(id)} style={{flex:1,padding:'8px',borderRadius:10,border:`1px solid ${tab===id?C.accent:C.border}`,background:tab===id?C.accentBg:'transparent',color:tab===id?C.accent:C.muted,fontSize:13,cursor:'pointer',fontFamily:'inherit'}}>
              {label}
            </button>
          ))}
        </div>
        <div style={{overflowY:'auto',flex:1}}>
          {tab==='nouveau' && (
            <div>
              <input value={name} onChange={e=>setName(e.target.value)} placeholder="Nom du bloc..."
                style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'12px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:14}} />
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,color:C.muted,marginBottom:8,fontWeight:600}}>Couleur</div>
                <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:10}}>
                  {ITEM_COLORS.map(c=>(
                    <div key={c} onClick={()=>{setColor(c);setHexInput(c);}} style={{width:32,height:32,borderRadius:'50%',background:c,border:`3px solid ${color===c?'#fff':'transparent'}`,cursor:'pointer',flexShrink:0}} />
                  ))}
                </div>
                <div style={{display:'flex',gap:8,alignItems:'center'}}>
                  <div style={{width:24,height:24,borderRadius:6,background:color,flexShrink:0}} />
                  <input value={hexInput} onChange={e=>{setHexInput(e.target.value);if(/^#[0-9a-fA-F]{6}$/.test(e.target.value))setColor(e.target.value);}}
                    placeholder="#hex" style={{flex:1,background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'8px 12px',borderRadius:10,fontSize:13,fontFamily:'inherit',outline:'none'}} />
                </div>
              </div>
              <button onClick={()=>{ if(!name.trim()) return; onCreateAndAdd(name.trim(),color); }}
                style={{width:'100%',background:GRAD,color:'#fff',border:'none',borderRadius:12,padding:'14px',fontSize:14,fontWeight:700,cursor:'pointer'}}>
                Créer & Ajouter
              </button>
            </div>
          )}
          {tab==='existant' && (
            <div>
              <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="🔍 Rechercher un bloc supprimé..."
                style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'12px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:12}} />
              {filtered.length===0 && <div style={{fontSize:13,color:C.muted,textAlign:'center',padding:'32px 0'}}>Aucun bloc supprimé.</div>}
              {filtered.map(item=>(
                <div key={item.id} onClick={()=>onAdd(item.id)} style={{display:'flex',alignItems:'center',gap:12,padding:'12px 14px',borderRadius:12,marginBottom:8,background:C.surface2,border:`1px solid ${C.border}`,cursor:'pointer'}}>
                  <div style={{width:16,height:16,borderRadius:'50%',background:item.color,flexShrink:0}} />
                  <span style={{flex:1,fontSize:14,color:C.text}}>{item.name}</span>
                  <span style={{fontSize:12,color:C.accent}}>Réactiver</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EditGlobalItemModal({ item, onClose, onSave }) {
  const C = CF, GRAD = CF_GRAD, GLOW_SM = CF_GLOW_SM;
  const [name, setName] = useState(item.name);
  const [color, setColor] = useState(item.color);
  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,zIndex:450,display:'flex',alignItems:'center',justifyContent:'center',padding:16,background:'rgba(0,0,0,0.7)',backdropFilter:'blur(4px)'}}>
      <div onClick={e=>e.stopPropagation()} className="slide-up" style={{width:'100%',maxWidth:480,background:C.surface,borderRadius:24,border:`1px solid ${C.borderMid}`,padding:'24px 20px'}}>
        <div style={{fontSize:14,fontWeight:700,color:C.text,textAlign:'center',marginBottom:16}}>Modifier le bloc</div>
        <input value={name} onChange={e=>setName(e.target.value)}
          style={{width:'100%',background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'12px 14px',borderRadius:12,fontSize:14,fontFamily:'inherit',outline:'none',boxSizing:'border-box',marginBottom:14}} />
        <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:20}}>
          {ITEM_COLORS.map(c=>(
            <div key={c} onClick={()=>setColor(c)} style={{width:32,height:32,borderRadius:'50%',background:c,border:`3px solid ${color===c?'#fff':'transparent'}`,cursor:'pointer'}} />
          ))}
        </div>
        <button onClick={()=>onSave(name.trim(),color)} style={{width:'100%',background:GRAD,color:'#fff',border:'none',borderRadius:12,padding:'14px',fontSize:14,fontWeight:700,cursor:'pointer'}}>
          Sauvegarder
        </button>
      </div>
    </div>
  );
}

// Panorama d'ascension — crêtes sous ciel de nuit, corde de progression vers le sommet.
// Écho direct du LevelArt mensuel (🗻) : ambre en montée, vert au sommet.
function AscentPanorama({ p, idKey }) {
  const C = CF;
  const reached = p >= 100;
  const lc = reached ? C.green : C.amber;
  const cp = clamp(p, 0, 100);
  const trailRef = useRef(null);
  const [climber, setClimber] = useState(null);
  useEffect(() => {
    const el = trailRef.current;
    if (!el) return;
    const q = el.getPointAtLength(el.getTotalLength() * cp / 100);
    setClimber({ x: q.x, y: q.y });
  }, [cp]);
  const gid = `asc-${idKey}`;
  const TRAIL = "M12,80 L48,62 L84,68 L122,42 L154,54 L196,22";
  return (
    <svg viewBox="0 0 300 84" preserveAspectRatio="xMidYMax slice" style={{ display:"block", width:"100%", height:"100%" }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`${lc}4d`} /><stop offset="100%" stopColor={`${lc}0a`} />
        </linearGradient>
      </defs>
      {/* crête arrière */}
      <path d="M0,84 L58,48 L108,64 L160,36 L214,60 L262,42 L300,62 L300,84 Z" fill={`${lc}12`} />
      {/* crête principale */}
      <path d="M0,84 L48,58 L100,32 L150,52 L196,20 L246,50 L300,38 L300,84 Z" fill={`url(#${gid})`} stroke={`${lc}40`} strokeWidth="0.7" />
      {/* neige au sommet */}
      <path d="M196,20 L188,32 L204,32 Z" fill={reached ? C.green : `${C.amber}cc`} opacity="0.95" />
      {/* sentier complet en pointillé */}
      <path d={TRAIL} fill="none" stroke={`${lc}38`} strokeWidth="1.4" strokeDasharray="2.5 4" strokeLinecap="round" />
      {/* corde de progression */}
      <path ref={trailRef} d={TRAIL} fill="none" stroke={lc} strokeWidth="2.2" strokeLinecap="round" pathLength="100"
        strokeDasharray={`${cp} ${101 - cp}`} opacity="0.95"
        style={{ transition:"stroke-dasharray 0.5s ease, stroke 0.3s" }} />
      {/* grimpeur */}
      {climber && cp > 0 && (
        <g>
          <circle cx={climber.x} cy={climber.y} r="6.5" fill={`${lc}2e`} style={{ transition:"cx 0.5s ease, cy 0.5s ease" }} />
          <circle cx={climber.x} cy={climber.y} r="3" fill={lc} style={{ transition:"cx 0.5s ease, cy 0.5s ease" }} />
          <circle cx={climber.x} cy={climber.y} r="1.3" fill="#fff" opacity="0.9" style={{ transition:"cx 0.5s ease, cy 0.5s ease" }} />
        </g>
      )}
      {/* fanion planté à 100% */}
      {reached && (
        <g>
          <line x1="196" y1="20" x2="196" y2="6" stroke={C.green} strokeWidth="1.4" />
          <path d="M196,6 L207,9.5 L196,13 Z" fill={C.green} />
        </g>
      )}
    </svg>
  );
}

// Suivi des Key Results mensuels — lit/écrit lp_goals (source de vérité partagée avec Objectifs)
function MonthlyKRTracker({ onNav }) {
  const C = CF, FONT_D = CF_FONT;
  const [goals, setGoals] = useState(() => getLS("lp_goals", NOTION_GOALS));
  useEffect(() => { _goalSubs.add(setGoals); return () => { _goalSubs.delete(setGoals); }; }, []);
  const [drafts, setDrafts] = useState({});
  const [openId, setOpenId] = useState(null); // accordéon : un seul panorama déplié
  const saveGoals = g => { setGoals(g); setLS("lp_goals", g); };
  const monthlyWithKR = (goals.mensuel || []).filter(o => !o.archived && (o.krs || []).length > 0);

  const updateKR = (objId, krIndex, newActuelle) => {
    saveGoals({ ...goals, mensuel: (goals.mensuel || []).map(o => o.id !== objId ? o
      : { ...o, krs: o.krs.map((k, i) => i === krIndex ? { ...k, actuelle: newActuelle } : k) }) });
  };

  const stepBtn = (onClick, sym) => (
    <button onClick={onClick} style={{width:26,height:26,borderRadius:"50%",border:`1px solid ${C.border}`,background:C.surface3,color:C.text,fontSize:14,fontWeight:700,cursor:"pointer",fontFamily:"inherit",display:"flex",alignItems:"center",justifyContent:"center",lineHeight:1,flexShrink:0,padding:0}}>{sym}</button>
  );

  return (
    <div style={{marginBottom:20}}>
      <div style={{fontSize:10,color:C.amber,textTransform:"uppercase",letterSpacing:"0.16em",fontWeight:700,marginBottom:12}}>🗻 Ascension du mois</div>
      {monthlyWithKR.length === 0 && (
        <div onClick={()=>onNav?.("objectifs:mensuel")} style={{fontSize:12,color:C.faint,padding:"2px 0 6px",cursor:"pointer"}}>
          Aucun KR mensuel à suivre · <span style={{color:C.amber}}>→ Objectifs</span>
        </div>
      )}
      {monthlyWithKR.map(o => {
        const p = krsProgress(o.krs);
        const reached = p >= 100;
        const lc = reached ? C.green : C.amber;
        const open = openId === o.id;
        return (
          <div key={o.id} style={{marginBottom:8,background:C.surface2,borderRadius:open?16:12,border:`1px solid ${reached?"rgba(52,211,153,0.28)":"rgba(251,191,36,0.20)"}`,overflow:"hidden",transition:"border-radius 0.2s"}}>
            {/* Rangée compacte — toujours visible, tap pour déplier */}
            <div onClick={()=>setOpenId(open?null:o.id)} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",cursor:"pointer",userSelect:"none"}}>
              {/* mini sommet */}
              <svg viewBox="0 0 20 14" style={{width:20,height:14,flexShrink:0,display:"block"}}>
                <path d="M0,14 L7,4 L11,9 L15,3 L20,14 Z" fill={`${lc}33`} stroke={`${lc}88`} strokeWidth="0.8" />
                <path d="M15,3 L13,6.2 L17,6.2 Z" fill={lc} />
              </svg>
              <span style={{flex:1,fontSize:13,fontWeight:600,color:C.text,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{o.titre}</span>
              {/* jauge fine */}
              <div style={{width:56,height:5,borderRadius:2,background:C.surface3,overflow:"hidden",flexShrink:0}}>
                <div style={{height:"100%",width:`${Math.min(p,100)}%`,background:lc,transition:"width 0.3s"}} />
              </div>
              <span style={{fontFamily:FONT_D,fontSize:13,fontWeight:800,color:lc,fontVariantNumeric:"tabular-nums",flexShrink:0,minWidth:38,textAlign:"right"}}>{p}%</span>
              <span style={{fontSize:10,color:C.faint,flexShrink:0,transform:open?"rotate(180deg)":"none",transition:"transform 0.2s"}}>▼</span>
            </div>
            {open && <>
            {/* Panorama — le titre et l'altitude vivent dans le ciel */}
            <div style={{position:"relative",height:88}}>
              <div style={{position:"absolute",inset:0}}><AscentPanorama p={p} idKey={o.id} /></div>
              <div style={{position:"absolute",top:10,left:14,right:14,display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
                <div style={{fontSize:9,letterSpacing:"0.14em",textTransform:"uppercase",fontWeight:700,color:lc,opacity:0.85}}>
                  {reached ? "Sommet atteint" : "En ascension"}
                </div>
              </div>
            </div>
            {/* Key Results — jauges graduées façon altimètre */}
            <div style={{padding:"6px 16px 14px"}}>
              {o.krs.map((kr, i) => {
                const kp = krPct(kr);
                const kc = kp >= 100 ? C.green : C.amber;
                const key = `${o.id}:${i}`;
                const cur = kr.actuelle ?? kr.depart ?? 0;
                const shown = drafts[key] !== undefined ? drafts[key] : String(cur);
                const commit = raw => {
                  if (raw.trim() === "" || raw === "-") return; // vide toléré pendant la frappe
                  const n = Number(raw);
                  if (Number.isFinite(n)) updateKR(o.id, i, n);
                };
                return (
                  <div key={i} style={{marginTop:i===0?0:12}}>
                    <div style={{display:"flex",justifyContent:"space-between",gap:8,marginBottom:5}}>
                      <span style={{fontSize:12,color:C.muted,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{kr.nom}</span>
                      <span style={{fontSize:11,color:kp>=100?C.green:C.muted,fontVariantNumeric:"tabular-nums",flexShrink:0}}>
                        <b style={{color:C.text}}>{cur}</b> / {kr.cible} · {kp}%
                      </span>
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div style={{flex:1,position:"relative",height:9,borderRadius:2,background:C.surface3,overflow:"hidden"}}>
                        <div style={{height:"100%",width:`${Math.min(kp,100)}%`,background:`linear-gradient(90deg,${C.amber}77,${kc})`,transition:"width 0.3s"}} />
                        {/* graduations d'altimètre : ticks tous les 10 % */}
                        <div style={{position:"absolute",inset:0,background:`repeating-linear-gradient(90deg,transparent 0 calc(10% - 1px),${C.surface2} calc(10% - 1px) 10%)`}} />
                      </div>
                      {stepBtn(()=>updateKR(o.id,i,cur-1),"−")}
                      <input
                        value={shown}
                        inputMode="decimal"
                        onChange={e=>{ setDrafts(d=>({...d,[key]:e.target.value})); commit(e.target.value); }}
                        onBlur={()=>setDrafts(d=>{ const {[key]:_,...rest}=d; return rest; })}
                        style={{width:52,textAlign:"center",background:C.surface3,border:`1px solid ${C.border}`,color:C.text,padding:"5px 4px",borderRadius:9,fontSize:12,fontFamily:"inherit",outline:"none",fontVariantNumeric:"tabular-nums"}}
                      />
                      {stepBtn(()=>updateKR(o.id,i,cur+1),"+")}
                    </div>
                  </div>
                );
              })}
            </div>
            </>}
          </div>
        );
      })}
    </div>
  );
}

function DailyPaperModule({ onNav }) {
  const healthConsent = useHealthConsent();
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const [daily, setDaily]     = useState(() => getLS("lp_daily", {}));
  const [customGlobalItems, setCustomGlobalItems] = useState(() => getLS("lp_custom_items", []));
  const [selDate, setSelDate] = useState(todayStr());
  const [editingItemId, setEditingItemId] = useState(null);
  const save = d => { setDaily(d); setLS("lp_daily", d); };
  const saveGlobal = g => { setCustomGlobalItems(g); setLS("lp_custom_items", g); };
  const setField = (field, val) => { const e=djEntry(daily[selDate]); save({...daily,[selDate]:{...e,[field]:val}}); };
  const entry = djEntry(daily[selDate]);
  const sortedDates = Object.keys(daily).filter(d=>{const e=djEntry(daily[d]);return e.morning||e.win||e.loss||e.ameliorer||e.remark||((e.customItems||[]).length>0);}).sort((a,b)=>b.localeCompare(a));
  const t=todayStr(); const isToday=selDate===t;
  const prevDay = () => { const d=new Date(selDate+"T12:00:00"); d.setDate(d.getDate()-1); setSelDate(d.toISOString().split("T")[0]); };
  const nextDay = () => { const d=new Date(selDate+"T12:00:00"); d.setDate(d.getDate()+1); const next=d.toISOString().split("T")[0]; if(next<=t) setSelDate(next); };

  // Nouveau bloc = récurrent dès ce jour ; réactiver un bloc supprimé = récurrent à nouveau dès ce jour.
  const addCustomItem = (itemId, newName, newColor) => {
    let gId = itemId;
    if (!itemId) {
      gId = uid();
      saveGlobal([...customGlobalItems, {id:gId, name:newName, color:newColor, from:selDate, createdAt:new Date().toISOString()}]);
    } else {
      saveGlobal(customGlobalItems.map(g=>g.id===gId?{...g, from:selDate, archivedAt:undefined}:g));
    }
    const e = djEntry(daily[selDate]);
    if ((e.customItems||[]).some(tc=>tc.itemId===gId)) return gId;
    save({...daily,[selDate]:{...e,customItems:[...(e.customItems||[]),{itemId:gId,content:''}]}});
    return gId;
  };
  // Supprimer = ne plus afficher à partir d'aujourd'hui ; le contenu des jours passés reste.
  const removeCustomItem = (itemId) => {
    saveGlobal(customGlobalItems.map(g=>g.id===itemId?{...g, archivedAt:todayStr()}:g));
  };
  const updateCustomContent = (itemId, content) => {
    const e=djEntry(daily[selDate]);
    const items=e.customItems||[];
    const next=items.some(tc=>tc.itemId===itemId)
      ? items.map(tc=>tc.itemId===itemId?{...tc,content}:tc)
      : [...items,{itemId,content}];
    save({...daily,[selDate]:{...e,customItems:next}});
  };
  const editingItem = customGlobalItems.find(g=>g.id===editingItemId);

  return (
    <div className="theme-light" style={{minHeight:"calc(100dvh * var(--zk))",fontFamily:"var(--font-body)",color:C.text}}>
      <CFHeader eyebrow="Journal" title="Daily Paper" />
      <div style={{padding:"4px 16px 100px"}}>
        {/* Date nav + progression du rituel */}
        <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:6,justifyContent:"center"}}>
          <button onClick={prevDay} style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:"8px 16px",borderRadius:12,cursor:"pointer",fontFamily:"inherit",fontSize:16}}>←</button>
          <span style={{fontSize:14,fontWeight:600,color:isToday?C.accent:C.text,flex:1,textAlign:"center"}}>
            {fmtDate(selDate)}{isToday?" · Aujourd'hui":""}
          </span>
          <button onClick={nextDay} disabled={isToday} style={{background:C.surface2,border:`1px solid ${C.border}`,color:isToday?C.muted:C.text,padding:"8px 16px",borderRadius:12,cursor:isToday?"default":"pointer",fontFamily:"inherit",fontSize:16,opacity:isToday?0.35:1}}>→</button>
        </div>
        {(() => {
          const steps = [entry.morning, entry.focus, entry.stress, entry.happy, entry.win, entry.loss, entry.ameliorer];
          const done = steps.filter(s => s && String(s).trim()).length;
          const full = done === steps.length;
          return (
            <div style={{display:"flex",alignItems:"center",gap:5,justifyContent:"center",marginBottom:16}}>
              {steps.map((s,i)=>(
                <span key={i} style={{width:5,height:5,borderRadius:"50%",background:(s&&String(s).trim())?(full?C.green:C.accent):C.surface3,transition:"background 0.2s"}} />
              ))}
              <span style={{fontSize:10,color:full?C.green:C.faint,marginLeft:4,letterSpacing:"0.06em"}}>
                {full ? "Rituel complet ✦" : `Rituel ${done}/${steps.length}`}
              </span>
            </div>
          );
        })()}

        {/* Key Results mensuels */}
        <MonthlyKRTracker onNav={onNav} />

        {/* Type de journée — un tap, pas de menu */}
        <div style={{marginBottom:16}}>
          <div style={{display:"flex",gap:6,overflowX:"auto",paddingBottom:4,marginBottom:8}}>
            {DJ_TYPES.map(t=>{
              const on = entry.type === t;
              return (
                <button key={t} onClick={()=>setField("type",t)} style={{flexShrink:0,padding:"6px 12px",borderRadius:999,border:`1px solid ${on?C.accent:C.border}`,background:on?C.accentBg:"transparent",color:on?C.accent:C.muted,fontSize:12,fontWeight:on?700:400,fontFamily:"inherit",cursor:"pointer",transition:"all 0.15s"}}>{t}</button>
              );
            })}
          </div>
          <Input value={entry.remark} onChange={v=>setField("remark",v)} placeholder="Une remarque sur la journée ?" style={{width:"100%"}} />
        </div>

        {/* Énergie & ressenti — grille 2×2, un tap par jauge. Gated art. 9 RGPD. */}
        <div style={{marginBottom:20}}>
          <div style={{fontSize:10,color:C.accent,textTransform:"uppercase",letterSpacing:"0.16em",fontWeight:700,marginBottom:12}}>Énergie &amp; ressenti</div>
          {healthConsent ? (
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              <RitualGauge glyph="⚡" label="Énergie" color={C.amber}  options={DJ_ENERGY} value={entry.morning} onChange={v=>setField("morning",v)} />
              <RitualGauge glyph="❖" label="Focus"   color={C.accent} options={DJ_FOCUS}  value={entry.focus}   onChange={v=>setField("focus",v)} />
              <RitualGauge glyph="✶" label="Stress"  color={C.red}    options={DJ_STRESS} value={entry.stress}  onChange={v=>setField("stress",v)} />
              <RitualGauge glyph="☺" label="Bonheur" color={C.green}  options={DJ_HAPPY}  value={entry.happy}   onChange={v=>setField("happy",v)} />
            </div>
          ) : <HealthConsentPrompt />}
        </div>

        {/* Win/Loss/Améliorer + custom items */}
        <div style={{fontSize:10,color:C.accent,textTransform:"uppercase",letterSpacing:"0.16em",fontWeight:700,marginBottom:12}}>Rétro du jour</div>
        <RetrospectiveCards
          entry={entry}
          date={selDate}
          onFieldChange={setField}
          customGlobalItems={customGlobalItems}
          onAddCustomItem={addCustomItem}
          onRemoveCustomItem={removeCustomItem}
          onUpdateCustomContent={updateCustomContent}
          onEditGlobalItem={id=>setEditingItemId(id)}
          onNav={onNav}
        />

        {/* Recent entries */}
        {sortedDates.length>0 && (
          <div style={{marginTop:20}}>
            <div style={{fontSize:10,color:C.muted,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>Entrées récentes</div>
            <div style={{display:"flex",gap:6,overflowX:"auto",paddingBottom:4}}>
              {sortedDates.slice(0,15).map(d=>{
                const e=djEntry(daily[d]);
                const active=selDate===d;
                return (
                  <button key={d} onClick={()=>setSelDate(d)} style={{
                    flexShrink:0,padding:"6px 12px",borderRadius:999,border:`1px solid ${active?C.accent:C.border}`,
                    background:active?C.accentBg:C.surface2,color:active?C.accent:C.muted,
                    fontSize:12,fontFamily:"inherit",cursor:"pointer",
                  }}>
                    {new Date(d+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}
                    {e.morning&&<span style={{marginLeft:4}}>⚡{e.morning.length}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      {editingItem && (
        <EditGlobalItemModal item={editingItem} onClose={()=>setEditingItemId(null)}
          onSave={(name,color)=>{ saveGlobal(customGlobalItems.map(g=>g.id===editingItem.id?{...g,name,color}:g)); setEditingItemId(null); }} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LOGS
// ─────────────────────────────────────────────────────────────────────────────
function DayLogCard({ date, habits, daily, sessions=[], onToggleHabit, onDeleteDaily, onUpdateDaily }) {
  const healthConsent = useHealthConsent();
  const C = CF, GRAD = CF_GRAD, GLOW_SM = CF_GLOW_SM;
  const [open, setOpen]     = useState(false);
  const [editing, setEditing] = useState(false);
  const t=todayStr(); const raw=daily[date]; const paperEntry=raw?djEntry(raw):null; const editEntry=djEntry(raw);
  const doneCount=habits.filter(h=>habitValidated(h,date)).length;
  const sessionTotal=sessions.reduce((s,x)=>s+x.temps,0);
  const hasContent=paperEntry||sessions.length>0||habits.length>0;

  // Compact summary row
  const summary=(
    <div onClick={()=>setOpen(o=>!o)} style={{display:"flex",alignItems:"center",gap:8,padding:"8px 10px",cursor:"pointer",userSelect:"none"}}>
      <span style={{fontSize:12,fontWeight:600,color:date===t?C.accent:C.text,flex:1}}>{new Date(date+"T12:00:00").toLocaleDateString("fr-FR",{weekday:"short",day:"numeric",month:"short"})}</span>
      {habits.length>0&&<span style={{fontSize:10,color:doneCount===habits.length?C.green:C.muted}}>🔥 {doneCount}/{habits.length}</span>}
      {paperEntry&&<span style={{fontSize:10,color:C.blue}}>📝</span>}
      {sessionTotal>0&&<span style={{fontSize:10,color:C.purple}}>⏱️ {fmtMin(sessionTotal)}</span>}
      {!hasContent&&<span style={{fontSize:10,color:C.faint}}>—</span>}
      <span style={{fontSize:10,color:C.faint}}>{open?"▲":"▼"}</span>
    </div>
  );

  if(!open) return (
    <div style={{marginLeft:8,marginBottom:4,background:C.surface2,border:`1px solid ${C.border}`,borderRadius:10,overflow:"hidden"}}>
      {summary}
    </div>
  );

  return (
    <div style={{marginLeft:8,marginBottom:4,background:C.surface2,border:`1px solid ${C.borderMid}`,borderRadius:10,overflow:"hidden"}}>
      {summary}
      <div style={{padding:"10px 12px",borderTop:`1px solid ${C.border}`}}>
        {habits.length>0&&(
          <div style={{marginBottom:10}}>
            <div style={{fontSize:9,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:6}}>Habitudes</div>
            <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
              {habits.map(h=>{
                const st=(h.dailyStatus||{})[date]??null;
                const done=st==='validated'; const inv=st==='invalidated';
                return <span key={h.id} onClick={()=>onToggleHabit(h.id,date)} style={{padding:"3px 10px",borderRadius:999,cursor:"pointer",fontSize:11,userSelect:"none",border:`1px solid ${done?"rgba(16,185,129,0.4)":inv?"rgba(239,68,68,0.4)":C.border}`,background:done?"rgba(16,185,129,0.1)":inv?"rgba(239,68,68,0.1)":"transparent",color:done?C.green:inv?C.red:C.muted}}>{h.emoji} {h.name}{done?" ✓":inv?" ✕":""}</span>;
              })}
            </div>
          </div>
        )}
        {paperEntry&&!editing&&(
          <div style={{marginBottom:10}}>
            <div style={{fontSize:9,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:6}}>Daily Paper</div>
            <div style={{fontSize:11,color:C.muted,marginBottom:4}}>{paperEntry.type}{paperEntry.remark&&` · "${paperEntry.remark}"`}</div>
            {["win","loss","ameliorer"].filter(k=>paperEntry[k]).map(k=>(
              <div key={k} style={{fontSize:11,color:C.text,lineHeight:1.5,marginBottom:3,display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden"}}><strong style={{color:k==='win'?C.green:k==='loss'?C.red:'#3b82f6'}}>{k.toUpperCase()} </strong>{paperEntry[k]}</div>
            ))}
            <div style={{display:"flex",gap:6,marginTop:8}}>
              <Btn onClick={()=>setEditing(true)} variant="ghost" style={{fontSize:11,padding:"3px 10px"}}>✎ Modifier</Btn>
              <Btn onClick={()=>onDeleteDaily(date)} variant="ghost" style={{fontSize:11,padding:"3px 10px",color:C.red,borderColor:C.red+"40"}}>✕ Supprimer</Btn>
            </div>
          </div>
        )}
        {editing&&(
          <div style={{marginBottom:10}}>
            <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
              <Select value={editEntry.type} options={DJ_TYPES} onChange={v=>onUpdateDaily(date,"type",v)} />
              <Input value={editEntry.remark} onChange={v=>onUpdateDaily(date,"remark",v)} placeholder="Remarque..." style={{flex:1}} />
            </div>
            {healthConsent && (
            <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
              <DJRating label="Énergie" options={DJ_ENERGY} value={editEntry.morning} onChange={v=>onUpdateDaily(date,"morning",v)} />
              <DJRating label="Focus" options={DJ_FOCUS}  value={editEntry.focus}   onChange={v=>onUpdateDaily(date,"focus",v)} />
              <DJRating label="Stress" options={DJ_STRESS} value={editEntry.stress} onChange={v=>onUpdateDaily(date,"stress",v)} />
              <DJRating label="Bonheur" options={DJ_HAPPY} value={editEntry.happy} onChange={v=>onUpdateDaily(date,"happy",v)} />
            </div>
            )}
            <div style={{display:"flex",flexDirection:"column",gap:6,marginBottom:10}}>
              {[{key:"win",ph:"Victoires..."},{key:"loss",ph:"Ce qui n'a pas marché..."},{key:"ameliorer",ph:"À améliorer..."}].map(({key,ph})=>(
                <textarea key={key} value={editEntry[key]||""} onChange={e=>onUpdateDaily(date,key,e.target.value)} placeholder={ph}
                  style={{width:"100%",minHeight:50,background:C.surface3,border:`1px solid ${C.border}`,borderRadius:8,color:C.text,padding:"6px 8px",fontSize:11,fontFamily:"inherit",lineHeight:1.5,resize:"vertical",outline:"none",boxSizing:"border-box"}} />
              ))}
            </div>
            <Btn onClick={()=>setEditing(false)} variant="accent" style={{fontSize:11}}>✓ Terminé</Btn>
          </div>
        )}
        {sessions.length>0&&(
          <div>
            <div style={{fontSize:9,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:6}}>Sessions · {fmtMin(sessionTotal)}</div>
            {sessions.map(s=>(
              <div key={s.id} style={{display:"flex",alignItems:"center",gap:6,padding:"4px 8px",borderRadius:6,marginBottom:3,background:C.surface3,border:`1px solid ${C.border}`}}>
                <span style={{fontSize:9,color:C.accent,fontWeight:700,width:36,flexShrink:0}}>{s.type}</span>
                <span style={{fontSize:11,color:C.text,flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{s.tache}</span>
                <span style={{fontSize:10,color:C.muted,flexShrink:0}}>{s.temps}min</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// WEEKLY REVIEW MODAL
// ─────────────────────────────────────────────────────────────────────────────
const emojiVal = (arr, val) => { const i = arr.indexOf(val); return i >= 0 ? i + 1 : null; };
const avg = arr => arr.length ? (arr.reduce((s,v)=>s+v,0)/arr.length) : null;
const avgBar = (val, max, color) => val == null ? null : (
  <div style={{display:"flex",alignItems:"center",gap:6}}>
    <div style={{flex:1,height:4,borderRadius:2,background:C.surface3,overflow:"hidden"}}>
      <div style={{height:"100%",width:`${(val/max)*100}%`,background:color,borderRadius:2,transition:"width 0.3s"}} />
    </div>
    <span style={{fontSize:10,color,fontWeight:600,minWidth:24,textAlign:"right"}}>{val.toFixed(1)}</span>
  </div>
);

// Anneau de progression (donut) — val/max
const RingGauge = ({ val, max=5, color, size=72, stroke=7, label, icon }) => {
  const r = (size-stroke)/2, circ = 2*Math.PI*r;
  const pct = val==null ? 0 : Math.max(0,Math.min(1,val/max));
  return (
    <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:6}}>
      <div style={{position:"relative",width:size,height:size}}>
        <svg width={size} height={size} style={{transform:"rotate(-90deg)"}}>
          <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={C.surface3} strokeWidth={stroke} />
          <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke}
            strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ*(1-pct)}
            style={{transition:"stroke-dashoffset 0.4s ease",filter:`drop-shadow(0 0 4px ${color}55)`}} />
        </svg>
        <div style={{position:"absolute",inset:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
          <span style={{fontSize:16,fontWeight:700,color:C.text,lineHeight:1}}>{val==null?"—":val.toFixed(1)}</span>
          <span style={{fontSize:8,color:C.faint,marginTop:1}}>/{max}</span>
        </div>
      </div>
      {label && <div style={{fontSize:10,color:C.muted,fontWeight:600,display:"flex",alignItems:"center",gap:3}}>{icon&&<span style={{color}}>{icon}</span>}{label}</div>}
    </div>
  );
};

const PIE_COLORS = ['#8b5cf6','#6366f1','#10b981','#f59e0b','#ef4444','#f97316','#ec4899','#06b6d4','#84cc16','#14b8a6'];
function PieChart({ data, onSliceClick, activeName, centerLabel="TOTAL" }) {
  if (!data.length) return null;
  const size = 188, stroke = 16, r = (size - stroke)/2 - 8, cx = size/2, cy = size/2;
  const circ = 2*Math.PI*r;
  const total = data.reduce((s,d)=>s+d.mins,0);
  const gap = data.length > 1 ? 7 : 0;
  const clickable = !!onSliceClick;
  const active = data.find(d => d.name === activeName);
  let acc = 0;
  const segs = data.map(d => {
    const len = (d.pct/100)*circ;
    const seg = { ...d, len, offset: acc };
    acc += len;
    return seg;
  });
  return (
    <div style={{display:'flex',gap:22,alignItems:'center',flexWrap:'wrap'}}>
      <div style={{position:'relative',width:size,height:size,flexShrink:0}}>
        <svg width={size} height={size} style={{transform:'rotate(-90deg)'}}>
          <circle cx={cx} cy={cy} r={r} fill="none" stroke={C.surface3} strokeWidth={stroke} opacity={0.35} />
          {segs.map((sg,i)=>{
            const isActive = activeName===sg.name;
            const dash = Math.max(0.1, sg.len - gap);
            return (
              <circle key={i} cx={cx} cy={cy} r={r} fill="none"
                stroke={sg.color} strokeWidth={isActive?stroke+6:stroke} strokeLinecap="round"
                strokeDasharray={`${dash} ${circ-dash}`} strokeDashoffset={-sg.offset}
                onClick={clickable?()=>onSliceClick(sg):undefined}
                style={{cursor:clickable?'pointer':'default',opacity:activeName&&!isActive?0.3:1,
                  filter:isActive?`drop-shadow(0 0 9px ${sg.color})`:`drop-shadow(0 0 3px ${sg.color}55)`,
                  transition:'stroke-width 0.25s ease, opacity 0.25s ease'}}>
                <title>{sg.name} · {sg.fmtMins} · {sg.pct}%</title>
              </circle>
            );
          })}
        </svg>
        <div style={{position:'absolute',inset:0,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',pointerEvents:'none',padding:'0 30px'}}>
          {active ? (<>
            <span style={{fontSize:26,fontWeight:800,color:active.color,lineHeight:1,textShadow:`0 0 14px ${active.color}66`}}>{active.pct}%</span>
            <span style={{fontSize:10,color:C.text,fontWeight:600,marginTop:4,maxWidth:'100%',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{active.name}</span>
            <span style={{fontSize:9,color:C.faint,marginTop:1}}>{active.fmtMins}</span>
          </>) : (<>
            <span style={{fontSize:9,color:C.muted,letterSpacing:'0.14em',fontWeight:700}}>{centerLabel}</span>
            <span style={{fontSize:19,fontWeight:800,color:C.text,marginTop:3}}>{fmtHM(total)}</span>
            <span style={{fontSize:9,color:C.faint,marginTop:1}}>{data.length} cat.</span>
          </>)}
        </div>
      </div>
      <div style={{flex:1,minWidth:150,display:'flex',flexDirection:'column',gap:6}}>
        {data.map((d,i)=>{
          const isActive = activeName===d.name;
          return (
            <div key={i} onClick={clickable?()=>onSliceClick(d):undefined}
              style={{display:'flex',alignItems:'center',gap:9,padding:'7px 12px',borderRadius:999,
                background:isActive?d.color+'1f':'transparent',
                border:`1px solid ${isActive?d.color+'99':C.border}`,
                cursor:clickable?'pointer':'default',opacity:activeName&&!isActive?0.4:1,transition:'all 0.15s'}}>
              <div style={{width:8,height:8,borderRadius:'50%',background:d.color,flexShrink:0,boxShadow:`0 0 7px ${d.color}`}} />
              <span style={{fontSize:12,color:C.text,fontWeight:600,flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{d.name}</span>
              <span style={{fontSize:10,color:C.muted,flexShrink:0}}>{d.fmtMins}</span>
              <span style={{fontSize:12,fontWeight:800,color:d.color,flexShrink:0,minWidth:34,textAlign:'right'}}>{d.pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WRSection({ title, children }) {
  return (
    <div style={{marginBottom:24}}>
      <div style={{fontSize:10,color:C.muted,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.12em",marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
        <div style={{flex:1,height:1,background:C.border}} />
        {title}
        <div style={{flex:1,height:1,background:C.border}} />
      </div>
      {children}
    </div>
  );
}

// ── Synthèse IA de la Weekly Review ──────────────────────────────────────────
// L'appel passe par /api/weekly-summary (fonction Vercel) : la clé Anthropic ne
// touche jamais le client. Résultat mis en cache par semaine, une génération suffit.
const AI_LS_KEY = "lp_weekly_ai";

// Condensé texte des données de la semaine, envoyé au modèle.
function buildWeekDigest({ wkStart, wkEnd, weekDays, habits, sessions, todosWeek, dailyEntries, objs, stats }) {
  const L = [];
  L.push(`Semaine du ${wkStart} au ${wkEnd}.`);
  L.push("");
  L.push("## Travail");
  L.push(`${fmtHM(stats.sessionsMins)} de travail profond sur ${sessions.length} session(s).`);
  const byType = {};
  sessions.forEach(s => { byType[s.type || "?"] = (byType[s.type || "?"] || 0) + (s.temps || 0); });
  if (Object.keys(byType).length) L.push("Répartition : " + Object.entries(byType).map(([k, v]) => `${k} ${fmtHM(v)}`).join(", ") + ".");
  L.push("");
  L.push("## Habitudes");
  if (!habits.length) L.push("Aucune habitude suivie.");
  habits.forEach(h => L.push(`- ${h.name} : ${weekDays.filter(d => habitValidated(h, d)).length}/7`));
  L.push("");
  L.push("## Jauges du daily (moyennes /5)");
  L.push(`Énergie ${stats.avgEnergy ?? "—"}, focus ${stats.avgFocus ?? "—"}, stress ${stats.avgStress ?? "—"}, bonheur ${stats.avgHappy ?? "—"}. ${stats.dailyCount}/7 journaux remplis.`);
  L.push("");
  L.push("## Notes quotidiennes");
  const wins = dailyEntries.filter(({ entry }) => entry.win);
  const losses = dailyEntries.filter(({ entry }) => entry.loss);
  const amel = dailyEntries.filter(({ entry }) => entry.ameliorer);
  L.push(wins.length ? "WIN :\n" + wins.map(({ date, entry }) => `- ${date} : ${entry.win}`).join("\n") : "WIN : aucune note.");
  L.push(losses.length ? "LOSS :\n" + losses.map(({ date, entry }) => `- ${date} : ${entry.loss}`).join("\n") : "LOSS : aucune note.");
  if (amel.length) L.push("À améliorer :\n" + amel.map(({ date, entry }) => `- ${date} : ${entry.ameliorer}`).join("\n"));
  L.push("");
  L.push("## Projets terminés");
  L.push(todosWeek.length ? todosWeek.map(t => `- ${t.name}`).join("\n") : "Aucun.");
  L.push("");
  L.push("## Objectifs de la semaine");
  L.push(objs.length
    ? objs.map(o => `- ${o.title} : ${o.completed ? "validé" : o.partial ? "partiel" : o.missed ? "raté" : "sans statut"}${o.note ? ` (${o.note})` : ""}`).join("\n")
    : "Aucun objectif posé.");
  return L.join("\n");
}

function useWeeklyAI(wkStart, buildDigest, enabled) {
  const [ai, setAi] = useState(() => (getLS(AI_LS_KEY, {}) || {})[wkStart] || null);
  const [aiLoading, setLoading] = useState(false);
  const [aiError, setError] = useState(null);
  const done = useRef(false);

  const run = useCallback(async (force) => {
    if (aiLoading) return;
    setLoading(true); setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error("no_session");
      const r = await fetch("/api/weekly-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ digest: buildDigest() }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `http_${r.status}`);
      const out = await r.json();
      setAi(out);
      const store = getLS(AI_LS_KEY, {}) || {};
      setLS(AI_LS_KEY, { ...store, [wkStart]: { ...out, generatedAt: new Date().toISOString() } });
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }, [wkStart, buildDigest, aiLoading]);

  // Une seule génération automatique par semaine ; ensuite c'est le cache.
  useEffect(() => {
    if (done.current || ai || !enabled) return;
    done.current = true;
    run(false);
  }, [ai, enabled, run]);

  return { ai, aiLoading, aiError, regenerate: () => run(true) };
}

function AISummaryCard({ tone, title, text, loading, error }) {
  const C = CF, FONT_D = CF_FONT;
  return (
    <div style={{
      padding: "16px 18px", borderRadius: 16, background: C.surface2,
      border: `1px solid ${tone}55`, borderLeft: `4px solid ${tone}`,
      boxShadow: `0 0 22px ${tone}22, inset 0 0 40px ${tone}0d`,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span style={{ fontFamily: FONT_D, fontSize: 12, fontWeight: 800, color: tone, textTransform: "uppercase", letterSpacing: "0.14em", textShadow: `0 0 12px ${tone}99` }}>{title}</span>
        <span style={{ flex: 1, height: 1, background: `linear-gradient(90deg, ${tone}66, transparent)` }} />
        <span style={{ fontSize: 9, color: C.faint, textTransform: "uppercase", letterSpacing: "0.1em" }}>résumé IA</span>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.65, color: loading || error || !text ? C.faint : C.text, fontStyle: loading || error || !text ? "italic" : "normal" }}>
        {loading ? "Analyse de ta semaine…" : error ? "Résumé indisponible." : text || "Pas assez de données cette semaine."}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// REVIEW MENSUELLE — proposée à la clôture des OKR du mois.
// Stats calculées automatiquement ; seuls Win / Loss / À améliorer / note se
// remplissent. Rendue dans un portail : elle s'ouvre depuis Goals, le
// calendrier ou Le Poste sans dépendre de leur mise en page.
// ─────────────────────────────────────────────────────────────────────────────
const MR_TYPES = ["DEEP", "SHALLOW", "COURS", "GROUPE"];
const monthLabel = mk => { const [y, m] = mk.split("-").map(Number); return `${MONTH_FR[m - 1]} ${y}`; };
const okrProgressOf = o => (o.archived && o.clotureProgress != null) ? o.clotureProgress : krsProgress(o.krs || []);
const IcoClose = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

// Tous les OKR mensuels du mois sont-ils clôturés ? Aucun OKR → false : la
// review se fait alors seulement via le bouton manuel.
function monthOkrsAllClosed(goals, mk) {
  const list = monthOkrs(goals, mk);
  return list.length > 0 && list.every(o => o.archived);
}

// Review de période (mois, trimestre, année) — 5 étapes, chacune nourrit la suivante :
// 1 Rappel (ce que j'avais dit changer) → 2 Bilan des objectifs (validé / pourquoi)
// → 3 Ce qui a marché / ce qui coince → 4 Alignement des niveaux au-dessus + habitudes
// → 5 Cap suivant (ce que je change + objectifs de la période suivante).
// Les habitudes ne s'affichent qu'à l'instant T (jusqu'à 10 j après la fin), jamais en archive.
function MonthlyReviewModal({ monthKey, onClose, onSaved }) {
  return <PeriodReviewModal level="mensuel" pkey={monthKey} onClose={onClose} onSaved={onSaved} />;
}

function PeriodReviewModal({ level, pkey, onClose, onSaved }) {
  const C = CF, FONT_D = CF_FONT;
  const today = todayStr();
  const lv = LEVELS.find(l => l.id === level);
  const [goals, setGoalsState] = useState(() => getLS("lp_goals", {}));
  const [existing] = useState(() => findReview(getLS("lp_monthly_reviews", []), level, pkey));
  const [prevReview] = useState(() => findReview(getLS("lp_monthly_reviews", []), level, shiftKey(level, pkey, -1)));

  const objsLive = goalsOfPeriod(goals, level, pkey).map(o => ({
    id: o.id, titre: o.titre, statut: o.statut, progress: okrProgressOf(o),
    krs: (o.krs || []).map(k => ({ nom: k.nom || "", actuelle: k.actuelle ?? k.depart ?? null, cible: k.cible ?? null })),
  }));
  const objs = objsLive.length ? objsLive : (existing?.objs || existing?.okrs || []);

  const rappelText = existing?.rappel?.text ?? (prevReview ? (prevReview.change ?? prevReview.ameliorer ?? "") : "");
  const [rappelFait, setRappelFait] = useState(existing?.rappel?.fait || "");
  const [verdicts, setVerdicts] = useState(() => Object.fromEntries(objs.map(o => {
    const old = (existing?.objs || []).find(x => x.id === o.id);
    return [o.id, { valide: old?.valide ?? (isObjAchieved(o.statut) ? true : null), pourquoi: old?.pourquoi || "" }];
  })));
  const verdictOf = id => verdicts[id] || { valide: null, pourquoi: "" };
  const setVerdict = (id, p) => setVerdicts(v => ({ ...v, [id]: { ...verdictOf(id), ...p } }));
  const [win, setWin]       = useState(existing?.win || "");
  const [loss, setLoss]     = useState(existing?.loss || "");
  const [align, setAlign]   = useState(existing?.align || {});
  const setAl = (k, p) => setAlign(a => ({ ...a, [k]: { ...(a[k] || {}), ...p } }));
  const [change, setChange] = useState(existing?.change ?? existing?.ameliorer ?? "");
  // Review annuelle seulement : le vrac, les périodes de l'année et le tri pour la suivante.
  const isYear = level === "annuel";
  const [vrac, setVrac] = useState(existing?.vrac || "");
  const [chapitres, setChapitres] = useState(existing?.chapitres || []);
  const setChap = (id, p) => setChapitres(cs => cs.map(c => c.id === id ? { ...c, ...p } : c));
  const [tri, setTri] = useState(existing?.tri || {});

  // Instant T : pendant la période et jusqu'à 10 jours après sa fin.
  const endPlus = new Date(lastDayOf(level, pkey) + "T12:00:00"); endPlus.setDate(endPlus.getDate() + 10);
  const live = today <= `${endPlus.getFullYear()}-${pad(endPlus.getMonth() + 1)}-${pad(endPlus.getDate())}`;
  const habits = getLS("lp_habits", []);
  const days = live ? daysOf(level, pkey, today) : [];
  const byHabit = live ? habitsPctByHabit(habits, days) : [];
  const habitsPct = live ? habitsPctOn(habits, days) : null;

  const persist = () => {
    const anyVerdict = Object.values(verdicts).some(v => v.valide !== null || v.pourquoi);
    const anyAlign = Object.values(align).some(a => a && (a.ok !== undefined || a.note));
    const anyYear = isYear && (vrac || chapitres.length > 0 || Object.values(tri).some(Boolean));
    if (!existing && !rappelFait && !win && !loss && !change && !anyVerdict && !anyAlign && !anyYear) return null;
    const all = getLS("lp_monthly_reviews", []);
    const prev = findReview(all, level, pkey);
    const snap = objs.map(o => ({ ...o, ...verdictOf(o.id) }));
    const review = {
      id: prev?.id || uid(), level, periodKey: pkey,
      ...(level === "mensuel" ? { monthKey: pkey, okrs: snap } : {}),
      rappel: { text: rappelText, fait: rappelFait },
      objs: snap, win, loss, align, change,
      ...(isYear ? { vrac, chapitres, tri } : {}),
      ...(prev?.note ? { note: prev.note } : {}),
      createdAt: prev?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const updated = prev ? all.map(r => r === prev ? review : r) : [...all, review];
    setLS("lp_monthly_reviews", updated);
    return updated;
  };
  // Sauvegarde auto à chaque changement + à la fermeture / onglet caché.
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    const t = setTimeout(() => { if (persistRef.current()) onSavedRef.current?.(); }, 400);
    return () => clearTimeout(t);
  }, [rappelFait, verdicts, win, loss, align, change, vrac, chapitres, tri]);
  useEffect(() => {
    const flush = () => { persistRef.current?.(); };
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      if (persistRef.current?.()) onSavedRef.current?.();
    };
  }, []);

  // Étape 5 : objectifs de la période suivante, créés depuis la review.
  const nextKey = shiftKey(level, pkey, 1);
  const nextGoals = goalsOfPeriod(goals, level, nextKey).filter(o => !o.archived);
  const parentLevel = LEVEL_PARENT[level];
  const parentAll = (goals[parentLevel] || []).filter(o => !o.archived);
  const parentInPeriod = parentLevel === "lt" ? parentAll : parentAll.filter(o => goalKey(o, parentLevel) === keyOfDate(parentLevel, firstDayOf(level, nextKey)));
  const parentOptions = parentInPeriod.length ? parentInPeriod : parentAll;
  const [newTitre, setNewTitre] = useState("");
  const [newParent, setNewParent] = useState("");
  const canAdd = !(OBJ_MAX[level] && nextGoals.length >= OBJ_MAX[level]);
  const addNext = () => {
    if (!newTitre.trim() || !canAdd) return;
    const per = periodeOf(level, nextKey);
    const obj = { id: uid(), titre: newTitre.trim(), statut: "Ça arrive", spaces: [], krs: [], periode: per, dateCloture: computeCloture(per), ...(newParent ? { parentId: newParent } : {}) };
    const cur = getLS("lp_goals", {});
    const next = { ...cur, [level]: [...(cur[level] || []), obj] };
    setLS("lp_goals", next);
    _goalSubs.forEach(fn => fn(next));
    setGoalsState(next); setNewTitre("");
  };

  // Ce qu'on vérifie à l'étape 4 : les objectifs en place à chaque niveau au-dessus.
  const alignItems = [
    ...ALIGN_LEVELS[level].map(l => {
      const L = LEVELS.find(x => x.id === l);
      const list = l === "lt" ? (goals.lt || []).filter(o => !o.archived) : goalsOfPeriod(goals, l, keyOfDate(l, firstDayOf(level, pkey)));
      return { k: l, label: `${L.icon} ${L.label}`, c: L.c, detail: list.map(o => o.titre) };
    }),
    { k: "habits", label: "🔁 Habitudes", c: C.accent, detail: habits.filter(h => !h.archived).map(h => h.name) },
  ];

  const fmtNum = v => v == null ? "—" : v;
  const step = (n, title, hint, children) => (
    <section style={{ marginBottom: 26 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: hint ? 2 : 10 }}>
        <span style={{ fontFamily: FONT_D, fontSize: 13, fontWeight: 800, color: lv?.c || C.accent, fontVariantNumeric: "tabular-nums" }}>{n}</span>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: C.text }}>{title}</h3>
      </div>
      {hint && <div style={{ fontSize: 11.5, color: C.faint, margin: "0 0 10px 22px" }}>{hint}</div>}
      <div style={{ marginLeft: 22 }}>{children}</div>
    </section>
  );
  const choice = (label, active, c, onClick) => (
    <button onClick={onClick} style={{ minHeight: 34, padding: "0 14px", borderRadius: 999, fontSize: 12, fontWeight: active ? 700 : 500, fontFamily: "inherit", cursor: "pointer", border: `1px solid ${active ? c : C.border}`, background: active ? `${c}22` : "transparent", color: active ? c : C.muted }}>{label}</button>
  );
  const inputStyle = { width: "100%", boxSizing: "border-box", background: C.surface3, border: `1px solid ${C.border}`, borderRadius: 12, padding: "10px 12px", color: C.text, fontFamily: "inherit", fontSize: 14, lineHeight: 1.5, resize: "vertical", outline: "none" };
  const area = (value, setter, ph, rows = 2, extra = {}) => (
    <textarea value={value} onChange={e => setter(e.target.value)} placeholder={ph} rows={rows} style={{ ...inputStyle, ...extra }} />
  );
  const habitRow = h => (
    <div key={h.id} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 24 }}>
      <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.name}</span>
      <span style={{ width: 38, textAlign: "right", fontSize: 12, fontWeight: 700, color: C.text, fontVariantNumeric: "tabular-nums" }}>{h.pct}%</span>
    </div>
  );
  const top3 = byHabit.slice(0, 3);
  const bottom3 = byHabit.slice(top3.length).slice(-3).reverse();
  const validated = objs.filter(o => verdictOf(o.id).valide === true).length;

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.82)", backdropFilter: "blur(6px)" }} />
      <div role="dialog" aria-modal="true" aria-label={`Review ${REVIEW_NAME[level]} ${periodLabel(level, pkey)}`} className="theme-light pop-in"
        style={{ position: "relative", width: "min(760px, 100%)", maxHeight: "calc(92dvh * var(--zk))", display: "flex", flexDirection: "column", background: C.surface, borderRadius: 22, border: `1px solid ${C.borderMid}`, boxShadow: "0 24px 80px rgba(0,0,0,0.8)", fontFamily: "var(--font-body)", color: C.text }}>
        <header style={{ padding: "18px 20px 12px", display: "flex", alignItems: "flex-start", gap: 12, flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10, color: lv?.c || C.accent, textTransform: "uppercase", letterSpacing: "0.18em", fontWeight: 700, marginBottom: 4 }}>Review {REVIEW_NAME[level]}</div>
            <div style={{ fontFamily: FONT_D, fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{periodLabel(level, pkey)}</div>
          </div>
          <button onClick={onClose} aria-label="Fermer" style={{ width: 44, height: 44, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", color: C.muted, cursor: "pointer", borderRadius: 12 }}><IcoClose /></button>
        </header>

        <div style={{ overflowY: "auto", padding: "8px 20px 20px", flex: 1, minHeight: 0 }}>
          {step(1, "Le rappel", "Ce que tu avais décidé de changer à la dernière review.", rappelText
            ? (
              <div>
                <div style={{ fontSize: 14, lineHeight: 1.5, padding: "10px 14px", borderLeft: `3px solid ${lv?.c || C.accent}`, background: C.surface3, borderRadius: 10, marginBottom: 10 }}>« {rappelText} »</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: C.muted }}>Tu l'as fait ?</span>
                  {choice("Oui", rappelFait === "oui", C.green, () => setRappelFait(rappelFait === "oui" ? "" : "oui"))}
                  {choice("Non", rappelFait === "non", C.red, () => setRappelFait(rappelFait === "non" ? "" : "non"))}
                </div>
              </div>
            )
            : <div style={{ fontSize: 12.5, color: C.faint }}>Rien à vérifier : pas de « ce que je change » à la review précédente.</div>)}

          {isYear && step(2, "Mon année", "Écris tout comme ça vient, puis découpe l'année en périodes.", (
            <div>
              {area(vrac, setVrac, "Tout ce que j'ai vécu, en vrac…", 6)}
              {chapitres.map(ch => (
                <div key={ch.id} style={{ padding: "12px 14px", background: C.surface3, border: `1px solid ${C.border}`, borderRadius: 14, marginTop: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <input value={ch.titre} onChange={e => setChap(ch.id, { titre: e.target.value })} placeholder="Nom de la période" aria-label="Nom de la période" style={{ ...inputStyle, flex: 1, width: "auto", fontWeight: 700 }} />
                    <button onClick={() => { if ((!ch.win && !ch.loss && !ch.lecon) || window.confirm("Supprimer cette période ?")) setChapitres(cs => cs.filter(c => c.id !== ch.id)); }} aria-label="Supprimer la période" style={{ width: 44, height: 44, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", color: C.muted, cursor: "pointer", borderRadius: 12 }}><IcoClose /></button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
                    {[["win", "Victoires", C.green], ["loss", "Galères", C.red], ["lecon", "Ce que j'en retiens", lv?.c || C.accent]].map(([k, label, c]) => (
                      <label key={k}><span style={{ display: "block", fontSize: 11, fontWeight: 700, color: c, marginBottom: 6 }}>{label}</span>{area(ch[k] || "", v => setChap(ch.id, { [k]: v }), "", 7)}</label>
                    ))}
                  </div>
                </div>
              ))}
              <button onClick={() => setChapitres(cs => [...cs, { id: uid(), titre: "", win: "", loss: "", lecon: "" }])} style={{ marginTop: 10, minHeight: 44, padding: "0 16px", borderRadius: 12, border: `1px dashed ${C.borderMid}`, background: "transparent", color: C.muted, fontSize: 13, fontWeight: 600, fontFamily: "inherit", cursor: "pointer" }}>+ Une période</button>
            </div>
          ))}

          {step(isYear ? 3 : 2, "Le bilan des objectifs", objs.length ? `${validated}/${objs.length} validé${validated > 1 ? "s" : ""}. Pas validé = une ligne pour dire pourquoi.` : null, objs.length === 0
            ? <div style={{ fontSize: 12.5, color: C.faint }}>Aucun objectif {lv?.label.toLowerCase()} sur cette période.</div>
            : objs.map(o => {
                const v = verdictOf(o.id);
                return (
                  <div key={o.id} style={{ padding: "12px 14px", background: C.surface3, border: `1px solid ${C.border}`, borderRadius: 14, marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700 }}>{o.titre}</span>
                      <span style={{ flexShrink: 0, fontFamily: FONT_D, fontSize: 15, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{o.progress == null ? "—" : `${o.progress}%`}</span>
                    </div>
                    {(o.krs || []).map((k, i) => (
                      <div key={i} style={{ display: "flex", gap: 10, fontSize: 12, color: C.muted, minHeight: 20, alignItems: "center" }}>
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k.nom || "KR"}</span>
                        <span style={{ flexShrink: 0, color: C.text, fontVariantNumeric: "tabular-nums" }}>{fmtNum(k.actuelle)} / {fmtNum(k.cible)}</span>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      {choice("✓ Validé", v.valide === true, C.green, () => setVerdict(o.id, { valide: v.valide === true ? null : true }))}
                      {choice("✕ Pas validé", v.valide === false, C.red, () => setVerdict(o.id, { valide: v.valide === false ? null : false }))}
                    </div>
                    {v.valide === false && (
                      <input value={v.pourquoi} onChange={e => setVerdict(o.id, { pourquoi: e.target.value })} placeholder="Pourquoi ?"
                        style={{ ...inputStyle, marginTop: 8, borderColor: v.pourquoi.trim() ? C.border : `${C.red}88` }} />
                    )}
                  </div>
                );
              }))}

          {step(isYear ? 4 : 3, "Ce qui a marché, ce qui coince", null, (
            <div>
              {live && byHabit.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "4px 24px", padding: "10px 14px", background: C.surface3, borderRadius: 12, marginBottom: 12 }}>
                  <div>
                    <div style={{ fontSize: 11, color: C.green, fontWeight: 600, marginBottom: 2 }}>Habitudes les plus tenues {habitsPct != null ? `· ${habitsPct}% en tout` : ""}</div>
                    {top3.map(habitRow)}
                  </div>
                  {bottom3.length > 0 && (
                    <div>
                      <div style={{ fontSize: 11, color: C.red, fontWeight: 600, marginBottom: 2 }}>Les moins tenues</div>
                      {bottom3.map(habitRow)}
                    </div>
                  )}
                </div>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
                <label><span style={{ display: "block", fontSize: 11, fontWeight: 700, color: C.green, marginBottom: 6 }}>Ce qui a marché</span>{area(win, setWin, "Ce qui a fait avancer…", 3)}</label>
                <label><span style={{ display: "block", fontSize: 11, fontWeight: 700, color: C.red, marginBottom: 6 }}>Ce qui coince</span>{area(loss, setLoss, "Ce qui a freiné, et pourquoi…", 3)}</label>
              </div>
            </div>
          ))}

          {isYear && step(5, `Le tri pour ${periodLabel(level, shiftKey(level, pkey, 1))}`, "3 lignes maximum par case.", (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
              {[["supprimer", "Je supprime", C.red], ["ajuster", "J'ajuste", C.amber], ["creer", "Je crée", C.green]].map(([k, label, c]) => (
                <label key={k}><span style={{ display: "block", fontSize: 11, fontWeight: 700, color: c, marginBottom: 6 }}>{label}</span>{area(tri[k] || "", v => setTri(t => ({ ...t, [k]: v })), "", 7)}</label>
              ))}
            </div>
          ))}

          {step(isYear ? 6 : 4, "L'alignement", "Toujours le bon cap ? « À revoir » = une ligne sur ce qui change.", alignItems.map(it => {
            const a = align[it.k] || {};
            return (
              <div key={it.k} style={{ padding: "10px 0", borderBottom: `1px solid ${C.border}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ flex: 1, minWidth: 140, fontSize: 13, fontWeight: 700, color: it.c }}>{it.label}</span>
                  {choice("Aligné", a.ok === true, C.green, () => setAl(it.k, { ok: a.ok === true ? undefined : true }))}
                  {choice("À revoir", a.ok === false, C.amber, () => setAl(it.k, { ok: a.ok === false ? undefined : false }))}
                </div>
                {it.detail.length > 0 && <div style={{ fontSize: 11.5, color: C.faint, marginTop: 4, lineHeight: 1.4 }}>{it.detail.join(" · ")}</div>}
                {a.ok === false && (
                  <input value={a.note || ""} onChange={e => setAl(it.k, { note: e.target.value })} placeholder="Ce qui doit changer…" style={{ ...inputStyle, marginTop: 8 }} />
                )}
              </div>
            );
          }))}

          {step(isYear ? 7 : 5, "Le cap suivant", null, (
            <div>
              <label>
                <span style={{ display: "block", fontSize: 11, fontWeight: 700, color: C.muted, marginBottom: 6 }}>Ce que je change</span>
                {area(change, setChange, "Une phrase. Elle reviendra au début de la prochaine review.", 2)}
              </label>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, margin: "16px 0 6px" }}>Objectifs {periodLabel(level, nextKey)}</div>
              {nextGoals.length === 0 && <div style={{ fontSize: 12.5, color: C.faint, marginBottom: 8 }}>Aucun pour l'instant.</div>}
              {nextGoals.map(o => {
                const par = (goals[parentLevel] || []).find(p => p.id === o.parentId);
                return (
                  <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: C.surface3, borderRadius: 10, marginBottom: 5, fontSize: 13 }}>
                    <span style={{ color: lv?.c }}>{lv?.icon}</span>
                    <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{o.titre}</span>
                    {par && <span style={{ fontSize: 11, color: C.faint, maxWidth: "45%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>↑ {par.titre}</span>}
                  </div>
                );
              })}
              {canAdd
                ? (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    <input value={newTitre} onChange={e => setNewTitre(e.target.value)} onKeyDown={e => e.key === "Enter" && addNext()} placeholder={`+ Objectif ${periodLabel(level, nextKey)}`} style={{ ...inputStyle, flex: "2 1 220px", width: "auto" }} />
                    {parentOptions.length > 0 && (
                      <select value={newParent} onChange={e => setNewParent(e.target.value)} style={{ ...inputStyle, flex: "1 1 160px", width: "auto" }}>
                        <option value="">Rattaché à…</option>
                        {parentOptions.map(p => <option key={p.id} value={p.id}>{p.titre}</option>)}
                      </select>
                    )}
                    <button onClick={addNext} disabled={!newTitre.trim()} style={{ minHeight: 42, padding: "0 16px", borderRadius: 12, border: "none", background: newTitre.trim() ? CF_GRAD : C.surface3, color: newTitre.trim() ? "#fff" : C.faint, fontWeight: 700, fontFamily: "inherit", cursor: newTitre.trim() ? "pointer" : "default" }}>Ajouter</button>
                  </div>
                )
                : <div style={{ fontSize: 11.5, color: C.amber }}>Maximum atteint ({OBJ_MAX[level]}) pour cette période.</div>}
              <div style={{ fontSize: 11, color: C.faint, marginTop: 6 }}>Les résultats clés s'ajoutent ensuite dans l'onglet {lv?.label}.</div>
            </div>
          ))}
        </div>

        <footer style={{ padding: "12px 20px calc(14px + env(safe-area-inset-bottom))", borderTop: `1px solid ${C.border}`, display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
          <span style={{ flex: 1, fontSize: 11.5, color: C.faint }}>Enregistrée automatiquement</span>
          <button onClick={onClose} style={{ minHeight: 44, padding: "0 22px", borderRadius: 12, border: "none", background: CF_GRAD, color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>Terminer</button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

// ── Page Review : frise de toutes les reviews (année → trimestres → mois).
function ReviewTimeline({ goals, version, onOpen }) {
  const today = todayStr();
  const all = getLS("lp_monthly_reviews", []);
  void version;
  const curY = Number(today.slice(0, 4));
  const years = new Set([curY]);
  all.forEach(r => { const k = r.periodKey || r.monthKey; if (k) years.add(Number(k.slice(0, 4))); });
  REVIEW_LEVELS.forEach(l => (goals[l] || []).forEach(o => { const k = goalKey(o, l); if (k) years.add(Number(k.slice(0, 4))); }));
  const yearList = [...years].filter(y => y <= curY).sort((a, b) => b - a);

  const card = (level, key, small) => {
    if (firstDayOf(level, key) > today) return null;
    const r = findReview(all, level, key);
    const lv = LEVELS.find(l => l.id === level);
    const ended = lastDayOf(level, key) < today;
    const objs = r?.objs || [];
    const ok = objs.filter(o => o.valide === true).length;
    const phrase = r?.change ?? r?.ameliorer ?? "";
    return (
      <button key={level + key} onClick={() => onOpen(level, key)} style={{
        display: "block", width: "100%", textAlign: "left", fontFamily: "inherit", cursor: "pointer",
        padding: small ? "8px 11px" : "12px 14px", borderRadius: small ? 11 : 14, marginBottom: 6,
        border: `1px ${r ? "solid" : "dashed"} ${r ? lv.c + "66" : C.borderMid}`,
        background: r ? `linear-gradient(110deg, ${lv.c}18, ${C.surface2} 70%)` : "transparent",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: small ? 12.5 : 14, fontWeight: 700, color: r ? C.text : C.muted }}>{periodLabel(level, key)}</span>
          {r
            ? (objs.length > 0 && <span style={{ fontSize: 11.5, fontWeight: 800, color: lv.c, fontVariantNumeric: "tabular-nums" }}>{ok}/{objs.length} ✓</span>)
            : <span style={{ fontSize: 10.5, fontWeight: 700, color: ended ? C.amber : C.faint }}>{ended ? "À faire" : "En cours"}</span>}
        </div>
        {phrase && <div style={{ fontSize: 11.5, color: C.muted, marginTop: 4, lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>→ {phrase}</div>}
      </button>
    );
  };

  return (
    <div style={{ width: "100%" }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 800, color: C.text, letterSpacing: "-0.01em" }}>🧭 Reviews</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 3 }}>Chaque fin de mois, de trimestre et d'année. La phrase sous chaque carte = ce que tu as décidé de changer.</div>
      </div>
      {yearList.map(y => (
        <div key={y} style={{ marginBottom: 28 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
            <span style={{ fontFamily: "var(--font-display)", fontSize: 26, fontWeight: 800, color: C.text }}>{y}</span>
            <span style={{ flex: 1, height: 1, background: C.border }} />
          </div>
          {card("annuel", `${y}`)}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 12, marginTop: 8 }}>
            {[4, 3, 2, 1].filter(q => firstDayOf("trimestriel", `${y}-Q${q}`) <= today).map(q => (
              <div key={q}>
                {card("trimestriel", `${y}-Q${q}`)}
                <div style={{ paddingLeft: 10, borderLeft: `1.5px solid ${C.border}` }}>
                  {[2, 1, 0].map(i => card("mensuel", `${y}-${pad(q * 3 - 2 + i)}`, true))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function WeeklyReviewModal({ onClose, wkStart, onSaved }) {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const wkEnd = weekEnd(wkStart);
  const reviewedWeekId = getISOWeekId(new Date(wkStart + 'T12:00:00'));
  const targetWeekId = getNextWeekId(reviewedWeekId);
  const [reviews, setReviews] = useState(() => getLS("lp_weekly_reviews", []));
  const existing = reviews.find(r => r.weekStart === wkStart);
  const late = existing?.late ?? isWeekLocked(wkStart); // rattrapage d'une semaine passée
  const locked = isReviewLocked(wkStart, existing);
  const [note, setNote] = useState(existing?.note || "");
  const [wrWin, setWrWin] = useState(existing?.win || "");
  const [wrLoss, setWrLoss] = useState(existing?.loss || "");
  const [wrAmeliorer, setWrAmeliorer] = useState(existing?.ameliorer || "");
  const [wrCustomItems, setWrCustomItems] = useState(existing?.customItems || []);
  const [wrBlocks, setWrBlocks] = useState(existing?.blocks || {}); // synthèse hebdo par bloc récurrent du Daily Paper
  const [wrHabitAdjust, setWrHabitAdjust] = useState(existing?.habitAdjust || "");
  const [weeklyObjs, setWeeklyObjs] = useState(() => getLS("lp_weekly_objectives", []));
  const [newObjInput, setNewObjInput] = useState("");
  const [editObjId, setEditObjId] = useState(null);
  const [editObjTitle, setEditObjTitle] = useState("");
  const [saved, setSaved] = useState(false);
  const [sessFilter, setSessFilter] = useState(null); // {kind:'type'|'domaine', value, color}

  // ── Review OKR (La Cible) : objectifs trimestriels en cours, KR à mettre à jour,
  // 2 questions de suivi, objectifs de semaine reliés à un objectif trimestriel.
  const [goalsLS, setGoalsLS] = useState(() => getLS("lp_goals", {}));
  const [okrRev, setOkrRev] = useState(existing?.okrReview || { initiative: "", initiativeNote: "", direction: "", directionNote: "" });
  const [newObjGoal, setNewObjGoal] = useState("");
  const [curObjGoal, setCurObjGoal] = useState("");
  const quarterOkrs = (goalsLS.trimestriel || []).filter(g => !g.archived && isGoalRunning(g, wkStart));
  const saveGoalsLS = g => { setGoalsLS(g); setLS("lp_goals", g); };
  const setKrActuelle = (gid, i, v) => saveGoalsLS({
    ...goalsLS,
    trimestriel: (goalsLS.trimestriel || []).map(g => g.id !== gid ? g : {
      ...g, krs: (g.krs || []).map((k, j) => j === i ? { ...k, actuelle: v === "" ? 0 : Number(v) } : k),
    }),
  });
  const goalPick = (value, onChange, disabled) => (
    <select value={value || ""} onChange={e => onChange(e.target.value)} disabled={disabled}
      style={{background:C.surface2,border:`1px solid ${C.border}`,color:value?C.text:C.muted,padding:'8px 10px',borderRadius:10,fontSize:12,fontFamily:'inherit',outline:'none',maxWidth:'100%'}}>
      <option value="">Relié à : aucun objectif</option>
      {quarterOkrs.map(g => <option key={g.id} value={g.id}>{g.titre}</option>)}
    </select>
  );

  const habits  = getLS("lp_habits", []);
  const todos   = getLS("leplan_todos", []);
  const sessions= getLS("lp_workperf", []);
  const daily   = getLS("lp_daily", {});

  const saveObjs = o => { setWeeklyObjs(o); setLS("lp_weekly_objectives", o); };
  const currentObjs = weeklyObjs.filter(o => o.weekId === reviewedWeekId);
  const nextObjs = weeklyObjs.filter(o => o.weekId === targetWeekId);
  const updateObjStatus = (id, patch) => saveObjs(weeklyObjs.map(o=>o.id===id?{...o,...patch}:o));
  const addNextObj = () => {
    if (!newObjInput.trim()) return;
    saveObjs([...weeklyObjs, {id:uid(), weekId:targetWeekId, title:newObjInput.trim(), goalId:newObjGoal||undefined, completed:false, missed:false, partial:false, note:'', createdAt:new Date().toISOString()}]);
    setNewObjInput("");
  };
  // Sans ça, une semaine sans objectif n'offrait aucun moyen d'en ajouter :
  // le bloc entier était masqué et Home n'a plus de saisie d'objectifs hebdo.
  const [curObjInput, setCurObjInput] = useState("");
  const addCurrentObj = () => {
    if (!curObjInput.trim()) return;
    saveObjs([...weeklyObjs, {id:uid(), weekId:reviewedWeekId, title:curObjInput.trim(), goalId:curObjGoal||undefined, completed:false, missed:false, partial:false, note:'', createdAt:new Date().toISOString()}]);
    setCurObjInput("");
  };
  const deleteObj = id => saveObjs(weeklyObjs.filter(o=>o.id!==id));
  const startEditObj = obj => { setEditObjId(obj.id); setEditObjTitle(obj.title); };
  const commitEditObj = id => { saveObjs(weeklyObjs.map(o=>o.id===id?{...o,title:editObjTitle}:o)); setEditObjId(null); };

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(wkStart + "T12:00:00"); d.setDate(d.getDate() + i);
    return d.toISOString().split("T")[0];
  });

  // Stats
  const habitsDaysAll = habitsAllDoneDays(habits, weekDays);
  const habitsPct = habitsPctOn(habits, weekDays) ?? 0;
  const sessionsWeek  = sessionsOn(sessions, weekDays);
  const sessionsMins  = workMinutes(sessionsWeek);
  const todosWeek     = todos.filter(t => t.gtd==="projet" && t.done && t.doneAt && weekDays.includes(t.doneAt.slice(0,10)));
  const dailyEntries  = weekDays.map(d => ({ date: d, entry: djEntry(daily[d]) }));
  const dailyCount    = dailyEntries.filter(({entry:e}) => e.morning||e.win||e.loss||e.remark).length;
  // Blocs récurrents du Daily Paper actifs ou remplis cette semaine
  const weekBlocks = getLS("lp_custom_items", []).map(g => {
    const days = dailyEntries
      .map(({date, entry}) => ({ date, content: ((entry.customItems||[]).find(tc=>tc.itemId===g.id)?.content || "").trim() }))
      .filter(x => x.content);
    const active = weekDays.some(d => blockVisibleOn(g, d, djEntry(daily[d])));
    return (active || days.length) ? { ...g, days } : null;
  }).filter(Boolean);

  // Daily averages
  const energyVals = dailyEntries.map(({entry:e}) => emojiVal(DJ_ENERGY, e.morning)).filter(v=>v!=null);
  const focusVals  = dailyEntries.map(({entry:e}) => emojiVal(DJ_FOCUS,  e.focus)).filter(v=>v!=null);
  const stressVals = dailyEntries.map(({entry:e}) => emojiVal(DJ_STRESS, e.stress)).filter(v=>v!=null);
  const happyVals  = dailyEntries.map(({entry:e}) => emojiVal(DJ_HAPPY,  e.happy)).filter(v=>v!=null);
  const avgEnergy  = avg(energyVals);
  const avgFocus   = avg(focusVals);
  const avgStress  = avg(stressVals);
  const avgHappy   = avg(happyVals);

  const fmtD = d => new Date(d+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"long"});
  const fmtDshort = d => new Date(d+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short"});

  // ── Synthèse IA (résumés WIN/LOSS + suggestions de pré-remplissage)
  const buildDigest = useCallback(() => buildWeekDigest({
    wkStart, wkEnd, weekDays, habits, sessions: sessionsWeek, todosWeek, dailyEntries,
    objs: currentObjs,
    stats: { sessionsMins, dailyCount, avgEnergy, avgFocus, avgStress, avgHappy },
  }), [wkStart, wkEnd, habits, sessionsWeek, todosWeek, dailyCount, sessionsMins, avgEnergy, avgFocus, avgStress, avgHappy]);
  const hasWeekData = sessionsWeek.length > 0 || dailyCount > 0 || habits.length > 0;
  const { ai, aiLoading, aiError, regenerate } = useWeeklyAI(wkStart, buildDigest, hasWeekData);

  // Y a-t-il qqch à sauver ? (évite reviews vides)
  const okrTouched = !!(okrRev.initiative || okrRev.initiativeNote || okrRev.direction || okrRev.directionNote);
  const isDirty = !!(existing || okrTouched || note || wrWin || wrLoss || wrAmeliorer || wrHabitAdjust || wrCustomItems.length || Object.values(wrBlocks).some(Boolean));

  // Persistance LS seule (safe hors render / unmount)
  const persistReview = () => {
    if (locked || !isDirty) return null;
    const review = {
      id: existing?.id || uid(),
      weekStart: wkStart, weekEnd: wkEnd,
      note, win: wrWin, loss: wrLoss, ameliorer: wrAmeliorer, customItems: wrCustomItems, blocks: wrBlocks,
      habitAdjust: wrHabitAdjust,
      okrReview: okrRev,
      okrSnapshot: quarterOkrs.map(g => ({ id: g.id, titre: g.titre, progress: krsProgress(g.krs || []) })),
      summary: { habitsDaysAll, habitsPct, sessionsMins, sessionsCount: sessionsWeek.length, todosCompleted: todosWeek.length, dailyCount, avgEnergy, avgFocus, avgStress, avgHappy },
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      late,
    };
    const updated = existing ? reviews.map(r => r.weekStart===wkStart ? review : r) : [...reviews, review];
    setLS("lp_weekly_reviews", updated);
    return updated;
  };

  const save = () => {
    const updated = persistReview();
    if (!updated) return;
    setReviews(updated);
    setSaved(true);
    onSaved?.();
    setTimeout(() => setSaved(false), 2500);
  };

  // Auto-sauvegarde : fermeture modal (unmount), onglet caché, fermeture page
  const persistRef = useRef(persistReview);
  persistRef.current = persistReview;
  useEffect(() => {
    const flush = () => { persistRef.current?.(); };
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush(); // unmount = fermeture modal
    };
  }, []);

  return (
    <div style={{position:"fixed",inset:0,zIndex:500,display:"flex",alignItems:"center",justifyContent:"center",padding:"16px"}}>
      <div onClick={onClose} style={{position:"absolute",inset:0,background:"rgba(0,0,0,0.82)",backdropFilter:"blur(6px)"}} />
      <div className="theme-light" style={{position:"relative",width:"min(1280px,98vw)",maxHeight:"calc(94vh * var(--zk))",display:"flex",flexDirection:"column",background:C.surface,borderRadius:24,border:`1px solid ${C.borderMid}`,boxShadow:"0 0 60px rgba(168,85,247,0.35), 0 24px 80px rgba(0,0,0,0.8)",animation:"slide-up 0.22s ease",fontFamily:"var(--font-body)"}}>

        {/* Header */}
        <div className="wr-head" style={{padding:"22px 28px 16px",display:"flex",alignItems:"center",gap:14,flexShrink:0}}>
          <div style={{flex:1}}>
            <div style={{fontSize:10,color:C.accent,textTransform:"uppercase",letterSpacing:"0.18em",fontWeight:700,marginBottom:4}}>Rétrospective</div>
            <div style={{fontFamily:FONT_D,fontSize:24,fontWeight:800,color:C.text,letterSpacing:"-0.02em",lineHeight:1}}>Weekly Review</div>
            <div style={{fontSize:13,color:C.muted,marginTop:4}}>{fmtD(wkStart)} → {fmtD(wkEnd)}</div>
          </div>
          {locked
            ? <span style={{fontSize:12,color:C.amber,background:C.amberBg,padding:"4px 12px",borderRadius:999,border:`1px solid ${C.amber}`,fontWeight:600}}>🔒 Verrouillée</span>
            : <span style={{fontSize:11,color:C.green,background:C.greenBg,padding:"4px 12px",borderRadius:999,border:`1px solid ${C.green}`}}>{late?"Rattrapage · modifiable jusqu'à dimanche":"Modifiable jusqu'au dimanche"}</span>
          }
          <button onClick={onClose} aria-label="Fermer" className="wr-close" style={{background:"none",border:"none",color:C.muted,fontSize:26,cursor:"pointer",padding:"0 0 0 8px",lineHeight:1,flexShrink:0}}>×</button>
        </div>

        {/* Scrollable content */}
        <div className="wr-body" style={{overflowY:"auto",padding:"24px 28px 28px",flex:1}}>

          {/* ── REVIEW OKR (La Cible) : 10 min, objectifs du trimestre en premier ── */}
          <WRSection title="REVIEW OKR · 10 MIN">
            <div style={{fontSize:12,color:C.muted,lineHeight:1.6,marginBottom:14}}>
              Mets à jour tes résultats clés, puis réponds aux 2 questions. Le reste de la review est facultatif.
            </div>
            {quarterOkrs.length === 0 && (
              <div style={{fontSize:12.5,color:C.faint,marginBottom:12}}>Aucun objectif trimestriel en cours. Crée-en un dans Objectifs.</div>
            )}
            {quarterOkrs.map(g => {
              const pr = krsProgress(g.krs || []) ?? 0;
              return (
                <div key={g.id} style={{background:C.surface2,border:`1px solid ${C.border}`,borderRadius:14,padding:16,marginBottom:12}}>
                  <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10}}>
                    <span style={{flex:1,fontSize:14,fontWeight:700,color:C.text,lineHeight:1.4}}>{g.titre}</span>
                    <span style={{fontSize:12,fontWeight:700,color:C.accent}}>{pr}%</span>
                  </div>
                  {(g.krs || []).length === 0 && <div style={{fontSize:12,color:C.faint}}>Pas de résultat clé.</div>}
                  {(g.krs || []).map((k, i) => (
                    <div key={i} style={{display:'flex',alignItems:'center',gap:8,padding:'6px 0',borderTop:i?`1px solid ${C.border}`:'none'}}>
                      <span style={{flex:1,fontSize:12.5,color:C.text,lineHeight:1.4}}>{k.nom}</span>
                      <input type="number" value={k.actuelle ?? k.depart ?? 0} disabled={locked}
                        onChange={e => setKrActuelle(g.id, i, e.target.value)}
                        style={{width:78,background:C.surface,border:`1px solid ${C.border}`,color:C.text,padding:'6px 8px',borderRadius:8,fontSize:12.5,fontFamily:'inherit',outline:'none',textAlign:'right'}} />
                      <span style={{fontSize:11.5,color:C.faint,whiteSpace:'nowrap'}}>/ {k.cible}</span>
                    </div>
                  ))}
                </div>
              );
            })}
            {[
              {key:'initiative', note:'initiativeNote', q:"As-tu au moins une initiative qui te rapproche de ces résultats ?"},
              {key:'direction',  note:'directionNote',  q:"Les initiatives que tu fais vont-elles te faire avancer vers ces résultats ?"},
            ].map(({key, note: nk, q}) => (
              <div key={key} style={{borderLeft:`4px solid ${C.accent}`,background:C.surface2,borderRadius:14,padding:16,marginBottom:12}}>
                <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:10,lineHeight:1.4}}>{q}</div>
                <div style={{display:'flex',gap:6,marginBottom:10}}>
                  {[['oui','✅ Oui',C.green],['non','❌ Non',C.red]].map(([v,l,col]) => (
                    <button key={v} disabled={locked} onClick={() => setOkrRev(s => ({...s,[key]: s[key]===v ? '' : v}))}
                      style={{flex:1,padding:'7px 4px',borderRadius:8,border:`1px solid ${okrRev[key]===v?col:C.border}`,background:okrRev[key]===v?col:'transparent',color:okrRev[key]===v?'#fff':C.muted,fontWeight:700,fontSize:12,cursor:locked?'default':'pointer'}}>{l}</button>
                  ))}
                </div>
                <textarea value={okrRev[nk]} readOnly={locked} onChange={e => setOkrRev(s => ({...s,[nk]:e.target.value}))}
                  placeholder={okrRev[key]==='non' ? "Que changes-tu cette semaine ?" : "Laquelle ? (facultatif)"} rows={2}
                  style={{width:'100%',background:'transparent',border:`1px solid ${C.border}`,borderRadius:8,color:C.text,padding:'8px 10px',fontSize:12.5,fontFamily:'inherit',resize:'vertical',outline:'none',boxSizing:'border-box',lineHeight:1.5}} />
              </div>
            ))}
          </WRSection>

          {/* ── STATS ── */}
          <div className="wr-stats" style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12,marginBottom:28}}>
            {[
              {icon:"🔥",label:"Remplissage habitudes",value:`${habitsPct}%`,sub:`des habitudes cochées`,color:C.orange},
              {icon:"✅",label:"Projets terminés",value:String(todosWeek.length),sub:`cette semaine`,color:C.green},
              {icon:"⚡",label:"Temps de travail",value:fmtHM(sessionsMins),sub:`${sessionsWeek.length} sessions`,color:C.blue},
              {icon:"📓",label:"Journaux remplis",value:`${dailyCount}/7`,sub:`entrées daily`,color:C.purple},
            ].map(({icon,label,value,sub,color})=>(
              <div key={label} style={{padding:"16px",background:C.surface2,borderRadius:16,border:`1px solid ${C.border}`,textAlign:"center",boxShadow:"0 2px 12px rgba(0,0,0,0.35)"}}>
                <div style={{fontSize:24,marginBottom:8}}>{icon}</div>
                <div style={{fontFamily:FONT_D,fontSize:28,fontWeight:800,color,lineHeight:1,fontVariantNumeric:"tabular-nums"}}>{value}</div>
                <div style={{fontSize:11,color:C.muted,marginTop:6,lineHeight:1.3}}>{label}</div>
                <div style={{fontSize:10,color:C.faint,marginTop:2}}>{sub}</div>
              </div>
            ))}
          </div>

          {/* ── HABITUDES DÉTAIL ── */}
          {habits.length > 0 && (
            <WRSection title="Habitudes">
              <div style={{overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead>
                    <tr>
                      <th style={{textAlign:"left",padding:"6px 10px",color:C.faint,fontWeight:600,fontSize:11,minWidth:140}}>Habitude</th>
                      {weekDays.map((d,i)=>(
                        <th key={d} style={{padding:"6px 8px",color:C.muted,fontWeight:600,fontSize:11,textAlign:"center",minWidth:38}}>
                          <div>{DAY_LABELS[i]}</div>
                          <div style={{fontSize:9,color:C.faint,fontWeight:400}}>{fmtDshort(d).split(" ")[0]}</div>
                        </th>
                      ))}
                      <th style={{padding:"6px 8px",color:C.faint,fontWeight:600,fontSize:11,textAlign:"center",minWidth:38}}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {habits.map(h => {
                      const total = weekDays.filter(d=>habitValidated(h,d)).length;
                      return (
                        <tr key={h.id} style={{borderTop:`1px solid ${C.border}`}}>
                          <td style={{padding:"8px 10px",color:C.text,fontWeight:500}}>
                            <span style={{marginRight:6}}>{h.emoji||"•"}</span>{h.name}
                            {!h.okrId && <span title="Pas reliée à un objectif trimestriel" style={{marginLeft:6,fontSize:9.5,color:C.amber,border:`1px solid ${C.amber}`,borderRadius:999,padding:"1px 6px"}}>sans objectif</span>}
                            {h.freq ? <span style={{marginLeft:6,fontSize:10,color:total>=h.freq?C.green:C.faint}}>{total}/{h.freq} j</span> : null}
                          </td>
                          {weekDays.map(d=>{
                            const st=(h.dailyStatus||{})[d]??null;
                            const done=st==='validated'; const inv=st==='invalidated';
                            return (
                              <td key={d} style={{padding:"8px",textAlign:"center"}}>
                                <span style={{fontSize:16,color:done?C.green:inv?C.red:C.surface3}}>{done?"✓":inv?"✗":"·"}</span>
                              </td>
                            );
                          })}
                          <td style={{padding:"8px",textAlign:"center",fontWeight:700,color:total===7?C.green:total>=4?C.amber:C.red}}>
                            {Math.round(total/7*100)}%
                          </td>
                        </tr>
                      );
                    })}
                    {/* Totals row */}
                    <tr style={{borderTop:`2px solid ${C.border}`,background:C.surface3}}>
                      <td style={{padding:"8px 10px",color:C.muted,fontSize:11,fontWeight:600}}>TOTAL DU JOUR</td>
                      {weekDays.map(d=>{
                        const done=habits.filter(h=>habitValidated(h,d)).length;
                        const full=done===habits.length&&habits.length>0;
                        return (
                          <td key={d} style={{padding:"8px",textAlign:"center",fontWeight:700,fontSize:12,color:full?C.green:done>0?C.amber:C.faint}}>
                            {habits.length>0?Math.round(done/habits.length*100)+'%':'—'}
                          </td>
                        );
                      })}
                      <td style={{padding:"8px",textAlign:"center",fontWeight:700,color:C.accent,fontSize:12}}>
                        {habits.length>0?habitsPctOn(habits,weekDays)+'%':'—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </WRSection>
          )}

          {/* ── REGISTRE DE LA SEMAINE — effet cumulé, lecture seule ── */}
          {habits.length > 0 && (
            <WRSection title="Registre de la semaine">
              {habits
                .map(h => ({ h, n: weekDays.filter(d => habitValidated(h, d)).length }))
                .sort((a, b) => a.n - b.n || (a.h.name || "").localeCompare(b.h.name || ""))
                .map(({ h, n }) => {
                  const col = n === 7 ? C.green : n >= 4 ? C.amber : C.red;
                  return (
                    <div key={h.id} style={{display:"flex",alignItems:"center",gap:12,padding:"9px 2px"}}>
                      <span style={{fontSize:17,flexShrink:0}}>{h.emoji || "•"}</span>
                      <span style={{flex:1,minWidth:0,fontSize:13,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{h.name}</span>
                      <div style={{width:96,flexShrink:0,height:4,borderRadius:999,background:C.surface3,overflow:"hidden"}}>
                        <div style={{height:"100%",width:`${n/7*100}%`,background:col,borderRadius:999}} />
                      </div>
                      <span style={{flexShrink:0,minWidth:34,textAlign:"right",fontSize:12,fontWeight:700,color:col,fontVariantNumeric:"tabular-nums"}}>{n}/7</span>
                    </div>
                  );
                })}
              <div style={{marginTop:14,padding:16,background:C.surface2,borderRadius:14,borderLeft:`4px solid ${C.accent}`}}>
                <label style={{display:"block",fontSize:11,fontWeight:700,color:C.accent,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
                  Quelle habitude j'ajuste la semaine prochaine ?
                </label>
                <textarea value={wrHabitAdjust} onChange={e=>!locked&&setWrHabitAdjust(e.target.value)} readOnly={locked}
                  placeholder={locked?"Verrouillé.":"L'habitude à ajuster, et comment..."} rows={2}
                  style={{width:"100%",background:"transparent",border:"none",color:locked?C.muted:C.text,resize:"vertical",fontFamily:"inherit",fontSize:13,lineHeight:1.6,outline:"none",boxSizing:"border-box",cursor:locked?"default":"text"}} />
              </div>
            </WRSection>
          )}

          {/* ── DAILY TRACKER ── */}
          {dailyCount > 0 && (
            <WRSection title="Daily Tracker">
              {/* Moyennes */}
              {(avgEnergy||avgFocus||avgStress||avgHappy) && (
                <div className="wr-g1" style={{display:"grid",gridTemplateColumns:"1fr 1.6fr",gap:12,marginBottom:16}}>
                  {/* Énergie — une seule mesure par jour */}
                  <div style={{padding:"16px 12px",background:C.surface2,borderRadius:14,border:`1px solid ${C.border}`,
                    backgroundImage:`linear-gradient(135deg, ${C.amber}10, transparent 60%)`,
                    display:"flex",alignItems:"center",justifyContent:"center"}}>
                    <RingGauge val={avgEnergy} color={C.amber} size={84} stroke={8} label="Énergie" icon="⚡" />
                  </div>
                  {/* Focus / Stress / Bonheur — anneaux */}
                  <div style={{padding:"16px 12px",background:C.surface2,borderRadius:14,border:`1px solid ${C.border}`,
                    display:"flex",alignItems:"center",justifyContent:"space-around"}}>
                    {[
                      {label:"Focus",val:avgFocus,color:C.blue,icon:"❖"},
                      {label:"Stress",val:avgStress,color:C.red,icon:"✶"},
                      {label:"Bonheur",val:avgHappy,color:C.green,icon:"☺"},
                    ].map(({label,val,color,icon})=>(
                      <RingGauge key={label} val={val} color={color} size={70} stroke={7} label={label} icon={icon} />
                    ))}
                  </div>
                </div>
              )}
              {/* Par jour */}
              <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:6}}>
                {weekDays.map((d,i)=>{
                  const e=djEntry(daily[d]);
                  const hasData=e.morning||e.win||e.loss||e.ameliorer||e.focus||e.stress||e.happy;
                  const en=emojiVal(DJ_ENERGY,e.morning);
                  const fo=emojiVal(DJ_FOCUS,e.focus);
                  const st=emojiVal(DJ_STRESS,e.stress);
                  const ha=emojiVal(DJ_HAPPY,e.happy);
                  return (
                    <div key={d} style={{padding:"10px 8px",background:hasData?C.surface2:C.surface3,borderRadius:12,border:`1px solid ${hasData?C.border:"transparent"}`,opacity:hasData?1:0.4}}>
                      <div style={{fontSize:10,color:C.muted,fontWeight:700,marginBottom:6}}>{DAY_LABELS[i]}</div>
                      <div style={{fontSize:9,color:C.faint,marginBottom:8}}>{fmtDshort(d)}</div>
                      {hasData ? (
                        <>
                          {en&&<div style={{fontSize:9,marginBottom:3,color:C.amber}} title="Énergie">⚡ {en}/5</div>}
                          {fo&&<div style={{fontSize:9,marginBottom:3,color:C.blue}} title="Focus">❖ {fo}/5</div>}
                          {st&&<div style={{fontSize:9,marginBottom:3,color:C.red}} title="Stress">✶ {st}/5</div>}
                          {ha&&<div style={{fontSize:9,marginBottom:6,color:C.green}} title="Bonheur">☺ {ha}/5</div>}
                          {e.win&&<div style={{fontSize:9,color:C.green,lineHeight:1.4,borderTop:`1px solid ${C.border}`,paddingTop:4,marginBottom:2}}>🏆 {e.win.length>60?e.win.slice(0,60)+"…":e.win}</div>}
                          {e.loss&&<div style={{fontSize:9,color:C.red,lineHeight:1.4,marginTop:2}}>💔 {e.loss.length>60?e.loss.slice(0,60)+"…":e.loss}</div>}
                        </>
                      ) : (
                        <div style={{fontSize:9,color:C.faint,textAlign:"center",paddingTop:4}}>—</div>
                      )}
                    </div>
                  );
                })}
              </div>
              {/* Synthèse IA — remplace la liste jour par jour des WIN/LOSS */}
              <div className="wr-ai-split">
                <AISummaryCard kind="win"  tone={C.green} title="WIN"  text={ai?.winSummary}  loading={aiLoading} error={aiError} />
                <AISummaryCard kind="loss" tone={C.red}   title="LOSS" text={ai?.lossSummary} loading={aiLoading} error={aiError} />
              </div>
            </WRSection>
          )}

          {/* ── CAMEMBERTS SESSIONS (Type + Domaine) ── */}
          {sessionsWeek.length > 0 && (() => {
            // Anneau 1 : répartition par type (Deep, Shallow, ...)
            const typeMap = minutesBy(sessionsWeek, 'type');
            const typeTotal = Object.values(typeMap).reduce((a,b)=>a+b,0);
            const typeData = Object.entries(typeMap)
              .sort(([,a],[,b])=>b-a)
              .map(([name,mins],i) => ({name,mins,pct:typeTotal?Math.round(mins/typeTotal*100):0,color:WP_TYPE_C[name]||PIE_COLORS[i%PIE_COLORS.length],fmtMins:fmtMin(mins)}));

            // Anneau 2 : répartition par domaine
            const domMap = minutesBy(sessionsWeek, 'domaine');
            const domTotal = Object.values(domMap).reduce((a,b)=>a+b,0);
            const domData = Object.entries(domMap)
              .sort(([,a],[,b])=>b-a)
              .map(([name,mins],i) => ({name,mins,pct:domTotal?Math.round(mins/domTotal*100):0,color:PIE_COLORS[i%PIE_COLORS.length],fmtMins:fmtMin(mins)}));

            const pick = (kind,d) => setSessFilter(f => (f&&f.kind===kind&&f.value===d.name) ? null : {kind,value:d.name,color:d.color});
            const filtered = sessFilter
              ? sessionsWeek.filter(s => sessFilter.kind==='type' ? (s.type||'AUTRE')===sessFilter.value : (s.domaine||'AUTRE')===sessFilter.value)
              : [];

            return (
              <WRSection title="Répartition des sessions">
                <div className="wr-g1" style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,alignItems:"start"}}>
                  <div>
                    <div style={{fontSize:10,color:C.muted,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>Par type</div>
                    <PieChart data={typeData} centerLabel="TYPE" onSliceClick={d=>pick('type',d)} activeName={sessFilter?.kind==='type'?sessFilter.value:null} />
                  </div>
                  <div>
                    <div style={{fontSize:10,color:C.muted,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>Par domaine</div>
                    <PieChart data={domData} centerLabel="DOMAINE" onSliceClick={d=>pick('domaine',d)} activeName={sessFilter?.kind==='domaine'?sessFilter.value:null} />
                  </div>
                </div>

                {/* Détail des sessions filtrées */}
                {sessFilter && (
                  <div style={{marginTop:16,padding:"14px 16px",background:C.surface2,borderRadius:14,border:`1px solid ${sessFilter.color}55`,borderLeft:`3px solid ${sessFilter.color}`}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
                      <span style={{fontSize:9,padding:"3px 9px",borderRadius:999,background:sessFilter.color+"22",color:sessFilter.color,fontWeight:700,textTransform:"uppercase"}}>{sessFilter.kind}</span>
                      <span style={{fontSize:14,fontWeight:800,color:C.text}}>{sessFilter.value}</span>
                      <span style={{fontSize:11,color:C.muted}}>· {filtered.length} session{filtered.length>1?"s":""} · {fmtMin(filtered.reduce((s,x)=>s+(x.temps||0),0))}</span>
                      <button onClick={()=>setSessFilter(null)} style={{marginLeft:"auto",background:"none",border:`1px solid ${C.border}`,color:C.muted,fontSize:11,cursor:"pointer",borderRadius:999,padding:"3px 10px"}}>✕ Fermer</button>
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                      {filtered.sort((a,b)=>(b.date||"").localeCompare(a.date||"")).map(s=>(
                        <div key={s.id} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 10px",background:C.surface3,borderRadius:9,border:`1px solid ${C.border}`}}>
                          <span style={{fontSize:9,padding:"2px 7px",borderRadius:999,background:WP_TYPE_C[s.type]+"22",color:WP_TYPE_C[s.type],fontWeight:700,flexShrink:0}}>{s.type}</span>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontSize:11,color:C.text,fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{s.tache||s.domaine||"—"}</div>
                            <div style={{fontSize:9,color:C.faint}}>{fmtDshort(s.date)}{s.domaine&&sessFilter.kind==='type'?` · ${s.domaine}`:""}</div>
                          </div>
                          <span style={{fontSize:11,color:C.blue,fontWeight:700,flexShrink:0}}>{fmtMin(s.temps)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </WRSection>
            );
          })()}

          {/* ── TODOS COMPLÉTÉS ── */}
          {todosWeek.length > 0 && (
            <WRSection title="Projets complétés">
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                {todosWeek.map(t=>{
                  const sc=SPHERES[t.sphere]?.c||C.border;
                  return (
                    <div key={t.id} style={{padding:"8px 12px",background:C.surface2,borderRadius:10,border:`1px solid ${C.border}`,borderLeft:`3px solid ${C.green}`,display:"flex",alignItems:"center",gap:8}}>
                      <span style={{fontSize:14,color:C.green,flexShrink:0}}>✓</span>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:12,color:C.muted,textDecoration:"line-through",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.name}</div>
                        {t.sphere&&<span style={{fontSize:9,color:sc}}>{SPHERES[t.sphere]?.label}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </WRSection>
          )}

          {/* ── RÉTROSPECTIVE ── */}
          <WRSection title="RÉTROSPECTIVE">
            {[
              {key:'win',label:'WIN',icon:'🏆',color:'#10b981',setter:setWrWin,val:wrWin,ph:'Victoires de la semaine...',hint:ai?.suggestWin},
              {key:'loss',label:'LOSS',icon:'💔',color:'#ef4444',setter:setWrLoss,val:wrLoss,ph:'Ce qui n\'a pas marché...',hint:ai?.suggestLoss},
              {key:'ameliorer',label:'À AMÉLIORER',icon:'🔧',color:'#3b82f6',setter:setWrAmeliorer,val:wrAmeliorer,ph:'Ce que tu veux améliorer...',hint:ai?.suggestAmeliorer},
            ].map(({label,icon,color,setter,val,ph,hint})=>(
              <div key={label} style={{borderLeft:`4px solid ${color}`,background:C.surface2,borderRadius:14,padding:16,marginBottom:12}}>
                <label style={{color,fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:1,display:'block',marginBottom:8}}>{icon} {label}</label>
                <textarea value={val} onChange={e=>!locked&&setter(e.target.value)} readOnly={locked}
                  placeholder={locked?"Verrouillé.":(hint||(aiLoading?"Analyse de ta semaine…":ph))}
                  rows={3} style={{width:'100%',background:'transparent',border:'none',color:locked?C.muted:C.text,resize:'vertical',fontFamily:'inherit',fontSize:13,lineHeight:1.6,outline:'none',boxSizing:'border-box',cursor:locked?'default':'text'}} />
                {/* Suggestion IA en gris : cliquable pour la reprendre telle quelle */}
                {!locked && hint && !val && (
                  <button onClick={()=>setter(hint)} style={{marginTop:8,background:'transparent',border:'none',padding:0,cursor:'pointer',fontFamily:'inherit',fontSize:11,color:C.faint,textDecoration:'underline'}}>
                    Utiliser la suggestion
                  </button>
                )}
              </div>
            ))}
            {!locked && (
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
                <span style={{fontSize:10.5,color:C.faint,flex:1}}>Suggestions générées à partir de ta semaine (travail, daily, habitudes). À corriger librement.</span>
                <button onClick={regenerate} disabled={aiLoading} style={{flexShrink:0,background:'transparent',border:`1px solid ${C.border}`,borderRadius:999,padding:'5px 12px',cursor:aiLoading?'wait':'pointer',fontFamily:'inherit',fontSize:11,color:C.muted}}>
                  {aiLoading?'…':'Régénérer'}
                </button>
              </div>
            )}
            {/* Blocs récurrents du Daily Paper : notes de chaque jour de la semaine + synthèse */}
            {weekBlocks.map(b=>(
              <div key={b.id} style={{borderLeft:`4px solid ${b.color}`,background:C.surface2,borderRadius:14,padding:16,marginBottom:12}}>
                <label style={{color:b.color,fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:1,display:'block',marginBottom:8}}>{b.name}</label>
                {b.days.length>0 ? (
                  <div style={{marginBottom:10}}>
                    {b.days.map(({date,content})=>(
                      <div key={date} style={{fontSize:12,color:C.muted,lineHeight:1.5,marginBottom:4}}>
                        <strong style={{color:C.text}}>{fmtDshort(date)}</strong> · {content}
                      </div>
                    ))}
                  </div>
                ) : <div style={{fontSize:11.5,color:C.faint,marginBottom:8}}>Rien noté cette semaine.</div>}
                <textarea value={wrBlocks[b.id]||''} onChange={e=>!locked&&setWrBlocks(s=>({...s,[b.id]:e.target.value}))} readOnly={locked}
                  placeholder={locked?"Verrouillé.":"Ta synthèse de la semaine..."} rows={2}
                  style={{width:'100%',background:'transparent',border:'none',borderTop:`1px solid ${C.border}`,paddingTop:8,color:locked?C.muted:C.text,resize:'vertical',fontFamily:'inherit',fontSize:13,lineHeight:1.6,outline:'none',boxSizing:'border-box'}} />
              </div>
            ))}
            {wrCustomItems.map(item=>(
              <div key={item.id} style={{borderLeft:`4px solid ${C.borderMid}`,background:C.surface2,borderRadius:14,padding:16,marginBottom:12}}>
                <div style={{display:'flex',justifyContent:'space-between',marginBottom:8}}>
                  <input value={item.title} onChange={e=>!locked&&setWrCustomItems(s=>s.map(x=>x.id===item.id?{...x,title:e.target.value}:x))}
                    readOnly={locked} style={{flex:1,background:'transparent',border:'none',color:C.accent,fontWeight:700,fontSize:11,textTransform:'uppercase',fontFamily:'inherit',outline:'none'}} />
                  {!locked && <span onClick={()=>setWrCustomItems(s=>s.filter(x=>x.id!==item.id))} style={{fontSize:14,color:C.faint,cursor:'pointer'}}>🗑️</span>}
                </div>
                <textarea value={item.content||''} onChange={e=>!locked&&setWrCustomItems(s=>s.map(x=>x.id===item.id?{...x,content:e.target.value}:x))}
                  readOnly={locked} rows={3} style={{width:'100%',background:'transparent',border:'none',color:locked?C.muted:C.text,resize:'vertical',fontFamily:'inherit',fontSize:13,lineHeight:1.6,outline:'none',boxSizing:'border-box'}} />
              </div>
            ))}
            {!locked && (
              <button onClick={()=>setWrCustomItems(s=>[...s,{id:uid(),title:'Item personnalisé',content:''}])}
                style={{width:'100%',padding:'10px',borderRadius:12,border:`1px dashed ${C.borderMid}`,background:'transparent',color:C.accent,fontSize:13,fontWeight:600,cursor:'pointer'}}>
                + Ajouter un item
              </button>
            )}
          </WRSection>

          {/* ── OBJECTIFS DE SEMAINE ── */}
          <WRSection title="OBJECTIFS DE SEMAINE">
            {(
              <div style={{marginBottom:16}}>
                <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:10,textTransform:'uppercase',letterSpacing:'0.06em'}}>Semaine du bilan ({reviewedWeekId})</div>
                {currentObjs.length === 0 && (
                  <div style={{fontSize:12.5,color:C.faint,lineHeight:1.6,marginBottom:12}}>
                    Aucun objectif posé pour cette semaine. Normalement ils viennent de la review précédente,
                    dans « Semaine suivante ». Tu peux les ajouter ici pour faire le point quand même.
                  </div>
                )}
                {!locked && (
                  <div style={{display:'flex',gap:8,marginBottom:12}}>
                    <input value={curObjInput} onChange={e=>setCurObjInput(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addCurrentObj()}
                      placeholder="Objectif de cette semaine..."
                      style={{flex:1,background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'10px 14px',borderRadius:12,fontSize:13,fontFamily:'inherit',outline:'none'}} />
                    {goalPick(curObjGoal, setCurObjGoal)}
                    <button onClick={addCurrentObj} style={{background:GRAD,color:'#fff',border:'none',borderRadius:12,padding:'10px 18px',fontWeight:700,fontSize:13,cursor:'pointer',whiteSpace:'nowrap'}}>+ Ajouter</button>
                  </div>
                )}
                {currentObjs.map(obj=>{
                  const isDone=obj.completed, isMissed=obj.missed, isPartial=obj.partial;
                  const statusColor = isDone?C.green:isPartial?C.amber:isMissed?C.red:C.border;
                  const statusBg = isDone?'rgba(16,185,129,0.08)':isPartial?'rgba(245,158,11,0.08)':isMissed?'rgba(239,68,68,0.08)':C.surface2;
                  return (
                    <div key={obj.id} style={{borderRadius:14,marginBottom:10,background:statusBg,border:`1px solid ${statusColor}`,transition:'all 0.2s'}}>
                      {editObjId===obj.id ? (
                        <div style={{display:'flex',alignItems:'center',gap:8,padding:'10px 14px'}}>
                          <input autoFocus value={editObjTitle} onChange={e=>setEditObjTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')commitEditObj(obj.id);if(e.key==='Escape')setEditObjId(null);}}
                            style={{flex:1,background:'transparent',border:'none',borderBottom:`1px solid ${C.accent}`,color:C.text,fontSize:14,padding:'2px 0',fontFamily:'inherit',outline:'none'}} />
                          <button onClick={()=>commitEditObj(obj.id)} style={{padding:'4px 10px',borderRadius:8,border:'none',background:C.accent,color:'#fff',fontSize:11,fontWeight:700,cursor:'pointer'}}>OK</button>
                          <button onClick={()=>setEditObjId(null)} style={{padding:'4px 8px',borderRadius:8,border:'none',background:'transparent',color:C.muted,fontSize:11,cursor:'pointer'}}>✕</button>
                        </div>
                      ) : (
                        <div style={{padding:'12px 14px'}}>
                          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                            <span style={{flex:1,fontSize:14,fontWeight:600,color:isDone?C.green:isPartial?C.amber:isMissed?C.red:C.text}}>{obj.title}</span>
                            <button onClick={()=>startEditObj(obj)} style={{background:'none',border:'none',color:C.faint,fontSize:12,cursor:'pointer',padding:'2px 4px',flexShrink:0}}>✏️</button>
                            {!locked && <span onClick={()=>deleteObj(obj.id)} title="Supprimer" style={{fontSize:14,color:C.faint,cursor:'pointer',flexShrink:0}}>×</span>}
                          </div>
                          <div style={{marginBottom:8}}>{goalPick(obj.goalId, v=>updateObjStatus(obj.id,{goalId:v||undefined}), locked)}</div>
                          <div style={{display:'flex',gap:6,marginBottom:obj.completed||obj.missed||obj.partial?10:0}}>
                            <button onClick={()=>updateObjStatus(obj.id,{completed:!isDone,missed:false,partial:false})}
                              style={{flex:1,padding:'6px 4px',borderRadius:8,border:`1px solid ${isDone?C.green:'rgba(16,185,129,0.3)'}`,background:isDone?C.green:'rgba(16,185,129,0.1)',color:isDone?'#fff':'#10b981',fontWeight:700,fontSize:11,cursor:'pointer'}}>
                              ✅ Validé
                            </button>
                            <button onClick={()=>updateObjStatus(obj.id,{partial:!isPartial,completed:false,missed:false})}
                              style={{flex:1,padding:'6px 4px',borderRadius:8,border:`1px solid ${isPartial?C.amber:'rgba(245,158,11,0.3)'}`,background:isPartial?C.amber:'rgba(245,158,11,0.1)',color:isPartial?'#fff':'#f59e0b',fontWeight:700,fontSize:11,cursor:'pointer'}}>
                              🔶 Partiel
                            </button>
                            <button onClick={()=>updateObjStatus(obj.id,{missed:!isMissed,completed:false,partial:false})}
                              style={{flex:1,padding:'6px 4px',borderRadius:8,border:`1px solid ${isMissed?C.red:'rgba(239,68,68,0.3)'}`,background:isMissed?C.red:'rgba(239,68,68,0.1)',color:isMissed?'#fff':'#ef4444',fontWeight:700,fontSize:11,cursor:'pointer'}}>
                              ❌ Raté
                            </button>
                          </div>
                          <textarea value={obj.note||''} onChange={e=>updateObjStatus(obj.id,{note:e.target.value})} placeholder="Préciser l'atteinte de l'objectif..."
                            rows={2} style={{width:'100%',background:'transparent',border:`1px solid ${C.border}`,borderRadius:8,color:C.text,padding:'8px 10px',fontSize:12,fontFamily:'inherit',resize:'vertical',outline:'none',boxSizing:'border-box',lineHeight:1.5}} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div>
              <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:10,textTransform:'uppercase',letterSpacing:'0.06em'}}>Semaine suivante ({targetWeekId}) — objectifs</div>
              <div style={{display:'flex',gap:8,marginBottom:12}}>
                <input value={newObjInput} onChange={e=>setNewObjInput(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addNextObj()} placeholder="Nouvel objectif..."
                  style={{flex:1,background:C.surface2,border:`1px solid ${C.border}`,color:C.text,padding:'10px 14px',borderRadius:12,fontSize:13,fontFamily:'inherit',outline:'none'}} />
                {goalPick(newObjGoal, setNewObjGoal)}
                <button onClick={addNextObj} style={{background:GRAD,color:'#fff',border:'none',borderRadius:12,padding:'10px 18px',fontWeight:700,fontSize:13,cursor:'pointer',whiteSpace:'nowrap'}}>+ Ajouter</button>
              </div>
              {nextObjs.map(obj=>(
                <div key={obj.id} style={{borderRadius:10,marginBottom:6,background:C.surface2,border:`1px solid ${C.border}`}}>
                  {editObjId===obj.id ? (
                    <div style={{display:'flex',alignItems:'center',gap:8,padding:'8px 14px'}}>
                      <input autoFocus value={editObjTitle} onChange={e=>setEditObjTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')commitEditObj(obj.id);if(e.key==='Escape')setEditObjId(null);}}
                        style={{flex:1,background:'transparent',border:'none',borderBottom:`1px solid ${C.accent}`,color:C.text,fontSize:13,padding:'2px 0',fontFamily:'inherit',outline:'none'}} />
                      <button onClick={()=>commitEditObj(obj.id)} style={{padding:'4px 10px',borderRadius:8,border:'none',background:C.accent,color:'#fff',fontSize:11,fontWeight:700,cursor:'pointer'}}>OK</button>
                      <button onClick={()=>setEditObjId(null)} style={{padding:'4px 8px',borderRadius:8,border:'none',background:'transparent',color:C.muted,fontSize:11,cursor:'pointer'}}>✕</button>
                    </div>
                  ) : (
                    <div style={{display:'flex',alignItems:'center',gap:10,padding:'8px 14px'}}>
                      <span style={{flex:1,fontSize:13,color:C.text}}>{obj.title}</span>
                      {goalPick(obj.goalId, v=>updateObjStatus(obj.id,{goalId:v||undefined}))}
                      <button onClick={()=>startEditObj(obj)} style={{background:'none',border:'none',color:C.muted,fontSize:13,cursor:'pointer',padding:'2px 4px',lineHeight:1}}>✏️</button>
                      <span onClick={()=>deleteObj(obj.id)} style={{fontSize:14,color:C.faint,cursor:'pointer'}}>×</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </WRSection>

          {!locked && (
            <button onClick={save} style={{width:"100%",padding:"15px",borderRadius:14,background:saved?C.green:GRAD,color:"#fff",fontSize:14,fontWeight:700,fontFamily:"inherit",border:"none",cursor:"pointer",transition:TR,boxShadow:saved?"none":GLOW}}>
              {saved?"✓ Review sauvegardée !":"💾 Sauvegarder la Weekly Review"}
            </button>
          )}

        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ACCÈS API — clés personnelles pour un assistant IA (routes /api/v1, cf. API.md)
// ─────────────────────────────────────────────────────────────────────────────
function ApiKeysSection({ userId }) {
  const [keys, setKeys] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null);   // clé en clair, affichée une seule fois
  const [copied, setCopied] = useState(false);

  const refresh = () => listApiKeys().then(setKeys).catch(e => { setKeys([]); setErr(e.message || "Erreur de chargement"); });
  useEffect(() => { if (userId) refresh(); }, [userId]);

  const generate = async () => {
    if (!userId || busy) return;
    const name = window.prompt("Nom de la clé (ex. Claude sur mon PC)", "Claude");
    if (name === null) return;
    setBusy(true); setErr("");
    try {
      const { key } = await createApiKey(userId, name.trim() || "Claude");
      setFresh(key); setCopied(false);
      await refresh();
    } catch (e) { setErr(e.message || "Impossible de créer la clé"); }
    setBusy(false);
  };

  const revoke = async (k) => {
    if (!window.confirm(`Révoquer « ${k.name} » ? Toute application qui l'utilise perdra l'accès.`)) return;
    setErr("");
    try { await revokeApiKey(k.id); await refresh(); } catch (e) { setErr(e.message || "Impossible de révoquer"); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(fresh); setCopied(true); } catch { /* sélection manuelle */ }
  };

  const fmt = d => d ? new Date(d).toLocaleDateString("fr-FR", { day:"numeric", month:"short", year:"numeric" }) : "jamais";
  const active = (keys || []).filter(k => !k.revoked_at);
  const revoked = (keys || []).filter(k => k.revoked_at);

  return (
    <>
      <div style={{fontSize:10,color:C.accent,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",margin:"26px 0 10px"}}>Accès API (assistant IA)</div>
      <div style={{padding:"13px 16px",borderRadius:14,background:C.surface2,border:`1px solid ${C.border}`,marginBottom:8}}>
        <div style={{fontSize:11,color:C.faint,lineHeight:1.5,marginBottom:10}}>
          Une clé permet à un assistant (Claude) de lire tes tâches et reviews et d'ajouter ou modifier des tâches. Il ne peut rien supprimer.
        </div>

        {fresh && (
          <div style={{marginBottom:12,padding:"12px 14px",background:C.surface3,borderRadius:10,border:`1px solid ${C.accent}55`}}>
            <div style={{fontSize:12,color:C.text,fontWeight:600,marginBottom:6}}>Copie ta clé maintenant : elle ne sera plus jamais affichée.</div>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <code onClick={e=>{ const r=document.createRange(); r.selectNodeContents(e.currentTarget); const sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(r); }}
                style={{flex:1,minWidth:0,fontSize:11,padding:"8px 10px",borderRadius:8,background:C.bg,color:C.text,border:`1px solid ${C.border}`,overflowWrap:"anywhere",userSelect:"all"}}>{fresh}</code>
              <button onClick={copy} style={{padding:"8px 12px",borderRadius:8,border:"none",background:C.accent,color:"#fff",fontSize:12,fontWeight:700,fontFamily:"inherit",cursor:"pointer",flexShrink:0}}>{copied?"Copié ✓":"Copier"}</button>
            </div>
            <button onClick={()=>setFresh(null)} style={{marginTop:8,background:"none",border:"none",color:C.muted,fontSize:11,fontFamily:"inherit",cursor:"pointer",padding:0}}>J'ai copié la clé, masquer</button>
          </div>
        )}

        {keys === null ? (
          <div style={{fontSize:12,color:C.muted}}>Chargement…</div>
        ) : active.length === 0 ? (
          <div style={{fontSize:12,color:C.muted,marginBottom:4}}>Aucune clé active.</div>
        ) : active.map(k => (
          <div key={k.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",borderBottom:`1px solid ${C.border}`}}>
            <span style={{fontSize:15}}>🔑</span>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:13,fontWeight:600,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{k.name}</div>
              <div style={{fontSize:10.5,color:C.faint}}>Créée le {fmt(k.created_at)} · dernière utilisation : {fmt(k.last_used_at)}</div>
            </div>
            <button onClick={()=>revoke(k)} style={{padding:"6px 12px",borderRadius:999,border:`1px solid ${C.red}55`,background:"transparent",color:C.red,fontSize:11.5,fontWeight:600,fontFamily:"inherit",cursor:"pointer",flexShrink:0}}>Révoquer</button>
          </div>
        ))}
        {revoked.length > 0 && (
          <div style={{fontSize:10.5,color:C.faint,marginTop:8}}>{revoked.length} clé{revoked.length>1?"s":""} révoquée{revoked.length>1?"s":""}.</div>
        )}

        {err && <div style={{fontSize:12,color:C.red,marginTop:8}}>{err}</div>}

        <button disabled={busy || !userId} onClick={generate} style={{
          marginTop:12,width:"100%",padding:"10px 14px",borderRadius:10,border:`1px solid ${C.accent}`,background:C.accentBg,color:C.accent,
          fontSize:13,fontWeight:700,fontFamily:"inherit",cursor:busy?"wait":"pointer",opacity:(busy||!userId)?0.6:1,
        }}>{busy ? "Génération…" : "Générer une clé API"}</button>
      </div>
    </>
  );
}

function LogsModule({ onBack, email, userId, onNavModule, onSignOut, onOpenWeeklyReview, onPerso }) {
  const C = CF, GRAD = CF_GRAD, GLOW = CF_GLOW, GLOW_SM = CF_GLOW_SM, FONT_D = CF_FONT;
  const healthConsent = useHealthConsent();
  const [exporting, setExporting]   = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [showWipeOffer, setShowWipeOffer] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const { todos: allTodos, restoreTodo } = useTodos();
  const [habits, setHabits] = useState(() => getLS("lp_habits", []));
  const [daily, setDaily]   = useState(() => getLS("lp_daily", {}));
  const [sessions]          = useState(() => getLS("lp_workperf", []));
  const [weeklyReviews, setWeeklyReviews] = useState(() => getLS("lp_weekly_reviews", []));
  const openReview = wkStart => onOpenWeeklyReview?.({ wkStart, onSaved: () => setWeeklyReviews(getLS("lp_weekly_reviews",[])) });
  const todayMk=todayStr().slice(0,7); const todayWk=weekStart(todayStr());
  const getQK = d => { const [y,m]=d.split("-").map(Number); return `${y}-T${Math.ceil(m/3)}`; };
  const [openWeeks,    setOpenWeeks]    = useState(()=>new Set());
  const [openQuarters, setOpenQuarters] = useState(()=>new Set());
  const [openMonthsQ,  setOpenMonthsQ]  = useState(()=>new Set());
  const [openQuartersR,setOpenQuartersR]= useState(()=>new Set());
  const [openMonthsR,  setOpenMonthsR]  = useState(()=>new Set());
  const [openWeeksR,   setOpenWeeksR]   = useState(()=>new Set());
  const toggleWeek    = wk => setOpenWeeks(s=>{const n=new Set(s);n.has(wk)?n.delete(wk):n.add(wk);return n;});
  const toggleQuarter = qk => setOpenQuarters(s=>{const n=new Set(s);n.has(qk)?n.delete(qk):n.add(qk);return n;});
  const toggleMonthQ  = mk => setOpenMonthsQ(s=>{const n=new Set(s);n.has(mk)?n.delete(mk):n.add(mk);return n;});
  const toggleQR = qk => setOpenQuartersR(s=>{const n=new Set(s);n.has(qk)?n.delete(qk):n.add(qk);return n;});
  const toggleMR = mk => setOpenMonthsR(s=>{const n=new Set(s);n.has(mk)?n.delete(mk):n.add(mk);return n;});
  const toggleWR = wk => setOpenWeeksR(s=>{const n=new Set(s);n.has(wk)?n.delete(wk):n.add(wk);return n;});
  const saveHabits = h=>{setHabits(h);setLS("lp_habits",h);};
  const saveDaily  = d=>{setDaily(d);setLS("lp_daily",d);};
  const onToggleHabit = (hid,date) => saveHabits(habits.map(h=>{
    if(h.id!==hid)return h;
    const ds=h.dailyStatus||{};
    const cur=ds[date]??null; const next=cycleHabitStatus(cur);
    const newDs={...ds}; if(next===null)delete newDs[date]; else newDs[date]=next;
    const logs=(h.logs||[]).filter(x=>x!==date); if(next==='validated')logs.push(date);
    return{...h,dailyStatus:newDs,logs};
  }));
  const onDeleteDaily = date => { const {[date]:_,...rest}=daily; saveDaily(rest); };
  const onUpdateDaily = (date,field,val) => { const e=djEntry(daily[date]); saveDaily({...daily,[date]:{...e,[field]:val}}); };
  const sessByDate = {};
  sessions.forEach(s=>{(sessByDate[s.date]??=[]).push(s);});
  const dayCard = date => <DayLogCard key={date} date={date} habits={habits} daily={daily} sessions={sessByDate[date]||[]} onToggleHabit={onToggleHabit} onDeleteDaily={onDeleteDaily} onUpdateDaily={onUpdateDaily} />;
  const allDates=new Set();
  habits.forEach(h=>(h.logs||[]).forEach(d=>allDates.add(d)));
  Object.keys(daily).forEach(d=>{const e=djEntry(daily[d]);if(e.morning||e.win||e.loss||e.ameliorer||e.remark)allDates.add(d);});
  sessions.forEach(s=>allDates.add(s.date));
  const byWeek={};
  [...allDates].sort((a,b)=>b.localeCompare(a)).forEach(d=>{(byWeek[weekStart(d)]??=[]).push(d);});
  const byMonth={};
  [...allDates].sort((a,b)=>b.localeCompare(a)).forEach(d=>{const mk=d.slice(0,7);const wk=weekStart(d);(byMonth[mk]??={})[wk]??=[];byMonth[mk][wk].push(d);});
  const byQuarter={};
  [...allDates].sort((a,b)=>b.localeCompare(a)).forEach(d=>{const qk=getQK(d);const mk=d.slice(0,7);const wk=weekStart(d);((byQuarter[qk]??={})[mk]??={})[wk]??=[];byQuarter[qk][mk][wk].push(d);});
  const sortedWeeks    = Object.keys(byWeek).sort((a,b)=>b.localeCompare(a));
  const sortedMonths   = Object.keys(byMonth).sort((a,b)=>b.localeCompare(a));
  const sortedQuarters = Object.keys(byQuarter).sort((a,b)=>b.localeCompare(a));
  const wkRange = wk => { const e=new Date(wk+"T12:00:00"); e.setDate(e.getDate()+6); const end=e.toISOString().split("T")[0]; return `${new Date(wk+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short"})} → ${new Date(end+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short"})}`; };
  const weekBlock = (wk,marginLeft,dates) => {
    const open=openWeeks.has(wk);
    return (
      <div key={wk} style={{marginLeft,marginBottom:6}}>
        <div onClick={()=>toggleWeek(wk)} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",background:C.surface3,border:`1px solid ${C.border}`,borderRadius:12,cursor:"pointer",userSelect:"none",marginBottom:open?6:0}}>
          <span style={{fontSize:10,color:C.muted,width:10}}>{open?"▼":"▶"}</span>
          <span style={{fontSize:12,fontWeight:600,color:C.muted}}>Sem. {wkRange(wk)}</span>
          <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{dates.length} j.</span>
        </div>
        {open&&dates.map(d=>dayCard(d))}
      </div>
    );
  };
  const empty = <div style={{fontSize:13,color:C.muted,textAlign:"center",padding:"40px 0"}}>Aucun log pour l'instant.</div>;

  const doneProjects = allTodos.filter(t=>t.gtd==="projet"&&t.done);
  const dpByQ={};
  doneProjects.forEach(p=>{
    const d=p.doneAt?.slice(0,10)||p.dateFin||todayStr();
    const qk=getQK(d); const mk=d.slice(0,7); const wk=weekStart(d);
    ((dpByQ[qk]??={})[mk]??={})[wk]??=[];
    dpByQ[qk][mk][wk].push(p);
  });
  const sortedQR=Object.keys(dpByQ).sort((a,b)=>b.localeCompare(a));

  const logsContent = sortedQuarters.length===0?empty:sortedQuarters.map(qk=>{
          const [year,tq]=qk.split("-"); const qOpen=openQuarters.has(qk);
          const sortedMks=Object.keys(byQuarter[qk]).sort((a,b)=>b.localeCompare(a));
          const tot=sortedMks.reduce((s,mk)=>s+Object.values(byQuarter[qk][mk]).reduce((ss,arr)=>ss+arr.length,0),0);
          return (
            <div key={qk} style={{marginBottom:10}}>
              <div onClick={()=>toggleQuarter(qk)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 16px",background:C.surface2,border:`1px solid ${C.border}`,borderRadius:16,cursor:"pointer",userSelect:"none",marginBottom:qOpen?8:0}}>
                <span style={{fontSize:10,color:C.muted,width:10}}>{qOpen?"▼":"▶"}</span>
                <span style={{fontSize:15,fontWeight:700,color:C.text}}>{tq} {year}</span>
                <span style={{fontSize:12,color:C.muted,marginLeft:"auto"}}>{tot} j.</span>
              </div>
              {qOpen&&sortedMks.map(mk=>{
                const [my,mm]=mk.split("-").map(Number); const mOpen=openMonthsQ.has(mk);
                const sortedWks=Object.keys(byQuarter[qk][mk]).sort((a,b)=>b.localeCompare(a));
                const mTot=sortedWks.reduce((s,wk)=>s+byQuarter[qk][mk][wk].length,0);
                return (
                  <div key={mk} style={{marginLeft:12,marginBottom:6}}>
                    <div onClick={()=>toggleMonthQ(mk)} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",background:C.surface3,border:`1px solid ${C.border}`,borderRadius:14,cursor:"pointer",userSelect:"none",marginBottom:mOpen?6:0}}>
                      <span style={{fontSize:10,color:C.muted,width:10}}>{mOpen?"▼":"▶"}</span>
                      <span style={{fontSize:13,fontWeight:600,color:C.text}}>{MONTH_FR[mm-1]} {my}</span>
                      <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{mTot} j.</span>
                    </div>
                    {mOpen&&sortedWks.map(wk=>{
                      const dates=[...byQuarter[qk][mk][wk]].sort((a,b)=>b.localeCompare(a));
                      return weekBlock(wk,12,dates);
                    })}
                  </div>
                );
              })}
            </div>
          );
        });

  const fmtWkShort = d => new Date(d+"T12:00:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short"});
  const [openWRQ, setOpenWRQ] = useState(()=>new Set());
  const [openWRM, setOpenWRM] = useState(()=>new Set());
  const toggleWRQ = qk => setOpenWRQ(s=>{const n=new Set(s);n.has(qk)?n.delete(qk):n.add(qk);return n;});
  const toggleWRM = mk => setOpenWRM(s=>{const n=new Set(s);n.has(mk)?n.delete(mk):n.add(mk);return n;});
  const wrByQ = {};
  weeklyReviews.forEach(r=>{
    const qk=getQK(r.weekStart); const mk=r.weekStart.slice(0,7);
    ((wrByQ[qk]??={})[mk]??=[]).push(r);
  });
  const sortedWRQ = Object.keys(wrByQ).sort((a,b)=>b.localeCompare(a));

  // « Aujourd'hui » — état du rituel du jour + avancement des KR mensuels actifs
  const [showDayLogs, setShowDayLogs] = useState(false);
  const tEntry = djEntry(daily[todayStr()]);
  const ritualSteps = [tEntry.morning, tEntry.focus, tEntry.stress, tEntry.happy, tEntry.win, tEntry.loss, tEntry.ameliorer];
  const ritualDone = ritualSteps.filter(s => s && String(s).trim()).length;
  const goalsLS = getLS("lp_goals", {});
  const activeKRObjs = (goalsLS.mensuel || []).filter(o => !o.archived && (o.krs || []).length > 0);
  const krAvg = activeKRObjs.length ? Math.round(activeKRObjs.reduce((s, o) => s + krsProgress(o.krs), 0) / activeKRObjs.length) : null;
  const wrDoneThisWeek = weeklyReviews.some(r => r.weekStart === todayWk);
  // Review mensuelle : mois courant, 6 mois passés, banque par trimestre.
  const [monthlyReviews, setMonthlyReviews] = useState(() => getLS("lp_monthly_reviews", []).filter(r => r.monthKey));
  const [mrOpen, setMrOpen] = useState(null); // 'YYYY-MM'
  const [histKind, setHistKind] = useState("hebdo");
  const [openMRQ, setOpenMRQ] = useState(()=>new Set());
  const toggleMRQ = qk => setOpenMRQ(s=>{const n=new Set(s);n.has(qk)?n.delete(qk):n.add(qk);return n;});
  const mrDoneThisMonth = monthlyReviews.some(r => r.monthKey === todayMk);
  const pastMonths = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1 - i);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  });
  const fmtMonthShort = mk => new Date(mk + "-15T12:00:00").toLocaleDateString("fr-FR", { month:"short", year:"numeric" });
  const mrByQ = {};
  monthlyReviews.forEach(r => { (mrByQ[getQK(r.monthKey + "-01")] ??= []).push(r); });
  const sortedMRQ = Object.keys(mrByQ).sort((a,b)=>b.localeCompare(a));
  // 8 dernières semaines passées (lundi), la plus récente d'abord
  const pastWeeks = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(todayWk + "T12:00:00"); d.setDate(d.getDate() - 7 * (i + 1));
    return d.toISOString().split("T")[0];
  });
  const lastPastDay = (() => { const d = new Date(todayWk + "T12:00:00"); d.setDate(d.getDate() - 1); return d.toISOString().split("T")[0]; })();

  // Export JSON de toutes les données locales (lp_* / leplan_*) — filet de sécurité
  const exportData = () => {
    const dump = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("lp_") || k.startsWith("leplan_"))) {
        try { dump[k] = JSON.parse(localStorage.getItem(k)); } catch { dump[k] = localStorage.getItem(k); }
      }
    }
    const blob = new Blob([JSON.stringify({ app: "POLARIS", exportedAt: new Date().toISOString(), data: dump }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `polaris-backup-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="theme-light" style={{minHeight:"100%",display:"flex",flexDirection:"column",fontFamily:"var(--font-body)",color:C.text}}>
      {/* Identité — avatar + email + déconnexion */}
      <div style={{padding:"18px 16px 14px",display:"flex",alignItems:"center",gap:12,borderBottom:`1px solid ${C.border}`}}>
        <span onClick={onBack} style={{cursor:"pointer",color:C.muted,fontSize:24,lineHeight:1}}>←</span>
        <div style={{width:36,height:36,borderRadius:"50%",background:GRAD,display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,color:"#fff",fontWeight:800,flexShrink:0,boxShadow:GLOW_SM}}>{(email||"P")[0].toUpperCase()}</div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:10,color:C.accent,textTransform:"uppercase",letterSpacing:"0.18em",fontWeight:700,marginBottom:2}}>Le Poste</div>
          <div style={{fontSize:12,fontWeight:600,color:C.muted,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{email||"Hors ligne"}</div>
        </div>
        {onSignOut && <button onClick={onSignOut} title="Déconnexion" aria-label="Déconnexion" className="tap44" style={{width:34,height:34,borderRadius:"50%",border:`1px solid ${C.red}55`,background:"transparent",color:C.red,cursor:"pointer",fontSize:14,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>⏻</button>}
      </div>

      <div style={{padding:"16px 16px 100px"}}>
        {/* AUJOURD'HUI */}
        <div style={{fontSize:10,color:C.accent,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",marginBottom:10}}>Aujourd'hui</div>
        <div onClick={()=>onNavModule?.("daily")} style={{display:"flex",alignItems:"center",gap:10,padding:"13px 16px",background:C.surface2,border:`1px solid ${ritualDone===7?"rgba(52,211,153,0.3)":C.border}`,borderRadius:14,cursor:"pointer",marginBottom:8,userSelect:"none"}}>
          <span style={{fontSize:16}}>✦</span>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:600,color:C.text}}>{ritualDone===7?"Rituel complet":"Rituel du soir"}</div>
            <div style={{display:"flex",gap:4,marginTop:6}}>{ritualSteps.map((s,i)=><span key={i} style={{width:5,height:5,borderRadius:"50%",background:s&&String(s).trim()?(ritualDone===7?C.green:C.accent):C.surface3}} />)}</div>
          </div>
          <span style={{fontFamily:FONT_D,fontSize:14,fontWeight:800,color:ritualDone===7?C.green:C.accent,fontVariantNumeric:"tabular-nums"}}>{ritualDone}/7</span>
          <span style={{color:C.faint,fontSize:12}}>→</span>
        </div>
        {krAvg!=null && (
          <div onClick={()=>onNavModule?.("daily")} style={{display:"flex",alignItems:"center",gap:10,padding:"13px 16px",background:C.surface2,border:`1px solid ${krAvg>=100?"rgba(52,211,153,0.3)":"rgba(251,191,36,0.2)"}`,borderRadius:14,cursor:"pointer",userSelect:"none"}}>
            <span style={{fontSize:16}}>🗻</span>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:13,fontWeight:600,color:C.text}}>KR du mois</div>
              <div style={{height:5,borderRadius:2,background:C.surface3,overflow:"hidden",marginTop:7}}><div style={{height:"100%",width:`${Math.min(krAvg,100)}%`,background:krAvg>=100?C.green:C.amber,transition:"width 0.3s"}} /></div>
            </div>
            <span style={{fontFamily:FONT_D,fontSize:14,fontWeight:800,color:krAvg>=100?C.green:C.amber,fontVariantNumeric:"tabular-nums"}}>{krAvg}%</span>
            <span style={{color:C.faint,fontSize:12}}>→</span>
          </div>
        )}

        {/* RITUELS & BILANS */}
        <div style={{fontSize:10,color:C.accent,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",margin:"26px 0 10px"}}>Rituels &amp; bilans</div>
        <button
          onClick={()=>openReview(todayWk)}
          style={{width:"100%",padding:"15px 20px",borderRadius:16,background:GRAD,color:"#fff",fontSize:15,fontWeight:700,fontFamily:"inherit",border:"none",cursor:"pointer",boxShadow:GLOW,display:"flex",alignItems:"center",justifyContent:"center",gap:10,letterSpacing:"0.02em"}}
        >
          <span style={{fontSize:20}}>📊</span>
          Weekly Review
          {wrDoneThisWeek
            ? <span style={{fontSize:11,background:"rgba(0,0,0,0.25)",padding:"2px 8px",borderRadius:999}}>✓ Faite</span>
            : isWeekLocked(todayWk)
              ? <span style={{fontSize:11,background:"rgba(0,0,0,0.25)",padding:"2px 8px",borderRadius:999}}>🔒</span>
              : <span style={{fontSize:11,background:"rgba(0,0,0,0.25)",padding:"2px 8px",borderRadius:999}}>● À faire</span>}
        </button>

        {/* Semaine passée — rattrapage ou relecture */}
        <div style={{marginTop:14}}>
          <div style={{fontSize:10,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>⏪ Semaine passée</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            {pastWeeks.map(wk=>{
              const done=weeklyReviews.some(r=>r.weekStart===wk);
              return (
                <button key={wk} onClick={()=>openReview(wk)} title={done?"Review faite — ouvrir":"Pas de review — la rattraper"}
                  style={{padding:"7px 11px",borderRadius:999,border:`1px solid ${done?"rgba(52,211,153,0.35)":C.border}`,background:done?C.greenBg:C.surface2,color:done?C.green:C.text,fontSize:11,fontWeight:600,fontFamily:"inherit",cursor:"pointer",whiteSpace:"nowrap"}}>
                  {done?"✓ ":""}{fmtWkShort(wk)}
                </button>
              );
            })}
          </div>
          <label style={{display:"flex",alignItems:"center",gap:8,marginTop:10,fontSize:11,color:C.faint}}>
            Plus ancienne :
            <input type="date" max={lastPastDay} onChange={e=>{ if(e.target.value) openReview(weekStart(e.target.value)); e.target.value=""; }}
              style={{background:C.surface2,border:`1px solid ${C.border}`,color:C.text,borderRadius:8,padding:"4px 8px",fontSize:11,fontFamily:"inherit"}} />
          </label>
        </div>

        {/* Review du mois — même logique que la weekly */}
        <button onClick={()=>setMrOpen(todayMk)}
          style={{width:"100%",minHeight:48,marginTop:18,padding:"12px 20px",borderRadius:16,background:C.surface2,color:C.text,fontSize:14,fontWeight:700,fontFamily:"inherit",border:`1px solid ${C.borderMid}`,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:10}}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
          Review du mois
          <span style={{fontSize:11,fontWeight:600,background:mrDoneThisMonth?C.greenBg:C.accentBg,color:mrDoneThisMonth?C.green:C.accent,padding:"2px 8px",borderRadius:999}}>{mrDoneThisMonth?"✓ Faite":"À faire"}</span>
        </button>
        <div style={{marginTop:14}}>
          <div style={{fontSize:10,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em",marginBottom:10}}>Mois passés</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            {pastMonths.map(mk=>{
              const done=monthlyReviews.some(r=>r.monthKey===mk);
              return (
                <button key={mk} onClick={()=>setMrOpen(mk)} title={done?"Review faite — ouvrir":"Pas de review — la faire"}
                  style={{padding:"7px 11px",borderRadius:999,border:`1px solid ${done?"rgba(52,211,153,0.35)":C.border}`,background:done?C.greenBg:C.surface2,color:done?C.green:C.text,fontSize:11,fontWeight:600,fontFamily:"inherit",cursor:"pointer",whiteSpace:"nowrap"}}>
                  {done?"✓ ":""}{fmtMonthShort(mk)}
                </button>
              );
            })}
          </div>
        </div>
        {mrOpen&&<MonthlyReviewModal monthKey={mrOpen} onClose={()=>setMrOpen(null)} onSaved={()=>setMonthlyReviews(getLS("lp_monthly_reviews",[]).filter(r=>r.monthKey))} />}

        {/* Historique des reviews */}
        <div style={{marginTop:20}}>
          <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
            <div style={{fontSize:10,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em"}}>🗂 Historique reviews</div>
            <div role="tablist" aria-label="Type de reviews" style={{marginLeft:"auto",display:"flex",padding:3,borderRadius:999,background:C.surface2,border:`1px solid ${C.border}`}}>
              {[["hebdo","Hebdo"],["mensuel","Mensuel"]].map(([k,l])=>(
                <button key={k} role="tab" aria-selected={histKind===k} onClick={()=>setHistKind(k)}
                  style={{minHeight:32,padding:"0 14px",borderRadius:999,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:11.5,fontWeight:600,background:histKind===k?C.accentBg:"transparent",color:histKind===k?C.accent:C.muted}}>{l}</button>
              ))}
            </div>
          </div>
          {histKind==="mensuel" ? (
            sortedMRQ.length===0
              ? <div style={{fontSize:12,color:C.faint,textAlign:"center",padding:"24px 0"}}>Aucune review mensuelle enregistrée.</div>
              : sortedMRQ.map(qk=>{
                  const [yr,tq]=qk.split("-"); const qOpen=openMRQ.has(qk);
                  const list=[...mrByQ[qk]].sort((a,b)=>b.monthKey.localeCompare(a.monthKey));
                  return (
                    <div key={qk} style={{marginBottom:8}}>
                      <div onClick={()=>toggleMRQ(qk)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 16px",background:C.surface2,border:`1px solid ${C.border}`,borderRadius:14,cursor:"pointer",userSelect:"none",marginBottom:qOpen?8:0}}>
                        <span style={{fontSize:10,color:C.muted,width:10}}>{qOpen?"▼":"▶"}</span>
                        <span style={{fontSize:14,fontWeight:700,color:C.text}}>{tq} {yr}</span>
                        <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{list.length} review{list.length>1?"s":""}</span>
                      </div>
                      {qOpen&&list.map(r=>{
                        const [my,mm]=r.monthKey.split("-").map(Number);
                        const okrs=r.okrs||[]; const reached=okrs.filter(o=>isObjAchieved(o.statut)).length;
                        return (
                          <div key={r.id} onClick={()=>setMrOpen(r.monthKey)} style={{marginLeft:12,marginBottom:6,padding:"12px 14px",background:C.surface2,border:`1px solid ${C.border}`,borderRadius:12,cursor:"pointer",transition:TR}}>
                            <div style={{fontSize:12,fontWeight:700,color:C.text,marginBottom:4}}>{MONTH_FR[mm-1]} {my}</div>
                            <div style={{display:"flex",flexWrap:"wrap",gap:"4px 12px",fontSize:11,color:C.faint}}>
                              <span>Habitudes {r.summary?.habitsPct!=null?`${r.summary.habitsPct}%`:"—"}</span>
                              <span>Travail {fmtMin(r.summary?.workMins??0)}</span>
                              <span>OKR {okrs.length?`${reached}/${okrs.length}`:"—"}</span>
                            </div>
                            {r.win&&<div style={{marginTop:6,fontSize:11,color:C.muted,lineHeight:1.5,borderTop:`1px solid ${C.border}`,paddingTop:6,whiteSpace:"pre-wrap"}}>{r.win.length>100?r.win.slice(0,100)+"…":r.win}</div>}
                          </div>
                        );
                      })}
                    </div>
                  );
                })
          ) : sortedWRQ.length===0
            ? <div style={{fontSize:12,color:C.faint,textAlign:"center",padding:"24px 0"}}>Aucune weekly review enregistrée.</div>
            : sortedWRQ.map(qk=>{
                const [yr,tq]=qk.split("-"); const qOpen=openWRQ.has(qk);
                const months=Object.keys(wrByQ[qk]).sort((a,b)=>b.localeCompare(a));
                const total=months.reduce((s,mk)=>s+wrByQ[qk][mk].length,0);
                return (
                  <div key={qk} style={{marginBottom:8}}>
                    <div onClick={()=>toggleWRQ(qk)} style={{display:"flex",alignItems:"center",gap:10,padding:"12px 16px",background:C.surface2,border:`1px solid ${C.border}`,borderRadius:14,cursor:"pointer",userSelect:"none",marginBottom:qOpen?8:0}}>
                      <span style={{fontSize:10,color:C.muted,width:10}}>{qOpen?"▼":"▶"}</span>
                      <span style={{fontSize:14,fontWeight:700,color:C.text}}>{tq} {yr}</span>
                      <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{total} review{total>1?"s":""}</span>
                    </div>
                    {qOpen&&months.map(mk=>{
                      const [my,mm]=mk.split("-").map(Number); const mOpen=openWRM.has(mk);
                      const reviews=[...wrByQ[qk][mk]].sort((a,b)=>b.weekStart.localeCompare(a.weekStart));
                      return (
                        <div key={mk} style={{marginLeft:12,marginBottom:6}}>
                          <div onClick={()=>toggleWRM(mk)} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",background:C.surface3,border:`1px solid ${C.border}`,borderRadius:12,cursor:"pointer",userSelect:"none",marginBottom:mOpen?6:0}}>
                            <span style={{fontSize:10,color:C.muted,width:10}}>{mOpen?"▼":"▶"}</span>
                            <span style={{fontSize:12,fontWeight:600,color:C.text}}>{MONTH_FR[mm-1]} {my}</span>
                            <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{reviews.length} review{reviews.length>1?"s":""}</span>
                          </div>
                          {mOpen&&reviews.map(r=>{
                            return (
                              <div key={r.id} onClick={()=>openReview(r.weekStart)} style={{marginLeft:12,marginBottom:6,padding:"12px 14px",background:C.surface2,border:`1px solid ${C.border}`,borderRadius:12,cursor:"pointer",transition:TR}}>
                                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                                  <span style={{fontSize:12,fontWeight:700,color:C.text}}>Sem. {fmtWkShort(r.weekStart)} → {fmtWkShort(r.weekEnd)}</span>
                                </div>
                                <div style={{display:"flex",gap:10,fontSize:11,color:C.faint}}>
                                  <span>🔥 {r.summary?.habitsPct!=null?`${r.summary.habitsPct}%`:`${r.summary?.habitsDaysAll??0}/7j`}</span>
                                  <span>✅ {r.summary?.todosCompleted??0} proj.</span>
                                  <span>⚡ {fmtMin(r.summary?.sessionsMins??0)}</span>
                                  <span>📓 {r.summary?.dailyCount??0}/7j</span>
                                </div>
                                {r.note&&<div style={{marginTop:6,fontSize:11,color:C.muted,lineHeight:1.5,borderTop:`1px solid ${C.border}`,paddingTop:6,whiteSpace:"pre-wrap"}}>{r.note.length>100?r.note.slice(0,100)+"…":r.note}</div>}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                );
              })
          }
        </div>

        {/* Logs journaliers — repliés par défaut */}
        <div style={{marginTop:20}}>
          <div onClick={()=>setShowDayLogs(o=>!o)} style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer",userSelect:"none",marginBottom:showDayLogs?12:0}}>
            <div style={{fontSize:10,color:C.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:"0.1em"}}>📓 Logs journaliers</div>
            <span style={{fontSize:9,color:C.faint}}>{showDayLogs?"▼":"▶"}</span>
          </div>
          {showDayLogs && logsContent}
        </div>

        {/* RÉGLAGES */}
        <div style={{fontSize:10,color:C.accent,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",margin:"26px 0 10px"}}>Réglages</div>
        {onPerso && (
          <button onClick={onPerso} style={{
            width:"100%",padding:"13px 16px",borderRadius:14,background:C.surface2,color:C.text,fontSize:13,fontWeight:600,
            fontFamily:"inherit",border:`1px solid ${C.border}`,cursor:"pointer",display:"flex",alignItems:"center",gap:10,minHeight:44,marginBottom:8,
          }}>
            <span style={{fontSize:16}}>⚙️</span>Personnalisation
            <span style={{marginLeft:"auto",color:C.faint}}>→</span>
          </button>
        )}
        <button
          onClick={async ()=>{
            if (!userId) { exportData(); return; }
            setExporting(true);
            try { await exportAllData(userId, email); } catch (e) { console.error(e); exportData(); }
            setExporting(false);
          }}
          disabled={exporting}
          style={{
            width:"100%",padding:"13px 16px",borderRadius:14,background:C.surface2,color:C.text,fontSize:13,fontWeight:600,
            fontFamily:"inherit",border:`1px solid ${C.border}`,cursor:exporting?"wait":"pointer",display:"flex",alignItems:"center",gap:10,minHeight:44,opacity:exporting?0.6:1,
          }}>
          <span style={{fontSize:16}}>☁️</span>{exporting?"Export en cours…":"Exporter mes données (JSON complet)"}
          <span style={{marginLeft:"auto",color:C.faint}}>↓</span>
        </button>

        {/* ACCÈS API — assistant IA (Claude) */}
        <ApiKeysSection userId={userId} />

        {/* CONFIDENTIALITÉ & COMPTE — droits RGPD exerçables in-app */}
        <div style={{fontSize:10,color:C.accent,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",margin:"26px 0 10px"}}>Confidentialité &amp; compte</div>

        {/* Consentement bien-être (art. 9) : état + retrait */}
        <div style={{padding:"13px 16px",borderRadius:14,background:C.surface2,border:`1px solid ${C.border}`,marginBottom:8}}>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <span style={{fontSize:16}}>🩺</span>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:13,fontWeight:600,color:C.text}}>Suivi bien-être</div>
              <div style={{fontSize:11,color:C.faint,marginTop:2}}>Énergie, focus, stress, bonheur — consentement explicite (art. 9 RGPD)</div>
            </div>
            <button
              disabled={consentBusy || !userId}
              onClick={async ()=>{
                if (!userId) return;
                setConsentBusy(true);
                try {
                  await setHealthConsent(userId, !healthConsent);
                  if (healthConsent) setShowWipeOffer(true); // on vient de retirer → proposer la suppression
                } catch (e) { console.error(e); }
                setConsentBusy(false);
              }}
              style={{
                padding:"7px 14px",borderRadius:999,fontSize:12,fontWeight:700,fontFamily:"inherit",cursor:consentBusy?"wait":"pointer",
                border:`1px solid ${healthConsent?C.green:C.borderMid}`,
                background:healthConsent?"rgba(16,185,129,0.12)":"transparent",
                color:healthConsent?C.green:C.muted,opacity:consentBusy?0.6:1,flexShrink:0,
              }}>
              {healthConsent?"Actif ✓":"Inactif"}
            </button>
          </div>
          {showWipeOffer && !healthConsent && (
            <div style={{marginTop:12,padding:"12px 14px",background:C.surface3,borderRadius:10,border:`1px solid ${C.border}`}}>
              <div style={{fontSize:12,color:C.muted,lineHeight:1.55,marginBottom:10}}>
                Consentement retiré : les jauges sont désactivées et ces données ne sont plus traitées.
                Veux-tu aussi <b style={{color:C.text}}>supprimer les évaluations déjà enregistrées</b> (énergie, focus, stress, bonheur de toutes tes journées) ?
              </div>
              <div style={{display:"flex",gap:8}}>
                <button onClick={()=>{
                  const cleaned = {};
                  Object.entries(daily).forEach(([d,raw])=>{
                    const e = djEntry(raw);
                    cleaned[d] = { ...e, morning:"", focus:"", stress:"", happy:"" };
                  });
                  saveDaily(cleaned);
                  setShowWipeOffer(false);
                }} style={{padding:"8px 14px",borderRadius:8,border:"none",background:C.red,color:"#fff",fontSize:12,fontWeight:700,fontFamily:"inherit",cursor:"pointer"}}>
                  Supprimer ces données
                </button>
                <button onClick={()=>setShowWipeOffer(false)} style={{padding:"8px 14px",borderRadius:8,border:`1px solid ${C.border}`,background:"transparent",color:C.muted,fontSize:12,fontWeight:600,fontFamily:"inherit",cursor:"pointer"}}>
                  Conserver
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Suppression de compte — réelle et complète (art. 17, Apple 5.1.1(v)) */}
        <button onClick={()=>setShowDelete(true)} style={{
          width:"100%",padding:"13px 16px",borderRadius:14,background:"transparent",color:C.red,fontSize:13,fontWeight:600,
          fontFamily:"inherit",border:`1px solid ${C.red}55`,cursor:"pointer",display:"flex",alignItems:"center",gap:10,minHeight:44,
        }}>
          <span style={{fontSize:16}}>🗑️</span>Supprimer mon compte et toutes mes données
          <span style={{marginLeft:"auto",color:C.red}}>→</span>
        </button>
        <div style={{fontSize:10.5,color:C.faint,lineHeight:1.5,marginTop:8}}>
          Suppression immédiate et définitive de ton compte et de toutes tes données (journal, habitudes, finances, notes).
          Les copies de sauvegarde techniques sont écrasées sous 30 jours maximum. <a href="/confidentialite" target="_blank" rel="noreferrer" style={{color:C.accent}}>Politique de confidentialité</a>
        </div>

        {showDelete && <DeleteAccountModal email={email} onClose={()=>setShowDelete(false)} />}
      </div>
    </div>
  );
}

// Confirmation de suppression : re-saisie du mot de passe (exigence CNIL / Apple 5.1.1(v)).
function DeleteAccountModal({ email, onClose }) {
  const [pw, setPw]       = useState("");
  const [busy, setBusy]   = useState(false);
  const [err, setErr]     = useState("");
  const [done, setDone]   = useState(false);
  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr("");
    const res = await deleteAccount(email, pw);
    if (res.error) { setErr(res.error); setBusy(false); return; }
    setDone(true);
    setTimeout(()=>{ window.location.replace("/"); }, 2500);
  };
  return (
    <div style={{position:"fixed",inset:0,zIndex:400,background:"rgba(0,0,0,0.65)",display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={done?undefined:onClose}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:400,background:C.surface,border:`1px solid ${C.red}55`,borderRadius:16,padding:24}}>
        {done ? (
          <div style={{textAlign:"center",padding:"12px 0"}}>
            <div style={{fontSize:28,marginBottom:10}}>✓</div>
            <div style={{fontSize:15,fontWeight:700,color:C.text,marginBottom:6}}>Compte supprimé</div>
            <div style={{fontSize:12.5,color:C.muted,lineHeight:1.6}}>Toutes tes données ont été effacées. Les sauvegardes techniques seront écrasées sous 30 jours. Au revoir 👋</div>
          </div>
        ) : (
          <>
            <div style={{fontSize:16,fontWeight:800,color:C.red,marginBottom:8}}>Supprimer définitivement ton compte ?</div>
            <div style={{fontSize:12.5,color:C.muted,lineHeight:1.6,marginBottom:16}}>
              Cette action est <b style={{color:C.text}}>irréversible</b>. Ton compte et l'intégralité de tes données
              (journal bien-être, habitudes, objectifs, finances, notes, bases partagées) seront supprimés immédiatement.
              Pense à <b style={{color:C.text}}>exporter tes données</b> avant si tu veux les conserver.
            </div>
            <form onSubmit={submit} style={{display:"flex",flexDirection:"column",gap:10}}>
              <input
                type="password" placeholder="Confirme ton mot de passe" value={pw} autoFocus
                onChange={e=>setPw(e.target.value)} required
                style={{background:C.bg,border:`1px solid ${C.borderMid}`,borderRadius:8,padding:"10px 14px",color:C.text,fontSize:14,outline:"none",fontFamily:"inherit"}}
              />
              {err && <p style={{color:C.red,fontSize:12,margin:0}}>{err}</p>}
              <div style={{display:"flex",gap:8,marginTop:4}}>
                <button type="submit" disabled={busy||!pw} style={{flex:1,padding:"11px 0",borderRadius:8,border:"none",background:C.red,color:"#fff",fontSize:13,fontWeight:700,fontFamily:"inherit",cursor:busy?"wait":"pointer",opacity:(busy||!pw)?0.6:1}}>
                  {busy?"Suppression…":"Supprimer définitivement"}
                </button>
                <button type="button" onClick={onClose} style={{flex:1,padding:"11px 0",borderRadius:8,border:`1px solid ${C.border}`,background:"transparent",color:C.muted,fontSize:13,fontWeight:600,fontFamily:"inherit",cursor:"pointer"}}>
                  Annuler
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PERSONALISATION MODAL
// ─────────────────────────────────────────────────────────────────────────────
function PersonalisationModal({ onClose, onSave }) {
  const TABS = [
    { id:"domaines",  label:"Domaines" },
    { id:"wpTypes",   label:"Types session" },
    { id:"djTypes",   label:"Journées" },
    { id:"spheres",   label:"Sphères" },
  ];
  const [tab, setTab] = useState("domaines");
  const [domaines, setDomaines] = useState([...WP_CATEGORIES]);
  const [wpTypes,  setWpTypes]  = useState([...WP_TYPES]);
  const [djTypes,  setDjTypes]  = useState([...DJ_TYPES]);
  const [sphereList, setSphereList] = useState(
    Object.entries(SPHERES).map(([k,v])=>({key:k,label:v.label,c:v.c,i:pictoOf(k,v)||""}))
  );
  const [newStr, setNewStr]             = useState("");
  const [newSphLabel, setNewSphLabel]   = useState("");
  const [newSphColor, setNewSphColor]   = useState("#8b5cf6");
  const [newSphIcon, setNewSphIcon]     = useState("");

  const getList = () => tab==="domaines"?domaines:tab==="wpTypes"?wpTypes:djTypes;
  const setList = fn => { if(tab==="domaines")setDomaines(fn); else if(tab==="wpTypes")setWpTypes(fn); else setDjTypes(fn); };

  const addItem = () => { if(!newStr.trim())return; setList(l=>[...l,newStr.trim()]); setNewStr(""); };
  const removeItem = i => setList(l=>l.filter((_,j)=>j!==i));
  const moveItem = (i,d) => setList(l=>{ const n=[...l]; const t=i+d; if(t<0||t>=n.length)return l; [n[i],n[t]]=[n[t],n[i]]; return n; });

  const addSphere = () => {
    if(!newSphLabel.trim())return;
    const base = newSphLabel.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]/g,"_").replace(/_+/g,"_").slice(0,20);
    const key = sphereList.find(s=>s.key===base) ? base+"_"+Date.now().toString(36) : base;
    setSphereList(l=>[...l,{key,label:newSphLabel.trim(),c:newSphColor,i:newSphIcon}]);
    setNewSphLabel(""); setNewSphColor("#8b5cf6"); setNewSphIcon("");
  };

  const save = () => {
    const spheresObj = Object.fromEntries(sphereList.map(s=>[s.key,{label:s.label,c:s.c,...(s.i?{i:s.i}:{})}]));
    onSave({ domaines, wpTypes, djTypes, spheres: spheresObj });
  };

  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.7)",zIndex:500,display:"flex",alignItems:"center",justifyContent:"center",padding:16,backdropFilter:"blur(4px)"}}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.surface,borderRadius:20,width:"100%",maxWidth:480,maxHeight:"calc(85vh * var(--zk))",display:"flex",flexDirection:"column",border:`1px solid ${C.border}`,boxShadow:"0 24px 64px rgba(0,0,0,0.5)"}}>
        {/* Header */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"18px 20px 0"}}>
          <div style={{fontSize:17,fontWeight:700,color:C.text}}>⚙️ Personnalisation</div>
          <button onClick={onClose} style={{background:"none",border:"none",color:C.muted,fontSize:20,cursor:"pointer",lineHeight:1}}>×</button>
        </div>
        {/* Tabs */}
        <div style={{display:"flex",gap:6,padding:"14px 20px 0",overflowX:"auto"}}>
          {TABS.map(t=>(
            <button key={t.id} onClick={()=>{setTab(t.id);setNewStr("");}} style={{
              flexShrink:0,padding:"6px 14px",borderRadius:999,border:`1px solid ${tab===t.id?C.accent:C.border}`,
              background:tab===t.id?C.accentBg:C.surface2,color:tab===t.id?C.accent:C.muted,
              cursor:"pointer",fontSize:12,fontFamily:"inherit",fontWeight:tab===t.id?600:400,
            }}>{t.label}</button>
          ))}
        </div>
        {/* Content */}
        <div style={{flex:1,overflowY:"auto",padding:"16px 20px"}}>
          {tab!=="spheres" ? (
            <div>
              {getList().map((item,i)=>(
                <div key={i} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 0",borderBottom:`1px solid rgba(139,92,246,0.07)`}}>
                  <span style={{flex:1,fontSize:14,color:C.text}}>{item}</span>
                  <button onClick={()=>moveItem(i,-1)} style={{background:"none",border:"none",color:C.muted,cursor:"pointer",opacity:i===0?0.3:1,fontSize:14}}>↑</button>
                  <button onClick={()=>moveItem(i,1)} style={{background:"none",border:"none",color:C.muted,cursor:"pointer",opacity:i===getList().length-1?0.3:1,fontSize:14}}>↓</button>
                  <button onClick={()=>removeItem(i)} style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:16,padding:"0 2px"}}>×</button>
                </div>
              ))}
              <div style={{display:"flex",gap:8,marginTop:10}}>
                <Input value={newStr} onChange={setNewStr} onKeyDown={e=>e.key==="Enter"&&addItem()} placeholder="Ajouter..." />
                <Btn onClick={addItem} variant="ghost">+</Btn>
              </div>
            </div>
          ) : (
            <div>
              {sphereList.map((s,i)=>(
                <div key={s.key} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 0",borderBottom:`1px solid rgba(139,92,246,0.07)`}}>
                  <input type="color" value={s.c} onChange={e=>setSphereList(l=>l.map((x,j)=>j===i?{...x,c:e.target.value}:x))}
                    style={{width:28,height:28,border:"none",borderRadius:6,cursor:"pointer",padding:0,background:"none",flexShrink:0}} />
                  <PictoPicker value={s.i} color={s.c} onChange={v=>setSphereList(l=>l.map((x,j)=>j===i?{...x,i:v}:x))} />
                  <input value={s.label} onChange={e=>setSphereList(l=>l.map((x,j)=>j===i?{...x,label:e.target.value}:x))}
                    style={{flex:1,background:"transparent",border:"none",borderBottom:`1px solid ${C.border}`,color:C.text,fontSize:14,fontFamily:"inherit",outline:"none",padding:"2px 0"}} />
                  <button onClick={()=>setSphereList(l=>l.filter((_,j)=>j!==i))} style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:16,padding:"0 2px"}}>×</button>
                </div>
              ))}
              <div style={{display:"flex",gap:8,marginTop:10,alignItems:"center"}}>
                <input type="color" value={newSphColor} onChange={e=>setNewSphColor(e.target.value)}
                  style={{width:34,height:34,border:"none",borderRadius:8,cursor:"pointer",padding:0,background:"none",flexShrink:0}} />
                <PictoPicker value={newSphIcon} color={newSphColor} onChange={setNewSphIcon} size={34} />
                <Input value={newSphLabel} onChange={setNewSphLabel} onKeyDown={e=>e.key==="Enter"&&addSphere()} placeholder="Nouvelle sphère (ex: 💸 Finance)..." />
                <Btn onClick={addSphere} variant="ghost">+</Btn>
              </div>
              <div style={{fontSize:11,color:C.muted,marginTop:8}}>La clé est auto-générée depuis le nom.</div>
            </div>
          )}
        </div>
        {/* Footer */}
        <div style={{display:"flex",gap:8,justifyContent:"flex-end",padding:"12px 20px 18px",borderTop:`1px solid ${C.border}`}}>
          <Btn onClick={onClose} variant="ghost">Annuler</Btn>
          <Btn onClick={save} variant="accent">Enregistrer</Btn>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// APP ROOT
// ─────────────────────────────────────────────────────────────────────────────
export default function App({ session, signOut }) {
  // /bank-callback = retour de la banque après consentement (cf. BankPanel).
  const [module, setModule]   = useState(()=>window.location.pathname==="/bank-callback"?"finances":(m=>m==="base"?"dashboard":m)(getLS("lp_active_module","dashboard")));
  const [objTab, setObjTab]   = useState("lt");
  const navTo = id => {
    if (typeof id === "string" && id.startsWith("objectifs:")) { setObjTab(id.slice(10)); setModule("objectifs"); return; }
    setModule(id);
  };
  const [logsOpen, setLogsOpen] = useState(false);
  // Toggle Vue PC/Mobile retiré de la sidebar : on force "pc" (le vrai mobile
  // passe par la largeur d'écran), sinon un "mobile" stocké bloquerait le canvas 390px.
  const [viewMode, setViewMode] = useState("pc");
  const [syncStatus, setSyncStatus] = useState(null);
  const [wrModal, setWrModal] = useState(null);
  const [showSessionChoice, setShowSessionChoice] = useState(false);
  const [showSessionLive, setShowSessionLive] = useState(false);
  const [showSessionLog, setShowSessionLog] = useState(false);
  const [sessionName, setSessionName] = useState("");   // nom pré-rempli (tâche qui compte)
  const [activeSession, setActiveSession] = useState(() => {
    try { const raw=localStorage.getItem(LS_SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
  });
  const [stopModal, setStopModal] = useState(null); // { elapsed }
  const [showPerso, setShowPerso] = useState(false);
  const [persoKey, setPersoKey]   = useState(0);
  const touchRef = useRef(null);
  const mobile = viewMode === "mobile" && window.innerWidth >= 600;

  const handleSavePerso = (p) => {
    setLS("lp_personalization", p);
    applyPerso(p);
    WP_CATEGORIES = p.domaines;
    WP_DOMAINES   = p.domaines;
    WP_TYPES      = p.wpTypes;
    DJ_TYPES      = p.djTypes;
    SPHERES       = p.spheres;
    setPersoKey(k => k + 1);
    setShowPerso(false);
  };

  useEffect(() => { setLS("lp_active_module", module); }, [module]);

  useEffect(() => {
    setSyncContext(session?.user?.id ?? null, setSyncStatus);
  }, [session]);

  // Relève des tâches ajoutées via l'API (assistant IA) : au chargement, au
  // retour sur l'onglet et toutes les 60 s tant que l'app est ouverte.
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return;
    const pull = () => { pullApiOps(ops => applyApiOpsToStore(ops, userId)).catch(() => {}); };
    // Laisse le temps à la re-synchro du retour d'onglet (AuthGate) de démarrer :
    // pullApiOps attend ensuite qu'elle soit terminée.
    const onBack = () => { if (document.visibilityState === "visible") setTimeout(pull, 300); };
    pull();
    const timer = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 60_000);
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [session?.user?.id]);

  const handleSessionStart = (s) => {
    localStorage.setItem(LS_SESSION_KEY, JSON.stringify(s));
    setActiveSession(s);
  };
  const handleSessionPause = useCallback(() => {
    const raw = localStorage.getItem(LS_SESSION_KEY);
    if (!raw) return;
    try {
      const s = JSON.parse(raw);
      if (s.pausedAt) return;
      const updated = { ...s, pausedAt: Date.now() };
      localStorage.setItem(LS_SESSION_KEY, JSON.stringify(updated));
      setActiveSession(updated);
    } catch {}
  }, []);
  const handleSessionResume = useCallback(() => {
    const raw = localStorage.getItem(LS_SESSION_KEY);
    if (!raw) return;
    try {
      const s = JSON.parse(raw);
      if (!s.pausedAt) return;
      const updated = { ...s, totalPausedMs: (s.totalPausedMs||0) + (Date.now() - s.pausedAt), pausedAt: null };
      localStorage.setItem(LS_SESSION_KEY, JSON.stringify(updated));
      setActiveSession(updated);
    } catch {}
  }, []);
  const handleSessionStop = useCallback((elapsed) => {
    setStopModal({ elapsed: elapsed ?? 0 });
  }, []);
  const handleConfirmStop = useCallback(({ type, efficience }) => {
    const raw = localStorage.getItem(LS_SESSION_KEY);
    if (raw) {
      try {
        const { name, category, startTime, pausedAt, totalPausedMs=0 } = JSON.parse(raw);
        const effectiveEnd = pausedAt || Date.now();
        const durationMinutes = Math.round((effectiveEnd - startTime - totalPausedMs) / 60000) || 1;
        const sessions = getLS("lp_workperf", []);
        setLS("lp_workperf", [...sessions, {id:uid(),tache:name,date:todayStr(),temps:durationMinutes,type,domaine:category,efficience,startTime:new Date(startTime).toISOString(),endTime:new Date(effectiveEnd).toISOString()}]);
      } catch {}
    }
    localStorage.removeItem(LS_SESSION_KEY);
    setActiveSession(null);
    setStopModal(null);
  }, []);

  const setView = v => { setViewMode(v); setLS("lp_view_mode", v); };

  const onTouchStart = e => {
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = e => {
    if (!touchRef.current) return;
    const dx = e.changedTouches[0].clientX - touchRef.current.x;
    const dy = e.changedTouches[0].clientY - touchRef.current.y;
    touchRef.current = null;
    if (module === "dashboard" && !logsOpen && Math.abs(dx) > Math.abs(dy) && dx < -70) setLogsOpen(true);
  };


  const inner = (
    <div
      style={{ minHeight:"calc(100vh * var(--zk))", background:C.bg, color:C.text, fontFamily:"var(--font-body)", position:"relative", overflowX:"hidden" }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div key={`${module}-${persoKey}`} className="fade-in">
        {module === "dashboard" && <Dashboard
          onNavigate={navTo}
          onOpenMenu={()=>setLogsOpen(true)}
          activeSession={activeSession}
          onStartLive={n=>{setSessionName(n);setShowSessionLive(true);}}
          onLogSession={n=>{setSessionName(n);setShowSessionLog(true);}}
          onPauseSession={handleSessionPause}
          onResumeSession={handleSessionResume}
          onStopSession={handleSessionStop}
        />}
        {module === "objectifs" && <ObjectifsModule initialTab={objTab} />}
        {module === "habitudes" && <HabitudesModule />}
        {module === "workperf"  && <WorkPerfModule activeSession={activeSession} onSessionStart={handleSessionStart} onSessionStop={handleSessionStop} />}
        {module === "daily"     && <DailyPaperModule onNav={navTo} />}
        {module === "todo"      && <TodoModule />}
        {module === "finances"  && <FinancesModule userId={session?.user?.id ?? null} />}
        {/* Home tient en une page : le footer y ajouterait un scroll.
            Il reste présent sur tous les autres modules. */}
        {module !== "dashboard" && <LegalFooter />}
      </div>
      {/* Bouton « Le Poste » — accessible depuis toutes les pages */}
      {!logsOpen && module !== "dashboard" && (
        <button onClick={()=>setLogsOpen(true)} title="Le Poste" aria-label="Ouvrir Le Poste" className="poste-fab" style={{
          position:"fixed", top:"calc(env(safe-area-inset-top) + 6px)", right:8, zIndex:45,
          width:44, height:44, borderRadius:"50%", padding:0, fontFamily:"inherit",
          background:"rgba(13,13,26,0.72)", backdropFilter:"blur(12px)",
          border:`1px solid ${C.borderMid}`, boxShadow:"0 4px 16px rgba(0,0,0,0.35)",
          display:"flex", alignItems:"center", justifyContent:"center",
          cursor:"pointer", fontSize:15, color:C.accent, userSelect:"none",
        }}>◉</button>
      )}
      <ActiveSessionWidget session={module === "dashboard" ? null : activeSession} onStop={handleSessionStop} onPause={handleSessionPause} onResume={handleSessionResume} />
      {stopModal && <LiveStopModal session={activeSession} elapsed={stopModal.elapsed} onConfirm={handleConfirmStop} onCancel={()=>setStopModal(null)} />}
      <BottomNav current={module} onNav={setModule} mobile={mobile} onPerso={()=>setShowPerso(true)} />
      {showPerso && <PersonalisationModal onClose={()=>setShowPerso(false)} onSave={handleSavePerso} />}
      {/* Logs slide-over panel */}
      <div style={{ position:"fixed", inset:0, zIndex:200, pointerEvents:logsOpen?"all":"none" }}>
        <div onClick={()=>setLogsOpen(false)} style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)", opacity:logsOpen?1:0, transition:"opacity 0.25s ease" }} />
        <div
          onTouchStart={e=>{ touchRef.current={ x:e.touches[0].clientX, y:e.touches[0].clientY }; e.stopPropagation(); }}
          onTouchEnd={e=>{
            if(!touchRef.current) return;
            const dx=e.changedTouches[0].clientX-touchRef.current.x;
            const dy=e.changedTouches[0].clientY-touchRef.current.y;
            touchRef.current=null;
            if(Math.abs(dx)>Math.abs(dy)&&dx>70) setLogsOpen(false);
            e.stopPropagation();
          }}
          style={{ position:"absolute", top:0, right:0, bottom:0, width:"92%", maxWidth:500, background:"#0B0714", transform:logsOpen?"translateX(0)":"translateX(100%)", transition:"transform 0.3s cubic-bezier(0.4,0,0.2,1)", overflowY:"auto" }}
        >
          <LogsModule onBack={()=>setLogsOpen(false)} email={session?.user?.email} userId={session?.user?.id} onNavModule={id=>{setLogsOpen(false);navTo(id);}} onSignOut={signOut} onOpenWeeklyReview={setWrModal} onPerso={()=>{setLogsOpen(false);setShowPerso(true);}} />
        </div>
      </div>
      {/* Weekly Review modal — rendered at root so it covers everything */}
      {wrModal && (
        <WeeklyReviewModal
          wkStart={wrModal.wkStart}
          onClose={()=>setWrModal(null)}
          onSaved={wrModal.onSaved}
        />
      )}
      {showSessionChoice && (
        <SessionChoiceModal
          onClose={()=>setShowSessionChoice(false)}
          onLive={()=>{setShowSessionChoice(false);setShowSessionLive(true);}}
          onLog={()=>{setShowSessionChoice(false);setShowSessionLog(true);}}
        />
      )}
      {showSessionLive && (
        <LiveStartForm
          initialName={sessionName}
          onClose={()=>setShowSessionLive(false)}
          onLaunch={(name,cat)=>{handleSessionStart({name,category:cat,startTime:Date.now()});setShowSessionLive(false);}}
        />
      )}
      {showSessionLog && <SessionLogForm initialName={sessionName} onClose={()=>setShowSessionLog(false)} />}
    </div>
  );

  if (mobile) {
    return (
      <div style={{ minHeight:"calc(100vh * var(--zk))", background:"#06060f", display:"flex", justifyContent:"center", alignItems:"flex-start" }}>
        <div style={{ width:390, minHeight:"calc(100vh * var(--zk))", overflowX:"hidden", boxShadow:"0 0 0 1px rgba(139,92,246,0.2), 0 24px 80px rgba(0,0,0,0.8)" }}>
          {inner}
        </div>
      </div>
    );
  }
  return inner;
}
