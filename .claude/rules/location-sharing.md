---
paths:
  - "server/location.ts"
  - "server/routes/location.ts"
  - "server/location.test.ts"
  - "web/location.ts"
  - "web/location.cases.json"
  - "web/location.test.ts"
  - "web/LocationShare.tsx"
---

Location sharing (docs/location.md is the spec): off by default; the phone apps share the person's position (Settings › Behavior: off, while the app is open, also in the background with significant changes only; exact or city level). `server/location.ts` keeps only the latest position per person (`people/<id>/location.json`, `location.json` in single-user mode, mode 600; never in logs, task events or broadcasts, a `location` message says only that the mode changed; off drops it). `server/routes/location.ts`: `GET /api/location` (an agent gets the state without the position), `POST /api/location` (the phone's position; never an agent; 409 while off), `POST /api/location/settings`; the phone listener allows the three (`allowed` in `server/mobile.ts`). Agents read it with the taskdesk tool `location` (`locationTools` in `tools.ts`: one activity row "Read your location" per read, without the position; never in a task other people read, `sharedWithOthers`: a Bot's team or followers) and get the `locationNote` line only while it is on (`locationAppend` in `runner.ts`, every engine). An agent shares less at once (off, city level, open instead of background; `sharesLess`), more only through a card (`proposeLocation`, proposal kind `location`, answered in `answerProposal` of `routes/tasks.ts` by the task's owner only, never an agent or `via`). Web: `web/LocationShare.tsx` in Settings › Behavior shows it and turns it off; ⌘K "Location sharing: off". The pure rules (`coarsen`, `shouldSend`, `ageText`) are `web/location.ts`, and `web/location.cases.json` runs on the web (`web/location.test.ts`), the iPhone (`LocationRulesTests`) and Android (`LocationRulesTest`): change them together. Tests `server/location.test.ts`.

See also: `phone-listener-ios-push`, `iphone-settings`, `merge-split-proposals`, `taskdesk-tools`.
