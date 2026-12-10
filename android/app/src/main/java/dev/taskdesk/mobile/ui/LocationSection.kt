package dev.taskdesk.mobile.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import dev.taskdesk.mobile.LocationRules
import dev.taskdesk.mobile.LocationShare
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch

/**
 * Settings › Behavior › Location sharing (LocationShare.kt; the web's LocationShare.tsx, the iPhone's Behavior page):
 * Off (default), While the app is open, or Also in the background; City level or Exact; the last place shared and its
 * age. A change goes to the server first, then Android's permission is asked; without it a line opens the app's page
 * in the system settings. Hidden when the server has no location sharing (404) and in the demo.
 */
@Composable
internal fun LocationSection(offline: Boolean) {
    val ctx = LocalContext.current
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val s by LocationShare.state.collectAsState()
    var allowed by remember { mutableStateOf(LocationShare.allowed(ctx)) }
    var inBackground by remember { mutableStateOf(LocationShare.allowedInBackground(ctx)) }
    var precise by remember { mutableStateOf(precise(ctx)) }
    var error by remember { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    fun reread() {
        allowed = LocationShare.allowed(ctx)
        inBackground = LocationShare.allowedInBackground(ctx)
        precise = precise(ctx)
        now = System.currentTimeMillis()
        LocationShare.permissionsChanged(ctx)
    }
    // Each time the page shows (also back from the system settings): the permissions and the server's state again.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val o = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME) { reread(); scope.launch { runCatching { LocationShare.refresh(ctx) } } }
        }
        owner.lifecycle.addObserver(o)
        onDispose { owner.lifecycle.removeObserver(o) }
    }
    val ask = rememberLocationPermissions { reread() }
    fun change(mode: String? = null, precision: String? = null) {
        if (offline) return
        scope.launch {
            try {
                val r = LocationShare.change(ctx, mode, precision)
                error = null
                ask(LocationRules.shareModeOf(r.mode), LocationRules.precisionOf(r.precision))
            } catch (e: Exception) {
                error = e.message
            }
        }
    }

    val st = s ?: return
    val mode = LocationRules.shareModeOf(st.mode)
    val precision = LocationRules.precisionOf(st.precision)
    Column(Modifier.fillMaxWidth()) {
        Head(tr("Location sharing"))
        RadioRow(tr("Off"), mode == "off", !offline) { change(mode = "off") }
        RadioRow(tr("While the app is open"), mode == "open", !offline) { change(mode = "open") }
        RadioRow(tr("Also in the background"), mode == "background", !offline) { change(mode = "background") }
        if (mode != "off") {
            Head(tr("Precision"))
            RadioRow(tr("City level"), precision == "city", !offline) { change(precision = "city") }
            RadioRow(tr("Exact"), precision == "exact", !offline) { change(precision = "exact") }
            val fix = st.fix
            val last = if (fix == null) tr("Nothing shared yet")
                else tr("Last shared: {place} · {age}", "place" to (fix.place ?: fix.city ?: "${fix.lat}, ${fix.lon}"), "age" to LocationRules.ageWords(now - fix.at.toLong()))
            Text(last, color = p.ink, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp))
            val missing = when {
                !allowed -> tr("Taskdesk may not use your location. Allow it in the system settings.")
                mode == "background" && !inBackground -> tr("In the background it needs the location permission “Allow all the time”.")
                else -> null
            }
            if (missing != null) Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text(missing, color = p.danger, style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { openAppSettings(ctx) }, modifier = Modifier.padding(top = 6.dp)) { Text(tr("Open settings")) }
            }
        }
        error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
        SetFoot(tr("Your own agents learn where you are, for example to plan a route or find a place nearby. While the app is open: this phone sends its position while Taskdesk is open. Also in the background: also when it is closed, after larger moves only. City level rounds to about 10 km. Only the latest position is kept, only your own agents read it."))
    }
}

/**
 * Asks Android for what a mode and precision need: the location (the precise one for exact), then on Android 10 and
 * later "Allow all the time" for the background on its own (Android 11 and later open the system settings for it).
 * `done` runs after each answer.
 */
@Composable
internal fun rememberLocationPermissions(done: () -> Unit): (String, String) -> Unit {
    val ctx = LocalContext.current
    var wanted by remember { mutableStateOf("off") }
    val askBackground = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { done() }
    val askForeground = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        done()
        if (LocationShare.allowed(ctx) && wanted == "background" && !LocationShare.allowedInBackground(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            askBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }
    return { mode, precision ->
        wanted = mode
        if (mode != "off") {
            if (!LocationShare.allowed(ctx) || (precision == "exact" && !precise(ctx))) askForeground.launch(LocationShare.permissionsFor(precision))
            else if (mode == "background" && !LocationShare.allowedInBackground(ctx) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) askBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }
}

/**
 * The phone's own OK (LocationShare.ask): the server's setting shares more than the person allowed on this phone (a
 * card clicked elsewhere, a change made on the server alone). Nothing is sent until Allow; Not now turns sharing off.
 * Shown over everything by MainActivity.
 */
@Composable
internal fun LocationAskDialog() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val asking by LocationShare.ask.collectAsState()
    val permissions = rememberLocationPermissions { LocationShare.permissionsChanged(ctx) }
    val s = asking ?: return
    LaunchedEffect(s) { LocationShare.asked(ctx, s) }
    val how = when {
        s.mode == "background" && s.precision == "exact" -> tr("Also in the background, exact")
        s.mode == "background" -> tr("Also in the background, city level")
        s.precision == "exact" -> tr("While the app is open, exact")
        else -> tr("While the app is open, city level")
    }
    AlertDialog(
        onDismissRequest = { LocationShare.ask.value = null },
        title = { Text(tr("Your Taskdesk asks to share your location")) },
        text = { Text(how) },
        confirmButton = {
            TextButton(onClick = { LocationShare.allowAsked(ctx, s); permissions(s.mode, s.precision) }) { Text(tr("Allow")) }
        },
        dismissButton = {
            TextButton(onClick = { scope.launch { LocationShare.declineAsked(ctx) } }) { Text(tr("Not now")) }
        },
    )
}

private fun precise(ctx: Context) = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

/** The app's page in the system settings, where the person allows the location. */
private fun openAppSettings(ctx: Context) {
    ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}
