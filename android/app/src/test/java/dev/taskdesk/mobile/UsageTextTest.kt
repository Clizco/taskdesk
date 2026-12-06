package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import dev.taskdesk.mobile.api.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings › Usage: the same texts as the web's page (web/Usage.tsx), and the server's JSON decodes. */
class UsageTextTest {
    @Test fun moneyLikeTheWeb() {
        assertEquals("$1,234", UsageText.money(1234.4))
        assertEquals("$100", UsageText.money(100.0))
        assertEquals("$43", UsageText.money(42.7))
        assertEquals("$3.95", UsageText.money(3.95))
        assertEquals("$0.00", UsageText.money(0.0))
    }

    @Test fun sharesAndTokens() {
        assertEquals("78 %", UsageText.pct(0.781))
        assertEquals("142k", UsageText.kTok(142_000.0))
        assertEquals("4,812", UsageText.count(4812))
        assertEquals("3 h ago", UsageText.ago(0.0, now = 3 * 3_600_000L))
        assertEquals("less than an hour ago", UsageText.ago(0.0, now = 60_000L))
        assertEquals("3 days ago", UsageText.ago(0.0, now = 72 * 3_600_000L))
    }

    @Test fun personColorFollowsTheWebHash() {
        // web/team.ts: h = h * 31 + charCode (uint32), PALETTE[h % 8]. "a" = 97 → 97 % 8 = 1 → #0ea5e9.
        assertEquals(0xFF0EA5E9, UsageText.personColor("a"))
        assertEquals(0xFF6366F1, UsageText.personColor(""))
    }

    @Test fun planNotes() {
        val known = UsageSummary(fees = listOf(UsageSummary.Fee(id = "a", plan = "max20", monthly = 200.0)))
        assertNull(UsageText.paidNote(known))
        assertEquals("$200 a month in total.", UsageText.subscriptionsNote(known))
        val unknown = UsageSummary(fees = listOf(UsageSummary.Fee(id = "a")))
        assertEquals("some plans unknown", UsageText.paidNote(unknown))
        assertTrue(UsageText.subscriptionsNote(unknown).contains("on the web"))
        val broken = known.copy(plans = UsageSummary.Plans(error = "page changed"))
        assertEquals("plan prices unavailable", UsageText.paidNote(broken))
        assertTrue(UsageText.subscriptionsNote(broken).contains("page changed"))
    }

    @Test fun theDemoDecodes() {
        val s = json.decodeFromString(UsageSummary.serializer(), Demo.handle("/api/usage?days=7", "GET", null))
        assertEquals(7, s.daily.size)
        assertEquals("manual", s.fees.single().source)
        assertEquals(3, s.top.size)
        assertTrue(s.stats.parts != null)
    }

    @Test fun theServersShapeDecodes() {
        // Trimmed from a real GET /api/usage: unknown fields (from, to, unsorted, …) are ignored, nulls are fine.
        val body = """{"from":1,"to":2,"days":14,"scope":"all","total":{"cost":10.5,"paid":3,"perUse":1,"subscriptions":2,"calls":7,"tokens":99},
            "fees":[{"id":"x","label":"Team","plan":null,"planName":null,"source":null,"monthly":null,"inPeriod":0}],"feesEditable":true,
            "plans":{"list":[],"fetched":null,"error":null,"source":"claude.com/pricing"},"paid":[],"prices":{"fetched":0,"source":"built-in"},
            "people":[{"id":"p1","label":"Alice","cost":10.5,"share":1,"calls":7}],"kinds":[],"categories":[],"models":[],
            "daily":[{"day":"2026-12-01","cost":10.5,"paid":0.2,"byPerson":{"p1":10.5}}],"top":[],
            "stats":{"cacheHit":0.5,"over400k":0,"over400kCalls":0,"opusShare":1,"avgContext":1000,"contexts":[],"parts":{"input":1,"output":2,"cacheRead":3,"cacheWrite":4.5},"night":0},
            "change":null,"unsorted":0,"classifying":false}"""
        val s = json.decodeFromString(UsageSummary.serializer(), body)
        assertEquals("all", s.scope)
        assertNull(s.fees.single().monthly)
        assertEquals(10.5, s.daily.single().byPerson["p1"]!!, 0.0)
    }
}
