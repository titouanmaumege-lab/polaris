// Review annuelle en plein écran : l'année passée (faits, objectifs, domaines),
// puis l'année suivante (tri, identité, projets, liste, objectifs).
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

function Puces({ items, vide }) {
  return items.length
    ? <ul className="yr-puces">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    : <p className="yr-vide">{vide}</p>;
}

export default function YearReview({ year, onClose, onSaved, onGoals }) {
  const next = `${Number(year) + 1}`;
  const today = todayStr();
  const [goals, setGoals] = useState(() => getLS("lp_goals", {}));
  const [d, setD] = useState(() => {
    const all = getLS("lp_monthly_reviews", []);
    const r = lireReview(all, year);
    const avant = findReview(all, "annuel", `${Number(year) - 1}`);
    return {
      rappel: r.rappel?.text ? r.rappel : { text: avant?.change || "", fait: "" },
      vrac: "", chapitres: [], win: "", loss: "", tri: {}, align: {}, change: "",
      domaines: {}, identite: {}, projets: [], liste: [],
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
      return debut ? habitsPctByHabit([h], jours.filter(j => j >= debut)) : [];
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
  const essentiels = d.liste.filter(l => l.star && l.texte?.trim());

  const blocObjectifs = (level, key, max) => {
    const list = goalsOfPeriod(goals, level, key).filter(o => !o.archived);
    return (
      <section key={key} className="yr-bloc">
        <h3>{level === "annuel" ? `Année ${next}` : periodLabel(level, key)}</h3>
        {list.map(o => (
          <article key={o.id} className="yr-card">
            <Champ className="yr-titre" value={o.titre} label="Objectif" onChange={titre => patchGoal(level, o.id, () => ({ titre }))} />
            <TableKrs krs={o.krs || []} onChange={fn => patchGoal(level, o.id, x => ({ krs: fn(x.krs || []) }))} />
          </article>
        ))}
        {list.length < max
          ? <Ajout ph={`Nouvel objectif ${level === "annuel" ? next : periodLabel(level, key)}`} onAdd={t => addGoal(level, key, t)} />
          : <p className="yr-vide">Maximum atteint : {max} objectifs. En choisir moins, c'est les tenir.</p>}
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
    { part: year, nom: "Domaines de vie", titre: "Où j'en suis, domaine par domaine", aide: "Une note sur 10, puis les faits.", fait: DOMAINES.every(n => d.domaines[n]?.note != null), body: () => DOMAINES.map(nom => {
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
    }) },
    { part: year, nom: "Le bilan", titre: "Ce qui a marché, ce qui a coincé", aide: "Une idée par ligne.", fait: !!(d.win && d.loss), body: () => (
      <>
        {d.rappel.text && (
          <section className="yr-card"><span className="yr-label">Ce que tu avais décidé de changer</span><p>{d.rappel.text}</p>
            <div className="yr-choices">{["oui", "non"].map(v => <span key={v}>{choix(v === "oui" ? "Je l'ai fait" : "Pas fait", d.rappel.fait === v, v === "oui" ? "ok" : "ko", () => sub("rappel", "fait", d.rappel.fait === v ? "" : v))}</span>)}</div>
          </section>
        )}
        <div className="yr-deux">
          <Zone label="Ce qui a marché" tone="ok" rows={8} value={d.win} onChange={v => set({ win: v })} />
          <Zone label="Ce qui a coincé" tone="ko" rows={8} value={d.loss} onChange={v => set({ loss: v })} />
        </div>
        {stats.habits.length > 0 && <section className="yr-bloc"><h3>Mes habitudes, depuis que je les suis</h3>{stats.habits.map(h => <div key={h.id} className="yr-kr"><span>{h.name}</span><b>{h.pct}%</b><i style={{ "--p": `${h.pct}%` }} /></div>)}</section>}
      </>
    ) },
    { part: next, nom: "Le tri", titre: "Je supprime, j'ajuste, je crée", aide: `Ce qui n'entre pas en ${next}, ce qui change, ce qui commence.`, fait: ["supprimer", "ajuster", "creer"].every(k => d.tri[k]), body: () => (
      <div className="yr-trois">
        {[["supprimer", "Je supprime", "ko"], ["ajuster", "J'ajuste", "wait"], ["creer", "Je crée", "ok"]].map(([k, l, t]) => <Zone key={k} label={l} tone={t} rows={8} value={d.tri[k]} onChange={v => sub("tri", k, v)} />)}
      </div>
    ) },
    { part: next, nom: "Qui je deviens", titre: `Qui je suis en ${next}`, aide: "L'identité d'abord. Les actions en découlent.", fait: !!d.identite.phrase, body: () => (
      <>
        <div className="yr-phrase-zone"><Zone label={`En ${next}, je suis…`} rows={2} value={d.identite.phrase} ph="Une phrase que tu peux relire chaque matin." onChange={v => sub("identite", "phrase", v)} /></div>
        <div className="yr-deux">
          <Zone label="Ce que je veux devenir" rows={7} value={d.identite.devenir} onChange={v => sub("identite", "devenir", v)} />
          <Zone label="Ce que je ne suis plus" tone="ko" rows={7} value={d.identite.plus} onChange={v => sub("identite", "plus", v)} />
          <Zone label="Mes non-négociables" tone="ok" rows={7} value={d.identite.regles} onChange={v => sub("identite", "regles", v)} />
          <Zone label={`Ma vie au 31 décembre ${next}`} rows={7} value={d.identite.vision} ph="Où tu vis, ce que tu gagnes, comment tu t'entraînes, avec qui." onChange={v => sub("identite", "vision", v)} />
        </div>
      </>
    ) },
    { part: next, nom: "Projets", titre: `Mes projets ${next}`, aide: "Un projet = un résultat, une période et un premier pas.", badge: d.projets.length || null, fait: d.projets.length > 0, body: () => (
      <>
        <div className="yr-pile">
          {d.projets.map(p => (
            <section key={p.id} className="yr-card yr-projet">
              <div className="yr-pile"><div className="yr-row"><input className="yr-titre" value={p.nom || ""} placeholder="Nom du projet" aria-label="Nom du projet" onChange={e => edit("projets", p.id, { nom: e.target.value })} />{suppr("projets", p, "Supprimer le projet")}</div>
              <div className="yr-row">
                <select value={p.domaine || ""} aria-label="Domaine" onChange={e => edit("projets", p.id, { domaine: e.target.value })}><option value="">Domaine</option>{DOMAINES.map(x => <option key={x}>{x}</option>)}</select>
                <select value={p.quand || ""} aria-label="Quand" onChange={e => edit("projets", p.id, { quand: e.target.value })}>{QUAND.map(q => <option key={q} value={q}>{q || "Quand"}</option>)}</select>
              </div></div>
              <Zone label="C'est réussi quand…" rows={3} value={p.resultat} onChange={v => edit("projets", p.id, { resultat: v })} />
              <Zone label="Premier pas" rows={3} value={p.pas} onChange={v => edit("projets", p.id, { pas: v })} />
            </section>
          ))}
        </div>
        {plus("+ Un projet", () => add("projets", { nom: "", domaine: "", quand: "", resultat: "", pas: "" }))}
      </>
    ) },
    { part: next, nom: "Tout ce que je veux faire", titre: `Tout ce que je veux faire en ${next}`, aide: "Vide ta tête, sans trier. Ensuite, mets une étoile aux 3 lignes qui changent tout.", badge: d.liste.length || null, fait: essentiels.length > 0, body: () => (
      <>
        <Ajout ph="Écris, puis Entrée. Encore, et encore." onAdd={t => add("liste", { texte: t, quand: "", star: false })} />
        {[...d.liste].sort((a, b) => Number(!!b.star) - Number(!!a.star)).map(l => (
          <div key={l.id} className={`yr-ligne ${l.star ? "star" : ""}`}>
            <button className="yr-star" aria-pressed={!!l.star} aria-label="Essentiel" disabled={!l.star && d.liste.filter(x => x.star).length >= 3} onClick={() => edit("liste", l.id, { star: !l.star })}>{l.star ? "★" : "☆"}</button>
            <input value={l.texte || ""} aria-label="À faire" onChange={e => edit("liste", l.id, { texte: e.target.value })} />
            <select value={l.quand || ""} aria-label="Quand" onChange={e => edit("liste", l.id, { quand: e.target.value })}>{QUAND.map(q => <option key={q} value={q}>{q || "Quand"}</option>)}</select>
            {suppr("liste", l, "Supprimer la ligne")}
          </div>
        ))}
      </>
    ) },
    { part: next, nom: `Objectifs ${next}`, titre: `Mes objectifs ${next}`, aide: "Ce sont tes vrais objectifs Polaris : ce que tu écris ici apparaît dans Goals.", fait: nextAnnuel.length > 0, body: () => (
      <>
        {lt.length > 0 && <section className="yr-card"><span className="yr-label">Ils doivent servir ton long terme</span><div className="yr-pile">{lt.map(o => <Champ key={o.id} value={o.titre} label="Objectif long terme" onChange={titre => patchGoal("lt", o.id, () => ({ titre }))} />)}</div>
          <div className="yr-choices">{choix("Aligné", d.align.lt?.ok === true, "ok", () => sub("align", "lt", { ...d.align.lt, ok: d.align.lt?.ok === true ? undefined : true }))}{choix("À revoir", d.align.lt?.ok === false, "wait", () => sub("align", "lt", { ...d.align.lt, ok: d.align.lt?.ok === false ? undefined : false }))}</div>
          {d.align.lt?.ok === false && <input value={d.align.lt.note || ""} placeholder="Ce qui doit changer…" aria-label="Ce qui doit changer" onChange={e => sub("align", "lt", { ...d.align.lt, note: e.target.value })} />}
        </section>}
        {blocObjectifs("annuel", next, MAX_ANNUEL)}
        {[1, 2, 3, 4].map(q => blocObjectifs("trimestriel", `${next}-Q${q}`, 6))}
        <section className="yr-card"><span className="yr-label">Mes habitudes suivent ?</span><Puces items={getLS("lp_habits", []).filter(h => !h.archived).map(h => h.name)} vide="Aucune habitude suivie." />
          <div className="yr-choices">{choix("Aligné", d.align.habits?.ok === true, "ok", () => sub("align", "habits", { ...d.align.habits, ok: d.align.habits?.ok === true ? undefined : true }))}{choix("À revoir", d.align.habits?.ok === false, "wait", () => sub("align", "habits", { ...d.align.habits, ok: d.align.habits?.ok === false ? undefined : false }))}</div>
          {d.align.habits?.ok === false && <input value={d.align.habits.note || ""} placeholder="Ce qui doit changer…" aria-label="Ce qui doit changer" onChange={e => sub("align", "habits", { ...d.align.habits, note: e.target.value })} />}
        </section>
      </>
    ) },
    { part: next, nom: `Le cap ${next}`, titre: `Mon cap ${next}`, aide: "Tout ce que tu viens de décider, sur une page.", fait: !!d.change, body: () => (
      <>
        <div className="yr-phrase-zone"><Zone label={`En ${next}, je suis…`} rows={2} value={d.identite.phrase} onChange={v => sub("identite", "phrase", v)} /></div>
        <div className="yr-trois">
          {[[`Objectifs ${next}`, "Objectifs", nextAnnuel.map(o => o.titre), "Aucun pour l'instant."],
            ["Projets", "Projets", d.projets.filter(p => p.nom?.trim()).map(p => p.quand ? `${p.nom} (${p.quand})` : p.nom), "Aucun pour l'instant."],
            ["Tout ce que je veux faire", "L'essentiel", essentiels.map(l => l.texte), "Mets une étoile dans ta liste."]].map(([chap, nom, items, vide]) => (
            <section key={nom} className="yr-card"><h3>{nom}</h3><Puces items={items} vide={vide} /><button className="yr-lien" onClick={() => go(CHAPITRES.findIndex(c => c.nom === chap))}>Modifier</button></section>
          ))}
        </div>
        <div className="yr-phrase-zone"><Zone label={`La seule chose que je change (reposée à la review ${next})`} rows={2} value={d.change} ph="Ce que je change, concrètement." onChange={v => set({ change: v })} /></div>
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

function Ajout({ ph, onAdd }) {
  const [t, setT] = useState("");
  const ok = () => { if (t.trim()) { onAdd(t.trim()); setT(""); } };
  return <div className="yr-row yr-ajout"><input value={t} placeholder={ph} aria-label={ph} onChange={e => setT(e.target.value)} onKeyDown={e => e.key === "Enter" && ok()} /><button className="yr-plus" disabled={!t.trim()} onClick={ok}>Ajouter</button></div>;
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
