// Qualite d'une seance construite par le moteur : ce qu'un coach verifierait avant de la
// donner. Chaque regle est un controle (auditDay) et, quand c'est sur, une correction
// (refineDay). Le moteur appelle refineDay sur chaque seance ; les tests appellent
// auditDay sur tout le programme pour qu'aucune seance incoherente ne passe.
//
// Regles :
//  - DOSE_UNIT    un mouvement cardio se dose en temps, distance ou calories, pas en
//                 repetitions (« corde a sauter × 10 » = 5 secondes de travail) ;
//  - EMOM_OVER    le travail d'une minute d'EMOM doit laisser du repos (45 s au plus) ;
//  - AMRAP_SHORT  un AMRAP doit permettre au moins 3 tours dans le temps imparti ;
//  - STATIONS     au plus un poste fixe (machine, ergometre, barre chargee) par bloc :
//                 on ne traverse pas la salle entre chaque mouvement ;
//  - DUPLICATE    pas deux fois le meme mouvement (meme famille) dans une seance ;
//  - OVERLOAD     seance metabolique : au plus 2 mouvements du meme schema principal.
import { DB } from "./catalog.js";
import { metaOf, noAccent, unitOf } from "./classify.js";

const byId = new Map(DB.map((e) => [e.id, e]));
const EMOM_WORK_MAX = 45;
const AMRAP_MIN_ROUNDS = 3;
const TRANSITION_SEC = 10;

// Famille d'un mouvement : le meme geste sous plusieurs noms ou outils.
const FAMILIES = [
  [/\brdl\b|romanian|roumain|jambes tendues/, "rdl"],
  [/souleve de terre|deadlift/, "deadlift"],
  [/snatch|arrache/, "snatch"],
  [/clean & jerk|clean and jerk|epaule-jete/, "clean_jerk"],
  [/\bclean\b|epaule\b/, "clean"],
  [/swing/, "swing"],
  [/goblet|gobelet/, "goblet_squat"],
  [/front squat/, "front_squat"],
  [/overhead squat/, "overhead_squat"],
  [/bulgare|split squat/, "split_squat"],
  [/fente|lunge/, "lunge"],
  [/step-?up/, "step_up"],
  [/leg press|presse/, "leg_press"],
  [/\bsquat\b/, "squat"],
  [/hip thrust|glute bridge/, "hip_thrust"],
  [/farmer|suitcase|waiter|rack walk|carry|marche/, "carry"],
  [/traction|pull-?up|chin-?up/, "pull_up"],
  [/rowing|\brow\b|tirage/, "row"],
  [/pompe|push-?up/, "push_up"],
  [/dips/, "dips"],
  [/developpe couche|bench|floor press/, "bench"],
  [/press|developpe|militaire/, "press"],
  [/corde a sauter|double-?under/, "rope"],
  [/rameur|rower/, "rower"],
  [/assault|velo|bike/, "bike"],
  [/course|sprint|run/, "run"],
  [/burpee/, "burpee"],
];
export const familyOf = (ex) => {
  const n = noAccent(ex && ex.n);
  for (const [re, f] of FAMILIES) if (re.test(n)) return f;
  return n.replace(/\b(barre|halteres?|haltere|kb|kettlebell|machine|cable|unilateral|alterne|lourd|low rep)\b/g, "").replace(/\s+/g, " ").trim();
};

// Poste : ce qu'il faut aller chercher ou occuper dans la salle.
export const stationOf = (ex) => {
  const n = noAccent(ex && ex.n);
  if (/rameur|rower/.test(n)) return "rower";
  if (/assault|velo|bike/.test(n)) return "bike";
  if (/ski ?erg/.test(n)) return "ski";
  if (/course|tapis|sprint|run/.test(n)) return "run";
  if (ex && ex.eq === "mc") return `machine:${ex.id}`;
  if (ex && ex.eq === "bar") return "barbell";
  return null; // halteres, KB, corde, poids du corps : se deplacent avec soi
};

// Mouvements cardio qui se comptent naturellement en repetitions.
const REP_CARDIO = /burpee|box jump|wall ball|jumping jack|mountain climber/;
const isCardio = (ex) => metaOf(byId.get(ex.id) || ex).pattern === "cardio" || ex.eq === "cd";

// Duree estimee d'une prescription, en secondes de travail.
export const workSeconds = (ex) => {
  const u = unitOf(ex && ex.reps);
  const n = noAccent(ex && ex.n);
  if (u.unit === "sec") return u.value;
  if (u.unit === "cal") return u.value * 4;
  if (u.unit === "m") {
    if (/rameur|rower/.test(n)) return u.value / 4;
    if (/farmer|suitcase|waiter|rack|carry|marche/.test(n)) return u.value / 1.2;
    return u.value / 3.5;
  }
  const reps = u.value || 8;
  const per = /burpee|man maker|thruster|clean & jerk|get-?up/.test(n) ? 4
    : /box jump|corde a sauter|double-?under|jumping/.test(n) ? (/corde|double/.test(n) ? 0.5 : 2.5)
    : ex.eq === "bar" || ex.eq === "mc" ? 3 : ex.eq === "bw" ? 2 : 2.5;
  // Mouvement unilateral (alterne, par cote) : deux fois le travail.
  const uni = !/swing|snatch|clean/.test(n) && /unilateral|alterne|par cote|\/ ?cote|bulgare|fente|lunge|step-?up|single/.test(n) ? 1.6 : 1;
  return reps * per * uni;
};

export function auditDay(day) {
  const issues = [];
  const blocks = Array.isArray(day && day.blocks) ? day.blocks : null;
  const all = blocks ? blocks.flatMap((b) => b.exercises || []) : (day && day.exercises) || [];
  const push = (code, msg, where) => issues.push({ code, msg, where });
  all.forEach((ex) => {
    if (isCardio(ex) && !REP_CARDIO.test(noAccent(ex.n)) && unitOf(ex.reps).unit === "reps") push("DOSE_UNIT", `${ex.n} dosé en répétitions (${ex.reps})`, ex.n);
  });
  if (blocks && day.archetype !== "hero") {
    blocks.forEach((b) => {
      const ex = b.exercises || [];
      if (b.kind === "emom") ex.forEach((e) => { const s = workSeconds(e); if (s > EMOM_WORK_MAX) push("EMOM_OVER", `${e.n} : ~${Math.round(s)} s de travail dans une minute`, b.label); });
      if (b.kind === "amrap" && ex.length) {
        const round = ex.reduce((a, e) => a + workSeconds(e) + TRANSITION_SEC, 0);
        const rounds = (b.durationMin * 60) / round;
        if (rounds < AMRAP_MIN_ROUNDS) push("AMRAP_SHORT", `${b.label} : ~${rounds.toFixed(1)} tours possibles en ${b.durationMin} min`, b.label);
      }
      const fixed = [...new Set(ex.map(stationOf).filter(Boolean))];
      if (fixed.length > 1) push("STATIONS", `${b.label} : ${fixed.length} postes fixes (${fixed.join(", ")})`, b.label);
    });
  }
  if (day && day.archetype !== "hero") {
    const seen = {};
    all.forEach((ex) => { const f = familyOf(ex); if (seen[f]) push("DUPLICATE", `${seen[f]} et ${ex.n} : même mouvement`, ex.n); else seen[f] = ex.n; });
  }
  if (blocks && day.archetype !== "hero") {
    const count = {};
    all.forEach((ex) => { const p = metaOf(byId.get(ex.id) || ex).pattern; if (p !== "cardio" && p !== "core") count[p] = (count[p] || 0) + 1; });
    Object.entries(count).forEach(([p, c]) => { if (c > (day.archetype === "kettlebell" ? 3 : 2)) push("OVERLOAD", `${c} mouvements du schéma ${p}`, p); });
  }
  return issues;
}

// Corrections sures : unites, doses trop longues, AMRAP impossibles. Les problemes de
// choix d'exercices (postes, doublons, surcharge) se reglent a la construction (engine-v5).
export function refineDay(day) {
  if (!day || !Array.isArray(day.blocks) || day.archetype === "hero") return day;
  const blocks = day.blocks.map((b) => {
    let exercises = (b.exercises || []).map((e) => {
      let reps = e.reps;
      if (isCardio(e) && !REP_CARDIO.test(noAccent(e.n)) && unitOf(reps).unit === "reps") reps = b.kind === "emom" ? "30s" : "40s";
      if (b.kind === "emom") {
        const s = workSeconds({ ...e, reps });
        const u = unitOf(reps);
        if (s > EMOM_WORK_MAX && u.value > 0) {
          const k = EMOM_WORK_MAX / s;
          const v = u.unit === "reps" ? Math.max(3, Math.floor(u.value * k)) : Math.max(10, Math.floor(u.value * k / 5) * 5);
          reps = u.unit === "reps" ? String(v) : u.unit === "sec" ? `${v}s` : u.unit === "m" ? `${v}m` : `${v} cal`;
        }
      }
      return reps === e.reps ? e : { ...e, reps, refined: true };
    });
    if (b.kind === "amrap" && exercises.length) {
      const roundOf = (xs) => xs.reduce((a, e) => a + workSeconds(e) + TRANSITION_SEC, 0);
      let guard = 0;
      while ((b.durationMin * 60) / roundOf(exercises) < AMRAP_MIN_ROUNDS && guard++ < 6) {
        exercises = exercises.map((e) => {
          const u = unitOf(e.reps); if (!(u.value > 0)) return e;
          const v = u.unit === "reps" ? Math.max(3, Math.round(u.value * 0.8)) : Math.max(10, Math.round(u.value * 0.8 / 5) * 5);
          const reps = u.unit === "reps" ? String(v) : u.unit === "sec" ? `${v}s` : u.unit === "m" ? `${v}m` : `${v} cal`;
          return { ...e, reps, refined: true };
        });
      }
    }
    return { ...b, exercises };
  });
  return { ...day, blocks, exercises: blocks.flatMap((b) => b.exercises) };
}
