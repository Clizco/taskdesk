import { test } from "node:test";
import assert from "node:assert/strict";
import type { SetupChecklist, SetupItemView } from "./api.ts";
import { nextOpen, progress, progressLine, showSetup, stateLine, withBrowser } from "./setupItems.ts";

const item = (id: string, state: SetupItemView["state"], extra: Partial<SetupItemView> = {}): SetupItemView => ({ id, title: id, about: "", optional: false, manual: { label: "", steps: [] }, you: "", state, ...extra });

test("counts and the sidebar: hidden when everything is done or skipped", () => {
  const items = [item("model", "done"), item("whatsapp", "skipped"), item("x", "na"), item("iphone", "todo"), item("mail", "declined")];
  assert.deepEqual(progress(items), { done: 1, total: 3, open: 1, skipped: 1, declined: 1 });
  assert.equal(progressLine(progress(items)), "1 of 3 done · 1 later · 1 not wanted");
  const c: SetupChecklist = { platform: "mac", items, open: 1, agentTask: null };
  assert.equal(showSetup(c), true);
  assert.equal(showSetup(c, items.map((i) => (i.state === "todo" ? { ...i, state: "skipped" } : i))), false);
  assert.equal(showSetup(null), false);
});

test("notifications granted in this browser count as done", () => {
  assert.equal(withBrowser([item("notify", "todo")], "granted")[0].state, "done");
  assert.equal(withBrowser([item("notify", "todo")], "default")[0].state, "todo");
});

test("state lines say who did it", () => {
  assert.equal(stateLine(item("a", "done", { by: "agent", detail: "3 repos" })), "Done by the setup agent · 3 repos");
  assert.equal(stateLine(item("a", "done", { by: "person" })), "Done by you");
  assert.equal(stateLine(item("a", "todo", { optional: true })), "Optional");
  assert.equal(nextOpen([item("a", "todo"), item("b", "done"), item("c", "todo")], 0), 2);
});

test("forDevice: pairing a computer needs a Mac for now; this device's steps come first", async () => {
  const { forDevice } = await import("./setupItems.ts");
  const mac = item("mac", "todo", { manual: { label: "", steps: ["On your Mac: install"] } });
  const desktop = item("desktop", "todo", { manual: { label: "", steps: ["Windows: run the installer", "Mac: install.sh", "Opens by itself"] } });
  const phone = item("iphone", "todo", { manual: { label: "", steps: ["iPhone: TestFlight", "Android: the APK", "Scan the code"] } });
  const win = forDevice([mac, desktop, phone], "windows");
  assert.equal(win[0].state, "na");
  assert.equal(win[0].detail, "Needs a Mac for now");
  assert.equal(stateLine(win[0]), "Not available here · Needs a Mac for now");
  assert.equal(win[1].manual.steps[0], "Windows: run the installer");
  assert.deepEqual(win[2].manual.steps, ["Android: the APK", "iPhone: TestFlight", "Scan the code"]);
  const onMac = forDevice([mac, desktop, phone], "mac");
  assert.equal(onMac[0].state, "todo");
  assert.deepEqual(onMac[1].manual.steps, ["Mac: install.sh", "Windows: run the installer", "Opens by itself"]);
  assert.deepEqual(onMac[2].manual.steps, phone.manual.steps);
  assert.equal(forDevice([item("mac", "done")], "linux")[0].state, "done", "a paired Mac stays done");
  assert.equal(forDevice([mac], "ios")[0].state, "todo");
});
