package com.wsgpolar.disband.core

import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.ui.unit.em
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.PlatformTextStyle
import android.content.Context
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.data.UserStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

/**
 * Theme registry mirroring `ios/DisbandiOS/Theme/Palette.swift` and the web
 * app's `[data-theme]` blocks. Ids and plan gating must stay in step with the
 * web app since the choice is stored on `profiles.theme`.
 */
enum class ThemeId(val raw: String) {
    Dark("dark"),
    Midnight("midnight"),
    Light("light"),
    Sunset("sunset"),
    Ocean("ocean"),
    RoseGold("rose-gold"),
    Plasma("plasma"),
    Nord("nord"),
    // Added on the web later; an account on one of these got Dark on a phone.
    Graphite("graphite"),
    Forest("forest"),
    Cobalt("cobalt"),
    Ember("ember"),
    Parchment("parchment"),
    Porcelain("porcelain"),
    Orchid("orchid"),
    Copper("copper"),
    Dusk("dusk");

    companion object {
        fun from(raw: String?): ThemeId? = entries.firstOrNull { it.raw == raw }
    }
}

data class Palette(
    /** --bg-tertiary */
    val background: Color,
    /** --bg-secondary */
    val surface: Color,
    /** --bg-primary */
    val surfaceRaised: Color,
    /** --interactive-hover */
    val elevated: Color,
    /** --brand */
    val accent: Color,
    val accentSoft: Color,
    /** --text-normal */
    val textPrimary: Color,
    val textSecondary: Color,
    /** --text-muted */
    val textMuted: Color,
    val divider: Color,
    val isDark: Boolean,
)

/** The accent, lifted where it is too dark to read as words. The same mix as iOS. */
val Palette.accentText: Color get() = androidx.compose.ui.graphics.lerp(accent, textPrimary, 0.55f)

data class ThemeDefinition(
    val id: ThemeId,
    val label: String,
    val detail: String,
    val palette: Palette,
)

@Suppress("DEPRECATION")
object Themes {
    /**
     * Builds a colour from a hex literal.
     *
     * `Color(Int)` reads its argument as ARGB, so a plain six-digit RGB value
     * like 0x1E1F22 arrives as 0x001E1F22 — alpha zero, completely
     * transparent. Every palette entry is written in the six-digit form, which
     * made the whole app invisible: text, backgrounds and dividers all painted
     * nothing, leaving the window background showing through.
     *
     * A value with no alpha byte is therefore made opaque. Anything that
     * already carries one is passed through, so a deliberately translucent
     * colour still works.
     */
    fun color(hex: Long): Color {
        val argb = if (hex <= 0xFFFFFFL) hex or 0xFF000000L else hex
        return Color(argb.toInt())
    }

    val all: List<ThemeDefinition> = listOf(
        ThemeDefinition(
            ThemeId.Dark, "Disband Dark", "The desktop app's own colours",
            Palette(
                background = color(0x141217), surface = color(0x1A181E),
                surfaceRaised = color(0x1F1D23), elevated = color(0x26232B),
                accent = color(0x4641D9), accentSoft = color(0x3A35C2),
                textPrimary = color(0xF4F4F6), textSecondary = color(0xCECBD4),
                textMuted = color(0x9D97AA), divider = color(0x2C2932), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Midnight, "AMOLED", "Pure black for OLED displays",
            Palette(
                background = color(0x050506), surface = color(0x0A0A0B),
                surfaceRaised = color(0x060607), elevated = color(0x1A1B1E),
                accent = color(0x5865F2), accentSoft = color(0x4752C4),
                textPrimary = color(0xF2F3F5), textSecondary = color(0xB5BAC1),
                textMuted = color(0x949BA4), divider = color(0x2E3035), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Light, "Disband Light", "Bright and clean",
            Palette(
                background = color(0xE3E5E8), surface = color(0xF2F3F5),
                surfaceRaised = color(0xFFFFFF), elevated = color(0xE3E5E8),
                accent = color(0x5865F2), accentSoft = color(0x4752C4),
                textPrimary = color(0x313338), textSecondary = color(0x4E5058),
                textMuted = color(0x5C5E66), divider = color(0xD4D7DC), isDark = false,
            ),
        ),
        ThemeDefinition(
            ThemeId.Sunset, "Sunset", "Warm tones, pink accent",
            Palette(
                background = color(0x181214), surface = color(0x231C1E),
                surfaceRaised = color(0x2A2224), elevated = color(0x32282B),
                accent = color(0xEB459E), accentSoft = color(0xC23884),
                textPrimary = color(0xF2E8E4), textSecondary = color(0xCBB6B0),
                textMuted = color(0xA8948E), divider = color(0x3F3538), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Ocean, "Ocean", "Cool blues, teal accent",
            Palette(
                background = color(0x0D1B2A), surface = color(0x1B2838),
                surfaceRaised = color(0x1B2A3A), elevated = color(0x1F3042),
                accent = color(0x2DD4BF), accentSoft = color(0x24A99A),
                textPrimary = color(0xE2E8F0), textSecondary = color(0xB6C2D1),
                textMuted = color(0x94A3B8), divider = color(0x334155), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.RoseGold, "Rose Gold", "Elegant rose tones, gold accent",
            Palette(
                background = color(0x1C1415), surface = color(0x2C1D1F),
                surfaceRaised = color(0x332224), elevated = color(0x3D282B),
                accent = color(0xF5A0B8), accentSoft = color(0xCC8399),
                textPrimary = color(0xFCE7F0), textSecondary = color(0xE0BECD),
                textMuted = color(0xC9A0B0), divider = color(0x4A3035), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Plasma, "Plasma", "Deep purple with vibrant magenta",
            Palette(
                background = color(0x0E0A16), surface = color(0x1A0F2E),
                surfaceRaised = color(0x1F1137), elevated = color(0x281A40),
                accent = color(0xC77DFF), accentSoft = color(0xA463D6),
                textPrimary = color(0xEADAFF), textSecondary = color(0xC0A9DA),
                textMuted = color(0x9D7CBF), divider = color(0x2D1B45), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Nord, "Nord", "Arctic blues, frost accent",
            Palette(
                background = color(0x2E3440), surface = color(0x3B4252),
                surfaceRaised = color(0x434C5E), elevated = color(0x4C566A),
                accent = color(0x88C0D0), accentSoft = color(0x6E9DAC),
                textPrimary = color(0xECEFF4), textSecondary = color(0xCBD2DC),
                textMuted = color(0xA5ABB6), divider = color(0x4C566A), isDark = true,
            ),
        ),        ThemeDefinition(
            ThemeId.Graphite, "Graphite", "A quiet charcoal workspace with warm silver accents",
            Palette(
                background = color(0x0D0E0F), surface = color(0x18191B),
                surfaceRaised = color(0x222426), elevated = color(0x393C3E),
                accent = color(0xBEC3C9), accentSoft = color(0x9B9FA4),
                textPrimary = color(0xF3F4F5), textSecondary = color(0xD2D4D8),
                textMuted = color(0xB1B5BC), divider = color(0x3A3D41), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Forest, "Forest", "Pine surfaces and a fresh fern accent",
            Palette(
                background = color(0x0C1713), surface = color(0x13251D),
                surfaceRaised = color(0x1C3026), elevated = color(0x2C4638),
                accent = color(0x85C59F), accentSoft = color(0x6DA283),
                textPrimary = color(0xE5F3E9), textSecondary = color(0xC4D8CC),
                textMuted = color(0xA3BEAE), divider = color(0x354D40), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Cobalt, "Cobalt", "Deep ink with crisp electric blue details",
            Palette(
                background = color(0x0A1125), surface = color(0x111D37),
                surfaceRaised = color(0x182647), elevated = color(0x293A63),
                accent = color(0x8CAEFF), accentSoft = color(0x728FD3),
                textPrimary = color(0xEDF2FF), textSecondary = color(0xCCD6EE),
                textMuted = color(0xAABADD), divider = color(0x33476B), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Ember, "Ember", "Charred brown, terracotta and warm cream",
            Palette(
                background = color(0x1B100D), surface = color(0x2A1A14),
                surfaceRaised = color(0x35241C), elevated = color(0x50372B),
                accent = color(0xECA580), accentSoft = color(0xC28769),
                textPrimary = color(0xFFF0E3), textSecondary = color(0xE7D0C2),
                textMuted = color(0xCFB1A1), divider = color(0x554034), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Parchment, "Parchment", "Warm paper, sepia ink and library green",
            Palette(
                background = color(0xDED6C6), surface = color(0xEEE8DC),
                surfaceRaised = color(0xFAF5E9), elevated = color(0xDCE0D2),
                accent = color(0x35664F), accentSoft = color(0x577C67),
                textPrimary = color(0x342F27), textSecondary = color(0x50483E),
                textMuted = color(0x6C6254), divider = color(0xC9BEAC), isDark = false,
            ),
        ),
        ThemeDefinition(
            ThemeId.Porcelain, "Porcelain", "Cool white surfaces with a precise blue accent",
            Palette(
                background = color(0xDCE5ED), surface = color(0xECF1F7),
                surfaceRaised = color(0xFAFCFE), elevated = color(0xDBE4F0),
                accent = color(0x295E9E), accentSoft = color(0x4D79AE),
                textPrimary = color(0x22344A), textSecondary = color(0x3A4C62),
                textMuted = color(0x53657A), divider = color(0xBDCBD9), isDark = false,
            ),
        ),
        ThemeDefinition(
            ThemeId.Orchid, "Orchid", "Muted plum with lavender highlights",
            Palette(
                background = color(0x1C1421), surface = color(0x2A1E32),
                surfaceRaised = color(0x36263F), elevated = color(0x4E3B58),
                accent = color(0xD4AFE9), accentSoft = color(0xAF90C1),
                textPrimary = color(0xF8EDFF), textSecondary = color(0xE0CEEA),
                textMuted = color(0xC8B0D5), divider = color(0x533D60), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Copper, "Copper", "Slate blue with burnished copper details",
            Palette(
                background = color(0x11191D), surface = color(0x1D2A31),
                surfaceRaised = color(0x26363F), elevated = color(0x43494A),
                accent = color(0xE6B28B), accentSoft = color(0xBB9375),
                textPrimary = color(0xEEF4F7), textSecondary = color(0xCFDAE0),
                textMuted = color(0xB0C1CA), divider = color(0x435762), isDark = true,
            ),
        ),
        ThemeDefinition(
            ThemeId.Dusk, "Dusk", "Dark charcoal with warm cream accents, like a late-evening Monokai",
            Palette(
                background = color(0x16140D), surface = color(0x1E1C13),
                surfaceRaised = color(0x282519), elevated = color(0x333021),
                accent = color(0xC4B46A), accentSoft = color(0x9C8E52),
                textPrimary = color(0xF3ECD2), textSecondary = color(0xCFC3A3),
                textMuted = color(0xA89B7A), divider = color(0x3A3627), isDark = true,
            ),
        ),
    )

    val freeThemeIds: Set<ThemeId> = setOf(
        ThemeId.Dark, ThemeId.Midnight, ThemeId.Light, ThemeId.Sunset,
        ThemeId.Graphite, ThemeId.Forest, ThemeId.Cobalt, ThemeId.Ember,
        ThemeId.Parchment, ThemeId.Porcelain, ThemeId.Orchid, ThemeId.Copper, ThemeId.Dusk,
    )

    fun definition(id: ThemeId): ThemeDefinition = all.firstOrNull { it.id == id } ?: all[0]
}

/** Holds the active theme and persists it locally + to the profile. */
class ThemeManager(context: Context) {
    private val prefs = context.getSharedPreferences("disband_theme", Context.MODE_PRIVATE)

    private val _themeId = MutableStateFlow(ThemeId.from(prefs.getString("theme", null)) ?: ThemeId.Dark)
    val themeId: StateFlow<ThemeId> = _themeId

    val palette: StateFlow<Palette> = _themeId.map { Themes.definition(it).palette }
        .stateIn(kotlinx.coroutines.CoroutineScope(Dispatchers.Main.immediate), kotlinx.coroutines.flow.SharingStarted.Eagerly, Themes.definition(_themeId.value).palette)

    fun setTheme(value: ThemeId) {
        _themeId.value = value
        prefs.edit().putString("theme", value.raw).apply()
    }

    fun adopt(profileTheme: String?) {
        val id = ThemeId.from(profileTheme) ?: return
        if (id != _themeId.value) {
            _themeId.value = id
            prefs.edit().putString("theme", id.raw).apply()
        }
    }
}

val LocalThemeManager = staticCompositionLocalOf<ThemeManager?> { null }
val LocalPalette = staticCompositionLocalOf { Themes.definition(ThemeId.Dark).palette }

/** Applies the active theme as a Material3 ColorScheme and provides the palette. */
@Composable
fun DisbandTheme(content: @Composable () -> Unit) {
    val themeManager = LocalThemeManager.current
    val palette = if (themeManager != null) {
        themeManager.palette.collectAsState().value
    } else {
        Themes.definition(ThemeId.Dark).palette
    }
    CompositionLocalProvider(
        LocalPalette provides palette,
    ) {
        androidx.compose.material3.MaterialTheme(
            colorScheme = disbandColorScheme(palette),
            typography = AppTypography,
            content = content,
        )
    }
}

/**
 * Material's defaults give every label a 24sp line and wide letter spacing,
 * whatever its size: that is what cut off badges and guild tags, made unread
 * counts tall ovals and left words in the middle of nowhere. Lines here
 * follow the text's own size.
 */
private val AppTypography = androidx.compose.material3.Typography().run {
    fun TextStyle.even() = copy(
        lineHeight = 1.3.em,
        letterSpacing = 0.sp,
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    copy(
        displayLarge = displayLarge.even(), displayMedium = displayMedium.even(), displaySmall = displaySmall.even(),
        headlineLarge = headlineLarge.even(), headlineMedium = headlineMedium.even(), headlineSmall = headlineSmall.even(),
        titleLarge = titleLarge.even(), titleMedium = titleMedium.even(), titleSmall = titleSmall.even(),
        bodyLarge = bodyLarge.even(), bodyMedium = bodyMedium.even(), bodySmall = bodySmall.even(),
        labelLarge = labelLarge.even(), labelMedium = labelMedium.even(), labelSmall = labelSmall.even(),
    )
}

/** Presence/destructive/badge colours are fixed; they must not drift per theme. */
object Brand {
    val online = Color(0xFF23A55A)
    val idle = Color(0xFFF0B232)
    val dnd = Color(0xFFF23F43)
    val danger = Color(0xFFDA373C)
    /** Verified-space seal. */
    val verified = Color(0xFF38BDF8)
    /** Aero gold accent (badges, highlights). */
    val gold = Color(0xFFFEE75C)
}

/**
 * Typography tokens mirroring `ios/DisbandiOS/Theme/Theme.swift`. Screens
 * should adopt these instead of hand-picking sizes so the whole app stays in
 * step with iOS.
 */
object DisbandType {
    val largeTitle = TextStyle(fontSize = 30.sp, fontWeight = FontWeight.Bold, lineHeight = 36.sp)
    val panelTitle = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold)
    val sectionHeader = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
    val body = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Medium)
    val secondary = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    val caption = TextStyle(fontSize = 12.sp)
}

/**
 * Corner-radius tokens. Capsules (half of the element's height) are used for
 * pills, badges and the dock; the fixed values here cover everything else.
 */
object Radii {
    val card = 22.dp
    val hero = 26.dp
    val notes = 20.dp
    val sheet = 32.dp
    val press = 12.dp
    val pressLarge = 14.dp
    val iconTile = 9.dp
    /** The spaces panel rounds its top-leading corner only (uneven rounding). */
    val panelTopLeading = 28.dp
    /** Rail selection morph target: circle when idle, 16dp squircle when selected. */
    val railSquircle = 16.dp
}

/** Row and screen spacing tokens shared across the shell. */
object ShellMetrics {
    val rowMinHeight = 52.dp
    val rowHPadding = 14.dp
    val iconTextGap = 12.dp
    val screenHPadding = 18.dp
    /** Extra bottom clearance every list carries so the floating dock never covers content. */
    val listBottomMargin = 84.dp
}

/** What a list leaves free at the end, so its last row clears the dock on any phone, buttons or gestures. */
@Composable
fun dockClearance(): androidx.compose.ui.unit.Dp =
    WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + ShellMetrics.listBottomMargin

fun UserStatus.color(palette: Palette): Color = when (this) {
    UserStatus.Online -> Brand.online
    UserStatus.Idle -> Brand.idle
    UserStatus.Dnd -> Brand.dnd
    UserStatus.Offline -> palette.textMuted
}

/** Stable color derived from an arbitrary string (avatar fallback). */
fun Color.Companion.seeded(seed: String): Color {
    val palette = listOf(
        0x4641D9L, 0xEB459EL, 0xED4245L, 0xFAA61AL,
        0x57F287L, 0x3BA55CL, 0x9B59B6L, 0x1ABC9CL, 0xE67E22L,
    )
    var hash = 5381L
    for (b in seed.encodeToByteArray()) {
        hash = ((hash shl 5) + hash) + b
    }
    return Themes.color(palette[Math.floorMod(hash, palette.size.toLong()).toInt()])
}

@Composable
fun disbandColorScheme(palette: Palette): ColorScheme = if (palette.isDark) {
    darkColorScheme(
        primary = palette.accent,
        onPrimary = Color.White,
        primaryContainer = palette.accentSoft,
        onPrimaryContainer = Color.White,
        secondary = palette.accentSoft,
        background = palette.background,
        onBackground = palette.textPrimary,
        surface = palette.surface,
        onSurface = palette.textPrimary,
        onSurfaceVariant = palette.textSecondary,
        outline = palette.divider,
        outlineVariant = palette.divider,
        error = Brand.danger,
    )
} else {
    lightColorScheme(
        primary = palette.accent,
        onPrimary = Color.White,
        primaryContainer = palette.accentSoft,
        onPrimaryContainer = Color.White,
        secondary = palette.accentSoft,
        background = palette.background,
        onBackground = palette.textPrimary,
        surface = palette.surface,
        onSurface = palette.textPrimary,
        onSurfaceVariant = palette.textSecondary,
        outline = palette.divider,
        outlineVariant = palette.divider,
        error = Brand.danger,
    )
}

@Composable
fun DisbandThemeProvider(themeManager: ThemeManager, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalThemeManager provides themeManager) {
        content()
    }
}