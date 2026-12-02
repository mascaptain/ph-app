// Fatigue et progres (couche 4 du moteur).
//
// Avant : aucune mesure de charge d'entrainement, une decharge fixe en semaine 10 quelle
// que soit la fatigue, et une reprise apres quatre semaines d'arret aux charges d'avant.
//
// Ici :
//  - charge d'une seance = intensite ressentie (bilan 1-5, ramene a un RPE /10) × minutes ;
//  - charge aigue (7 derniers jours) rapportee a la charge chronique (moyenne hebdomadaire
//    des 28 derniers jours) ;
//  - etat du jour : reprise (plus de 10 jours d'arret), surcharge (charge aigue > 1,5 × la
//    chronique, ou deux seances de suite tres dures), decharge (quatre semaines chargees
//    d'affilee et ressenti eleve), sinon normal ;
//  - l'etat ajuste la seance (volume, charges, duree) et le choix du type de seance ;
//  - les resultats d'AMRAP / EMOM font evoluer les doses du metabolique.

const DAY = 86400000;
const dateAdd = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);
const gap = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY);

// RPE de seance : bilan « intensite » 1-5 → 2-10 ; a defaut, moyenne des RPE d'exercice.
export const sessionRpe = (s) => {
  const g = Number(s && s.feedback && s.feedback.global);
  if (g >= 1 && g <= 5) return g * 2;
  const rpes = ((s && s.exercises) || []).map((e) => Number(e && e.rpe)).filter((x) => x >= 1 && x <= 10);
  return rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : 6;
};
export const sessionMinutes = (s) => {
  const m = Number(s && (s.duration_seconds ?? s.duration)) / 60;
  return m > 0 ? Math.min(120, m) : 45;
};
export const sessionLoad = (s) => Math.round(sessionRpe(s) * sessionMinutes(s));

// Charge aigue / chronique au jour `today` (seances strictement avant aujourd'hui).
export function loadState(sessions = [], today) {
  const past = (sessions || []).filter((s) => s && s.date && s.date < today).sort((a, b) => a.date.localeCompare(b.date));
  const sum = (from) => past.filter((s) => s.date >= from).reduce((a, s) => a + sessionLoad(s), 0);
  const acute = sum(dateAdd(today, -7));
  // Plancher de la charge chronique : au moins deux seances « types » par semaine. Juste
  // apres une coupure, la moyenne des 28 jours est presque nulle et le rapport explosait.
  const loads = past.slice(-10).map(sessionLoad).sort((a, b) => a - b);
  const typical = loads.length ? loads[Math.floor(loads.length / 2)] : 0;
  const chronic = Math.max(sum(dateAdd(today, -28)) / 4, typical * 2);
  const last = past[past.length - 1];
  return {
    acute, chronic: Math.round(chronic), ratio: chronic > 0 ? Math.round((acute / chronic) * 100) / 100 : null,
    daysSinceLast: last ? gap(last.date, today) : null, last2Rpe: past.slice(-2).map(sessionRpe), past,
  };
}

// Etat du jour et ajustements. sinceReturn : seances deja faites depuis la reprise.
export function readiness(sessions = [], today) {
  const st = loadState(sessions, today);
  const base = { state: "normal", volume: 1, intensity: 1, avoid: [], label: "", detail: "", ...st };
  delete base.past;
  if (st.daysSinceLast == null) return { ...base, state: "debut", volume: 0.85, intensity: 0.9, avoid: ["hero"],
    label: "Première séance", detail: "Volume et charges un cran en dessous pour démarrer." };
  // Reprise : la premiere seance apres plus de 10 jours, et la suivante si elle suit de pres.
  const breaks = [];
  for (let i = 1; i < st.past.length; i++) if (gap(st.past[i - 1].date, st.past[i].date) > 10) breaks.push(i);
  const lastBreak = breaks.length ? breaks[breaks.length - 1] : -1;
  const sinceReturn = lastBreak >= 0 ? st.past.length - lastBreak : Infinity;
  if (st.daysSinceLast > 10) {
    const weeks = Math.round(st.daysSinceLast / 7);
    return { ...base, state: "reprise", volume: 0.7, intensity: 0.9, avoid: ["hero", "kettlebell"],
      label: `Reprise après ${st.daysSinceLast} jours`,
      detail: `${weeks >= 2 ? `${weeks} semaines` : "Plus de 10 jours"} sans séance : volume −30 %, charges −10 %, pas de Hero aujourd'hui.` };
  }
  if (sinceReturn === 1 && st.daysSinceLast <= 4) {
    return { ...base, state: "reprise", volume: 0.85, intensity: 0.95, avoid: ["hero"],
      label: "Reprise, 2ᵉ séance", detail: "Encore un cran en dessous : volume −15 %, charges −5 %." };
  }
  if ((st.ratio != null && st.ratio > 1.5 && st.acute > 300) || (st.last2Rpe.length === 2 && st.last2Rpe.every((r) => r >= 9))) {
    return { ...base, state: "surcharge", volume: 0.8, intensity: 0.95, avoid: ["hero"],
      label: "Charge élevée", detail: `Charge des 7 derniers jours ${st.ratio != null ? `${st.ratio} × ta moyenne` : "très haute"} : volume −20 %, charges −5 %.` };
  }
  // Decharge : quatre semaines pleines d'affilee (3 seances ou plus) avec un ressenti eleve.
  const weeks = [0, 1, 2, 3].map((w) => st.past.filter((s) => s.date >= dateAdd(today, -7 * (w + 1)) && s.date < dateAdd(today, -7 * w)));
  if (weeks.every((w) => w.length >= 3) && weeks.flat().reduce((a, s) => a + sessionRpe(s), 0) / weeks.flat().length >= 7.5) {
    return { ...base, state: "decharge", volume: 0.6, intensity: 0.85, avoid: ["hero"],
      label: "Semaine de décharge", detail: "Quatre semaines chargées d'affilée : volume −40 %, charges −15 % pour récupérer." };
  }
  return base;
}

const KB_BELLS = [6, 8, 10, 12, 16, 20, 24, 28, 32];
const roundKg = (eq, kg) => {
  if (!(kg > 0)) return 0;
  if (eq === "kb") return KB_BELLS.filter((b) => b <= kg + 0.5).pop() || KB_BELLS[0];
  const step = eq === "db" ? 2 : 2.5;
  // Au plus proche pour barre et halteres (une baisse de 10 % reste une baisse de 10 %) ;
  // KB : la cloche inferieure, l'ecart entre deux cloches etant trop grand.
  return Math.max(step, Math.round(kg / step) * step);
};
const scaleDose = (reps, k) => {
  const t = String(reps ?? "");
  const m = t.match(/^(\d+(?:\.\d+)?)(.*)$/);
  if (!m || k === 1) return reps;
  const v = Number(m[1]), unit = m[2] || "";
  const nv = /s|m|cal/i.test(unit) ? Math.max(10, Math.round((v * k) / 5) * 5) : Math.max(3, Math.round(v * k));
  return `${nv}${unit}`;
};

// Progression du metabolique : dernier resultat d'un bloc du meme intitule.
// Bloc tenu (≥ 100 %) avec un ressenti ≤ 8 → doses +10 % ; bloc a moins de 60 % → −10 %.
export function metconTrend(sessions = [], label) {
  const hits = [];
  (sessions || []).forEach((s) => {
    const blocks = s && s.feedback && s.feedback.workout && s.feedback.workout.blocks;
    const detail = s && s.feedback && s.feedback.scoreDetail && s.feedback.scoreDetail.blocks;
    (blocks || []).forEach((b) => {
      if (!b || b.label !== label || !b.result) return;
      const d = (detail || []).find((x) => x.label === label);
      if (d) hits.push({ date: s.date, c: d.c, rpe: sessionRpe(s) });
    });
  });
  if (!hits.length) return 1;
  const last = hits.sort((a, b) => a.date.localeCompare(b.date))[hits.length - 1];
  if (last.c >= 1 && last.rpe <= 8) return 1.1;
  if (last.c < 0.6) return 0.9;
  return 1;
}

// Applique l'etat du jour a une seance : series, charges, doses et duree des blocs.
export function adaptDay(day, ready, sessions = []) {
  if (!day || !ready) return day;
  const v = ready.volume || 1, k = ready.intensity || 1;
  const adaptEx = (e, doseK = 1) => ({
    ...e,
    ...(typeof e.sets === "number" && e.sets > 1 && v < 1 ? { sets: Math.max(2, Math.round(e.sets * v)) } : {}),
    ...(e.kg > 0 && k < 1 ? { kg: roundKg(e.eq, e.kg * k), adapted: true } : {}),
    ...(doseK !== 1 ? { reps: scaleDose(e.reps, doseK) } : {}),
  });
  if (Array.isArray(day.blocks) && day.blocks.length) {
    const blocks = day.blocks.map((b) => {
      const trend = day.archetype === "hero" ? 1 : metconTrend(sessions, b.label);
      const dur = v < 1 && day.archetype !== "hero" ? Math.max(8, Math.round((b.durationMin * v) / (b.kind === "emom" ? Math.max(1, b.exercises.length) : 1)) * (b.kind === "emom" ? Math.max(1, b.exercises.length) : 1)) : b.durationMin;
      const exercises = (b.exercises || []).map((e) => adaptEx(e, trend));
      return { ...b, durationMin: dur, ...(b.kind === "emom" ? { rounds: Math.max(1, Math.round(dur / Math.max(1, exercises.length))) } : {}), exercises, ...(trend !== 1 ? { trend } : {}) };
    });
    const work = blocks.reduce((a, b) => a + b.durationMin, 0);
    const extra = (day.totalMin || 0) - (day.blocks.reduce((a, b) => a + b.durationMin, 0));
    return { ...day, blocks, exercises: blocks.flatMap((b) => b.exercises), totalMin: work + Math.max(0, extra), readiness: ready };
  }
  return { ...day, exercises: (day.exercises || []).map((e) => adaptEx(e)), readiness: ready };
}
