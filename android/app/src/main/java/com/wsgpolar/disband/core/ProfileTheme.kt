package com.wsgpolar.disband.core

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance

/**
 * Someone's profile in the two colours they chose, as on the web
 * (`getProfileCardTheme` in `src/lib/profileColor.ts`) and iOS: each mixed
 * into the app's background only as far as the words on top stay readable.
 */
class ProfileTheme(val palette: Palette, val brush: Brush)

/** Null unless both colours are set: one alone leaves the app's own look. */
fun Palette.profileTheme(first: String?, second: String?): ProfileTheme? {
    val c1 = parseHexColor(first) ?: return null
    val c2 = parseHexColor(second) ?: return null
    fun tone(colour: Color, start: Float): Color {
        var weight = start
        var mixed = background.mixedWith(colour, weight)
        while (weight > 0.18f && (if (isDark) mixed.luminance() > 0.1f else mixed.luminance() < 0.55f)) {
            weight -= 0.025f
            mixed = background.mixedWith(colour, weight)
        }
        return mixed
    }
    val top = tone(c1, 0.38f)
    val ink = if (isDark) Color.White else textPrimary
    return ProfileTheme(
        palette = copy(
            surface = top,
            elevated = if (isDark) Color.Black.copy(alpha = 0.26f) else Color.White.copy(alpha = 0.45f),
            accent = if (isDark == (c1.luminance() > 0.25f)) c1 else ink,
            textPrimary = ink,
            textSecondary = ink.copy(alpha = 0.86f),
            textMuted = ink.copy(alpha = 0.7f),
            divider = ink.copy(alpha = 0.1f),
        ),
        brush = Brush.verticalGradient(listOf(top, tone(c2, 0.34f))),
    )
}

fun parseHexColor(value: String?): Color? =
    value?.takeIf { it.isNotBlank() }?.let { runCatching { Color(android.graphics.Color.parseColor(it.trim())) }.getOrNull() }

/** Mixed in sRGB like the web; Compose's own lerp works in another colour space. */
private fun Color.mixedWith(other: Color, weight: Float) = Color(
    red = red + (other.red - red) * weight,
    green = green + (other.green - green) * weight,
    blue = blue + (other.blue - blue) * weight,
)
