package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.boolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/location.cases.json (the test resources include web/), the cases web/location.test.ts and the
 *  iPhone's tests run too. */
class LocationRulesTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("location.cases.json")!!.readText()).jsonObject

    private fun str(o: JsonObject, k: String): String? = o[k]?.takeIf { it !is JsonNull }?.jsonPrimitive?.contentOrNull
    private fun fixOf(o: JsonObject) = LocationRules.Fix(
        o["lat"]!!.jsonPrimitive.double, o["lon"]!!.jsonPrimitive.double, o["accuracy"]!!.jsonPrimitive.double,
        str(o, "place"), str(o, "city"), o["at"]!!.jsonPrimitive.long,
    )
    private fun pointOf(o: JsonObject) = LocationRules.Point(o["lat"]!!.jsonPrimitive.double, o["lon"]!!.jsonPrimitive.double, o["at"]!!.jsonPrimitive.long)

    @Test
    fun modes() {
        val list = cases["modes"]!!.jsonArray
        assertTrue(list.size >= 5)
        for (c in list) {
            val o = c.jsonObject
            assertEquals(o.toString(), str(o, "want"), LocationRules.shareModeOf(str(o, "value")))
        }
    }

    @Test
    fun precisions() {
        val list = cases["precisions"]!!.jsonArray
        assertTrue(list.size >= 4)
        for (c in list) {
            val o = c.jsonObject
            assertEquals(o.toString(), str(o, "want"), LocationRules.precisionOf(str(o, "value")))
        }
    }

    @Test
    fun coarsen() {
        val list = cases["coarsen"]!!.jsonArray
        assertTrue(list.size >= 8)
        for (c in list) {
            val o = c.jsonObject
            val name = str(o, "name")
            val got = LocationRules.coarsen(fixOf(o["fix"]!!.jsonObject), str(o, "precision")!!)
            val want = fixOf(o["want"]!!.jsonObject)
            assertEquals(name, want, got)
            // Never minus zero (the JSON would read "-0").
            assertEquals(name, false, 1 / got.lat == Double.NEGATIVE_INFINITY || 1 / got.lon == Double.NEGATIVE_INFINITY)
        }
    }

    @Test
    fun shouldSend() {
        val list = cases["shouldSend"]!!.jsonArray
        assertTrue(list.size >= 10)
        for (c in list) {
            val o = c.jsonObject
            val last = o["last"]?.takeIf { it !is JsonNull }?.jsonObject?.let(::pointOf)
            val got = LocationRules.shouldSend(str(o, "mode")!!, str(o, "precision")!!, o["background"]!!.jsonPrimitive.boolean, last, pointOf(o["next"]!!.jsonObject))
            assertEquals(str(o, "name"), o["want"]!!.jsonPrimitive.boolean, got)
        }
    }

    @Test
    fun ageText() {
        val list = cases["ageText"]!!.jsonArray
        assertTrue(list.size >= 10)
        for (c in list) {
            val o = c.jsonObject
            assertEquals(o.toString(), str(o, "want"), LocationRules.ageText(o["ms"]!!.jsonPrimitive.long))
        }
    }

    @Test
    fun withinAllowed() {
        val list = cases["withinAllowed"]!!.jsonArray
        assertTrue(list.size >= 5)
        fun share(o: JsonObject) = LocationRules.Share(str(o, "mode")!!, str(o, "precision")!!)
        for (c in list) {
            val o = c.jsonObject
            val allowed = o["allowed"]?.takeIf { it !is JsonNull }?.jsonObject?.let(::share)
            assertEquals(str(o, "name"), o["want"]!!.jsonPrimitive.boolean, LocationRules.withinAllowed(allowed, share(o["server"]!!.jsonObject)))
        }
    }
}
