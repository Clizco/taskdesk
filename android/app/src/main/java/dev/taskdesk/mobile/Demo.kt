package dev.taskdesk.mobile

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

private typealias Obj = MutableMap<String, Any?>

/**
 * The demo: "Try the demo" on the pairing screen. A phone listener inside the app with sample tasks, so the app can be
 * tried (and reviewed in the store) without a Taskdesk of one's own. `Api` answers every call of a demo pairing from
 * here; nothing leaves the phone. A reply or a picked next step sets the task to work and, a few seconds later, it
 * comes back with a done card, like an agent would.
 */
object Demo {
    const val HOST = "demo.taskdesk.invalid"
    private const val S = "/home/alice/Source/"
    private const val WORK_MS = 6_000L

    private var state: State? = null

    private class State(now: Long) {
        val tasks = mutableListOf<Obj>()
        val events = mutableMapOf<String, MutableList<Obj>>()
        val todos = mutableListOf<Obj>()
        val groups = listOf<Obj>(mutableMapOf("id" to "g1", "name" to "Home", "color" to "#2f855a"), mutableMapOf("id" to "g2", "name" to "Work", "color" to "#2b6cb0"))
        val me: Obj = mutableMapOf("person" to "demo", "name" to "Alice", "multiplayer" to false, "workingChip" to false, "voice" to false)
        val workUntil = mutableMapOf<String, Long>()
        var bugOffers = true
        val reports = mutableListOf<Obj>()
        var n = 100

        init {
            val day0 = now / 86_400_000 * 86_400_000
            fun at9(d: Int) = day0 + d * 86_400_000L + 8 * 3_600_000L
            fun task(id: String, title: String, dir: String, ago: Long, vararg extra: Pair<String, Any?>) =
                tasks.add(mutableMapOf("id" to id, "title" to title, "cwd" to S + dir, "status" to "input", "busy" to false, "pending" to null, "updatedAt" to now - ago, *extra))
            task("t1", "Upgrade to Postgres 17", "api", 2 * 60_000L, "preview" to "Where should the new database run?", "pending" to "ask", "asking" to true)
            task("t9", "Weekly numbers from the analytics dashboard", "docs", 5 * 60_000L, "preview" to "Sign in to Analytics in the server browser.", "pending" to "ask", "asking" to true)
            task("t2", "Move billing to Stripe Checkout", "web-app", 9 * 60_000L, "preview" to "Checkout runs on Stripe now. 14 tests pass.", "pending" to "done")
            task("t3", "Translate the pricing page", "docs", 21 * 60_000L, "preview" to "Which languages first?", "pending" to "ask", "asking" to true)
            task("t4", "Fix the flaky login test", "web-app", 30_000L, "status" to "working", "busy" to true, "now" to mutableMapOf("text" to "Running the login suite", "step" to 3, "of" to 5))
            task("t5", "Add rate limiting to the public API", "api", 70_000L, "status" to "working", "busy" to true, "now" to mutableMapOf("text" to "Writing the middleware"))
            task("t6", "Nightly dependency check", "infra", 7 * 3_600_000L, "preview" to "No updates needed tonight.", "workflow" to mutableMapOf("jobs" to listOf(mutableMapOf("cron" to "0 3 * * *", "id" to "j1"))))
            task("t7", "Rotate the staging keys", "infra", 3 * 3_600_000L, "preview" to "Staging keys rotated. Production next week.", "pending" to "done", "remindAt" to at9(1))
            task("t8", "Review the onboarding emails", "docs", 26 * 3_600_000L, "preview" to "Five emails drafted, waiting for a read.", "pending" to "done", "remindAt" to at9(3))
            fun user(id: String, text: String): Obj = mutableMapOf("id" to id, "at" to 1, "kind" to "user", "text" to text, "by" to "person", "mode" to "continue")
            fun said(id: String, text: String): Obj = mutableMapOf("id" to id, "at" to 2, "kind" to "assistant", "text" to text)
            fun option(label: String, vararg extra: Pair<String, Any?>): Obj = mutableMapOf("label" to label, *extra)
            events["t1"] = mutableListOf(
                user("a1", "Upgrade the database to Postgres 17 and move it to managed hosting."),
                said("a2", "The upgrade runs cleanly on a copy of production. All 312 migrations pass and the slow report query is 4x faster.\n\nOne decision is left before I switch over."),
                mutableMapOf(
                    "id" to "a3", "at" to 5, "kind" to "ask", "question" to "Where should the new database run?",
                    "context" to "Most of your customers are in Europe. Both regions cost the same.",
                    "options" to listOf(
                        option("EU · Frankfurt (Recommended)", "reply" to "EU", "description" to "Lowest latency for most customers"),
                        option("US · Virginia", "reply" to "US", "description" to "Next to the analytics jobs"),
                        option("Ask me tomorrow", "kind" to "remind", "at" to "tomorrow 9:00"),
                    ),
                    "links" to listOf<Any>(), "commands" to listOf<Any>(),
                ),
            )
            events["t9"] = mutableListOf(
                user("e1", "Pull last week's signups and churn from the analytics dashboard into the weekly report."),
                said("e2", "The dashboard has no API for these numbers, so I'll read them in the server browser. It asks for a sign-in first."),
                mutableMapOf(
                    "id" to "e3", "at" to 4, "kind" to "ask", "question" to "Sign in to Analytics in the server browser?",
                    "context" to "The sign-in page is open. Sign in there once; I'll go on when you're back.",
                    "options" to listOf(option("I'm signed in", "reply" to "Signed in, go on"), option("Skip the dashboard this week")),
                    "browser" to DemoLive.SIGN_IN, "links" to listOf<Any>(), "commands" to listOf<Any>(),
                ),
            )
            events["t2"] = mutableListOf(
                user("c1", "Move billing to Stripe Checkout and remove the old card form."),
                said("c2", "Checkout, the customer portal and the webhooks are wired up. I ran the full payment flow against Stripe test mode."),
                mutableMapOf(
                    "id" to "c3", "at" to 4, "kind" to "done",
                    "summary" to "**Checkout runs on Stripe now.** 14 tests pass, and the old billing page redirects to Checkout.",
                    "links" to listOf<Any>(), "todos" to mutableListOf<Obj>(mutableMapOf("text" to "Turn on live mode in Stripe")),
                    "nextSteps" to listOf(
                        option("Open a pull request", "kind" to "here", "description" to "With the test run and a short migration note"),
                        option("Remove the old billing code", "kind" to "here"),
                        option("Check the first payments", "kind" to "remind", "at" to "+1w"),
                    ),
                ),
            )
            events["t3"] = mutableListOf(
                user("b1", "Translate the pricing page"),
                mutableMapOf("id" to "b2", "at" to 2, "kind" to "ask", "question" to "Which languages first?", "multi" to true,
                    "options" to listOf(option("German"), option("French"), option("Spanish"), option("Japanese")), "links" to listOf<Any>(), "commands" to listOf<Any>()),
            )
            events["t4"] = mutableListOf(user("d1", "The login test fails about once in ten runs. Find out why and fix it."),
                mutableMapOf("id" to "d2", "at" to 2, "kind" to "tool", "name" to "Bash", "summary" to "pnpm test login --repeat 50"))
            events["t5"] = mutableListOf(user("e1", "Add rate limiting to the public API, 100 requests a minute per key."))
            events["t6"] = mutableListOf(said("f1", "No updates needed tonight. All 214 packages are current."))
            events["t7"] = mutableListOf(said("g1", "Staging keys rotated. Production next week."))
            events["t8"] = mutableListOf(said("h1", "Five emails drafted, waiting for a read."))
            todos.add(mutableMapOf("id" to "o1", "text" to "Sign the lease", "at" to now - 5000, "group" to "g1"))
            todos.add(mutableMapOf("id" to "o2", "text" to "Call the bank", "at" to now - 4000))
            todos.add(mutableMapOf("id" to "o3", "text" to "Book flights", "at" to now - 3000, "notes" to "Lisbon in March"))
            for (id in listOf("t4", "t5")) workUntil[id] = now + 20_000
            (tasks.first { it["id"] == "t2" })["openTodos"] = listOf(mutableMapOf("i" to 0, "text" to "Turn on live mode in Stripe"))
        }
    }

    /** Settings › Usage in the demo: a week of one person's made-up usage, one plan set by hand. */
    private fun usage(now: Long): Map<String, Any?> {
        fun share(id: String, label: String, cost: Double, total: Double, calls: Int) = mapOf("id" to id, "label" to label, "cost" to cost, "share" to cost / total, "calls" to calls)
        val days = listOf(31.0, 44.5, 28.2, 52.9, 39.4, 61.3, 47.1)
        val total = days.sum()
        return mapOf(
            "days" to 7, "scope" to "mine",
            "total" to mapOf("cost" to total, "paid" to 46.67, "perUse" to 3.95, "subscriptions" to 42.72, "calls" to 4812),
            "fees" to listOf(mapOf("id" to "claude", "label" to "Claude subscription", "plan" to "max20", "planName" to "Max 20x", "source" to "manual", "setAt" to now - 9 * 86_400_000L, "setBy" to "you", "monthly" to 200, "inPeriod" to 42.72)),
            "plans" to mapOf("fetched" to now - 3 * 3_600_000L, "source" to "claude.com/pricing"),
            "paid" to listOf(share("openrouter/kimi-k2", "Kimi K2 (OpenRouter)", 3.95, 3.95, 212)),
            "prices" to mapOf("fetched" to now - 5 * 3_600_000L),
            "people" to emptyList<Any>(),
            "kinds" to listOf(share("task", "Task turns", 221.4, total, 3120), share("workflow", "Workflow runs", 61.0, total, 1290), share("subagent", "Subagents", 22.0, total, 402)),
            "categories" to listOf(share("coding", "Coding", 172.1, total, 2400), share("ops", "Ops", 70.3, total, 1100), share("research", "Research", 40.0, total, 900), share("assistant", "Assistant", 22.0, total, 412)),
            "models" to listOf(share("claude-opus-5-5", "Opus 5.5", 238.6, total, 2900), share("claude-sonnet-5-5", "Sonnet 5.5", 61.8, total, 1700), share("kimi", "Kimi K2", 3.95, total, 212)),
            "daily" to days.mapIndexed { i, c -> mapOf("day" to java.time.LocalDate.now().minusDays((6 - i).toLong()).toString(), "cost" to c, "paid" to 6.67, "byPerson" to mapOf("you" to c)) },
            "top" to listOf(
                mapOf("id" to "t1", "title" to "Migrate the staging database", "category" to "ops", "cost" to 48.2, "calls" to 610, "avgContext" to 312_000, "cacheHit" to 0.91, "why" to "long session"),
                mapOf("id" to "t2", "title" to "Fix the login redirect", "category" to "coding", "cost" to 31.7, "calls" to 402, "avgContext" to 188_000, "cacheHit" to 0.94, "why" to "many calls"),
                mapOf("id" to "t3", "title" to "Inbox cleanup 3x daily", "category" to "assistant", "cost" to 12.4, "calls" to 260, "avgContext" to 64_000, "cacheHit" to 0.72, "why" to "workflow runs"),
            ),
            "stats" to mapOf("cacheHit" to 0.89, "over400k" to 0.18, "over400kCalls" to 0.07, "opusShare" to 0.78, "avgContext" to 142_000,
                "contexts" to listOf(mapOf("label" to "under 100k", "calls" to 2600, "cost" to 70.0, "perCall" to 0.03), mapOf("label" to "100k–400k", "calls" to 1870, "cost" to 180.0, "perCall" to 0.10), mapOf("label" to "over 400k", "calls" to 342, "cost" to 54.4, "perCall" to 0.16)),
                "parts" to mapOf("input" to 12.0, "output" to 48.0, "cacheRead" to 171.0, "cacheWrite" to 73.4), "night" to 0.12),
            "change" to null, "classifying" to false,
        )
    }

    /** Start the demo again from its sample tasks (each time it is opened). */
    fun reset() { synchronized(this) { state = State(System.currentTimeMillis()) } }

    /** One call of the phone listener, answered here: the JSON text the server would send. */
    fun handle(path: String, method: String, body: String?): String = synchronized(this) {
        val s = state ?: State(System.currentTimeMillis()).also { state = it }
        val now = System.currentTimeMillis()
        finishWork(s, now)
        val url = path.substringBefore('?')
        val p = url.split('/').filter { it.isNotEmpty() }
        if (method == "GET") {
            return when {
                url == "/api/tasks" -> encode(s.tasks)
                url == "/api/me" -> encode(s.me)
                url == "/api/models" -> encode(listOf(model("claude", "claude-opus-5-5", "Opus 5.5"), model("claude", "claude-sonnet-5-5", "Sonnet 5.5")))
                url == "/api/todos" -> encode(mapOf("todos" to s.todos, "groups" to s.groups))
                url == "/api/bots" -> "[]"
                // The server browser: a profile, so the Browser tab shows; the live view itself is DemoLive.
                url == "/api/browser" -> encode(mapOf("enabled" to true, "profiles" to listOf(mapOf("name" to "demo", "state" to "running"))))
                url == "/api/bug-reports" -> encode(mapOf("sending" to false, "offers" to s.bugOffers, "reports" to s.reports, "repo" to "linedesk/taskdesk", "github" to null))
                url == "/api/accounts" -> encode(listOf(mapOf("id" to "a1", "email" to "alice@example.com", "plan" to "Max", "active" to true,
                    "usage" to mapOf("fiveHour" to mapOf("pct" to 42, "resetsAt" to now + 2 * 3_600_000), "sevenDay" to mapOf("pct" to 71, "resetsAt" to now + 3 * 86_400_000)))))
                url == "/api/providers" -> encode(mapOf("providers" to listOf(mapOf("id" to "claude", "kind" to "claude", "name" to "Claude", "ready" to true, "status" to "ok"))))
                url == "/api/usage" -> encode(usage(now))
                url == "/api/folders" -> encode(listOf("api", "web-app", "infra", "docs").mapIndexed { i, d -> mapOf("path" to S + d, "recent" to (i < 2)) })
                url == "/api/places" -> encode(listOf(mapOf("id" to "auto", "name" to "Auto", "default" to true), mapOf("id" to "server", "name" to "This server", "default" to false)))
                p.size == 4 && p[1] == "tasks" && p[3] == "events" -> encode(s.events[p[2]] ?: emptyList<Any>())
                else -> throw dev.taskdesk.mobile.api.ApiException(404, "Not in the demo")
            }
        }
        val b = parse(body)
        when {
            url == "/api/push" || url == "/api/push/remove" -> return OK
            url == "/api/settings/working-chip" -> { s.me["workingChip"] = b["on"] == true; return encode(mapOf("on" to s.me["workingChip"])) }
            url == "/api/settings/voice" -> return encode(mapOf("on" to false))
            // Bug reports: nothing leaves the demo; a sent one shows in the list as kept.
            url == "/api/settings/bug-offers" -> { s.bugOffers = b["on"] == true; return encode(mapOf("on" to s.bugOffers)) }
            url == "/api/bug-reports/preview" -> return encode(mapOf("report" to (b - "screenshot" + mapOf("schema" to "taskdesk.bug-report/1")), "sending" to false))
            // Take it to GitHub: a new task as on a real Taskdesk (the demo's agent posts nothing).
            url == "/api/bug-reports/github" -> {
                val text = (b["text"] as? String).orEmpty()
                val t = githubTask(s, now, text)
                s.reports.add(0, mutableMapOf("id" to "demo-${++s.n}", "at" to now, "kind" to (b["kind"] ?: "bug"), "source" to "manual", "status" to "github", "text" to text.take(140), "githubTask" to t))
                return encode(mapOf("ok" to true, "task" to t))
            }
            url == "/api/bug-reports" -> {
                val id = "demo-${++s.n}"
                s.reports.add(0, mutableMapOf("id" to id, "at" to now, "kind" to (b["kind"] ?: "bug"), "source" to "manual", "status" to "kept", "text" to (b["text"] as? String).orEmpty().take(140)))
                return encode(mapOf("id" to id, "status" to "kept", "error" to null))
            }
            url.startsWith("/api/upload") -> return encode(mapOf("path" to "/home/alice/.taskdesk/uploads/" + (path.substringAfter("name=", "file")), "name" to "file", "size" to 0))
            url.startsWith("/api/voice") || url.startsWith("/api/dictate") -> throw dev.taskdesk.mobile.api.ApiException(400, "Voice is off in the demo.")
            p.getOrNull(1) == "todos" -> {
                val id = p.getOrNull(2)
                when {
                    method == "DELETE" -> s.todos.removeAll { it["id"] == id }
                    id == null -> s.todos.add((mutableMapOf<String, Any?>("id" to "o${++s.n}", "at" to now) + b).toMutableMap())
                    else -> s.todos.firstOrNull { it["id"] == id }?.putAll(b)
                }
                return OK
            }
            url == "/api/tasks" -> {
                val prompt = (b["prompt"] as? String).orEmpty().ifBlank { "New task" }
                val t: Obj = mutableMapOf("id" to "t${++s.n}", "title" to prompt.lineSequence().first().take(48), "cwd" to (b["cwd"] ?: S + "api"),
                    "status" to "working", "busy" to true, "pending" to null, "updatedAt" to now, "now" to mutableMapOf("text" to "Reading the code"))
                s.tasks.add(0, t)
                s.events[t["id"] as String] = mutableListOf(mutableMapOf("id" to "u${s.n}", "at" to now, "kind" to "user", "text" to prompt, "by" to "person", "mode" to "continue"))
                s.workUntil[t["id"] as String] = now + WORK_MS
                return encode(t)
            }
        }
        val t = s.tasks.firstOrNull { it["id"] == p.getOrNull(2) } ?: throw dev.taskdesk.mobile.api.ApiException(404, "No such task")
        val id = t["id"] as String
        val list = s.events.getOrPut(id) { mutableListOf() }
        fun work() { t.putAll(mapOf("busy" to true, "status" to "working", "pending" to null, "asking" to false, "remindAt" to null, "now" to mutableMapOf("text" to "Working on it"))); s.workUntil[id] = now + WORK_MS }
        fun lastDone() = list.lastOrNull { it["kind"] == "done" }
        when (p.getOrNull(3)) {
            "reply" -> {
                // An offer card's "Fix it on GitHub": the card is answered and a new task takes it to GitHub.
                if (b["text"] == "bug-github") {
                    (b["askId"] as? String)?.let { a -> list.firstOrNull { it["id"] == a }?.set("answered", true) }
                    return encode(mapOf("ok" to true, "newTaskId" to githubTask(s, now, "")))
                }
                (b["askId"] as? String)?.let { a -> list.firstOrNull { it["id"] == a }?.set("answered", true) }
                val text = (b["text"] as? String).orEmpty()
                list.add(mutableMapOf("id" to "u${++s.n}", "at" to now, "kind" to "user", "text" to text, "by" to "person", "mode" to (b["mode"] ?: "continue")))
                if (b["mode"] != "wait") work()
            }
            "next" -> {
                val d = lastDone() ?: return OK
                @Suppress("UNCHECKED_CAST") val steps = d["nextSteps"] as List<Obj>
                val picked = (b["indices"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() } ?: listOfNotNull((b["index"] as? Number)?.toInt())
                d["chosen"] = picked.firstOrNull(); if (picked.size > 1) d["chosenMany"] = picked
                val labels = picked.mapNotNull { steps.getOrNull(it)?.get("label") as? String }
                list.add(mutableMapOf("id" to "u${++s.n}", "at" to now, "kind" to "user", "by" to "person", "mode" to "continue",
                    "text" to if (labels.size > 1) "Do all of these:\n" + labels.mapIndexed { i, l -> "${i + 1}. $l" }.joinToString("\n") else labels.firstOrNull().orEmpty()))
                work()
            }
            "todo" -> {
                @Suppress("UNCHECKED_CAST") val todos = lastDone()?.get("todos") as? List<Obj>
                todos?.getOrNull((b["index"] as? Number)?.toInt() ?: -1)?.set("done", b["done"] == true)
            }
            "explain" -> {
                val i = (b["index"] as? Number)?.toInt() ?: 0
                list.add(mutableMapOf("id" to "x${++s.n}", "at" to now, "kind" to "assistant",
                    "text" to "Option ${i + 1}, in more detail: on your own Taskdesk the agent explains its option here, and the card stays open until you pick one."))
            }
            "archive" -> t.putAll(mapOf("status" to "archived", "pending" to null, "busy" to false, "archivedAt" to now))
            "unarchive" -> t.putAll(mapOf("status" to "input", "pending" to "done", "archivedAt" to null))
            "remind" -> t["remindAt"] = (b["until"] as? Number)?.toLong() ?: (now + 86_400_000)
            "unremind" -> t["remindAt"] = null
            "rename" -> t["title"] = b["title"]
            "model" -> { t["provider"] = b["provider"]; t["model"] = b["model"] }
            "stop" -> { t.putAll(mapOf("busy" to false, "status" to "input", "pending" to "stopped", "now" to null)); s.workUntil.remove(id) }
            "resume" -> work()
            "card-command" -> {}
        }
        t["updatedAt"] = now
        return OK
    }

    /** The task "Take it to GitHub" starts; its id. */
    private fun githubTask(s: State, now: Long, text: String): String {
        val id = "t${++s.n}"
        val prompt = "Take this bug report to GitHub: open an issue and, when you can, a pull request with the fix." + if (text.isBlank()) "" else "\n\n$text"
        s.tasks.add(0, mutableMapOf("id" to id, "title" to "Bug report on GitHub", "cwd" to S + "taskdesk", "status" to "working", "busy" to true,
            "pending" to null, "updatedAt" to now, "now" to mutableMapOf("text" to "Searching for the same issue")))
        s.events[id] = mutableListOf(mutableMapOf("id" to "u${++s.n}", "at" to now, "kind" to "user", "text" to prompt, "by" to "person", "mode" to "continue"))
        s.workUntil[id] = now + WORK_MS
        return id
    }

    /** A task whose demo work is over comes back with a done card, as an agent would. */
    private fun finishWork(s: State, now: Long) {
        for ((id, until) in s.workUntil.toMap()) {
            if (until > now) continue
            s.workUntil.remove(id)
            val t = s.tasks.firstOrNull { it["id"] == id } ?: continue
            if (t["busy"] != true) continue
            s.events.getOrPut(id) { mutableListOf() }.add(mutableMapOf(
                "id" to "r${++s.n}", "at" to now, "kind" to "done",
                "summary" to "**Done.** This is the demo, so nothing ran. On your own Taskdesk an agent does the work on your computer or server and reports back here.",
                "links" to listOf<Any>(), "todos" to mutableListOf<Obj>(),
                "nextSteps" to listOf(mutableMapOf("label" to "Open a pull request", "kind" to "here"), mutableMapOf("label" to "Check it again tomorrow", "kind" to "remind", "at" to "tomorrow 9:00")),
            ))
            t.putAll(mapOf("busy" to false, "status" to "input", "pending" to "done", "now" to null, "preview" to "Done.", "updatedAt" to now))
        }
    }

    private const val OK = "{\"ok\":true}"
    private fun model(provider: String, id: String, label: String) = mapOf("provider" to provider, "id" to id, "label" to label)

    private fun parse(body: String?): Map<String, Any?> {
        if (body.isNullOrBlank()) return emptyMap()
        val e = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return emptyMap()
        return e.mapValues { plain(it.value) }
    }

    private fun plain(e: JsonElement): Any? = when (e) {
        is JsonNull -> null
        is JsonPrimitive -> if (e.isString) e.contentOrNull else e.booleanOrNull ?: e.longOrNull ?: e.doubleOrNull
        is JsonArray -> e.map { plain(it) }
        is JsonObject -> e.mapValues { plain(it.value) }
    }

    private fun encode(v: Any?): String = json(v).toString()
    private fun json(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to json(x) })
        is List<*> -> JsonArray(v.map { json(it) })
        else -> JsonPrimitive(v.toString())
    }
}
