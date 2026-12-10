// The shared rules of location sharing (web/location.ts), from the cases the phone apps run too
// (iPhone LocationRulesTests, Android LocationRulesTest): change them together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ageText, coarsen, precisionOf, shareModeOf, shouldSend, validFix, withinAllowed } from './location.ts';

const cases = JSON.parse(fs.readFileSync(new URL('./location.cases.json', import.meta.url), 'utf8'));

for (const c of cases.modes) test(`shareModeOf(${JSON.stringify(c.value)})`, () => assert.equal(shareModeOf(c.value), c.want));
for (const c of cases.precisions) test(`precisionOf(${JSON.stringify(c.value)})`, () => assert.equal(precisionOf(c.value), c.want));
for (const c of cases.coarsen) test(`coarsen: ${c.name}`, () => assert.deepStrictEqual(coarsen(c.fix, c.precision), c.want));
for (const c of cases.shouldSend) test(`shouldSend: ${c.name}`, () => assert.equal(shouldSend(c), c.want));
for (const c of cases.withinAllowed) test(`withinAllowed: ${c.name}`, () => assert.equal(withinAllowed(c.allowed, c.server), c.want));
for (const c of cases.ageText) test(`ageText(${c.ms})`, () => assert.equal(ageText(c.ms), c.want));

test('validFix: numbers in range, a sane accuracy, not from the future or long ago', () => {
  const now = 1_800_000_000_000;
  const ok = { lat: 48.1, lon: 11.5, accuracy: 20, at: now };
  assert.equal(validFix(ok, now), true);
  assert.equal(validFix({ ...ok, place: 'Munich' }, now), true);
  for (const bad of [null, 'x', { ...ok, lat: 91 }, { ...ok, lon: -181 }, { ...ok, lat: Number.NaN }, { ...ok, accuracy: -1 }, { ...ok, accuracy: 200000 }, { ...ok, at: now + 3600000 }, { ...ok, at: now - 8 * 86400000 }, { ...ok, place: 5 }, { lat: 1, lon: 2, at: now }])
    assert.equal(validFix(bad, now), false, JSON.stringify(bad));
});
