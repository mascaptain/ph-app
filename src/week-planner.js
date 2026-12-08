// Planificateur de semaine (objectif hybride).
//
// Avant : le programme etait une boucle fixe de 5 seances (haut, KB, Hero, jambes,
// conditionnement) qui avancait d'une case par seance faite, sans regarder le calendrier.
// Avec un rythme reel irregulier, la force revenait une fois par mois ; un echange de
// cases pouvait poser deux KB ou deux « Force haut » d'affilee.
//
// Ici, chaque semaine est construite a partir des jours REELLEMENT disponibles, de ce qui
// est deja fait, des jours choisis a la main, et des seances des jours precedents :
//   1. un quota de seances par type, fixe par l'objectif et le nombre de creneaux ;
//   2. des regles dures (jamais deux seances du meme type ou deux seances lourdes pour les
//      jambes deux jours de suite) ;
//   3. un score qui place les seances de force tot dans la semaine et apres un jour calme,
//      et qui evite d'enchainer les sollicitations d'un meme groupe.
// La semaine est recalculee a chaque changement : jour manque, jour deplace, creneau ajoute.

export const ARCHETYPES = ["strength_upper", "strength_lower", "kettlebell", "hero", "conditioning"];

export const ARCHETYPE_LABEL = {
  strength_upper: "Force - Haut du corps",
  strength_lower: "Force - Jambes",
  kettlebell: "Kettlebell - Corps entier",
  hero: "Hero - Corps entier",
  conditioning: "Conditionnement - Corps entier",
};

// Sollicitation de chaque type (0 a 3) : jambes / chaine posterieure, haut du corps, systeme
// nerveux (charges lourdes ou intensite maximale). Sert a espacer les seances proches.
export const STRESS = {
  strength_upper: { lower: 0, upper: 3, cns: 3 },
  strength_lower: { lower: 3, upper: 0, cns: 3 },
  kettlebell: { lower: 2, upper: 2, cns: 1 },
  hero: { lower: 3, upper: 2, cns: 2 },
  conditioning: { lower: 2, upper: 1, cns: 1 },
};

// Types de seance d'apres l'intitule enregistre, y compris les anciens noms (v3/v4).
export const archetypeOfSession = (s) => {
  if (!s) return null;
  const blocks = s.feedback && s.feedback.workout && s.feedback.workout.blocks;
  if (s.feedback && s.feedback.workout && s.feedback.workout.tag && /^hero:/.test(s.feedback.workout.tag)) return "hero";
  const l = String(s.day_label || s.dayLabel || s.session_type || "").toLowerCase();
  if (/hero/.test(l)) return "hero";
  if (/kettlebell|\bkb\b/.test(l)) return "kettlebell";
  if (/conditionnement|metcon|cardio/.test(l)) return "conditioning";
  if (/haut du corps|push|pector|bench|pouss/.test(l)) return "strength_upper";
  if (/jambe|legs|lower|squat|full power/.test(l)) return "strength_lower";
  if (Array.isArray(blocks) && blocks.some((b) => b && b.heroId)) return "hero";
  return null;
};

// Quota hebdomadaire. Hybride = force + conditionnement : deux seances de force des trois
// creneaux, une troisieme a partir de six ; le reste en metabolique, sans doublon de type.
export const weeklyQuota = (goal, slots) => {
  const n = Math.max(0, Math.min(7, slots | 0));
  if (n === 0) return [];
  if (n === 1) return ["conditioning"];
  if (n === 2) return ["strength_lower", "strength_upper"];
  const q = ["strength_upper", "strength_lower"];
  const metcon = ["conditioning", "kettlebell", "hero"];
  if (n >= 6) q.push("strength_lower");
  let k = 0;
  while (q.length < n) { q.push(metcon[k % metcon.length]); k++; }
  return q;
};

const dayGap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Score d'une semaine complete (jours de la semaine + seances des 3 jours precedents).
// Retourne {hard, soft, notes} : hard = regles cassees, soft = penalites de confort.
export const scoreWeek = (timeline) => {
  let hard = 0, soft = 0;
  const notes = [];
  const items = timeline.filter((t) => t.archetype).sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1], b = items[i];
    const gap = dayGap(a.date, b.date);
    if (gap > 2) continue;
    const sa = STRESS[a.archetype], sb = STRESS[b.archetype];
    if (!sa || !sb) continue;
    if (gap === 1 && a.archetype === b.archetype) { hard++; notes.push(`${ARCHETYPE_LABEL[a.archetype]} deux jours de suite (${a.date}, ${b.date})`); }
    if (gap === 1 && sa.lower >= 3 && sb.lower >= 3) { hard++; notes.push(`jambes lourdes deux jours de suite (${a.date}, ${b.date})`); }
    if (gap === 1) {
      soft += Math.max(0, sa.lower + sb.lower - 3) + Math.max(0, sa.upper + sb.upper - 3) + Math.max(0, sa.cns + sb.cns - 4);
      // Une seance de force se fait fraiche : pas le lendemain d'un Hero ou d'une KB.
      if (/^strength/.test(b.archetype) && (a.archetype === "hero" || a.archetype === "kettlebell")) soft += 2;
    } else if (gap === 2 && a.archetype === b.archetype && /^strength/.test(a.archetype)) {
      soft += 1;
    }
  }
  return { hard, soft, notes };
};

const permutations = (arr) => {
  if (arr.length <= 1) return [arr.slice()];
  const out = [], seen = new Set();
  arr.forEach((x, i) => {
    if (seen.has(x)) return; seen.add(x);
    permutations(arr.slice(0, i).concat(arr.slice(i + 1))).forEach((p) => out.push([x, ...p]));
  });
  return out;
};

// slots : [{idx, date, available}] pour les 7 jours (lundi = 0).
// done : {idx: archetype} seances deja faites cette semaine.
// pins : {idx: archetype} jours choisis a la main (respectes, le reste s'adapte).
// recent : [{date, archetype}] seances des jours precedant la semaine.
// todayIdx : jours < todayIdx sans seance sont passes (manques) et ne recoivent rien.
// lastByType : {archetype: date} derniere fois que chaque type a ete fait (departage).
// avoidToday : types deconseilles pour la seance du jour (etat du jour : reprise, surcharge).
export function planWeek({ goal = "hybride", slots = [], done = {}, pins = {}, recent = [], todayIdx = 0, lastByType = {}, avoidToday = [] } = {}) {
  const available = slots.filter((s) => s.available);
  const quota = weeklyQuota(goal, available.length);
  // Ce qui est fait ou epingle consomme le quota ; un type fait en plus ne le casse pas.
  const remaining = quota.slice();
  const consume = (a) => { const i = remaining.indexOf(a); if (i >= 0) remaining.splice(i, 1); };
  Object.values(done).forEach(consume);
  const free = [];
  available.forEach((s) => {
    if (done[s.idx]) return;
    if (pins[s.idx]) { consume(pins[s.idx]); return; }
    if (s.idx < todayIdx) return; // creneau passe et manque : sa seance est redistribuee
    free.push(s);
  });
  // Plus de seances a placer que de creneaux libres (jours manques, rythme reel plus bas
  // que prevu) : on place d'abord le type le plus en retard (jours depuis sa derniere seance),
  // avec trois jours d'avance pour la force. Avec 1 ou 2 seances par semaine, force et
  // metabolique alternent ainsi au lieu que l'un des deux disparaisse.
  const ref = (free[0] && free[0].date) || (slots[0] && slots[0].date) || "";
  const overdue = (a) => (lastByType[a] && ref ? Math.max(0, dayGap(lastByType[a], ref)) : 999) + (/^strength/.test(a) ? 3 : 0);
  remaining.sort((a, b) => overdue(b) - overdue(a) || ARCHETYPES.indexOf(a) - ARCHETYPES.indexOf(b));
  // Les seances de force du quota passent d'abord tant qu'elles ne sont pas faites cette
  // semaine : un jour manque ne doit jamais faire sauter la force au profit d'un
  // metabolique tres en retard (une KB de septembre evinçait la 2e seance de force).
  // La priorite a la force sert seulement a choisir ce qui est garde ; l'ordre de placement
  // reste celui du « plus en retard » (sinon, a 1-2 seances par semaine, tout devient force).
  const keepOrder = [...remaining.filter((a) => /^strength/.test(a)), ...remaining.filter((a) => !/^strength/.test(a))];
  const kept = keepOrder.slice(0, free.length);
  const dropped = keepOrder.slice(free.length);
  let toPlace = remaining.filter((a, i) => { const k = kept.indexOf(a); if (k < 0) return false; kept.splice(k, 1); return true; });
  // Moins de seances que de creneaux : on complete par du metabolique non encore present.
  const metconFill = ["conditioning", "kettlebell", "hero"];
  let f = 0;
  while (toPlace.length < free.length && f < 12) {
    const a = metconFill[f % metconFill.length]; f++;
    const used = new Set([...Object.values(done), ...Object.values(pins), ...toPlace]);
    if (!used.has(a) || f > 3) toPlace.push(a);
  }
  const fixed = [
    ...recent.map((r) => ({ date: r.date, archetype: r.archetype })),
    ...slots.filter((s) => done[s.idx]).map((s) => ({ date: s.date, archetype: done[s.idx] })),
    ...slots.filter((s) => !done[s.idx] && pins[s.idx]).map((s) => ({ date: s.date, archetype: pins[s.idx] })),
  ];
  let best = null;
  for (const perm of permutations(toPlace)) {
    const timeline = fixed.concat(free.map((s, i) => ({ date: s.date, archetype: perm[i] })));
    const sc = scoreWeek(timeline);
    // Preference : le type le plus en retard passe en premier. Si un jour saute, c'est ce
    // qui manquait le plus qui a deja ete fait (force et metabolique restent equilibres).
    const rank = (a) => toPlace.indexOf(a);
    const early = free.reduce((acc, s, i) => acc + rank(perm[i]) * (free.length - i) * 0.25, 0);
    const avoidPenalty = free.reduce((acc, s, i) => acc + (s.idx === todayIdx && avoidToday.includes(perm[i]) ? 30 : 0), 0);
    const total = sc.hard * 100 + sc.soft + early + avoidPenalty;
    if (!best || total < best.total) best = { total, perm, sc };
  }
  const plan = {};
  slots.forEach((s) => { if (done[s.idx]) plan[s.idx] = { archetype: done[s.idx], status: "done" }; });
  slots.forEach((s) => { if (!done[s.idx] && pins[s.idx]) plan[s.idx] = { archetype: pins[s.idx], status: "pinned" }; });
  if (best) free.forEach((s, i) => { plan[s.idx] = { archetype: best.perm[i], status: "planned" }; });
  const check = best ? best.sc : scoreWeek(fixed);
  return { plan, quota, dropped, hardViolations: check.hard, notes: check.notes };
}

// ─── File du programme ───────────────────────────────────────────────────────
// Regle : une seance non faite se repousse sur le prochain creneau programme, et tout ce qui
// suit glisse d'autant. Le programme est une suite fixe ; seules les seances FAITES la font
// avancer (un jour manque ne fait rien sauter, rien ne change d'un jour a l'autre).
// L'ordre du cycle ne pose jamais deux seances du meme type, ni deux seances lourdes pour les
// jambes, l'une derriere l'autre.
export const CYCLE = ["strength_upper", "strength_lower", "kettlebell", "conditioning", "hero"];

// days : jours dans l'ordre chronologique {date, available, done (type fait ce jour ou null),
// past (jour passe)}. lastDone : type de la derniere seance avant le premier jour.
// pins : {date: type} jours choisis a la main (le type choisi passe ce jour-la, la file reprend
// ensuite la ou elle en etait).
export function queuePlan({ days = [], lastDone = null, pins = {}, cycle = CYCLE } = {}) {
  const n = cycle.length;
  let ptr = lastDone && cycle.includes(lastDone) ? (cycle.indexOf(lastDone) + 1) % n : 0;
  const plan = {};
  days.forEach((d) => {
    if (d.done) {
      plan[d.date] = { archetype: d.done, status: "done" };
      // La suite reprend apres le type reellement fait, meme fait dans le desordre.
      if (cycle.includes(d.done)) ptr = (cycle.indexOf(d.done) + 1) % n;
      return;
    }
    if (!d.available || d.past) return; // repos, ou creneau passe : la seance attend le suivant
    const pin = pins[d.date];
    if (pin && cycle.includes(pin)) {
      plan[d.date] = { archetype: pin, status: "pinned" };
      if (pin === cycle[ptr]) ptr = (ptr + 1) % n;
      return;
    }
    plan[d.date] = { archetype: cycle[ptr], status: "planned" };
    ptr = (ptr + 1) % n;
  });
  return plan;
}
