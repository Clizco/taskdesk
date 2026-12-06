package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The texts of Settings › Usage, the same as the web's (web/Usage.tsx) and the iPhone's (UsageCostView.swift). Pure, tested. */
object UsageText {
    fun money(x: Double): String = when {
        x >= 100 -> "$" + String.format(Locale.US, "%,d", x.roundToLong())
        x >= 10 -> "$" + x.roundToLong()
        else -> "$" + String.format(Locale.US, "%.2f", x)
    }
    fun pct(x: Double): String = "${(x * 100).roundToInt()} %"
    fun kTok(x: Double): String = "${(x / 1000).roundToInt()}k"
    fun count(n: Int): String = String.format(Locale.US, "%,d", n)
    fun ago(ms: Double, now: Long = System.currentTimeMillis()): String {
        val h = (now - ms) / 3_600_000
        return if (h < 1) "less than an hour ago" else if (h < 48) "${h.roundToInt()} h ago" else "${(h / 24).roundToInt()} days ago"
    }

    /** The "actually paid" tile's note: the plan prices could not be read, or some plans are unknown. */
    fun paidNote(s: UsageSummary): String? = when {
        s.plans.error != null && s.fees.isNotEmpty() -> "plan prices unavailable"
        s.fees.any { it.plan == null } -> "some plans unknown"
        else -> null
    }

    /** The note under Subscriptions (web `Subscriptions`); plans are picked on the web. */
    fun subscriptionsNote(s: UsageSummary): String = when {
        s.plans.error != null -> "Plan prices can't be read from ${s.plans.source} right now (${s.plans.error}). Subscriptions don't count until an update fixes it."
        s.fees.any { it.plan == null } -> "Anthropic doesn't tell Taskdesk the plan of these accounts. Pick it on the web (Settings › Usage)."
        else -> "${money(s.fees.sumOf { it.monthly ?: 0.0 })} a month in total."
    }

    /** A person's colour in the bars (web/team.ts `personColor`: from their id). ARGB. */
    fun personColor(id: String): Long {
        var h = 0L
        for (ch in id) h = (h * 31 + ch.code) and 0xFFFFFFFFL
        val palette = longArrayOf(0xFF6366F1, 0xFF0EA5E9, 0xFF10B981, 0xFFF59E0B, 0xFFEC4899, 0xFF8B5CF6, 0xFF14B8A6, 0xFFEF4444)
        return palette[(h % palette.size).toInt()]
    }
}
