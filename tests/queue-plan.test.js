import test from 'node:test';
import assert from 'node:assert/strict';
import {queuePlan, CYCLE, scoreWeek} from '../src/week-planner.js';

const add = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const SCHED = [0, 1, 3, 4, 6]; // lun mar jeu ven dim
const days = (from, count, today, done = {}) => Array.from({length: count}, (_, i) => {
  const date = add(from, i); const dow = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7;
  return {date, available: SCHED.includes(dow), done: done[date] || null, past: date < today};
});
const at = (plan, date) => plan[date] && plan[date].archetype;

test('une séance non faite se repousse sur le prochain créneau, rien ne saute', () => {
  // Dernière séance : force haut. Jeudi et vendredi manqués, on est samedi.
  const plan = queuePlan({days: days('2026-12-10', 10, '2026-12-12'), lastDone: 'strength_upper'});
  assert.equal(at(plan, '2026-12-10'), undefined);
  assert.equal(at(plan, '2026-12-13'), 'strength_lower'); // dimanche reçoit la séance de jeudi
  assert.equal(at(plan, '2026-12-14'), 'kettlebell');
  assert.equal(at(plan, '2026-12-15'), 'conditioning');
});

test('le programme ne change pas d’un jour à l’autre tant qu’aucune séance n’est faite', () => {
  const mardi = queuePlan({days: days('2026-12-08', 14, '2026-12-08'), lastDone: 'hero'});
  const mercredi = queuePlan({days: days('2026-12-08', 14, '2026-12-09'), lastDone: 'hero'});
  // Mardi manqué : sa séance passe jeudi, la suite glisse d'un créneau, dans le même ordre.
  const order = (p) => Object.keys(p).sort().map((d) => p[d].archetype);
  assert.deepEqual(order(mercredi), order(mardi).slice(0, order(mercredi).length));
});

test('une séance faite fait avancer la file ; faite dans le désordre, la suite reprend après elle', () => {
  const plan = queuePlan({days: days('2026-12-07', 7, '2026-12-09', {'2026-12-08': 'strength_upper'}), lastDone: 'conditioning'});
  assert.equal(at(plan, '2026-12-08'), 'strength_upper');
  assert.equal(at(plan, '2026-12-10'), 'strength_lower');
  assert.equal(at(plan, '2026-12-11'), 'kettlebell');
});

test('jour choisi à la main : passe ce jour-là, la file reprend ensuite', () => {
  const plan = queuePlan({days: days('2026-12-10', 5, '2026-12-10'), lastDone: 'strength_upper', pins: {'2026-12-10': 'hero'}});
  assert.equal(at(plan, '2026-12-10'), 'hero');
  assert.equal(at(plan, '2026-12-11'), 'strength_lower');
});

test('le cycle ne pose jamais deux séances du même type ni deux séances lourdes jambes à la suite', () => {
  const tl = Array.from({length: 10}, (_, i) => ({date: add('2026-12-01', i), archetype: CYCLE[i % CYCLE.length]}));
  assert.equal(scoreWeek(tl).hard, 0);
});
