package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalClipboardManager
import kotlinx.coroutines.delay
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Markdown blocks the chat draws: paragraphs (with headings and list items as lines) and fenced code. */
sealed interface MdBlock {
    data class Text(val text: String) : MdBlock
    data class Code(val code: String) : MdBlock
}

/** Text the person copies: inline code alone on a line (or list item), with an optional "(note)". */
data class CopyLine(val code: String, val note: String)

/** A link alone on a line of a card's text: a link to open as the next action, shown as a big button (docs/cards.md). */
data class LinkLine(val url: String, val label: String)

/** How a card's text shows its link lines: not at all (a chat message), as buttons, or with the first one dark. */
enum class LinkButtons { Off, Plain, Primary }

object Md {
    private val COPY = Regex("^`([^`\\n]{1,400})`(?:[ \\t]+\\(([^\\n`]{1,160})\\))?[ \\t]*$")
    private val ITEM = Regex("^(\\s*)([-*]|\\d{1,3}[.)])\\s+")
    private const val ADDR = "https?://[^\\s<>]{1,2000}"
    private val MARKER = Regex("^(?:[-*+•>]|#{1,6}|\\d{1,3}[.)])\\s")
    private val BOLD = Regex("^(\\*\\*|__)(.+)\\1$")
    private val MD_LINK = Regex("^\\[([^\\[\\]\\n]{1,120})]\\((https?://[^\\s()<>]{1,2000})\\)$")
    private val BARE = Regex("^(?:<($ADDR)>|($ADDR))$")
    private val LABELED = Regex("^([\\p{L}\\p{N}][^\\[\\]()<>`:\\n]{0,59}):[ \\t]+(?:<($ADDR)>|($ADDR))$")
    private val SCHEME = Regex("https?:", RegexOption.IGNORE_CASE)

    /** What a button shows for an address without a label: no scheme, no trailing slash. */
    fun shownUrl(url: String): String = url.replace(Regex("^https?://"), "").removeSuffix("/")

    /** The same rule as web/linkline.ts; all three run the cases of web/linkline.cases.json. */
    fun linkLine(src: String): LinkLine? {
        if (src.startsWith("    ") || src.startsWith("\t")) return null
        var s = src.trim()
        if (s.isEmpty() || s.contains('\n') || MARKER.containsMatchIn(s)) return null
        BOLD.matchEntire(s)?.let { s = it.groupValues[2].trim() }
        MD_LINK.matchEntire(s)?.let { m ->
            val label = m.groupValues[1].replace("**", "").replace("__", "").replace("`", "").trim()
            return LinkLine(m.groupValues[2], label.ifEmpty { shownUrl(m.groupValues[2]) })
        }
        BARE.matchEntire(s)?.let { m ->
            val url = m.groupValues[1].ifEmpty { m.groupValues[2] }
            return LinkLine(url, shownUrl(url))
        }
        LABELED.matchEntire(s)?.let { m ->
            if (SCHEME.containsMatchIn(m.groupValues[1])) return null
            return LinkLine(m.groupValues[2].ifEmpty { m.groupValues[3] }, m.groupValues[1].trim())
        }
        return null
    }

    /** Every link line of a markdown text, in order (outside fenced code). */
    fun linkLines(md: String): List<LinkLine> {
        val out = mutableListOf<LinkLine>()
        var fence = ""
        for (raw in md.replace("\r\n", "\n").split('\n')) {
            val t = raw.trim()
            if (fence.isNotEmpty()) { if (t.startsWith(fence)) fence = ""; continue }
            if (t.startsWith("```") || t.startsWith("~~~")) { fence = t.take(3); continue }
            linkLine(raw)?.let { out += it }
        }
        return out
    }

    /** The same rule as web/copyline.ts; all three run the cases of web/copyline.cases.json. */
    fun copyLine(src: String): CopyLine? {
        val m = COPY.find(src.trim()) ?: return null
        val code = m.groupValues[1]
        if (code.isBlank()) return null
        return CopyLine(code, m.groupValues[2].trim())
    }

    /** One line of a text block: its list marker ("•", "2.") and its copy line, when it is one. */
    fun copyLineOf(line: String): Pair<String, CopyLine>? {
        val item = ITEM.find(line)
        val rest = if (item != null) line.substring(item.value.length) else line
        val c = copyLine(rest) ?: return null
        val marker = item?.groupValues?.get(2)?.let { if (it == "-" || it == "*") "•" else it } ?: ""
        return marker to c
    }

    fun blocks(src: String): List<MdBlock> {
        val out = mutableListOf<MdBlock>()
        val para = StringBuilder()
        var code: StringBuilder? = null
        fun flush() { if (para.isNotBlank()) out += MdBlock.Text(para.toString().trim('\n')); para.clear() }
        for (line in src.replace("\r\n", "\n").split('\n')) {
            if (line.trimStart().startsWith("```")) {
                if (code == null) { flush(); code = StringBuilder() } else { out += MdBlock.Code(code.toString().trimEnd('\n')); code = null }
                continue
            }
            if (code != null) { code.append(line).append('\n'); continue }
            if (line.isBlank()) flush() else para.append(line).append('\n')
        }
        code?.let { out += MdBlock.Code(it.toString().trimEnd('\n')) }
        flush()
        return out
    }

    private val INLINE = Regex("""\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)]\((https?://[^)\s]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)""")

    /** Inline marks: **bold**, *italic*, `code`, [links](https://…); headings bold, "- " items as "• ". */
    fun inline(text: String, linkColor: androidx.compose.ui.graphics.Color): AnnotatedString = buildAnnotatedString {
        text.split('\n').forEachIndexed { i, raw ->
            if (i > 0) append('\n')
            var line = raw
            val heading = Regex("^#{1,6}\\s+").find(line)
            if (heading != null) line = line.substring(heading.value.length)
            Regex("^(\\s*)[-*]\\s+").find(line)?.let { line = it.groupValues[1] + "• " + line.substring(it.value.length) }
            val start = length
            var at = 0
            for (m in INLINE.findAll(line)) {
                append(line.substring(at, m.range.first))
                val (b, c, label, url, it2) = m.destructured
                when {
                    b.isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(b) }
                    c.isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp)) { append(c) }
                    url.isNotEmpty() -> withLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)))) { append(label) }
                    else -> withStyle(SpanStyle(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic)) { append(it2) }
                }
                at = m.range.last + 1
            }
            append(line.substring(at))
            if (heading != null) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), start, length)
        }
    }
}

/** `links`: a card's text, whose link lines become buttons (`Primary`: its first one is the card's next action, dark). */
@Composable
fun Markdown(text: String, modifier: Modifier = Modifier, muted: Boolean = false, links: LinkButtons = LinkButtons.Off) {
    val p = LocalPalette.current
    val primaryUrl = if (links == LinkButtons.Primary) Md.linkLines(text).firstOrNull()?.url else null
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (b in Md.blocks(text)) when (b) {
            is MdBlock.Text -> {
                // Lines that are copy lines get their own row; the other lines stay one text, as before.
                val style = if (muted) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodyLarge
                val color = if (muted) p.inkMuted else p.ink
                val run = StringBuilder()
                @Composable fun flushRun() {
                    if (run.isNotEmpty()) Text(Md.inline(run.toString().trimEnd('\n'), p.info), style = style, color = color)
                    run.clear()
                }
                for (line in b.text.split('\n')) {
                    val l = if (links != LinkButtons.Off) Md.linkLine(line) else null
                    if (l != null) {
                        flushRun()
                        LinkButton(l.label, l.url, primary = l.url == primaryUrl)
                        continue
                    }
                    val c = Md.copyLineOf(line)
                    if (c == null) { run.append(line).append('\n'); continue }
                    flushRun()
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        if (c.first.isNotEmpty()) Text(c.first, style = style, color = p.inkFaint)
                        CopyLineRow(c.second)
                    }
                }
                flushRun()
            }
            is MdBlock.Code -> Text(
                b.code,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
                color = p.ink,
                modifier = Modifier.fillMaxWidth().background(p.bubble, RoundedCornerShape(8.dp)).horizontalScroll(rememberScrollState()).padding(10.dp),
            )
        }
    }
}

/** A link of a card as a big button: dark for the card's next action, else outlined. A tap opens it the set way
 *  (Settings › Behavior › Open links); a long press copies the address (for when it will not open here). */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun LinkButton(label: String, url: String, primary: Boolean = false) {
    val p = LocalPalette.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1500); copied = false } }
    val shape = RoundedCornerShape(50)
    Row(
        Modifier.heightIn(min = 40.dp).clip(shape)
            .background(if (primary) p.ink else p.bubble, shape)
            .border(1.dp, if (primary) p.ink else p.line, shape)
            .combinedClickable(
                onClick = { dev.taskdesk.mobile.LinkOpening.open(ctx, url) },
                onLongClick = { clip.setText(AnnotatedString(url)); copied = true },
                onLongClickLabel = "Copy link",
            )
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            if (copied) "Link copied" else label, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = if (primary) p.onInk else p.ink,
        )
        Text("↗", fontSize = 13.sp, color = (if (primary) p.onInk else p.ink).copy(alpha = 0.7f))
    }
}

/** A card's `links` field (older cards, agents that do not put links into the text): the same buttons under the text,
 *  the first dark when `primary`; none the text already shows as a button (web/LinkButtons.tsx `cardLinks`). */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun LinkButtonRow(links: List<Pair<String, String>>, primary: Boolean = false) {
    if (links.isEmpty()) return
    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        links.forEachIndexed { i, (label, url) -> LinkButton(label.ifBlank { Md.shownUrl(url) }, url, primary = primary && i == 0) }
    }
}

/** A copy line: the text on a tinted line, the note muted, the Copy button on the right; a tap on the line copies too. */
@Composable
private fun CopyLineRow(line: CopyLine) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1200); copied = false } }
    val copy = { clip.setText(AnnotatedString(line.code)); copied = true }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 38.dp)
            .background(p.bubble, RoundedCornerShape(8.dp))
            .border(1.dp, p.line, RoundedCornerShape(8.dp))
            .clickable(onClick = copy)
            .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(line.code, fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = p.ink, modifier = Modifier.weight(1f))
        if (line.note.isNotEmpty()) Text(line.note, fontSize = 12.sp, color = p.inkFaint)
        // A word, not an icon: the app ships only the core icon set, which has no copy icon.
        TextButton(onClick = copy, contentPadding = PaddingValues(horizontal = 8.dp)) {
            Text(if (copied) "Copied" else "Copy", fontSize = 12.sp, color = if (copied) p.live else p.inkFaint)
        }
    }
}
