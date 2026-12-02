import test from 'node:test';
import assert from 'node:assert/strict';
import {readiness, adaptDay, metconTrend, sessionLoad} from '../src/training-load.js';
import {planWeek} from '../src/week-planner.js';

const s = (date, global = 4, min = 60, extra = {}) => ({date, duration_seconds: min * 60, feedback: {global, ...(extra.feedback || {})}, exercises: [], ...extra});
const add = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

test('charge de séance = intensité ressentie (sur 10) × minutes', () => {
  assert.equal(sessionLoad(s('2026-11-02', 4, 50)), 400);
});

test('plus de 10 jours sans séance : reprise, volume et charges réduits, pas de Hero', () => {
  const r = readiness([s('2026-11-03')], '2026-11-30');
  assert.equal(r.state, 'reprise');
  assert.ok(r.volume < 1 && r.intensity < 1);
  assert.ok(r.avoid.includes('hero'));
  assert.match(r.label, /27 jours/);
});

test('la séance qui suit la reprise reste allégée, la troisième redevient normale', () => {
  const hist = [s('2026-11-03'), s('2026-11-30')];
  assert.equal(readiness(hist, '2026-12-01').state, 'reprise');
  assert.equal(readiness([...hist, s('2026-12-01')], '2026-12-03').state, 'normal');
});

test('une vraie surcharge est détectée (séances très dures enchaînées)', () => {
  const base = Array.from({length: 8}, (_, i) => s(add('2026-10-01', i * 3), 3, 50));
  const heavy = [s('2026-10-26', 5, 90), s('2026-10-27', 5, 90)];
  assert.equal(readiness([...base, ...heavy], '2026-10-28').state, 'surcharge');
});

test('quatre semaines chargées d’affilée déclenchent une décharge (au lieu de la semaine 10 fixe)', () => {
  const hist = [];
  for (let w = 0; w < 4; w++) for (const d of [0, 2, 4]) hist.push(s(add('2026-10-05', w * 7 + d), 4, 55));
  const r = readiness(hist, '2026-11-02');
  assert.equal(r.state, 'decharge');
  assert.ok(r.volume <= 0.6);
});

test('l’état du jour ajuste séries, charges et durée des blocs', () => {
  const ready = {state: 'reprise', volume: 0.7, intensity: 0.9, avoid: ['hero']};
  const strength = adaptDay({archetype: 'strength_lower', exercises: [{n: 'Back Squat', eq: 'bar', kg: 80, sets: 5, reps: '5'}]}, ready);
  assert.equal(strength.exercises[0].sets, 4);
  assert.equal(strength.exercises[0].kg, 72.5);
  const metcon = adaptDay({archetype: 'conditioning', totalMin: 56, blocks: [{label: 'B', kind: 'amrap', durationMin: 15, exercises: [{n: 'Swing KB', eq: 'kb', kg: 24, reps: '15'}]}]}, ready);
  assert.ok(metcon.blocks[0].durationMin < 15);
  assert.equal(metcon.blocks[0].exercises[0].kg, 20);
  assert.ok(metcon.totalMin < 56);
});

test('le planificateur évite le Hero le jour d’une reprise', () => {
  const MON = Date.parse('2026-11-30T12:00:00Z');
  const slots = Array.from({length: 7}, (_, idx) => ({idx, date: new Date(MON + idx * 864e5).toISOString().slice(0, 10), available: [0, 1, 3, 4, 5].includes(idx)}));
  const r = planWeek({slots, todayIdx: 0, lastByType: {strength_upper: '2026-11-25', strength_lower: '2026-11-26', conditioning: '2026-11-27', kettlebell: '2026-11-28'}, avoidToday: ['hero', 'kettlebell']});
  assert.ok(!['hero', 'kettlebell'].includes(r.plan[0].archetype), r.plan[0].archetype);
});

test('progression du métabolique : bloc tenu facilement → doses +10 %, bloc raté → −10 %', () => {
  const done = (c, global) => s('2026-11-10', global, 50, {feedback: {global, workout: {blocks: [{label: 'Bloc 1', result: {mode: 'amrap'}}]}, scoreDetail: {blocks: [{label: 'Bloc 1', c}]}}});
  assert.equal(metconTrend([done(1, 3)], 'Bloc 1'), 1.1);
  assert.equal(metconTrend([done(0.5, 4)], 'Bloc 1'), 0.9);
  assert.equal(metconTrend([], 'Bloc 1'), 1);
});
