import assert from "node:assert/strict";
import { test } from "node:test";
import { agoText } from "./ago.ts";

const SEC = 1000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);

test("agoText default: just now and future timestamps", () => {
  assert.equal(agoText(NOW, NOW), "just now");
  assert.equal(agoText(NOW - 29_999, NOW), "just now");
  assert.equal(agoText(NOW + 5 * MIN, NOW), "just now");
  assert.equal(agoText(NOW + 2 * DAY, NOW), "just now");
});

test("agoText default: minutes, hours, days and rounding boundaries", () => {
  assert.equal(agoText(NOW - 30_000, NOW), "1 min ago");
  assert.equal(agoText(NOW - 5 * MIN, NOW), "5 min ago");
  assert.equal(agoText(NOW - (59 * MIN + 29_999), NOW), "59 min ago");
  assert.equal(agoText(NOW - (59 * MIN + 30_000), NOW), "1 h ago");
  assert.equal(agoText(NOW - 90 * MIN, NOW), "2 h ago");
  assert.equal(agoText(NOW - 24 * HOUR, NOW), "24 h ago");
  assert.equal(agoText(NOW - (48 * HOUR - MIN), NOW), "48 h ago");
  assert.equal(agoText(NOW - 48 * HOUR, NOW), "2 d ago");
  assert.equal(agoText(NOW - 72 * HOUR, NOW), "3 d ago");
  assert.equal(agoText(NOW - 10 * DAY, NOW), "10 d ago");
});

test("agoText seconds: now, seconds, minutes, hours and future clamping", () => {
  assert.equal(agoText(NOW, NOW, { seconds: true }), "now");
  assert.equal(agoText(NOW - 4_499, NOW, { seconds: true }), "now");
  assert.equal(agoText(NOW + 10 * SEC, NOW, { seconds: true }), "now");
  assert.equal(agoText(NOW - 4_500, NOW, { seconds: true }), "5 s ago");
  assert.equal(agoText(NOW - 12 * SEC, NOW, { seconds: true }), "12 s ago");
  assert.equal(agoText(NOW - 59_499, NOW, { seconds: true }), "59 s ago");
  assert.equal(agoText(NOW - 59_500, NOW, { seconds: true }), "1 min ago");
  assert.equal(agoText(NOW - 3 * MIN, NOW, { seconds: true }), "3 min ago");
  assert.equal(agoText(NOW - 3599 * SEC, NOW, { seconds: true }), "60 min ago");
  assert.equal(agoText(NOW - 3600 * SEC, NOW, { seconds: true }), "1 h ago");
  assert.equal(agoText(NOW - 2 * HOUR, NOW, { seconds: true }), "2 h ago");
  assert.equal(agoText(NOW - 72 * HOUR, NOW, { seconds: true }), "72 h ago");
});

test("agoText date: just now, minutes, hours and locale-date fallback at >= 24h", () => {
  assert.equal(agoText(NOW, NOW, { date: true }), "just now");
  assert.equal(agoText(NOW - 59_499, NOW, { date: true }), "just now");
  assert.equal(agoText(NOW + 10 * MIN, NOW, { date: true }), "just now");
  assert.equal(agoText(NOW - 59_500, NOW, { date: true }), "1 min ago");
  assert.equal(agoText(NOW - 3 * MIN, NOW, { date: true }), "3 min ago");
  assert.equal(agoText(NOW - 3599 * SEC, NOW, { date: true }), "60 min ago");
  assert.equal(agoText(NOW - 3600 * SEC, NOW, { date: true }), "1 h ago");
  assert.equal(agoText(NOW - 23 * HOUR, NOW, { date: true }), "23 h ago");
  assert.equal(agoText(NOW - 86_399 * SEC, NOW, { date: true }), "24 h ago");

  const oneDayAgo = NOW - DAY;
  assert.equal(agoText(oneDayAgo, NOW, { date: true }), new Date(oneDayAgo).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
  const tenDaysAgo = NOW - 10 * DAY;
  assert.equal(agoText(tenDaysAgo, NOW, { date: true }), new Date(tenDaysAgo).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
});

test("agoText follows the UI language", async () => {
  const { setLang } = await import("./i18n.ts");
  setLang("de");
  try {
    assert.equal(agoText(NOW, NOW), "gerade eben");
    assert.equal(agoText(NOW - 5 * MIN, NOW), "vor 5 Min.");
    assert.equal(agoText(NOW - 3 * DAY, NOW), "vor 3 T.");
    assert.equal(agoText(NOW - 12 * SEC, NOW, { seconds: true }), "vor 12 s");
  } finally {
    setLang("en");
  }
});
