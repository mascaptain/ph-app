import test from 'node:test';
import assert from 'node:assert/strict';
import {planWeek, weeklyQuota, scoreWeek, archetypeOfSession} from '../src/week-planner.js';

// Semaine du lundi 30 novembre 2026.
const MON = Date.parse('2026-11-30T12:00:00Z');
const dateOf = (i) => new Date(MON + i * 86400000).toISOString().slice(0, 10);
const week = (open) => Array.from({length: 7}, (_, idx) => ({idx, date: dateOf(idx), available: open.includes(idx)}));
const USER_DAYS = [0, 1, 3, 4, 5]; // lun mar jeu ven sam
const types = (r) => Object.fromEntries(Object.entries(r.plan).map(([k, v]) => [k, v.archetype]));
const timelineOf = (r, slots) => slots.filter((s) => r.plan[s.idx]).map((s) => ({date: s.date, archetype: r.plan[s.idx].archetype}));

test('la vraie semaine : Hero lundi et conditionnement mardi faits, la force revient jeudi-samedi sans deux KB', () => {
  const slots = week(USER_DAYS);
  const r = planWeek({slots, done: {0: 'hero', 1: 'conditioning'}, todayIdx: 2});
  const t = types(r);
  assert.deepEqual([t[3], t[4], t[5]].sort(), ['kettlebell', 'strength_lower', 'strength_upper']);
  assert.equal(r.hardViolations, 0);
  assert.equal(scoreWeek(timelineOf(r, slots)).hard, 0);
});

test('semaine neuve à 5 créneaux : 2 séances de force, 3 métaboliques différentes, aucune règle cassée', () => {
  const slots = week(USER_DAYS);
  const r = planWeek({slots});
  const t = Object.values(types(r));
  assert.equal(t.filter((a) => a.startsWith('strength')).length, 2);
  assert.equal(new Set(t.filter((a) => !a.startsWith('strength'))).size, 3);
  assert.equal(r.hardViolations, 0);
});

test('lundi manqué : la force est replacée dans la semaine, un métabolique saute', () => {
  const slots = week(USER_DAYS);
  const r = planWeek({slots, todayIdx: 1});
  const t = types(r);
  assert.equal(t[0], undefined);
  const placed = Object.values(t);
  assert.equal(placed.length, 4);
  assert.equal(placed.filter((a) => a.startsWith('strength')).length, 2);
  assert.equal(r.dropped.length, 1);
  assert.ok(!r.dropped[0].startsWith('strength'));
});

test('jour choisi à la main : respecté, et le reste se rééquilibre sans doublon adjacent', () => {
  const slots = week(USER_DAYS);
  const r = planWeek({slots, pins: {3: 'kettlebell'}, todayIdx: 0});
  const t = types(r);
  assert.equal(t[3], 'kettlebell');
  assert.notEqual(t[4], 'kettlebell');
  assert.equal(Object.values(t).filter((a) => a === 'kettlebell').length, 1);
  assert.equal(r.hardViolations, 0);
});

test('3 créneaux : deux séances de force et un conditionnement', () => {
  assert.deepEqual(weeklyQuota('hybride', 3).sort(), ['conditioning', 'strength_lower', 'strength_upper']);
  const slots = week([0, 2, 4]);
  const r = planWeek({slots});
  assert.equal(Object.values(types(r)).filter((a) => a.startsWith('strength')).length, 2);
});

test('la semaine précédente compte : pas de jambes lourdes le lundi après un Hero le dimanche', () => {
  const slots = week(USER_DAYS);
  const r = planWeek({slots, recent: [{date: '2026-11-29', archetype: 'hero'}]});
  const t = types(r);
  assert.notEqual(t[0], 'strength_lower');
  assert.notEqual(t[0], 'hero');
  assert.equal(r.hardViolations, 0);
});

test('aucune combinaison de jours ne produit deux séances du même type deux jours de suite', () => {
  for (let mask = 1; mask < 128; mask++) {
    const open = [0, 1, 2, 3, 4, 5, 6].filter((i) => mask & (1 << i));
    const slots = week(open);
    const r = planWeek({slots});
    const tl = timelineOf(r, slots).sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < tl.length; i++) {
      const gap = (Date.parse(tl[i].date) - Date.parse(tl[i - 1].date)) / 86400000;
      if (gap === 1) assert.notEqual(tl[i].archetype, tl[i - 1].archetype, `jours ${open} : ${JSON.stringify(tl)}`);
    }
    assert.equal(Object.keys(r.plan).length, open.length);
  }
});

test('les séances enregistrées sont reconnues, anciens intitulés compris', () => {
  assert.equal(archetypeOfSession({day_label: 'Push Force'}), 'strength_upper');
  assert.equal(archetypeOfSession({day_label: 'Force - Jambes'}), 'strength_lower');
  assert.equal(archetypeOfSession({day_label: 'KB Endurance'}), 'kettlebell');
  assert.equal(archetypeOfSession({day_label: 'Hero · Danny & Havana'}), 'hero');
  assert.equal(archetypeOfSession({day_label: 'Conditionnement · Hybride'}), 'conditioning');
  assert.equal(archetypeOfSession({day_label: 'Séance hybride · rattrapage'}), null);
});

test('jour manqué en voyage : la force est reportée sur les jours suivants avant le métabolique', () => {
  const slots = week(USER_DAYS);
  const last = {strength_upper: '2026-11-02', strength_lower: '2026-11-03', kettlebell: '2026-09-01', conditioning: '2026-12-01', hero: '2026-11-30'};
  // Jeudi manqué, on est vendredi : vendredi et samedi reçoivent les deux séances de force.
  const fri = planWeek({slots, done: {0: 'hero', 1: 'conditioning'}, todayIdx: 4, lastByType: last});
  assert.deepEqual([fri.plan[4].archetype, fri.plan[5].archetype].sort(), ['strength_lower', 'strength_upper']);
  assert.deepEqual(fri.dropped, ['kettlebell']);
  assert.equal(fri.hardViolations, 0);
  // Jeudi et vendredi manqués : samedi est une séance de force, pas la KB en retard.
  const sat = planWeek({slots, done: {0: 'hero', 1: 'conditioning'}, todayIdx: 5, lastByType: last});
  assert.ok(sat.plan[5].archetype.startsWith('strength'), sat.plan[5].archetype);
  // Vendredi fait (force haut) : samedi reçoit la force jambes.
  const afterFri = planWeek({slots, done: {0: 'hero', 1: 'conditioning', 4: 'strength_upper'}, todayIdx: 5, lastByType: {...last, strength_upper: '2026-12-04'}});
  assert.equal(afterFri.plan[5].archetype, 'strength_lower');
});
