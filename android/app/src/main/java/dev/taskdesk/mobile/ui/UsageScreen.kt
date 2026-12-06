package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.UsageText
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.UsageShare
import dev.taskdesk.mobile.api.UsageSummary
import kotlinx.coroutines.delay

/** Settings › Usage › Cost: the web's Usage page, read only (like the iPhone's UsageCostView). The list price of every
 *  model call (how fast the Claude limits fill), what was actually paid (calls paid per use + the Claude subscriptions),
 *  the shares per person, kind, category and model, per day, and the tasks that cost most. Plans are picked on the web. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UsageScreen(api: Api, onOpenTask: (String) -> Unit, onBack: () -> Unit) {
    val p = LocalPalette.current
    var days by rememberSaveable { mutableIntStateOf(7) }
    var s by remember { mutableStateOf<UsageSummary?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(days) {
        while (true) {
            val r = runCatching { api.usage(days) }
            r.onSuccess { s = it; error = null }.onFailure { error = it.message ?: "Could not load the usage." }
            // The server sorts new tasks into categories in the background: look again shortly, like the web.
            if (r.getOrNull()?.classifying != true) break
            delay(5_000)
        }
    }
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text("Usage", fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
            item {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                    listOf(7, 14, 30).forEachIndexed { i, d ->
                        SegmentedButton(selected = d == days, onClick = { days = d }, shape = SegmentedButtonDefaults.itemShape(i, 3)) { Text("$d days") }
                    }
                }
            }
            error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
            val sum = s
            if (sum == null) {
                if (error == null) item { Text("Loading…", color = p.inkFaint, modifier = Modifier.padding(16.dp)) }
            } else usageContent(sum, onOpenTask)
        }
    }
}

private fun LazyListScope.usageContent(s: UsageSummary, onOpenTask: (String) -> Unit) {
    item { Totals(s) }
    group("Per day", "List price of each day" + if (s.scope == "all" && s.people.size > 1) ", split by person." else ".") { Daily(s) }
    if (s.scope == "all" && s.people.size > 1) group("Per person") { Bars(s.people, color = { Color(UsageText.personColor(it)) }) }
    if (s.fees.isNotEmpty()) group("Subscriptions", "${UsageText.subscriptionsNote(s)} List prices from ${s.plans.source}${s.plans.fetched?.let { " (read ${UsageText.ago(it)})" } ?: ""}, spread over the ${s.days} days shown; discounts and vouchers are not included.") {
        s.fees.forEach { FeeRow(it, s) }
    }
    if (s.paid.isNotEmpty()) group("Paid per use", "What the calls paid per use (OpenRouter, an API key, a custom endpoint) cost, per model.") { Bars(s.paid) }
    group("Per kind", "Task turns: your tasks' own sessions. Workflow runs: scheduled runs.") { Bars(s.kinds) }
    group("Per category", if (s.classifying) "Sorting new tasks…" else "A small model sorts each task once.") { Bars(s.categories) }
    group("Per model") { Bars(s.models) }
    group("Why the limits fill fast", "Every call sends the whole context again; above 400k a call costs 2–3× a 100k call.") {
        Line("Opus and Fable", "${UsageText.pct(s.stats.opusShare)} of cost")
        Line("Calls above 400k context", "${UsageText.pct(s.stats.over400kCalls)} of calls · ${UsageText.pct(s.stats.over400k)} of cost")
        Line("Average context per call", UsageText.kTok(s.stats.avgContext))
        Line("Cache hits", UsageText.pct(s.stats.cacheHit))
        Bars(s.stats.contexts.filter { it.calls > 0 }.map { UsageShare(it.label, "${it.label} · ${UsageText.money(it.perCall)}/call", it.cost, if (s.total.cost > 0) it.cost / s.total.cost else 0.0, it.calls) })
    }
    s.stats.parts?.let { parts ->
        group("What the cost pays for", "A long session pays mostly for reading and writing its prompt cache, not for the answers.") {
            Bars(listOf("cacheRead" to "Reading the prompt cache" to parts.cacheRead, "cacheWrite" to "Writing the prompt cache" to parts.cacheWrite, "output" to "The answers" to parts.output, "input" to "New input" to parts.input)
                .map { (k, v) -> UsageShare(k.first, k.second, v, if (s.total.cost > 0) v / s.total.cost else 0.0, 0) })
            s.stats.night?.let { Line("Night work (00:00–07:00)", UsageText.pct(it)) }
        }
    }
    if (s.top.isNotEmpty()) group("Top tasks") { s.top.forEach { t -> TopRow(t, s, if (':' in t.id) null else ({ onOpenTask(t.id) })) } }
    item {
        Text(
            if (s.prices.fetched > 0) "Prices from OpenRouter's model list, updated ${UsageText.ago(s.prices.fetched)}. List prices: discounts and vouchers are not included." else "Built-in Claude prices: the price list was not fetched yet.",
            style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
        )
    }
}

/** A titled block: heading, the rows in one panel, an optional note under it. */
private fun LazyListScope.group(title: String, note: String? = null, content: @Composable () -> Unit) {
    item(key = "g-$title") {
        val p = LocalPalette.current
        Column(Modifier.padding(top = 16.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.padding(start = 20.dp, bottom = 6.dp))
            Column(Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { content() }
            note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 6.dp)) }
        }
    }
}

@Composable
private fun Totals(s: UsageSummary) {
    val p = LocalPalette.current
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row {
            Tile(UsageText.money(s.total.cost), "list price · " + if (s.scope == "all") "everyone" else "your tasks", Modifier.weight(1f))
            Tile(UsageText.money(s.total.paid), "actually paid" + (UsageText.paidNote(s)?.let { " · $it" } ?: ""), Modifier.weight(1f))
        }
        Row {
            Tile(UsageText.count(s.total.calls), "model calls", Modifier.weight(1f))
            val c = s.change
            if (c != null && c.afterHours >= 6) Tile("${UsageText.money(c.beforePerDay)} → ${UsageText.money(c.afterPerDay)}", "a day, before → since 3 Dec", Modifier.weight(1f))
            else Spacer(Modifier.weight(1f))
        }
        Text(
            "List price: what the tokens cost at list price; for Claude accounts it shows how fast the limits fill, not money. Actually paid: the Claude subscriptions spread over these ${s.days} days (${UsageText.money(s.total.subscriptions)}) + calls paid per use (${UsageText.money(s.total.perUse)}).",
            style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
        )
    }
}

@Composable
private fun Tile(value: String, label: String, modifier: Modifier) {
    val p = LocalPalette.current
    Column(modifier.padding(end = 8.dp)) {
        Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1)
        Text(label, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
    }
}

/** Share bars, the longest = the biggest cost (web `Bars`). */
@Composable
private fun Bars(rows: List<UsageShare>, color: ((String) -> Color)? = null) {
    val p = LocalPalette.current
    if (rows.isEmpty()) { Text("Nothing in these days.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint); return }
    val max = rows.maxOf { it.cost }.takeIf { it > 0 } ?: 1.0
    rows.forEach { r ->
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.label, color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(UsageText.pct(r.share), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink, modifier = Modifier.padding(start = 8.dp))
                Text(" · " + UsageText.money(r.cost), style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
            }
            Box(Modifier.fillMaxWidth().height(5.dp).background(p.surfaceStrong, RoundedCornerShape(3.dp))) {
                Box(Modifier.fillMaxWidth((r.cost / max).toFloat().coerceIn(0.01f, 1f)).height(5.dp).background(color?.invoke(r.id) ?: p.ink, RoundedCornerShape(3.dp)))
            }
        }
    }
}

@Composable
private fun Line(label: String, value: String) {
    val p = LocalPalette.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = p.ink, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
    }
}

/** The days as columns, split by person when there are several (web `Daily`). */
@Composable
private fun Daily(s: UsageSummary) {
    val p = LocalPalette.current
    val max = s.daily.maxOfOrNull { it.cost }?.takeIf { it > 0 } ?: 1.0
    val people = s.daily.flatMap { it.byPerson.keys }.distinct().sorted()
    val many = people.size > 1
    Row(Modifier.fillMaxWidth().height(130.dp), horizontalArrangement = Arrangement.spacedBy(if (s.daily.size > 20) 2.dp else 4.dp), verticalAlignment = Alignment.Bottom) {
        s.daily.forEach { d ->
            Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.Bottom) {
                    val parts = if (many) people.reversed().map { it to (d.byPerson[it] ?: 0.0) } else listOf("all" to d.cost)
                    parts.filter { it.second > 0 }.forEach { (who, v) ->
                        Box(Modifier.fillMaxWidth().height((110 * v / max).coerceAtLeast(1.0).dp).background(if (many) Color(UsageText.personColor(who)) else p.ink))
                    }
                }
                Text(d.day.takeLast(2), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1)
            }
        }
    }
    s.daily.maxByOrNull { it.cost }?.takeIf { it.cost > 0 }?.let { Text("Highest: ${UsageText.money(it.cost)} on ${it.day}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
}

@Composable
private fun FeeRow(f: UsageSummary.Fee, s: UsageSummary) {
    val p = LocalPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(f.label, color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(if (f.monthly == null) "–" else UsageText.money(f.inPeriod), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
        }
        Text((f.planName ?: f.plan ?: "Plan unknown") + (f.monthly?.let { " · ${UsageText.money(it)} a month" } ?: ""), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        when (f.source) {
            "manual" -> {
                Text("set by hand · may have changed", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = p.danger,
                    modifier = Modifier.background(p.danger.copy(alpha = 0.1f), RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp))
                val who = f.setBy?.takeIf { it.isNotEmpty() }?.let { id -> " by " + (s.people.firstOrNull { it.id == id }?.label ?: id) } ?: ""
                val on = f.setAt?.let { " on " + java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM).format(java.util.Date(it.toLong())) } ?: ""
                Text("Set by hand$who$on. Anthropic doesn't say which plan this account has, so it may have changed since.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
            "api" -> Text("Anthropic says this account is on this plan.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
    }
}

@Composable
private fun TopRow(t: UsageSummary.Top, s: UsageSummary, onOpen: (() -> Unit)?) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (s.scope == "all" && t.person != null) Box(Modifier.padding(end = 6.dp).size(7.dp).background(Color(UsageText.personColor(t.person)), CircleShape))
            Text(t.title, color = p.ink, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(UsageText.money(t.cost), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = p.ink, modifier = Modifier.padding(start = 8.dp))
        }
        Text(
            "${s.categories.firstOrNull { it.id == t.category }?.label ?: t.category} · ${t.why} · ${UsageText.count(t.calls)} calls · ${UsageText.kTok(t.avgContext)} avg · ${UsageText.pct(t.cacheHit)} cache hits",
            style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
        )
    }
}
