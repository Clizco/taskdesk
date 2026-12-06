import { test } from "node:test";
import assert from "node:assert/strict";
import { computerName, normPlatform, osOf } from "./device.ts";

test("osOf: the viewer's OS from the user agent", () => {
  assert.equal(osOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Electron/33 Safari/537.36"), "windows");
  assert.equal(osOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"), "mac");
  assert.equal(osOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", true), "ios", "an iPad says Macintosh");
  assert.equal(osOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "ios");
  assert.equal(osOf("Mozilla/5.0 (Linux; Android 15; Pixel 9)"), "android");
  assert.equal(osOf("Mozilla/5.0 (X11; Linux x86_64)"), "linux");
  assert.equal(osOf("curl/8"), "other");
});

test("the paired computer's platform and its word", () => {
  assert.equal(normPlatform("darwin"), "mac");
  assert.equal(normPlatform("win32"), "windows");
  assert.equal(normPlatform("linux"), "linux");
  assert.equal(normPlatform("freebsd"), undefined);
  assert.equal(normPlatform(3), undefined);
  assert.equal(computerName("mac"), "Mac");
  assert.equal(computerName("windows"), "PC");
  assert.equal(computerName("linux"), "Linux computer");
  assert.equal(computerName(null), "computer");
});
