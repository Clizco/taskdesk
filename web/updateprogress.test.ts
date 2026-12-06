import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTO_HIDE_MS, autoHideMs, ended, mb, parseMacProgress, phasePercent, serverFeed, updateView } from "./updateprogress.ts";

test("updateView: a Windows download shows its bytes and fills the download step", () => {
  const v = updateView({ where: "windows", phase: "downloading", received: 50 * 1024 * 1024, total: 100 * 1024 * 1024, version: "1.4.0" });
  assert.equal(v.title, "Updating this computer 1.4.0");
  assert.equal(v.detail, "50 MB of 100 MB");
  assert.equal(v.moving, false);
  assert.equal(v.tone, "busy");
  assert.deepEqual(v.steps.map((s) => s.state), ["done", "now", "todo"]);
  assert.equal(Math.round(v.percent), 50); // step 2 of 3, half done
});

test("updateView: the Linux AppImage has the Windows app's steps", () => {
  const v = updateView({ where: "linux", phase: "downloading", received: 30 * 1024 * 1024, total: 120 * 1024 * 1024, version: "1.4.0" });
  assert.equal(v.title, "Updating this computer 1.4.0");
  assert.deepEqual(v.steps.map((s) => s.label), ["Check", "Download", "Restart"]);
  assert.equal(updateView({ where: "linux", phase: "ready", version: "1.4.0" }).line, "Restarting into the new version…");
});

test("updateView: a step without a percent moves, at a third of its share", () => {
  const v = updateView({ where: "mac", phase: "building" });
  assert.equal(v.moving, true);
  assert.equal(v.line, "Building the new version…");
  assert.deepEqual(v.steps.map((s) => s.state), ["done", "done", "now", "todo"]);
  assert.ok(v.percent > 50 && v.percent < 75);
});

test("updateView: the Mac's git download shows its percent", () => {
  const v = updateView({ where: "mac", phase: "downloading", percent: 40 });
  assert.equal(v.detail, "40 %");
  assert.equal(v.percent, 10);
});

test("updateView: the ends", () => {
  assert.equal(updateView({ where: "server", phase: "latest" }).line, "Taskdesk is up to date on this server");
  const failed = updateView({ where: "mac", phase: "failed", message: "Could not fetch" });
  assert.equal(failed.tone, "failed");
  assert.equal(failed.detail, "Could not fetch");
  const ready = updateView({ where: "windows", phase: "ready", version: "1.4.0" });
  assert.equal(ready.title, "Updated 1.4.0");
  assert.equal(ready.percent, 100);
  assert.ok(ended({ where: "mac", phase: "ready" }));
  assert.ok(!ended({ where: "mac", phase: "app" }));
  assert.ok(!ended(null));
});

test("phasePercent and mb", () => {
  assert.equal(phasePercent({ where: "mac", phase: "downloading", percent: 140 }), 100);
  assert.equal(phasePercent({ where: "windows", phase: "downloading", received: 1, total: 4 }), 25);
  assert.equal(phasePercent({ where: "windows", phase: "downloading" }), null);
  assert.equal(mb(1.5 * 1024 * 1024), "1.5 MB");
  assert.equal(mb(98.4 * 1024 * 1024), "98 MB");
});

test("parseMacProgress: the script's file, never trusted as is", () => {
  assert.deepEqual(parseMacProgress('{"phase":"downloading","percent":12,"at":1000}', 0), { where: "mac", phase: "downloading", percent: 12, at: 1_000_000 });
  assert.equal(parseMacProgress('{"phase":"rm -rf"}'), null);
  assert.equal(parseMacProgress("not json"), null);
  assert.equal(parseMacProgress(null), null);
  // From an earlier update: left out.
  assert.equal(parseMacProgress('{"phase":"ready","at":1000}', 2_000_000), null);
  assert.equal(parseMacProgress(`{"phase":"failed","message":"${"x".repeat(500)}","at":3000}`, 0)?.message?.length, 300);
});

test("serverFeed: the server's update after an admin asked", () => {
  const asked = 1_000_000;
  assert.equal(serverFeed({ pending: true, state: "current", checkedAt: asked - 60_000 }, asked).phase, "starting");
  assert.equal(serverFeed({ state: "current", checkedAt: asked - 60_000 }, asked).phase, "starting"); // not looked yet
  assert.equal(serverFeed({ state: "waiting", message: "2 working" }, asked).phase, "waiting");
  assert.match(serverFeed({ state: "waiting", message: "long text", working: 2, waitUntil: asked + 600_000 }, asked).message!, /^2 tasks working · by \d{1,2}:\d\d.* at the latest$/);
  assert.equal(serverFeed({ state: "waiting", message: "long text", working: 1 }, asked).message, "1 task working");
  assert.equal(serverFeed({ state: "updating" }, asked).phase, "installing");
  assert.equal(serverFeed({ state: "updating" }, asked, true).phase, "restarting");
  assert.equal(serverFeed({ state: "updated", updatedAt: asked + 5000, checkedAt: asked + 5000 }, asked).phase, "ready");
  assert.equal(serverFeed({ state: "current", checkedAt: asked + 3000 }, asked).phase, "latest");
  assert.equal(serverFeed({ state: "failed", checkedAt: asked + 3000, message: "exit 1" }, asked).phase, "failed");
  assert.equal(serverFeed({ state: "failed", checkedAt: asked - 90_000 }, asked).phase, "starting"); // an old failure
});

test("autoHideMs: the panel hides 2 s after Updated / Up to date, never while it runs, never on a failure", () => {
  assert.equal(AUTO_HIDE_MS, 2000);
  for (const where of ["mac", "windows", "server"] as const) {
    assert.equal(autoHideMs({ where, phase: "ready" }), 2000);
    assert.equal(autoHideMs({ where, phase: "latest" }), 2000);
    assert.equal(autoHideMs({ where, phase: "failed", message: "boom" }), null);
    for (const phase of ["starting", "waiting", "downloading", "installing", "building", "restarting", "app"] as const) assert.equal(autoHideMs({ where, phase }), null);
  }
  assert.equal(autoHideMs(null), null);
});

test("autoHideMs: driven like App's effect, the timer fires at 2 s, is cleared by a new feed and by unmount", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let feed: ReturnType<typeof Object> | null = null;
  let shown: unknown = null;
  let cleanup: (() => void) | undefined;
  const set = (f: Parameters<typeof autoHideMs>[0]) => {
    cleanup?.();
    cleanup = undefined;
    shown = f;
    feed = f;
    const ms = autoHideMs(f);
    if (ms === null) return;
    const id = setTimeout(() => (shown = null), ms);
    cleanup = () => clearTimeout(id);
  };
  set({ where: "mac", phase: "ready", version: "1" });
  t.mock.timers.tick(1999);
  assert.notEqual(shown, null);
  t.mock.timers.tick(1);
  assert.equal(shown, null);
  // failure stays
  set({ where: "mac", phase: "failed" });
  t.mock.timers.tick(60_000);
  assert.notEqual(shown, null);
  // finished, then a new update starts before 2 s: the old timer must not hide the new one
  set({ where: "mac", phase: "latest" });
  t.mock.timers.tick(1500);
  set({ where: "mac", phase: "downloading" });
  t.mock.timers.tick(10_000);
  assert.notEqual(shown, null);
  // unmount clears
  set({ where: "mac", phase: "ready" });
  cleanup?.();
  t.mock.timers.tick(5000);
  assert.notEqual(shown, null);
  void feed;
});
