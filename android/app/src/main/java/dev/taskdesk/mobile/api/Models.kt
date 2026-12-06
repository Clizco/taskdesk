package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.ViewTask
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Unknown fields are ignored: a newer server adds fields without breaking the app (as on the iPhone). */
val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }

/** The parts of a task the phone needs (server/store.ts `Task`, ios `TaskItem`). */
@Serializable
data class TaskItem(
    val id: String,
    val title: String = "",
    val cwd: String = "",
    override val status: String = "input",
    override val busy: Boolean = false,
    override val pending: String? = null,
    override val asking: Boolean? = null,
    override val remindAt: Double? = null,
    val updatedAt: Double = 0.0,
    val viewAt: Double? = null,
    val archivedAt: Double? = null,
    val workflow: Workflow? = null,
    val bot: BotRef? = null,
    val preview: String? = null,
    val incognito: Boolean? = null,
    val now: NowLine? = null,
    val provider: String? = null,
    val model: String? = null,
    val route: Route? = null,
    /** The open to-dos of the newest done card (server Task.openTodos): the To-dos page lists them too. */
    val openTodos: List<OpenTodo>? = null,
    val owner: String? = null,
) : ViewTask {
    @Serializable data class OpenTodo(val i: Int = 0, val text: String = "", val due: String? = null, val group: String? = null, val agentTask: String? = null)
    @Serializable data class Route(val pick: String? = null)
    @Serializable data class Workflow(val jobs: List<Job> = emptyList()) {
        @Serializable data class Job(val cron: String = "", val id: String? = null)
    }
    @Serializable data class BotRef(val name: String? = null)
    @Serializable data class NowLine(val text: String = "", val step: Int? = null, val of: Int? = null)

    override val hasWorkflow: Boolean get() = !workflow?.jobs.isNullOrEmpty()
    override val isBot: Boolean get() = bot != null
    /** The lists sort by it, newest on top: a task keeps its place while it stays in a list. */
    val listTime: Double get() = viewAt ?: updatedAt
    val archivedTime: Double get() = archivedAt ?: updatedAt
    val folderName: String get() = if (incognito == true) "Incognito" else cwd.trimEnd('/').substringAfterLast('/')

    val pendingLabel: String?
        get() = when (pending) {
            "ask" -> "Question"; "done" -> "Done"; "reply" -> "Reply"; "stopped" -> "Stopped"
            "error" -> "Error"; "limit" -> "Usage limit"; else -> null
        }
}

@Serializable data class Option(val label: String = "", val description: String? = null, val reply: String? = null, val kind: String? = null, val at: String? = null) {
    val isRemind: Boolean get() = kind == "remind"
    /** What picking it sends (web dock.ts): its reply, else its label. */
    val replyText: String get() = reply?.takeIf { it.isNotBlank() } ?: label
}
@Serializable data class NextStep(val label: String = "", val description: String? = null, val kind: String = "here", val reply: String? = null, val prompt: String? = null, val at: String? = null) {
    val isRemind: Boolean get() = kind == "remind"
}
@Serializable data class Ref(val id: String = "", val title: String = "")
@Serializable data class Link(val label: String = "", val url: String = "")
@Serializable data class Command(val label: String = "", val command: String = "", val cwd: String? = null, val secret: Boolean? = null, val where: String? = null)
@Serializable data class Todo(val text: String = "", val done: Boolean? = null)
@Serializable data class Approval(val url: String = "", val label: String? = null, val done: Double? = null)
/** "Taskdesk suggests" (merge, split, move, mac, budget, bug, …): any kind parses; the rest of its fields are read only
 *  where the app needs them. `report`: a bug offer's report id (proposal kind "bug"). */
@Serializable data class Proposal(val kind: String = "", val report: kotlinx.serialization.json.JsonElement? = null) {
    val reportId: String? get() = (report as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
}
@Serializable data class InputField(val placeholder: String? = null)
@Serializable data class VoiceMeta(val state: String? = null, val id: String? = null, val seconds: Double? = null)

/** One row of a task's chat (server/store.ts `ChatEvent`; tools come slim from the phone listener). */
@Serializable
data class ChatEvent(
    val id: String,
    val at: Double = 0.0,
    val kind: String = "",
    val text: String? = null,
    val name: String? = null,
    val summary: String? = null,
    val isError: Boolean? = null,
    val question: String? = null,
    val context: String? = null,
    val options: List<Option>? = null,
    val answered: Boolean? = null,
    val closed: String? = null,
    val deciding: Boolean? = null,
    val multi: Boolean? = null,
    val input: InputField? = null,
    val links: List<Link>? = null,
    val commands: List<Command>? = null,
    val browser: String? = null,
    val approval: Approval? = null,
    val proposal: Proposal? = null,
    val nextSteps: List<NextStep>? = null,
    val todos: List<Todo>? = null,
    val chosen: Int? = null,
    val chosenMany: List<Int>? = null,
    val action: String? = null,
    val label: String? = null,
    val command: String? = null,
    val exitCode: Int? = null,
    val queued: Boolean? = null,
    val act: String? = null,
    val ref: Ref? = null,
    val who: String? = null,
    val dir: String? = null,
    /** user rows: who wrote it (person, coordinator, system, orchestrator) and how (continue, wait) */
    val by: String? = null,
    val mode: String? = null,
    val explain: Boolean? = null,
    val asks: Boolean? = null,
    val hidden: String? = null,
    val voice: VoiceMeta? = null,
    /** Images and videos of a card (paths on the Taskdesk machine, read through /media?path=). */
    val media: List<String>? = null,
)

/** A folder for a new task (GET /api/folders). */
@Serializable data class Folder(val path: String = "", val recent: Boolean = false) {
    val name: String get() = path.trimEnd('/').substringAfterLast('/')
}

/** Where an agent runs (GET /api/places): "auto", this server, another machine, the person's Mac. */
@Serializable data class Place(val id: String = "", val name: String = "", val default: Boolean = false)

/** Who the phone acts as (GET /api/me), with the person's own switches the phone may change. */
@Serializable data class Me(
    val person: String? = null,
    val name: String? = null,
    val multiplayer: Boolean = false,
    val workingChip: Boolean = false,
    /** Voice input (the mic); null from an older server: on. */
    val voice: Boolean? = null,
    val caps: Caps? = null,
) {
    @Serializable data class Caps(val bots: Boolean? = null)
}

/** One model of a provider (GET /api/models). */
@Serializable data class Model(val provider: String = "", val id: String = "", val label: String = "")

/** A provider with its state and usage limits (GET /api/providers, read only). */
@Serializable data class ProviderUsage(
    val id: String = "",
    val kind: String = "",
    val name: String = "",
    val ready: Boolean = false,
    val status: String = "",
    val usage: List<Window>? = null,
    val limitedUntil: Double? = null,
) {
    @Serializable data class Window(val group: String = "", val window: String = "", val pct: Double = 0.0, val resetsAt: Double? = null)
}
@Serializable data class ProvidersPage(val providers: List<ProviderUsage> = emptyList())

/** A Claude account and its usage (GET /api/accounts; never a token). */
@Serializable data class AccountUsage(
    val id: String? = null,
    val email: String = "",
    val name: String? = null,
    val plan: String? = null,
    val active: Boolean? = null,
    val expired: Boolean? = null,
    val usage: Usage? = null,
    val limitedUntil: Double? = null,
    val state: String? = null,
    val problem: String? = null,
) {
    @Serializable data class Usage(val fiveHour: Win? = null, val sevenDay: Win? = null, val noFiveHour: Boolean? = null)
    @Serializable data class Win(val pct: Double = 0.0, val resetsAt: Double? = null)
    val title: String get() = name ?: email
}

/** Settings › Usage (GET /api/usage, server/usagelog.ts `UsageSummary`; the web's type in web/api.ts): where the Claude
 *  capacity went and what was paid, read only. Only the fields the page shows. */
@Serializable data class UsageSummary(
    val days: Int = 7,
    val scope: String = "mine",
    val total: Total = Total(),
    val fees: List<Fee> = emptyList(),
    val plans: Plans = Plans(),
    val paid: List<UsageShare> = emptyList(),
    val prices: Prices = Prices(),
    val people: List<UsageShare> = emptyList(),
    val kinds: List<UsageShare> = emptyList(),
    val categories: List<UsageShare> = emptyList(),
    val models: List<UsageShare> = emptyList(),
    val daily: List<Day> = emptyList(),
    val top: List<Top> = emptyList(),
    val stats: Stats = Stats(),
    val change: Change? = null,
    val classifying: Boolean = false,
) {
    @Serializable data class Total(val cost: Double = 0.0, val paid: Double = 0.0, val perUse: Double = 0.0, val subscriptions: Double = 0.0, val calls: Int = 0)
    /** A Claude account's plan: `source` "api" = Anthropic says so, "manual" = picked by hand on the web (may be out of date). */
    @Serializable data class Fee(
        val id: String = "",
        val label: String = "",
        val plan: String? = null,
        val planName: String? = null,
        val source: String? = null,
        val setAt: Double? = null,
        val setBy: String? = null,
        val monthly: Double? = null,
        val inPeriod: Double = 0.0,
    )
    @Serializable data class Plans(val fetched: Double? = null, val error: String? = null, val source: String = "claude.com/pricing")
    @Serializable data class Prices(val fetched: Double = 0.0)
    @Serializable data class Day(val day: String = "", val cost: Double = 0.0, val paid: Double = 0.0, val byPerson: Map<String, Double> = emptyMap())
    @Serializable data class Top(
        val id: String = "",
        val title: String = "",
        val person: String? = null,
        val category: String = "",
        val cost: Double = 0.0,
        val calls: Int = 0,
        val avgContext: Double = 0.0,
        val cacheHit: Double = 0.0,
        val why: String = "",
    )
    @Serializable data class Stats(
        val cacheHit: Double = 0.0,
        val over400k: Double = 0.0,
        val over400kCalls: Double = 0.0,
        val opusShare: Double = 0.0,
        val avgContext: Double = 0.0,
        val contexts: List<Context> = emptyList(),
        val parts: Parts? = null,
        val night: Double? = null,
    ) {
        @Serializable data class Context(val label: String = "", val calls: Int = 0, val cost: Double = 0.0, val perCall: Double = 0.0)
        @Serializable data class Parts(val input: Double = 0.0, val output: Double = 0.0, val cacheRead: Double = 0.0, val cacheWrite: Double = 0.0)
    }
    @Serializable data class Change(val at: Double = 0.0, val beforePerDay: Double = 0.0, val afterPerDay: Double = 0.0, val afterHours: Double = 0.0)
}
@Serializable data class UsageShare(val id: String = "", val label: String = "", val cost: Double = 0.0, val share: Double = 0.0, val calls: Int = 0)

/** The person's own to-dos and groups (GET /api/todos, server/todos.ts). */
@Serializable data class TodoGroup(val id: String = "", val name: String = "", val color: String = "")
@Serializable data class OwnTodo(
    val id: String = "",
    val text: String = "",
    val notes: String? = null,
    val group: String? = null,
    val due: String? = null,
    val done: Boolean? = null,
    val doneAt: Double? = null,
    val taskId: String? = null,
    /** The task an agent does it in ("Let an agent do it"). */
    val agentTask: String? = null,
    val at: Double = 0.0,
)
@Serializable data class TodosPage(val todos: List<OwnTodo> = emptyList(), val groups: List<TodoGroup> = emptyList())

/** One Bot with its stats (GET /api/bots, server bots.ts). */
@Serializable data class BotStats(
    val id: String = "",
    val title: String = "",
    val bot: Info = Info(),
    val spent: Double = 0.0,
    val budget: Double = 0.0,
    val budgetState: String = "ok",
    val shipped: Int = 0,
    val lastWake: Double? = null,
    val nextWake: Double? = null,
    val needsYou: Boolean = false,
    val stuck: Stuck? = null,
    val working: Boolean = false,
    val channel: String? = null,
) {
    @Serializable data class Info(val name: String = "", val face: String = "", val job: String = "", val budget: Double = 0.0, val level: Int = 0, val company: String? = null)
    @Serializable data class Stuck(val why: String = "", val since: Double = 0.0)
}

/** A saved attachment (POST /api/upload) and a saved voice recording (POST /api/voice). */
@Serializable data class Upload(val path: String = "", val name: String = "", val size: Long = 0)
@Serializable data class VoiceUpload(val id: String = "", val seconds: Double = 0.0)
@Serializable data class Switch(val on: Boolean = false)

/** Bug reports to the Taskdesk team (GET /api/bug-reports, routes/reports.ts): the person's sent ones and their switches. */
@Serializable data class BugReportsPage(
    val sending: Boolean = true,
    val offers: Boolean = true,
    val reports: List<BugReportRow> = emptyList(),
    /** Where "Take it to GitHub" opens the issue, e.g. "linedesk/taskdesk". */
    val repo: String? = null,
    /** The person's GitHub login, null when not signed in (the agent then asks). */
    val github: String? = null,
)
@Serializable data class BugReportRow(
    val id: String = "",
    val at: Double = 0.0,
    val kind: String = "bug",
    val source: String = "manual",
    val status: String = "",
    val text: String = "",
    val summary: String? = null,
    val task: String? = null,
    /** status "github": the task that takes it to GitHub. */
    val githubTask: String? = null,
)
/** The answer of POST /api/bug-reports. */
@Serializable data class BugSent(val id: String = "", val status: String = "", val error: String? = null)
/** An offered report (GET /api/bug-reports/<id>): its summary for the sheet. */
@Serializable data class OfferedReport(val id: String = "", val status: String = "", val task: String? = null, val report: Summary? = null) {
    @Serializable data class Summary(val summary: String? = null)
}
