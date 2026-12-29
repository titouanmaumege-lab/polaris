// Review annuelle en plein écran : l'année passée (faits, objectifs, domaines),
// puis l'année suivante, en un seul chemin : qui je deviens, ce que je change et par quel moyen,
// objectifs de l'année, plan du 1er trimestre. Projets en annexe.
// Stockée comme les autres reviews dans lp_monthly_reviews (level "annuel").
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { LEVELS, isObjAchieved } from "../../ui/tokens";
import { getLS, setLS } from "../../utils/storage";
import { uid } from "../../utils/id";
import { todayStr, computeCloture } from "../../utils/date";
import { krPct, krsProgress } from "../../utils/math";
import { habitValidated, habitsPctByHabit } from "../../utils/reviewStats";
import { daysOf, findReview, goalKey, goalsOfPeriod, periodLabel, periodeOf } from "../../utils/periodReview";
import "./yearReview.css";

const DOMAINES = ["Business", "USAL et prépa", "Sport et physique", "Argent", "Relations", "Énergie et habitudes"];
const QUAND = ["", "T1", "T2", "T3", "T4", "Toute l'année"];
const MAX_ANNUEL = 3;

// La page complète a son propre enregistrement ("annuel-page") : une ancienne version de
// l'app réécrit l'enregistrement "annuel" sans connaître ces champs, et les effacerait.
const PAGE = "annuel-page";
const lireReview = (all, year) => ({ ...(findReview(all, "annuel", year) || {}), ...(findReview(all, PAGE, year) || {}) });

const progressOf = o => (o.archived && o.clotureProgress != null) ? o.clotureProgress : krsProgress(o.krs || []);
// Un objectif est validé à partir de 70 % de moyenne sur ses résultats chiffrés.
const SEUIL = 70;
const moyenne = o => o.krs?.length ? Math.round(o.krs.reduce((t, k) => t + krPct(k), 0) / o.krs.length) : null;
// Marqué « Atteint » alors que ses chiffres ne le montrent pas.
const aVerifier = o => isObjAchieved(o.statut) && moyenne(o) != null && moyenne(o) < SEUIL;
// Le choix fait à la main passe avant ; sinon ce sont les chiffres. null = à trancher.
const verdictDe = o => o.valide ?? (moyenne(o) == null || aVerifier(o) ? null : moyenne(o) >= SEUIL);
const verdictAuto = o => {
  if (isObjAchieved(o.statut)) return o.krs.length ? null : true;
  return o.statut === "Échoué" || o.statut === "Abandonné" ? false : null;
};

// Une année peut être coupée en deux : les objectifs annuels de la 2e partie portent « P2 »
// dans leur titre. Les autres objectifs suivent leur parent, sinon leur date. 0 = pas de coupure.
const partieDe = (goals, year, o, level, key) => {
  const annuels = (goals.annuel || []).filter(a => goalKey(a, "annuel") === year);
  const estP2 = a => /\bP2\b/.test(a.titre || "");
  if (!annuels.some(estP2)) return 0;
  const tous = [...annuels, ...(goals.trimestriel || []), ...(goals.mensuel || [])];
  let x = o;
  for (let i = 0; x && i < 4; i++) {
    if (annuels.includes(x)) return estP2(x) ? 2 : 1;
    const parent = x.parentId;
    x = tous.find(t => t.id === parent);
  }
  return (level === "mensuel" ? Number(key.slice(5)) >= 7 : Number(key.slice(6)) >= 3) ? 2 : 1;
};

// Copie d'un objectif Polaris gardée dans la review.
const copie = o => ({
  id: o.id, titre: o.titre, statut: o.statut, progress: progressOf(o), parentId: o.parentId, spaces: o.spaces || [],
  krs: (o.krs || []).map(k => ({ id: k.id, nom: k.nom || "", depart: k.depart ?? 0, actuelle: k.actuelle ?? k.depart ?? null, cible: k.cible ?? null })),
});

// Tous les objectifs de l'année (année, trimestres, mois), avec leur verdict.
function yearGoals(goals, year, review) {
  const reviews = getLS("lp_monthly_reviews", []);
  const saved = [
    ...(review?.objs || []).map(o => ({ level: "annuel", periodKey: year, ...o })),
    ...(review?.bilan || []),
  ];
  const live = ["annuel", "trimestriel", "mensuel"].flatMap(level => (goals[level] || [])
    .map(o => ({ o, key: goalKey(o, level) }))
    .filter(x => x.key?.slice(0, 4) === year)
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ o, key }) => {
      const base = { level, periodKey: key, ...copie(o) };
      const old = saved.find(s => s.id === o.id) || (findReview(reviews, level, key)?.objs || []).find(s => s.id === o.id);
      return { ...base, pilier: saved.find(s => s.id === o.id)?.pilier, partie: saved.find(s => s.id === o.id)?.partie ?? partieDe(goals, year, o, level, key), valide: old?.valide ?? verdictAuto(base), pourquoi: old?.pourquoi || "" };
    }));
  const ids = new Set(live.map(o => o.id));
  return [...live, ...saved.filter(o => !ids.has(o.id))];
}

// Range chaque trimestre et chaque mois sous un gros objectif de l'année :
// choix fait dans la review, sinon parent dans Goals, sinon même sphère. "" = à rattacher.
function rangerParPilier(objs) {
  const piliers = objs.filter(o => o.level === "annuel");
  const estPilier = id => piliers.some(p => p.id === id);
  const parLien = o => {
    if (estPilier(o.pilier)) return o.pilier;
    let x = o;
    for (let i = 0; x && i < 4; i++) { if (estPilier(x.id)) return x.id; const id = x.parentId; x = objs.find(t => t.id === id); }
    return "";
  };
  const meme = (a, b) => a.split(" ")[0] === b.split(" ")[0]; // "Sport" et "Sport & Santé"
  const parSphere = o => {
    const sp = o.spaces?.[0];
    return (sp && objs.map(x => (x.spaces || []).slice(0, 1).some(y => meme(y, sp)) ? parLien(x) : "").find(Boolean)) || "";
  };
  return new Map(objs.map(o => [o.id, parLien(o) || parSphere(o)]));
}

const CHANGER = [["supprimer", "Je supprime", "ko"], ["ajuster", "J'ajuste", "wait"], ["creer", "Je crée", "ok"]];

const lignes = t => (t || "").split("\n").map(l => l.replace(/^[•\-\s]+/, "").trim()).filter(Boolean);

const Croix = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

function Zone({ label, tone, value, onChange, ph, rows = 3 }) {
  return (
    <label className="yr-zone">
      {label && <span className={`yr-label ${tone || ""}`}>{label}</span>}
      <textarea rows={rows} style={{ minHeight: `calc(${rows} * 1.5em + 24px)` }} value={value || ""} placeholder={ph} onChange={e => onChange(e.target.value)} />
    </label>
  );
}

export default function YearReview({ year, onClose, onSaved, onGoals }) {
  const next = `${Number(year) + 1}`;
  const today = todayStr();
  const [goals, setGoals] = useState(() => getLS("lp_goals", {}));
  const [d, setD] = useState(() => {
    const all = getLS("lp_monthly_reviews", []);
    const r = lireReview(all, year);
    const avant = findReview(all, "annuel", `${Number(year) - 1}`);
    // L'ancien tri (3 textes) devient des lignes « quoi / moyen d'action ».
    const actions = CHANGER.flatMap(([type]) => lignes(r.tri?.[type]).map(quoi => ({ id: uid(), type, quoi, moyen: "", obj: "" })));
    return {
      rappel: r.rappel?.text ? r.rappel : { text: avant?.change || "", fait: "" },
      vrac: "", chapitres: [], win: "", loss: "", tri: {}, align: {}, change: "",
      domaines: {}, identite: {}, projets: [], liste: [], actions, plan: [], etape: {},
      ...Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== "rappel" && v != null)),
      objectifs: yearGoals(getLS("lp_goals", {}), year, r),
    };
  });
  const [step, setStep] = useState(0);
  const [pilier, setPilier] = useState(null);
  const [saved, setSaved] = useState(true);
  const mainRef = useRef(null);

  // ── Enregistrement automatique ────────────────────────────────────────────
  const dirty = useRef(false);
  const dRef = useRef(d);
  dRef.current = d;
  const set = p => { dirty.current = true; setSaved(false); setD(x => ({ ...x, ...(typeof p === "function" ? p(x) : p) })); };
  const persist = useRef(() => {
    if (!dirty.current) return;
    const { objectifs, ...rest } = dRef.current;
    const all = getLS("lp_monthly_reviews", []);
    const prev = findReview(all, "annuel", year), prevPage = findReview(all, PAGE, year);
    const now = new Date().toISOString();
    // L'essentiel (étoile) est la phrase reposée à la review suivante.
    const star = rest.actions.find(a => a.star && a.quoi.trim());
    if (star) rest.change = [star.quoi, star.moyen].filter(t => t?.trim()).join(" → ");
    const base = {
      periodKey: year, createdAt: prev?.createdAt || now, updatedAt: now,
      objs: objectifs.filter(o => o.level === "annuel"),
      rappel: rest.rappel, win: rest.win, loss: rest.loss, align: rest.align, change: rest.change,
    };
    const page = { ...rest, ...base, bilan: objectifs.filter(o => o.level !== "annuel"), id: prevPage?.id || uid(), level: PAGE };
    const court = { ...(prev || {}), ...base, objs: base.objs.map(o => ({ ...o, valide: verdictDe(o) })), id: prev?.id || uid(), level: "annuel" };
    setLS("lp_monthly_reviews", [...all.filter(r => r !== prev && r !== prevPage), court, page]);
    dirty.current = false;
  });
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => { persist.current(); setSaved(true); onSavedRef.current?.(); }, 400);
    return () => clearTimeout(t);
  }, [d]);
  useEffect(() => {
    const flush = () => persist.current();
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      document.body.style.overflow = overflow;
      flush();
    };
  }, []);

  // ── Listes modifiables ────────────────────────────────────────────────────
  const add = (key, item) => set(x => ({ [key]: [...x[key], { id: uid(), ...item }] }));
  const edit = (key, id, p) => set(x => ({ [key]: x[key].map(i => i.id === id ? { ...i, ...p } : i) }));
  const del = (key, item) => {
    const rempli = Object.entries(item).some(([k, v]) => k !== "id" && typeof v === "string" && v.trim());
    if (!rempli || window.confirm("Supprimer cette ligne ?")) set(x => ({ [key]: x[key].filter(i => i.id !== item.id) }));
  };
  const sub = (key, k, v) => set(x => ({ [key]: { ...x[key], [k]: v } }));
  const setDom = (nom, p) => set(x => ({ domaines: { ...x.domaines, [nom]: { ...(x.domaines[nom] || {}), ...p } } }));
  const suppr = (key, item, label) => <button className="yr-x" aria-label={label} onClick={() => del(key, item)}><Croix /></button>;
  const plus = (label, onClick) => <button className="yr-plus" onClick={onClick}>{label}</button>;

  // ── Objectifs de l'année suivante (vrais objectifs Polaris) ───────────────
  const saveGoals = fn => {
    const g = fn(getLS("lp_goals", {}));
    setLS("lp_goals", g); setGoals(g); onGoals?.(g);
  };
  const patchGoal = (level, id, p) => saveGoals(g => ({ ...g, [level]: (g[level] || []).map(o => o.id === id ? { ...o, ...p(o) } : o) }));
  const addGoal = (level, key, titre, id = uid(), parentId) => {
    const periode = periodeOf(level, key);
    saveGoals(g => ({ ...g, [level]: [...(g[level] || []), { id, titre, statut: "Ça arrive", spaces: [], krs: [], periode, dateCloture: computeCloture(periode), ...(parentId ? { parentId } : {}) }] }));
  };

  const supprGoal = (level, o) => {
    if (window.confirm(`Supprimer « ${o.titre} » ? Il disparaît aussi de Goals.`)) saveGoals(g => ({ ...g, [level]: (g[level] || []).filter(x => x.id !== o.id) }));
  };

  // Objectifs de l'année passée : la modification part dans Goals ET dans la copie de la review.
  const majObj = (o, p, verdict = {}) => {
    const vivant = (getLS("lp_goals", {})[o.level] || []).find(x => x.id === o.id) || o;
    const n = { ...vivant, ...p(vivant) };
    if (n.archived && n.clotureProgress != null) n.clotureProgress = krsProgress(n.krs || []) ?? n.clotureProgress;
    patchGoal(o.level, o.id, () => n);
    set(x => ({ objectifs: x.objectifs.map(y => y.id === o.id ? { ...y, ...copie(n), ...verdict } : y) }));
  };
  // Changer un chiffre remet le verdict d'accord avec les chiffres, ici et dans Goals.
  const chiffrer = (o, fn) => majObj(o, x => {
    const krs = fn(x.krs || []), avant = moyenne(x) >= SEUIL, apres = moyenne({ krs }) >= SEUIL;
    return { krs, ...(apres ? { statut: "Atteint" } : avant && isObjAchieved(x.statut) ? { statut: "En cours" } : {}) };
  }, { valide: null });
  const trancher = (o, v) => {
    const valide = o.valide === v ? null : v;
    majObj(o, () => ({ statut: valide ?? moyenne(o) >= SEUIL ? "Atteint" : valide === false ? "Échoué" : "En cours" }), { valide });
  };
  const ajouterObj = (key, titre, pil) => {
    const id = uid(), level = key.includes("Q") ? "trimestriel" : "mensuel", parentId = parentDe(pil, level, key);
    addGoal(level, key, titre, id, parentId);
    set(x => ({ objectifs: [...x.objectifs, { level, periodKey: key, partie: x.objectifs.some(o => o.partie) ? 2 : 0, id, titre, pilier: pil, parentId, spaces: [], statut: "Ça arrive", progress: null, krs: [], valide: null, pourquoi: "" }] }));
  };
  // Dans Goals, un trimestre a pour parent l'année, et un mois le trimestre du même gros objectif.
  const parentDe = (pil, level, key) => level === "trimestriel" ? pil
    : objs.find(o => o.level === "trimestriel" && range.get(o.id) === pil && Number(o.periodKey.slice(6)) === Math.ceil(Number(key.slice(5)) / 3))?.id;
  const rattacher = (o, pil) => majObj(o, x => ({ parentId: parentDe(pil, o.level, o.periodKey) || x.parentId }), { pilier: pil });
  const supprObj = o => {
    if (!window.confirm(`Supprimer « ${o.titre} » ? Il disparaît aussi de Goals.`)) return;
    saveGoals(g => ({ ...g, [o.level]: (g[o.level] || []).filter(x => x.id !== o.id) }));
    set(x => ({ objectifs: x.objectifs.filter(y => y.id !== o.id) }));
  };

  // ── Chiffres ──────────────────────────────────────────────────────────────
  // Année coupée en deux : seule la 2e partie est affichée (la 1re reste enregistrée).
  const objs = d.objectifs.filter(o => o.partie !== 1);
  const range = rangerParPilier(objs);
  const reste = objs.filter(o => verdictDe(o) == null);
  const setObj = (id, p) => set(x => ({ objectifs: x.objectifs.map(o => o.id === id ? { ...o, ...p } : o) }));
  const [stats] = useState(() => {
    const jours = daysOf("annuel", year, today);
    // Chaque habitude est comptée depuis son premier jour validé, pas depuis le 1er janvier.
    const habits = getLS("lp_habits", []).filter(h => !h.archived).flatMap(h => {
      const debut = jours.find(j => habitValidated(h, j));
      if (!debut) return [];
      const suivis = jours.filter(j => j >= debut);
      return habitsPctByHabit([h], suivis).map(x => ({ ...x, debut, total: suivis.length, faits: suivis.filter(j => habitValidated(h, j)).length }));
    }).sort((a, b) => b.pct - a.pct);
    return { habits };
  });

  const choix = (label, on, tone, onClick) => <button className={`yr-choix ${on ? `on ${tone}` : ""}`} aria-pressed={on} onClick={onClick}>{label}</button>;
  const nomPeriode = o => o.level === "annuel" ? `Année ${year}` : periodLabel(o.level, o.periodKey);
  const rang = o => o.level === "trimestriel" ? Number(o.periodKey.slice(6)) * 100 : Math.ceil(Number(o.periodKey.slice(5)) / 3) * 100 + Number(o.periodKey.slice(5));
  const etapesDe = id => objs.filter(o => o.level !== "annuel" && range.get(o.id) === id).sort((a, b) => rang(a) - rang(b));
  const blocs = [
    ...objs.filter(o => o.level === "annuel").map(o => ({ id: o.id, annee: o, nom: o.titre, etapes: etapesDe(o.id) })),
    { id: "", nom: "À rattacher", etapes: etapesDe("") },
  ].filter(b => b.annee || b.etapes.length).map(b => ({ ...b, reste: [b.annee, ...b.etapes].filter(o => o && verdictDe(o) == null).length, faits: b.etapes.filter(o => verdictDe(o)).length }));
  const actif = blocs.find(b => b.id === pilier) || blocs[0];
  const moisDeb = objs.some(o => o.partie) ? 7 : 1;
  const PERIODES = [1, 2, 3, 4].filter(q => q * 3 >= moisDeb).flatMap(q => [`${year}-Q${q}`, ...[2, 1, 0].map(m => `${year}-${String(q * 3 - m).padStart(2, "0")}`)]);
  const nomCle = k => periodLabel(k.includes("Q") ? "trimestriel" : "mensuel", k);

  const ton = o => ({ true: "ok", false: "ko" })[verdictDe(o)] || "";
  const verdict = o => {
    const v = verdictDe(o), m = moyenne(o);
    return (
      <>
        {m != null && <p className={`yr-moy ${ton(o)}`}><b>{m}%</b><span>{v == null ? "à trancher" : v ? "Validé" : "Pas validé"}<small>{o.valide != null && o.valide !== m >= SEUIL ? "choisi par toi" : `validé dès ${SEUIL} % de moyenne`}</small></span></p>}
        <div className="yr-choices">
          {choix("✓ Fait", v === true, "ok", () => trancher(o, true))}
          {choix("✕ Pas fait", v === false, "ko", () => trancher(o, false))}
        </div>
        {o.valide == null && aVerifier(o) && <p className="yr-alerte">Marqué « Atteint », mais tes chiffres disent {m}%. Corrige-les ou tranche.</p>}
        <Zone label={v === true ? "Ce qui a fait que ça a marché" : v === false ? "La vraie raison" : "Pourquoi"} rows={2} value={o.pourquoi} onChange={t => setObj(o.id, { pourquoi: t })} />
      </>
    );
  };
  const tableObj = o => <TableKrs krs={o.krs || []} onChange={fn => chiffrer(o, fn)} />;

  const carteObjectif = o => (
    <article key={o.id} className={`yr-card yr-obj ${o.level} ${ton(o)}`}>
      <div className="yr-pile">
        <span className="yr-part-nom">{nomPeriode(o)}</span>
        <div className="yr-row"><Champ className="yr-titre" value={o.titre} label="Objectif" onChange={titre => majObj(o, () => ({ titre }))} /><button className="yr-x" aria-label="Supprimer l'objectif" onClick={() => supprObj(o)}><Croix /></button></div>
        {verdict(o)}
      </div>
      <div className="yr-pile">
        {tableObj(o)}
        <label className="yr-ratt"><span>Fait partie de</span><select value={range.get(o.id)} onChange={e => rattacher(o, e.target.value)}>{!range.get(o.id) && <option value="">À choisir</option>}{blocs.filter(b => b.annee).map(b => <option key={b.id} value={b.id}>{b.nom}</option>)}</select></label>
      </div>
    </article>
  );
  const nextAnnuel = goalsOfPeriod(goals, "annuel", next).filter(o => !o.archived);
  const lt = (goals.lt || []).filter(o => !o.archived);
  const T1 = `${next}-Q1`;
  const t1 = goalsOfPeriod(goals, "trimestriel", T1).filter(o => !o.archived);
  const estAnnuel = id => nextAnnuel.some(o => o.id === id);

  const carteNext = (level, o) => (
    <div key={o.id} className="yr-pile">
      <div className="yr-row"><Champ className="yr-titre" value={o.titre} label="Objectif" onChange={titre => patchGoal(level, o.id, () => ({ titre }))} /><button className="yr-x" aria-label="Supprimer l'objectif" onClick={() => supprGoal(level, o)}><Croix /></button></div>
      <TableKrs krs={o.krs || []} onChange={fn => patchGoal(level, o.id, x => ({ krs: fn(x.krs || []) }))} />
    </div>
  );

  // Une proposition reste signalée tant qu'elle n'est ni gardée ni réécrite.
  const proposition = (key, x) => x.prop && <button className="yr-prop" onClick={() => edit(key, x.id, { prop: false })}>Proposition <b>Je garde</b></button>;

  const ligneChange = a => (
    <div key={a.id} className={`yr-chg ${a.star ? "star" : ""}`}>
      <button className="yr-star" aria-pressed={!!a.star} aria-label="Mon essentiel" title="Mon essentiel" onClick={() => set(x => ({ actions: x.actions.map(y => ({ ...y, star: y.id === a.id && !a.star })) }))}>{a.star ? "★" : "☆"}</button>
      <textarea rows={1} value={a.quoi} aria-label="Quoi" onChange={e => edit("actions", a.id, { quoi: e.target.value })} />
      <div>
        <textarea rows={1} className={a.moyen?.trim() ? "" : "vide"} value={a.moyen || ""} aria-label="Par quel moyen d'action" placeholder="Comment, concrètement ? Quand, où, combien ?" onChange={e => edit("actions", a.id, { moyen: e.target.value, prop: false })} />
        {proposition("actions", a)}
      </div>
      <select value={estAnnuel(a.obj) ? a.obj : ""} aria-label="Sert à" onChange={e => edit("actions", a.id, { obj: e.target.value })}><option value="">Tous mes objectifs</option>{nextAnnuel.map(o => <option key={o.id} value={o.id}>{o.titre}</option>)}</select>
      {suppr("actions", a, "Supprimer la ligne")}
    </div>
  );

  // Une action sert un objectif de l'année, tous à la fois (COMMUN), ou aucun.
  const COMMUN = "commun", communs = nextAnnuel.length > 1;
  const cible = p => estAnnuel(p.obj) || (communs && p.obj === COMMUN) ? p.obj : "";
  // Actions du trimestre pour un objectif : le rythme de la semaine, puis mois par mois.
  const colonne = (obj, quand, nom) => (
    <section key={quand} className={quand === "semaine" ? "yr-semaine" : ""}>
      <h4>{nom}</h4>
      <div className="yr-actions">
        {d.plan.filter(p => p.quand === quand && cible(p) === obj).map(p => (
          <div key={p.id} className={`yr-act ${p.fait ? "fait" : ""}`}>
            {quand === "semaine" ? <span aria-hidden="true">↻</span> : <button className="yr-coche" aria-pressed={!!p.fait} aria-label="Fait" onClick={() => edit("plan", p.id, { fait: !p.fait })}>{p.fait ? "✓" : ""}</button>}
            <div><textarea rows={1} value={p.texte} aria-label={`Action, ${nom}`} onChange={e => edit("plan", p.id, { texte: e.target.value, prop: false })} />{proposition("plan", p)}</div>
            {suppr("plan", p, "Supprimer l'action")}
          </div>
        ))}
      </div>
      <Ajout lien="+ Une action" ph="Ce que je fais" onAdd={texte => add("plan", { obj, quand, texte, fait: false })} />
    </section>
  );
  const blocT1 = (id, nom, objectifs) => (
    <article key={id || "autres"} className="yr-card yr-t1">
      <h3>{nom}</h3>
      <div className="yr-pile">
        <span className="yr-label">Ce que je dois avoir atteint fin mars</span>
        {objectifs.map(o => carteNext("trimestriel", o))}
        {t1.length < 6 && <Ajout lien="+ Un objectif T1" ph="Ce que je dois avoir atteint" onAdd={t => addGoal("trimestriel", T1, t, uid(), id || undefined)} />}
      </div>
      <div className="yr-pile">
        <span className="yr-label">Ce que je fais pour y arriver</span>
        <div className="yr-mois">{[["semaine", "Chaque semaine"], ["1", "Janvier"], ["2", "Février"], ["3", "Mars"]].map(([q, n]) => colonne(id, q, n))}</div>
      </div>
    </article>
  );
  const pasAlignes = DOMAINES.filter(n => d.domaines[n]?.aligne === false);
  const sansMoyen = d.actions.filter(a => a.quoi.trim() && !a.moyen?.trim()).length;

  // Un projet se commence l'année prochaine ou attend en « someday maybe ». Un trimestre déjà choisi vaut « l'année prochaine ».
  const debutDe = p => p.debut || (p.quand ? "annee" : "");
  const carteProjet = p => {
    const debut = debutDe(p), choisir = v => edit("projets", p.id, { debut: v });
    return (
      <section key={p.id} className={`yr-card yr-projet ${debut === "someday" ? "someday" : ""}`}>
        <div className="yr-pile">
          <div className="yr-row"><input className="yr-titre" value={p.nom || ""} placeholder="Nom du projet" aria-label="Nom du projet" onChange={e => edit("projets", p.id, { nom: e.target.value })} />{suppr("projets", p, "Supprimer le projet")}</div>
          <div className="yr-choices">{choix(`Je commence en ${next}`, debut === "annee", "ok", () => choisir("annee"))}{choix("Someday maybe", debut === "someday", "wait", () => choisir("someday"))}</div>
          {debut !== "someday" && <select value={p.quand || ""} aria-label="Quand" onChange={e => edit("projets", p.id, { quand: e.target.value, debut: debut || "annee" })}>{QUAND.map(q => <option key={q} value={q}>{q || "Quand"}</option>)}</select>}
        </div>
        {debut !== "someday" && <>
          <Zone label="Il est fini quand…" rows={3} value={p.resultat} onChange={v => edit("projets", p.id, { resultat: v })} />
          <Zone label="Premier pas" rows={3} value={p.pas} onChange={v => edit("projets", p.id, { pas: v })} />
        </>}
      </section>
    );
  };

  // ── Chapitres ─────────────────────────────────────────────────────────────
  const CHAPITRES = [
    { part: year, nom: "Mon année", titre: "Mon année, période par période", aide: "Ce que tu as vécu, ce que tu en gardes.", fait: d.chapitres.length > 0, body: () => (
      <>
        <div className="yr-periodes">
          {d.chapitres.map((c, i) => (
            <section key={c.id} className="yr-card">
              <span className="yr-part-nom">{i === 0 ? "1re" : `${i + 1}e`} période</span>
              <div className="yr-row"><input className="yr-titre" value={c.titre || ""} placeholder="Nom de la période" aria-label="Nom de la période" onChange={e => edit("chapitres", c.id, { titre: e.target.value })} />{suppr("chapitres", c, "Supprimer la période")}</div>
              <Zone label="Victoires" tone="ok" rows={4} value={c.win} onChange={v => edit("chapitres", c.id, { win: v })} />
              <Zone label="Galères" tone="ko" rows={4} value={c.loss} onChange={v => edit("chapitres", c.id, { loss: v })} />
              <Zone label="Ce que j'en retiens" rows={3} value={c.lecon} onChange={v => edit("chapitres", c.id, { lecon: v })} />
            </section>
          ))}
        </div>
        {plus("+ Une période", () => add("chapitres", { titre: "", win: "", loss: "", lecon: "" }))}
        <Zone label="Tout, en vrac" value={d.vrac} rows={8} ph="Tout ce que j'ai vécu, comme ça vient…" onChange={v => set({ vrac: v })} />
      </>
    ) },
    { part: year, nom: "Objectifs et OKR", titre: "Tout ce que j'avais prévu", aide: "Un gros objectif à la fois : ton verdict sur l'année d'abord, puis ses trimestres et ses mois. Ce que tu modifies change aussi dans Goals.", badge: reste.length || null, fait: objs.length > 0 && reste.length === 0, body: () => (
      <>
        {!actif && <p className="yr-vide">Aucun objectif noté.</p>}
        <div className="yr-onglets">
          {blocs.map(b => (
            <button key={b.id} aria-pressed={b === actif} onClick={() => setPilier(b.id)}>
              <strong>{b.nom}</strong>
              {b.annee && verdictDe(b.annee) != null && <em className={verdictDe(b.annee) ? "ok" : "ko"}>{verdictDe(b.annee) ? "✓ Validé" : "✕ Pas validé"}{moyenne(b.annee) != null && ` · ${moyenne(b.annee)}%`}</em>}
              <span>{b.annee ? `${b.faits} / ${b.etapes.length} étapes faites` : `${b.etapes.length} sans gros objectif`}</span>
              {b.reste > 0 && <em className="wait">{b.reste} à trancher</em>}
            </button>
          ))}
        </div>
        {actif && <section className="yr-arbre" key={actif.id}>
          {actif.annee && <article className={`yr-card yr-obj annuel ${ton(actif.annee)}`}>
            <div className="yr-pile"><span className="yr-part-nom">Ce que je visais sur l'année</span><Champ className="yr-titre" value={actif.annee.titre} label="Gros objectif" onChange={titre => majObj(actif.annee, () => ({ titre }))} />{verdict(actif.annee)}</div>
            {tableObj(actif.annee)}
          </article>}
          {!actif.annee && <p className="yr-vide">Dis à quel gros objectif chacun appartient, avec « Fait partie de ».</p>}
          {actif.annee && <h3 className="yr-gros">Le détail, trimestre par trimestre</h3>}
          {actif.etapes.map(carteObjectif)}
          {actif.annee && <AjoutObj periodes={PERIODES} nom={nomCle} onAdd={(k, t) => ajouterObj(k, t, actif.id)} />}
        </section>}
      </>
    ) },
    { part: year, nom: "Domaines de vie", titre: "Où j'en suis, domaine par domaine", aide: "Une note sur 10, puis les faits.", fait: DOMAINES.every(n => d.domaines[n]?.note != null), body: () => <>{DOMAINES.map(nom => {
      const v = d.domaines[nom] || {};
      return (
        <section key={nom} className="yr-card">
          <h4>{nom}</h4>
          <div className="yr-notes" role="group" aria-label={`Note ${nom} sur 10`}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <button key={n} className={v.note === n ? "sel" : v.note > n ? "on" : ""} aria-pressed={v.note === n} onClick={() => setDom(nom, { note: v.note === n ? null : n })}>{n}</button>)}
          </div>
          <div className="yr-trois">
            <Zone label="Ce que j'ai fait" tone="ok" value={v.fait} onChange={x => setDom(nom, { fait: x })} />
            <Zone label="Ce que je n'ai pas fait" tone="ko" value={v.pasfait} onChange={x => setDom(nom, { pasfait: x })} />
            <Zone label={`Ce que je veux en ${next}`} value={v.suite} onChange={x => setDom(nom, { suite: x })} />
          </div>
        </section>
      );
    })}
      {stats.habits.length > 0 && (
        <section className="yr-card">
          <h4>Mes habitudes, depuis que je les suis</h4>
          {stats.habits.map(h => <div key={h.id} className="yr-kr"><span>{h.name} <small>{h.faits} jours sur {h.total}, depuis le {new Date(`${h.debut}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}</small></span><b>{h.pct}%</b><i style={{ "--p": `${h.pct}%` }} /></div>)}
        </section>
      )}
    </> },
    { part: next, nom: "1. Qui je deviens", titre: `Qui je veux devenir en ${next}`, aide: `D'abord la direction. Ensuite : est-ce que ta vie de ${year} y va encore ?`, fait: !!d.identite.phrase && DOMAINES.every(n => d.domaines[n]?.aligne != null), body: () => (
      <>
        <div className="yr-phrase-zone"><Zone label={`En ${next}, je suis…`} rows={2} value={d.identite.phrase} ph="Une phrase que tu peux relire chaque matin." onChange={v => sub("identite", "phrase", v)} /></div>
        <div className="yr-deux">
          <Zone label="Ce que je veux devenir" tone="ok" rows={4} value={d.identite.devenir} onChange={v => sub("identite", "devenir", v)} />
          <Zone label="Ce que je ne suis plus" tone="ko" rows={4} value={d.identite.plus} onChange={v => sub("identite", "plus", v)} />
        </div>
        <section className="yr-card">
          <h3>Est-ce que je suis encore aligné ?</h3>
          {lt.length > 0 && <div className="yr-aligne"><strong>Long terme</strong><p>{lt.map(o => o.titre).join("\n")}</p>
            <div className="yr-choices">{choix("Aligné", d.align.lt?.ok === true, "ok", () => sub("align", "lt", { ...d.align.lt, ok: d.align.lt?.ok === true ? undefined : true }))}{choix("Plus aligné", d.align.lt?.ok === false, "ko", () => sub("align", "lt", { ...d.align.lt, ok: d.align.lt?.ok === false ? undefined : false }))}</div></div>}
          {DOMAINES.map(n => {
            const v = d.domaines[n] || {};
            return (
              <div key={n} className="yr-aligne">
                <strong>{n}{v.note != null && <small>{v.note}/10 en {year}</small>}</strong>
                <p>{v.suite?.trim() || <span className="yr-vide">Rien d'écrit pour {next}.</span>}</p>
                <div className="yr-choices">{choix("Aligné", v.aligne === true, "ok", () => setDom(n, { aligne: v.aligne === true ? null : true }))}{choix("Plus aligné", v.aligne === false, "ko", () => setDom(n, { aligne: v.aligne === false ? null : false }))}</div>
              </div>
            );
          })}
        </section>
      </>
    ) },
    { part: next, nom: "2. Ce que je change", titre: "Ce que je change, et comment", aide: `Par rapport à ${year}. Chaque ligne a son moyen d'action, sinon elle ne se fera pas. L'étoile = ton essentiel.`, badge: sansMoyen || null, fait: d.actions.length > 0 && !sansMoyen && !d.actions.some(a => a.prop), body: () => (
      <>
        {pasAlignes.length > 0 && <p className="yr-rappel">Tu n'es plus aligné sur : <b>{pasAlignes.join(", ")}</b>. Il faut au moins une ligne ici pour chacun.</p>}
        {CHANGER.map(([type, nom, tone]) => (
          <section key={type} className="yr-card">
            <h3 className={tone}>{nom}</h3>
            {d.actions.some(a => a.type === type) && <div className="yr-chg yr-chg-tete"><span /><span>Quoi</span><span>Par quel moyen d'action</span><span>Sert à</span><span /></div>}
            {d.actions.filter(a => a.type === type).map(ligneChange)}
            <Ajout ph={`${nom}…`} onAdd={quoi => add("actions", { type, quoi, moyen: "", obj: "" })} />
          </section>
        ))}
      </>
    ) },
    { part: next, nom: `3. Objectifs ${next}`, titre: `Au 31 décembre ${next}, j'ai…`, aide: `Tes objectifs de l'année et leurs résultats chiffrés. Validé dès ${SEUIL} % de moyenne. C'est relié à Goals.`, fait: nextAnnuel.length > 0 && nextAnnuel.every(o => o.krs?.length), body: () => (
      <>
        {nextAnnuel.map(o => <article key={o.id} className="yr-card yr-t1">{carteNext("annuel", o)}</article>)}
        {nextAnnuel.length < MAX_ANNUEL
          ? <Ajout ph={`Nouvel objectif ${next}`} onAdd={t => addGoal("annuel", next, t)} />
          : <p className="yr-vide">Maximum atteint : {MAX_ANNUEL} objectifs. En choisir moins, c'est les tenir.</p>}
      </>
    ) },
    { part: next, nom: "4. Mon plan T1", titre: "Mon plan d'action, janvier à mars", aide: "Pour chaque objectif de l'année : où j'en suis fin mars, et ce que je fais pour y arriver.", fait: nextAnnuel.length > 0 && nextAnnuel.every(o => t1.some(t => t.parentId === o.id) && d.plan.some(p => p.obj === o.id)) && !d.plan.some(p => p.prop), body: () => {
      const autres = t1.filter(o => !estAnnuel(o.parentId));
      return (
        <>
          {!nextAnnuel.length && <p className="yr-rappel">Commence par tes objectifs {next} : le plan se construit à partir d'eux.</p>}
          {communs && <article className="yr-card yr-t1 yr-commun"><h3>{nextAnnuel.length === 2 ? "Pour mes deux objectifs" : "Pour tous mes objectifs"}</h3>{colonne(COMMUN, "semaine", "Chaque semaine")}</article>}
          {nextAnnuel.map(o => blocT1(o.id, o.titre, t1.filter(t => t.parentId === o.id)))}
          {(autres.length > 0 || d.plan.some(p => !cible(p))) && blocT1("", "Le reste", autres)}
          <section className="yr-card yr-etape">
            <h3>Le moment où je décide</h3>
            <div className="yr-etape-grille">
              <label className="yr-zone"><span className="yr-label">Date</span><input type="date" value={d.etape.date || ""} onChange={e => sub("etape", "date", e.target.value)} /></label>
              <Zone label="Je regarde si…" rows={2} value={d.etape.test} onChange={v => sub("etape", "test", v)} />
              <Zone label="Si oui" tone="ok" rows={2} value={d.etape.oui} onChange={v => sub("etape", "oui", v)} />
              <Zone label="Si non" tone="ko" rows={2} value={d.etape.non} onChange={v => sub("etape", "non", v)} />
            </div>
          </section>
        </>
      );
    } },
    { part: "Annexe", nom: "Mes projets", titre: "Mes projets", aide: "Ce que je construis, en plus de mes objectifs. Un chiffre à atteindre va dans les objectifs, pas ici.", badge: d.projets.length || null, fait: d.projets.length > 0 && d.projets.every(p => debutDe(p) === "someday" || (debutDe(p) && p.resultat?.trim() && p.pas?.trim())), body: () => (
      <>
        {[["", "À classer"], ["annee", `Je commence en ${next}`], ["someday", "Someday maybe"]].map(([g, nom]) => {
          const liste = d.projets.filter(p => debutDe(p) === g);
          return liste.length > 0 && <div key={g} className="yr-pile yr-groupe"><h3>{nom}</h3>{liste.map(carteProjet)}</div>;
        })}
        <Ajout ph="Nouveau projet" onAdd={nom => add("projets", { nom, domaine: "Business", quand: "", resultat: "", pas: "" })} />
      </>
    ) },
  ];

  const cur = CHAPITRES[step];
  const go = i => { setStep(i); mainRef.current?.scrollTo(0, 0); };
  const navRef = useRef(null);
  useEffect(() => { navRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [step]);

  return createPortal(
    <div className="theme-light yr" role="dialog" aria-modal="true" aria-label={`Review annuelle ${year}`} style={{ "--yr": LEVELS.find(l => l.id === "annuel")?.c }}>
      <aside>
        <div className="yr-tete"><div><span>Review annuelle</span><strong>{year} → {next}</strong></div><button className="yr-x" aria-label="Fermer" onClick={onClose}><Croix /></button></div>
        <nav ref={navRef} aria-label="Chapitres">
          {CHAPITRES.map((c, i) => (
            <div key={c.nom} className="yr-nav-item">
              {(i === 0 || CHAPITRES[i - 1].part !== c.part) && <span className="yr-part">{c.part}</span>}
              <button aria-current={i === step ? "step" : undefined} onClick={() => go(i)}><span>{c.nom}</span>{c.fait ? <em className="ok">✓</em> : c.badge ? <em>{c.badge}</em> : null}</button>
            </div>
          ))}
        </nav>
        <small aria-live="polite">{saved ? "Enregistré" : "Enregistrement…"}</small>
      </aside>
      <main ref={mainRef}>
        <div className="yr-page" key={step}>
          <header><h2>{cur.titre}</h2><p>{cur.aide}</p></header>
          {cur.body()}
          <footer>
            {step > 0 ? <button className="yr-prev" onClick={() => go(step - 1)}>Retour</button> : <span />}
            <button className="yr-next" onClick={() => step < CHAPITRES.length - 1 ? go(step + 1) : onClose()}>{step < CHAPITRES.length - 1 ? `Suite : ${CHAPITRES[step + 1].nom}` : "Terminer"}</button>
          </footer>
        </div>
      </main>
    </div>,
    document.body
  );
}

// Champ qui enregistre à chaque frappe valide ; un champ vidé reprend sa valeur en sortant.
function Champ({ value, onChange, label, nombre, className }) {
  const [t, setT] = useState(null);
  const saisir = v => {
    setT(v);
    const n = nombre ? Number(v.trim().replace(",", ".")) : v.trim();
    if (v.trim() && !(nombre && isNaN(n))) onChange(n);
  };
  return <input className={className} inputMode={nombre ? "decimal" : undefined} aria-label={label} title={nombre ? undefined : value} value={t ?? value ?? ""} onChange={e => saisir(e.target.value)} onBlur={() => setT(null)} />;
}

// Résultats chiffrés d'un objectif, tous modifiables.
function TableKrs({ krs, onChange }) {
  const maj = (i, p) => onChange(l => l.map((k, j) => (krs[i].id ? k.id === krs[i].id : j === i) ? { ...k, ...p } : k));
  const retirer = i => window.confirm(`Supprimer « ${krs[i].nom} » ?`) && onChange(l => l.filter((k, j) => krs[i].id ? k.id !== krs[i].id : j !== i));
  return (
    <div className="yr-tk">
      {krs.length > 0 && <div className="yr-tkr yr-tk-tete"><span>Résultat</span><span>Départ</span><span>Atteint</span><span>Cible</span><span>Avancée</span><span /></div>}
      {krs.map((k, i) => {
        const p = krPct(k);
        return (
          <div key={k.id || i} className="yr-tkr">
            <Champ value={k.nom} label="Résultat" onChange={nom => maj(i, { nom })} />
            <Champ nombre value={k.depart ?? 0} label="Départ" onChange={depart => maj(i, { depart })} />
            <Champ nombre value={k.actuelle ?? k.depart ?? 0} label="Atteint" onChange={actuelle => maj(i, { actuelle })} />
            <Champ nombre value={k.cible ?? 0} label="Cible" onChange={cible => maj(i, { cible })} />
            <div className={`yr-av ${p >= 100 ? "plein" : ""}`}><b>{p}%</b><i style={{ "--p": `${p}%` }} /></div>
            <button className="yr-x" aria-label="Supprimer le résultat" onClick={() => retirer(i)}><Croix /></button>
          </div>
        );
      })}
      {krs.length < 8 && <AjoutKr onAdd={kr => onChange(l => [...l, kr])} />}
    </div>
  );
}

// Avec « lien », le champ reste replié tant qu'on n'ajoute rien.
function Ajout({ ph, onAdd, lien }) {
  const [t, setT] = useState("");
  const [ouvert, setOuvert] = useState(!lien);
  const ok = () => { if (t.trim()) { onAdd(t.trim()); setT(""); } };
  if (!ouvert) return <button className="yr-lien" onClick={() => setOuvert(true)}>{lien}</button>;
  return <div className="yr-row yr-ajout"><input autoFocus={!!lien} value={t} placeholder={ph} aria-label={ph} onChange={e => setT(e.target.value)} onBlur={() => lien && !t.trim() && setOuvert(false)} onKeyDown={e => e.key === "Enter" && ok()} /><button className="yr-plus" disabled={!t.trim()} onClick={ok}>Ajouter</button></div>;
}

function AjoutObj({ periodes, nom, onAdd }) {
  const [k, setK] = useState(periodes[0]);
  return <div className="yr-row yr-ajout-obj"><select value={k} aria-label="Période" onChange={e => setK(e.target.value)}>{periodes.map(p => <option key={p} value={p}>{nom(p)}</option>)}</select><Ajout ph="Ajouter une étape" onAdd={t => onAdd(k, t)} /></div>;
}

function AjoutKr({ onAdd }) {
  const [k, setK] = useState(null);
  if (!k) return <button className="yr-lien" onClick={() => setK({ nom: "", depart: "", cible: "" })}>+ Un résultat chiffré</button>;
  const num = v => Number(String(v).replace(",", "."));
  const valide = k.nom.trim() && k.depart !== "" && k.cible !== "" && !isNaN(num(k.depart)) && !isNaN(num(k.cible));
  return (
    <div className="yr-row yr-ajout-kr">
      <input value={k.nom} placeholder="Résultat à mesurer" aria-label="Résultat à mesurer" onChange={e => setK({ ...k, nom: e.target.value })} />
      <input value={k.depart} inputMode="decimal" placeholder="Départ" aria-label="Départ" onChange={e => setK({ ...k, depart: e.target.value })} />
      <input value={k.cible} inputMode="decimal" placeholder="Cible" aria-label="Cible" onChange={e => setK({ ...k, cible: e.target.value })} />
      <button className="yr-plus" disabled={!valide} onClick={() => { onAdd({ id: uid(), nom: k.nom.trim(), depart: num(k.depart), actuelle: num(k.depart), cible: num(k.cible) }); setK(null); }}>Ajouter</button>
    </div>
  );
}
