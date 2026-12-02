import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLoadProfile, loadFor, heroKgFor, harmonizeSession, epley, pctFor} from '../src/load-model.js';
import {buildV5Program} from '../src/engine-v5.js';
import {DB} from '../src/catalog.js';

const ex = (id) => DB.find((e) => e.id === id);
const FULL = ['bar', 'db', 'kb', 'mc', 'cd', 'bw'];
// Historique type (anonymisé) : soulevé de terre 82,5 × 3, bulgare 65 × 6, farmer 32 kg sur 30 m, développé 65 × 4.
const sessions = [
  {date: '2026-10-05', exercises: [{id: 'bb16', n: 'Squat bulgare barre', weight: 65, reps: 6, completedSets: 3}]},
  {date: '2026-11-02', exercises: [{id: 'bb01', n: 'Développé couché barre', weight: 65, reps: 4, completedSets: 5}]},
  {date: '2026-11-03', exercises: [{id: 'bb04', n: 'Soulevé de terre conv.', weight: 82.5, reps: 3, completedSets: 5},
    {id: 'kb10', n: 'Farmer Carry KB', weight: 32, reps: 30, completedSets: 4}]},
];
const profile = buildLoadProfile(sessions, {now: '2026-12-02'});

test('aucune charge du programme ne laisse moins d’une répétition en réserve', () => {
  const program = buildV5Program({equipment: FULL, total: 60, loadProfile: profile});
  const over = [];
  program.forEach((d) => (d.exercises || []).forEach((e) => {
    if (!e.loadInfo || !/^\d+$/.test(String(e.reps)) || e.eq === 'kb') return;
    const max = e.loadInfo.e1 * pctFor(Number(e.reps), 1);
    if (e.kg > max + 2.5) over.push(`${d.label} : ${e.n} ${e.sets}×${e.reps} à ${e.kg} kg (1RM ${e.loadInfo.e1})`);
  }));
  assert.deepEqual(over, []);
});

test('un 5 × 4 au soulevé de terre reste autour de 80 % du maximum estimé, jamais à 96 %', () => {
  const l = loadFor(ex('bb04'), {reps: '4', role: 'pillar'}, {}, profile);
  assert.ok(l.kg / l.e1 <= 0.86, `${l.kg} kg pour un 1RM de ${l.e1}`);
  assert.ok(l.kg >= 60, `${l.kg} kg : trop prudent`);
});

test('l’historique réel prime : le bulgare fait à 65 × 6 n’est pas raboté par une estimation', () => {
  const bulgare = {...ex('bb16'), ...loadFor(ex('bb16'), {reps: '8', role: 'accessory'}, {}, profile), reps: '8', role: 'accessory',
    loadInfo: {source: 'history'}};
  const main = {...ex('bb03'), kg: 60, reps: '5', role: 'pillar'};
  const out = harmonizeSession([main, bulgare]);
  assert.equal(out[1].kg, bulgare.kg);
  assert.ok(bulgare.kg >= 50, `bulgare à ${bulgare.kg} kg`);
});

test('un unilatéral sans historique reste sous 60 % du mouvement principal', () => {
  const lunge = {...ex('db11'), kg: 40, reps: '8', role: 'accessory', loadInfo: {source: 'derived'}};
  const main = {...ex('bb03'), kg: 60, reps: '5', role: 'pillar'};
  const out = harmonizeSession([main, lunge]);
  assert.ok(out[1].kg <= epley(60, 5) * 0.6, `fentes à ${out[1].kg} kg`);
});

test('un porté se calcule sur la distance, pas sur « 30 répétitions »', () => {
  const l = loadFor(ex('kb10'), {reps: '30m', role: 'density'}, {}, profile);
  assert.ok(l.kg >= 24, `farmer carry à ${l.kg} kg alors que 32 kg sont tenus`);
});

test('Hero : jamais au-dessus de la référence, et ramené à la capacité aux reps du tour', () => {
  const kg = heroKgFor(102, 6, ex('bb04'), {loadProfile: profile});
  assert.ok(kg <= 102);
  assert.ok(kg <= profile.bb04.e1 * pctFor(6, 4) + 2.5, `${kg} kg × 6 par tour pour un 1RM de ${profile.bb04.e1}`);
});

test('après une coupure, le maximum estimé baisse (1 % par semaine au-delà de deux semaines)', () => {
  const fresh = buildLoadProfile(sessions, {now: '2026-11-05'}).bb04.e1;
  const later = buildLoadProfile(sessions, {now: '2027-01-15'}).bb04.e1;
  assert.ok(later < fresh && later >= fresh * 0.85, `${fresh} → ${later}`);
});
