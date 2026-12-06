import { keyText, modKey } from "./keys.ts";
import { StarPrompt } from "./StarPrompt.tsx";
import { noteSent } from "./star.ts";
import { cloneElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runNextNow, runJobNow, toggleAllJobs, toggleJob } from "./jobs.tsx";
import {
  api,
  wsUrl,
  type AccountInfo,
  type ChatEvent,
  type Command,
  type GitInfo,
  type Task,
} from "./api.ts";
import { Chat, EXPLAIN, PICK_SEND, PICK_TOGGLE, type CardRef } from "./Chat.tsx";
import { OPEN_FIND } from "./find.ts";
import {
  AccountSwitch,
  TaskModel,
  CommandPalette,
  Help,
  RemindDialog,
  whenText,
  type PaletteCommand,
} from "./dialogs.tsx";
import { here, setMode } from "./mode.ts";
import { VOICE_SETTING } from "./Voice.tsx";
import { getCaps, has, setCaps, type Caps, type ServerCaps } from "./caps.ts";
import { canNotify, newInNeedsInput, notifyNew, notifyTeammate } from "./notify.ts";
import { NewSession, newTaskId, type NewTask } from "./NewSession.tsx";
import type { Recording } from "./voice.ts";
import { Onboarding } from "./Onboarding.tsx";
import { I, TaskMark } from "./icons.tsx";
import { ago, folderName } from "./md.tsx";
import { splitIssueKey } from "./issuekey.ts";
import { Panel } from "./Panel.tsx";
import { Connectors } from "./Connectors.tsx";
import { PlacesDialog } from "./Places.tsx";
import { MacBrowserDialog, ServerBrowser } from "./Browser.tsx";
import { LINK_EVENT, PREVIEW_LINK, linksInServerBrowser, localhostIsMac, plainClick, previewable, serverBrowserUrl, forgetLinkChoice } from "./links.ts";
import { ArtifactPane, isArtifact, viewArtifact } from "./Artifact.tsx";
import type { BotStats, Link, MacPage, Place, RemindFrom, SystemStatus, WhatsAppSummary } from "./api.ts";
import { setViewOnly } from "./api.ts";
import { remindAtOf } from "./when.ts";
import { archiveLabel, botAway, needsYou, viewOf, type View } from "./view.ts";
import { LinkPicker, taskLinks } from "./LinkPicker.tsx";
import { TerminalPane, type TermSpec } from "./Terminal.tsx";
import { providerCan, refreshModels, useModels } from "./Models.tsx";
import { needsPerson } from "./view.ts";
import { amAdmin, canDo, filterTasks, isMine, nextWho, isMultiplayer, myBot, myId, onlyText, personName, setMe, teammateNote, type Me, type OwnerAction, type Who } from "./team.ts";
import { Avatar } from "./Team.tsx";
import { ModelsPage } from "./ModelsPage.tsx";
import { UsagePage } from "./Usage.tsx";
import { Logins } from "./Logins.tsx";
import { MAC_EVENT, MacDialog, SITE_LOGINS_EVENT, SiteLoginRequests, refreshMac, useMac } from "./Mac.tsx";
import { PairPhone } from "./PairPhone.tsx";
import { BugReport, type ReportOpen } from "./BugReport.tsx";
import { clientInfo, statusText, takeScreenshot } from "./bugreport.ts";
import type { BugReportRow, ServerUpdate, VersionInfo } from "./api.ts";
import { behindNotice, UPDATE_COMMAND } from "./behind.ts";
import { autoHideMs, ended, serverFeed, type UpdateFeed } from "./updateprogress.ts";
import { UpdatePanel } from "./UpdateProgress.tsx";
import { AppsBox, appsToShow } from "./AppsBox.tsx";
import { WhatsAppPage, waStateText } from "./WhatsApp.tsx";
import { SetupRail, useSetupChecklist } from "./SetupChecklist.tsx";
import { PasswordsPage } from "./Passwords.tsx";
import { SETUP_ITEMS_EVENT, progress, showSetup } from "./setupItems.ts";
import { connectPrompt } from "./connectorCatalog.ts";
import { NEW_TODO, TODOS_EVENT, TodosPage, YourTodos } from "./Todos.tsx";
import { LaterPage, WorkflowsPage } from "./TaskPages.tsx";
import { withFace } from "./botface.ts";
import { BotSettings, BotsBoard, BotsSide, BotTiles, companiesOf, HireBot, TEMPLATES, type BotTemplate, type Hire } from "./Bots.tsx";
import { builderPrompt, hirePrompt } from "./botdir.ts";
import { parseRoute, routeHash, sameRoute, type Route } from "./route.ts";
import { BrowserNotify, LinkWhere, NameField, Settings, SetGroup, SetRow, SetSwitch, SetTitle, type SettingsId, type SettingsSection } from "./Settings.tsx";
import { patches, TaskActions, useOptimisticEvents, useOptimisticTasks } from "./optimistic.ts";
import { upNext } from "./inbox.ts";

/**
 * The desktop app's Update Now (electron/main.cjs `update:now`). Mac: brings the Mac's Taskdesk copy to the newest
 * trunk (true/false). Windows: the installed app gets its newest release and restarts into it ('restarting',
 * 'downloading', 'latest', 'error', 'off'; electron/updater.cjs).
 */
// The Mac app's "come to the front" (electron/main.cjs 'window:front'): the main window's taskdeskApp, the private
// window's taskdeskFront (activate-preload.cjs); a plain browser has neither.
// It answers true when it brought the window forward (false while Taskdesk was already the active app); an app
// build from before that answer gives undefined.
const desktopFront = () => {
  const w = window as Window & { taskdeskApp?: { bringToFront?: () => Promise<boolean> | void }; taskdeskFront?: () => Promise<boolean> | void };
  return w.taskdeskApp?.bringToFront ?? w.taskdeskFront;
};
type DesktopUpdater = {
  updateNow?: () => Promise<boolean | string>;
  updateProgress?: () => Promise<UpdateFeed | null>;
  onUpdateProgress?: (cb: (p: UpdateFeed | null) => void) => () => void;
};
const desktopUpdater = () => (window as Window & { taskdeskApp?: DesktopUpdater }).taskdeskApp;
const macUpdater = () => desktopUpdater()?.updateNow;
// When this browser asked the server for an update (ms), kept across a reload: the panel follows it to the end.
const SRV_ASKED_KEY = "srv-update-asked";
import { sideQuestion, withNote } from "./dock.ts";
import { DOCK_KEY } from "./Dock.tsx";

// A view is where a task shows. Status is the service's; a reminder or a workflow waiting for its next run hides a task from Needs you.
const inElectron = navigator.userAgent.includes("Electron");
// The desktop app on a Mac: only there is there a local service for private sessions (Windows and Linux show a server).
const inMacApp = inElectron && navigator.userAgent.includes("Macintosh");
type ChromeAtStartApp = { chromeAtStart?: () => Promise<boolean>; setChromeAtStart?: (on: boolean) => Promise<boolean> };
const chromeAtStartApp = () => (window as Window & { taskdeskApp?: ChromeAtStartApp }).taskdeskApp;
const tileWindows = () => {
  window.open("taskdesk://tile");
};
// Private sessions (⌥⌘P): the Mac app opens the Mac's own Taskdesk in a window of its own (electron/main.cjs).
const openPrivate = () => {
  window.open("taskdesk://private");
};

// The first three are the tabs at the top; the ones with an icon are entries in the sidebar.
const TABS: { id: View; label: string; key: string; icon?: keyof typeof I }[] =
  [
    { id: "input", label: "Needs you", key: "I" },
    { id: "working", label: "Working", key: "W" },
    { id: "archived", label: "Archive", key: "A" },
    { id: "reminders", label: "Later", key: "R", icon: "clock" },
    { id: "workflows", label: "Workflows", key: "F", icon: "repeat" },
  ];
/** Views with a page of their own on a wide screen (web/TaskPages.tsx), and the pages that list tasks or to-dos. */
const VIEW_PAGE: Partial<Record<View, "later" | "workflows">> = { reminders: "later", workflows: "workflows" };
const LIST_PAGES = new Set<string>(["todos", "later", "workflows"]);
const TAB_NAME = Object.fromEntries(TABS.map((t) => [t.id, t.label])) as Record<
  View,
  string
>;
const EMPTY: Record<View, [string, string]> = {
  input: [
    "Nothing needs you.",
    "Your agents have it. New questions show up here.",
  ],
  working: [
    "No agent is at work.",
    "Start a task and the agent works on it in the background.",
  ],
  workflows: [
    "No workflows.",
    "Ask a task to do something again and again (“check this channel every 20 minutes”). It waits here between runs.",
  ],
  reminders: [
    "Nothing for later.",
    "Press H on a task to hide it until a time. Then it comes back to Needs you.",
  ],
  archived: [
    "Nothing archived yet.",
    "Press E on a task when you are done with it.",
  ],
};
export /** The Archive list sorts by when a task was archived, not by its last change. */
const archivedTime = (t: Task) => t.archivedAt ?? t.updatedAt;

/** How many tasks from the top of the open list load before they are opened. */
const PREFETCH_TOP = 8;
const nextRun = (t: Task) =>
  t.workflow?.jobs.length
    ? Math.min(...t.workflow.jobs.map((j) => j.nextRunAt))
    : null;
const PENDING_LABEL: Record<string, string> = {
  ask: "Question",
  done: "Done",
  reply: "Reply",
  stopped: "Stopped",
  error: "Error",
  limit: "Usage limit",
};

const isTyping = () => {
  const el = document.activeElement as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "TEXTAREA" ||
      el.tagName === "INPUT" ||
      el.tagName === "SELECT" ||
      el.isContentEditable ||
      !!el.closest(".term"))
  );
};
/** Whether a media query matches, following changes (window size, a mouse attached). */
function useMedia(q: string) {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // storage blocked
    }
  },
};

export function App() {
  const [serverTasks, setTasks] = useState<Task[]>([]);
  // Every action shows at once; the service gets it in the background (web/optimistic.ts).
  const { tasks: tasksAll, mutate, add: addNow } = useOptimisticTasks(serverTasks);
  // The WhatsApp chat (the Personal Assistant) opens from Bots only: never in the lists, Needs you or counts.
  const tasks = useMemo(() => tasksAll.filter((t) => !t.channel), [tasksAll]);
  const [loaded, setLoaded] = useState(false);
  // Tab and open task survive a reload (a new UI build reloads the page): the person stays where they were.
  const [tab, setTab] = useState<View>(() => {
    const v = store.get("tab");
    return TABS.some((t) => t.id === v) ? (v as View) : "input";
  });
  const [palette, setPalette] = useState(false);
  const [remind, setRemind] = useState(false);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  // Views depend on the clock (a reminder ends, a run is due): look again every 30 s.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // ?task=<id>: open on that task (the Mac app's private window after New task › Private).
  const [selected, setSelected] = useState<string | null>(() => {
    const q = new URLSearchParams(location.search).get("task");
    if (q) {
      history.replaceState(null, "", location.pathname + location.hash);
      return q;
    }
    return store.get("selected");
  });
  useEffect(() => store.set("tab", tab), [tab]);
  useEffect(() => {
    if (selected) store.set("selected", selected);
  }, [selected]);
  const [serverEvents, setEvents] = useState<Record<string, ChatEvent[]>>({});
  const eventsRef = useRef(serverEvents);
  eventsRef.current = serverEvents;
  // What the chat shows: the service's events plus my messages and answers it does not have yet (instant UI).
  const { events, send: sendNow, patch: patchNow } = useOptimisticEvents(serverEvents);
  const selectedRef = useRef(selected);
  const switchTabRef = useRef<(v: View) => void>(() => {});
  selectedRef.current = selected;
  // Loads of chat events: at most two at a time, the open task jumps the queue.
  const evLoads = useRef({ queue: [] as string[], busy: new Set<string>(), running: 0 });
  const loadEvents = useCallback((id: string, first = false, again = false) => {
    const q = evLoads.current;
    if (q.busy.has(id)) {
      // Already waiting: the open task moves to the front.
      const at = q.queue.indexOf(id);
      if (first && at > 0) q.queue.unshift(...q.queue.splice(at, 1));
      return;
    }
    if (!again && eventsRef.current[id]) return;
    q.busy.add(id);
    if (first) q.queue.unshift(id);
    else q.queue.push(id);
    const pump = () => {
      while (q.running < 2 && q.queue.length) {
        const next = q.queue.shift()!;
        q.running++;
        const before = new Set((eventsRef.current[next] ?? []).map((e) => e.id));
        api
          .events(next)
          .then((evs) =>
            setEvents((all) => {
              // Live events that came while this load ran are not in its answer yet: keep them.
              const have = new Set(evs.map((e) => e.id));
              const extra = (all[next] ?? []).filter((e) => !have.has(e.id) && !before.has(e.id));
              return { ...all, [next]: extra.length ? [...evs, ...extra] : evs };
            }),
          )
          .catch(() => {})
          .finally(() => {
            q.running--;
            q.busy.delete(next);
            pump();
          });
      }
    };
    pump();
  }, []);
  const [streams, setStreams] = useState<Record<string, string>>({});
  const [info, setInfo] = useState<Record<string, GitInfo>>({});
  const [creating, setCreating] = useState(false);
  // A new task whose create failed in the background: the composer opens again with the draft and this error.
  const [createError, setCreateError] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  // Report a bug (web/BugReport.tsx): open with its picture, taken before the dialog shows.
  const [report, setReport] = useState<ReportOpen | null>(null);
  const openReport = useCallback(async (o: { task?: string | null; offer?: string | null; kind?: "bug" | "idea" } = {}) => {
    const desktopShot = !!(window as Window & { taskdeskApp?: { capture?: unknown } }).taskdeskApp?.capture;
    // The desktop app pictures the whole window, so the dialog waits for it; the web draws the page without the dialog.
    const shot = desktopShot ? await takeScreenshot() : takeScreenshot();
    setReport({ task: o.task ?? null, offer: o.offer ?? null, kind: o.kind, shot });
  }, []);
  const [bugOffers, setBugOffers] = useState<boolean | null>(null);
  const [bugRows, setBugRows] = useState<BugReportRow[] | null>(null);
  const [bugGithub, setBugGithub] = useState<{ repo: string; login: string | null } | null>(null);
  const [linkPicker, setLinkPicker] = useState(false);
  // Settings (⌘,): one screen with every setting. The old dialogs (⇧A, ⇧M, ⇧L, ⇧D, ⇧I) are its sections now:
  // their open flags say which section shows, and closing one closes Settings.
  // The big screens are pages with an address (web/route.ts): #/settings/<id>, #/setup, #/welcome, #/bots,
  // #/bots/new, #/bots/<id>. A reload keeps the page; Back and Esc go back. Opening one pushes it on the history,
  // switching Settings sections replaces it (Back leaves Settings).
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    // An old link (#settings=iphone) or an unknown one gets its own address.
    const on = () => {
      const r = parseRoute(location.hash);
      if (location.hash && routeHash(r) !== location.hash) history.replaceState(history.state, "", location.pathname + location.search + routeHash(r));
      setRoute(r);
    };
    on();
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  const go = useCallback((r: Route, replace = false) => {
    if (sameRoute(r, routeRef.current)) return;
    const url = location.pathname + location.search + routeHash(r);
    const depth = (history.state as { tdDepth?: number } | null)?.tdDepth ?? 0;
    if (replace) history.replaceState({ tdDepth: depth }, "", url);
    else history.pushState({ tdDepth: depth + 1 }, "", url);
    routeRef.current = r;
    setRoute(r);
  }, []);
  /** Back from a page: the history's step when the app made it, else home (a page opened from its address). */
  const back = useCallback(() => {
    if (((history.state as { tdDepth?: number } | null)?.tdDepth ?? 0) > 0) history.back();
    else go({ page: "home" }, true);
  }, [go]);
  /** Close one page: back, but only while that page is the one on screen. */
  const closePage = useCallback((page: Route["page"]) => {
    if (routeRef.current.page === page) back();
  }, [back]);
  /** Opening a task (or a board) from a list page (To-dos, Later, Workflows) or from Hire a Bot / Bot settings leaves that page. */
  const leaveListPage = useCallback((replace = false) => {
    if (LIST_PAGES.has(routeRef.current.page) || routeRef.current.page === "hire" || routeRef.current.page === "bot") go({ page: "home" }, replace);
  }, [go]);
  const settings = route.page === "settings" ? (route.section as SettingsId) : null;
  const setSettings = useCallback(
    (id: SettingsId | null) => (id ? go({ page: "settings", section: id }, routeRef.current.page === "settings") : closePage("settings")),
    [go, closePage],
  );
  const opener = (id: SettingsId) => (v: boolean) => setSettings(v ? id : null);
  const accounts = settings === "accounts";
  const setAccounts = useMemo(() => opener("accounts"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const connectors = settings === "connectors";
  const setConnectors = useMemo(() => opener("connectors"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The welcome tour: once on the first start, again from ⌘K.
  const tour = route.page === "welcome";
  // To-dos have a page of their own (#/todos, G T); the sidebar keeps one row that opens it.
  const todosPage = route.page === "todos";
  // Later and Workflows too (#/later G R, #/workflows G F; web/TaskPages.tsx). The phone keeps them as segments.
  const laterPage = route.page === "later";
  const flowsPage = route.page === "workflows";
  const listPage = todosPage || laterPage || flowsPage;
  const setTour = useCallback((v: boolean) => (v ? go({ page: "welcome" }) : closePage("welcome")), [go, closePage]);
  // The setup checklist: on the right of the setup session (SetupRail); the sidebar entry, ⇧S and ⌘K open the session.
  const [setupList] = useSetupChecklist(60_000);
  // The apps box (AppsBox.tsx): hidden for good once the person closes it (their settings).
  const [appsClosed, setAppsClosed] = useState(true);
  useEffect(() => {
    api.settings().then((s) => setAppsClosed(s.appsBoxClosed === true), () => {});
  }, []);
  const firstStart = useRef(false);
  // Keep awake (⇧W): the Mac does not sleep, lid closed too, while a task is in Working.
  const [keepAwake, setKeepAwake] = useState(true);
  // Server mode (TASKDESK_MODE=server on Linux): no keep awake, no Chrome next to the app, no Electron menu.
  const [server, setServer] = useState(false);
  // Private sessions (the Mac's own Taskdesk while a server is set up): nothing here goes to the server.
  const [privateSide, setPrivateSide] = useState(false);
  // What is set up here (caps.ts): keys, commands and Settings rows show only with their prerequisite.
  const [srvCaps, setSrvCaps] = useState<ServerCaps>(getCaps());
  // Claude in Chrome in any Chrome profile (the setup check): without it the footer's Chrome line stays quiet.
  const [extensionAnywhere, setExtensionAnywhere] = useState(true);
  // The WhatsApp chat (⇧H, WhatsApp.tsx): only when the server runs it (/api/setup `whatsapp`), never on the private side.
  const [waOn, setWaOn] = useState(false);
  const [wa, setWa] = useState<WhatsAppSummary | null>(null);
  const loadWa = useCallback(() => {
    api
      .whatsapp()
      .then(setWa)
      .catch(() => {});
  }, []);
  // What this server has set up (caps): at start, and again after every (re)connect, so a page that reloaded on a
  // new build while the old service still ran gets the new service's caps (e.g. a feature flag) once it is up.
  useEffect(() => {
    const load = () => api
      .setup()
      .then((s) => {
        setMode(s.mode, s.hub);
        setServer(s.mode === "server");
        setPrivateSide(!!s.private);
        setCaps({ incognito: s.mode === "server", ...(s.incognito !== undefined ? { incognito: s.incognito } : {}), ...s.caps });
        setSrvCaps(getCaps());
        setExtensionAnywhere(!!s.extension);
        setWaOn(!!s.whatsapp && !s.private);
      })
      .catch(() => {});
    void load();
    window.addEventListener("taskdesk:connected", load);
    return () => window.removeEventListener("taskdesk:connected", load);
  }, []);
  useEffect(() => {
    if (!waOn) return;
    loadWa();
    const t = setInterval(loadWa, 60_000);
    return () => clearInterval(t);
  }, [waOn, loadWa]);
  // Multiplayer (people.json on a shared server): who I am and the other people. Single-user: nothing changes.
  const [me, setMeState] = useState<Me | null>(null);
  useEffect(() => {
    api
      .me()
      .then((m) => {
        setMe(m);
        setMeState(m);
      })
      .catch(() => {});
  }, []);
  const mp = !!me?.multiplayer && isMultiplayer();
  // Only mine or everyone's tasks; only in multiplayer. Every start opens on mine; a switch lasts until the app reloads.
  const [whoPick, setWho] = useState<Who>("mine");
  // "Only my tasks" (⇧O, the person's own setting): no Mine / Everyone switch, always only their tasks.
  const [onlyMine, setOnlyMine] = useState(false);
  const [sameTask, setSameTask] = useState(false);
  const [chromeAtStart, setChromeAtStart] = useState(true);
  useEffect(() => {
    void chromeAtStartApp()?.chromeAtStart?.().then(setChromeAtStart).catch(() => {});
  }, []);
  const toggleChromeAtStart = useCallback(() => {
    const next = !chromeAtStart;
    setChromeAtStart(next);
    void chromeAtStartApp()?.setChromeAtStart?.(next).catch(() => setChromeAtStart(!next));
  }, [chromeAtStart]);
  // "Open the next task after Archive or a reminder" (this device, off by default): when a task is put away (Archive, a
  // merge, a reminder) the task in Needs you that waits longest opens at once. A task that goes on (an option, a next
  // step, a reply) stays open.
  const [autoNext, setAutoNext] = useState(() => store.get("autoNext") === "1");
  const autoNextRef = useRef(autoNext);
  autoNextRef.current = autoNext;
  // "Bring Taskdesk to the front" (the person's own setting, on by default): the Mac app comes forward when a task
  // newly lands in Needs you.
  const [bringToFront, setBringToFront] = useState(true);
  const [voiceOn, setVoiceOn] = useState(true);
  const [showBots, setShowBots] = useState(true);
  const who: Who = onlyMine ? "mine" : whoPick;
  // ⇧A in multiplayer: the team's Claude accounts; "Other providers" opens the old dialog.
  const providers = settings === "providers";
  const setProviders = useMemo(() => opener("providers"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // ⇧M in multiplayer shows the person's connectors; "Per folder" opens the folder rules.
  const folderRules = settings === "folders";
  const setFolderRules = useMemo(() => opener("folders"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // ⇧L Logins (multiplayer): my connector logins and keys; brokenLogins for the sidebar warning.
  const loginsOpen = settings === "logins";
  const setLoginsOpen = useMemo(() => opener("logins"), []); // eslint-disable-line react-hooks/exhaustive-deps
  // ⇧D (server mode): my Mac: pair it, what ran there.
  const macOpen = settings === "mac";
  const setMacOpen = useMemo(() => opener("mac"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const macPage = useMac();
  // ⇧I: pair the iPhone app (a QR code of my pairing link), from any browser.
  const pairOpen = settings === "iphone";
  const setPairOpen = useMemo(() => opener("iphone"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [brokenLogins, setBrokenLogins] = useState(0);
  // A connector sign-in came back (/?connectorLogin=<name>&ok=1 or &error=…): say how it went, in ⇧M.
  const [connectorNotice, setConnectorNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const name = q.get("connectorLogin");
    if (!name) return;
    const ok = q.get("ok") === "1";
    setConnectorNotice({ ok, text: ok ? `${name}: signed in. Your sessions use it from their next turn.` : `${name}: ${q.get("error") || "the sign-in did not finish."}` });
    // Started from Logins (⇧L): back there; else ⇧M.
    if (store.get("loginsReturn") === name) {
      store.set("loginsReturn", "");
      setLoginsOpen(true);
    } else setConnectors(true);
    history.replaceState(null, "", location.pathname + location.hash);
  }, []);
  useEffect(() => {
    if (!mp) return;
    api
      .loginsSummary()
      .then((r) => setBrokenLogins(r.broken))
      .catch(() => {});
  }, [mp]);
  useEffect(() => {
    api
      .settings()
      .then((s) => {
        if (!s.onboardedAt) setTour(true);
        firstStart.current = !s.onboardedAt;
        setKeepAwake(s.keepAwake);
        setOnlyMine(!!s.onlyMine);
        setSameTask(!!s.sameTask);
        setBringToFront(s.bringToFront !== false);
        setVoiceOn(s.voice !== false);
        setShowBots(s.bots !== false);
      })
      .catch(() => {});
  }, []);
  const tourRef = useRef(false);
  const limitSeen = useRef<Set<string> | null>(null);
  const [term, setTerm] = useState<TermSpec | null>(null);
  const reopenAccounts = useRef(false);
  const [taskModel, setTaskModel] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  /** ⇧B: server mode the live view (url = where it opens), Mac mode the Taskdesk Chrome dialog. */
  const [browserOpen, setBrowserOpen] = useState<{ url?: string; seq?: number } | null>(null);
  /** The task the person opened the browser on (⇧B, a card): it shows there also without a tab of that task. */
  const [browserManual, setBrowserManual] = useState<string | null>(null);
  // Wide screens with a mouse dock the server browser right of the chat (like a browser's side panel);
  // the phone, or "Expand" (⇧E), shows it full screen. Full screen is for this time only: every open starts docked
  // again (a kept choice made ⇧B open full screen long after one Expand).
  const [browserDock, setBrowserDock] = useState(true);
  const dockable = useMedia("(min-width: 900px) and (pointer: fine)");
  // Phone width: one page at a time, like the iPhone app. The list (Tasks or To-dos) with a bottom bar, or the open
  // task's chat with a back chevron. `phoneChat`: the chat (or New task) is the page on screen.
  const phone = useMedia("(max-width: 700px)");
  const [phoneChat, setPhoneChat] = useState(false);
  const [phoneTab, setPhoneTab] = useState<"tasks" | "todos">("tasks");
  const models = useModels();
  // A short note at the bottom; `undo`: it gets an Undo button (the same as Z) and stays a little longer.
  const [toast, setToast] = useState<{ text: string; undo?: boolean; next?: string } | null>(null);
  // The open task after a decision: its chat stays, its row leaves the tab it no longer belongs to (until another task opens).
  const [leftId, setLeftId] = useState<string | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [connected, setConnected] = useState(true);
  // Lost the service: since when, the next try and its number (the banner); null while connected.
  const [reconnect, setReconnect] = useState<{ since: number; nextAt: number | null; attempt: number } | null>(null);
  const retryNowRef = useRef<() => void>(() => {});
  const [sys, setSys] = useState<SystemStatus | null>(null);
  // Other hosts (places over SSH, and the person's paired Mac while it is connected): their CPU, memory and disk
  // under this machine's line. Checked every minute.
  const [hosts, setHosts] = useState<Place[]>([]);
  // How many places besides this machine (SSH machines, the person's Mac); null until known.
  const [otherPlaces, setOtherPlaces] = useState<number | null>(null);
  useEffect(() => {
    if (!connected) return;
    const load = () =>
      api
        .places()
        .then((l) => {
          setHosts(l.filter((p) => !!p.ssh || (!!p.mac && p.status.ok)));
          // Every paired Mac with its own numbers (server mode): asked again with the places.
          void refreshMac();
          setOtherPlaces(l.filter((p) => !!p.ssh || !!p.mac).length);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [connected]);
  const [panel, setPanel] = useState(() => store.get("panel") === "1");
  // Artifact previews next to the chat: one per task, kept when the person switches to another task and back,
  // and kept over a reload. Other tasks' panes stay mounted (hidden), so scroll and page state survive.
  // Closing one keeps its address (`closed`), so V, ⌘K "Artifact preview" or the header's Preview chip opens it again;
  // only the agent's next open_artifact replaces it.
  const [previews, setPreviews] = useState<Record<string, Link & { closed?: boolean }>>(() => {
    try {
      return JSON.parse(store.get("previews") ?? "{}") as Record<string, Link & { closed?: boolean }>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    store.set("previews", JSON.stringify(previews));
  }, [previews]);
  // Tasks whose open preview did not load: closing it forgets it (a chip to a dead page helps nobody).
  const deadPreviews = useRef(new Set<string>());
  const setPreviewFor = useCallback((taskId: string, link: Link | null) => {
    const dead = !link && deadPreviews.current.has(taskId);
    deadPreviews.current.delete(taskId);
    setPreviews((p) => {
      const n = { ...p };
      if (link) n[taskId] = { label: link.label, url: link.url };
      else if (dead) delete n[taskId];
      else if (n[taskId]) n[taskId] = { ...n[taskId], closed: true };
      return n;
    });
  }, []);
  const [query, setQuery] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gPressed = useRef(0);
  // The reply box shows only after ↵ (or R) and closes on send or esc, like Superhuman. While it is open no single-key shortcut runs.
  const [composing, setComposing] = useState(false);
  // The person clicked outside the open reply box: keys are shortcuts again (X stops, E archives), not text for the box.
  const leftComposer = useRef(false);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      leftComposer.current = !(e.target instanceof Element && e.target.closest(".composer"));
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target === composerRef.current) leftComposer.current = false;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, []);
  const openComposer = useCallback(() => {
    leftComposer.current = false;
    setComposing(true);
    setTimeout(() => composerRef.current?.focus(), 0);
  }, []);
  const closeComposer = useCallback(() => setComposing(false), []);
  useEffect(() => setComposing(false), [selected]);
  // Dictation (hold fn, Mac app): the live text streams into the box at the cursor (else the reply box) and stays
  // editable; at the end the cleaned-up text replaces it. If the person edits the live text, that edit wins.
  useEffect(() => {
    type Field = HTMLTextAreaElement | HTMLInputElement;
    type Live = { el: Field | null; start: number; sep: string; text: string; pending: { phase: string; text: string } | null; off: boolean };
    let live: Live | null = null;
    const isField = (a: Element | null): a is Field =>
      a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|url|email)$/.test(a.type));
    const mark = (el: Field | null, cls: string | null) => {
      el?.classList.remove("dictating", "polishing");
      if (el && cls) el.classList.add(cls);
    };
    // Replace the live text with `next`; keeps the person's cursor when the person types somewhere else in the box.
    const put = (l: Live, next: string) => {
      const el = l.el;
      if (!el || l.off || !el.isConnected) return;
      let at = l.start;
      if (el.value.slice(at, at + l.text.length) !== l.text) {
        at = l.text ? el.value.indexOf(l.text) : Math.min(at, el.value.length);
        if (at < 0) return void (l.off = true); // the person changed the live text: stop touching it
      }
      const focused = document.activeElement === el;
      const s0 = el.selectionStart ?? at + l.text.length;
      const s1 = el.selectionEnd ?? s0;
      const end = at + l.text.length;
      const atEnd = !focused || (s0 >= at && s1 <= end) || (s0 === end && s1 === end);
      el.focus();
      el.setSelectionRange(at, end);
      if (next) document.execCommand("insertText", false, next);
      else if (end > at) document.execCommand("delete");
      const shift = next.length - l.text.length;
      l.start = at;
      l.text = next;
      if (atEnd) el.setSelectionRange(at + next.length, at + next.length);
      else el.setSelectionRange(s0 > at ? s0 + shift : s0, s1 > at ? s1 + shift : s1);
      if (el instanceof HTMLTextAreaElement) el.scrollTop = el.scrollHeight;
    };
    const attach = (l: Live, el: Field) => {
      const start = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, start);
      Object.assign(l, { el, start, sep: before && !/\s$/.test(before) ? " " : "" });
      mark(el, "dictating");
      if (l.pending) apply(l.pending.phase, l.pending.text);
    };
    // What happened, for the Mac app: it logs this and copies the text when no box took it.
    const report = (state: string) => ((window as unknown as { __dictation?: string }).__dictation = state);
    const apply = (phase: string, text: string) => {
      const l = live;
      if (!l) {
        // No live box (it started elsewhere): insert the result like typing.
        if (phase !== "final") return;
        const a = document.activeElement;
        if (isField(a)) {
          const before = a.value.slice(0, a.selectionStart ?? a.value.length);
          document.execCommand("insertText", false, (before && !/\s$/.test(before) ? " " : "") + text);
          report("inserted");
        } else report("no-box");
        return;
      }
      if (phase === "final" && (!l.el || l.off || !l.el.isConnected)) {
        mark(l.el, null);
        live = null;
        return void report(l.off ? "edited" : "no-box");
      }
      if (!l.el) return void (l.pending = { phase, text });
      l.pending = null;
      if (phase === "text") put(l, l.sep + text);
      else if (phase === "polish") {
        put(l, l.sep + text);
        mark(l.el, "polishing");
      } else if (phase === "final" || phase === "cancel") {
        put(l, phase === "final" ? l.sep + text : "");
        mark(l.el, null);
        live = null;
        report(phase === "final" ? (l.off ? "edited" : "inserted") : "cancel");
      }
    };
    const onLive = (e: Event) => {
      const { phase, text } = (e as CustomEvent<{ phase: string; text: string }>).detail;
      if (phase !== "start") return apply(phase, text);
      if (live) mark(live.el, null);
      const l: Live = { el: null, start: 0, sep: "", text: "", pending: null, off: false };
      live = l;
      const a = document.activeElement;
      if (isField(a)) return void (attach(l, a), report(`field:${a.tagName}`));
      // The New task form is open: its text box, not the reply box of the task behind it.
      const fresh = document.querySelector<HTMLTextAreaElement>(".new-inner textarea");
      if (fresh) return void (fresh.focus(), attach(l, fresh), report("new-task"));
      if (!selected) return void ((live = null), report("no-task"));
      openComposer();
      report("opening");
      // The reply box mounts on the next render; wait for it a little.
      let tries = 0;
      const wait = () => {
        if (live !== l) return;
        if (composerRef.current) return void (attach(l, composerRef.current), report("composer"));
        if (++tries < 20) setTimeout(wait, 25);
        else report("no-composer");
      };
      setTimeout(wait, 0);
    };
    window.addEventListener("taskdesk:dictation-live", onLive);
    return () => window.removeEventListener("taskdesk:dictation-live", onLive);
  }, [selected, openComposer]);
  const composingRef = useRef(false);
  composingRef.current = composing;

  const flashRef = useRef<(t: string, o?: { undo?: boolean; next?: string }) => void>(() => {});
  const flash = useCallback((text: string, opts?: { undo?: boolean; next?: string }) => {
    const note = { text: keyText(text), undo: opts?.undo, next: opts?.next };
    setToast(note);
    setTimeout(() => setToast((t) => (t === note ? null : t)), opts?.undo || opts?.next ? 6000 : 2600);
  }, []);
  // The toast's "Next task" (→): on to the task in Needs you that waits longest.
  const toastNext = useCallback(() => {
    const id = toastRef.current?.next;
    if (!id) return;
    setToast(null);
    if (!tasksRef.current.some((t) => t.id === id)) return;
    setTab("input");
    setSelected(id);
  }, []);
  flashRef.current = flash;
  // Server mode: how this server updates itself (server/serverupdate.ts: a root timer every 5 minutes; an admin can
  // ask for an update now, switch the channel or pause automatic updates). Read again every minute.
  const [srvUpdate, setSrvUpdate] = useState<ServerUpdate | null>(null);
  const srvUpdateRef = useRef<ServerUpdate | null>(null);
  srvUpdateRef.current = srvUpdate;
  const loadSrvUpdate = useCallback(() => {
    if (!server) return;
    api.serverUpdate().then(setSrvUpdate).catch(() => setSrvUpdate(null));
  }, [server]);
  useEffect(() => {
    if (!server) return;
    loadSrvUpdate();
    const t = setInterval(loadSrvUpdate, 60_000);
    return () => clearInterval(t);
  }, [server, loadSrvUpdate]);
  /** An admin's change of the server's updates; the timer picks it up within seconds, so look again soon. */
  const askSrvUpdate = useCallback(
    (r: { now?: true; channel?: "stable" | "trunk"; auto?: boolean }, done: string) => {
      api
        .setServerUpdate(r)
        .then((s) => {
          setSrvUpdate(s);
          flash(done);
          for (const ms of [5_000, 30_000, 120_000]) setTimeout(loadSrvUpdate, ms);
        })
        .catch((e) => flash((e as Error).message));
    },
    [flash, loadSrvUpdate],
  );
  // Everyone of a server with the update timer can update it now; channel and automatic updates stay an admin's.
  const srvUpdater = server && !!srvUpdate?.installed;
  // How far the code this service runs is behind the newest Taskdesk (server/serverversion.ts). On a server it comes
  // with srvUpdate; on a Mac from /api/version every 30 minutes.
  const [localVersion, setLocalVersion] = useState<VersionInfo | null>(null);
  useEffect(() => {
    if (server) return;
    const load = () => api.version().then(setLocalVersion).catch(() => {});
    load();
    const t = setInterval(load, 30 * 60_000);
    return () => clearInterval(t);
  }, [server]);
  // Update Now's progress (web/updateprogress.ts, the panel top right): from the click until the new version runs.
  // The desktop app (Mac, Windows) reports every step of this computer's update; a server's update is read from
  // /api/server-update every 2 s while it runs.
  const [updFeed, setUpdFeed] = useState<UpdateFeed | null>(null);
  const [updStarted, setUpdStarted] = useState(0);
  const [updHidden, setUpdHidden] = useState(false);
  const updFeedRef = useRef<UpdateFeed | null>(null);
  updFeedRef.current = updFeed;
  const updBusy = !!updFeed && !ended(updFeed);
  const showFeed = useCallback((f: UpdateFeed | null, fresh = false) => {
    setUpdFeed(f);
    if (fresh) {
      setUpdStarted(Date.now());
      setUpdHidden(false);
    }
  }, []);
  useEffect(() => {
    const d = desktopUpdater();
    if (!d?.onUpdateProgress) return;
    // After a reload (the service restarted under it): the step it is in now.
    void d.updateProgress?.().then((p) => {
      if (!p || (ended(p) && Date.now() - (p.at || 0) > 20_000)) return;
      setUpdStarted((t) => t || p.at || Date.now());
      setUpdFeed(p);
    });
    return d.onUpdateProgress((p) => {
      if (!p) return;
      if (!updFeedRef.current || ended(updFeedRef.current)) {
        setUpdStarted(Date.now());
        setUpdHidden(false);
      }
      setUpdFeed(p);
    });
  }, []);
  const [srvAsked, setSrvAsked] = useState<number>(() => {
    const at = Number(sessionStorage.getItem(SRV_ASKED_KEY) || 0);
    return at && Date.now() - at < 30 * 60_000 ? at : 0;
  });
  useEffect(() => {
    if (!srvAsked) return;
    setUpdStarted((t) => t || srvAsked);
    let stop = false;
    const look = () =>
      api
        .serverUpdate()
        .then((s) => {
          if (stop) return;
          setSrvUpdate(s);
          return serverFeed(s, srvAsked);
        })
        // The service restarts during the install: unreachable for a moment.
        .catch(() => (stop ? undefined : serverFeed(null, srvAsked, ["installing", "restarting"].includes(updFeedRef.current?.phase || ""))))
        .then((f) => {
          if (stop || !f) return;
          setUpdFeed(f);
          if (ended(f) || Date.now() - srvAsked > 30 * 60_000) {
            sessionStorage.removeItem(SRV_ASKED_KEY);
            setSrvAsked(0);
          }
        });
    look();
    const t = setInterval(look, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [srvAsked]);
  // "Up to date" and "Updated" close 2 s after the end (autoHideMs); a failure stays until closed. A new feed (a new
  // update starting) or an unmount clears the timer.
  useEffect(() => {
    const ms = autoHideMs(updFeed);
    if (ms === null) return;
    const t = setTimeout(() => setUpdFeed(null), ms);
    return () => clearTimeout(t);
  }, [updFeed]);
  // ⇧U / ⌘K "Update Taskdesk now": a waiting new version loads at once; else the Mac or Windows app fetches the newest
  // Taskdesk for this computer; on a server an admin asks the server's updater to run now. The panel shows each step;
  // a second ⇧U while it runs only shows the panel again (a new run would cut the one that runs).
  // The server's updater, run now (an admin; Settings › Server updates and the "older version" notice ask for it
  // directly, so the Windows or Linux app never updates itself instead of the server).
  const startServerUpdate = useCallback(() => {
    const at = Date.now();
    sessionStorage.setItem(SRV_ASKED_KEY, String(at));
    showFeed({ where: "server", phase: "starting", at }, true);
    api
      .setServerUpdate({ now: true })
      .then((s) => {
        setSrvUpdate(s);
        setSrvAsked(at);
      })
      .catch((e) => {
        sessionStorage.removeItem(SRV_ASKED_KEY);
        showFeed({ where: "server", phase: "failed", message: (e as Error).message });
      });
  }, [showFeed]);
  const updateNow = useCallback(() => {
    if (updateReadyRef.current) return location.reload();
    if (updFeedRef.current && !ended(updFeedRef.current)) return setUpdHidden(false);
    const run = macUpdater();
    const su = srvUpdateRef.current;
    if (!run && su?.installed) return startServerUpdate();
    if (!run) return flash("Taskdesk is up to date here");
    // The desktop app reports its steps itself; an older app without them only answers once.
    const reports = !!desktopUpdater()?.onUpdateProgress;
    setUpdStarted(Date.now());
    setUpdHidden(false);
    void run().then((ok) => {
      // A copy that does not update itself (the Windows zip, a Linux build that is no AppImage): the server then.
      if (ok === "off") {
        if (srvUpdateRef.current?.installed) return startServerUpdate();
        return flash(navigator.userAgent.includes("Windows") ? "This copy does not update itself: install Taskdesk with TaskdeskSetup.exe" : "This copy does not update itself: use the Taskdesk AppImage from the releases");
      }
      if (ok === false) {
        if (!reports) flash("Could not start the update");
        return;
      }
      if (reports) return;
      if (ok === true) return flash("Updating Taskdesk on this computer… the new version loads in a moment");
      if (ok === "downloading") return flash("Downloading the new Taskdesk app… it restarts when it is ready");
      if (ok === "restarting") return flash("Restarting into the new Taskdesk app…");
      if (ok === "latest") return flash("The Taskdesk app is up to date");
      flash("Could not start the update");
    });
  }, [flash, startServerUpdate]);
  // Update now of the server itself (Settings › Server updates, the "older version" notice); without a server updater
  // (the Mac's own service) the same as ⇧U.
  const updateServerNow = useCallback(() => {
    if (!srvUpdateRef.current?.installed || updateReadyRef.current) return updateNow();
    if (updFeedRef.current && !ended(updFeedRef.current)) return setUpdHidden(false);
    startServerUpdate();
  }, [updateNow, startServerUpdate]);
  // The sidebar's notice when this service runs a clearly older Taskdesk (web/behind.ts).
  const behind = behindNotice({
    version: server ? srvUpdate?.version : localVersion,
    server,
    admin: !!srvUpdate?.admin,
    installed: !!srvUpdate?.installed,
    updating: !!srvUpdate?.pending || srvUpdate?.state === "updating" || srvUpdate?.state === "waiting",
  });
  // Components without the flash prop (copy, rewind, fork in the chat) send their short notes this way.
  useEffect(() => {
    const on = (e: Event) => flashRef.current(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("taskdesk:flash", on);
    return () => window.removeEventListener("taskdesk:flash", on);
  }, []);
  /** An owner-only action on a teammate's task: say who may, and do nothing. */
  const denied = useCallback(
    (t: Task | null | undefined, action: OwnerAction) => {
      if (!t || canDo(t, action)) return false;
      flash(onlyText(t, action));
      return true;
    },
    [flash],
  );
  // "Let an agent fix it": starts (or opens, until it is archived) the task that frees up disk, memory or CPU.
  const [fixing, setFixing] = useState(false);
  const fixSystem = useCallback(() => {
    setFixing(true);
    api
      .fixSystem()
      .then((t) => {
        setCreating(false);
        setTasks((l) => (l.some((x) => x.id === t.id) ? l : [t, ...l]));
        setTab(viewOf(t, Date.now()));
        setSelected(t.id);
      })
      .catch((e) => flash((e as Error).message))
      .finally(() => setFixing(false));
  }, [flash]);
  // New task: it shows, opens and has its message at once; the service makes it in the background (instant UI).
  const startTask = useCallback(
    ({ task: t, text, create, voice }: NewTask) => {
      setCreating(false);
      setCreateError(null);
      setEvents((all) => (all[t.id] ? all : { ...all, [t.id]: [] }));
      setTab("working");
      setSelected(t.id);
      noteSent();
      sendNow(t.id, text, "continue", undefined, () => addNow(t, create), voice).catch((e: Error) => {
        // Failed: the task goes, the draft comes back in the composer with the error.
        try {
          localStorage.setItem("new-draft", text);
        } catch {
          // storage blocked
        }
        setCreateError(e.message);
        setCreating(true);
      });
    },
    [sendNow, addNow],
  );
  // Fork: the new task (chat up to the message, the message in its reply box) shows and opens at once.
  const forkTask = useCallback(
    (from: Task, evId: string) => {
      const evs = events[from.id] ?? [];
      const at = evs.findIndex((e) => e.id === evId);
      const ev = evs[at];
      if (!ev || ev.kind !== "user") return;
      const id = newTaskId();
      const now = Date.now();
      const t: Task = {
        ...from,
        id,
        title: `${from.title} (fork)`.slice(0, 90),
        status: "input",
        pending: "reply",
        busy: false,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        queue: [],
        workflow: null,
        subagents: undefined,
        remindAt: null,
        archivedAt: undefined,
      };
      try {
        localStorage.setItem(`draft:${id}`, ev.text);
      } catch {
        // storage blocked
      }
      setEvents((all) => ({ ...all, [id]: evs.slice(0, at).filter((e) => !("local" in e && e.local)) }));
      setSelected(id);
      flash("Forked into a new task");
      addNow(t, async () => {
        await api.fork(from.id, evId, id);
        // The service's copy of the chat (its own event ids, the "Forked from" line).
        loadEvents(id, true, true);
        return t;
      }).catch((e: Error) => {
        setSelected(from.id);
        flash(e.message);
      });
    },
    [events, flash, addNow, loadEvents],
  );
  const toggleAwake = useCallback(() => {
    const on = !keepAwake;
    setKeepAwake(on);
    api
      .saveSettings({ keepAwake: on })
      .then(() => api.awake())
      .then((a) => {
        if (!on) return flash("Keep awake off: the computer sleeps as usual.");
        if (!a.ready) return flash("Keep awake on, but this computer does not let Taskdesk stop sleep yet. SETUP.md, “Keep awake”, has the one-time step.");
        flash(a.working ? `Keep awake on: the computer stays awake while ${a.working} task${a.working === 1 ? "" : "s"} work, lid closed too.` : "Keep awake on: the computer stays awake while a task works, lid closed too.");
      })
      .catch((e) => {
        setKeepAwake(!on);
        flash((e as Error).message);
      });
  }, [keepAwake, flash]);

  const toggleOnlyMine = useCallback(() => {
    const on = !onlyMine;
    setOnlyMine(on);
    if (!on) setWho("mine");
    api
      .saveSettings({ onlyMine: on })
      .then(() => flash(on ? "Only your tasks: the Everyone tab is hidden (⇧O shows it again)." : "The Everyone tab is back (O switches)."))
      .catch((e) => {
        setOnlyMine(!on);
        flash((e as Error).message);
      });
  }, [onlyMine, flash]);

  const toggleAutoNext = useCallback(() => {
    const on = !autoNextRef.current;
    setAutoNext(on);
    store.set("autoNext", on ? "1" : "0");
    flash(on ? "After Archive or a reminder the next task that needs you opens." : "After Archive or a reminder the task stays open; → opens the next one.");
  }, [flash]);

  // Taken to GitHub (docs/bug-reports.md): the new task that opens the issue and the fix opens at once.
  const openGithubTask = useCallback((id: string) => {
    setReport(null);
    setSettings(null);
    setTab("working");
    setSelected(id);
    flash("Taken to GitHub: this task opens the issue and, when it can, the fix");
  }, [flash]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bug report offers (server/bugreport.ts): each person's own, on by default.
  const loadBugReports = useCallback(() => {
    api
      .bugReports()
      .then((r) => {
        setBugOffers(r.offers);
        setBugRows(r.reports);
        setBugGithub({ repo: r.repo ?? "linedesk/taskdesk-oss", login: r.github ?? null });
      })
      .catch(() => setBugRows([]));
  }, []);
  const toggleBugOffers = useCallback(async () => {
    const on = bugOffers === false;
    setBugOffers(on);
    try {
      await api.setBugOffers(on);
      flash(on ? "Taskdesk offers a bug report when it hits an error." : "No more bug report offers. Report a bug (⇧Q) still works.");
    } catch (e) {
      setBugOffers(!on);
      flash((e as Error).message);
    }
  }, [bugOffers, flash]);
  useEffect(() => {
    if (settings === "reports" || bugOffers === null) loadBugReports();
  }, [settings, loadBugReports]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleSameTask = useCallback(() => {
    const on = !sameTask;
    setSameTask(on);
    api
      .saveSettings({ sameTask: on })
      .then(() => flash(on ? "Follow-ups stay in the same task: agents offer no new-task buttons and no splits." : "Agents may offer follow-ups as new tasks again."))
      .catch((e) => {
        setSameTask(!on);
        flash((e as Error).message);
      });
  }, [sameTask, flash]);

  const toggleBringToFront = useCallback(() => {
    const on = !bringToFront;
    setBringToFront(on);
    api
      .saveSettings({ bringToFront: on })
      .then(() => flash(on ? "The desktop app comes to the front when a task needs you." : "The desktop app stays in the background when a task needs you."))
      .catch((e) => {
        setBringToFront(!on);
        flash((e as Error).message);
      });
  }, [bringToFront, flash]);

  // Voice input (the mic, ⌃⌥R, hold fn in the Mac app, the iPhone's mic): each person's own. Off for someone who
  // dictates with another tool; the caps and the mic ask again at once, the Mac app within a few seconds.
  const toggleVoice = useCallback(() => {
    const on = !voiceOn;
    setVoiceOn(on);
    api
      .saveSettings({ voice: on })
      .then(() => {
        window.dispatchEvent(new Event(VOICE_SETTING));
        window.dispatchEvent(new Event("taskdesk:connected"));
        flash(on ? "Voice input is on: the mic, ⌃⌥R and hold fn." : "Voice input is off on all your devices. Turn it back on in Settings › Behavior.");
      })
      .catch((e) => {
        setVoiceOn(!on);
        flash((e as Error).message);
      });
  }, [voiceOn, flash]);

  // "Show Bots": each person's own; the caps are read again so the Bots UI comes or goes at once.
  const toggleShowBots = useCallback(() => {
    const on = !showBots;
    setShowBots(on);
    api
      .saveSettings({ bots: on })
      .then(() => {
        window.dispatchEvent(new Event("taskdesk:connected"));
        flash(on ? "Bots are on." : "Bots are off for you. Your Bots keep waking up; turn them back on in Settings › Behavior.");
      })
      .catch((e) => {
        setShowBots(!on);
        flash((e as Error).message);
      });
  }, [showBots, flash]);

  const stopTask = useCallback(
    (t: Task) => mutate(t.id, patches.stop(), () => api.action(t.id, "stop")).catch((e) => flash((e as Error).message)),
    [mutate, flash],
  );
  // ⇧K: the task's context window, 400k (default) or the model's 1M; applies from the next turn. Claude's own models only
  // (the 1M window is theirs), not a property of the engine.
  const toggleContext = useCallback(
    (t: Task) => {
      if (t.incognito || (t.provider ?? "claude") !== "claude" || denied(t, "model")) return Promise.resolve();
      const full = !t.contextWindow;
      return api
        .setContext(t.id, full ? "full" : "default")
        .then(() => flash(full ? `Context window 1M${t.busy ? " from the next message" : ""}: compacts only near 1M, uses more of the limits.` : "Context window back to 400k."))
        .catch((e) => flash((e as Error).message));
    },
    [flash, denied],
  );
  // ⇧C: compact the session now (Claude Code's /compact): the agent summarizes the conversation and goes on from it.
  const compactTask = useCallback(
    (t: Task) => {
      if (t.incognito || !providerCan(t.provider, "compact") || denied(t, "model")) return Promise.resolve();
      if (t.busy) return Promise.resolve(flash("The agent is working: compact it when it is done."));
      return api
        .compact(t.id)
        .then(() => flash("Compacting the session…"))
        .catch((e) => flash((e as Error).message));
    },
    [flash, denied],
  );
  const renameTask = useCallback(
    (t: Task, title: string) => denied(t, "rename") ? Promise.resolve() : mutate(t.id, patches.rename(title), () => api.rename(t.id, title)).catch((e) => flash((e as Error).message)),
    [mutate, flash, denied],
  );
  const taskActions = useMemo(() => ({ stop: stopTask, rename: renameTask }), [stopTask, renameTask]);

  useEffect(() => store.set("panel", panel ? "1" : "0"), [panel]);

  const loadAccount = useCallback(() => {
    api
      .account()
      .then(setAccount)
      .catch(() => {});
  }, []);
  useEffect(loadAccount, [loadAccount, connected]);
  // The footer's account changes on the server by itself (a limit, a switch, an account added by someone): ask again
  // every minute and when the window comes back, so it never keeps saying "no free account".
  useEffect(() => {
    const t = setInterval(loadAccount, 60_000);
    const on = () => document.visibilityState === "visible" && loadAccount();
    document.addEventListener("visibilitychange", on);
    return () => (clearInterval(t), document.removeEventListener("visibilitychange", on));
  }, [loadAccount]);
  // Back from Settings (an account added, removed or moved first): the footer at once.
  useEffect(() => {
    if (settings === null) loadAccount();
  }, [settings, loadAccount]);

  // A task hit the usage limit: ask for the account right away (once per hit).
  const limited = tasks.filter(
    (t) => t.pending === "limit" && t.status === "input",
  );
  useEffect(() => {
    if (!loaded) return;
    const ids = new Set(limited.map((t) => t.id));
    const seen = limitSeen.current;
    limitSeen.current = ids;
    if (![...ids].some((id) => !seen?.has(id))) return;
    // Server mode switches the account by itself at a limit: a short notice, never a window that opens on its own.
    if (server) flash(`${ids.size === 1 ? "A task waits" : `${ids.size} tasks wait`} for a usage limit; Taskdesk moves them to an account with room · ⇧A accounts`);
    else setAccounts(true);
  }, [loaded, limited.map((t) => t.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new UI build: never reload under the person's hands. It loads when the window is in the background, after
  // 15 seconds without input (a banner top right counts down; any input starts it again), or at once with ⇧U or a
  // click on the banner. Never while the person types. Drafts stay in local storage.
  const UPDATE_IDLE_MS = 15_000;
  const [updateReady, setUpdateReady] = useState(false);
  const updateReadyRef = useRef(false);
  updateReadyRef.current = updateReady;
  // ⇧P Places: a person who cannot add places sees it only when there is another place to pick.
  const placesShown = amAdmin() || otherPlaces !== 0;
  const caps: Caps = { ...srvCaps, multiplayer: mp, server, electron: inElectron, updater: updateReady || !!macUpdater() || srvUpdater };
  const [updateIn, setUpdateIn] = useState(UPDATE_IDLE_MS / 1000);
  const lastInput = useRef(Date.now());
  useEffect(() => {
    let first: string | null = null;
    let ready = false;
    let tick: ReturnType<typeof setInterval> | null = null;
    const quiet = () => !isTyping() && !composingRef.current;
    const tryReload = () => {
      if (!ready || !quiet()) return;
      if (document.hidden || !document.hasFocus() || Date.now() - lastInput.current > UPDATE_IDLE_MS) location.reload();
    };
    const check = () =>
      api
        .build()
        .then(({ build }) => {
          if (first === null) first = build;
          else if (build !== first && !ready) {
            ready = true;
            setUpdateReady(true);
            // From now on every second: the countdown in the banner, and the reload when it reaches 0.
            tick = setInterval(() => {
              setUpdateIn(Math.max(0, Math.ceil((UPDATE_IDLE_MS - (Date.now() - lastInput.current)) / 1000)));
              tryReload();
            }, 1000);
          }
          tryReload();
        })
        .catch(() => {});
    const touch = () => (lastInput.current = Date.now());
    const away = () => setTimeout(tryReload, 500);
    check();
    const t = setInterval(check, 15_000);
    for (const ev of ["keydown", "pointerdown", "pointermove", "wheel"]) window.addEventListener(ev, touch, { passive: true });
    document.addEventListener("visibilitychange", away);
    window.addEventListener("blur", away);
    return () => {
      clearInterval(t);
      if (tick) clearInterval(tick);
      for (const ev of ["keydown", "pointerdown", "pointermove", "wheel"]) window.removeEventListener(ev, touch);
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("blur", away);
    };
  }, []);

  // A teammate's reply or answer on my task (multiplayer): a toast, or a system notification while in the background.
  const tasksRef = useRef<Task[]>([]);
  tasksRef.current = serverTasks;
  // Live updates from the service.
  useEffect(() => {
    let ws: WebSocket;
    let closed = false;
    // Reconnect with backoff (1 s, 2 s, 4 s … 15 s), at once when the network comes back, the window shows again
    // or the person clicks Retry. A socket that went silent (the service sends `hb` every 20 s) is dead even when
    // the browser still calls it open (sleep, Wi-Fi switch, VPN down): drop it and connect again.
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let lastMsg = Date.now();
    let heartbeats = false;
    let since: number | null = null;
    const lost = () => {
      // View only until the service is back (api.ts setViewOnly): nothing is changed or sent meanwhile.
      setViewOnly(true);
      document.body.classList.add("view-only");
      setConnected(false);
      if (closed) return;
      since ??= Date.now();
      const wait = Math.round(Math.min(15_000, 1000 * 2 ** attempt) * (0.8 + 0.4 * Math.random()));
      attempt += 1;
      setReconnect({ since, nextAt: Date.now() + wait, attempt });
      if (retry) clearTimeout(retry);
      retry = setTimeout(connect, wait);
    };
    const drop = () => {
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {}
      lost();
    };
    const now = () => {
      if (closed || ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) return;
      attempt = 0;
      connect();
    };
    retryNowRef.current = () => {
      if (ws.readyState === WebSocket.CONNECTING) {
        ws.onclose = null;
        ws.close();
      }
      setReconnect((r) => (r ? { ...r, nextAt: null } : r));
      now();
    };
    const connect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      ws = new WebSocket(wsUrl("/ws"));
      ws.onopen = () => {
        attempt = 0;
        since = null;
        lastMsg = Date.now();
        setReconnect(null);
        setViewOnly(false);
        document.body.classList.remove("view-only");
        setConnected(true);
        window.dispatchEvent(new Event("taskdesk:connected"));
        api.system().then(setSys).catch(() => {});
        api
          .tasks()
          .then((t) => {
            setTasks(t);
            setLoaded(true);
          })
          .catch(() => {});
        // Events may have come while offline: load the chats again, but keep showing the old ones meanwhile.
        for (const id of Object.keys(eventsRef.current)) loadEvents(id, id === selectedRef.current, true);
      };
      ws.onclose = lost;
      ws.onmessage = (e) => {
        lastMsg = Date.now();
        const msg = JSON.parse(e.data);
        if (msg.type === "hb") {
          heartbeats = true;
          return;
        }
        if (msg.type === "task") {
          setTasks((list) => {
            const i = list.findIndex((t) => t.id === msg.task.id);
            if (i === -1) return [msg.task, ...list];
            const next = list.slice();
            next[i] = msg.task;
            return next;
          });
        } else if (msg.type === "task-deleted") {
          setTasks((list) => list.filter((t) => t.id !== msg.id));
        } else if (msg.type === "event") {
          const owner = tasksRef.current.find((t) => t.id === msg.taskId);
          const note = teammateNote(msg.event, owner, owner?.pending === "ask");
          if (note) {
            if (!notifyTeammate(note, msg.taskId)) flashRef.current(note);
          }
          setEvents((all) => {
            const list = all[msg.taskId];
            if (!list) return all;
            const i = list.findIndex((ev) => ev.id === msg.event.id);
            const next = list.slice();
            // Rewound or cancelled: gone from the chat (and from the number keys).
            if (msg.event.hidden) {
              if (i !== -1) next.splice(i, 1);
            } else if (i === -1) next.push(msg.event);
            else next[i] = msg.event;
            return { ...all, [msg.taskId]: next };
          });
        } else if (msg.type === "logins") {
          // My logins changed (server/logins.ts): the sidebar warning, and a notice when something newly broke.
          setBrokenLogins(Number(msg.broken) || 0);
          if (msg.notice) flashRef.current(`Login needs you: ${msg.notice} · ⇧L`);
        } else if (msg.type === "todos") {
          // My to-do list changed (server/todos.ts).
          window.dispatchEvent(new Event(TODOS_EVENT));
        } else if (msg.type === "todo-due") {
          // A to-do reminder is due (server/todos.ts); the phones get a push.
          flashRef.current(`${msg.title}: ${msg.body}`);
          window.dispatchEvent(new Event(TODOS_EVENT));
        } else if (msg.type === "setup-items") {
          // The setup checklist changed: a mark, a skip, or the setup agent ticked an item (routes/setup.ts).
          window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        } else if (msg.type === "site-logins") {
          // A website-login request opened or was decided, or the Mac's logins key changed (routes/sitelogins.ts).
          window.dispatchEvent(new Event(SITE_LOGINS_EVENT));
        } else if (msg.type === "mac") {
          // My Mac connected, left, asks to be paired, or the allow list changed (server/macchannel.ts).
          window.dispatchEvent(new Event(MAC_EVENT));
        } else if (msg.type === "system") {
          setSys(msg.system);
        } else if (msg.type === "delta") {
          setStreams((s) => ({
            ...s,
            [msg.taskId]: (s[msg.taskId] ?? "") + msg.text,
          }));
        } else if (msg.type === "delta-clear") {
          setStreams((s) => (s[msg.taskId] ? { ...s, [msg.taskId]: "" } : s));
        } else if (msg.type === "ui") {
          // The agent drives the window like the person (server tool "ui"), but only the agent of the open task:
          // another task's agent never takes the person to its task (that felt like a jump to a random task).
          // `from`: the task whose agent asked (server/tools.ts `ui`).
          const from = String(msg.from ?? "");
          if (from && from !== selectedRef.current) {
            if (msg.action === "open_artifact" && msg.taskId && msg.url) setPreviewFor(msg.taskId, { label: msg.label ?? "", url: msg.url });
            else if (msg.action === "close_artifact" && msg.taskId) setPreviewFor(msg.taskId, null);
            if (["select_task", "open_artifact", "open_browser"].includes(msg.action)) {
              const title = tasksRef.current.find((t) => t.id === from)?.title;
              flashRef.current(`${title ? `“${title}”` : "Another task"} wants to show you something: open it to see it`);
            }
            return;
          }
          if (msg.action === "command" && msg.id)
            window.dispatchEvent(new CustomEvent("taskdesk:cmd", { detail: String(msg.id) }));
          else if (msg.action === "select_task" && msg.taskId) setSelected(msg.taskId);
          else if (msg.action === "open_artifact" && msg.taskId && msg.url) {
            // The preview shows: the docked server browser would hide it.
            setBrowserOpen(null);
            setPreviewFor(msg.taskId, { label: msg.label ?? "", url: msg.url });
            setSelected(msg.taskId);
          } else if (msg.action === "close_artifact" && msg.taskId) setPreviewFor(msg.taskId, null);
          else if (msg.action === "open_browser") {
            // The agent shows the server browser for its task (docked on a wide screen), on its address.
            if (msg.taskId) setSelected(msg.taskId);
            setBrowserOpen({ url: typeof msg.url === "string" && msg.url ? msg.url : undefined });
          } else if (msg.action === "close_browser") setBrowserOpen(null);
          else if (msg.action === "set_view" && msg.view) switchTabRef.current(msg.view);
          else if (msg.action === "panel") setPanel(msg.show !== false);
        }
      };
    };
    connect();
    const watchdog = setInterval(() => {
      if (heartbeats && ws.readyState === WebSocket.OPEN && Date.now() - lastMsg > 50_000) drop();
    }, 5000);
    const online = () => now();
    const offline = () => ws.readyState === WebSocket.OPEN && heartbeats && Date.now() - lastMsg > 25_000 && drop();
    const visible = () => document.visibilityState === "visible" && now();
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      clearInterval(watchdog);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      ws.onclose = null;
      ws.close();
    };
  }, []);

  const byTab = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (t: Task) =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.cwd.toLowerCase().includes(q) ||
      t.prompt.toLowerCase().includes(q);
    // Newest in its list on top; a task keeps its place while it stays in a list (viewAt, server store.ts).
    const sort = (a: Task, b: Task) => (b.viewAt ?? b.updatedAt) - (a.viewAt ?? a.updatedAt);
    const out: Record<View, Task[]> = {
      input: [],
      working: [],
      workflows: [],
      reminders: [],
      archived: [],
    };
    for (const t of filterTasks(tasks, who)) {
      if (!match(t)) continue;
      const v = viewOf(t, now);
      // A Bot lives in the Bots section; between its wake-ups it leaves Workflows. Whenever it needs the person (a card,
      // a result, a problem) it shows in Needs you like every task (web/Bots.tsx).
      if (!q && botAway(t, v, !!getCaps().bots)) continue;
      out[v].push(t);
    }
    for (const v of Object.keys(out) as View[]) out[v].sort(sort);
    out.archived.sort((a, b) => archivedTime(b) - archivedTime(a));
    out.reminders.sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0));
    out.workflows.sort((a, b) => (nextRun(a) ?? 0) - (nextRun(b) ?? 0));
    return out;
  }, [tasks, query, now, who, mp]); // eslint-disable-line react-hooks/exhaustive-deps
  const task = tasksAll.find((t) => t.id === selected) ?? null;
  // Bots (web/Bots.tsx): their stats from GET /api/bots, the All Bots board (G B), Hire (⇧N) and a Bot's settings (⇧G).
  const [bots, setBots] = useState<BotStats[]>([]);
  const botsBoard = route.page === "bots";
  // Leaving the board (a task opens) is a step of its own: Back comes back to the board.
  const setBotsBoard = useCallback((v: boolean) => (v ? go({ page: "bots" }) : routeRef.current.page === "bots" && go({ page: "home" })), [go]);
  const hire = route.page === "hire" ? { start: TEMPLATES.find((t) => t.id === route.template) } : null;
  const setHire = useCallback((h: { start?: BotTemplate } | null) => (h ? go({ page: "hire", ...(h.start ? { template: h.start.id } : {}) }) : closePage("hire")), [go, closePage]);
  const botEdit = route.page === "bot" ? route.id : null;
  const setBotEdit = useCallback((id: string | null) => (id ? go({ page: "bot", id }) : closePage("bot")), [go, closePage]);
  const botsShown = srvCaps.bots;
  // Read again when a Bot's state changes (not on every update of a working turn), a few seconds later; the WhatsApp
  // chat counts too (a person with only the Personal Assistant).
  const botKey = !botsShown ? "" : tasksAll.filter((t) => t.bot || t.channel).map((t) => `${t.id}:${t.status}:${t.pending ?? ""}:${t.asking ? 1 : 0}:${t.busy ? 1 : 0}:${t.bot?.metric?.at ?? 0}`).join(",");
  useEffect(() => {
    if (!botKey) return setBots([]);
    let live = true;
    const load = () => api.bots().then((b) => live && setBots(b), () => {});
    const soon = window.setTimeout(load, 1500);
    const iv = window.setInterval(load, 60_000);
    return () => {
      live = false;
      window.clearTimeout(soon);
      window.clearInterval(iv);
    };
  }, [botKey]);
  useEffect(() => {
    if (creating) setBotsBoard(false);
    if (creating) leaveListPage(true);
  }, [creating, selected]);
  const myBots = mp ? bots.filter((b) => b.channel || myBot(tasks.find((t) => t.id === b.id) ?? b)) : bots;
  const showBoard = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setCreating(false);
    setBotsBoard(true);
  };
  const showTodos = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setCreating(false);
    if (routeRef.current.page !== "todos") go({ page: "todos" });
  };
  const openBot = (id: string) => {
    setCreating(false);
    setBotsBoard(false);
    leaveListPage();
    const t = tasks.find((x) => x.id === id);
    if (t) setTab(viewOf(t, Date.now()));
    setSelected(id);
    setPhoneChat(true);
  };
  const hireBot = async (h: Hire) => {
    const id = newTaskId();
    const t = await api.create({ id, prompt: hirePrompt(id, h.name, h.job, h.wake), cwd: h.cwd || "~", model: "auto", provider: "auto" });
    await api.setBot(t.id, { name: h.name, face: h.face, job: h.job, ...(h.company ? { company: h.company } : {}), budget: h.budget, level: h.level });
    go({ page: "home" }, true);
    flash(`${h.face} ${h.name} is setting itself up.`);
    openBot(t.id);
  };
  // Hire a Bot in words (the default): the new task's agent drafts the Bot, makes the task a Bot and sets it up.
  const buildBot = async (want: string, start?: BotTemplate) => {
    const id = newTaskId();
    const t = await api.create({ id, prompt: builderPrompt(id, want, companiesOf(myBots), start), cwd: "~", model: "auto", provider: "auto" });
    go({ page: "home" }, true);
    flash("Your Bot is setting itself up: it picks its name and face and asks only what it can't find out.");
    openBot(t.id);
  };
  // The setup task shows the setup checklist in the details panel's column (SetupRail), whether or not details are on.
  const setupTaskOpen = !!task && !!setupList?.setupTask && task.id === setupList.setupTask;
  // The sidebar entry opens the setup session itself (its checklist is on the right there); without one (or archived)
  // it starts it again. ⇧S and ⌘K do the same.
  const openSetupTask = () => {
    const show = (id: string) => {
      const p = tasks.find((x) => x.id === id);
      if (p) setTab(viewOf(p, Date.now()));
      else setTab("working");
      setSelected(id);
      setPhoneChat(true);
    };
    const have = setupList?.setupTask ? tasks.find((x) => x.id === setupList.setupTask) : undefined;
    if (have && have.status !== "archived") return show(have.id);
    api
      .setupAgent()
      .then((t) => {
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        show(t.id);
      })
      .catch((e: Error) => {
        // The entry counted an item the server no longer finds open (a check that answered since): load the list
        // again, so the entry goes away, instead of an error.
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        flash(/Nothing open/.test(e.message) ? "Setup is complete: nothing open on the checklist." : `Could not start the setup session: ${e.message}`);
      });
  };
  // The apps box's Install (and ⌘K): a setup session for the Mac app alone; its agent installs and opens the app.
  const installMacApp = () => {
    api
      .setupAgent(["desktop"])
      .then((t) => {
        window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
        setTab(viewOf(t, Date.now()));
        setSelected(t.id);
        setPhoneChat(true);
      })
      .catch((e: Error) => flash(`Could not start the setup session: ${e.message}`));
  };
  const panelOn = panel || setupTaskOpen;
  tourRef.current = tour;
  useEffect(() => {
    setLeftId((id) => (id && id !== selected ? null : id));
  }, [selected]);
  // The open task stays open when its status changes (a reply, an agent finishing): it keeps its row in this tab
  // until the person moves on with J/K or a click. Only a deleted task gives up the selection.
  const lastIndex = useRef(0);
  // The Workflows page (wide screen): every task with a workflow, also while it runs or needs the person (no Bots).
  const flowTasks = useMemo(
    () => [...byTab.workflows, ...byTab.input, ...byTab.working].filter((t, i, all) => !!t.workflow?.jobs.length && !t.bot && all.indexOf(t) === i),
    [byTab],
  );
  const list = useMemo(() => {
    const base = byTab[tab];
    // A search shows only its matches: the open task does not keep a row there.
    // A task the person just decided on (now in Working, Archive or Later) stays open in the chat, without a row here.
    // The WhatsApp chat opens from Bots only: it never gets a row.
    if (!task || task.channel || query.trim() || base.some((t) => t.id === task.id) || task.id === leftId) return base;
    const at = Math.min(lastIndex.current, base.length);
    return [...base.slice(0, at), task, ...base.slice(at)];
  }, [byTab, tab, task, query, leftId]);

  useEffect(() => {
    if (!loaded) return; // keep the saved selection until the tasks are there
    const i = list.findIndex((t) => t.id === selected);
    if (i !== -1) {
      lastIndex.current = i;
      return;
    }
    if (selected && tasksAll.some((t) => t.id === selected)) return;
    const next = list[Math.min(lastIndex.current, list.length - 1)];
    setSelected(next?.id ?? null);
  }, [list, selected, tasksAll, loaded]);

  // Keep the selected row in view: after a reload (it may be far down the list) and when j/k or the arrow keys
  // move the selection past the visible part of the list.
  useEffect(() => {
    if (loaded)
      document
        .querySelector(".side-list .srow.sel")
        ?.scrollIntoView({ block: "nearest" });
  }, [loaded, selected, tab]);

  // Needs the person: Needs you plus the workflows with a badge.
  const needing = useMemo(
    () => [...byTab.input, ...byTab.workflows.filter(needsYou)],
    [byTab],
  );
  useEffect(() => {
    const name = privateSide ? "Taskdesk · Private" : "Taskdesk";
    document.title = needing.length ? `(${needing.length}) ${name}` : name;
  }, [needing.length, privateSide]);

  // In a browser (server mode, or the web UI on the Mac): a system notification when a task newly needs the person
  // and the tab is in the background. The Mac app does not use it.
  const [notifyOn, setNotifyOn] = useState(() => canNotify() === "on");
  // The task that needs the person, opened from outside (the window came to the front for it, or a click on its
  // notification): Needs you, its chat, off any page.
  const openNeedsYou = useRef((_id: string) => {});
  openNeedsYou.current = (id: string) => {
    if (!tasksRef.current.some((t) => t.id === id)) return;
    if (routeRef.current.page !== "home") go({ page: "home" });
    setTab("input");
    setSelected(id);
  };
  useEffect(() => {
    if (loaded && !inElectron) notifyNew(needing, (id) => openNeedsYou.current(id));
  }, [byTab.input, loaded]);
  // In the Mac app: the window comes to the front when a task newly needs the person (a question, Done, an error),
  // unless the person turned it off under Settings › Behavior, and opens that very task. Nothing happens while
  // Taskdesk is already in front: the person goes on where they are and sees it in Needs you.
  const bringRef = useRef(bringToFront);
  bringRef.current = bringToFront;
  useEffect(() => {
    if (!loaded || !inElectron) return;
    const fresh = newInNeedsInput(needing);
    const front = desktopFront();
    if (!fresh.length || !bringRef.current || !front) return;
    const away = !document.hasFocus();
    void Promise.resolve(front()).then((raised) => {
      if (raised === true || (raised === undefined && away)) openNeedsYou.current(fresh[0].id);
    }, () => {});
  }, [needing, loaded]);

  // Chats load before they are opened (like a mail client): the open task first, then every task in Needs you,
  // then the neighbours of the open task and the top of the current list. Opening one of them is then instant, also
  // when the service runs on a server. Live events keep the loaded chats current over the WebSocket.
  useEffect(() => {
    if (!connected || !loaded) return;
    const want: string[] = [];
    if (selected) want.push(selected);
    for (const t of filterTasks(tasks, who)) if (viewOf(t, now) === "input") want.push(t.id);
    const i = list.findIndex((t) => t.id === selected);
    if (i >= 0) for (const d of [1, -1, 2, -2]) if (list[i + d]) want.push(list[i + d].id);
    for (const t of list.slice(0, PREFETCH_TOP)) want.push(t.id);
    for (const id of want) if (!eventsRef.current[id]) loadEvents(id, id === selected);
  }, [connected, loaded, selected, tasks, list, who]); // eslint-disable-line react-hooks/exhaustive-deps

  // Git info of the open task: on open, and each time its agent starts or stops.
  const busy = task?.busy;
  useEffect(() => {
    if (!selected) return;
    api
      .info(selected)
      .then((i) => setInfo((all) => ({ ...all, [selected]: i })))
      .catch(() => {});
  }, [selected, busy]);

  // In Needs you, J/K go only to tasks that still need the person (an open task from another tab keeps a row there,
  // J/K skip it).
  const move = useCallback(
    (delta: number) => {
      if (!list.length) return;
      const i = list.findIndex((t) => t.id === selected);
      const from = i === -1 ? lastIndex.current - (delta > 0 ? 1 : 0) : i;
      // Wrap around: j on the last task goes to the first, k on the first to the last.
      const n = list.length;
      const at = (j: number) => list[((j % n) + n) % n];
      if (tab === "input") {
        for (let s = 1; s <= n; s++) {
          const t = at(from + delta * s);
          if (viewOf(t, now) === "input") return setSelected(t.id);
        }
        return;
      }
      setSelected(at(from + delta).id);
    },
    [list, selected, tab, now],
  );
  // The next task that needs the person, for the "Next" button: below the open one first, then above it.
  const nextInput = useMemo(() => {
    const others = byTab.input.filter((t) => t.id !== selected);
    if (!others.length) return null;
    if (tab !== "input")
      return { task: others[0], keys: "⌘1", left: others.length };
    const i = list.findIndex((t) => t.id === selected);
    const isInput = (t: Task) =>
      t.id !== selected && viewOf(t, now) === "input";
    const after = list.slice(i + 1).find(isInput);
    const before = list.slice(0, Math.max(i, 0)).reverse().find(isInput);
    const t = after ?? before;
    return t ? { task: t, keys: after ? "J" : "K", left: others.length } : null;
  }, [byTab, list, selected, tab, now]);
  const goNextInput = useCallback(() => {
    if (!nextInput) return;
    if (tab !== "input") setTab("input");
    setSelected(nextInput.task.id);
  }, [nextInput, tab]);
  const switchTab = useCallback(
    (id: View) => {
      // On a wide screen Later and Workflows are pages (web/TaskPages.tsx); the sidebar's list stays where it is.
      const page = phone ? undefined : VIEW_PAGE[id];
      if (page) {
        (document.activeElement as HTMLElement | null)?.blur?.();
        setCreating(false);
        go({ page }, LIST_PAGES.has(routeRef.current.page));
        return;
      }
      setTab(id);
      lastIndex.current = 0;
      setSelected(byTab[id][0]?.id ?? null);
    },
    [byTab, phone, go],
  );
  switchTabRef.current = switchTab;
  // A task opened from Later or Workflows (or a view set elsewhere) leaves the wide screen's sidebar list on the view
  // it showed before: those two views live on their pages there.
  const mainTab = useRef<View>("input");
  useEffect(() => {
    if (phone) return;
    if (VIEW_PAGE[tab]) setTab(mainTab.current);
    else mainTab.current = tab;
  }, [tab, phone]);

  const runCommand = useCallback(
    async (cmd: Command, card?: CardRef) => {
      if (!task || denied(task, "command")) return;
      try {
        // A Mac command (server mode): the click approves it; it runs on the Mac now or when the Mac is back.
        if (cmd.where === "mac") {
          const r = await api.command(task.id, cmd, card && { askId: card.askId, index: card.index });
          flash(r.mac === "queued" ? "Approved: it runs when your computer is back" : "Running on your computer…");
          return;
        }
        // The terminal opens at once ("Starting…"); it connects when the service has started the command.
        const label = cmd.label || cmd.command;
        const token = `starting-${Date.now()}-${Math.random()}`;
        setTerm({ id: "", label, autoClose: true, token });
        const { terminalId } = await api.command(task.id, cmd, card);
        // Closed (or another terminal opened) meanwhile: leave it so.
        setTerm((t) => (t?.token === token ? (terminalId ? { id: terminalId, label, autoClose: true } : null) : t));
      } catch (e) {
        setTerm((t) => (t?.token?.startsWith("starting-") ? null : t));
        flash((e as Error).message);
      }
    },
    [task, flash, denied],
  );
  /** A terminal opens at once ("Starting…") and connects when the service has started it; a failure closes it with a note. */
  const startTerm = useCallback(
    async (label: string, call: () => Promise<{ terminalId: string }>, autoClose?: boolean) => {
      const token = `starting-${Date.now()}-${Math.random()}`;
      setTerm({ id: "", label, token, autoClose });
      try {
        const { terminalId } = await call();
        setTerm((t) => (t?.token === token ? { id: terminalId, label, autoClose } : t));
      } catch (e) {
        setTerm((t) => (t?.token === token ? null : t));
        flash((e as Error).message);
      }
    },
    [flash],
  );
  const openShell = useCallback(() => {
    if (!task || denied(task, "terminal")) return;
    // An incognito task has no folder on the server.
    if (task.incognito) return flash("An incognito task has no terminal: it runs in its own box.");
    void startTerm(`Terminal · ${folderName(task.cwd)}`, () => api.terminal(task.id));
  }, [task, denied, startTerm]);
  // Undo (Z): each archive / reminder change keeps the task's state from before it.
  type UndoEntry = {
    id: string;
    status: Task["status"];
    pending: Task["pending"];
    remindAt: number | null;
    busy: boolean;
  };
  const undoStack = useRef<UndoEntry[]>([]);
  const remember = useCallback((t: Task) => {
    undoStack.current = [
      ...undoStack.current.slice(-19),
      {
        id: t.id,
        status: t.status,
        pending: t.pending,
        remindAt: t.remindAt ?? null,
        busy: !!t.busy,
      },
    ];
  }, []);
  const undo = useCallback(async () => {
    const last = undoStack.current.pop();
    if (!last) return flash("Nothing to undo.");
    try {
      const p = mutate(
        last.id,
        { status: last.status, pending: last.pending, remindAt: last.remindAt },
        () =>
          api.restore(last.id, {
            status: last.status,
            pending: last.pending,
            remindAt: last.remindAt,
            resume: last.busy,
          }),
      );
      p.catch((e) => flash((e as Error).message));
    } catch (e) {
      return flash((e as Error).message);
    }
    const back = {
      ...last,
      remindAt: last.remindAt ?? undefined,
    } as unknown as Task;
    const view = last.busy ? "working" : viewOf(back, Date.now());
    setTab(view);
    setSelected(last.id);
    flash("Undone.");
  }, [flash, mutate]);
  // Text from the reply box that was not sent (the call failed, offline): back into that task's box, in front of
  // what the person typed since. The box's text is never lost (Tim, 28.11.).
  const keepDraft = useCallback((taskId: string, text?: string) => {
    const t = text?.trim();
    if (!t) return;
    try {
      const k = `draft:${taskId}`;
      const now = localStorage.getItem(k)?.trim();
      if (!now?.includes(t)) localStorage.setItem(k, now ? `${t}\n\n${now}` : t);
    } catch {
      // storage blocked
    }
    window.dispatchEvent(new CustomEvent("taskdesk:draft", { detail: { taskId, text: t } }));
  }, []);
  const whoRef = useRef(who);
  whoRef.current = who;
  // After a decision (an option, a next step, a proposal, Archive, a reminder) the task stays open. A toast says what
  // happened, with Undo (Z) where it can be taken back and "Next task" (→) for the task in Needs you that waits longest.
  // Only a task that is put away (`away`: Archive, a merge, a reminder) moves on to that task at once, with autoNext on.
  const decided = useCallback((from: Task, what: string, undoable: boolean, away = false) => {
    setLeftId(from.id);
    const now = Date.now();
    const next = upNext(filterTasks(tasksRef.current, whoRef.current).filter((t) => viewOf(t, now) === "input"), from.id);
    if (next && away && autoNextRef.current) {
      // Straight on to the next task; Undo (Z) brings the decided one back.
      setTab("input");
      setSelected(next.id);
      flashRef.current(what, { undo: undoable });
      return;
    }
    flashRef.current(next ? what : `${what} · Nothing else needs you`, { undo: undoable, next: next?.id });
  }, []);
  const archive = useCallback(async () => {
    if (!task || denied(task, task.status === "archived" ? "unarchive" : "archive")) return;
    const un = task.status === "archived";
    // Archive never asks about a workflow: its runs go on. "End workflow" (⌘K, panel) stops them.
    remember(task);
    if (!un) {
      // The task stays open; Undo and Next task in the toast.
      decided(task, task.workflow?.jobs.length ? "Back in Workflows" : "Archived", true, true);
      await mutate(task.id, patches.archive(), () => api.action(task.id, "archive")).catch((e) => flash((e as Error).message));
      return;
    }
    // Unarchive: go on to its neighbour in Archive.
    const i = list.findIndex((t) => t.id === task.id);
    const next = list[i + 1] ?? list[i - 1];
    setSelected(next?.id ?? null);
    flash("Moved back to Needs you", { undo: true });
    await mutate(task.id, patches.unarchive(), () => api.action(task.id, "unarchive")).catch((e) => flash((e as Error).message));
  }, [task, list, flash, remember, mutate, denied, decided]);
  const setReminder = useCallback(
    async (until: number | null, from?: RemindFrom) => {
      if (!task) return;
      setRemind(false);
      if (denied(task, "remind")) return;
      remember(task);
      if (until === null) {
        flash("Reminder removed", { undo: true });
        await mutate(task.id, patches.unremind(), () => api.action(task.id, "unremind")).catch((e) => flash((e as Error).message));
        return;
      }
      if (tab !== "reminders") {
        decided(task, `Back ${whenText(until)}`, true, true);
        await mutate(task.id, patches.remind(task, until), () => api.remind(task.id, until, from)).catch((e) => flash((e as Error).message));
        return;
      }
      // In Later the task stays in the list, so it stays open there with its new time.
      flash(`Reminder set · back ${whenText(until)}`, { undo: true });
      await mutate(task.id, patches.remind(task, until), () => api.remind(task.id, until, from)).catch((e) => flash((e as Error).message));
    },
    [task, tab, flash, remember, mutate, denied, decided],
  );
  // A next-step button of the done card: go on here, or archive and start a new task for it.
  const pickNext = useCallback(
    async (index: number, note?: string) => {
      if (!task) return;
      const done = [...(events[task.id] ?? [])]
        .reverse()
        .find((ev) => ev.kind === "done");
      const step =
        done?.kind === "done" && done.chosen === undefined
          ? done.nextSteps?.[index]
          : undefined;
      if (!step) return;
      if (step.kind === "remind") {
        // The agent's suggested reminder: the task hides until then, the card stays for when it comes back.
        const until = step.at ? remindAtOf(step.at) : null;
        if (until === null) flash("This reminder time has passed. Pick another one in Remind me.");
        else void setReminder(until, { step: index });
        return;
      }
      decided(task, step.kind === "new" ? "New task started" : "Sent", false);
      // A step for this task shows as my message at once (the service sends its reply or label, routes/tasks.ts).
      const call = () => api.next(task.id, index, note);
      await mutate(task.id, step.kind === "new" ? patches.archive() : patches.reply("continue"), () =>
        step.kind === "new" ? call() : sendNow(task.id, withNote(step.reply?.trim() || step.label, note), "continue", undefined, call),
      ).catch((e) => {
        keepDraft(task.id, note);
        flash((e as Error).message);
      });
    },
    [task, events, flash, mutate, sendNow, setReminder, decided],
  );
  // Several next steps of the done card at once (ticked boxes): "here" ones as one message, each "new" one its own task.
  const pickNextMany = useCallback(
    async (indices: number[], note?: string) => {
      if (!task) return;
      const done = [...(events[task.id] ?? [])].reverse().find((ev) => ev.kind === "done");
      if (done?.kind !== "done" || done.chosen !== undefined) return;
      const steps = indices.map((i) => done.nextSteps?.[i]).filter((x) => !!x);
      if (!steps.length) return;
      const allNew = steps.every((x) => x.kind === "new");
      const nNew = steps.filter((x) => x.kind === "new").length;
      decided(task, allNew ? `${nNew} new tasks started` : "Sent", false);
      await mutate(task.id, allNew ? patches.archive() : patches.reply("continue"), () => api.nextMany(task.id, indices, note)).catch((e) => {
        keepDraft(task.id, note);
        flash((e as Error).message);
      });
    },
    [task, events, flash, mutate, decided],
  );
  const reply = useCallback(
    async (text: string, mode: "wait" | "continue", askId?: string, full?: () => Promise<string>) => {
      if (!task || !text.trim()) return;
      // A merge or split card's button: Taskdesk acts on it (server/streams.ts), the agent does not start.
      const card = askId ? events[task.id]?.find((e) => e.id === askId) : undefined;
      if (card?.kind === "ask" && card.proposal?.kind === "bug" && askId && card.options.some((o) => (o.reply ?? o.label) === text)) {
        // A bug report offer (docs/bug-reports.md): "See it first" opens the report dialog, the rest Taskdesk does.
        if (text === "bug-look") return void openReport({ task: task.id, offer: card.proposal.report ?? null });
        await mutate(task.id, {}, () => api.replyBugCard(task.id, text, askId, clientInfo(window, !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp)))
          .then((r) => {
            if (text === "bug-github" && r?.newTaskId) return openGithubTask(r.newTaskId);
            const st = r && typeof r.report === "object" ? r.report.status : null;
            decided(task, text === "bug-send" ? (st ? statusText(st) : "Sent") : text === "bug-never" ? "No more bug report offers (⌘K turns them on again)" : "Not reported", false);
          })
          .catch((e) => flash((e as Error).message));
        return;
      }
      if (card?.kind === "ask" && card.proposal && card.options.some((o) => (o.reply ?? o.label) === text)) {
        const merge = card.proposal.kind === "merge" && text === "merge";
        await mutate(task.id, merge ? patches.archive() : {}, () => api.reply(task.id, text, mode, askId))
          .then(() => ((t: string) => decided(task, t.replace(/\.$/, ""), false, merge))(merge ? "Merged. This task is archived." : text === "split" ? "Split off into a new task." : text === "move" ? "It goes on on your computer." : text === "move-always" ? "It goes on on your computer. From now on your computer runs without asking (⇧D)." : text === "mac-run" ? "Runs on your computer." : text === "mac-always" ? "Runs on your computer. From now on without asking (⇧D to switch off)." : text === "mac-no" ? "Not run. The agent goes on without it." : text === "stay" ? "It stays here." : "Got it. Taskdesk won’t ask again."))
          .catch((e) => flash((e as Error).message));
        return;
      }
      // The message and the answered card show now; the service gets them in the background.
      // Files still uploading: the typed text shows now, the reply with the file list goes when they are up.
      // A side question keeps its card open (server runner.ts markAnswered): it does not show as answered meanwhile.
      const keep = card?.kind === "ask" && sideQuestion(card, text);
      const p = mutate(task.id, patches.reply(mode), () =>
        sendNow(task.id, text, mode, keep ? undefined : askId, async () => api.reply(task.id, full ? await full() : text, mode, askId)),
      );
      noteSent();
      if (mode === "continue" && task.status === "input") decided(task, "Sent", false);
      await p.catch((e) => {
        keepDraft(task.id, text);
        flash(`Not sent: ${(e as Error).message}`);
      });
    },
    [task, events, flash, mutate, sendNow, decided, openReport, openGithubTask],
  );
  // A voice message: the bubble shows at once ("Transcribing…"), the upload and the reply go in the background; the
  // service transcribes it and the agent reads it then (server/voice.ts).
  const replyVoice = useCallback(
    (rec: Recording, text: string, mode: "wait" | "continue", askId?: string, full?: () => Promise<string>) => {
      if (!task) return;
      const p = mutate(task.id, patches.reply(mode), () =>
        sendNow(
          task.id,
          text,
          mode,
          askId,
          async () => {
            const v = await api.voice(rec.wav);
            return api.replyVoice(task.id, full ? await full() : text, mode, askId, v.id);
          },
          { id: "local", seconds: rec.seconds, state: "pending" },
        ),
      );
      noteSent();
      if (mode === "continue" && task.status === "input") decided(task, "Sent", false);
      void p.catch((e) => {
        if (text) keepDraft(task.id, text);
        flash(`Voice message not sent: ${(e as Error).message}`);
      });
    },
    [task, flash, mutate, sendNow, decided],
  );
  // An option picked in the dock (with the reply box's text as a note). The task stays open.
  const pick = useCallback(
    (reply: string, askId: string, note: string) => {
      if (!task) return;
      const text = withNote(reply, note);
      decided(task, "Sent", false);
      void mutate(task.id, patches.reply("continue"), () =>
        sendNow(task.id, text, "continue", askId, () => api.reply(task.id, reply, "continue", askId, note)),
      ).catch((e) => {
        keepDraft(task.id, note);
        flash(`Not sent: ${(e as Error).message}`);
      });
    },
    [task, mutate, sendNow, decided, flash],
  );


  // One list of commands: ⌘K shows them, the Mac menu and the keys below run them by id.
  // "View" on an artifact card.
  useEffect(() => {
    const on = (e: Event) => {
      const link = (e as CustomEvent<Link>).detail;
      if (task) setPreviewFor(task.id, link);
    };
    window.addEventListener("taskdesk:artifact", on);
    return () => window.removeEventListener("taskdesk:artifact", on);
  }, [task, setPreviewFor]);
  const kept = task ? previews[task.id] : undefined;
  const preview = kept && !kept.closed ? kept : undefined;
  const closedPreview = kept?.closed ? kept : undefined;
  // Docked mode (wide screen with a mouse): the pane stays right of the chat on every task and on New task, also
  // where the task has no tab of its own (then it shows the active tab). Full screen (phone, Expand) handles the keys itself.
  const browserDockMode = !!browserOpen && server && browserDock && dockable;
  const browserDocked = browserDockMode;
  // A task that waits on the person in the server browser (an open question card with a sign-in page) opens it by
  // itself when the person comes to the task, or when such a card arrives while they look at it. Closing it keeps it
  // closed until they come back to the task or the next card.
  const askBrowser = server && task && isMine(task) ? openBrowserAskEvent(task, events) : null;
  const askBrowserKey = askBrowser ? `${task?.id}:${askBrowser.id}` : null;
  useEffect(() => {
    if (!askBrowser) return;
    setBrowserOpen((b) => b ?? { url: askBrowser.url });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, askBrowserKey]);
  // An explicit open (⇧B, a card, ⌘K) is for the task open now.
  useEffect(() => {
    if (browserOpen) setBrowserManual(task?.id ?? null);
    else setBrowserDock(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserOpen]);
  // The docked browser and an artifact preview share the column right of the chat; the browser wins while open.
  const showPreview = !!(preview && task && !creating) && !browserDocked;
  const togglePreview = useCallback(() => {
    if (browserDocked) setBrowserOpen(null);
    if (showPreview && task) return setPreviewFor(task.id, null);
    if (browserDocked && preview) return;
    if (!task) return;
    if (closedPreview) return setPreviewFor(task.id, closedPreview);
    const a = taskLinks(events[task.id] ?? []).find((l) => isArtifact(l.url));
    if (a) viewArtifact(a);
    else flash("This task has no artifact.");
  }, [showPreview, browserDocked, preview, closedPreview, task, events, flash, setPreviewFor]);

  const commands = useMemo(() => {
    const c: (PaletteCommand & { run: () => void; when?: boolean })[] = [
      {
        id: "new",
        label: "New task",
        group: "Tasks",
        keys: "C",
        run: () => setCreating(true),
      },
      {
        id: "todos",
        label: "To-dos",
        group: "Tasks",
        keys: "G T",
        run: () => showTodos(),
      },
      {
        id: "new-todo",
        label: "New to-do",
        group: "Tasks",
        keys: "⇧T",
        run: () => window.dispatchEvent(new Event(NEW_TODO)),
      },
      {
        id: "search",
        label: "Search tasks",
        group: "Tasks",
        keys: "/",
        run: () => setTimeout(() => searchRef.current?.focus(), 0),
      },
      {
        id: "reply",
        label: "Write a reply",
        group: "This task",
        keys: "↵",
        when: !!task,
        run: openComposer,
      },
      {
        id: "ask-side",
        label: "Ask a question",
        group: "This task",
        keys: "Q",
        when: !!task,
        run: () => window.dispatchEvent(new Event("taskdesk:ask")),
      },
      {
        id: "voice",
        label: "Record a voice message",
        group: "This task",
        keys: "⌃⌥R",
        when: !!task && has("voice", caps),
        run: () => window.dispatchEvent(new Event("taskdesk:voice")),
      },
      {
        id: "remind",
        label: task?.remindAt ? "Change the reminder…" : "Remind me…",
        group: "This task",
        keys: "H",
        when: !!task && task.status !== "archived",
        run: () => !denied(task, "remind") && setRemind(true),
      },
      {
        id: "unremind",
        label: "Remove the reminder",
        group: "This task",
        when: !!task?.remindAt,
        run: () => void setReminder(null),
      },
      {
        id: "undo",
        label: "Undo",
        group: "This task",
        keys: "Z",
        when: true,
        run: () => void undo(),
      },
      {
        id: "archive",
        label: task?.status === "archived" ? "Unarchive" : task ? archiveLabel(task) : "Archive",
        group: "This task",
        keys: "E",
        when: !!task,
        run: () => void archive(),
      },
      {
        id: "stop",
        label: "Stop the agent",
        group: "This task",
        keys: "X",
        when: !!task?.busy,
        run: () => task && void stopTask(task),
      },
      {
        id: "rewind",
        label: "Rewind…",
        group: "This task",
        keys: "⇧ R",
        hint: "Code, conversation or both",
        when: !!task,
        run: () => window.dispatchEvent(new Event("taskdesk:rewind")),
      },
      {
        id: "context",
        label: task?.contextWindow ? "Context window: back to 400k" : "Context window: 1M for this task",
        group: "This task",
        keys: "⇧ K",
        hint: task?.contextWindow ? "Compacts at 400k again, uses less of the limits" : "Compacts only near 1M: more context, uses more of the limits",
        when: !!task && !task.incognito && (task.provider ?? "claude") === "claude",
        run: () => task && void toggleContext(task),
      },
      {
        id: "compact",
        label: "Compact the session",
        group: "This task",
        keys: "⇧ C",
        hint: task?.busy ? "The agent is working: compact it when it is done" : "The agent summarizes the conversation and goes on from the summary",
        when: !!task && !task.incognito && (task.provider ?? "claude") === "claude",
        run: () => task && void compactTask(task),
      },
      {
        id: "run-now",
        label: "Run the workflow now",
        group: "This task",
        keys: "⇧ F",
        hint: task?.busy ? "The agent is working: run it when this turn has ended" : "The next scheduled run starts at once, without its gate; the schedule stays",
        when: !!task?.workflow?.jobs.length && isMine(task),
        run: () => task && runNextNow(task),
      },
      {
        id: "pause-runs",
        label: task?.workflow?.jobs.every((j) => j.paused) ? "Resume the scheduled runs" : "Pause the scheduled runs",
        group: "This task",
        keys: "⇧ Z",
        hint: task?.workflow?.jobs.every((j) => j.paused) ? "They run on their schedule again" : "No runs until you resume them; the workflow stays",
        when: !!task?.workflow?.jobs.length && isMine(task),
        run: () => task && toggleAllJobs(task),
      },
      ...(task && isMine(task) && (task.workflow?.jobs.length ?? 0) > 1
        ? task.workflow!.jobs.flatMap((j) => [
            { id: `run-job-${j.id}`, label: `Run now: ${j.cron}`, group: "This task", hint: j.prompt.slice(0, 80), run: () => runJobNow(task, j) },
            { id: `pause-job-${j.id}`, label: `${j.paused ? "Resume" : "Pause"}: ${j.cron}`, group: "This task", hint: j.prompt.slice(0, 80), run: () => toggleJob(task, j) },
          ])
        : []),
      {
        id: "unschedule",
        label: "End this workflow",
        group: "This task",
        hint: "No more runs",
        when: !!task?.workflow?.jobs.length,
        run: () =>
          task &&
          !denied(task, "schedule") &&
          void mutate(task.id, patches.unschedule(), () => api.action(task.id, "unschedule")).then(
            () => flash("Workflow ended."),
            (e) => flash((e as Error).message),
          ),
      },
      {
        id: "links",
        label: "Open a link…",
        group: "This task",
        keys: "L",
        when: !!task,
        run: () => setLinkPicker(true),
      },
      {
        id: "forget-link-choice",
        label: "Ask again where links open",
        group: "This task",
        when: server,
        run: () => {
          forgetLinkChoice();
          flash("Links ask again where to open.");
        },
      },
      {
        id: "artifact",
        label: "Artifact preview",
        group: "This task",
        keys: "V",
        when: !!task,
        run: () => togglePreview(),
      },
      {
        id: "terminal",
        label: "Terminal",
        group: "This task",
        keys: "T",
        when: !!task && !task.incognito,
        run: () => void openShell(),
      },
      {
        id: "model",
        label: "Model…",
        group: "This task",
        when: !!task,
        hint: task ? models.taskLabel(task) : undefined,
        run: () => !denied(task, "model") && setTaskModel(true),
      },
      {
        id: "place",
        label: task ? "Run on…" : "Places…",
        group: task ? "This task" : "Taskdesk",
        keys: "⇧ P",
        hint: `${here()} or another machine`,
        // An incognito task stays in its box.
        when: !task?.incognito && placesShown,
        run: () => (task ? !(!isMine(task) && denied(task, "place")) && setPlacesOpen(true) : setSettings("places")),
      },
      {
        id: "rename",
        label: "Rename",
        group: "This task",
        when: !!task,
        run: () =>
          !denied(task, "rename") &&
          document.querySelector<HTMLButtonElement>(".title-btn")?.click(),
      },
      ...(inElectron
        ? [
            {
              id: "tile",
              label: "Taskdesk left, Chrome right",
              group: "View",
              keys: "⌥ ⌘ L",
              run: tileWindows,
            },
          ]
        : []),
      // The Mac app showing a server: private sessions run only on this Mac, never on or through the server.
      ...(inMacApp && server
        ? [
            {
              id: "private",
              label: "Private sessions",
              group: "View",
              keys: "⌥ ⌘ P",
              run: openPrivate,
            },
          ]
        : []),
      {
        id: "browser",
        label: server ? "Server browser" : "Taskdesk Chrome…",
        group: "Taskdesk",
        keys: "⇧ B",
        when: has("browser", caps),
        hint: server ? "Watch and use the server's Chrome" : "Send a login to the server",
        run: () => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }),
      },
      ...(server && dockable
        ? [
            {
              id: "browser-dock",
              label: browserDock ? "Server browser: full screen" : "Server browser: docked",
              group: "Taskdesk",
              keys: "⇧ E",
              hint: "While it is open",
              run: () => {
                setBrowserDock(!browserDock);
                setBrowserOpen((b) => b ?? { url: task && isMine(task) ? openBrowserAsk(task, events) : undefined });
              },
            },
          ]
        : []),
      {
        id: "panel",
        label: panel ? "Hide details" : "Show details",
        group: "View",
        keys: "⌘ \\",
        run: () => setPanel((p) => !p),
      },
      ...TABS.map((t, i) => ({
        id: `tab-${t.id}`,
        label: `Go to ${TAB_NAME[t.id]}`,
        group: "View",
        keys: `⌘ ${i + 1}`,
        run: () => switchTab(t.id),
      })),
      {
        id: "next",
        label: "Next task",
        group: "View",
        keys: "J",
        run: () => move(1),
      },
      {
        id: "prev",
        label: "Previous task",
        group: "View",
        keys: "K",
        run: () => move(-1),
      },
      ...(server
        ? [
            {
              id: "passwords",
              label: "Passwords: logins and cards from 1Password…",
              group: "Taskdesk",
              run: () => setSettings("passwords"),
            },
          ]
        : []),
      {
        id: "usage",
        label: "Usage: where the Claude limits go…",
        group: "Taskdesk",
        keys: "⇧ Y",
        hint: undefined,
        run: () => setSettings("usage"),
      },
      {
        id: "account",
        label: "Accounts and models…",
        group: "Taskdesk",
        keys: "⇧ A",
        hint: models.use ? models.label(models.use) : account?.code?.email,
        run: () => setAccounts(true),
      },
      {
        id: "connectors",
        label: "Connectors…",
        group: "Taskdesk",
        keys: "⇧ M",
        hint: brokenLogins ? `${brokenLogins} need you` : mp ? undefined : "Per folder",
        run: () => setConnectors(true),
      },
      ...(server
        ? [
            {
              id: "mac",
              label: "Your computer…",
              group: "Taskdesk",
              keys: "⇧ D",
              hint: "Pair it, what ran",
              run: () => setMacOpen(true),
            },
            {
              id: "mac-auto",
              label: macPage?.side === "server" && macPage.auto.on ? "Ask before running on my computer" : "Run on my computer without asking",
              group: "Taskdesk",
              keys: "⇧ D, A",
              hint: macPage?.side === "server" && macPage.auto.on ? "Now: runs without asking" : "Now: asks on a card",
              run: () => {
                const on = !(macPage?.side === "server" && macPage.auto.on);
                api
                  .macAuto(on)
                  .then(() => refreshMac())
                  .then(() => flash(on ? "Your computer runs your agents' commands without asking now (⇧D to change)." : "Commands for your computer ask on a card again."))
                  .catch((e) => flash((e as Error).message));
              },
            },
            ...(macPage?.side === "server" && macPage.guard?.setOnMac
              ? [
                  {
                    id: "mac-guard",
                    label: macPage.guard.on ? "Turn the Computer guard off…" : "Turn the Computer guard on…",
                    group: "Taskdesk",
                    hint: "Unlock on the computer",
                    run: () => {
                      const on = !(macPage.side === "server" && macPage.guard?.on);
                      flash("Confirm on your computer (fingerprint, face or password)…");
                      api
                        .macGuard(on)
                        .then(() => refreshMac())
                        .then(() => flash(on ? "Computer guard is on." : "Computer guard is off."))
                        .catch((e) => flash((e as Error).message));
                    },
                  },
                  ...(macPage.guard.paired
                    ? [
                        {
                          id: "mac-guard-forget",
                          label: "Forget the paired phone…",
                          group: "Taskdesk",
                          hint: "Unlock on the computer",
                          run: () => {
                            flash("Confirm on your computer (fingerprint, face or password)…");
                            api
                              .macGuardForget()
                              .then(() => refreshMac())
                              .then(() => flash("Your computer forgot the phone."))
                              .catch((e) => flash((e as Error).message));
                          },
                        },
                      ]
                    : []),
                ]
              : []),
          ]
        : []),
      ...(mp
        ? [
            ...(onlyMine
              ? []
              : [
                  {
                    id: "who",
                    label: who === "all" ? "Show only my tasks" : "Show everyone's tasks",
                    group: "View",
                    keys: "O",
                    run: () => setWho((w) => nextWho(w)),
                  },
                ]),
            {
              id: "only-mine",
              label: onlyMine ? "Only my tasks: turn off" : "Only my tasks: turn on",
              group: "View",
              keys: "⇧ O",
              hint: "Hides Mine / Everyone",
              run: toggleOnlyMine,
            },
          ]
        : []),
      {
        id: "add-provider",
        label: "Add a provider…",
        hint: "OpenRouter, Codex, Ollama, LM Studio",
        group: "Taskdesk",
        // Multiplayer: ⇧A shows the team's Claude accounts; P opens the providers, where A adds one.
        keys: mp ? "⇧ A, P, A" : "⇧ A, A",
        run: () => (mp ? setProviders(true) : setAccounts(true)),
      },
      {
        id: "update",
        label: updateReady ? "Load the new version" : "Update Taskdesk",
        group: "Taskdesk",
        when: updateReady || !!macUpdater() || srvUpdater,
        keys: "⇧ U",
        hint: updateReady ? "Ready to load" : undefined,
        run: updateNow,
      },
      ...(["economy", "balanced", "quality"] as const).map((m) => ({
        id: `route-${m}`,
        label: `Automatic leans to ${m[0].toUpperCase()}${m.slice(1)}`,
        group: "Taskdesk",
        hint: m === "economy" ? "More tasks on Sonnet" : m === "quality" ? "Every task on Opus" : "Sonnet only when sure",
        run: () =>
          api
            .saveSettings({ routeMode: m })
            .then(() => flash(`Automatic: ${m[0].toUpperCase()}${m.slice(1)}.`))
            .catch((e) => flash((e as Error).message)),
      })),
      {
        id: "auto-next",
        label: autoNext ? "Open the next task after Archive or a reminder: off" : "Open the next task after Archive or a reminder: on",
        group: "Taskdesk",
        hint: "Straight on to the next task that needs you",
        run: toggleAutoNext,
      },
      {
        id: "same-task",
        label: sameTask ? "Follow-ups in the same task: off" : "Follow-ups in the same task: on",
        group: "Taskdesk",
        hint: "No splits, no new-task buttons",
        run: toggleSameTask,
      },
      {
        id: "show-bots",
        label: showBots ? "Bots: off" : "Bots: on",
        group: "Taskdesk",
        hint: "Show or hide Bots for you",
        run: toggleShowBots,
      },
      {
        id: "voice-input",
        label: voiceOn ? "Voice input: off" : "Voice input: on",
        group: "Taskdesk",
        hint: "The mic, ⌃⌥R, hold fn and the phone's mic, for you",
        run: toggleVoice,
      },
      {
        id: "bring-front",
        label: bringToFront ? "Bring to front when needed: off" : "Bring to front when needed: on",
        group: "Taskdesk",
        hint: undefined,
        when: inElectron,
        run: toggleBringToFront,
      },
      {
        id: "awake",
        label: keepAwake ? "Keep awake: off" : "Keep awake: on",
        group: "Taskdesk",
        when: !server,
        keys: "⇧ W",
        hint: "No sleep while a task works",
        run: toggleAwake,
      },
      {
        id: "fix-system",
        label: server ? "Free up this server" : "Free up this computer",
        group: "Taskdesk",
        hint: "An agent finds the cause",
        when: !!sys && (sys.low || !!sys.saveError || sys.memLow || sys.cpuHigh) && amAdmin(),
        run: fixSystem,
      },
      {
        id: "notify",
        label: "Browser notifications: on",
        group: "Taskdesk",
        hint: "When a task needs you",
        when: !inElectron && !notifyOn && canNotify() === "ask",
        run: () =>
          void Notification.requestPermission().then((p) => {
            setNotifyOn(p === "granted");
            flash(p === "granted" ? "Notifications on: you hear from Taskdesk when a task needs you." : "Notifications are blocked in this browser's site settings.");
          }),
      },
      {
        id: "install-mac-app",
        label: "Install the desktop app",
        group: "Taskdesk",
        keys: undefined,
        when: !(window as Window & { taskdeskApp?: unknown }).taskdeskApp && appsToShow(setupList, false).includes("desktop"),
        hint: "An agent installs and opens it",
        run: installMacApp,
      },
      {
        id: "report-bug",
        label: task ? "Report a bug in this task…" : "Report a bug…",
        group: "Taskdesk",
        keys: "⇧ Q",
        when: true,
        hint: "To the Taskdesk team, with a screenshot and the error; masked",
        run: () => void openReport({ task: task?.id ?? null }),
      },
      {
        id: "share-idea",
        label: "Share an idea with the Taskdesk team…",
        group: "Taskdesk",
        keys: undefined,
        when: true,
        hint: undefined,
        run: () => void openReport({ kind: "idea" }),
      },
      {
        id: "bug-offers",
        label: bugOffers === false ? "Turn bug report offers on" : "Turn bug report offers off",
        group: "Taskdesk",
        keys: undefined,
        when: true,
        hint: "Taskdesk asks to report an error to the Taskdesk team when it hits one",
        run: () => void toggleBugOffers(),
      },
      {
        id: "pair-iphone",
        label: "Pair the mobile app…",
        group: "Taskdesk",
        keys: "⇧ I",
        when: has("iphone", caps),
        hint: undefined,
        run: () => setPairOpen(true),
      },
      {
        id: "whatsapp",
        label: wa?.linked ? "WhatsApp…" : "Add WhatsApp…",
        group: "Taskdesk",
        keys: "⇧ H",
        hint: wa?.linked ? waStateText(wa).text : "Talk to your agent from WhatsApp",
        when: waOn,
        run: () => setSettings("whatsapp"),
      },
      {
        id: "find",
        label: "Find in this task",
        group: "This task",
        keys: "⌘ F",
        hint: "↵ older · ⇧↵ newer",
        when: !!task,
        run: () => window.dispatchEvent(new Event(OPEN_FIND)),
      },
      {
        id: "pick-send",
        label: "Send ticked options",
        group: "This task",
        keys: "⇧ ↵",
        hint: "Tick with ⇧1–⇧9",
        when: !!task,
        run: () => window.dispatchEvent(new Event(PICK_SEND)),
      },
      {
        id: "settings",
        label: "Settings",
        group: "Taskdesk",
        keys: "⌘ ,",
        hint: undefined,
        run: () => setSettings("behavior"),
      },
      {
        id: "help",
        label: "Keyboard shortcuts",
        group: "Taskdesk",
        keys: "?",
        run: () => setHelp(true),
      },
      {
        id: "setup",
        label: "Setup session",
        group: "Taskdesk",
        keys: "⇧ S",
        hint: undefined,
        run: () => openSetupTask(),
      },
      {
        id: "bots",
        label: "All Bots",
        group: "Taskdesk",
        keys: "G B",
        when: botsShown,
        run: () => {
          setCreating(false);
          setBotsBoard(true);
        },
      },
      {
        id: "hire-bot",
        label: "Hire a Bot",
        group: "Taskdesk",
        keys: "⇧ N",
        when: botsShown,
        run: () => setHire({}),
      },
      {
        id: "bot-settings",
        label: "Bot settings",
        group: "This task",
        keys: "⇧ G",
        when: botsShown && !!task?.bot,
        run: () => task && setBotEdit(task.id),
      },
      {
        id: "make-bot",
        label: "Make this task a Bot",
        group: "This task",
        when: botsShown && !!task && !task.bot && !task.incognito,
        run: () => task && void api.setBot(task.id, { name: task.title.slice(0, 40), job: task.title }).then(() => setBotEdit(task.id), (e: Error) => flash(e.message)),
      },
      {
        id: "tour",
        label: "Welcome tour",
        group: "Taskdesk",
        hint: undefined,
        run: () => setTour(true),
      },
    ];
    return c.filter((x) => x.when !== false);
  }, [
    togglePreview,
    browserDock,
    setBrowserDock,
    dockable,
    task,
    panel,
    account,
    archive,
    undo,
    openShell,
    openComposer,
    switchTab,
    move,
    setReminder,
    flash,
    tab,
    models.use,
    keepAwake,
    toggleAwake,
    updateReady,
    toggleOnlyMine,
    onlyMine,
    toggleSameTask,
    sameTask,
    toggleAutoNext,
    autoNext,
    toggleBringToFront,
    toggleVoice,
    voiceOn,
    bringToFront,
    toggleShowBots,
    showBots,
    server,
    sys,
    fixSystem,
    events,
    denied,
    mp,
    who,
    macPage,
    brokenLogins,
    waOn, wa,
    notifyOn,
    stopTask,
  ]);
  const runCmd = useCallback(
    (id: string) => {
      const c = commands.find((x) => x.id === id);
      if (!c) return;
      setCreating(false);
      setHelp(false);
      setAccounts(false);
      setLinkPicker(false);
      setRemind(false);
      c.run();
    },
    [commands],
  );
  // An ask card's "Open the server browser" button.
  useEffect(() => {
    const on = (e: Event) => setBrowserOpen({ url: (e as CustomEvent<string>).detail || undefined });
    window.addEventListener("taskdesk:browser", on);
    return () => window.removeEventListener("taskdesk:browser", on);
  }, []);
  // Server mode: links of a task that runs on the server open in the server browser (links.ts); a modified click
  // (⌘, Ctrl, ⇧, ⌥, middle button) opens them on this device. The number keys and the link picker come as LINK_EVENT.
  const linksToServer = linksInServerBrowser(server, task, !!task && isMine(task));
  const linksToServerRef = useRef(linksToServer);
  linksToServerRef.current = linksToServer;
  // Mac app: a tailnet or claude.ai page, or localhost when the task runs on the Mac, opens in the preview next to the
  // chat (links.ts `previewable`), before the server browser or Chrome. Taskdesk's own pages and files never do.
  const previewHere = (label: string, href: string | null | undefined) => {
    if (!inElectron || !task || !href) return false;
    let u: URL;
    try {
      u = new URL(href, location.origin);
    } catch {
      return false;
    }
    if (u.origin === location.origin || !previewable(u.href, localhostIsMac(server, task))) return false;
    setBrowserOpen(null);
    setPreviewFor(task.id, { label, url: u.href });
    return true;
  };
  const previewHereRef = useRef(previewHere);
  previewHereRef.current = previewHere;
  useEffect(() => {
    const inServer = (href: string | null | undefined) => (linksToServerRef.current ? serverBrowserUrl(href, location.origin) : null);
    const show = (url: string) => setBrowserOpen({ url, seq: Date.now() });
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || !plainClick(e)) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download") || a.hasAttribute("data-here") || a.closest(".browser-pane, .browser-dock")) return;
      if (previewHereRef.current(a.textContent?.trim() ?? "", a.getAttribute("href"))) return e.preventDefault();
      const url = inServer(a.getAttribute("href"));
      if (!url) return;
      e.preventDefault();
      show(url);
    };
    const onLink = (e: Event) => {
      const url = (e as CustomEvent<string>).detail;
      if (previewHereRef.current("", url)) return;
      const target = inServer(url);
      if (target) show(target);
      else window.open(url, "_blank");
    };
    // A card's link chip or the link picker (links.ts `previewLink`): taken when it opens in the preview.
    const onPreview = (e: Event) => {
      const l = (e as CustomEvent<Link>).detail;
      if (previewHereRef.current(l.label, l.url)) e.preventDefault();
    };
    document.addEventListener("click", onClick);
    window.addEventListener(LINK_EVENT, onLink);
    window.addEventListener(PREVIEW_LINK, onPreview);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener(LINK_EVENT, onLink);
      window.removeEventListener(PREVIEW_LINK, onPreview);
    };
  }, []);
  // The Mac app's menu sends its commands here.
  useEffect(() => {
    const on = (e: Event) => {
      if (tourRef.current) return;
      const id = (e as CustomEvent<string>).detail;
      if (id === "palette") setPalette((p) => !p);
      // ⌘, is the menu's accelerator now, so the page never sees the key: open or close, as the key does.
      else if (id === "settings") (setPalette(false), setSettings(routeRef.current.page === "settings" ? null : "behavior"));
      else {
        setPalette(false);
        runCmd(id);
      }
    };
    window.addEventListener("taskdesk:cmd", on);
    return () => window.removeEventListener("taskdesk:cmd", on);
  }, [runCmd]);

  // ⇧U loads a waiting new version. Capture phase: the docked browser's picture and an open (unfocused) reply box take
  // letters for themselves, but this key must work wherever the banner shows, except in a real text field.
  useEffect(() => {
    if (!updateReady && !macUpdater() && !srvUpdater) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "U" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || isTyping()) return;
      e.preventDefault();
      e.stopPropagation();
      updateNow();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [updateReady, updateNow, srvUpdater]);

  // Keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tourRef.current) return;
      if (e.key === "`" && e.ctrlKey) {
        e.preventDefault();
        if (term) setTerm(null);
        else void openShell();
        return;
      }
      if (modKey(e) && e.key === "\\") {
        e.preventDefault();
        setPanel((p) => !p);
        return;
      }
      if (modKey(e) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      // ⌘F (Ctrl+F): find in the open task's chat. Without an open task the key does nothing of ours.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && selectedRef.current) {
        e.preventDefault();
        window.dispatchEvent(new Event(OPEN_FIND));
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        ["1", "2", "3", "4", "5"].includes(e.key)
      ) {
        e.preventDefault();
        switchTab(TABS[Number(e.key) - 1].id);
        return;
      }
      // ⌘, (the Mac's own key for settings): Settings opens, or closes when it is open.
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettings(routeRef.current.page === "settings" ? null : "behavior");
        return;
      }
      if (modKey(e) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreating(true);
        return;
      }
      if (e.key === "Escape") {
        if (browserOpen && !browserDockMode) return; // the full-screen browser handles its own Escape
        if (creating) setCreating(false);
        else if (help) setHelp(false);
        else if (settings) {
          // A dialog over Settings (add a provider, a key) closes first; the embedded dialogs handle their own Esc.
          if (!document.querySelector(".scrim")) setSettings(null);
        }
        else if (providers) setProviders(false);
        else if (accounts) setAccounts(false);
        else if (connectors) setConnectors(false);
        else if (loginsOpen) return; // Logins handles its own Escape
        else if (macOpen) return; // MacDialog handles its own Escape
        else if (pairOpen) return; // PairPhone handles its own Escape
        else if (placesOpen) setPlacesOpen(false);
        else if (LIST_PAGES.has(routeRef.current.page) && !document.querySelector(".scrim")) closePage(routeRef.current.page);
        else if (taskModel) setTaskModel(false);
        else if (document.activeElement === searchRef.current && query)
          setQuery("");
        else if (composing && !document.activeElement?.closest(".term"))
          setComposing(false);
        else if (isTyping() && !document.activeElement?.closest(".term"))
          (document.activeElement as HTMLElement).blur();
        return;
      }
      // A key a component already handled (Enter that sent a reply and closed the box) is never also a shortcut.
      if (
        e.defaultPrevented ||
        isTyping() ||
        help ||
        linkPicker ||
        settings ||
        accounts ||
        providers ||
        connectors ||
        loginsOpen ||
        macOpen ||
        pairOpen ||
        folderRules ||
        placesOpen ||
        hire ||
        botEdit ||
        taskModel ||
        (browserOpen && !browserDockMode) ||
        palette ||
        remind ||
        report ||
        e.metaKey ||
        e.ctrlKey ||
        (e.altKey && !(/^Digit[1-9]$/.test(e.code) && !e.shiftKey))
      )
        return;
      // The reply box is open but lost focus without a click elsewhere (a re-render): letters are text, never shortcuts. Put them into the box.
      // After a click outside the box they are shortcuts again.
      if (composing && !leftComposer.current) {
        if (e.key.length === 1 || e.key === 'Enter') composerRef.current?.focus();
        return;
      }
      const k = e.key.toLowerCase();
      if (Date.now() - gPressed.current < 900) {
        gPressed.current = 0;
        if (k === "b" && botsShown) {
          e.preventDefault();
          showBoard();
          return;
        }
        if (k === "t") {
          e.preventDefault();
          showTodos();
          return;
        }
        const t = TABS.find((x) => x.key.toLowerCase() === k);
        if (t) {
          e.preventDefault();
          switchTab(t.id);
        }
        return;
      }
      const act = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      // ⇧1–9 ticks an option or next step of the newest card, ⇧↵ sends the ticked ones together (Chat.tsx usePicks).
      // By key position (e.code). Where ⇧7 types "/" (German and other layouts), "/" opens the search first: option 7 is a click there.
      // ⌥1–9 asks the agent to explain an option or next step of the newest card, without picking it (Chat.tsx ExplainBtn).
      if (e.altKey) {
        if (task) act(() => window.dispatchEvent(new CustomEvent(EXPLAIN, { detail: Number(e.code.slice(5)) - 1 })));
        return;
      }
      if (e.key === "/") act(() => searchRef.current?.focus());
      else if (e.shiftKey && /^Digit[1-9]$/.test(e.code) && task) act(() => window.dispatchEvent(new CustomEvent(PICK_TOGGLE, { detail: Number(e.code.slice(5)) - 1 })));
      else if (e.shiftKey && e.key === "Enter" && task) act(() => window.dispatchEvent(new Event(PICK_SEND)));
      else if (e.key === "T") act(() => window.dispatchEvent(new Event(NEW_TODO)));
      else if (e.key === "A") act(() => setAccounts(true));
      else if (e.key === "Y") act(() => setSettings("usage"));
      else if (e.key === "M") act(() => setConnectors(true));
      else if (e.key === "L" && mp) act(() => setLoginsOpen(true));
      else if (e.key === "D" && server) act(() => setMacOpen(true));
      else if (e.key === "I" && has("iphone", caps)) act(() => setPairOpen(true));
      else if (e.key === "Q") act(() => void openReport({ task: task?.id ?? null }));
      else if (e.key === "H" && waOn) act(() => setSettings("whatsapp"));
      else if (e.key === "S") act(() => openSetupTask());
      else if (e.key === "N" && botsShown) act(() => setHire({}));
      else if (e.key === "G" && botsShown && task?.bot && !botsBoard) act(() => setBotEdit(task.id));
      else if (e.key === "W" && !server) act(toggleAwake);
      else if (e.key === "P" && placesShown) act(() => (task?.incognito ? flash("An incognito task stays in its box on this server.") : task ? !(!isMine(task) && denied(task, "place")) && setPlacesOpen(true) : setSettings("places")));
      else if (e.key === "R" && task) act(() => window.dispatchEvent(new Event("taskdesk:rewind")));
      else if (e.key === "K" && task) act(() => void toggleContext(task));
      else if (e.key === "C" && task) act(() => void compactTask(task));
      else if (e.key === "F" && task?.workflow?.jobs.length && isMine(task)) act(() => runNextNow(task));
      else if (e.key === "Z" && task?.workflow?.jobs.length && isMine(task)) act(() => toggleAllJobs(task));
      // ⇧B closes the browser when open, else opens it.
      else if (e.key === "B" && browserOpen) act(() => setBrowserOpen(null));
      else if (e.key === "B" && has("browser", caps)) act(() => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }));
      // Any other ⇧+letter has no action: it must not fall through to the plain letter (⇧E archiving, ⇧X stopping).
      else if (e.shiftKey && /^[A-Z]$/.test(e.key) && e.key !== "O") return;
      else if (k === "g") gPressed.current = Date.now();
      else if (k === "c") act(() => setCreating(true));
      else if (k === "/") act(() => searchRef.current?.focus());
      else if (k === "j" || e.key === "ArrowDown") act(() => move(1));
      else if (k === "k" || e.key === "ArrowUp") act(() => move(-1));
      else if ((k === "r" || e.key === "Enter") && task) act(openComposer);
      else if (k === "e") act(() => void archive());
      else if (k === "q" && task) act(() => window.dispatchEvent(new Event("taskdesk:ask")));
      else if (k === "z") act(() => void undo());
      else if (e.key === "ArrowRight" && toastRef.current?.next) act(toastNext);
      else if (k === "h" && task && task.status !== "archived")
        act(() => !denied(task, "remind") && setRemind(true));
      else if (e.key === "O" && mp) act(toggleOnlyMine);
      else if (k === "o" && mp && !onlyMine) act(() => setWho((w) => nextWho(w)));
      else if (k === "x" && task?.busy)
        act(() => void stopTask(task));
      else if (k === "t") act(() => void openShell());
      else if (k === "l" && task && !creating) act(() => setLinkPicker(true));
      else if (k === "v" && task && !creating) act(togglePreview);
      else if (e.key === "?") act(() => setHelp(true));
      else if (/^[1-9]$/.test(e.key) && task) act(() => window.dispatchEvent(new CustomEvent(DOCK_KEY, { detail: Number(e.key) }))); // the open card (Dock.tsx)
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    togglePreview,
    toggleAwake,
    updateReady,
    srvCaps,
    placesShown,
    toggleOnlyMine,
    onlyMine,
    server,
    creating,
    help,
    linkPicker,
    accounts,
    connectors,
    placesOpen,
    browserOpen,
    browserDocked,
    browserDockMode,
    palette,
    remind,
    term,
    task,
    events,
    query,
    composing,
    openComposer,
    move,
    switchTab,
    archive,
    undo,
    openShell,
    reply,
    runCommand,
    pickNext,
    setReminder,
    denied,
    mp,
    settings,
    providers,
    folderRules,
    macOpen,
    loginsOpen,
    pairOpen,
    waOn,
    taskModel,
    stopTask,
  ]);

  const accountSwitch = (
        <AccountSwitch
          server={server}
          waiting={limited.length}
          loginExpired={limited.filter((t) => t.limitLogin).length}
          onClose={() => setSettings(null)}
          onTerminal={(id, label) => {
            // Key or sign-in in the terminal; when it ends, the dialog comes back with the new status.
            reopenAccounts.current = true;
            setSettings(null);
            setTerm({ id, label, autoClose: true });
          }}
          onStartTerminal={(label, call) => {
            // The dialog closes at once; the terminal shows "Starting…" until the service has it.
            reopenAccounts.current = true;
            setSettings(null);
            void startTerm(label, call, true);
          }}
          onSwitched={(m) => {
            flash(m);
            void refreshModels();
            loadAccount();
            setTimeout(loadAccount, 4000);
          }}
        />
  );
  const folderConnectors = (
        <Connectors
          server={server && !mp}
          onConnect={mp ? undefined : (e) =>
            api
              .create({ prompt: connectPrompt(e), cwd: "~", model: "" })
              .then((t) => {
                setSettings(null);
                setTasks((l) => (l.some((x) => x.id === t.id) ? l : [t, ...l]));
                setTab("working");
                setSelected(t.id);
              })
              .catch((err) => flash((err as Error).message))
          }
          onTerminal={(id, label) => {
            setConnectors(false);
            setTerm({ id, label, autoClose: true });
          }}
          onClose={() => setSettings(null)}
          onSaved={(m) => {
            flash(m);
          }}
        />
  );
  // Settings (⌘,): the sections in the order of the iPhone's Settings, plus what only the Mac app or the web has.
  const macState = macPage?.side === "server" ? (macPage.paired ? (macPage.online ? "Connected" : "Offline") : "Not set up") : undefined;
  const settingsSections: SettingsSection[] = [
    { id: "general", label: "General", group: "Taskdesk" },
    { id: "behavior", label: "Behavior", group: "Taskdesk" },
    { id: "notifications", label: "Notifications", group: "Taskdesk" },
    { id: "reports", label: "Bug reports", group: "Taskdesk", keys: "⇧Q" },
    { id: "accounts", label: mp ? "Models" : "Accounts and providers", group: "Accounts", keys: "⇧A" },
    ...(placesShown ? [{ id: "places" as const, label: "Places", group: "Accounts", keys: "⇧P" }] : []),
    { id: "usage", label: "Usage", group: "Accounts", keys: "⇧Y" },
    ...(mp
      ? [
          { id: "logins" as const, label: "Connectors", group: "Access", keys: "⇧M", state: brokenLogins ? `${brokenLogins} need you` : undefined, warn: brokenLogins > 0 },
          { id: "folders" as const, label: "Per folder", group: "Access" },
        ]
      : [{ id: "connectors" as const, label: "Connectors per folder", group: "Access", keys: "⇧M" }]),
    ...(server ? [{ id: "passwords" as const, label: "Passwords", group: "Access" }] : []),
    ...(server ? [{ id: "mac" as const, label: "Your computer", group: "Devices", keys: "⇧D", state: macPage?.side === "server" && macPage.pending ? "Wants to connect" : macState, warn: macPage?.side === "server" && !!macPage.pending }] : []),
    ...(has("iphone", caps) ? [{ id: "iphone" as const, label: "Mobile app", group: "Devices", keys: "⇧I" }] : []),
    ...(waOn ? [{ id: "whatsapp" as const, label: "WhatsApp", group: "Devices", keys: "⇧H", state: wa ? waStateText(wa).text : undefined, warn: !!wa?.linked && wa.state !== "connected" && wa.state !== "connecting" }] : []),
    ...(has("browser", caps) ? [{ id: "browser" as const, label: server ? "Server browser" : "Taskdesk Chrome", group: "Devices", keys: "⇧B" }] : []),
  ];
  // Multiplayer has one connector page (as on the iPhone): ⇧M and ⇧L both open it.
  const settingsWant = mp && settings === "connectors" ? "logins" : settings;
  const settingsId = settingsWant && settingsSections.some((s) => s.id === settingsWant) ? settingsWant : "general";
  const closeSettings = () => setSettings(null);
  const settingsPane = (() => {
    switch (settingsId) {
      case "general":
        return (
          <>
            <SetTitle title="General" />
            <SetGroup>
              {!mp && amAdmin() && <NameField onSaved={flash} />}
              {mp && me && (
                <SetRow label="Signed in as">
                  <Avatar person={me.person} size={16} /> {me.name}
                  {me.admin ? " · admin" : ""}
                </SetRow>
              )}
              {!server && <SetSwitch label="Keep the computer awake while tasks work" keys="⇧W" tip={caps.awakeReady ? "No sleep, lid closed too, while a task works" : "No sleep, lid closed too, while a task works. This computer does not allow it yet: SETUP.md, “Keep awake”, has the one-time step"} on={keepAwake} onChange={toggleAwake} />}
              <SetRow label="Version" tip={updateReady ? "It also loads by itself when you step away" : macUpdater() ? (inMacApp ? "This computer updates by itself within 5 minutes of a change" : "The app updates itself; a new version starts with the app") : "Taskdesk loads a new version by itself"}>
                {updateReady ? <span className="badge now">New version ready</span> : updBusy ? <span className="badge now">Updating…</span> : <span className="badge ok">Up to date</span>}
                {(updateReady || macUpdater()) && (
                  <button type="button" className={`btn sm ${updateReady ? "primary" : ""}`} onClick={updateNow} data-tip={updBusy ? "Show the update's progress · ⇧U" : "Update now · ⇧U"}>
                    {updateReady ? "Load it now" : updBusy ? "Show progress" : "Update now"} <kbd>⇧U</kbd>
                  </button>
                )}
              </SetRow>
            </SetGroup>
            {server && srvUpdate && <ServerUpdates s={srvUpdate} onAsk={askSrvUpdate} onNow={updateServerNow} busy={updBusy} />}
            {inElectron && (
              <SetGroup title="Windows">
                <SetRow label="Taskdesk left, Chrome right">
                  <button type="button" className="btn sm" onClick={tileWindows} data-tip="Arrange · ⌥⌘L">
                    Arrange <kbd>⌥⌘L</kbd>
                  </button>
                </SetRow>
                {server && (
                  <SetRow label="Private sessions, only on this computer">
                    <button type="button" className="btn sm" onClick={openPrivate} data-tip="Open · ⌥⌘P">
                      Open <kbd>⌥⌘P</kbd>
                    </button>
                  </SetRow>
                )}
              </SetGroup>
            )}
            <SetGroup title="Help">
              <SetRow label="Keyboard shortcuts">
                <button type="button" className="btn sm" onClick={() => setHelp(true)} data-tip="Show · ?">
                  Show <kbd>?</kbd>
                </button>
              </SetRow>
              <SetRow label="Welcome tour">
                <button type="button" className="btn sm" onClick={() => setTour(true)}>
                  Start
                </button>
              </SetRow>
            </SetGroup>
          </>
        );
      case "behavior":
        return (
          <>
            <SetTitle title="Behavior" />
            <SetGroup>
              {inElectron && chromeAtStartApp()?.setChromeAtStart && <SetSwitch label="Chrome on the right at start" tip="On: Taskdesk opens on the left and Chrome on the right at start; off: Taskdesk takes the whole screen" on={chromeAtStart} onChange={toggleChromeAtStart} />}
              {inElectron && <SetSwitch label="Bring Taskdesk to the front when a task needs you" tip="On a question, Done or an error, and it opens that task; nothing happens while Taskdesk is in front" on={bringToFront} onChange={toggleBringToFront} />}
              <SetSwitch label="Open the next task after Archive or a reminder" tip="After Archive, a merge or a reminder the task in Needs you that waits longest opens; a task that goes on stays open; this device" on={autoNext} onChange={toggleAutoNext} />
              <SetSwitch label="Voice input" tip="The mic and ⌃⌥R (voice messages), hold fn in the desktop app (dictation), the phone's mic; off when you dictate with another tool; all your devices" on={voiceOn} onChange={toggleVoice} />
              <SetSwitch label="Show Bots" tip="Bots: tasks with a job that wake up on their own (docs/bots.md); off hides them for you, your Bots keep waking up" on={showBots} onChange={toggleShowBots} />
              <SetSwitch label="Follow-ups in the same task" tip="Agents start no new task for a follow-up and propose no splits" on={sameTask} onChange={toggleSameTask} />
              {mp && <SetSwitch label="Only my tasks" keys="⇧O" tip="Hides the Mine / Everyone switch; your own setting" on={onlyMine} onChange={toggleOnlyMine} />}
              {server && (
                <SetRow label="Open links in" tip="Where a link on a card or in a message opens; ⌥-click asks again">
                  <LinkWhere />
                </SetRow>
              )}
            </SetGroup>
          </>
        );
      case "reports":
        return (
          <>
            <SetTitle title="Bug reports" />
            <SetGroup>
              <SetRow label="Report a bug or share an idea" tip="Best on GitHub: an agent opens the issue and, when it can, the fix as a pull request. Or send it privately to the Taskdesk team; keys, emails, names and addresses are masked">
                <button type="button" className="btn sm" onClick={() => void openReport({})}>
                  Report a bug <kbd>⇧Q</kbd>
                </button>
              </SetRow>
              <SetRow label="GitHub" tip={`The preferred way: issues and pull requests in ${bugGithub?.repo ?? "linedesk/taskdesk-oss"}, opened by your agents with your GitHub login`}>
                {bugGithub?.login ? (
                  <span className="muted">Signed in as {bugGithub.login}</span>
                ) : (
                  <button type="button" className="btn sm" onClick={() => void startTerm("GitHub: sign in", () => api.githubLogin(), true)}>
                    Sign in to GitHub
                  </button>
                )}
              </SetRow>
              <SetSwitch label="Offer a report when Taskdesk hits an error" tip="A card in the task asks you; nothing is sent without your click; all your devices" on={bugOffers !== false} onChange={() => void toggleBugOffers()} />
            </SetGroup>
            <SetGroup title="Your reports">
              {bugRows === null && <SetRow label="Loading…" />}
              {bugRows?.length === 0 && <SetRow label="None yet" />}
              {bugRows?.map((r) => (
                <SetRow key={r.id} label={`${r.kind === "idea" ? "Idea" : "Bug"} · ${new Date(r.at).toLocaleString()}`} tip={r.text || r.summary || undefined}>
                  {r.status === "github" && r.githubTask ? (
                    <button type="button" className="btn sm ghost" onClick={() => openGithubTask(r.githubTask!)}>
                      {statusText(r.status)}
                    </button>
                  ) : (
                    <span className={r.status === "refused" ? "warn" : "muted"}>{statusText(r.status)}</span>
                  )}
                </SetRow>
              ))}
            </SetGroup>
          </>
        );
      case "notifications":
        return (
          <>
            <SetTitle title="Notifications" />
            <SetGroup>
              {inElectron ? (
                <SetRow label="This desktop app" tip="Tasks that need you show in the list and the Dock">
                  <span className="muted">In the list and the Dock</span>
                </SetRow>
              ) : (
                <BrowserNotify onChange={setNotifyOn} />
              )}
              {caps.push && (
                <SetRow label="Mobile app" tip="Push notifications go to the mobile app; it has its own switch">
                  <span className="muted">Mobile app › Settings › Notifications</span>
                </SetRow>
              )}
            </SetGroup>
          </>
        );
      case "usage":
        return (
          <UsagePage
            onOpenTask={(id) => {
              const t = tasksRef.current.find((x) => x.id === id);
              if (!t) return;
              setSettings(null);
              setTab(viewOf(t));
              setSelected(id);
            }}
          />
        );
      case "accounts":
        return mp ? (
          <ModelsPage
            onClose={closeSettings}
            onSaved={(m) => {
              flash(m);
              loadAccount();
            }}
          />
        ) : (
          accountSwitch
        );
      case "providers":
        // Shared server: the providers are on the Models page now (⇧A); old links land there.
        return mp ? (
          <ModelsPage
            onClose={closeSettings}
            onSaved={(m) => {
              flash(m);
              loadAccount();
            }}
          />
        ) : (
          cloneElement(accountSwitch, { providersOnly: true })
        );
      case "places":
        return <PlacesDialog onClose={closeSettings} onDone={flash} />;
      case "logins":
      case "connectors":
        if (settings === "connectors" && !mp) return folderConnectors;
        return (
          <Logins
            notice={connectorNotice}
            onFolders={() => {
              setConnectorNotice(null);
              setSettings("folders");
            }}
            onClose={() => {
              closeSettings();
              setConnectorNotice(null);
              api.loginsSummary().then((r) => setBrokenLogins(r.broken)).catch(() => {});
            }}
          />
        );
      case "folders":
        return folderConnectors;
      case "passwords":
        return <PasswordsPage flash={flash} onBrowser={() => (closeSettings(), setBrowserOpen({}))} />;
      case "mac":
        return <MacDialog onClose={closeSettings} />;
      case "iphone":
        return (
          <>
            <PairPhone onClose={closeSettings} serverHost={!server && macPage?.side === "mac" ? macPage.agent.server : null} />
            <SetGroup title="Set on the phone" tip="These belong to the phone itself (its fingerprint or face unlock, its push, its screen)">
              {caps.push && <SetRow label="Notifications">Settings › Notifications</SetRow>}
              {(caps.vault || caps.logins) && <SetRow label="Protected accounts and website logins">Settings › Protected</SetRow>}
              {server && <SetRow label="How long a computer approval lasts">Settings › Your computer</SetRow>}
              <SetRow label="Language, next task, links, Quick link">Settings › Behavior</SetRow>
            </SetGroup>
          </>
        );
      case "whatsapp":
        return <WhatsAppPage onChanged={loadWa} flash={flash} />;
      case "browser":
        return server ? (
          <>
            <SetTitle title="Server browser" />
            <SetGroup>
              <SetRow label="Live view" tip="The server's Chrome, where agents sign in and work: watch it, sign in yourself, paste keys">
                <button type="button" className="btn sm primary" onClick={() => (closeSettings(), setBrowserOpen({}))} data-tip="Open the live view · ⇧B">
                  Open <kbd>⇧B</kbd>
                </button>
              </SetRow>
            </SetGroup>
          </>
        ) : (
          <MacBrowserDialog onClose={closeSettings} onDone={flash} />
        );
    }
  })();
  // A page with an address (#/bots/new, #/bots/<id>) takes the main column's place (web/Page.tsx).
  const botEditTask = botEdit ? tasks.find((t) => t.id === botEdit && t.bot) : undefined;
  // The to-dos (web/Todos.tsx): the sidebar's row and the page share these.
  const todoProps = {
    tasks: tasks.filter((t) => (t.openTodos?.length || t.doneTodos?.length) && (!mp || isMine(t))),
    all: tasks,
    onOpen: (t: Task) => {
      const full = tasks.find((x) => x.id === t.id);
      if (!full) return flash("That task is gone.");
      setCreating(false);
      leaveListPage();
      setTab(viewOf(full, Date.now()));
      setSelected(full.id);
      setPhoneChat(true);
    },
    onTick: (t: Task, i: number, done = true) => {
      const card = [...(events[t.id] ?? [])].reverse().find((e) => e.kind === "done");
      const todos = card?.kind === "done" ? card.todos?.map((x, j) => (j === i ? { ...x, done } : x)) : undefined;
      const call = () => api.todo(t.id, i, done);
      return card && todos ? patchNow(t.id, card.id, { todos }, call) : call();
    },
    onError: (m: string) => flash(m),
  };
  // Later and Workflows (web/TaskPages.tsx): a row opens its task, the sidebar's list stays on its view.
  const taskPageProps = {
    now,
    where: (t: Task) => (t.bot ? t.bot.name : t.incognito ? "Incognito" : folderName(t.cwd)),
    owner: (t: Task) => (mp && !isMine(t) ? personName(t.owner) : null),
    onOpen: (t: Task) => {
      setCreating(false);
      leaveListPage();
      setSelected(t.id);
      setPhoneChat(true);
    },
  };
  const pageView = hire ? (
    <HireBot key={hire.start?.id ?? "new"} start={hire.start} companies={companiesOf(myBots)} onClose={() => setHire(null)} onHire={hireBot} onBuild={buildBot} />
  ) : botEditTask ? (
    <BotSettings key={botEditTask.id} task={botEditTask} companies={companiesOf(myBots)} onClose={() => setBotEdit(null)} flash={flash} />
  ) : todosPage && !(phone && phoneTab === "todos") ? (
    <TodosPage {...todoProps} onBack={() => closePage("todos")} />
  ) : laterPage ? (
    <LaterPage {...taskPageProps} tasks={byTab.reminders} onBack={() => closePage("later")} onBackNow={(t) => {
      mutate(t.id, patches.unremind(), () => api.action(t.id, "unremind")).then(() => flash(`Back in Needs you: ${t.title}`), (e) => flash((e as Error).message));
    }} />
  ) : flowsPage ? (
    <WorkflowsPage {...taskPageProps} tasks={flowTasks} onBack={() => closePage("workflows")} />
  ) : null;
  const settingsScreen = (
    <Settings sections={settingsSections} section={settingsId} onSection={setSettings} onClose={closeSettings}>
      {settingsPane}
    </Settings>
  );
  // The To-dos badge of the phone's bottom bar: the open to-dos of my done cards.
  const todoCount = tasks.reduce((n, t) => n + (!mp || isMine(t) ? (t.openTodos?.length ?? 0) : 0), 0);
  // Claude in Chrome never set up (no profile has the extension): nothing to warn about, the line stays away.
  const chromeOdd = extensionAnywhere && (!account?.chrome || !account.chrome.extension || (!!account.code && !!account.chrome.email && account.chrome.email !== account.code.email));
  return (
    <TaskActions.Provider value={taskActions}>
    <div
      className={`${phone ? `phone ${phoneChat || creating || pageView ? "phone-chat" : `phone-list phone-${phoneTab}`} ` : ""}app ${browserDocked ? `with-preview with-browser${panelOn && task && !creating && !pageView ? " with-panel" : ""}` : showPreview ? "with-preview" : panelOn && task && !creating && !pageView ? "with-panel" : ""}`}
    >
      <aside className="side">
        <div className="side-top">
          {privateSide && (
            <span
              className="private-badge"
              data-tip="Private sessions: they run only on this computer. Their chats, files, memory and connectors never reach the server."
            >
              <I.lock />
              Private · this computer only
            </span>
          )}
        </div>
        {phone && (
          <div className="phone-head">
            <h1>{phoneTab === "todos" ? "To-dos" : "Tasks"}</h1>
          </div>
        )}
        {phone && phoneTab === "tasks" && (
          <nav className="phone-seg" aria-label="Views">
            {TABS.filter((t) => t.id !== "workflows" || byTab.workflows.length > 0 || tab === "workflows").map((t) => (
              <button type="button" key={t.id} className={tab === t.id ? "on" : ""} onClick={() => switchTab(t.id)}>
                {t.id === "workflows" ? "Flows" : t.label}
                {t.id !== "archived" && byTab[t.id].length > 0 && <span className="n">{byTab[t.id].length}</span>}
              </button>
            ))}
          </nav>
        )}
        <div className={`side-actions${phone ? "" : " compact"}`}>
          <button
            type="button"
            className={`side-item ${creating ? "sel" : ""}`}
            onClick={() => setCreating(true)}
            data-tip="New task · C"
          >
            <I.plus />
            <span>New task</span>
            <kbd>C</kbd>
          </button>
          <label className={`side-item search ${query ? "on" : ""}`}>
            <I.search />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              spellCheck={false}
            />
            {query ? (
              <button
                type="button"
                className="search-clear"
                aria-label="Clear search"
                data-tip="Clear search · esc"
                onClick={(e) => {
                  e.preventDefault();
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <I.close />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </label>
          {TABS.map((t, i) => {
            // Later and Workflows show only when they hold a task (or are open); G R / G F reach them always.
            const rows = !phone && t.id === "workflows" ? flowTasks : byTab[t.id];
            if (!t.icon || (rows.length === 0 && tab !== t.id && route.page !== VIEW_PAGE[t.id])) return null;
            const Icon = I[t.icon];
            return (
              <button
                type="button"
                key={t.id}
                className={`side-item ${(phone ? tab === t.id : route.page === VIEW_PAGE[t.id]) && !creating ? "sel" : ""}`}
                onClick={() => {
                  setCreating(false);
                  switchTab(t.id);
                }}
                data-tip={`${TAB_NAME[t.id]} · G ${t.key} · ⌘${i + 1}`}
              >
                <Icon />
                <span>{TAB_NAME[t.id]}</span>
                {rows.length > 0 && (
                  <span className="count">{rows.length}</span>
                )}
                {t.id === "workflows" && rows.some(needsYou) && (
                  <span className="count strong" title="Workflows that need you">
                    {rows.filter(needsYou).length}
                  </span>
                )}
              </button>
            );
          })}
          <YourTodos
            {...todoProps}
            mode={phone && phoneTab === "todos" ? "list" : "side"}
            onPage={showTodos}
            sel={todosPage && !creating}
            listen={!todosPage || (phone && phoneTab === "todos")}
          />
        </div>
        {!phone && botsShown && (
          <BotsSide
            bots={myBots}
            selected={selected}
            board={botsBoard && !creating}
            onBoard={showBoard}
            onOpen={openBot}
            onHire={() => setHire({})}
            needMe={(b) => {
              if (!(b.needsYou || b.stuck)) return false;
              const t = tasks.find((x) => x.id === b.id);
              const me = myId();
              return !mp || !t || !me || needsPerson(t, me);
            }}
          />
        )}
        <nav className="seg" aria-label="Views">
          {TABS.map((t, i) =>
            t.icon ? null : (
              <button
                type="button"
                key={t.id}
                className={tab === t.id ? "on" : ""}
                onClick={() => switchTab(t.id)}
                data-tip={`G ${t.key} · ⌘${i + 1}`}
              >
                {TAB_NAME[t.id]}
                {t.id !== "archived" && byTab[t.id].length > 0 && (
                  <span className={`count ${t.id === "input" ? "strong" : ""}`}>
                    {byTab[t.id].length}
                  </span>
                )}
                {t.id === "workflows" && byTab.workflows.some(needsYou) && (
                  <span className="count strong" title="Workflows that need you">
                    {byTab.workflows.filter(needsYou).length}
                  </span>
                )}
              </button>
            ),
          )}
        </nav>
        {(TABS.find((t) => t.id === tab)?.icon || (mp && !onlyMine)) && (
          <div className="list-head">
            <span>{TABS.find((t) => t.id === tab)?.icon ? TAB_NAME[tab] : ""}</span>
            {mp && !onlyMine && (
              <nav className="who" aria-label="Whose tasks">
                {(["mine", "all"] as const).map((w) => (
                  <button
                    type="button"
                    key={w}
                    className={who === w ? "on" : ""}
                    onClick={() => setWho(w)}
                    data-tip={w === "all" ? "Tasks of everyone, also the Bots a teammate works with · O" : "Your tasks and the Bots that ask you · O"}
                  >
                    {w === "all" ? "Everyone" : "Mine"}
                  </button>
                ))}
              </nav>
            )}
          </div>
        )}
        <div className="side-list">
          {!loaded ? (
            <div className="skeleton-rows">
              <div />
              <div />
              <div />
            </div>
          ) : list.length === 0 ? (
            <div className="side-empty">
              {query ? `No task here matches “${query.trim()}”.` : EMPTY[tab][0]}
            </div>
          ) : (
            list.map((t) => {
              const v = viewOf(t, now);
              const run = nextRun(t);
              const theirs = mp && !isMine(t);
              const shown = splitIssueKey(t.title);
              // A Bot's task: its face in a tile instead of in the title, its name in the second line, a tinted row.
              const face = t.bot?.face?.trim();
              const title = face && shown.title.startsWith(face) ? shown.title.slice(face.length).trim() : shown.title;
              return (
                <button
                  type="button"
                  key={t.id}
                  className={`srow ${t.bot ? "bot" : ""} ${t.id === selected && !creating && !botsBoard && !listPage ? "sel" : ""} ${v !== tab ? "moved" : ""}`}
                  onClick={() => {
                    setCreating(false);
                    setBotsBoard(false);
                    leaveListPage();
                    setSelected(t.id);
                    setPhoneChat(true);
                  }}
                >
                  <TaskMark
                    busy={t.busy}
                    pending={t.pending}
                    status={t.status}
                    view={v}
                  />
                  <span className="srow-text">
                    <span className="srow-title">
                      {t.bot && <span className="srow-face" aria-hidden="true">{face || "🤖"}</span>}
                      {title}
                    </span>
                    {/* A working task's second line is what it does right now (the Now line). */}
                    {t.busy && t.now ? null : <span className="srow-meta">
                      {v === "workflows" && needsYou(t) && (
                        <span className="srow-need">Needs you</span>
                      )}
                      {t.approval && (
                        <span className="srow-passkey" title={`Waits for your passkey: ${t.approval}`}>
                          Passkey
                        </span>
                      )}
                      {theirs && <span className="srow-owner">{personName(t.owner)} · </span>}
                      {t.bot ? <span className="srow-botname">{t.bot.name}</span> : t.incognito ? "Incognito" : folderName(t.cwd)}
                      {shown.key && <span className="srow-issue" title={`Linear issue ${shown.key}`}>{shown.key}</span>}
                      {v !== tab && <> · {TAB_NAME[v]}</>}
                      {v === "reminders" && t.remindAt && (
                        <> · back {whenText(t.remindAt)}</>
                      )}
                      {v === "workflows" && run && (
                        <> · next run {whenText(run)}</>
                      )}
                      {t.status === "input" &&
                        t.pending &&
                        t.pending !== "reply" &&
                        !(t.approval && t.pending === "ask") && (
                          <> · {t.pending === "limit" && t.limitLogin ? "Login expired" : PENDING_LABEL[t.pending]}</>
                        )}
                      {t.asking && t.status === "working" && <> · Question</>}
                      {t.busy && (
                        <>
                          {" "}
                          ·{" "}
                          {t.status === "working"
                            ? "working"
                            : t.pending === "ask" || t.pending === "done"
                              ? "still running"
                              : "answering"}
                        </>
                      )}
                    </span>}
                    {t.busy && t.now && (
                      <span className="srow-now" title={t.now.text}>
                        <i className="now-dot" />
                        {t.bot && <span className="srow-botname">{t.bot.name} · </span>}
                        {t.now.text}
                        {t.now.of ? ` · step ${t.now.step} of ${t.now.of}` : ""}
                      </span>
                    )}
                  </span>
                  <span className="srow-time">
                    {theirs && <Avatar person={t.owner} size={16} />}
                    {ago(t.status === "archived" ? archivedTime(t) : t.updatedAt)}
                  </span>
                </button>
              );
            })
          )}
        </div>
        {connected && sys && (
          <SystemLine sys={sys} hosts={sidebarHosts(hosts, macPage)} fixing={fixing} onFix={fixSystem} server={server} fixTask={tasks.find((t) => t.systemFix && t.status !== "archived")} />
        )}
        {behind && (
          <div className="disk-warn behind-warn" role="status" data-tip={behind.tip}>
            <span className="disk-warn-title">{behind.title}</span>
            <span className="disk-warn-meta">{behind.meta}</span>
            {behind.action === "update" && (
              <button type="button" className="disk-warn-fix" onClick={updateServerNow} data-tip="Update now · ⇧U">
                Update
              </button>
            )}
            {behind.action === "copy" && (
              <button
                type="button"
                className="disk-warn-fix"
                onClick={() => void navigator.clipboard.writeText(UPDATE_COMMAND).then(() => flash("Copied: run it once as root on the server"))}
                data-tip={`Copy “${UPDATE_COMMAND}”`}
              >
                Copy
              </button>
            )}
          </div>
        )}
        {showSetup(setupList) && setupList && !setupTaskOpen && (
          <button type="button" className="logins-warn setup-warn" onClick={openSetupTask} data-tip="Open the setup session · ⇧S">
            <span className="team-state" />
            {setupList.agentTask ? "The setup agent is working" : `Set up Taskdesk: ${progress(setupList.items).open} open`}
            <kbd>⇧S</kbd>
          </button>
        )}
        {!appsClosed && (
          <AppsBox
            rows={appsToShow(setupList, !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp)}
            onPair={() => setPairOpen(true)}
            onInstall={installMacApp}
            onClose={() => {
              setAppsClosed(true);
              void api.saveSettings({ appsBoxClosed: true }).catch(() => {});
            }}
          />
        )}
        {server && <SiteLoginRequests />}
        {server && macPage?.side === "server" && macPage.pending && (
          <button type="button" className="logins-warn mac-warn" onClick={() => setMacOpen(true)} data-tip="Your computer · ⇧D">
            <span className="team-state" />
            {macPage.pending.name} wants to connect as your computer
            <kbd>⇧D</kbd>
          </button>
        )}
        {mp && brokenLogins > 0 && (
          <button type="button" className="logins-warn" onClick={() => setLoginsOpen(true)} data-tip="Connectors · ⇧L">
            <span className="team-state" />
            {brokenLogins === 1 ? "A connector needs you" : `${brokenLogins} connectors need you`}
            <kbd>⇧L</kbd>
          </button>
        )}
        <div className="side-foot">
          <button
            type="button"
            className={`acct-foot ${connected ? "" : "bad"}`}
            onClick={() => setAccounts(true)}
            data-tip={`${connected ? "Service on" : "Service offline"} · Accounts and providers · ⇧A`}
          >
            <span className={`svc ${connected ? "ok" : "bad"}`} />
            {connected ? (
              <span className="acct-foot-lines">
                {mp && me && (
                  <span className="acct-foot-email acct-foot-me">
                    <span className="acct-foot-k">You</span>{" "}
                    <Avatar person={me.person} size={14} /> {me.name}
                    {me.admin && <span className="acct-foot-k-admin"> · admin</span>}
                  </span>
                )}
                <span className="acct-foot-email">
                  {(server || chromeOdd) && <><span className="acct-foot-k">Code</span>{" "}</>}
                  {account?.code?.email ?? (server ? "no free account · ⇧A" : "not signed in")}
                </span>
                {!server && chromeOdd && (
                  <span
                    className={`acct-foot-email ${account?.kit && account?.chrome && account.code && account.chrome.email !== account.code.email ? "differs" : ""}`}
                  >
                    <span className="acct-foot-k">Chrome</span>{" "}
                    {account?.chrome
                      ? account.chrome.email || account.chrome.profile
                      : "not found"}
                    {account?.chrome && !account.chrome.extension && (
                      <span className="acct-foot-warn"> · no Claude extension</span>
                    )}
                  </span>
                )}
                {models.use && (
                  <span className="acct-foot-email differs">
                    <span className="acct-foot-k">Tasks</span>{" "}
                    {models.label(models.use)}
                  </span>
                )}
              </span>
            ) : (
              <span className="acct-foot-email">Service offline</span>
            )}
          </button>
          <button
            type="button"
            className="link-btn settings-btn"
            onClick={() => setSettings("general")}
            data-tip="Settings · ⌘,"
            aria-label="Settings"
          >
            <I.gear />
          </button>
          <button
            type="button"
            className="link-btn keys-btn"
            onClick={() => setHelp(true)}
            data-tip="All keys · ?"
            aria-label="All keys"
          >
            <kbd>?</kbd>
          </button>
        </div>
        {phone && (
          <nav className="phone-tabs" aria-label="Places">
            <button type="button" className={phoneTab === "tasks" ? "on" : ""} onClick={() => setPhoneTab("tasks")}>
              <span className="pt-icon">
                <I.tray />
                {byTab.input.length > 0 && <span className="pt-badge">{byTab.input.length}</span>}
              </span>
              Tasks
            </button>
            <button type="button" className={phoneTab === "todos" ? "on" : ""} onClick={() => setPhoneTab("todos")}>
              <span className="pt-icon">
                <I.check />
                {todoCount > 0 && <span className="pt-badge">{todoCount}</span>}
              </span>
              To-dos
            </button>
            <button type="button" className="pt-new" onClick={() => setCreating(true)} aria-label="New task">
              <span><I.plus /></span>
            </button>
            {server ? (
              <button type="button" onClick={() => setBrowserOpen({})}>
                <span className="pt-icon"><I.globe /></span>
                Browser
              </button>
            ) : (
              <span />
            )}
            <button type="button" onClick={() => setSettings("general")}>
              <span className="pt-icon">
                <I.gear />
                {mp && brokenLogins > 0 && <span className="pt-dot" />}
              </span>
              Settings
            </button>
          </nav>
        )}
      </aside>

      <main className="center">
        {pageView ? (
          pageView
        ) : creating ? (
          <>
          {phone && (
            <header className="phone-new-head">
              <button type="button" className="phone-back" onClick={() => { setCreating(false); setCreateError(null); }} aria-label="Back to the tasks">
                <I.back />
                <span>Tasks</span>
              </button>
              <span className="phone-new-title">New task</span>
            </header>
          )}
          <NewSession
            onCancel={() => {
              setCreating(false);
              setCreateError(null);
            }}
            error={createError}
            onStart={startTask}
          />
          </>
        ) : botsBoard && botsShown ? (
          <BotsBoard bots={myBots} now={now} onOpen={openBot} onHire={(t) => setHire({ start: t })} onSettings={(id) => setBotEdit(id)} onAssistant={() => setSettings("whatsapp")} />
        ) : task ? (
          <Chat
            key={task.id}
            task={task}
            events={events[task.id]}
            stream={streams[task.id] ?? ""}
            info={info[task.id] ?? null}
            panelOpen={panel}
            composerRef={composerRef}
            composing={composing || phone}
            onOpenComposer={openComposer}
            onCloseComposer={closeComposer}
            onReply={reply}
            onVoice={replyVoice}
            onCommand={runCommand}
            onFork={(evId) => forkTask(task, evId)}
            onCancelQueued={(evId) => void patchNow(task.id, evId, { hidden: "cancelled" }, () => api.cancelQueued(task.id, evId)).catch((e: Error) => flash(e.message))}
            onArchive={() => void archive()}
            onBack={phone ? () => setPhoneChat(false) : undefined}
            onNext={(i, note) => void pickNext(i, note)}
            onPick={pick}
            onRemind={(until, from) => void setReminder(until, from)}
            onRemindCustom={() => !denied(task, "remind") && setRemind(true)}
            onNextMany={(idx, note) => void pickNextMany(idx, note)}
            onExplain={(cardId, index) => {
              flash("Asked the agent to explain it. The card stays open.");
              void api.explain(task.id, cardId, index).catch((e: Error) => flash(`Not sent: ${e.message}`));
            }}
            onTodo={(i, done) => {
              // The tick shows at once on the last done card (the one the service changes); the call runs behind.
              const card = [...(events[task.id] ?? [])].reverse().find((e) => e.kind === "done");
              const todos = card?.kind === "done" ? card.todos?.map((t, j) => (j === i ? { ...t, done } : t)) : undefined;
              const call = () => api.todo(task.id, i, done);
              void (card && todos ? patchNow(task.id, card.id, { todos }, call) : call()).catch((e: Error) => flash(e.message));
            }
            }
            onShell={openShell}
            onTogglePanel={() => setPanel((p) => !p)}
            closedPreview={closedPreview && !browserDocked ? closedPreview : undefined}
            onReopenPreview={togglePreview}
            onTile={inElectron ? tileWindows : undefined}
            onServerBrowser={server ? () => setBrowserOpen({ url: task && isMine(task) ? openBrowserAsk(task, events) : undefined }) : undefined}
            next={
              nextInput
                ? {
                    keys: nextInput.keys,
                    left: nextInput.left,
                    run: goNextInput,
                  }
                : undefined
            }
            onSwitchAccount={() => setAccounts(true)}
            top={(() => {
              const b = task.bot || task.channel ? bots.find((x) => x.id === task.id) : undefined;
              return b ? <BotTiles b={b} now={now} onSettings={() => (b.channel ? setSettings("whatsapp") : setBotEdit(task.id))} /> : undefined;
            })()}
            parent={(() => {
              const by = task.createdBy;
              const id = by && by.kind !== "person" ? by.taskId : null;
              const p = id ? tasks.find((x) => x.id === id) : undefined;
              return p ? { id: p.id, title: p.title } : undefined;
            })()}
            onOpenTask={(id) => {
              const p = tasks.find((x) => x.id === id);
              if (!p) return false;
              if (!filterTasks([p], who).length) {
                if (onlyMine) return false;
                setWho("all");
              }
              setTab(viewOf(p, Date.now()));
              setSelected(id);
              setPhoneChat(true);
              return true;
            }}
            onOpenClaude={() => {
              if (denied(task, "open-claude") || task.incognito) return;
              void startTerm("Claude Code", () => api.openClaude(task.id));
            }}
          />
        ) : (
          <div className="center-empty">
            <div className="drag-strip" />
            <h2>{EMPTY[tab][0]}</h2>
            <p className="muted">{EMPTY[tab][1]}</p>
            {(tab === "input" || tab === "working") && (
              <button
                type="button"
                className="btn primary"
                onClick={() => setCreating(true)}
              >
                <I.plus /> New task <kbd>C</kbd>
              </button>
            )}
          </div>
        )}
        {term && (
          <TerminalPane
            spec={term}
            onClose={() => {
              setTerm(null);
              if (reopenAccounts.current) {
                reopenAccounts.current = false;
                void refreshModels();
                setAccounts(true);
              }
            }}
          />
        )}
      </main>

      {Object.entries(previews).filter(([, link]) => !link.closed).map(([id, link]) => (
        <ArtifactPane
          key={id}
          hidden={!(showPreview && task?.id === id)}
          preview={link}
          onClose={() => setPreviewFor(id, null)}
          onFail={(failed) => {
            if (failed) deadPreviews.current.add(id);
            else deadPreviews.current.delete(id);
          }}
        />
      ))}
      {/* Server mode: mounted from the start (connected, hidden: parked), so ⇧B shows it at once; closing parks it. */}
      {server && (
        <ServerBrowser
          parked={!browserOpen}
          url={browserOpen?.url}
          openSeq={browserOpen?.seq}
          docked={browserDockMode}
          onDock={dockable ? setBrowserDock : undefined}
          onClose={() => setBrowserOpen(null)}
          taskId={creating ? null : task?.id ?? null}
          manual={!!browserOpen && !!task && !creating && browserManual === task.id}
          taskTitle={(id) => tasks.find((t) => t.id === id)?.title}
        />
      )}
      {/* The details panel also next to the docked browser (chat · panel · browser). */}
      {!showPreview && setupTaskOpen && !creating && !pageView && <SetupRail
          flash={flash}
          onTerminal={(what) => {
            if (what === "github") void startTerm("GitHub: sign in", () => api.githubLogin(), true);
          }}
          onOpenSection={(id) => {
            if (!settingsSections.some((x) => x.id === id) && !(id === "connectors" && mp)) return false;
            setSettings(id as SettingsId);
            return true;
          }}
        />}
      {!showPreview && panel && task && !setupTaskOpen && !creating && !pageView && (
        <Panel
          task={task}
          events={events[task.id]}
          info={info[task.id] ?? null}
          onConnectors={() => setConnectors(true)}
          onPreview={(l) => {
            setBrowserOpen(null);
            setPreviewFor(task.id, l);
          }}
        />
      )}

      {help && <Help server={server} caps={caps} whatsapp={waOn} onClose={() => setHelp(false)} />}
      {report && (
        <BugReport
          open={report}
          onClose={() => setReport(null)}
          onSent={(text) => {
            setReport(null);
            flash(text);
            loadBugReports();
          }}
          onGithub={openGithubTask}
        />
      )}
      {tour && (
        <Onboarding
          firstRun={firstStart.current}
          onFinish={(then) => {
            setTour(false);
            firstStart.current = false;
            if (then === "task") return setCreating(true);
            if (then !== "agent") return;
            // The first start ends in the setup task: the agent sets up the rest, its checklist on the right.
            api
              .setupAgent()
              .then((t) => {
                window.dispatchEvent(new Event(SETUP_ITEMS_EVENT));
                setTab("working");
                setSelected(t.id);
              })
              .catch((e: Error) => flash(`Could not start the setup session: ${e.message}`));
          }}
        />
      )}
      {settings && settingsScreen}
      {browserOpen && !server && (
        <MacBrowserDialog
          onClose={() => setBrowserOpen(null)}
          onDone={(m) => {
            setBrowserOpen(null);
            flash(m);
          }}
        />
      )}
      {placesOpen && (
        <PlacesDialog
          task={task}
          onClose={() => setPlacesOpen(false)}
          onDone={(m) => {
            setPlacesOpen(false);
            flash(m);
          }}
        />
      )}
      {taskModel && task && (
        <TaskModel
          task={task}
          onClose={() => setTaskModel(false)}
          onDone={(m) => {
            setTaskModel(false);
            flash(m);
          }}
        />
      )}
      {palette && (
        <CommandPalette
          commands={commands}
          onRun={runCmd}
          onClose={() => setPalette(false)}
        />
      )}
      {remind && task && (
        <RemindDialog
          title={task.title}
          current={task.remindAt ?? null}
          onPick={(at) => void setReminder(at)}
          onClear={() => void setReminder(null)}
          onClose={() => setRemind(false)}
        />
      )}
      {linkPicker && task && (
        <LinkPicker
          links={taskLinks(events[task.id] ?? [])}
          onClose={() => setLinkPicker(false)}
        />
      )}
      {reconnect && <ReconnectBanner state={reconnect} onRetry={() => retryNowRef.current()} />}
      <StarPrompt />
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && (
            <button type="button" className="toast-undo" onClick={() => { setToast(null); void undo(); }} data-tip="Undo · Z">
              Undo <kbd>Z</kbd>
            </button>
          )}
          {toast.next && (
            <button type="button" className="toast-btn go" onClick={toastNext} data-tip="Next task that needs you · →">
              Next task <kbd>→</kbd>
            </button>
          )}
        </div>
      )}
      {updFeed && !updHidden && !(updateReady && updFeed.phase !== "failed") && (
        <UpdatePanel
          feed={updFeed}
          startedAt={updStarted || Date.now()}
          onClose={() => (ended(updFeed) ? setUpdFeed(null) : setUpdHidden(true))}
          onRetry={() => {
            setUpdFeed(null);
            setTimeout(updateNow, 0);
          }}
        />
      )}
      {updateReady && (
        <button type="button" className="update-banner" role="status" onClick={() => location.reload()} data-tip="Load the new version now · ⇧U">
          <span className="update-dot" />
          <span className="update-text">
            <strong>New version ready</strong>
            <span>{updateIn > 0 ? `Updates in ${updateIn} s when you pause` : "Updates when you stop typing"}</span>
          </span>
          <span className="update-now">
            Update now
            <span className="update-keys" aria-label="Shift U">
              <kbd>⇧</kbd>
              <kbd>U</kbd>
            </span>
          </span>
        </button>
      )}
    </div>
    </TaskActions.Provider>
  );
}

/** The sign-in page of the selected task's newest open browser question (server mode), if any. */
function openBrowserAsk(task: Task | null | undefined, events: Record<string, ChatEvent[]>): string | undefined {
  return openBrowserAskEvent(task, events)?.url;
}

/** The newest open question card of the task that needs the server browser: its id and sign-in page. */
function openBrowserAskEvent(task: Task | null | undefined, events: Record<string, ChatEvent[]>): { id: string; url: string } | null {
  if (!task) return null;
  const ask = [...(events[task.id] ?? [])].reverse().find((ev) => ev.kind === "ask" && !ev.answered && !ev.closed && !ev.hidden);
  return ask?.kind === "ask" && ask.browser ? { id: ask.id, url: ask.browser } : null;
}

/** Bytes as GB: one decimal below 10 GB. */
function gb(bytes: number) {
  const v = bytes / 1024 ** 3;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} GB`;
}

/** The short form for the machine list, where every line must fit the sidebar: "632G". */
function gbShort(bytes: number) {
  return gb(bytes).replace(" GB", "G");
}

/** The hosts under this machine's line: the SSH places, and every paired Mac (server mode) from GET /api/mac,
 *  online or not, each with its own numbers. Without that list (Mac mode, older server) the places' Mac as before. */
function sidebarHosts(places: Place[], mac: MacPage | null): Place[] {
  const macs = mac?.side === "server" ? mac.macs : undefined;
  if (!macs?.length) return places;
  const rows: Place[] = macs.map((m) => {
    const i = m.online ? m.info ?? null : null;
    return {
      id: `mac:${m.id}`,
      name: m.name,
      mac: true,
      default: m.primary,
      tasks: 0,
      status: { ok: m.online, ...(m.online ? {} : { error: "not connected" }), memTotalMb: i?.memTotalMb, memAvailableMb: i?.memAvailableMb, cpus: i?.cpus, cpuPct: i?.cpuPct, diskFree: i?.diskFree, diskTotal: i?.diskTotal, checkedAt: Date.now() },
    };
  });
  return [...places.filter((p) => !p.mac), ...rows];
}

/** One other host (a place over SSH, a paired Mac) in a small line above the sidebar footer. A dot says whether it
 *  is reachable now; red "offline" when it is not. */
function HostLine({ host }: { host: Place }) {
  const s = host.status;
  const mb = 1024 ** 2;
  const memPct = s.memTotalMb ? Math.round((100 * (s.memTotalMb - (s.memAvailableMb ?? 0))) / s.memTotalMb) : null;
  const unreachable = !s.memTotalMb;
  const tip = unreachable
    ? `${host.name}: not reachable${s.error ? ` (${s.error})` : ""}`
    : [
        host.name,
        s.cpuPct != null ? `CPU ${s.cpuPct}%${s.cpus ? ` of ${s.cpus} cores` : ""}` : "",
        `Memory ${gb((s.memTotalMb! - (s.memAvailableMb ?? 0)) * mb)} of ${gb(s.memTotalMb! * mb)} used`,
        s.diskFree != null && s.diskTotal ? `Disk ${gb(s.diskFree)} free of ${gb(s.diskTotal)}` : "",
        `checked ${new Date(s.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <div className="sys-line" data-tip={tip}>
      <span className={`sys-dot ${unreachable ? "off" : "on"}`} aria-label={unreachable ? "offline" : "online"} />
      <span className="sys-host">{host.name}</span>
      {unreachable ? (
        <span className="bad">offline</span>
      ) : (
        <>
          {s.cpuPct != null && <span className={s.cpuPct >= 90 ? "bad" : ""}>CPU {s.cpuPct}%</span>}
          {memPct != null && <span className={memPct >= 80 ? "bad" : ""}>RAM {memPct}%</span>}
          {s.diskFree != null && <span className={s.diskTotal && s.diskFree < Math.min(20 * 1024 ** 3, s.diskTotal * 0.05) ? "bad" : ""}>{gbShort(s.diskFree)} free</span>}
        </>
      )}
    </div>
  );
}

/** This Mac's CPU, memory and disk in one small line above the sidebar footer. When one is near its limit,
 *  a red notice says which, with a button that starts an agent to free it up (⌘K → "Let an agent free up this Mac"). */
/** Settings › General on a server: how this server updates itself, and an admin's switches for it. */
/** "3 tasks working" */
const tasksWorking = (n: number) => `${n} ${n === 1 ? "task" : "tasks"} working`;
/** A time within the next minutes, as 14:32. */
const clockAt = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function ServerUpdates({ s, onAsk, onNow, busy }: { s: ServerUpdate; onAsk: (r: { now?: true; channel?: "stable" | "trunk"; auto?: boolean }, done: string) => void; onNow: () => void; busy: boolean }) {
  if (!s.installed) {
    return (
      <SetGroup title="Server updates">
        <SetRow label="Not set up yet" tip="Once as root sets up the update timer; after that every update goes through Taskdesk">
          <code>{UPDATE_COMMAND}</code>
        </SetRow>
      </SetGroup>
    );
  }
  const state =
    s.pending ? "Starting…"
    : s.state === "updating" ? "Updating…"
    : s.state === "waiting" ? "New version waits"
    : s.state === "failed" ? "Last update failed"
    : s.state === "off" ? "Paused"
    : "Up to date";
  return (
    <SetGroup title="Server updates">
      <SetRow label="This server" tip={s.message}>
        <span className={`badge ${s.state === "failed" ? "warn" : s.state === "updating" || s.pending ? "now" : "ok"}`}>{state}</span>
        {s.running && <code>{s.running.slice(0, 7)}</code>}
        {s.checkedAt && <span className="muted">checked {ago(s.checkedAt)} ago</span>}
      </SetRow>
      {s.state === "waiting" && (
        <SetRow label="Why it waits" tip="The new version restarts the service. It waits for a moment without a working task, at most 10 minutes; the tasks resume after the restart">
          {s.working ? `${tasksWorking(s.working)}: it updates when they are done` : "It updates when no task works"}
          {s.waitUntil ? `, by ${clockAt(s.waitUntil)} at the latest` : ""}
        </SetRow>
      )}
      {s.state === "failed" && s.message && <SetRow label="Why">{s.message}</SetRow>}
      <SetRow
        label="Update now"
        tip={s.state === "waiting" ? "Updates at once instead of waiting: working tasks stop for a moment and resume after the restart" : "Looks for a new version at once and installs it; working tasks resume after a restart"}
      >
        <button type="button" className={`btn sm ${s.state === "waiting" ? "primary" : ""}`} onClick={onNow} data-tip={busy ? "Show the update's progress · ⇧U" : "Update now · ⇧U"}>
          {busy ? "Show progress" : s.state === "waiting" ? "Update now, tasks resume" : "Update now"} <kbd>⇧U</kbd>
        </button>
      </SetRow>
      {s.version?.behind && s.version.behind.commits > 0 && (
        <SetRow label="Newest" tip="Compared with the newest Taskdesk on GitHub for this channel">
          <span className={`badge ${s.version.behind.stale ? "warn" : "ok"}`}>
            {s.version.behind.commits} {s.version.behind.commits === 1 ? "change" : "changes"} behind
          </span>
          <code>{s.version.behind.latest}</code>
        </SetRow>
      )}
      {s.admin ? (
        <>
          <SetSwitch
            label="Update automatically"
            tip="Checks every 5 minutes; a new version that restarts the service waits up to 10 min for a moment without a working task"
            on={s.auto !== false}
            onChange={(on) => onAsk({ auto: on }, on ? "Automatic updates on" : "Automatic updates paused (Update now still works)")}
          />
          <SetRow label="Channel" tip="Stable: the newest release. Trunk: every merged change within minutes">
            {(["stable", "trunk"] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={`btn sm ${s.channel === c ? "primary" : ""}`}
                onClick={() => s.channel !== c && onAsk({ channel: c }, `Channel: ${c}. The server follows it from the next check (never back to an older version)`)}
              >
                {c === "stable" ? "Stable" : "Trunk"}
              </button>
            ))}
          </SetRow>
        </>
      ) : (
        <SetRow label="Updates" tip={s.admins?.length ? `${s.admins.join(", ")} can change the channel and automatic updates` : "An admin of this server can change this"}>
          {s.auto === false ? "Paused" : "Automatic"} · {s.channel ?? "stable"}
          {s.admins?.length ? <span className="muted">· set by {s.admins.join(", ")}</span> : null}
        </SetRow>
      )}
    </SetGroup>
  );
}

function SystemLine({ sys, hosts, fixing, onFix, server = false, fixTask }: { sys: SystemStatus; hosts: Place[]; fixing: boolean; onFix: () => void; server?: boolean; fixTask?: Task }) {
  const diskBad = sys.low || !!sys.saveError;
  const problems = [
    sys.saveError ? "Disk full: cannot save" : sys.low ? "Disk almost full" : "",
    sys.memLow ? "Memory almost full" : "",
    sys.cpuHigh ? "CPU busy for a minute" : "",
  ].filter(Boolean);
  const memPct = sys.memTotal ? Math.round((100 * sys.memUsed) / sys.memTotal) : 0;
  return (
    <>
      {problems.length > 0 && (
        <div
          className="disk-warn"
          role="alert"
          data-tip={
            sys.saveError
              ? `Taskdesk cannot save (${sys.saveError}). It keeps everything in memory and tries again every 10 s. Free up space now.`
              : "Agents get slow or fail when the disk, memory or CPU is full. An agent can find the cause and free it up."
          }
        >
          <span className="disk-warn-title">{problems.join(" · ")}</span>
          <span className="disk-warn-meta">
            {[
              diskBad ? `${gb(sys.free)} free of ${gb(sys.total)}` : "",
              sys.memLow ? `${gb(sys.memUsed)} of ${gb(sys.memTotal)} used` : "",
              sys.cpuHigh ? `CPU ${sys.cpuAvg}% over the last minute` : "",
              fixTask ? (fixTask.status === "working" ? "An agent is on it" : "An agent waits for you") : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {fixTask ? (
            <button type="button" className="disk-warn-fix" onClick={onFix} disabled={fixing} data-tip={`Open the task “${fixTask.title}”`}>
              Open
            </button>
          ) : (
            <button type="button" className="disk-warn-fix" onClick={onFix} disabled={fixing} data-tip="Let an agent find the cause and fix it">
              {fixing ? "Starting…" : "Fix it"}
            </button>
          )}
        </div>
      )}
      <div className={`sys-hosts ${hosts.length ? "multi" : ""}`}>
        <div
          className="sys-line"
          data-tip={`${hosts.length ? (server ? "This server · " : "This computer · ") : ""}CPU ${sys.cpu}% now, ${sys.cpuAvg}% over the last minute · Memory ${gb(sys.memUsed)} of ${gb(sys.memTotal)} used · Disk ${gb(sys.free)} free of ${gb(sys.total)}`}
        >
          {hosts.length > 0 && <span className="sys-dot on" aria-label="online" />}
          {hosts.length > 0 && <span className="sys-host">{server ? "Server" : "Computer"}</span>}
          <span className={sys.cpuHigh ? "bad" : ""}>CPU {sys.cpu}%</span>
          <span className={sys.memLow ? "bad" : ""}>RAM {memPct}%</span>
          <span className={diskBad ? "bad" : ""}>{hosts.length ? `${gbShort(sys.free)} free` : `Disk ${gb(sys.free)} free`}</span>
        </div>
        {hosts.map((h) => (
          <HostLine key={h.id} host={h} />
        ))}
      </div>
    </>
  );
}

/** Lost the service for more than 3 s: what happened, the next try and Retry now (R while it shows is the reply key, so the button has no key of its own; Enter on it works). */
function ReconnectBanner({ state, onRetry }: { state: { since: number; nextAt: number | null; attempt: number }; onRetry: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  if (now - state.since < 3000) return null;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const left = state.nextAt ? Math.max(0, Math.ceil((state.nextAt - now) / 1000)) : 0;
  return (
    <div className={`reconnect ${offline ? "off" : ""}`} role="status" aria-live="polite">
      <span className="reconnect-orb" aria-hidden="true"><i /><i /><b /></span>
      <span className="reconnect-text">
        <strong>{offline ? "You are offline" : "Connection to Taskdesk lost"} · view only</strong>
        <span className="reconnect-sub">
          {offline ? "Reconnects when your network is back" : left > 0 ? `Trying again in ${left} s` : "Connecting…"}
          {state.attempt > 1 ? ` · attempt ${state.attempt}` : ""}
        </span>
      </span>
      <button type="button" className="reconnect-btn" onClick={onRetry} data-tip="Try to connect now">
        Retry now
      </button>
    </div>
  );
}

