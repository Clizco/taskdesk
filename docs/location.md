# Location sharing

The phone app can tell Taskdesk where you are, so your agents (first of all the personal assistant) can answer "what is near me?", work out travel times and when to leave, and use the local time zone when you travel.

It is **off by default**. Only you turn it on.

## Turn it on

- **In the phone app:** Settings › Behavior › Location sharing. Pick how often and how precise:
  - **While the app is open** (the phone sends the position only while the app is in front), or **Also in the background** (the phone also sends after bigger moves, using the system's low-power "significant change" updates; the phone asks you for the "Always" permission).
  - **City level** (default; coordinates rounded to about 10 km, only the city name) or **Exact**.
- **Through an agent:** when the place would help with what you asked, an agent can ask. You get a card ("Share your location with your agents?") with the choices; only your click turns it on. An agent never turns it on or makes it more precise by itself.

## Turn it off

Any of these, at any time: the phone app's Settings › Behavior, Settings › Behavior in the web and desktop app (Turn off), ⌘K "Location sharing: off", or ask an agent (agents may turn it off or make it less precise without a card). Off drops the last position at once.

## What is kept, and who reads it

- Only the **latest position** per person, with the time it was measured, in your own data folder on the server (`people/<you>/location.json`, readable only by the service). No history. Nothing goes into logs, task events or messages to other devices.
- The phone sends a new position only when it moved far enough (100 m exact, 2 km city level) or every 15 minutes while the app is open (`shouldSend` in `web/location.ts`).
- Only your own agents read it, with the taskdesk tool `location` (place, coordinates, accuracy, age). Each read leaves a row "Read your location" in that task's chat (without the position). A task other people read (a Bot with a team, a task others follow) never gets it, and other people of a shared server never see it.
- While you share, every session gets one line that the tool exists (`locationNote` in `server/prompts.ts`); while it is off, they do not.

## For developers

- `server/location.ts`: the store, `reportFix`, `setSharing`, the card (`proposeLocation`) and `agentChange` (less at once, more by card). `server/routes/location.ts`: `GET /api/location`, `POST /api/location` (the phone's position; never an agent), `POST /api/location/settings`. The phone listener allows all three (`allowed` in `server/mobile.ts`). The card's answer is `answerProposal` in `server/routes/tasks.ts` (only the task's owner, never an agent).
- `web/location.ts`: the pure rules (precision, when to send, ages). `web/location.cases.json` runs in `web/location.test.ts`, the iPhone's `LocationRulesTests` and Android's `LocationRulesTest`: change them together.
- UI: `web/LocationShare.tsx` (Settings › Behavior), the iPhone's `BehaviorView`, Android's Behavior settings.
