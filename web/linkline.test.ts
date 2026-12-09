import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkLine, linkLines } from './linkline.ts';

// The same cases run on the iPhone (LinkLineTests) and on Android (LinkLineTest).
const { cases, lines } = JSON.parse(fs.readFileSync(new URL('./linkline.cases.json', import.meta.url), 'utf8'));

for (const c of cases)
  test(`linkLine: ${c.name}`, () => {
    const r = linkLine(c.src);
    if (c.url === null) assert.equal(r, null);
    else assert.deepEqual(r, { url: c.url, label: c.label });
  });

for (const c of lines)
  test(`linkLines: ${c.name}`, () => {
    assert.deepEqual(
      linkLines(c.md).map((l) => l.url),
      c.urls,
    );
  });
