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
import { habitValidated, habitsPctByHabit, workMinutes } from "../../utils/reviewStats";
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
// Marqué « Atteint » alors que ses chiffres ne le montrent pas.
const aVerifier = o => isObjAchieved(o.statut) && o.progress != null && o.progress < 100;
const verdictAuto = o => {
  if (isObjAchieved(o.statut)) return aVerifier(o) ? null : true;
  return o.statut === "Échoué" || o.statut === "Abandonné" ? false : null;
};

// Une année peut être coupée en deux : les objectifs annuels de la 2e partie portent « P2 »
// dans leur titre. Les autres objectifs suivent leur parent, sinon leur date. 0 = pas de coupure.
const PARTIES = { 1: ["1re partie", "Jusqu'à l'été"], 2: ["2e partie", "Depuis juillet"] };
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
      const base = {
        level, periodKey: key, partie: partieDe(goals, year, o, level, key), id: o.id, titre: o.titre, statut: o.statut, progress: progressOf(o),
        krs: (o.krs || []).map(k => ({ nom: k.nom || "", depart: k.depart ?? 0, actuelle: k.actuelle ?? k.depart ?? null, cible: k.cible ?? null })),
      };
      const old = saved.find(s => s.id === o.id) || (findReview(reviews, level, key)?.objs || []).find(s => s.id === o.id);
      return { ...base, valide: old?.valide ?? verdictAuto(base), pourquoi: old?.pourquoi || "" };
    }));
  const ids = new Set(live.map(o => o.id));
  return [...live, ...saved.filter(o => !ids.has(o.id))];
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
  const [filtre, setFiltre] = useState("tous");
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
    const court = { ...(prev || {}), ...base, id: prev?.id || uid(), level: "annuel" };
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
  const addGoal = (level, key, titre) => {
    const periode = periodeOf(level, key);
    saveGoals(g => ({ ...g, [level]: [...(g[level] || []), { id: uid(), titre, statut: "Ça arrive", spaces: [], krs: [], periode, dateCloture: computeCloture(periode) }] }));
  };

  // ── Chiffres ──────────────────────────────────────────────────────────────
  const objs = d.objectifs;
  const ok = objs.filter(o => o.valide === true);
  const ko = objs.filter(o => o.valide === false);
  const reste = objs.filter(o => o.valide == null);
  const setObj = (id, p) => set(x => ({ objectifs: x.objectifs.map(o => o.id === id ? { ...o, ...p } : o) }));
  const [stats] = useState(() => {
    const jours = daysOf("annuel", year, today);
    // Chaque habitude est comptée depuis son premier jour validé, pas depuis le 1er janvier.
    const habits = getLS("lp_habits", []).filter(h => !h.archived).flatMap(h => {
      const debut = jours.find(j => habitValidated(h, j));
      return debut ? habitsPctByHabit([h], jours.filter(j => j >= debut)) : [];
    }).sort((a, b) => b.pct - a.pct);
    const dansAnnee = x => (x || "").slice(0, 4) === year;
    return {
      habits,
      heures: Math.round(workMinutes(getLS("lp_workperf", []).filter(s => dansAnnee(s.date))) / 60),
      semaines: getLS("lp_weekly_reviews", []).filter(r => dansAnnee(r.weekStart)).length,
    };
  });

  const choix = (label, on, tone, onClick) => <button className={`yr-choix ${on ? `on ${tone}` : ""}`} aria-pressed={on} onClick={onClick}>{label}</button>;
  const nomPeriode = o => o.level === "annuel" ? `Année ${year}` : periodLabel(o.level, o.periodKey);

  const carteObjectif = o => (
    <article key={o.id} className={`yr-card yr-obj ${o.valide === true ? "ok" : o.valide === false ? "ko" : ""}`}>
      <div className="yr-obj-titre">
        {o.level !== "annuel" && <span className="yr-quand">{nomPeriode(o)}</span>}
        <h4>{o.titre}</h4>
        {o.progress != null && <b className="yr-pct">{o.progress}%</b>}
      </div>
      <div className="yr-obj-corps">
        {(o.krs || []).length > 0 && <div className="yr-krs">{o.krs.map((k, i) => (
          <div key={i} className="yr-kr">
            <span>{k.nom || "Résultat clé"}</span><b>{k.actuelle ?? "—"} / {k.cible ?? "—"}</b>
            {k.depart != null && <i style={{ "--p": `${krPct(k)}%` }} />}
          </div>
        ))}</div>}
        {o.valide == null && aVerifier(o) && <p className="yr-alerte">Marqué « Atteint », mais les chiffres disent {o.progress}%. C'est vrai ou pas ?</p>}
        {o.valide != null && <input value={o.pourquoi || ""} onChange={e => setObj(o.id, { pourquoi: e.target.value })} placeholder={o.valide ? "Ce qui a fait que ça a marché" : "La vraie raison, en une ligne"} aria-label="Pourquoi" />}
      </div>
      <div className="yr-choices">
        {choix("✓ Fait", o.valide === true, "ok", () => setObj(o.id, { valide: o.valide === true ? null : true }))}
        {choix("✕ Pas fait", o.valide === false, "ko", () => setObj(o.id, { valide: o.valide === false ? null : false }))}
      </div>
    </article>
  );

  const visibles = objs.filter(o => filtre === "tous" || (filtre === "ok" ? o.valide === true : filtre === "ko" ? o.valide === false : o.valide == null));
  const parties = [...new Set(objs.map(o => o.partie || 0))].sort();
  const nomPartie = p => PARTIES[p] || [`Année ${year}`, ""];
  const NIVEAUX = [["annuel", "Objectifs de l'année"], ["trimestriel", "Trimestre par trimestre"], ["mensuel", "Mois par mois"]];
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
            <input className="yr-titre" defaultValue={o.titre} aria-label="Objectif" onBlur={e => { const t = e.target.value.trim(); if (t && t !== o.titre) patchGoal(level, o.id, () => ({ titre: t })); }} />
            <div className="yr-krs">{(o.krs || []).map((k, i) => <div key={k.id || i} className="yr-kr"><span>{k.nom}</span><b>{k.actuelle ?? k.depart ?? 0} → {k.cible}</b><i style={{ "--p": `${krPct(k)}%` }} /></div>)}</div>
            {(o.krs || []).length < 8 && <AjoutKr onAdd={kr => patchGoal(level, o.id, x => ({ krs: [...(x.krs || []), kr] }))} />}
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
    { part: year, nom: "Vue d'ensemble", titre: `${year}, sans se mentir`, aide: `Ce que tu as fait, ce que tu n'as pas fait, et où tu vas en ${next}. Cette page se remplit avec le reste.`, body: () => (
      <>
        {parties.map(p => {
          const l = objs.filter(o => (o.partie || 0) === p), n = v => l.filter(o => v === null ? o.valide == null : o.valide === v).length;
          return (
            <section key={p} className="yr-bande">
              <div><h3>{nomPartie(p)[0]}</h3><p>{nomPartie(p)[1]}</p></div>
              {[[l.length, "objectifs fixés", ""], [n(true), "faits", "ok"], [n(false), "pas faits", "ko"], [n(null), "à trancher", "wait"]].map(([v, t, c]) => <div key={t} className={c}><b>{v}</b><span>{t}</span></div>)}
            </section>
          );
        })}
        {(stats.heures > 0 || stats.semaines > 0) && <p className="yr-vide">{[stats.heures > 0 && `${stats.heures} h de travail notées`, stats.semaines > 0 && `${stats.semaines} reviews de semaine`].filter(Boolean).join(" · ")}</p>}
        {d.rappel.text && (
          <section className="yr-card"><span className="yr-label">Ce que tu avais décidé de changer</span><p>{d.rappel.text}</p>
            <div className="yr-choices">{["oui", "non"].map(v => <span key={v}>{choix(v === "oui" ? "Je l'ai fait" : "Pas fait", d.rappel.fait === v, v === "oui" ? "ok" : "ko", () => sub("rappel", "fait", d.rappel.fait === v ? "" : v))}</span>)}</div>
          </section>
        )}
        <section className="yr-table">
          <div className="yr-tr yr-th"><span /><h3 className="ok">Ce que j'ai fait</h3><h3 className="ko">Ce que je n'ai pas fait</h3></div>
          {[["En résumé", d.win, d.loss], ...DOMAINES.map(n => [n, d.domaines[n]?.fait, d.domaines[n]?.pasfait, d.domaines[n]?.note])]
            .filter(([, a, b]) => lignes(a).length || lignes(b).length)
            .map(([n, a, b, note]) => <div key={n} className="yr-tr"><h4>{n}{note != null && <em>{note}/10</em>}</h4><Puces items={lignes(a)} vide="—" /><Puces items={lignes(b)} vide="—" /></div>)}
        </section>
        <section className="yr-cap">
          <h3>Cap {next}</h3>
          <p className="yr-phrase">{d.identite.phrase || d.change || `Ta phrase pour ${next} s'affichera ici.`}</p>
          <div className="yr-trois">
            <div><span className="yr-label">Objectifs</span><Puces items={nextAnnuel.map(o => o.titre)} vide="Aucun pour l'instant." /></div>
            <div><span className="yr-label">Projets</span><Puces items={d.projets.filter(p => p.nom?.trim()).map(p => p.quand ? `${p.nom} (${p.quand})` : p.nom)} vide="Aucun pour l'instant." /></div>
            <div><span className="yr-label">L'essentiel</span><Puces items={essentiels.map(l => l.texte)} vide="Mets une étoile dans ta liste." /></div>
          </div>
        </section>
      </>
    ) },
    { part: year, nom: "Mon année", titre: "Mon année, période par période", aide: "Raconte tout, puis découpe en périodes.", fait: d.chapitres.length > 0, body: () => (
      <>
        {d.chapitres.map(c => (
          <section key={c.id} className="yr-card">
            <div className="yr-row"><input className="yr-titre" value={c.titre || ""} placeholder="Nom de la période" aria-label="Nom de la période" onChange={e => edit("chapitres", c.id, { titre: e.target.value })} />{suppr("chapitres", c, "Supprimer la période")}</div>
            <div className="yr-trois">
              <Zone label="Victoires" tone="ok" value={c.win} onChange={v => edit("chapitres", c.id, { win: v })} />
              <Zone label="Galères" tone="ko" value={c.loss} onChange={v => edit("chapitres", c.id, { loss: v })} />
              <Zone label="Ce que j'en retiens" value={c.lecon} onChange={v => edit("chapitres", c.id, { lecon: v })} />
            </div>
          </section>
        ))}
        {plus("+ Une période", () => add("chapitres", { titre: "", win: "", loss: "", lecon: "" }))}
        <Zone label="Tout, en vrac" value={d.vrac} rows={8} ph="Tout ce que j'ai vécu, comme ça vient…" onChange={v => set({ vrac: v })} />
      </>
    ) },
    { part: year, nom: "Objectifs et OKR", titre: "Tout ce que j'avais prévu", aide: "Chaque objectif de l'année, du trimestre et du mois. Fait ou pas fait, et pourquoi.", badge: reste.length || null, fait: objs.length > 0 && reste.length === 0, body: () => (
      <>
        <div className="yr-choices yr-filtres">
          {[["tous", "Tous", objs.length], ["wait", "À trancher", reste.length], ["ok", "Faits", ok.length], ["ko", "Pas faits", ko.length]].map(([k, l, n]) => <span key={k}>{choix(`${l} ${n}`, filtre === k, k === "tous" ? "" : k, () => setFiltre(k))}</span>)}
        </div>
        {visibles.length === 0 && <p className="yr-vide">Rien ici.</p>}
        {parties.map(p => {
          const l = visibles.filter(o => (o.partie || 0) === p);
          return l.length > 0 && (
            <section key={p} className="yr-partie">
              <div className="yr-partie-tete"><h3>{nomPartie(p)[0]}</h3><p>{nomPartie(p)[1]}</p></div>
              {NIVEAUX.map(([niv, nom]) => {
                const x = l.filter(o => o.level === niv);
                return x.length > 0 && <section key={niv} className="yr-bloc"><h5>{nom}</h5>{x.map(carteObjectif)}</section>;
              })}
            </section>
          );
        })}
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
    { part: year, nom: "Le bilan", titre: "Ce qui a marché, ce qui a coincé", aide: "Une idée par ligne. Ces lignes remontent dans la vue d'ensemble.", fait: !!(d.win && d.loss), body: () => (
      <>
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
        {lt.length > 0 && <section className="yr-card"><span className="yr-label">Ils doivent servir ton long terme</span><Puces items={lt.map(o => o.titre)} />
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
    { part: next, nom: "Le cap", titre: "La seule chose que je change", aide: `Une phrase. Elle te sera reposée à la review ${next}.`, fait: !!d.change, body: () => (
      <div className="yr-phrase-zone"><Zone rows={3} value={d.change} ph="Ce que je change, concrètement." onChange={v => set({ change: v })} /></div>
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
            <button className="yr-next" onClick={() => step < CHAPITRES.length - 1 ? go(step + 1) : go(0)}>{step < CHAPITRES.length - 1 ? `Suite : ${CHAPITRES[step + 1].nom}` : "Voir la vue d'ensemble"}</button>
          </footer>
        </div>
      </main>
    </div>,
    document.body
  );
}

function Ajout({ ph, onAdd }) {
  const [t, setT] = useState("");
  const ok = () => { if (t.trim()) { onAdd(t.trim()); setT(""); } };
  return <div className="yr-row yr-ajout"><input value={t} placeholder={ph} aria-label={ph} onChange={e => setT(e.target.value)} onKeyDown={e => e.key === "Enter" && ok()} /><button className="yr-plus" disabled={!t.trim()} onClick={ok}>Ajouter</button></div>;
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
