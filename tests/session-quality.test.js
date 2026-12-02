import test from 'node:test';
import assert from 'node:assert/strict';
import {buildV5Program} from '../src/engine-v5.js';
import {auditDay, refineDay, workSeconds, familyOf, stationOf} from '../src/session-quality.js';
import {metaOf} from '../src/classify.js';

const FULL = ['bar', 'db', 'kb', 'mc', 'cd', 'bw'];

test('aucune séance du programme ne casse une règle de construction (matériel complet)', () => {
  const program = buildV5Program({equipment: FULL, total: 60});
  const bad = program.map((d, i) => ({i, label: d.label, issues: auditDay(d)})).filter((x) => x.issues.length);
  assert.deepEqual(bad, []);
});

test('aucune règle cassée non plus avec une salle réduite (haltères, KB, poids du corps)', () => {
  const program = buildV5Program({equipment: ['db', 'kb', 'bw'], total: 60});
  const codes = program.flatMap((d) => auditDay(d).map((x) => x.code));
  assert.deepEqual(codes, []);
});

test('le RDL et le leg curl sont des charnières, pas des squats', () => {
  assert.equal(metaOf({id: 't-rdl', n: 'RDL haltères', m: 'Ischios · Fessiers'}).pattern, 'hinge');
  assert.equal(metaOf({id: 't-lc', n: 'Leg Curl couché', m: 'Ischios'}).pattern, 'hinge');
});

test('un cardio dosé en répétitions est converti en temps ; une minute d’EMOM laisse du repos', () => {
  const day = {archetype: 'conditioning', blocks: [
    {label: 'A', kind: 'amrap', durationMin: 15, exercises: [{id: 'cd04', n: 'Corde à sauter', eq: 'cd', reps: '10'}]},
    {label: 'B', kind: 'emom', durationMin: 15, exercises: [{id: 'cd06', n: 'Burpee', eq: 'bw', reps: '20'}]}]};
  assert.equal(auditDay(day).filter((x) => x.code === 'DOSE_UNIT').length, 1);
  const fixed = refineDay(day);
  assert.equal(fixed.blocks[0].exercises[0].reps, '40s');
  assert.ok(workSeconds(fixed.blocks[1].exercises[0]) <= 45);
  assert.deepEqual(auditDay(fixed), []);
});

test('familles et postes : même geste reconnu sous deux noms, KB et haltères ne sont pas des postes fixes', () => {
  assert.equal(familyOf({n: 'Snatch KB low rep'}), familyOf({n: 'KB Snatch Alterné Lourd'}));
  assert.equal(stationOf({n: 'Rowing câble assis', eq: 'mc', id: 'mc02'}), 'machine:mc02');
  assert.equal(stationOf({n: 'Swing KB', eq: 'kb'}), null);
});
