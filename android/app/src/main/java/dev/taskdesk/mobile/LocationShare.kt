package dev.taskdesk.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.api.LocationState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Location sharing (docs/location.md; the iPhone's ios/Taskdesk/LocationShare.swift): this phone sends the person's
 * latest position to their Taskdesk, so their own agents know where they are. Off by default. The server holds the
 * choice (the person's Settings › Behavior here, or their click on an agent's card), so the app reads it each time it
 * comes to the front (TaskdeskApp) and when the Behavior page shows, and starts or stops the updates to match:
 * "open" while the app is in front, "background" also with low-power updates to [LocationReceiver] while it is closed.
 * What goes out and when follows LocationRules (web/location.ts). Coordinates are never logged.
 * The server's setting never makes this phone share more than the person allowed on this phone (`allowed`, set by a
 * choice in the app's own settings or the Allow of [ask]): anything more shares nothing until the person says Allow.
 */
object LocationShare {
    /** The server's state; null: not loaded, or the server has no location sharing (then the Behavior page hides it). */
    val state = MutableStateFlow<LocationState?>(null)

    @Volatile private var foreground = false
    private var listener: LocationListener? = null
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val sending = Mutex()

    /** While open: a fix every minute (exact) or 5 minutes (city); LocationRules decides what goes out. */
    private const val OPEN_EXACT_MS = 60_000L
    private const val OPEN_CITY_MS = 5 * 60_000L
    /** In the background: low power, at most every 15 minutes and only after a larger move. */
    private const val BACKGROUND_MS = LocationRules.REFRESH_MS
    private const val BACKGROUND_EXACT_M = 100f
    private const val BACKGROUND_CITY_M = 500f

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("location", Context.MODE_PRIVATE)

    /** The app came to the front or went to the background (TaskdeskApp's process lifecycle). */
    fun setForeground(ctx: Context, on: Boolean) {
        foreground = on
        val app = ctx.applicationContext
        if (on) scope.launch { runCatching { refresh(app) } } else restart(app)
    }

    /** Reads the server's state and follows it. A server without location sharing (404) or the demo: hidden, all off. */
    suspend fun refresh(ctx: Context): LocationState? {
        val app = ctx.applicationContext
        val pairing = Pairing.load(app)
        if (pairing == null || pairing.isDemo) {
            follow(app, null)
            return null
        }
        return try {
            Api(pairing).location().also { follow(app, it) }
        } catch (e: ApiException) {
            // 404: an older server; 403: the listener does not allow it yet. Anything else (offline) keeps what was.
            if (e.code == 404 || e.code == 403) follow(app, null)
            state.value
        }
    }

    /** The person's choice in Settings › Behavior: on the server first, then followed here. A choice made on this
     *  phone is what the person allowed on it (`allowed`). */
    suspend fun change(ctx: Context, mode: String? = null, precision: String? = null): LocationState {
        val app = ctx.applicationContext
        val pairing = Pairing.load(app) ?: throw ApiException(0, tr("Not connected"))
        val body = buildMap<String, Any?> { mode?.let { put("mode", it) }; precision?.let { put("precision", it) } }
        return Api(pairing).setLocation(body).also {
            setAllowed(app, LocationRules.Share(LocationRules.shareModeOf(it.mode), LocationRules.precisionOf(it.precision)))
            follow(app, it)
        }
    }

    /**
     * A server setting that shares more than the person allowed on this phone (a card clicked elsewhere, a change made
     * on the server alone): this phone does not send and asks first (MainActivity shows [ask] as a dialog). Null: nothing
     * to ask. Asked at most once per server setting ("askedAbout").
     */
    val ask = MutableStateFlow<LocationRules.Share?>(null)

    /** What the person allowed on this phone; null: never allowed. */
    fun allowedHere(ctx: Context): LocationRules.Share? {
        val p = prefs(ctx)
        val mode = p.getString("allowedMode", null) ?: return null
        return LocationRules.Share(LocationRules.shareModeOf(mode), LocationRules.precisionOf(p.getString("allowedPrecision", null)))
    }

    private fun setAllowed(ctx: Context, s: LocationRules.Share) {
        prefs(ctx).edit().putString("allowedMode", s.mode).putString("allowedPrecision", s.precision).apply()
    }

    private fun key(s: LocationRules.Share) = "${s.mode}/${s.precision}"

    /** The dialog showed for this setting: not asked again until the server's setting changes. */
    fun asked(ctx: Context, s: LocationRules.Share) {
        prefs(ctx.applicationContext).edit().putString("askedAbout", key(s)).apply()
    }

    /** Allow: the server's setting becomes what this phone allows, and sharing starts (the caller asks Android's permission). */
    fun allowAsked(ctx: Context, s: LocationRules.Share) {
        val app = ctx.applicationContext
        setAllowed(app, s)
        ask.value = null
        follow(app, state.value)
    }

    /** Not now: sharing goes off on the server too, nothing is sent. */
    suspend fun declineAsked(ctx: Context) {
        val app = ctx.applicationContext
        ask.value = null
        val pairing = Pairing.load(app) ?: return
        runCatching { Api(pairing).setLocation(mapOf("mode" to "off")) }.getOrNull()?.let { follow(app, it) }
    }

    /** Whether Android lets the app read the location at all (approximate is enough for city level). */
    fun allowed(ctx: Context): Boolean = granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) || granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION)

    /** Whether it may also in the background ("Allow all the time"); before Android 10 the foreground permission covers it. */
    fun allowedInBackground(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(ctx, Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    /** The permissions to ask for a precision: only the approximate one for city level. */
    fun permissionsFor(precision: String): Array<String> =
        if (precision == "exact") arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        else arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)

    /** After a permission was given in the system dialog or settings: start what the mode needs. */
    fun permissionsChanged(ctx: Context) = restart(ctx.applicationContext)

    private fun granted(ctx: Context, p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

    private fun follow(ctx: Context, s: LocationState?) {
        state.value = s
        val server = LocationRules.Share(LocationRules.shareModeOf(s?.mode), LocationRules.precisionOf(s?.precision))
        apply(ctx, server, keepLast = s?.fix != null)
    }

    /**
     * Follows the server's setting on this phone, but only within what the person allowed here
     * (LocationRules.withinAllowed): anything more shares nothing and asks first. "mode"/"precision" in the
     * preferences are what this phone really does; the background receiver reads them.
     */
    private fun apply(ctx: Context, server: LocationRules.Share, keepLast: Boolean) {
        val p = prefs(ctx)
        val ok = LocationRules.withinAllowed(allowedHere(ctx), server)
        val e = p.edit()
        if (ok) {
            e.remove("askedAbout")
            ask.value = null
        } else if (p.getString("askedAbout", null) != key(server)) {
            ask.value = server
        }
        val mode = if (ok) server.mode else "off"
        val precision = server.precision
        e.putString("mode", mode).putString("precision", precision)
        // The server keeps no position (off, or a new start), or another precision: the next fix goes out at once.
        if (!keepLast || mode == "off" || precision != p.getString("precision", null)) e.remove("lastLat").remove("lastLon").remove("lastAt")
        e.apply()
        restart(ctx)
    }

    /** Stops every update, then starts what the mode, the permissions and the foreground allow. On the main thread. */
    private fun restart(ctx: Context) = main.post {
        val lm = ctx.getSystemService(LocationManager::class.java) ?: return@post
        listener?.let { lm.removeUpdates(it) }
        listener = null
        backgroundIntent(ctx, create = false)?.let { lm.removeUpdates(it); it.cancel() }
        val mode = prefs(ctx).getString("mode", "off") ?: "off"
        val precision = prefs(ctx).getString("precision", "city") ?: "city"
        if (mode == "off" || !allowed(ctx)) return@post
        if (foreground) startOpen(ctx, lm, precision)
        if (mode == "background" && allowedInBackground(ctx)) startBackground(ctx, lm, precision)
    }

    /** The providers to ask: GPS and the network for exact with the precise permission, else the network (GPS when
     *  there is no network provider; with only the approximate permission Android coarsens it itself). */
    private fun providers(ctx: Context, lm: LocationManager, precision: String, background: Boolean): List<String> {
        val all = lm.allProviders
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && LocationManager.FUSED_PROVIDER in all) return listOf(LocationManager.FUSED_PROVIDER)
        val precise = precision == "exact" && !background && granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
        val want = if (precise) listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER) else listOf(LocationManager.NETWORK_PROVIDER)
        return want.filter { it in all }.ifEmpty { listOf(LocationManager.GPS_PROVIDER).filter { it in all } }
    }

    @SuppressLint("MissingPermission") // allowed() checked in restart
    private fun startOpen(ctx: Context, lm: LocationManager, precision: String) {
        val l = LocationListener { loc -> scope.launch { runCatching { onLocation(ctx, loc, background = false) } } }
        listener = l
        val every = if (precision == "exact") OPEN_EXACT_MS else OPEN_CITY_MS
        val list = providers(ctx, lm, precision, background = false)
        for (p in list) runCatching { lm.requestLocationUpdates(p, every, 0f, l, Looper.getMainLooper()) }
        // The newest position Android already has goes first, so the agents need not wait for a new fix.
        list.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
            ?.let { loc -> scope.launch { runCatching { onLocation(ctx, loc, background = false) } } }
    }

    @SuppressLint("MissingPermission") // allowed() and allowedInBackground() checked in restart
    private fun startBackground(ctx: Context, lm: LocationManager, precision: String) {
        val pi = backgroundIntent(ctx, create = true) ?: return
        val far = if (precision == "exact") BACKGROUND_EXACT_M else BACKGROUND_CITY_M
        for (p in providers(ctx, lm, precision, background = true)) runCatching { lm.requestLocationUpdates(p, BACKGROUND_MS, far, pi) }
    }

    /** The broadcast the background updates go to; mutable, so Android can add the position. */
    private fun backgroundIntent(ctx: Context, create: Boolean): PendingIntent? {
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val flags = mutable or if (create) PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_NO_CREATE
        return PendingIntent.getBroadcast(ctx, 0, Intent(ctx, LocationReceiver::class.java), flags)
    }

    /** One fix from Android: sent when LocationRules says so, with the names the phone's own lookup finds. */
    internal suspend fun onLocation(ctx: Context, loc: Location, background: Boolean) = sending.withLock {
        val p = prefs(ctx)
        val mode = p.getString("mode", "off") ?: "off"
        val precision = p.getString("precision", "city") ?: "city"
        val now = System.currentTimeMillis()
        // Never from the future (the server refuses it), and a fix without a time is from now.
        // Only within what the person allowed on this phone (also in the background receiver, whatever the stored mode says).
        if (!LocationRules.withinAllowed(allowedHere(ctx), LocationRules.Share(mode, precision))) return@withLock
        val at = loc.time.takeIf { it in 1..now } ?: now
        // At city level only the rounded position is ever used here: for the move check, the stored last position
        // and the reverse lookup. The exact one is never kept on disk nor looked up. Exact: as measured.
        val rounded = LocationRules.coarsen(LocationRules.Fix(loc.latitude, loc.longitude, 0.0, at = at), precision)
        val (lat, lon) = if (precision == "exact") loc.latitude to loc.longitude else rounded.lat to rounded.lon
        val next = LocationRules.Point(lat, lon, at)
        val last = if (p.contains("lastAt")) LocationRules.Point(Double.fromBits(p.getLong("lastLat", 0L)), Double.fromBits(p.getLong("lastLon", 0L)), p.getLong("lastAt", 0L)) else null
        if (!LocationRules.shouldSend(mode, precision, background, last, next)) return@withLock
        val pairing = Pairing.load(ctx) ?: return@withLock
        if (pairing.isDemo) return@withLock
        val (place, city) = names(ctx, lat, lon)
        val fix = LocationRules.coarsen(
            LocationRules.Fix(lat, lon, if (loc.hasAccuracy()) loc.accuracy.toDouble() else 1000.0, if (precision == "exact") place else null, city, at),
            precision,
        )
        try {
            val r = Api(pairing).sendLocation(buildMap {
                put("lat", fix.lat); put("lon", fix.lon); put("accuracy", fix.accuracy); put("at", fix.at)
                fix.place?.let { put("place", it) }; fix.city?.let { put("city", it) }
            })
            p.edit().putLong("lastLat", next.lat.toRawBits()).putLong("lastLon", next.lon.toRawBits()).putLong("lastAt", next.at).apply()
            state.value = state.value?.copy(
                mode = r.mode, precision = r.precision,
                fix = LocationState.SharedFix(fix.lat, fix.lon, fix.accuracy, fix.place, fix.city, fix.at.toDouble()),
            )
            // The server's setting changed meanwhile: followed only within what this phone allows (else it asks).
            val server = LocationRules.Share(LocationRules.shareModeOf(r.mode), LocationRules.precisionOf(r.precision))
            if (server.mode != mode || server.precision != precision) apply(ctx, server, keepLast = true)
        } catch (e: ApiException) {
            // Turned off on the server (by the person elsewhere): stop sending. An older server: the same.
            if (e.code == 409 || e.code == 404) {
                p.edit().putString("mode", "off").remove("lastAt").apply()
                state.value = if (e.code == 404) null else state.value?.copy(mode = "off", fix = null)
                restart(ctx)
            }
        }
    }

    /** "Street 1, Town" and "Town, Country" from the phone's own reverse lookup; nulls when it has none or is slow. */
    private suspend fun names(ctx: Context, lat: Double, lon: Double): Pair<String?, String?> {
        if (!Geocoder.isPresent()) return null to null
        val a = withTimeoutOrNull(4_000) { address(Geocoder(ctx), lat, lon) } ?: return null to null
        val street = listOfNotNull(a.thoroughfare, a.subThoroughfare).joinToString(" ").ifEmpty { null } ?: a.featureName
        val town = a.locality ?: a.subAdminArea ?: a.adminArea
        val place = listOfNotNull(street, town).distinct().joinToString(", ").ifEmpty { null }
        val city = listOfNotNull(town, a.countryName).joinToString(", ").ifEmpty { null }
        return place to city
    }

    private suspend fun address(g: Geocoder, lat: Double, lon: Double): Address? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) suspendCancellableCoroutine { c ->
            g.getFromLocation(lat, lon, 1, object : Geocoder.GeocodeListener {
                override fun onGeocode(list: MutableList<Address>) { if (c.isActive) c.resume(list.firstOrNull()) }
                override fun onError(message: String?) { if (c.isActive) c.resume(null) }
            })
        } else withContext(Dispatchers.IO) {
            @Suppress("DEPRECATION")
            runCatching { g.getFromLocation(lat, lon, 1)?.firstOrNull() }.getOrNull()
        }

    internal val inForeground: Boolean get() = foreground
    internal fun launch(block: suspend () -> Unit) = scope.launch { runCatching { block() } }
}

/** The background updates (mode "background"): Android starts this with a new position while the app is closed. */
class LocationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val loc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableExtra(LocationManager.KEY_LOCATION_CHANGED, Location::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra<Location>(LocationManager.KEY_LOCATION_CHANGED)  // i18n-ignore: annotation
        loc ?: return
        val app = context.applicationContext
        val done = goAsync()
        LocationShare.launch {
            try { LocationShare.onLocation(app, loc, background = !LocationShare.inForeground) } finally { done.finish() }
        }
    }
}
