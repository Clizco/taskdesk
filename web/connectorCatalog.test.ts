import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CATALOG, byAgent, connectedAs, connectPrompt, logoOf, newName } from "./connectorCatalog.ts";

const e = (id: string) => CATALOG.find((x) => x.id === id)!;

test("connected: same name, name-account, or the last part of the id", () => {
  assert.equal(connectedAs(e("google"), ["google-work"]), "google-work");
  assert.equal(connectedAs(e("github"), ["github"]), "github");
  assert.equal(connectedAs(e("notion"), ["notion"]), "notion");
  assert.equal(connectedAs(e("linear"), ["linearb"]), null);
  assert.equal(connectedAs(e("slack"), []), null);
});

test("the new connector's name, and a prompt without secrets", () => {
  assert.equal(newName(["a"], ["a", "b"]), "b");
  assert.equal(newName(["a"], ["a"]), null);
  const p = connectPrompt(e("hubspot"));
  assert.match(p, /taskdesk add hubspot/);
  assert.match(p, /secret: true/);
});

test("every entry has a unique id and an add input", () => {
  assert.equal(new Set(CATALOG.map((x) => x.id)).size, CATALOG.length);
  for (const x of CATALOG) assert.ok(x.add && x.title && x.about);
});

test("every service has its logo file", () => {
  for (const e of CATALOG) assert.ok(existsSync(new URL(`./public${logoOf(e)}`, import.meta.url)), `${e.id}: web/public${logoOf(e)}`);
});

test("Cloudflare is its API server with a sign-in, not the docs server", () => {
  assert.equal(e("cloudflare").add, "https://mcp.cloudflare.com/mcp");
  assert.equal(e("cloudflare").how, "login");
});

test("keys, own OAuth apps and accounts go to a task; sign-ins stay on the page", () => {
  assert.equal(byAgent(e("hubspot")), true);
  assert.equal(byAgent(e("zoom")), true);
  assert.equal(byAgent(e("google")), true);
  assert.equal(byAgent(e("cloudflare")), false);
  assert.equal(byAgent(e("context7")), false);
  const p = connectPrompt(e("asana"), { shared: true, failed: "x" });
  assert.match(p, /--client-id/);
  assert.match(p, /GET \/api\/logins\/redirect\?name=asana/);
  assert.match(p, /POST \/api\/logins\/login/);
  const own = connectPrompt(e("asana"));
  assert.match(own, /localhost:53682\/callback/);
  assert.match(own, /taskdesk gateway login asana --start/);
  assert.doesNotMatch(own, /\/api\/logins/);
  assert.match(p, /ASANA_OAUTH_CLIENT_SECRET --stdin/);
  assert.match(p, /failed: x/);
  assert.match(connectPrompt(e("slack")), /--stdin/);
});

test("Google: Taskdesk's built-in client by default; an own client only on request or without one, a project only after a yes", () => {
  const g = e("google");
  const server = connectPrompt(g, { shared: true, protectedGoogle: true });
  // The default is the built-in client, named as #852 reads it (kit/google-client.json, googleClient).
  assert.match(server, /Default: Taskdesk's built-in Google client/);
  assert.match(server, /google-client\.json/);
  assert.match(server, /googleClient/);
  // The own client is the override, after the default; the Cloud project last and only after a yes.
  assert.ok(server.indexOf("Default:") < server.indexOf("GOOGLE_OAUTH_CLIENT_ID"));
  assert.ok(server.indexOf("GOOGLE_OAUTH_CLIENT_ID") < server.indexOf("Google Cloud project (about"));
  assert.match(server, /only when I ask for one, or when no built-in client is here/);
  assert.match(server, /Never start that on your own/);
  // Protected is offered where the server has the phone's Google sign-in.
  assert.match(server, /Settings › Protected › Add Google/);
  // Claude's own connectors need a computer signed in to claude.ai: never on a shared server.
  assert.doesNotMatch(server, /claude\.ai › Settings › Connectors/);
  const computer = connectPrompt(g);
  assert.match(computer, /Default: Taskdesk's built-in Google client/);
  assert.match(computer, /claude\.ai › Settings › Connectors/);
  assert.doesNotMatch(computer, /Settings › Protected/);
  assert.match(computer, /only Claude sessions, not Codex, Antigravity/);
  // Microsoft 365 is unchanged: its connector brings its own sign-in.
  assert.doesNotMatch(connectPrompt(e("ms365")), /Google Cloud/);
});
