// Recalcule la note de toutes les seances historiques (lecture seule, depuis demo/fixture.json,
// copie md5-verifiee de la table sessions). Usage : node scripts/score-history.mjs [fixture]
import {readFileSync} from 'node:fs';
import {sessionScore} from '../src/session-score.js';
import {legacyBlocks} from '../src/session-score-legacy.js';
const fx = JSON.parse(readFileSync(process.argv[2] || new URL('../demo/fixture.json', import.meta.url)));
const all = [...fx.sessions, ...(fx.replayed_session_original || [])].sort((a, b) => a.date.localeCompare(b.date));
const rows = all.map((s) => {
  const {blocks, approx} = legacyBlocks(s);
  const r = sessionScore(blocks, s.feedback);
  return {date: s.date, mode: s.mode, old: s.score, new: r.score,
    E: +r.E.toFixed(2), I: +r.I.toFixed(2), G: +r.G.toFixed(2), F: +r.F.toFixed(2),
    blocs: r.blocks.map((b) => `${b.kind}:${b.c.toFixed(2)}`).join(' '), approx: approx.join('; ')};
});
console.table(rows);
const avg = (k) => (rows.filter((r) => r[k] != null).reduce((a, r) => a + r[k], 0) / rows.filter((r) => r[k] != null).length).toFixed(1);
console.log('moyenne ancienne', avg('old'), '| moyenne nouvelle', avg('new'));
