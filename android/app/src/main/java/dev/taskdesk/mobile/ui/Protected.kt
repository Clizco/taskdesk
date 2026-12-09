package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.secure.LoginsKey
import dev.taskdesk.mobile.secure.Signed
import dev.taskdesk.mobile.vault.Approve
import dev.taskdesk.mobile.vault.LoginGrant
import dev.taskdesk.mobile.vault.LoginVaultInfo
import dev.taskdesk.mobile.vault.LoginsPage
import dev.taskdesk.mobile.vault.MacGrant
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.vault.OAuth
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.Pending
import dev.taskdesk.mobile.vault.SmsCode
import dev.taskdesk.mobile.vault.SmsConsent
import dev.taskdesk.mobile.vault.SmsRequest
import dev.taskdesk.mobile.vault.VaultAccount
import dev.taskdesk.mobile.vault.VaultCall
import dev.taskdesk.mobile.vault.VaultGrant
import dev.taskdesk.mobile.vault.VaultMac
import dev.taskdesk.mobile.vault.VaultModel
import dev.taskdesk.mobile.vault.VaultProvider
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private fun clock(ms: Double) = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(ms.toLong()))
private fun left(until: Double?, now: Long): String? {
    until ?: return null
    val s = ((until - now) / 1000).toLong().coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

@Composable
internal fun Head(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp))
}

@Composable
internal fun Foot(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
}

@Composable
internal fun Panel(content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
}

@Composable
internal fun NoteRow(n: Note?) {
    n ?: return
    val p = LocalPalette.current
    Text(n.text, color = if (n.ok) p.live else p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
}

@Composable
private fun Ticker(): Long {
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    return now
}

@Composable
private fun ApproveRow(busy: Boolean, enabled: Boolean = true, label: String = "Approve", onApprove: () -> Unit, onDeny: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Button(onClick = onApprove, enabled = enabled && !busy, modifier = Modifier.weight(1f)) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(label)
        }
        OutlinedButton(onClick = onDeny, enabled = !busy) { Text("Deny", color = LocalPalette.current.danger) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Page(title: String, onBack: () -> Unit, content: LazyListScope.() -> Unit) {
    val p = LocalPalette.current
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(title, fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad -> LazyColumn(Modifier.padding(pad).fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 32.dp), content = content) }
}

/**
 * Settings › Protected (ios VaultView): requests and accesses of protected accounts, SMS codes, website logins, and the
 * accounts themselves. Every Approve asks for the phone's fingerprint, face or screen lock first.
 */
@Composable
fun ProtectedScreen(vm: VaultModel, onConnectors: (() -> Unit)? = null, onBack: () -> Unit) {
    val page by vm.page.collectAsState()
    val note by vm.note.collectAsState()
    val error by vm.error.collectAsState()
    val busy by vm.busy.collectAsState()
    val now = Ticker()
    var adding by remember { mutableStateOf<VaultProvider?>(null) }
    var removing by remember { mutableStateOf<VaultAccount?>(null) }
    var vault by remember { mutableStateOf<String?>(null) }
    val passwords by Passwords.list.collectAsState()
    val p = LocalPalette.current
    LaunchedEffect(Unit) { vm.loadPasswords() }
    vault?.let { s ->
        androidx.activity.compose.BackHandler { vault = null }
        PasswordVaultScreen(vm, s) { vault = null }
        return
    }
    Page("Protected", onBack) {
        item { NoteRow(note) }
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        val pg = page
        if (pg == null) { item { CircularProgressIndicator(Modifier.padding(24.dp)) }; return@Page }
        val open = pg.grants.filter { it.state == "pending" }
        if (open.isNotEmpty()) {
            item { Head("Asks for access") }
            open.forEach { g -> item(key = "cg-" + g.id) { ConnectorRequest(vm, g, pg.name(g.account), busy) } }
        }
        val active = pg.grants.filter { it.state == "active" }
        if (active.isNotEmpty()) {
            item { Head("Account access now") }
            active.forEach { g ->
                item(key = "ca-" + g.id) {
                    Panel {
                        Row { Text(pg.name(g.account), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); if (g.mode == "write") Text("WRITE", color = p.danger, style = MaterialTheme.typography.labelSmall); Spacer(Modifier.size(8.dp)); left(g.until, now)?.let { Text(it, color = p.inkFaint) } }
                        Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                        Calls(g.calls)
                        OutlinedButton(onClick = { vm.end("/api/vault/grants/${g.id}") }) { Text("End now", color = p.danger) }
                    }
                }
            }
        }
        smsSection(vm, pg.sms, busy)
        pg.logins?.let { l -> loginsSection(vm, l, busy, now) }
        passwordsSection(passwords) { vault = it }
        item { Head("Protected accounts") }
        if (pg.accounts.isEmpty()) item { Text("None yet", color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp)) }
        pg.accounts.forEach { a ->
            item(key = "acc-" + a.id) {
                val has = vm.hasSignIn(a) && a.connector != null
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(a.connector ?: a.email, color = if (has) p.ink else p.danger)
                        Text(when {
                            a.connector == null -> "${a.email} · from before connectors: add it again"
                            !vm.hasSignIn(a) -> "${a.email} · sign-in not on this phone: add it again"
                            else -> "${a.email} · ${if (a.write == true) "read and write" else "read only"}"
                        }, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    TextButton(onClick = { removing = a }) { Text("Remove", color = p.danger) }
                }
            }
        }
        pg.providers.forEach { pr ->
            item(key = "add-" + pr.id) {
                TextButton(onClick = { adding = pr }, enabled = busy == null, modifier = Modifier.padding(horizontal = 4.dp)) {
                    if (busy == pr.id) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Add ${pr.name}")
                }
            }
        }
        // No protected sign-in on this server: the way to connect Gmail or Microsoft 365 now, not a dead end.
        if (pg.providers.isEmpty() && onConnectors != null) {
            item(key = "connect") {
                TextButton(onClick = onConnectors, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Connect a service") }
            }
        }
        item {
            Foot(if (pg.providers.isEmpty()) "This server has no sign-in for protected accounts yet. To connect a Google or Microsoft account now: Connect a service (Settings › Connectors), and a task sets it up with you."
            else "Each one is a connector like the others, with all its tools. The sign-in stays on this phone, behind your ${dev.taskdesk.mobile.secure.Auth.NAME}; every task needs your approval here first.")
        }
        val past = pg.grants.filter { it.state != "pending" && it.state != "active" }.take(10)
        if (past.isNotEmpty()) {
            item { Head("Earlier") }
            past.forEach { g ->
                item(key = "cp-" + g.id) {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                        Text("${pg.name(g.account)} · ${when (g.state) { "denied" -> "denied"; "expired" -> "not answered"; else -> if (g.calls.isEmpty()) "ended, nothing used" else "ended · ${g.calls.size} calls" }}")
                        Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 2)
                    }
                }
            }
        }
    }
    adding?.let { pr -> AddAccountDialog(pr, onDismiss = { adding = null }) { write, label -> adding = null; vm.addAccount(pr, write, label) } }
    removing?.let { a ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text("Remove ${a.email}?") },
            text = { Text("The sign-in is deleted from this phone and agents can no longer ask for it. To revoke it at the provider too, remove Taskdesk in the account's app permissions.") },
            confirmButton = { TextButton(onClick = { removing = null; vm.removeAccount(a) }) { Text("Remove", color = p.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text("Cancel") } },
        )
    }
}


@Composable
private fun ConnectorRequest(vm: VaultModel, g: VaultGrant, name: String, busy: String?) {
    val p = LocalPalette.current
    Panel {
        Row { Text(name, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); Text(if (g.mode == "write") "READ AND WRITE" else "read only", color = if (g.mode == "write") p.danger else p.inkFaint, style = MaterialTheme.typography.labelSmall) }
        Text(g.reason)
        Text("${g.taskTitle} · ${g.minutes} min", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        val item = vm.pending().firstOrNull { it.id == "c:" + g.id }
        ApproveRow(busy == "c:" + g.id, onApprove = { item?.let(vm::approve) }, onDeny = { item?.let(vm::deny) })
    }
}

@Composable
private fun Calls(calls: List<VaultCall>) {
    val p = LocalPalette.current
    if (calls.isEmpty()) { Text("No calls yet", style = MaterialTheme.typography.bodySmall, color = p.inkFaint); return }
    calls.takeLast(30).reversed().forEach { c ->
        Row {
            Text(clock(c.at), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(end = 8.dp))
            Text(c.name, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, modifier = Modifier.weight(1f), maxLines = 2)
            Text(c.state, style = MaterialTheme.typography.labelSmall, color = if (c.state == "ok") p.inkFaint else p.danger)
        }
    }
}

@Composable
private fun AddAccountDialog(pr: VaultProvider, onDismiss: () -> Unit, onSignIn: (Boolean, String) -> Unit) {
    var write by remember { mutableStateOf(false) }
    var label by remember { mutableStateOf("") }
    val ok = OAuth.handles(pr.redirectUri)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add ${pr.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) { Text("Allow writing", Modifier.weight(1f)); Switch(write, { write = it }, colors = tdSwitchColors()) }
                Text(if (write) "Tasks can then ask to send mail, edit files or calendars, too. You still approve each task, and you see read and write apart." else "Tasks can only read. You can add it again later with writing.", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(label, { label = it }, singleLine = true, label = { Text("Name (optional)") }, placeholder = { Text("e.g. private") })
                Text("The connector's name is ${pr.id}-<name>; empty: from the address.", style = MaterialTheme.typography.bodySmall)
                if (!ok) Text("This app build cannot take ${pr.name}'s sign-in back. Taskdesk on the server needs its Android setup (docs/android.md, Protected).", color = LocalPalette.current.danger, style = MaterialTheme.typography.bodySmall)
            }
        },
        confirmButton = { TextButton(onClick = { onSignIn(write, label) }, enabled = ok) { Text("Sign in") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

private fun LazyListScope.smsSection(vm: VaultModel, requests: List<SmsRequest>, busy: String?) {
    val open = requests.filter { it.state == "pending" }
    if (open.isNotEmpty()) {
        item { Head("Asks for an SMS code") }
        open.forEach { r -> item(key = "sms-" + r.id) { SmsRow(vm, r, busy) } }
        item { Foot("The code goes to Taskdesk only for this request, once, and is typed into the agent's tab; the agent never sees it.") }
    }
    val past = requests.filter { it.state != "pending" }.take(5)
    if (past.isNotEmpty() || open.isNotEmpty()) {
        item { Head("SMS codes") }
        past.forEach { r ->
            item(key = "smsp-" + r.id) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                    Text("${r.site}: ${when (r.state) { "approved" -> "sent${r.sender?.let { " (SMS from $it)" } ?: ""}, waits to be typed"; "used" -> "sent and typed"; "denied" -> "denied"; else -> "ran out" }}")
                    Text("${r.taskTitle} · ${clock(r.createdAt)}", style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint)
                }
            }
        }
        item { Foot("Agents can ask for a code that comes by SMS (smsTAN, bank TAN, sign-in code). While a request is open here, Android asks you once whether Taskdesk may read the next SMS; then the code is filled in for you. You can always type it.") }
    }
}

@Composable
private fun SmsRow(vm: VaultModel, r: SmsRequest, busy: String?) {
    val kept by SmsConsent.kept.collectAsState()
    var code by remember(r.id) { mutableStateOf("") }
    var auto by remember(r.id) { mutableStateOf(false) }
    LaunchedEffect(kept) {
        if (code.isEmpty()) SmsConsent.newest(SmsConsent.seen(r.id))?.let { code = it.code; auto = true }
    }
    val p = LocalPalette.current
    remember(r.id) { SmsConsent.seen(r.id) }
    Panel {
        Text("Code for ${r.site}", fontWeight = FontWeight.SemiBold)
        Text(r.reason)
        Text("${r.taskTitle}${r.from?.let { " · SMS from $it" } ?: ""}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        OutlinedTextField(code, { code = it; auto = false }, singleLine = true, label = { Text("Code from the SMS") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
        if (auto) SmsConsent.newest(SmsConsent.seen(r.id))?.snippet?.let { Text("From the SMS: “$it”", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
        val item = Pending.Sms(r)
        ApproveRow(busy == item.id, enabled = SmsCode.clean(code).length >= 3, label = "Send", onApprove = { vm.approve(item, code, typed = !auto) }, onDeny = { vm.deny(item) })
    }
}

private fun LazyListScope.loginsSection(vm: VaultModel, page: LoginsPage, busy: String?, now: Long) {
    val open = page.grants.filter { it.state == "pending" }
    if (open.isNotEmpty()) {
        item { Head("Asks for a website login") }
        open.forEach { g -> item(key = "lg-" + g.id) { LoginRequest(vm, g, page, busy) } }
    }
    val active = page.grants.filter { it.state == "active" }
    if (active.isNotEmpty()) {
        item { Head("Website logins now") }
        active.forEach { g ->
            item(key = "la-" + g.id) {
                val p = LocalPalette.current
                Panel {
                    Row { Text(g.sites.joinToString(", "), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); left(g.until, now)?.let { Text(it, color = p.inkFaint) } }
                    Text("${g.taskTitle}: ${g.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    if (g.fills.isEmpty()) Text("Not filled yet", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    g.fills.takeLast(20).reversed().forEach { f -> Text("${clock(f.at)}  ${if (f.kind == "otp") "Code" else "Login"} ${f.item} · ${f.site} · ${f.status}", style = MaterialTheme.typography.labelSmall, color = if (f.status == "ok") p.inkFaint else p.danger) }
                    OutlinedButton(onClick = { vm.end("/api/vault/logins/${g.id}") }) { Text("End now", color = p.danger) }
                }
            }
        }
    }
    item { Head("Website logins") }
    item { LoginsSetup(vm, page, busy) }
}

@Composable
private fun LoginRequest(vm: VaultModel, g: LoginGrant, page: LoginsPage, busy: String?) {
    val p = LocalPalette.current
    val s = g.shown
    val lines = s?.let { if (it.kind == "logins-change") Approve.changeLines(it) else null }
    val cannot = Approve.loginCannotShow(g)
    Panel {
        if (s != null) {
            // Everything from the signed text: what the approval signs is what this shows.
            val sites = s.sites.orEmpty().joinToString(", ")
            Text(if (s.kind == "logins-change") "Change in 1Password" else s.card?.let { "Pay on $sites${if (it.amount.isEmpty()) "" else " · ${it.amount}"}" } ?: sites, fontWeight = FontWeight.SemiBold)
            if (s.kind == "logins-change") lines.orEmpty().forEachIndexed { n, l -> Text(l, style = if (n == 0) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodySmall, color = if (n == 0) p.ink else p.inkMuted) }
            else s.items.orEmpty().forEach { i -> Text("${i.label} · ${i.itemHost ?: i.host} · ${s.vaultName(i.vault)}", style = MaterialTheme.typography.bodySmall) }
            Text(s.reason)
            Text(when {
                s.kind == "logins-change" -> "${s.task} · your computer makes this change"
                s.card != null -> "${s.task} · one payment${if (s.card.submit) ", Taskdesk presses pay" else ""}"
                else -> "${s.task} · ${(s.minutes ?: 120) / 60} h · only these logins"
            }, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        } else if (cannot) {
            Text("Change in 1Password", fontWeight = FontWeight.SemiBold)
            Text("This change cannot be shown as it would be signed. Update Taskdesk on the server, then look again.", color = p.danger, style = MaterialTheme.typography.bodySmall)
        } else {
            Text(if (g.kind == "card") "Pay on ${g.sites.joinToString(", ")}${g.amount?.let { " · $it" } ?: ""}" else g.sites.joinToString(", "), fontWeight = FontWeight.SemiBold)
            g.items.forEach { i -> Text("${if (i.id == null) "Any login for ${i.host}" else i.title} · ${g.vaultNames?.get(i.vault) ?: i.vault}", style = MaterialTheme.typography.bodySmall) }
            Text(g.reason)
            Text(if (g.kind == "card") "${g.taskTitle} · one payment${if (g.submit == true) ", Taskdesk presses pay" else ""}" else "${g.taskTitle} · ${g.minutes / 60} h", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        if (g.opens.isNotEmpty()) Text("Opens the vault token of ${g.opens.joinToString(", ")} for this fetch", style = MaterialTheme.typography.bodySmall, color = p.info)
        val item = Pending.Login(g, page)
        ApproveRow(busy == item.id, enabled = !cannot, onApprove = { vm.approve(item) }, onDeny = { vm.deny(item) })
    }
}

@Composable
private fun LoginsSetup(vm: VaultModel, page: LoginsPage, busy: String?) {
    val p = LocalPalette.current
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<LoginVaultInfo?>(null) }
    val mine = LoginsKey.existing()
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!LoginsKey.supported) Text("Website logins on request need Android 12 or newer on this phone. Free vaults fill without it.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        else if (page.key != null) {
            if (mine != page.key.publicKey) {
                Text("The server's key is not this phone's. On-request vaults only open on the phone that made the key.", color = p.danger, style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { vm.setUpLogins(replace = true) }, enabled = busy == null) { Text("Use this phone (setup again on the computer)") }
            } else Text("This phone's key: ${Crypto.keyCode(mine)}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        } else {
            Button(onClick = { vm.setUpLogins(replace = false) }, enabled = busy == null) { if (busy == "key") CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Set up") }
        }
        if (page.key != null && page.mac == null && page.macToAdd != null) Text("Open Settings › Your computer to let your computer approve too.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        page.vaults.filter { it.manager != "taskdesk" }.forEach { v ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                    Text(v.name)
                    Text("${if (v.tier == "free") "Fills at once" else "Needs your approval here"}${v.items?.let { " · $it logins" } ?: if (page.listTokens?.get(v.slug) != null) " · list not read yet" else ""}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                if (page.paired != true) TextButton(onClick = { removing = v }) { Text("Remove", color = p.danger) }
            }
        }
        if (!page.listTokens.isNullOrEmpty()) TextButton(onClick = vm::syncLists, enabled = busy == null) { if (busy == "lists") CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Read the lists from 1Password") }
        if (page.paired != true && page.key != null && mine == page.key.publicKey) TextButton(onClick = { adding = true }, enabled = busy == null) { Text("Add a vault") }
        HelpText("Agents in the server browser get logins from your password manager (1Password, Bitwarden or KeePassXC) without seeing them. Protected vaults open only with your approval: here with your ${dev.taskdesk.mobile.secure.Auth.NAME}${if (page.paired == true) ", or on your computer" else ""}; one approval covers that task and site for ${page.minutes / 60} hours. ${if (page.paired == true) "Your computer sets the vaults up and gives this phone its own access to them, so it works on its own while the computer is offline." else "Without a computer, add the vaults here with a 1Password service-account token."}")
    }
    if (adding) AddVaultDialog(vm, onDone = { adding = false })
    removing?.let { v ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text("Remove ${v.name}?") },
            text = { Text("Agents can no longer use its logins. The vault and its entries stay in your password manager.") },
            confirmButton = { TextButton(onClick = { removing = null; vm.removeVault(v) }) { Text("Remove", color = p.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text("Cancel") } },
        )
    }
}

/** Adds a vault on this phone (no computer paired): a 1Password service-account token, checked here with the SDK. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddVaultDialog(vm: VaultModel, onDone: () -> Unit) {
    var token by remember { mutableStateOf("") }
    var readOnly by remember { mutableStateOf("") }
    var free by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text("Add a vault") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(token, { token = it; found = null; error = null }, singleLine = true, label = { Text("Service-account token") }, placeholder = { Text("ops_…") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false))
                HelpText("Make one in 1Password (Developer › Service accounts) with access to the vault. It stays sealed to this phone's key; only this phone opens it.", color = LocalPalette.current.ink)
                found?.let { name ->
                    Text("Vault: $name", fontWeight = FontWeight.SemiBold)
                    SingleChoiceSegmentedButtonRow {
                        SegmentedButton(!free, { free = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text("Needs approval") }
                        SegmentedButton(free, { free = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text("Fills at once") }
                    }
                    Text(if (free) "Agents get these logins without asking." else "Each login needs your approval here. The server never sees the token.", style = MaterialTheme.typography.bodySmall)
                    if (free) {
                        OutlinedTextField(readOnly, { readOnly = it }, singleLine = true, label = { Text("Read-only token for the server") }, placeholder = { Text("ops_…") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false))
                        HelpText("A second service account for this vault that can only read: the server keeps it to fill without asking. The token above stays on this phone for changes.", color = LocalPalette.current.ink)
                    }
                }
                error?.let { Text(it, color = LocalPalette.current.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            else if (found == null) TextButton(onClick = {
                busy = true
                scope.launch { try { found = vm.checkToken(token) } catch (e: Exception) { error = e.message } finally { busy = false } }
            }, enabled = token.trim().startsWith("ops_")) { Text("Check") }
            else TextButton(onClick = {
                busy = true
                scope.launch {
                    try { vm.note.value = vm.addVault(found!!, token, free, readOnly); token = ""; readOnly = ""; onDone() } catch (e: Exception) { error = e.message } finally { busy = false }
                }
            }, enabled = !free || readOnly.trim().startsWith("ops_")) { Text("Add") }
        },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

/**
 * Settings › Your computer (ios MacView): the channel to the person's computer, "Run on my computer without asking",
 * and the Computer guard: pairing this phone, how long one approval lasts, the requests and the access now.
 */
@Composable
fun ComputerScreen(vm: VaultModel, onBack: () -> Unit) {
    val page by vm.page.collectAsState()
    val mac by vm.mac.collectAsState()
    val note by vm.note.collectAsState()
    val error by vm.error.collectAsState()
    val busy by vm.busy.collectAsState()
    val code by vm.pairCode.collectAsState()
    val confirm by vm.confirmLogins.collectAsState()
    val window by vm.window.collectAsState()
    val myKey by vm.myGuardKey.collectAsState()
    val now = Ticker()
    val p = LocalPalette.current
    var pickWindow by remember { mutableStateOf(false) }
    Page("Your computer", onBack) {
        item { NoteRow(note) }
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        mac?.pendingList?.takeIf { it.isNotEmpty() }?.let { asking ->
            item { Head("Waits for your OK") }
            asking.forEach { c ->
                item(key = "mp-" + c.id) {
                    Panel {
                        Text("${c.label} waits for your OK to run your tasks. Allow it if it is yours.")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { vm.pairing(c.id, true) }, modifier = Modifier.weight(1f)) { Text("Allow") }
                            OutlinedButton(onClick = { vm.pairing(c.id, false) }) { Text("Refuse", color = p.danger) }
                        }
                    }
                }
            }
        }
        mac?.refused?.takeIf { it.isNotEmpty() }?.let { refused ->
            item { Head("Refused") }
            refused.forEach { c ->
                item(key = "mx-" + c.id) {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(c.label, modifier = Modifier.weight(1f))
                            TextButton(onClick = { vm.pairing(c.id, true) }) { Text("Allow") }
                            TextButton(onClick = { vm.forgetRefused(c.id) }) { Text("Forget") }
                        }
                    }
                }
            }
            item { Foot("A refused computer cannot ask again. Forget lets it ask again.") }
        }
        val g = page?.mac
        if (g != null) {
            val open = if (vm.pairedHere(g)) g.grants.filter { it.state == "pending" } else emptyList()
            if (open.isNotEmpty()) {
                item { Head("Asks for your computer") }
                open.forEach { r ->
                    item(key = "mr-" + r.id) {
                        Panel {
                            Row { Text("Your computer", fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); Text(r.scopeText, color = p.danger, style = MaterialTheme.typography.labelSmall) }
                            Text(r.reason, fontFamily = FontFamily.Monospace)
                            if (window > 0) Text("Opens every kind of access (commands, sessions, tools) for all tasks, not only this one.", color = p.danger, style = MaterialTheme.typography.bodySmall)
                            Text("${r.taskTitle} · ${if (window == 0) "this step only" else "all tasks for ${Signed.windowText(window)}"}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                            val item = Pending.Mac(r)
                            ApproveRow(busy == item.id, onApprove = { vm.approve(item) }, onDeny = { vm.deny(item) })
                        }
                    }
                }
            }
            val active = g.grants.filter { it.state == "active" }
            if (active.isNotEmpty()) {
                item { Head("Computer access now") }
                active.forEach { r -> item(key = "ma-" + r.id) { MacActive(vm, r, now) } }
            }
        }
        item {
            Panel {
                val m = mac
                Text("Computer", style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
                Text(if (m == null) "…" else if (m.paired == null) "Not set up" else "${m.host ?: m.paired.name.ifEmpty { "Computer" }} · ${if (m.online == true) "Connected" else "Offline"}")
                if (m != null && m.paired == null) Text("Connect your computer in Taskdesk on the computer first (⇧D on the web).", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
        }
        mac?.takeIf { it.paired != null }?.let { m ->
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(end = 12.dp)) {
                        Text("Run on my computer without asking")
                        HelpText("On: your agents' commands and moving a task to your computer run at once, without a card. While the computer is offline they wait and run when it is back.")
                    }
                    Switch(m.auto?.on == true, vm::setMacAuto, colors = tdSwitchColors())
                }
            }
            // "I'm closing my computer" (server/closing.ts): only while the computer is connected, as on the iPhone.
            if (m.online == true) item {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(onClick = vm::closing, enabled = busy != "closing") { Text(if (busy == "closing") "Moving tasks…" else "I'm closing my computer") }
                    Text("Every task on your computer finishes its current step, pushes its work to its branch and goes on on the server. No new tasks go there until it connects again.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        }
        if (g != null) {
            val here = g.paired && g.phone != null && g.phone == myKey
            val on = g.on ?: g.paired
            item { Head("Computer guard") }
            item {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Computer guard: ${if (g.id == null) "computer offline" else if (g.connected) (if (on) "On" else "Off") else "${if (on) "On" else "Off"} · computer offline"}", color = if (on) p.live else p.inkMuted)
                    // The phone app is paired with Taskdesk already; this line only says which phone approves the guard's requests.
                    if (g.paired || g.unpairQueued == true) Text("Approvals: ${if (here) "On this phone" else if (g.unpairQueued == true) "Ending (the computer hears it when back)" else "On another phone"}")
                    if (here && on) TextButton(onClick = { pickWindow = true }) { Text("One approval lasts: ${Signed.windows.firstOrNull { it.first == window }?.second ?: "2 hours"}") }
                    if (here) {
                        val c = confirm
                        val toAdd = vm.loginsKeyToAdd
                        if (c != null) {
                            Panel {
                                Text("Did your computer show exactly ${c.second}, and did you click Trust there?")
                                HelpText("Then your computer can approve website logins too: one approval here seals your on-request vaults to the computer's key.")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Button(onClick = { vm.confirmPairing(true) }, modifier = Modifier.weight(1f)) { Text("Yes, the same code") }
                                    OutlinedButton(onClick = { vm.confirmPairing(false) }) { Text("No", color = p.danger) }
                                }
                            }
                        } else if (toAdd != null && g.loginsMac != toAdd && page?.logins?.macToAdd != null) {
                            Button(onClick = { vm.addMacLoginsLater(toAdd) }, enabled = busy == null) { Text("Approve website logins on the computer too") }
                        } else if (g.loginsMac == null && g.pair2 == true && page?.logins != null) {
                            Button(onClick = vm::pair, enabled = busy == null && g.connected) { Text("Confirm again for website logins on the computer") }
                        }
                        if (on) OutlinedButton(onClick = { vm.unpair(g, keep = false) }, enabled = busy == null && g.connected) { Text("Turn Computer guard off", color = p.danger) }
                    } else {
                        Button(onClick = vm::pair, enabled = busy == null && g.connected, modifier = Modifier.fillMaxWidth()) {
                            if (busy == "pair") CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(if (g.paired) "Approve on this phone instead" else if (on) "Approve on this phone too" else "Turn on Computer guard")
                        }
                        if (!g.connected) Text("Your computer must be online for this.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    code?.let {
                        Text(it, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                        Text("Your computer shows a dialog now. Click Trust there only if it shows exactly this code.", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    if (here && g.unpairQueued != true) TextButton(onClick = { vm.unpair(g, keep = true) }, enabled = busy == null) { Text("Stop approvals on this phone", color = p.danger) }
                }
            }
            item { Foot(guardFooter(g, here, on, window)) }
        }
    }
    if (pickWindow) AlertDialog(
        onDismissRequest = { pickWindow = false },
        title = { Text("One approval lasts") },
        text = {
            Column {
                Signed.windows.forEach { (m, label) ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        RadioButton(window == m, { vm.setWindow(m); pickWindow = false })
                        Text(label)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { pickWindow = false }) { Text("Done") } },
    )
}

private fun guardFooter(g: VaultMac, here: Boolean, on: Boolean, window: Int): String {
    val set = "You can also turn the guard on or off on your computer (⇧D or ⌘K in Taskdesk there), each time with its fingerprint or password."
    if (!g.connected && g.id != null && here) return "Your computer is offline right now; this is what it said last. This phone approves its requests again as soon as it is back. $set"
    if (on && here) return if (window == 0) "Your computer runs nothing for the server (commands, sessions, Cua) without your approval: on the computer, or here with your ${dev.taskdesk.mobile.secure.Auth.NAME}, one for every step. The computer checks it itself, so a hacked server cannot get past it. $set"
    else "Your computer runs nothing for the server (commands, sessions, Cua) without your approval: on the computer, or here with your ${dev.taskdesk.mobile.secure.Auth.NAME}. One approval opens it for all tasks for ${Signed.windowText(window)}; then it asks again. The computer checks the signature and the time itself. $set"
    if (on) return "On: your computer runs nothing for the server without your approval there. With “Approve on this phone too” you approve here as well, and website logins on request on the computer. $set"
    if (here) return "Off: the server may use your computer without asking. This phone approves again once the guard is on. $set"
    return if (g.connected) "Off: the server may use your computer without asking. Turn it on to approve your computer's requests here, and website logins on request on the computer. $set" else "Your computer is not connected to Taskdesk right now. $set"
}

@Composable
private fun MacActive(vm: VaultModel, r: MacGrant, now: Long) {
    val p = LocalPalette.current
    Panel {
        Row { Text(if (r.allTasks == true) "Your computer: open for all tasks" else "Your computer: ${r.scopeText}", fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); left(r.until, now)?.let { Text(it, color = p.inkFaint) } }
        Text(if (r.allTasks == true) "Approved for ${r.taskTitle}: ${r.reason}" else "${r.taskTitle}: ${r.reason}", style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        OutlinedButton(onClick = { vm.endMac(r) }) { Text("End now", color = p.danger) }
    }
}

/**
 * The approval popup (ios ApprovalPrompt): every request that waits for the person pops up over whatever is on screen,
 * one at a time, with what it is, who asks and why: Approve (fingerprint, face or screen lock) and Deny. Later hides it
 * here; it stays on Settings › Protected / Your computer until it is decided or runs out.
 */
@Composable
fun ApprovalPopup(vm: VaultModel) {
    val page by vm.page.collectAsState()
    val later by vm.later.collectAsState()
    val front by vm.front.collectAsState()
    val busy by vm.busy.collectAsState()
    val result by vm.result.collectAsState()
    val window by vm.window.collectAsState()
    val all = vm.pending(page)
    val shown = all.filter { it.id !in later }.let { l -> front?.let { f -> l.sortedBy { if (it.id == f || it.id.substringAfter(':') == f) 0 else 1 } } ?: l }
    val r = result
    if (r != null && shown.none { it.id == r.first }) {
        AlertDialog(onDismissRequest = { vm.result.value = null }, title = { Text(if (r.second.ok) "Done" else "Not done") }, text = { Text(r.second.text) },
            confirmButton = { TextButton(onClick = { vm.result.value = null }) { Text("OK") } })
        return
    }
    // The request on screen stays exactly as first shown until it is decided or gone: a refresh never swaps it (or its
    // text) under the person's finger, and the buttons wait a moment after a new one appears.
    var held by remember { mutableStateOf<Pending?>(null) }
    val f = front
    held = when {
        f != null && held?.id != f -> shown.firstOrNull { it.id == f || it.id.substringAfter(':') == f } ?: held?.takeIf { h -> shown.any { it.id == h.id } } ?: shown.firstOrNull()
        held != null && shown.any { it.id == held!!.id } -> held
        else -> shown.firstOrNull()
    }
    val item = held ?: return
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(item.id) { armed = false; delay(900); armed = true }
    val p = LocalPalette.current
    var code by remember(item.id) { mutableStateOf("") }
    var auto by remember(item.id) { mutableStateOf(false) }
    if (item is Pending.Sms) {
        val kept by SmsConsent.kept.collectAsState()
        LaunchedEffect(kept) { if (code.isEmpty()) SmsConsent.newest(SmsConsent.seen(item.r.id))?.let { code = it.code; auto = true } }
    }
    AlertDialog(
        onDismissRequest = {},
        title = { Text(item.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                when (item) {
                    is Pending.Mac -> {
                        Text(item.g.scopeText, color = p.danger, style = MaterialTheme.typography.labelMedium)
                        Text(item.g.reason, fontFamily = FontFamily.Monospace)
                        if (window > 0) Text("Opens every kind of access (commands, sessions, tools) for all tasks, not only this one.", color = p.danger, style = MaterialTheme.typography.bodySmall)
                        Text("${item.g.taskTitle} · ${if (window == 0) "this step only" else "all tasks for ${Signed.windowText(window)}"}", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    is Pending.Login -> {
                        val s = item.g.shown
                        if (s != null && s.kind == "logins-change") Approve.changeLines(s).orEmpty().forEach { Text(it, style = MaterialTheme.typography.bodySmall) }
                        else if (s != null) s.items.orEmpty().forEach { i -> Text("${i.label} · ${i.itemHost ?: i.host} · ${s.vaultName(i.vault)}", style = MaterialTheme.typography.bodySmall) }
                        Text(s?.reason ?: item.g.reason)
                        Text(s?.task ?: item.g.taskTitle, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        if (item.g.opens.isNotEmpty()) Text("Opens the vault token of ${item.g.opens.joinToString(", ")} for this fetch", style = MaterialTheme.typography.bodySmall, color = p.info)
                        if (Approve.loginCannotShow(item.g)) Text("This change cannot be shown as it would be signed. Update Taskdesk on the server.", color = p.danger, style = MaterialTheme.typography.bodySmall)
                    }
                    is Pending.Connector -> {
                        Text("${item.page.name(item.g.account)} · ${if (item.g.mode == "write") "READ AND WRITE" else "read only"}", color = if (item.g.mode == "write") p.danger else p.inkMuted, style = MaterialTheme.typography.labelMedium)
                        Text(item.g.reason)
                        Text("${item.g.taskTitle} · ${item.g.minutes} min", style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                    is Pending.Sms -> {
                        Text(item.r.reason)
                        Text(item.r.taskTitle, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                        OutlinedTextField(code, { code = it; auto = false }, singleLine = true, label = { Text("Code from the SMS") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                        if (auto) SmsConsent.newest(SmsConsent.seen(item.r.id))?.snippet?.let { Text("From the SMS: “$it”", style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                    }
                }
                r?.takeIf { it.first == item.id && !it.second.ok }?.let { Text(it.second.text, color = p.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { vm.putOff(item.id) }) { Text("Later") }
                TextButton(onClick = { vm.deny(item) }, enabled = busy == null) { Text("Deny", color = p.danger) }
                Button(
                    onClick = { vm.approve(item, code, typed = !auto) },
                    enabled = armed && busy == null && !(item is Pending.Login && Approve.loginCannotShow(item.g)) && !(item is Pending.Sms && SmsCode.clean(code).length < 3),
                ) { if (busy == item.id) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(if (item is Pending.Sms) "Send" else "Approve") }
            }
        },
    )
}

/** A task's open approvals as a card in its chat (ios ApprovalsCard): its button brings the request to the popup. */
@Composable
fun ApprovalsCard(items: List<Pending>, onShow: (String) -> Unit) {
    if (items.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { i ->
            RaisedCard(i.title, strong = true) {
                Text(when (i) {
                    is Pending.Login -> listOfNotNull(if (i.g.kind == "change") i.g.lines?.firstOrNull() else null, i.g.reason).joinToString(" · ")
                    is Pending.Connector -> i.g.reason
                    is Pending.Sms -> i.r.reason
                    is Pending.Mac -> i.g.reason
                }, style = MaterialTheme.typography.bodySmall, maxLines = 3)
                Button(onClick = { onShow(i.id) }, modifier = Modifier.fillMaxWidth()) { Text(if (i is Pending.Sms) "Enter the SMS code" else "Approve") }
            }
        }
    }
}
