// Modele de charge unique.
//
// Avant : trois sources qui se contredisaient (derniere seance seule, 1RM × coefficient,
// valeur du catalogue × 0,9), aucun plafond (soulevé de terre 5 × 4 à 96 % du maximum,
// Hero à 102 kg × 6 par tour), et des exercices voisins sans lien (bulgare plus lourd que
// le back squat, KB à 10-12 kg à côté de swings à 24 kg).
//
// Ici, une seule chaine :
//   1. 1RM estime de chaque exercice sur TOUT l'historique (meilleure serie des 60 derniers
//      jours, RPE pris en compte), avec une baisse apres une coupure ;
//   2. exercice jamais fait : derive des exercices du meme schema deja faits (rapport des
//      references du catalogue), un cran en dessous ; sinon le catalogue a ta force ;
//   3. charge = 1RM × pourcentage tire des reps et des reps gardees en reserve (RIR) :
//      force 2 RIR, KB 4, metabolique 6, Hero 6 et jamais au-dessus de la reference ;
//   4. coherence dans la seance : un mouvement unilateral reste sous 60 % du mouvement
//      bilateral principal du meme schema.
import { DB } from "./catalog.js";
import { metaOf, noAccent, unitOf } from "./classify.js";
import { twinIds } from "./strength-model.js";
import { familyOf } from "./session-quality.js";

const byId = new Map(DB.map((e) => [e.id, e]));
const DAY = 86400000;
export const KB_BELLS = [6, 8, 10, 12, 16, 20, 24, 28, 32];

export const epley = (kg, reps, rir = 0) => kg * (1 + (Number(reps) + Number(rir)) / 30);
export const pctFor = (reps, rir) => 1 / (1 + (Number(reps) + Number(rir)) / 30);
const rirFromRpe = (rpe) => (Number.isFinite(Number(rpe)) && Number(rpe) >= 5 ? Math.max(0, Math.min(5, 10 - Number(rpe))) : 2);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

// Reference du catalogue : 1RM implicite de la charge de travail prevue pour un gabarit moyen.
const refE1 = (ex) => {
  const c = byId.get(ex && ex.id) || ex;
  const u = unitOf(c && c.reps);
  return c && c.kg > 0 ? epley(c.kg, u.unit === "reps" && u.value > 0 ? u.value : 8) : 0;
};

// Profil : {id: {e1, date, n}} a partir des seances enregistrees.
export function buildLoadProfile(sessions = [], { now } = {}) {
  const today = now || new Date().toISOString().slice(0, 10);
  const series = {};
  (sessions || []).forEach((s) => {
    if (!s || !s.date) return;
    (s.exercises || []).forEach((e) => {
      if (!e || !e.id || !(Number(e.completedSets) > 0)) return;
      const sets = Array.isArray(e.setsDetail) && e.setsDetail.length ? e.setsDetail
        : [{ weight: Number(e.weight) || 0, reps: parseInt(e.reps, 10) || 0 }];
      const rir = rirFromRpe(e.rpe);
      // Porté, marche ou mouvement chronométré : le nombre noté est une distance ou une durée
      // (« Farmer carry 30 » = 30 m), pas des répétitions. Base fixe de 10 reps.
      const cat = byId.get(e.id);
      const timed = (cat && unitOf(cat.reps).unit !== "reps") || /carry|farmer|walk|marche|porte/.test(noAccent(e.n));
      const best = sets.reduce((m, st) => {
        const w = Number(st.weight) || 0, r = timed ? 10 : Number(st.reps) || 0;
        return w > 0 && r > 0 && r <= 30 ? Math.max(m, epley(w, r, rir)) : m;
      }, 0);
      if (best > 0) (series[e.id] ||= []).push({ date: s.date, e1: best });
    });
  });
  const out = {};
  Object.entries(series).forEach(([id, list]) => {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const last = list[list.length - 1];
    const recent = list.filter((x) => days(x.date, last.date) <= 60);
    const e1 = Math.max(...recent.map((x) => x.e1));
    // Coupure : -1 % par semaine au-dela de deux semaines sans l'exercice, 15 % au plus.
    const gap = Math.max(0, days(last.date, today));
    const detrain = gap > 14 ? Math.max(0.85, 1 - 0.01 * ((gap - 14) / 7)) : 1;
    out[id] = { e1: Math.round(e1 * detrain * 10) / 10, date: last.date, n: list.length, gap };
  });
  return out;
}

// Profil de repli quand seuls ctx.rms (1RM) et ctx.perf (derniere serie) sont fournis.
export const profileFromCtx = (ctx = {}) => {
  const out = {};
  Object.entries(ctx.rms || {}).forEach(([id, rm]) => { if (Number(rm) > 0) out[id] = { e1: Number(rm), n: 1 }; });
  Object.entries(ctx.perf || {}).forEach(([id, p]) => {
    if (!p || !(p.kg > 0)) return;
    const e1 = epley(p.kg, p.reps || 8, rirFromRpe(p.rpe));
    if (!out[id] || e1 > out[id].e1) out[id] = { e1, n: 1, date: p.date };
  });
  return out;
};

// 1RM estime d'un exercice : le sien, celui d'un jumeau, derive du meme schema, ou catalogue.
export function estimateE1(ex, profile = {}, ctx = {}) {
  if (!ex) return { e1: 0, source: "none" };
  if (profile[ex.id]) return { e1: profile[ex.id].e1, source: "history" };
  const twin = twinIds(ex).find((id) => profile[id] && byId.get(id) && byId.get(id).eq === ex.eq);
  if (twin) return { e1: profile[twin].e1, source: "history" };
  const ref = refE1(ex);
  if (!(ref > 0)) return { e1: 0, source: "none" };
  // Meme geste, meme materiel, autre fiche du catalogue (« Soulevé de terre » / « … conv. »).
  const fam = familyOf(ex);
  const sameFamily = Object.entries(profile).find(([id]) => { const c = byId.get(id); return c && c.eq === ex.eq && familyOf(c) === fam; });
  if (sameFamily) return { e1: sameFamily[1].e1 * 0.97, source: "family" };
  const meta = metaOf(byId.get(ex.id) || ex);
  const pattern = meta.pattern;
  // Ancres : exercices polyarticulaires du meme schema (pas d'isolation ni de porte, qui
  // tiraient l'estimation vers le bas), du meme materiel en priorite.
  const candidates = Object.entries(profile)
    .map(([id, p]) => ({ id, p, c: byId.get(id) }))
    .filter((a) => a.c && a.c.kg > 0 && a.c.eq !== "bw" && familyOf(a.c) !== "carry")
    .filter((a) => { const m = metaOf(a.c); return m.pattern === pattern && (m.tier === "lourd" || m.tier === "compound"); });
  const same = candidates.filter((a) => a.c.eq === ex.eq);
  const anchors = (same.length ? same : candidates)
    .sort((a, b) => String(b.p.date || "").localeCompare(String(a.p.date || "")))
    .slice(0, 5)
    .map((a) => a.p.e1 * Math.max(0.3, Math.min(3, ref / refE1(a.c))));
  const strength = (ctx.strength && (ctx.strength[pattern] || ctx.strength._global)) || ctx.scale || 1;
  const catalog = ref * strength;
  if (anchors.length) {
    anchors.sort((a, b) => a - b);
    const med = anchors[Math.floor(anchors.length / 2)];
    // Premiere fois : un cran sous la derivation, et jamais loin de l'estimation catalogue.
    return { e1: Math.max(catalog * 0.75, Math.min(med * 0.92, catalog * 1.15)), source: "derived" };
  }
  return { e1: catalog * 0.9, source: "catalog" };
}

export const roundLoad = (eq, kg, cap = Infinity) => {
  if (!(kg > 0)) return 0;
  let v;
  if (eq === "kb") {
    const ok = KB_BELLS.filter((b) => b <= cap * 1.04);
    v = (ok.length ? ok : [KB_BELLS[0]]).reduce((b, w) => (Math.abs(w - kg) < Math.abs(b - kg) ? w : b));
    return v;
  }
  const step = eq === "db" ? 2 : 2.5;
  v = Math.round(kg / step) * step;
  if (v > cap) v = Math.floor(cap / step) * step;
  return Math.max(step, v);
};

// RIR selon le role : force 2 (decharge 4), KB 4, metabolique 6.
const rirFor = (role, eq, deload, carry) => (carry ? 2 : role === "pillar" || role === "accessory" ? (deload ? 4 : 2) : eq === "kb" ? 4 : 6);
const isUnilateral = (n) => /bulgare|split|fente|lunge|step-?up|unilateral|single|pistol|une jambe/.test(noAccent(n));

// Charge d'une prescription. reps : "8", "40s", "30m"… (les durees et distances prennent
// les reps de reference du catalogue pour le calcul).
export function loadFor(ex, { reps, role = "accessory", deload = false, factor = 1 } = {}, ctx = {}, profile = null) {
  if (!ex || ex.eq === "bw" || !(ex.kg > 0)) return { kg: 0, source: "bw" };
  const prof = profile || ctx.loadProfile || profileFromCtx(ctx);
  const est = estimateE1(ex, prof, ctx);
  if (!(est.e1 > 0)) return { kg: ex.kg, source: "catalog-raw" };
  const u = unitOf(reps);
  // Porté ou mouvement chronométré : base fixe de 10 reps et peu de réserve (prise, posture).
  const carry = u.unit !== "reps" || familyOf(ex) === "carry";
  const r = !carry && u.value > 0 ? u.value : 10;
  const pct = pctFor(r, rirFor(role, ex.eq, deload, carry));
  const raw = est.e1 * pct * factor;
  return { kg: roundLoad(ex.eq, raw, est.e1 * pctFor(r, 1)), e1: Math.round(est.e1), pct: Math.round(pct * 100), source: est.source };
}

// Coherence dans une seance de force : un unilateral du meme schema que le pilier ne
// depasse pas 60 % de sa charge, ramenee aux memes reps.
export function harmonizeSession(work) {
  const main = work.find((x) => x && x.role === "pillar");
  if (!main || !(main.kg > 0)) return work;
  const mainPattern = metaOf(main).pattern;
  const mainE1 = epley(main.kg, parseInt(main.reps, 10) || 5);
  return work.map((x) => {
    // Une charge tirée de ce que tu as réellement fait n'est jamais rabotée par une estimation.
    if (!x || x === main || !(x.kg > 0) || metaOf(x).pattern !== mainPattern || !isUnilateral(x.n)) return x;
    if (x.loadInfo && (x.loadInfo.source === "history" || x.loadInfo.source === "family")) return x;
    const cap = mainE1 * 0.6 * pctFor(parseInt(x.reps, 10) || 8, 0);
    return x.kg > cap ? { ...x, kg: roundLoad(x.eq, cap, cap), capped: true } : x;
  });
}

// Charge d'un mouvement de Hero : ta capacite aux reps du tour (6 RIR), jamais au-dessus
// de la charge de reference. refEx : exercice du catalogue correspondant.
export function heroKgFor(rx, reps, refEx, ctx = {}) {
  if (!(rx > 0) || !refEx) return null;
  const prof = ctx.loadProfile || profileFromCtx(ctx);
  const est = estimateE1(refEx, prof, ctx);
  if (!(est.e1 > 0)) return null;
  const r = Math.max(1, Math.min(30, Number(reps) || 10));
  const eq = refEx.eq === "kb" ? "kb" : refEx.eq === "db" ? "db" : "bar";
  const kg = roundLoad(eq, Math.min(rx, est.e1 * pctFor(r, 6)), Math.min(rx, est.e1 * pctFor(r, 4)));
  return Math.min(kg, rx);
}
