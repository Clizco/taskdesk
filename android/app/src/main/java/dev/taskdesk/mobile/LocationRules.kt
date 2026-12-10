package dev.taskdesk.mobile

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Location sharing (docs/location.md): the pure rules of web/location.ts, written again here (the iPhone's are in
 * ios/Taskdesk/LocationShare.swift). What a position looks like at a precision, whether the phone sends one, and an
 * age in words. Every case of web/location.cases.json runs in LocationRulesTest. Change them together. Pure, tested.
 */
object LocationRules {
    /** City level: degrees rounded to this grid (0.1° is about 11 km north-south). */
    const val CITY_GRID = 0.1
    /** City level: the accuracy said is at least this (m), whatever the phone measured. */
    const val CITY_ACCURACY = 10000.0
    /** A new position goes out when the phone moved at least this far (m) from the last one it sent… */
    const val MOVE_EXACT = 100.0
    const val MOVE_CITY = 2000.0
    /** …or when the last one it sent is this old (ms). */
    const val REFRESH_MS = 15 * 60_000L

    /** One position: `place` a short name (street or area and city), `city` the city and country only; `at` in ms. */
    data class Fix(val lat: Double, val lon: Double, val accuracy: Double, val place: String? = null, val city: String? = null, val at: Long)

    /** A point and when it was measured, for shouldSend. */
    data class Point(val lat: Double, val lon: Double, val at: Long)

    /** "off" (default), "open" (while the phone app is open) or "background" (also in the background). */
    fun shareModeOf(v: String?): String = if (v == "open" || v == "background") v else "off"

    /** "exact" or "city" (default). */
    fun precisionOf(v: String?): String = if (v == "exact") "exact" else "city"

    // JavaScript's \s (Unicode spaces too), spelled out: the JVM's \s is ASCII only (as in Quote.kt).
    private const val WS = """\s   -     　﻿"""
    private val SPACES = Regex("[$WS]+")

    /** Rounds half up (floor(x + 0.5), the same in Swift and JavaScript) to `per` steps per degree; never -0. */
    private fun round(v: Double, per: Double): Double = floor(v * per + 0.5) / per + 0.0
    private fun clip(s: String?): String = (s ?: "").replace(SPACES, " ").trim().take(120)

    /** What is kept and shown at a precision: city level drops the street-level name and rounds the coordinates. */
    fun coarsen(fix: Fix, precision: String): Fix {
        val city = clip(fix.city)
        if (precision == "exact") {
            val place = clip(fix.place).ifEmpty { city }
            return Fix(round(fix.lat, 1e5), round(fix.lon, 1e5), max(1.0, floor(fix.accuracy + 0.5)), place.ifEmpty { null }, city.ifEmpty { null }, fix.at)
        }
        val per = 1 / CITY_GRID
        return Fix(round(fix.lat, per), round(fix.lon, per), max(CITY_ACCURACY, floor(fix.accuracy + 0.5)), city.ifEmpty { null }, city.ifEmpty { null }, fix.at)
    }

    /** Distance in metres between two points (haversine). */
    fun distanceM(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
        val r = 6371000.0
        fun rad(d: Double) = d * Math.PI / 180
        val dLat = rad(bLat - aLat)
        val dLon = rad(bLon - aLon)
        val s1 = sin(dLat / 2)
        val s2 = sin(dLon / 2)
        val h = s1 * s1 + cos(rad(aLat)) * cos(rad(bLat)) * s2 * s2
        return 2 * r * asin(min(1.0, sqrt(h)))
    }

    /** Whether the phone sends this position: never while off, never in the background unless the mode says so; then
     *  the first one, one that moved far enough for the precision, or when the last one sent is REFRESH_MS old. */
    fun shouldSend(mode: String, precision: String, background: Boolean, last: Point?, next: Point): Boolean {
        if (mode == "off") return false
        if (background && mode != "background") return false
        if (last == null) return true
        if (next.at - last.at >= REFRESH_MS) return true
        return distanceM(last.lat, last.lon, next.lat, next.lon) >= (if (precision == "exact") MOVE_EXACT else MOVE_CITY)
    }

    /** A position's age in English words ("just now", "5 min ago", "3 h ago", "2 days ago"), as the agents read it. */
    fun ageText(ms: Long): String {
        val s = max(0L, Math.round(ms / 1000.0))
        if (s < 60) return "just now"
        val m = s / 60
        if (m < 60) return "$m min ago"
        val h = m / 60
        if (h < 48) return "$h h ago"
        return "${h / 24} days ago"
    }

    /** A sharing setting: mode ("off", "open", "background") and precision ("exact", "city"). */
    data class Share(val mode: String, val precision: String)

    private fun rank(mode: String) = when (mode) { "open" -> 1; "background" -> 2; else -> 0 }

    /** Whether `next` shares no more than `was`: off, or not more often and not more precisely. */
    fun sharesLess(was: Share, next: Share): Boolean {
        if (next.mode == "off") return true
        if (was.mode == "off") return false
        return rank(next.mode) <= rank(was.mode) && (next.precision == "city" || was.precision == "exact")
    }

    /** The phone's own check: the server's setting only takes effect on this phone within what the person allowed on
     *  this phone (`allowed`, kept on the device; null: never allowed). Anything more first asks on the phone
     *  ("Your Taskdesk asks to share your location": Allow / Not now). A choice in the app's own settings sets `allowed`. */
    fun withinAllowed(allowed: Share?, server: Share): Boolean = sharesLess(allowed ?: Share("off", "city"), server)

    /** The same age in the app's language, for the Behavior page. */
    fun ageWords(ms: Long): String {
        val m = max(0L, ms) / 60_000
        if (m < 1) return tr("just now")
        if (m < 60) return tr("{n} min ago", "n" to m)
        val h = m / 60
        if (h < 48) return tr("{n} h ago", "n" to h)
        return tr("{n} days ago", "n" to h / 24)
    }
}
