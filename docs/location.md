# Location sharing

The phone app can tell Taskdesk where you are, so your agents (first of all the personal assistant) can answer "what is near me?", work out travel times and when to leave, and use the local time zone when you travel.

It is **off by default**. Only you turn it on.

## Turn it on

- **In the phone app:** Settings › Behavior › Location sharing. Pick how often and how precise:
  - **While the app is open** (the phone sends the position only while the app is in front), or **Also in the background** (the phone also sends after bigger moves, using the system's low-power "significant change" updates; the phone asks you for the "Always" permission).
  - **City level** (default; coordinates rounded to about 10 km, only the city name) or **Exact**.
- **Through an agent:** when the place would help with what you asked, an agent can ask. You get a card ("Share your location with your agents?"). Its buttons always come in the same order, least sharing first: while the app is open (city level), also in the background (city level), exact only as its own button when the agent asked for it, and Not now. Only your own click turns it on; an agent never turns it on or makes it more precise by itself. A number typed in a messenger chat does not answer this card.
- **The phone asks too:** the phone never shares more than you allowed on that phone. When the server's setting asks for more (sharing turned on from a card, or a more precise or more frequent setting), the phone app first asks: "Your Taskdesk asks to share your location: Allow / Not now". Not now turns sharing off again. A choice you make in the phone app's own settings counts as allowed.

## Turn it off

Any of these, at any time: the phone app's Settings › Behavior, Settings › Behavior in the web and desktop app (Turn off), ⌘K "Location sharing: off", or ask an agent in a task only you can read (agents there may turn it off or make it less precise without a card). Off drops the last position at once.

## What is kept, and who reads it

- Only the **latest position** per person, with the time it was measured, in your own data folder (`people/<you>/location.json` on a server with several people, `location.json` in the data folder otherwise; readable only by the service). No history. A position older than 7 days is deleted at the next read. Nothing goes into logs, task events or messages to other devices: the taskdesk tools' calls never become chat rows, also when an engine reaches them through `connectors.call_tool` (Codex, Antigravity, Taskdesk's own loop).
- The phone sends a new position only when it moved far enough (100 m exact, 2 km city level) or every 15 minutes while the app is open (`shouldSend` in `web/location.ts`). At city level the phone rounds the position before it looks up the place name and before it keeps or sends anything.
- Only your own agents read it, with the taskdesk tool `location` (place, coordinates, accuracy, age). Each read leaves a row "Read your location" in that task's chat (without the position).
- **On a server with several people**, everyone of the server can read and write in normal tasks. So only tasks no one else can read get the tool and the prompt line: your own assistant chat (WhatsApp, Telegram, …) and your Inbox conversations, and only while no other person (or another person's agent) wrote in them and nobody else follows them (`privateToOwner` in `server/location.ts`). A read checks this again. On a single-user install every task is yours and gets it. When the server moves from one person to several, the old single-user location is deleted.
- While you share, those sessions get one line that the tool exists (`locationNote` in `server/prompts.ts`); while it is off, they do not.

## Limits

- **Single-user install:** agents run as the same computer user as Taskdesk itself, so an agent with shell access could read the location file or change the setting through the local API. The phone's own confirmation (above) is what stops a change made on the server alone from sharing more; what the phone already shared can be read. Turn sharing off when you do not need it.
- **Google Play:** background location needs Google Play's background-location declaration (Play Console › App content, with a short video) before a release of the Android app with this feature. That is a release step, not part of the code.

## For developers

- `server/location.ts`: the store, `reportFix`, `setSharing`, `privateToOwner`, the card (`proposeLocation`, `locationOptions`, `locationChoice`) and `agentChange` (less at once, more by card, only in a private task). `server/routes/location.ts`: `GET /api/location`, `POST /api/location` (the phone's position; never an agent), `POST /api/location/settings`. The phone listener allows all three (`allowed` in `server/mobile.ts`). The card's answer is `answerProposal` in `server/routes/tasks.ts` (only the task's owner, never an agent or `via`, and only while the task is still private). `reachesTaskdesk` in `server/enginemcp.ts` keeps taskdesk tool calls out of the chat rows.
- `web/location.ts`: the pure rules (precision, when to send, ages, `sharesLess`, the phone's `withinAllowed`). `web/location.cases.json` runs in `web/location.test.ts`, the iPhone's `LocationRulesTests` and Android's `LocationRulesTest`: change them together.
- UI: `web/LocationShare.tsx` (Settings › Behavior), the iPhone's `BehaviorView` (`ios/Taskdesk/LocationShare.swift`), Android's Behavior settings (`ui/LocationSection.kt`, `LocationShare.kt`).
- Tests: `server/location.test.ts` (several people), `server/locationsingle.test.ts` (one person), `web/location.test.ts`.
