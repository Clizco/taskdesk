package dev.taskdesk.mobile.ui

import androidx.compose.foundation.clickable

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BugReports
import dev.taskdesk.mobile.RemindTimes
import dev.taskdesk.mobile.api.BugReportRow
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ProviderUsage

class SettingsActions(
    val autoNext: (Boolean) -> Unit,
    val workingChip: (Boolean) -> Unit,
    val voice: (Boolean) -> Unit,
    val refreshUsage: () -> Unit,
    val unpair: () -> Unit,
    val reportBug: () -> Unit = {},
    val bugOffers: (Boolean) -> Unit = {},
    /** A report taken to GitHub: its task opens. */
    val openTask: (String) -> Unit = {},
    val protected: (() -> Unit)? = null,
    val computer: (() -> Unit)? = null,
    /** Settings › Usage › Cost: the web's Usage page (UsageScreen). */
    val cost: (() -> Unit)? = null,
)

/** Settings: Behavior (every switch of how Taskdesk acts, like the iPhone's Behavior page), Usage, and this phone. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    me: Me?,
    autoNext: Boolean,
    accounts: List<AccountUsage>,
    providers: List<ProviderUsage>,
    server: String,
    offline: Boolean,
    usageRefreshing: Boolean,
    actions: SettingsActions,
    bugReports: BugReportsPage? = null,
) {
    val p = LocalPalette.current
    var unpairing by remember { mutableStateOf(false) }
    val demo = server.contains(dev.taskdesk.mobile.Demo.HOST)
    Scaffold(
        containerColor = p.bg,
        topBar = { TopAppBar(title = { Text("Settings", fontWeight = FontWeight.SemiBold) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg)) },
    ) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { Head("Behavior") }
            item { SwitchRow("Open the next task after a decision", "After Archive or a reminder, the oldest task in Needs you opens at once. This phone only.", autoNext, true, actions.autoNext) }
            item { SwitchRow("Working as its own chip", "Needs you and Working as two lists instead of one Active list.", me?.workingChip == true, me != null && !offline, actions.workingChip) }
            item { SwitchRow("Voice input", "The mic for voice messages and dictation, on every device.", me?.voice != false, me != null && !offline, actions.voice) }
            item { SwitchRow("Offer bug reports on errors", "When a task hits an error, a card offers to send a report to the Taskdesk team.", bugReports?.offers != false, bugReports != null && !offline, actions.bugOffers) }

            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Head("Usage", Modifier.weight(1f))
                    TextButton(onClick = actions.refreshUsage, enabled = !offline && !usageRefreshing, modifier = Modifier.padding(top = 16.dp, end = 8.dp)) { Text(if (usageRefreshing) "Checking…" else "Refresh") }
                }
            }
            actions.cost?.let { c -> item { NavRow("Cost", "Where the usage went: list price, what was actually paid with the Claude subscriptions, per person, kind, category, model and day, and the top tasks.", c) } }
            if (accounts.isEmpty() && providers.isEmpty()) item { Text("Loading…", color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp)) }
            items(accounts, key = { "a-" + (it.id ?: it.email) }) { a -> AccountRow(a) }
            items(providers.filter { it.kind != "claude" }, key = { "p-" + it.id }) { pr -> ProviderRow(pr) }

            item { Head("Bug reports") }
            item { NavRow("Report a bug", "Best as a public issue on GitHub that an agent opens for you, with the fix when it can; or privately to the Taskdesk team. You see what is sent.", actions.reportBug) }
            if (bugReports != null) item { InfoRow("GitHub", BugReports.githubLine(bugReports.github)) }
            if (bugReports?.sending == false) item { Text("Sending is off on your Taskdesk: reports stay there.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp)) }
            items(bugReports?.reports.orEmpty().sortedByDescending { it.at }, key = { "r-" + it.id }) { r -> ReportRow(r, r.githubTask?.takeIf { r.status == "github" }?.let { t -> { actions.openTask(t) } }) }

            if (actions.protected != null || actions.computer != null) item { Head("Access") }
            actions.protected?.let { v -> item { NavRow("Protected", "Protected accounts, website logins and SMS codes: agents get them only with your approval here.", v) } }
            actions.computer?.let { c -> item { NavRow("Your computer", "Run on your computer, and the Computer guard: approve its requests here.", c) } }

            item { Head("This phone") }
            item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                    Text("Paired with", style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
                    Text(if (demo) "The demo (sample tasks, nothing runs)" else server, color = p.ink)
                    if (me?.name != null) Text("Signed in as ${me.name}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                }
            }
            item {
                val ctx = androidx.compose.ui.platform.LocalContext.current
                TextButton(onClick = { openPrivacy(ctx) }, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Privacy policy") }
            }
            item { TextButton(onClick = { if (demo) actions.unpair() else unpairing = true }, modifier = Modifier.padding(horizontal = 4.dp)) { Text(if (demo) "Leave the demo" else "Unpair this phone", color = p.danger) } }
        }
    }
    if (unpairing) AlertDialog(
        onDismissRequest = { unpairing = false },
        title = { Text("Unpair this phone?") },
        text = { Text("The phone forgets its Taskdesk. Pair it again with the link from the web app.") },
        confirmButton = { TextButton(onClick = { unpairing = false; actions.unpair() }) { Text("Unpair", color = p.danger) } },
        dismissButton = { TextButton(onClick = { unpairing = false }) { Text("Cancel") } },
    )
}

@Composable
private fun Head(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp))
}

@Composable
private fun SwitchRow(title: String, sub: String, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = p.ink)
            Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Switch(checked = on, onCheckedChange = onChange, enabled = enabled)
    }
}

@Composable
private fun AccountRow(a: AccountUsage) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(a.title, color = p.ink, modifier = Modifier.weight(1f), maxLines = 1)
            a.plan?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
        }
        limitBadge(a.limitedUntil)?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.danger) }
        a.problem?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.danger) }
        val u = a.usage
        if (u != null) {
            if (u.noFiveHour != true) u.fiveHour?.let { UsageBar("5 hours", it.pct, it.resetsAt) }
            u.sevenDay?.let { UsageBar("Week", it.pct, it.resetsAt) }
        }
    }
    HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
}

@Composable
private fun ProviderRow(pr: ProviderUsage) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(pr.name.ifBlank { pr.id }, color = p.ink, modifier = Modifier.weight(1f), maxLines = 1)
            Text(if (pr.ready) "Ready" else pr.status.ifBlank { "Not set up" }, style = MaterialTheme.typography.labelSmall, color = if (pr.ready) p.inkFaint else p.inkMuted, maxLines = 1)
        }
        limitBadge(pr.limitedUntil)?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = p.danger) }
        pr.usage.orEmpty().groupBy { it.group }.forEach { (group, wins) ->
            if (group.isNotBlank() && pr.usage.orEmpty().map { it.group }.distinct().size > 1) Text(group, style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
            wins.forEach { w -> UsageBar(windowName(w.window), w.pct, w.resetsAt) }
        }
    }
    HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
}

private fun windowName(w: String) = when (w) { "5h" -> "5 hours"; "week" -> "Week"; "day" -> "Day"; "daily" -> "Day"; "weekly" -> "Week"; "monthly" -> "Month"; else -> w }

private fun limitBadge(until: Double?): String? =
    until?.takeIf { it > System.currentTimeMillis() }?.let { "Limited · resets ${RemindTimes.text(it.toLong())}" }

@Composable
private fun UsageBar(label: String, pct: Double, resetsAt: Double?) {
    val p = LocalPalette.current
    val f = (pct / 100).toFloat().coerceIn(0f, 1f)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = p.inkMuted, modifier = Modifier.width(64.dp))
        Box(Modifier.weight(1f).height(6.dp).background(p.surfaceStrong, RoundedCornerShape(3.dp))) {
            Box(Modifier.fillMaxWidth(f).height(6.dp).background(if (pct >= 90) p.danger else p.ink, RoundedCornerShape(3.dp)))
        }
        Text("${pct.toInt()} %", style = MaterialTheme.typography.labelSmall, color = p.inkMuted, modifier = Modifier.padding(start = 8.dp).width(40.dp))
    }
    resetsAt?.takeIf { it > System.currentTimeMillis() }?.let {
        Text("Resets ${RemindTimes.text(it.toLong())}", style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(start = 64.dp))
    }
}

/** One sent report: its words (or the error), when, and its state. */
@Composable
private fun ReportRow(r: BugReportRow, onOpen: (() -> Unit)?) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier).padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(r.text.ifBlank { r.summary.orEmpty() }.ifBlank { if (r.kind == "idea") "Idea" else "Bug" }, color = p.ink, maxLines = 2, modifier = Modifier.weight(1f))
            Text(BugReports.statusLabel(r.status), style = MaterialTheme.typography.labelSmall, color = if (r.status == "refused") p.danger else p.inkFaint, modifier = Modifier.padding(start = 8.dp))
        }
        Text(
            (if (r.kind == "idea") "Idea" else "Bug") + " · " + RemindTimes.text(r.at.toLong()),
            style = MaterialTheme.typography.labelSmall, color = p.inkFaint,
        )
    }
    HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
}

/** A line that only says how something is (no action). */
@Composable
private fun InfoRow(title: String, value: String) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = p.ink, modifier = Modifier.padding(end = 12.dp))
        Text(value, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.End)
    }
}

@Composable
private fun NavRow(title: String, sub: String, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp)) {
        Text(title, color = p.ink)
        Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
    }
}
