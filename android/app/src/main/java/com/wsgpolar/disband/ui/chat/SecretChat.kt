package com.wsgpolar.disband.ui.chat

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.core.DisbandSupabase
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.ui.components.TextButton
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Secret DMs (migration 0311): messages disappear. This is not end-to-end
 * encryption, and the copy never says it is.
 */
enum class SecretMode(val raw: String, val label: String) {
    Off("off", "Off"),
    Leave("leave", "When you leave the chat"),
    OneDay("1d", "After 1 day"),
    TwoDays("2d", "After 2 days"),
    Week("7d", "After 1 week");

    val summary: String get() =
        if (this == Leave) "messages disappear when you leave" else "messages disappear ${label.lowercase()}"

    companion object { fun of(raw: String?) = entries.firstOrNull { it.raw == raw } ?: Off }
}

@Serializable
private data class SecretRow(
    @SerialName("secret_mode") val mode: String? = null,
    @SerialName("secret_set_by") val setBy: String? = null,
)

object SecretChatApi {
    suspend fun load(threadId: String): Pair<SecretMode, String?>? = runCatching {
        val row = DisbandSupabase.client.from("dm_threads")
            .select(Columns.raw("secret_mode, secret_set_by")) { filter { eq("id", threadId) } }
            .decodeSingle<SecretRow>()
        SecretMode.of(row.mode) to row.setBy
    }.getOrNull()

    suspend fun set(threadId: String, mode: SecretMode): Boolean = runCatching {
        DisbandSupabase.postgrest.rpc("dm_set_secret_mode", buildJsonObject {
            put("p_thread", threadId); put("p_mode", mode.raw)
        })
    }.isSuccess

    suspend fun leave(threadId: String) {
        runCatching { DisbandSupabase.postgrest.rpc("dm_secret_leave", buildJsonObject { put("p_thread", threadId) }) }
    }
}

/**
 * Swiping up past the newest message. That is the opposite end of the list
 * from loading older messages, so the two never compete.
 */
class SecretPull(private val view: View, private val onToggle: () -> Unit) : NestedScrollConnection {
    var pulled by mutableFloatStateOf(0f)
        private set
    private val threshold = 320f
    val progress: Float get() = (pulled / threshold).coerceIn(0f, 1f)
    private var stage = 0

    private fun update(next: Float) {
        pulled = next.coerceAtLeast(0f)
        val s = if (pulled >= threshold) 2 else if (pulled > 40f) 1 else 0
        if (s != stage) {
            when {
                s == 1 && stage == 0 -> view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                s == 2 -> view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                s == 1 && stage == 2 -> view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            }
            stage = s
        }
    }

    // Swiping up past the newest message: an upward drag (negative y) that
    // the reversed list can't use because it is already at the newest end.
    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        // Dragging back down first undoes the pull.
        if (source == NestedScrollSource.UserInput && pulled > 0f && available.y > 0f) {
            val take = minOf(available.y, pulled)
            update(pulled - take)
            return Offset(0f, take)
        }
        return Offset.Zero
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (source == NestedScrollSource.UserInput && available.y < 0f) {
            update(pulled - available.y * 0.6f)
            return Offset(0f, available.y)
        }
        return Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        if (stage == 2) {
            view.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
            onToggle()
        }
        val wasPulling = pulled > 0f
        stage = 0
        pulled = 0f
        return if (wasPulling) available else Velocity.Zero
    }
}

@Composable
fun SecretPullIndicator(pull: SecretPull, modeOn: Boolean) {
    val palette = LocalPalette.current
    val p = pull.progress
    if (p <= 0f) return
    val armed = p >= 1f
    val scale by animateFloatAsState(if (armed) 1.15f else 0.75f + 0.25f * p, label = "ghost")
    Column(
        Modifier.fillMaxWidth().padding(bottom = 12.dp).graphicsLayer { alpha = (p * 1.6f).coerceAtMost(1f) },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (armed) Text("👻", fontSize = 28.sp, modifier = Modifier.graphicsLayer { scaleX = scale; scaleY = scale })
        else Icon(
            Icons.Filled.ArrowUpward, contentDescription = null, tint = palette.textMuted,
            modifier = Modifier.size(28.dp).graphicsLayer { scaleX = scale; scaleY = scale },
        )
        Text(
            when {
                !armed -> "Keep pulling up for Secret Chat"
                modeOn -> "Let go to turn off Secret Chat"
                else -> "Let go for Secret Chat"
            },
            color = if (armed) Color(0xFFA78BFA) else palette.textMuted, fontSize = 12.sp,
        )
    }
}

@Composable
fun SecretChatBanner(mode: SecretMode, byName: String, onClick: () -> Unit) {
    if (mode == SecretMode.Off) return
    Row(
        Modifier.fillMaxWidth().background(Color(0x22A78BFA)).clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.VisibilityOff, null, tint = Color(0xFFC4B5FD), modifier = Modifier.size(14.dp))
        Spacer(Modifier.width(8.dp))
        Text("$byName turned on Secret Chat · ${mode.summary}", color = Color(0xFFC4B5FD), fontSize = 12.sp)
    }
}

@Composable
fun SecretChatSettingsDialog(current: SecretMode, onPick: (SecretMode) -> Unit, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Secret Chat") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Delete messages", color = palette.textMuted, fontSize = 13.sp)
                SecretMode.entries.forEach { m ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(m) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = m == current, onClick = { onPick(m) })
                        Text(m.label, color = palette.textPrimary)
                    }
                }
                Text(
                    "Messages disappear for both of you. With “When you leave the chat”, they vanish for you when you leave, and are deleted for good once you have both left. Messages disappear; they are not encrypted, and the other person can still take screenshots.",
                    color = palette.textMuted, fontSize = 12.sp,
                )
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}
