package com.wsgpolar.disband.ui.chat

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.Squircle

/** The emoji a double tap leaves on a message, kept on this phone. */
object DoubleTapReaction {
    private const val KEY = "double_tap_reaction"
    private const val STANDARD = "👍"

    private fun prefs(context: Context) = context.getSharedPreferences("disband_prefs", Context.MODE_PRIVATE)

    /** Null when double tapping is turned off. */
    fun emoji(context: Context): String? =
        (prefs(context).getString(KEY, STANDARD) ?: STANDARD).takeIf { it.isNotEmpty() }

    fun set(context: Context, emoji: String?) {
        prefs(context).edit().putString(KEY, emoji ?: "").apply()
    }
}

private val choices = listOf(
    "👍", "❤️", "😂", "😮", "😢", "🔥", "🎉", "👀", "😭", "💀", "🙏", "✅",
    "👎", "😍", "🤔", "😡", "💯", "👏", "🤣", "🥲", "😎", "🫡", "✨", "💜",
)

/** Choosing that emoji, from settings. [onChange] gets null for off. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DoubleTapReactionSheet(chosen: String?, onChange: (String?) -> Unit, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    var typed by remember { mutableStateOf("") }
    fun pick(emoji: String?) { onChange(emoji); onDismiss() }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.surface,
    ) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("Double-tap reaction", color = palette.textPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Text("Double tap a message to react with this emoji.", color = palette.textMuted, fontSize = 14.sp)
            choices.chunked(6).forEach { line ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    line.forEach { emoji ->
                        Box(
                            Modifier
                                .weight(1f)
                                .height(48.dp)
                                .clip(Squircle)
                                .background(palette.elevated)
                                .border(2.dp, if (emoji == chosen) palette.accent else Color.Transparent, Squircle)
                                .clickable(role = Role.Button, onClickLabel = "Use $emoji") { pick(emoji) },
                            contentAlignment = Alignment.Center,
                        ) { Text(emoji, fontSize = 22.sp) }
                    }
                }
            }
            BasicTextField(
                value = typed,
                onValueChange = { text ->
                    val emoji = text.trim()
                    if (emoji.isNotEmpty() && unicodeEmojiCount(emoji) == 1) pick(emoji) else typed = ""
                },
                singleLine = true,
                textStyle = TextStyle(color = palette.textPrimary, fontSize = 16.sp),
                cursorBrush = SolidColor(palette.accent),
                modifier = Modifier.fillMaxWidth().clip(Squircle).background(palette.elevated).padding(16.dp),
                decorationBox = { field ->
                    if (typed.isEmpty()) Text("Or type any emoji", color = palette.textMuted, fontSize = 16.sp)
                    field()
                },
            )
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(50.dp)
                    .clip(Squircle)
                    .background(palette.elevated)
                    .clickable(role = Role.Button) { pick(null) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (chosen == null) "Double tap is off" else "Turn off double tap",
                    color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}
