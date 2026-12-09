package dev.taskdesk.mobile

import dev.taskdesk.mobile.ui.Md
import dev.taskdesk.mobile.ui.MdBlock
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class MarkdownTest {
    @Test
    fun blocks() {
        val b = Md.blocks("Hello **there**\nsecond line\n\n```ts\nconst a = 1;\n```\nafter")
        assertEquals(listOf(MdBlock.Text("Hello **there**\nsecond line"), MdBlock.Code("const a = 1;"), MdBlock.Text("after")), b)
    }
}

/** Every case of web/copyline.cases.json (made for web/copyline.ts; web/copyline.test.ts and the iPhone run them too). */
class CopyLineTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("copyline.cases.json")!!.readText()
        val cases = kotlinx.serialization.json.Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        org.junit.Assert.assertTrue(cases.size > 5)
        for (c in cases) {
            val o = c.jsonObject
            val code = o["code"]?.jsonPrimitive?.contentOrNull
            val got = Md.copyLine(o["src"]!!.jsonPrimitive.content)
            val name = o["name"]!!.jsonPrimitive.content
            if (code == null) org.junit.Assert.assertNull(name, got)
            else assertEquals(name, dev.taskdesk.mobile.ui.CopyLine(code, o["note"]?.jsonPrimitive?.contentOrNull ?: ""), got)
        }
    }

    @Test
    fun listItemsKeepTheirMarker() {
        assertEquals("2." to dev.taskdesk.mobile.ui.CopyLine("/help", "pick it"), Md.copyLineOf("2. `/help` (pick it)"))
        assertEquals("•" to dev.taskdesk.mobile.ui.CopyLine("npm test", ""), Md.copyLineOf("- `npm test`"))
        assertEquals(null, Md.copyLineOf("Run `npm test`"))
    }
}

/** Every case of web/linkline.cases.json (made for web/linkline.ts; web/linkline.test.ts and the iPhone run them too). */
class LinkLineTest {
    private fun load() = kotlinx.serialization.json.Json.parseToJsonElement(javaClass.classLoader!!.getResource("linkline.cases.json")!!.readText()).jsonObject

    @Test
    fun everyCase() {
        val cases = load()["cases"]!!.jsonArray
        org.junit.Assert.assertTrue(cases.size > 10)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val url = o["url"]?.jsonPrimitive?.contentOrNull
            val got = Md.linkLine(o["src"]!!.jsonPrimitive.content)
            if (url == null) org.junit.Assert.assertNull(name, got)
            else assertEquals(name, dev.taskdesk.mobile.ui.LinkLine(url, o["label"]!!.jsonPrimitive.content), got)
        }
    }

    @Test
    fun everyLinesCase() {
        for (c in load()["lines"]!!.jsonArray) {
            val o = c.jsonObject
            val want = o["urls"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(o["name"]!!.jsonPrimitive.content, want, Md.linkLines(o["md"]!!.jsonPrimitive.content).map { it.url })
        }
    }
}
