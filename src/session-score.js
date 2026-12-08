// Note de seance /100 : equilibre execution / intensite / regularite, ressenti marginal.
//
//   score = round( 55*E + 20*I + 15*G + 10*F )
//
//   w_b = minutes prevues du bloc (echauffement, apprentissage, blocs principaux, gainage)
//   c_b = taux de realisation du bloc dans [0,1] (calcul propre a chaque mode, voir blockCompletion)
//   L_b = intensite tenue du bloc dans [0,1] (charge tenue, sinon RPE / RPE cible)
//   E = sum(w_b*c_b) / sum(w_b)                     execution
//   I = sum(w_b*c_b*L_b) / sum(w_b)                 intensite, seulement sur le travail fait
//   G = sum(w_b pour c_b >= 0.8) / sum(w_b)         regularite : part du temps prevu tenue
//   F = mood * E, mood = (global+energy)/10         ressenti, pondere par l'execution
//
// Un bloc non fait (ou non enregistre) vaut c_b = 0 et garde son poids. Les durees ("45s",
// "1 min") et distances ("30m", "250m") ne sont JAMAIS converties en repetitions.

export const W = Object.freeze({exec: 55, intensity: 20, regularity: 15, feel: 10});
export const HELD = 0.8;            // seuil d'un bloc "tenu"
export const REP_SEC = 4;           // tempo d'une repetition chargee en metcon (setup inclus)
export const MOVE_TRANSITION_SEC = 10;
export const RUN_M_PER_SEC = 3;     // course / portage
export const RPE_TARGET = 8;

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

// "10" -> {unit:"reps",value:10} ; "45s" / "1 min" -> {unit:"sec"} ; "30m" -> {unit:"m"} ; "12 cal" -> {unit:"cal"}
export function parseVolume(v) {
  if (typeof v === 'number') return {unit: 'reps', value: v};
  const s = String(v ?? '').trim().toLowerCase().replace(',', '.');
  let m;
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:min|mn|')$/))) return {unit: 'sec', value: Number(m[1]) * 60};
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:s|sec|")$/))) return {unit: 'sec', value: Number(m[1])};
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*km$/))) return {unit: 'm', value: Number(m[1]) * 1000};
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*m$/))) return {unit: 'm', value: Number(m[1])};
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*cal/))) return {unit: 'cal', value: Number(m[1])};
  if ((m = s.match(/^(\d+)/))) return {unit: 'reps', value: Number(m[1])};
  return {unit: 'reps', value: 0};
}

// Seules des repetitions comptent comme repetitions (tonnage, volume).
export const repsOf = (v) => { const p = parseVolume(v); return p.unit === 'reps' ? p.value : 0; };

export function moveSeconds(v) {
  const p = parseVolume(v);
  if (p.unit === 'sec') return p.value;
  if (p.unit === 'm') return p.value / RUN_M_PER_SEC;
  if (p.unit === 'cal') return p.value * 4;
  return (p.value || 8) * REP_SEC;
}

// Reference de tours d'un AMRAP : prescrite, sinon meilleur resultat passe, sinon estimee.
export function amrapRoundsRef(block) {
  if (block.targetRounds > 0) return block.targetRounds;
  if (block.bestRounds > 0) return block.bestRounds;
  const capSec = (block.durationMin || 0) * 60;
  const roundSec = (block.exercises || []).reduce((a, e) => a + moveSeconds(e.reps) + MOVE_TRANSITION_SEC, 0);
  return roundSec > 0 ? Math.max(1, Math.floor(capSec / roundSec)) : 1;
}

// Minutes prevues : sert de poids. Blocs chronometres -> leur duree ; blocs en series -> estimation.
export function blockMinutes(block) {
  if (block.durationMin > 0) return block.durationMin;
  const sec = (block.exercises || []).reduce((a, e) =>
    a + (Number(e.sets) || 1) * (moveSeconds(e.reps) + (Number(e.rest ?? block.restSec) || 0)), 0);
  return Math.max(1, Math.round(sec / 60));
}

// Taux de realisation par mode. `result` est ce que le lecteur a persiste pour ce bloc.
export function blockCompletion(block) {
  const r = block.result || {};
  if (r.status === 'skipped' || !block.result) return 0;
  const kind = block.kind;
  if (kind === 'amrap') {
    const n = (block.exercises || []).length || 1;
    if (r.forTimeSec > 0 && block.targetRounds > 0) return 1; // "pour le temps" termine
    return clamp01(((r.rounds || 0) + (r.extraMoves || 0) / n) / amrapRoundsRef(block));
  }
  if (kind === 'emom' || kind === 'warmup') {
    const total = r.minutesTotal || block.durationMin || 0;
    return total > 0 ? clamp01((r.minutesHeld || 0) / total) : 0;
  }
  // series : classique, superset, circuit, apprentissage, gainage
  return r.setsTarget > 0 ? clamp01((r.setsDone || 0) / r.setsTarget) : 0;
}

// Intensite tenue : rapport de charge moyen sur les series chargees, sinon RPE / cible.
export function blockIntensity(block) {
  const r = block.result || {};
  if (r.loadRatio != null) return clamp01(r.loadRatio);
  if (r.rpe > 0) return clamp01(r.rpe / (block.rpeTarget || RPE_TARGET));
  return 1;
}

export function sessionScore(blocks, feedback) {
  const bs = (blocks || []).map((b) => {
    // scored:false (echauffement) : enregistre mais sans poids dans la note.
    const w = b.scored === false ? 0 : blockMinutes(b), c = blockCompletion(b), L = blockIntensity(b);
    return {id: b.id, kind: b.kind, w, c, L};
  });
  const sw = bs.reduce((a, b) => a + b.w, 0);
  if (sw <= 0) return {score: 0, E: 0, I: 0, G: 0, F: 0, blocks: bs};
  const E = bs.reduce((a, b) => a + b.w * b.c, 0) / sw;
  const I = bs.reduce((a, b) => a + b.w * b.c * b.L, 0) / sw;
  const G = bs.reduce((a, b) => a + (b.c >= HELD ? b.w : 0), 0) / sw;
  const fb = feedback || {};
  const mood = clamp01(((Number(fb.global) || 0) + (Number(fb.energy) || 0)) / 10);
  const F = mood * E;
  const score = Math.round(W.exec * E + W.intensity * I + W.regularity * G + W.feel * F);
  return {score, E, I, G, F, blocks: bs};
}
