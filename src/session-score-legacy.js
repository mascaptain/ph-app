// Reconstitue des blocs avec resultat a partir d'une ligne `sessions` HISTORIQUE (avant que le
// lecteur ne persiste un resultat par bloc). Sert a recalculer l'historique sans ecrire en base.
// Approximations assumees (signalees par `approx`) :
//  - l'unite des volumes n'a pas ete enregistree (x122 "45s" -> 45) : on la devine (cardio <100 = s,
//    cardio >=100 ou portage = m) ;
//  - AMRAP : tours = min des series par mouvement, mouvements en plus = mouvements au-dela ;
//  - blocs sans duree enregistree : 15 min ;
//  - les blocs auxiliaires (echauffement, apprentissage, gainage) n'ont jamais ete enregistres :
//    ils sont absents de l'historique (on ne peut ni les compter faits ni les compter a 0).

const CARRY = /carry|portage|farmer/i;
export function guessVolume(e) {
  const v = Number(e.reps) || 0;
  const m = String(e.m || '');
  if (CARRY.test(String(e.n || '')) || /Trapèzes · Core/.test(m)) return `${v}m`;
  if (/cardio/i.test(m)) return v >= 100 ? `${v}m` : `${v}s`;
  return v;
}

export function legacyBlocks(s) {
  const ex = s.exercises || [];
  const wb = ((s.feedback || {}).workout || {}).blocks || [];
  const approx = [];
  if (!ex.length) return {blocks: [], approx: ['aucun exercice enregistre']};
  const hasIdx = ex.some((e) => e.blockIdx != null);
  const mode = s.mode || 'classique';
  if (hasIdx && (mode === 'amrap' || mode === 'emom' || wb.length)) {
    const idxs = [...new Set(ex.map((e) => e.blockIdx))].sort((a, b) => a - b);
    approx.push('unites devinees');
    const blocks = idxs.map((bi) => {
      const meta = wb[bi] || {};
      const es = ex.filter((e) => e.blockIdx === bi);
      const kind = meta.kind || mode;
      const durationMin = meta.durationMin || 15;
      if (!meta.durationMin) approx.push(`bloc ${bi + 1} duree supposee 15 min`);
      const rpes = es.map((e) => e.rpe).filter(Boolean);
      const rpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : 0;
      const done = es.map((e) => e.completedSets || 0);
      const exercises = es.map((e) => ({id: e.id, reps: guessVolume(e)}));
      let result;
      if (kind === 'amrap') {
        const rounds = Math.min(...done);
        result = {rounds, extraMoves: done.filter((d) => d > rounds).length, rpe};
      } else {
        result = {minutesHeld: done.reduce((a, b) => a + b, 0), minutesTotal: durationMin, rpe};
      }
      if (done.every((d) => d === 0)) result = {status: 'skipped'};
      return {id: `b${bi}`, kind, durationMin, exercises, result, label: meta.label};
    });
    return {blocks, approx};
  }
  // Seance en series (classique ou metcon ancien format sans blocs).
  const setsDone = ex.reduce((a, e) => a + (e.completedSets || 0), 0);
  let setsTarget = Number(s.target_sets) || 0;
  if (!setsTarget) { setsTarget = mode === 'classique' || mode == null ? setsDone : ex.length * 4; approx.push('prescrit inconnu'); }
  let loadRatio = null;
  if (Number(s.target_kg) > 0 && s.target_sets > 0 && setsDone > 0 && (mode === 'classique' || mode == null)) {
    loadRatio = (Number(s.total_kg) / setsDone) / (Number(s.target_kg) / Number(s.target_sets));
  }
  const exercises = ex.map((e) => ({id: e.id, reps: guessVolume(e), sets: Math.max(1, Math.round(setsTarget / ex.length)), rest: 90}));
  return {blocks: [{id: 'main', kind: 'series', exercises, result: {setsDone, setsTarget, ...(loadRatio != null ? {loadRatio} : {})}}], approx};
}
