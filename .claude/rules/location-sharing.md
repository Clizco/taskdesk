---
paths:
  - "server/location.ts"
  - "server/routes/location.ts"
  - "server/location.test.ts"
  - "server/locationsingle.test.ts"
  - "web/location.ts"
  - "web/location.cases.json"
  - "web/location.test.ts"
  - "web/LocationShare.tsx"
  - "ios/Taskdesk/LocationShare.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/LocationShare.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/LocationRules.kt"
---

Location sharing (docs/location.md is the spec): off by default; the phone apps share the person's position (Settings › Behavior: off, while the app is open, also in the background with significant changes only; exact or city level). The phone never shares more than allowed on the phone itself (`withinAllowed` in `web/location.ts`): a server change that asks for more shows "Your Taskdesk asks to share your location: Allow / Not now" first. `server/location.ts` keeps only the latest position per person (`people/<id>/location.json`, `location.json` in single-user mode, mode 600; none for a task without an owner on a shared server; dropped at the move to several people, `dropSingleUserLocation` in `migrate.ts`; a position older than 7 days is deleted on read; never in logs, task events or broadcasts, a `location` message says only that the mode changed; off drops it). `server/routes/location.ts`: `GET /api/location` (an agent gets the state without the position), `POST /api/location` (the phone's position; never an agent; 409 while off), `POST /api/location/settings`; the phone listener allows the three (`allowed` in `server/mobile.ts`). Only tasks no other person can read get the taskdesk tool `location` and the `locationNote` line (`privateToOwner`: single-user mode, or on a shared server the owner's own channel tasks with no other person's messages or followers; `locationTools` in `tools.ts`, `locationAppend` in `runner.ts`, checked again on each read); each read leaves an activity row "Read your location" without the position. Taskdesk tool calls never become chat rows, also through `connectors.call_tool` (`reachesTaskdesk` in `enginemcp.ts`, used by the Codex, agy, own-loop and Claude paths). An agent shares less at once (`sharesLess`), more only through a card (`proposeLocation`, buttons in a fixed order least sharing first, city level by default, exact only as its own button, `locationOptions`/`locationChoice`; proposal kind `location`, answered in `answerProposal` of `routes/tasks.ts` by the task's owner only, never an agent or `via`, and only while the task is still private); messengers' number picks never answer proposal cards (`openAsk` in `channels.ts`). Web: `web/LocationShare.tsx` in Settings › Behavior shows it and turns it off; ⌘K "Location sharing: off". `web/location.cases.json` runs on the web (`web/location.test.ts`), the iPhone (`LocationRulesTests`) and Android (`LocationRulesTest`): change them together. Tests `server/location.test.ts`, `server/locationsingle.test.ts`.

See also: `phone-listener-ios-push`, `iphone-settings`, `merge-split-proposals`, `taskdesk-tools`, `messenger-channels`.
