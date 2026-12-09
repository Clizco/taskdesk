// The common services, ready to connect with one click (web/ConnectorCatalog.tsx on the Connectors page, and the
// setup agent's list in server/setupitems.ts). `add` is what `taskdesk add` takes: a kit id from `taskdesk search`
// (a tested recipe or the official MCP registry) or the https address of the vendor's own MCP server.
// `how`: login = a browser sign-in (a small window, right on the page), none = nothing to sign in to; key = an API
// key, app = an OAuth app of the person's own (the service does not let apps register), account = a Google/Microsoft
// account: these three need more than one click, so a Taskdesk task does them for the person (`byAgent`).

export type CatalogGroup = "work" | "tasks" | "code" | "cloud" | "sales" | "money" | "data" | "design" | "web" | "auto";
export type CatalogEntry = { id: string; title: string; about: string; add: string; how: "login" | "key" | "app" | "account" | "none"; group: CatalogGroup; popular?: boolean; color: string; logo?: string };

export const CATALOG_GROUPS: { id: CatalogGroup; title: string }[] = [
  { id: "work", title: "Mail, chat and files" },
  { id: "tasks", title: "Projects and docs" },
  { id: "code", title: "Code and dev tools" },
  { id: "cloud", title: "Hosting and databases" },
  { id: "sales", title: "Sales, marketing and support" },
  { id: "money", title: "Payments" },
  { id: "data", title: "Analytics and monitoring" },
  { id: "design", title: "Design, sites and media" },
  { id: "web", title: "Search and web" },
  { id: "auto", title: "Automation" },
];

// Only services with an official connector (the vendor's own MCP server, or our tested recipe), so every Connect works.
export const CATALOG: CatalogEntry[] = [
  { id: "google", title: "Google Workspace", about: "Gmail, Calendar, Drive, Docs, Sheets", add: "google", how: "account", group: "work", popular: true, color: "#4285f4" },
  { id: "ms365", title: "Microsoft 365", about: "Outlook mail and calendar, OneDrive, To Do", add: "ms365", how: "account", group: "work", popular: true, color: "#0078d4" },
  { id: "slack", title: "Slack", about: "Read, search and post messages as you", add: "slack", how: "key", group: "work", popular: true, color: "#4a154b" },
  { id: "zoom", title: "Zoom", about: "Meetings and recordings", add: "io.github.zoom/zoom-meetings", how: "app", group: "work", color: "#0b5cff" },
  { id: "calcom", title: "Cal.com", about: "Bookings and event types", add: "calcom", how: "key", group: "work", color: "#292929" },
  { id: "dropbox", title: "Dropbox", about: "Files and shared folders", add: "https://mcp.dropbox.com/mcp", how: "login", group: "work", color: "#0061ff" },
  { id: "box", title: "Box", about: "Files, folders and metadata", add: "https://mcp.box.com/mcp", how: "app", group: "work", color: "#0061d5" },
  { id: "notion", title: "Notion", about: "Search, read and edit pages and databases", add: "com.notion/mcp", how: "login", group: "tasks", popular: true, color: "#191919" },
  { id: "atlassian", title: "Jira and Confluence", about: "Issues, pages and Loom (Atlassian)", add: "com.atlassian/atlassian-mcp-server", how: "login", group: "tasks", color: "#0052cc" },
  { id: "asana", title: "Asana", about: "Projects, tasks and goals", add: "https://mcp.asana.com/v2/mcp", how: "app", group: "tasks", color: "#f06a6a" },
  { id: "clickup", title: "ClickUp", about: "Tasks, docs and goals", add: "https://mcp.clickup.com/mcp", how: "login", group: "tasks", color: "#7b68ee" },
  { id: "monday", title: "monday.com", about: "Boards, items and updates", add: "com.monday/monday.com", how: "key", group: "tasks", color: "#ff3d57" },
  { id: "todoist", title: "Todoist", about: "Tasks and projects", add: "net.todoist/mcp", how: "login", group: "tasks", color: "#e44332" },
  { id: "airtable", title: "Airtable", about: "Bases, tables and records", add: "com.airtable/mcp", how: "login", group: "tasks", color: "#18bfff" },
  { id: "github", title: "GitHub", about: "Repos, issues, pull requests and Actions", add: "io.github.github/github-mcp-server", how: "key", group: "code", popular: true, color: "#24292f" },
  { id: "linear", title: "Linear", about: "Issues, projects and cycles", add: "linear", how: "key", group: "code", popular: true, color: "#5e6ad2" },
  { id: "gitlab", title: "GitLab", about: "Projects, issues and merge requests", add: "com.gitlab/mcp", how: "login", group: "code", color: "#fc6d26" },
  { id: "sentry", title: "Sentry", about: "Errors, traces and releases", add: "https://mcp.sentry.dev/mcp", how: "login", group: "code", color: "#362d59" },
  { id: "circleci", title: "CircleCI", about: "Pipelines and test results", add: "com.circleci/mcp", how: "key", group: "code", color: "#343434" },
  { id: "postman", title: "Postman", about: "Collections and API tests", add: "com.postman/postman-mcp-server", how: "key", group: "code", color: "#ff6c37" },
  { id: "context7", title: "Context7", about: "Up-to-date docs for libraries", add: "https://mcp.context7.com/mcp", how: "none", group: "code", color: "#059669", logo: "context7.png" },
  { id: "vercel", title: "Vercel", about: "Deployments, logs and domains", add: "com.vercel/vercel-mcp", how: "login", group: "cloud", color: "#000000" },
  { id: "cloudflare", title: "Cloudflare", about: "Workers, DNS and zones", add: "https://mcp.cloudflare.com/mcp", how: "login", group: "cloud", color: "#f38020" },
  { id: "netlify", title: "Netlify", about: "Sites, deploys and forms", add: "https://netlify-mcp.netlify.app/mcp", how: "login", group: "cloud", color: "#00ad9f" },
  { id: "railway", title: "Railway", about: "Services, deploys and logs", add: "com.railway/mcp", how: "login", group: "cloud", color: "#0b0d0e" },
  { id: "supabase", title: "Supabase", about: "Databases, auth and storage", add: "com.supabase/mcp", how: "login", group: "cloud", color: "#3ecf8e" },
  { id: "neon", title: "Neon", about: "Serverless Postgres", add: "https://mcp.neon.tech/mcp", how: "login", group: "cloud", color: "#00e599" },
  { id: "mongodb", title: "MongoDB", about: "Atlas clusters and data", add: "https://mcp.mongodb.com/mcp", how: "app", group: "cloud", color: "#47a248" },
  { id: "prisma", title: "Prisma", about: "Postgres databases and schema", add: "io.prisma/mcp", how: "key", group: "cloud", color: "#2d3748" },
  { id: "upstash", title: "Upstash", about: "Redis, queues and vectors", add: "io.github.upstash/upstash-mcp-server", how: "login", group: "cloud", color: "#00e9a3" },
  { id: "hubspot", title: "HubSpot", about: "Contacts, deals and companies", add: "hubspot", how: "key", group: "sales", popular: true, color: "#ff7a59" },
  { id: "attio", title: "Attio", about: "Records, lists and notes", add: "https://mcp.attio.com/mcp", how: "login", group: "sales", color: "#0e0e10" },
  { id: "intercom", title: "Intercom", about: "Conversations and contacts", add: "https://mcp.intercom.com/mcp", how: "login", group: "sales", color: "#1f8ded" },
  { id: "mailchimp", title: "Mailchimp", about: "Audiences and campaigns", add: "https://mcp.mailchimp.com/mcp", how: "login", group: "sales", color: "#ffe01b" },
  { id: "resend", title: "Resend", about: "Send and track emails", add: "com.resend/mcp", how: "login", group: "sales", color: "#000000" },
  { id: "stripe", title: "Stripe", about: "Customers, payments and invoices", add: "com.stripe/mcp", how: "login", group: "money", color: "#635bff" },
  { id: "paypal", title: "PayPal", about: "Orders, invoices and disputes", add: "https://mcp.paypal.com/mcp", how: "login", group: "money", color: "#003087" },
  { id: "square", title: "Square", about: "Payments, orders and catalog", add: "https://mcp.squareup.com/mcp", how: "login", group: "money", color: "#3e4348" },
  { id: "posthog", title: "PostHog", about: "Analytics, feature flags and experiments", add: "com.posthog/mcp", how: "login", group: "data", color: "#f54e00" },
  { id: "mixpanel", title: "Mixpanel", about: "Events, funnels and reports", add: "https://mcp.mixpanel.com/mcp", how: "login", group: "data", color: "#7856ff" },
  { id: "datadog", title: "Datadog", about: "Metrics, logs and monitors", add: "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", how: "login", group: "data", color: "#632ca6" },
  { id: "pagerduty", title: "PagerDuty", about: "Incidents and on-call", add: "io.github.PagerDuty/pagerduty-mcp", how: "app", group: "data", color: "#06ac38" },
  { id: "figma", title: "Figma", about: "Design files and components", add: "com.figma.mcp/mcp", how: "login", group: "design", color: "#a259ff" },
  { id: "canva", title: "Canva", about: "Create, edit and export designs", add: "com.canva.mcp/mcp", how: "login", group: "design", color: "#00c4cc" },
  { id: "miro", title: "Miro", about: "Boards and sticky notes", add: "https://mcp.miro.com/mcp", how: "login", group: "design", color: "#ffd02f" },
  { id: "webflow", title: "Webflow", about: "Sites, pages and CMS", add: "com.webflow/mcp", how: "login", group: "design", color: "#146ef5" },
  { id: "wix", title: "Wix", about: "Sites, stores and bookings", add: "https://mcp.wix.com/mcp", how: "login", group: "design", color: "#0c6efc" },
  { id: "framer", title: "Framer", about: "Sites and CMS", add: "https://mcp.framer.com/mcp", how: "login", group: "design", color: "#0055ff" },
  { id: "elevenlabs", title: "ElevenLabs", about: "Voices and speech", add: "io.elevenlabs/mcp", how: "app", group: "design", color: "#000000" },
  { id: "exa", title: "Exa", about: "Web search for agents", add: "ai.exa/exa", how: "none", group: "web", color: "#1818eb" },
  { id: "tavily", title: "Tavily", about: "Search and extract pages", add: "https://mcp.tavily.com/mcp", how: "login", group: "web", color: "#2b2d42" },
  { id: "brave", title: "Brave Search", about: "Web, news and images", add: "io.github.brave/brave-search-mcp-server", how: "key", group: "web", color: "#fb542b" },
  { id: "firecrawl", title: "Firecrawl", about: "Crawl and scrape pages", add: "io.github.firecrawl/firecrawl-mcp-server", how: "key", group: "web", color: "#fa5d19" },
  { id: "apify", title: "Apify", about: "Ready-made scrapers", add: "com.apify/apify-mcp-server", how: "key", group: "web", color: "#246dff" },
  { id: "zapier", title: "Zapier", about: "Actions in 8,000+ other apps", add: "com.zapier/mcp", how: "login", group: "auto", color: "#ff4f00" },
  { id: "make", title: "Make", about: "Your scenarios as tools", add: "com.make/mcp-server", how: "login", group: "auto", color: "#6d00cc" },
];

/** The entry's logo under web/public/connectors (SOURCES.md there): `<id>.svg` unless the entry names its own file. */
export const logoOf = (e: CatalogEntry) => `/connectors/${e.logo ?? `${e.id}.svg`}`;

export const HOW_TEXT: Record<CatalogEntry["how"], string> = {
  login: "Sign in in a small window",
  key: "A Taskdesk task gets the API key for you",
  app: "A Taskdesk task sets up the sign-in for you",
  account: "A Taskdesk task signs in the account with you",
  none: "No sign-in needed",
};

/** Connect needs more than one click (a key, an own OAuth app, an account): a Taskdesk task does it for the person. */
export const byAgent = (e: Pick<CatalogEntry, "how">) => e.how === "key" || e.how === "app" || e.how === "account";

// Parts of an address or registry name that say nothing about the service.
const GENERIC = ["mcp", "com", "io", "net", "ai", "app", "dev", "api", "v1", "v2", "server", "github", "www"];

/**
 * Google: by default the open connector (workspace-mcp) signs in with Taskdesk's built-in Google client
 * (`kit/google-client.json`, read by `googleClient` in `kit/lib/googleclient.mjs`), so there is nothing to make or
 * store: add it and sign in. The agent checks that file itself (an older kit or a fork may have none), so this text
 * holds with or without it. A client of the person's own is an override: only when they ask for one, or when no
 * built-in client is here; then every way without a Google Cloud project first (a client already in the key store,
 * protected, Claude's own connectors on a computer signed in to claude.ai), and a project only after a yes on a card.
 * `protectedGoogle`: the server has the phone app's Google sign-in, offered as the other choice.
 */
function googleSteps({ shared, protectedGoogle, signIn }: { shared: boolean; protectedGoogle: boolean; signIn: (n: string) => string }): string[] {
  const add = `\`taskdesk add google --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`;
  const kit = 'the kit is two folders up from `readlink -f "$(command -v taskdesk)"`';
  const fallback = [
    "A Google client is already in the key store: `taskdesk secret list --all` names GOOGLE_OAUTH_CLIENT_ID (never print a value). Then add it as above; the kit uses that client.",
    ...(protectedGoogle
      ? ["Protected: this server's phone app signs in to Google itself (Settings › Protected › Add Google, read only or with writing); its sign-in lives only on my phone and each task asks me there once. Tell me that on one card (option \"Done, I added it\"), then check it."]
      : []),
    ...(!shared
      ? ["Claude's own connectors: when Claude Code on this computer is signed in with my claude.ai login (`claude auth status`; an API key or a long-lived setup token does not count), I can turn on Gmail, Google Calendar and Google Drive at claude.ai › Settings › Connectors, and Claude sessions here get them by themselves (`claude mcp list` shows them as \"claude.ai Gmail\" and so on). Say on the card that they reach only Claude sessions, not Codex, Antigravity or other models, and have fewer tools than the open connector."]
      : []),
  ];
  return [
    `Ask me on a card which Google account to connect (offer the addresses you know from my saved logins), unless only one fits.${protectedGoogle ? " On the same card offer Protected as the other choice: the sign-in stays on my phone and each task asks me there once (the phone app's Settings › Protected › Add Google, which I do myself; then check it). The default is the open connector below, always on without asking." : ""}`,
    `Default: Taskdesk's built-in Google client, nothing to make or store, I only sign in. It is there when the kit's \`google-client.json\` (${kit}; \`googleClient\` in its \`lib/googleclient.mjs\` reads it) has a \`desktop\` client with an \`id\`, and TASKDESK_GOOGLE_CLIENT is not \`off\`. Then ${add}`,
    `A client of my own instead is optional: only when I ask for one, or when no built-in client is here (that file missing or empty, as in a fork, or turned off). Then take the first of these ways that works; none needs a Google Cloud project:\n${fallback.map((w, i) => `   ${"abc"[i]}. ${w}`).join("\n")}`,
    `Only when I asked for a client of my own or none of these works: make one in a Google Cloud project (about 10 minutes; one client serves the whole team). Never start that on your own: ask me on one card first, saying why (Google gives no client without a project), what it takes and what the other ways would need. Only on my yes: make it yourself in ${shared ? "the server browser" : "the browser"} (sign in with \`login_fill\` where you can), following the kit's docs/connectors.md, section "Google" (${kit}). Import its JSON with \`taskdesk secret import <file>\` (never print it), delete the file, \`taskdesk apply\`, then ${add}`,
  ];
}

/** Is an entry already connected? A connector named like the entry, or one whose name starts with it (google-work). */
export function connectedAs(e: CatalogEntry, names: string[]): string | null {
  const id = e.id.toLowerCase();
  const last = e.add.replace(/^https?:\/\//, "").split(/[/.]/).filter((w) => w && !GENERIC.includes(w));
  return names.find((n) => {
    const x = n.toLowerCase();
    return x === id || x.startsWith(`${id}-`) || last.includes(x);
  }) ?? null;
}

/** The name a new connector got: the one in `after` that was not in `before`. */
export const newName = (before: string[], after: string[]) => after.find((n) => !before.includes(n)) ?? null;

/**
 * The prompt of the task that connects one service for the person: a key, an OAuth app of their own or an account
 * (`byAgent`), a failed in-place sign-in, or every Connect on a computer on its own. The agent does every step it
 * can itself (the server browser, the person's saved logins), so the person does as little as possible.
 * `shared`: a shared server (Taskdesk's own sign-in and its redirect), else a computer on its own (the kit's).
 */
export function connectPrompt(
  e: CatalogEntry,
  { shared = false, failed, protectedGoogle = false }: { shared?: boolean; failed?: string; protectedGoogle?: boolean } = {},
): string {
  const name = e.id;
  // On a shared server Taskdesk's own sign-in (its link comes back to the server); on a computer on its own the kit's,
  // which comes back to localhost.
  const signIn = (n: string) =>
    shared
      ? `\`api\` POST /api/logins/login with {"name": "${n}"} gives the link; open it in the server browser and finish it with \`login_fill\`.`
      : `\`taskdesk gateway login ${n} --start\` gives the link (JSON, \`url\`); open it in Chrome and sign in; the browser then ends on a http://localhost:53682/callback… page that does not load: pass that whole address to \`taskdesk gateway login --finish '<address>'\`.`;
  const redirectStep = shared
    ? `the address from \`api\` GET /api/logins/redirect?name=${name}`
    : "`http://localhost:53682/callback`";
  const steps =
    e.how === "none"
      ? [`\`taskdesk add ${e.add} --name ${name}\`. Nothing to sign in to.`]
      : e.how === "key"
        ? [
            `\`taskdesk add ${e.add} --name ${name}\`. It names the key it waits for.`,
            `Get that key yourself: open the service's API key page in the server browser, sign in with \`login_fill\` (a "Sign in with Google" button, then \`login_fill\` on Google's page), create a key named "Taskdesk" with the least rights the connector needs.`,
            "Put it straight into the key store, never into a message to me, a file or a log: pipe it into `taskdesk secret set <NAME> --stdin` without printing it. Then `taskdesk apply`.",
            "Only when the service blocks you (no saved login, 2FA on my phone, a paid plan): ask me on a card for exactly that one step, or for the key through a command card with `taskdesk secret set <NAME>` and `secret: true`.",
          ]
        : e.how === "app"
          ? [
              `${e.title} does not let apps register themselves, so the sign-in needs an OAuth app of my own. Create it yourself in ${e.title}'s developer console in the server browser (sign in with \`login_fill\`): name "Taskdesk", redirect URL ${redirectStep}, the scopes the connector needs.`,
              "Store its client secret (if it has one) like a key: pipe it into `taskdesk secret set " + name.toUpperCase().replace(/[^A-Z0-9]+/g, "_") + "_OAUTH_CLIENT_SECRET --stdin` without printing it.",
              `\`taskdesk add ${e.add} --name ${name} --client-id <its client id> --client-secret-key ${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_OAUTH_CLIENT_SECRET\` (leave out the secret part when the app has none).`,
              `Then the sign-in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
              "When the service has no developer console for me, or another official way works without an own app (a personal access token), use that instead.",
            ]
          : e.id === "google"
            ? googleSteps({ shared, protectedGoogle, signIn })
            : e.how === "account"
            ? [
                `Ask me on a card which ${e.title} account to connect (offer the addresses you know from my saved logins), unless only one fits.`,
                `\`taskdesk add ${e.add} --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`,
              ]
            : [
                `\`taskdesk add ${e.add} --name ${name}\`.`,
                `Sign it in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
              ];
  return `Connect ${e.title} as a connector for all my agents, and do every step yourself.
${failed ? `\nConnecting it right on the Connectors page failed: ${failed}\n` : ""}
${steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}
${steps.length + 1}. Check it: \`taskdesk doctor\`, then one real call of a read-only tool of the new connector. Fix what fails.
${steps.length + 2}. Tell me in one line that it works (Settings › Connectors shows it as connected).

Never ask for a password and never write a key into a message to me. Ask me only for what only I can do.`;
}
