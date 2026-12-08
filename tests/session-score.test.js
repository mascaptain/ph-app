import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sessionScore, repsOf, parseVolume, amrapRoundsRef, blockCompletion} from '../src/session-score.js';
import {legacyBlocks} from '../src/session-score-legacy.js';

const tue = JSON.parse(readFileSync(new URL('./fixtures/session-2026-12-01.json', import.meta.url)));
const fb = {global: 4, energy: 4};

// Mardi 01/12 tel que prescrit par engine-v5 + blocs aux, avec ce qui a ete reellement enregistre.
const B1 = {id: 'b0', kind: 'amrap', durationMin: 15, exercises: [{reps: '45s'}, {reps: 10}, {reps: 10}], result: {rounds: 5, extraMoves: 0, rpe: 8}};
const B2 = {id: 'b1', kind: 'emom', durationMin: 15, exercises: [{reps: 8}, {reps: 10}, {reps: '35s'}], result: {minutesHeld: 12, minutesTotal: 15, rpe: 8}};
const B3 = {id: 'b2', kind: 'amrap', durationMin: 15, exercises: [{reps: 10}, {reps: '30m'}, {reps: 10}], result: {status: 'skipped'}};
const WARM = {id: 'warmup', kind: 'emom', durationMin: 5, exercises: Array(5).fill({reps: '60s'}), result: null};
const SKILL = {id: 'skill_muscleup', kind: 'series', exercises: [{sets: 5, reps: 5, rest: 90}], result: null};
const CORE = {id: 'abs', kind: 'series', durationMin: 6, exercises: [{sets: 3, reps: '30s'}, {sets: 3, reps: '20s'}], result: null};
const fullTuesday = [WARM, SKILL, B1, B2, B3, CORE];

test('durees et distances ne sont jamais des reps', () => {
  assert.equal(repsOf('45s'), 0); assert.equal(repsOf('30m'), 0); assert.equal(repsOf('1 min'), 0);
  assert.equal(repsOf('250m'), 0); assert.equal(repsOf('10'), 10); assert.equal(repsOf(12), 12);
  assert.deepEqual(parseVolume('30m'), {unit: 'm', value: 30});
});

test('mardi 01/12 : tous les blocs, aux non enregistres = 0', () => {
  const r = sessionScore(fullTuesday, fb);
  console.log('mardi complet', r.score, r.blocks.map((b) => `${b.id}:w${b.w} c${b.c.toFixed(2)}`).join(' '));
  assert.ok(r.score < 50, `score ${r.score}`);
});

test('mardi 01/12 : blocs principaux seuls (comparable a l historique)', () => {
  const r = sessionScore([B1, B2, B3], fb);
  console.log('mardi principaux', r.score, {E: r.E.toFixed(3), I: r.I.toFixed(3), G: r.G.toFixed(3), F: r.F.toFixed(3)});
  assert.ok(r.score <= 65 && r.score < 94);
});

test('reconstitution depuis la ligne Supabase du 01/12', () => {
  const {blocks, approx} = legacyBlocks(tue);
  const r = sessionScore(blocks, tue.feedback);
  console.log('legacy 01/12', r.score, approx, r.blocks.map((b) => `${b.id}:c${b.c.toFixed(2)}`).join(' '));
  assert.equal(blockCompletion(blocks[2]), 0);
  assert.ok(r.score < 94);
});

test('un bloc a 0 baisse la note', () => {
  const done = {...B3, result: {rounds: 5, extraMoves: 0, rpe: 8}};
  assert.ok(sessionScore([B1, B2, done], fb).score > sessionScore([B1, B2, B3], fb).score);
});

test('le ressenti ne porte pas la note', () => {
  const none = fullTuesday.map((b) => ({...b, result: null}));
  assert.equal(sessionScore(none, {global: 5, energy: 5}).score, 0);
  const all = [B1, {...B2, result: {minutesHeld: 15, minutesTotal: 15, rpe: 8}}];
  const d = sessionScore(all, {global: 5, energy: 5}).score - sessionScore(all, {global: 0, energy: 0}).score;
  assert.ok(d <= 10, `ecart ressenti ${d}`);
});

test('seance parfaite = 100', () => {
  const perfect = [
    {...WARM, result: {minutesHeld: 5, minutesTotal: 5}},
    {...SKILL, result: {setsDone: 5, setsTarget: 5}},
    B1, {...B2, result: {minutesHeld: 15, minutesTotal: 15, rpe: 8}}, {...B3, result: {rounds: amrapRoundsRef(B3), extraMoves: 0, rpe: 8}},
    {...CORE, result: {setsDone: 6, setsTarget: 6}},
  ];
  assert.equal(sessionScore(perfect, {global: 5, energy: 5}).score, 100);
});

test('séance de force complète : échauffement hors note, compétence validée comptée, gainage plafonné', () => {
  const ser = (id, sets) => ({id, kind: 'series', exercises: [{reps: '8', sets, rest: 60}], result: {setsDone: sets, setsTarget: sets, loadRatio: 1}});
  const blocks = [
    {id: 'warm', kind: 'emom', durationMin: 5, exercises: [], result: null, scored: false},
    {id: 'skill', kind: 'circuit', restSec: 90, exercises: [{reps: '5', sets: 5}], result: {setsDone: 5, setsTarget: 5}},
    ser('bench', 5), ser('pull', 4), ser('row', 4), ser('curl', 3), ser('tri', 3),
    {id: 'core', kind: 'circuit', durationMin: 4, exercises: [], result: null},
  ];
  const s = sessionScore(blocks, {global: 4, energy: 4});
  assert.equal(s.blocks.find((b) => b.id === 'warm').w, 0);
  assert.ok(s.score >= 85, `note ${s.score} pour une séance principale faite à 100 %`);
});
