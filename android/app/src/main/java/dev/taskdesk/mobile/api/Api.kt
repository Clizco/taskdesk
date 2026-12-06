package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.ErrorLog
import dev.taskdesk.mobile.Pairing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val code: Int, message: String) : Exception(message)

/**
 * The phone listener's calls (server/mobile.ts; the same allowlist as the iPhone app, ios/Taskdesk/API.swift):
 * plain HTTP on the tailnet, the pairing token as a bearer token.
 */
class Api(private val pairing: Pairing) {
    companion object {
        private val client = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
        private val JSON_TYPE = "application/json".toMediaType()
        /** Uploads, recordings, dictation and the usage check take longer than a list. */
        private val slowClient = client.newBuilder().readTimeout(120, TimeUnit.SECONDS).writeTimeout(300, TimeUnit.SECONDS).build()
        val http: OkHttpClient get() = client
        /** The Mac guard pairing waits for the person's click on the computer (up to 5 minutes). */
        private val pairClient = client.newBuilder().readTimeout(340, TimeUnit.SECONDS).build()
    }

    /**
     * A call of the Protected pages (server/mobile.ts vaultRoute, /api/mac): the raw JSON text. `long`: waits for the
     * computer (pairing, a grant it checks).
     */
    suspend fun call(path: String, method: String = "GET", body: Map<String, Any?>? = null, long: Boolean = false): String =
        sendRaw(path, method, body?.let { encode(it).toString().toRequestBody(JSON_TYPE) } ?: if (method == "POST") "{}".toRequestBody(JSON_TYPE) else null, client = if (long) pairClient else null)

    /** The authorized request for a file the agent made or saved (`/media?path=`) or a voice recording (`/media?voice=`). */
    fun mediaRequest(query: String, value: String): Request =
        Request.Builder().url(pairing.baseUrl.toHttpUrl().newBuilder().addPathSegment("media").addQueryParameter(query, value).build())
            .header("Authorization", "Bearer ${pairing.token}").build()

    private suspend fun send(path: String, method: String = "GET", body: Map<String, Any?>? = null): String =
        sendRaw(path, method, body?.let { encode(it).toString().toRequestBody(JSON_TYPE) })

    private suspend fun sendRaw(path: String, method: String, body: okhttp3.RequestBody?, slow: Boolean = false, client: OkHttpClient? = null): String = withContext(Dispatchers.IO) {
        if (pairing.isDemo) {
            val text = body?.takeIf { it.contentType()?.subtype == "json" }?.let { b -> okio.Buffer().also { b.writeTo(it) }.readUtf8() }
            return@withContext dev.taskdesk.mobile.Demo.handle(path, method, text)
        }
        val b = Request.Builder().url(pairing.baseUrl + path).header("Authorization", "Bearer ${pairing.token}").method(method, body)
        try {
            (client ?: if (slow) slowClient else Api.client).newCall(b.build()).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) {
                    val msg = runCatching { json.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
                    ErrorLog.add("$method ${path.substringBefore('?')}: HTTP ${r.code}${msg?.let { " $it" } ?: ""}")
                    throw ApiException(r.code, if (r.code == 401) "The pairing token is wrong. Pair again." else msg ?: "Error ${r.code}")
                }
                text
            }
        } catch (e: IOException) {
            // Not the message: it can name the host.
            ErrorLog.add("$method ${path.substringBefore('?')}: no answer (${e.javaClass.simpleName})")
            throw ApiException(0, "Cannot reach your Taskdesk. Is Tailscale on? (${e.message})")
        }
    }

    suspend fun tasks(): List<TaskItem> = json.decodeFromString(ListSerializer(TaskItem.serializer()), send("/api/tasks"))
    suspend fun events(id: String): List<ChatEvent> = json.decodeFromString(ListSerializer(ChatEvent.serializer()), send("/api/tasks/$id/events"))
    suspend fun me(): Me = json.decodeFromString(Me.serializer(), send("/api/me"))

    suspend fun folders(): List<Folder> = json.decodeFromString(ListSerializer(Folder.serializer()), send("/api/folders"))
    suspend fun places(): List<Place> = json.decodeFromString(ListSerializer(Place.serializer()), send("/api/places"))

    /** A reply: `continue` lets the agent go on (the task goes back to Working). `askId`: the card it answers.
     *  `voice`: a recording from `voice()`; `text` is then only the typed part (may be empty). */
    suspend fun reply(id: String, text: String, mode: String = "continue", askId: String? = null, voice: String? = null, client: Map<String, String>? = null): String =
        send("/api/tasks/$id/reply", "POST", buildMap {
            put("text", text); put("mode", mode); if (askId != null) put("askId", askId); if (voice != null) put("voice", voice)
            // A bug offer's Send report: the phone's versions go into the report.
            if (client != null) put("client", client)
        })

    suspend fun models(): List<Model> = json.decodeFromString(ListSerializer(Model.serializer()), send("/api/models"))
    /** Slow client: the server may ask each provider for its limits first (the iPhone waits 35 s too). */
    suspend fun providers(): List<ProviderUsage> = json.decodeFromString(ProvidersPage.serializer(), sendRaw("/api/providers", "GET", null, slow = true)).providers
    /** `refresh`: the server asks Claude for every account's numbers now instead of showing the last ones (Refresh). */
    suspend fun accounts(refresh: Boolean = false): List<AccountUsage> =
        json.decodeFromString(ListSerializer(AccountUsage.serializer()), sendRaw(if (refresh) "/api/accounts?refresh=1" else "/api/accounts", "GET", null, slow = refresh))
    /** Settings › Usage (read only); slow client: the server may ask Anthropic for each account's plan first. */
    suspend fun usage(days: Int): UsageSummary = json.decodeFromString(UsageSummary.serializer(), sendRaw("/api/usage?days=$days", "GET", null, slow = true))
    suspend fun bots(): List<BotStats> = json.decodeFromString(ListSerializer(BotStats.serializer()), send("/api/bots"))

    suspend fun todos(): TodosPage = json.decodeFromString(TodosPage.serializer(), send("/api/todos"))
    suspend fun addTodo(body: Map<String, Any?>) { send("/api/todos", "POST", body) }
    suspend fun editTodo(id: String, body: Map<String, Any?>) { send("/api/todos/$id", "POST", body) }
    suspend fun deleteTodo(id: String) { send("/api/todos/$id", "DELETE") }
    /** "Let an agent do it": a new task does the to-do and ticks it. `todo`: `id` for an own to-do, `task` + `index`
     *  for one of a done card. `note`: the person's own text along with it. */
    suspend fun todoTask(todo: Map<String, Any?>, note: String? = null): TaskItem =
        json.decodeFromString(TaskItem.serializer(), send("/api/tasks", "POST", buildMap { put("todo", todo); if (!note.isNullOrBlank()) put("prompt", note.trim()) }))

    suspend fun setWorkingChip(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/working-chip", "POST", mapOf("on" to on))).on
    suspend fun setVoice(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/voice", "POST", mapOf("on" to on))).on

    /** Bug reports to the Taskdesk team (docs/bug-reports.md). */
    suspend fun bugReports(): BugReportsPage = json.decodeFromString(BugReportsPage.serializer(), send("/api/bug-reports"))
    /** The report exactly as it would leave, as JSON text (`report` of the answer). */
    suspend fun bugPreview(body: Map<String, Any?>): JsonElement =
        json.parseToJsonElement(sendRaw("/api/bug-reports/preview", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject["report"] ?: JsonObject(emptyMap())
    suspend fun sendBugReport(body: Map<String, Any?>): BugSent =
        json.decodeFromString(BugSent.serializer(), sendRaw("/api/bug-reports", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    /** "Take it to GitHub": a new task opens the issue (and the fix); the answer's new task id. */
    suspend fun bugToGithub(body: Map<String, Any?>): String? =
        dev.taskdesk.mobile.BugReports.newTaskOf(sendRaw("/api/bug-reports/github", "POST", encode(body).toString().toRequestBody(JSON_TYPE), slow = true))
    suspend fun offeredReport(id: String): OfferedReport = json.decodeFromString(OfferedReport.serializer(), send("/api/bug-reports/" + java.net.URLEncoder.encode(id, "UTF-8")))
    suspend fun setBugOffers(on: Boolean): Boolean = json.decodeFromString(Switch.serializer(), send("/api/settings/bug-offers", "POST", mapOf("on" to on))).on

    /** One attachment, saved where the agent can read it; the message then names its `path`. */
    suspend fun upload(bytes: ByteArray, name: String): Upload =
        json.decodeFromString(Upload.serializer(), sendRaw("/api/upload?name=" + java.net.URLEncoder.encode(name, "UTF-8"), "POST", bytes.toRequestBody(OCTET), slow = true))

    /** A voice message (16 kHz mono WAV), transcribed by Taskdesk after it was sent; its id goes with a reply or a new task. */
    suspend fun voice(wav: ByteArray): VoiceUpload =
        json.decodeFromString(VoiceUpload.serializer(), sendRaw("/api/voice?lang=auto", "POST", wav.toRequestBody(WAV), slow = true))

    /** Speech to text for the reply box (dictation). Empty when nothing was said. */
    suspend fun dictate(wav: ByteArray): String {
        val text = try { sendRaw("/api/dictate?lang=auto", "POST", wav.toRequestBody(WAV), slow = true) } catch (e: ApiException) {
            throw if (e.message == "dictation-not-installed") ApiException(e.code, "Dictation is not set up on your Taskdesk.") else e
        }
        return runCatching { json.parseToJsonElement(text).jsonObject["text"]?.jsonPrimitive?.content }.getOrNull().orEmpty().trim()
    }

    /** A task action of the phone listener's allowlist (server/mobile.ts TASK_ACTIONS): next, todo, explain, archive,
     *  unarchive, remind, unremind, stop, resume, rename, card-command. */
    suspend fun action(id: String, name: String, body: Map<String, Any?> = emptyMap()) {
        send("/api/tasks/$id/$name", "POST", body)
    }

    /** `model`: a model of `provider`, or "auto" (Automatic); null: the person's default. `voice`: a recording as the task. */
    suspend fun newTask(prompt: String, cwd: String, place: String?, provider: String? = null, model: String? = null, voice: String? = null): TaskItem =
        json.decodeFromString(TaskItem.serializer(), send("/api/tasks", "POST", buildMap {
            put("prompt", prompt); put("cwd", cwd)
            if (place != null) put("place", place)
            if (provider != null) put("provider", provider)
            if (model != null) put("model", model)
            if (voice != null) put("voice", voice)
        }))

    /** The server browser: is there one with a profile of mine (GET /api/browser; the Browser tab shows only then). */
    suspend fun hasBrowser(): Boolean {
        val o = json.parseToJsonElement(send("/api/browser")).jsonObject
        val on = o["enabled"]?.jsonPrimitive?.content == "true"
        val profiles = (o["profiles"] as? kotlinx.serialization.json.JsonArray)?.size ?: 0
        return on && profiles > 0
    }

    /** A one-time ticket for my server browser's live view (its WebSocket path); `url` opens in a new tab there. */
    suspend fun browserTicket(url: String?): String {
        val o = json.parseToJsonElement(sendRaw("/api/browser/ticket", "POST", encode(buildMap { put("profile", "default"); if (url != null) put("url", url) }).toString().toRequestBody(JSON_TYPE), slow = true)).jsonObject
        return o["path"]?.jsonPrimitive?.content ?: throw ApiException(0, "No live view ticket")
    }

    /** The live view's WebSocket for a ticket path, with the pairing token (the listener checks it like every call). */
    fun liveSocketRequest(path: String): Request {
        // OkHttp's WebSocket takes the http(s) address and upgrades it.
        return Request.Builder().url(pairing.baseUrl + path).header("Authorization", "Bearer ${pairing.token}").build()
    }

    /** The phone's FCM token (server push.ts registerDevice, platform "fcm"). */
    suspend fun registerPush(token: String, name: String, muted: Boolean) {
        send("/api/push", "POST", mapOf("token" to token, "platform" to "fcm", "env" to "production", "name" to name, "muted" to muted))
    }

    suspend fun removePush(token: String) {
        send("/api/push/remove", "POST", mapOf("token" to token))
    }
}

private val OCTET = "application/octet-stream".toMediaType()
private val WAV = "audio/wav".toMediaType()

internal fun encode(v: Any?): JsonElement = when (v) {
    null -> kotlinx.serialization.json.JsonNull
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to encode(x) })
    is List<*> -> kotlinx.serialization.json.JsonArray(v.map { encode(it) })
    is JsonElement -> v
    else -> JsonPrimitive(v.toString())
}
