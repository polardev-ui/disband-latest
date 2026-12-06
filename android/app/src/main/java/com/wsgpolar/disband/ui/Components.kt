package com.wsgpolar.disband.ui

import android.graphics.drawable.Animatable
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.wsgpolar.disband.core.AppConfig
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.seeded
import com.wsgpolar.disband.ui.chat.rememberAnimatedImageLoader

/** Round avatar with a stable seeded fallback colour, mirroring the iOS AvatarView. */
@Composable
fun AvatarImage(
    url: String?,
    name: String,
    size: Dp = 40.dp,
    modifier: Modifier = Modifier,
    presence: Color? = null,
    /** Cut-out around the presence dot; match whatever the avatar sits on. */
    ring: Color = LocalPalette.current.background,
    /** Offline reads as a hollow ring rather than a solid grey dot. */
    hollow: Boolean = false,
    /** An equipped avatar decoration (shop item id); see [AvatarDecoration]. */
    decoration: String? = null,
) {
    Box(modifier, contentAlignment = Alignment.Center) {
        if (url.isNullOrBlank()) {
            Box(
                Modifier.size(size).clip(CircleShape).background(Color.seeded(name)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    name.firstOrNull()?.uppercase() ?: "?",
                    color = Color.White,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = (size.value * 0.4f).sp,
                )
            }
        } else {
            AsyncImage(
                model = url,
                contentDescription = name,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(size).clip(CircleShape),
            )
        }
        AvatarDecoration(decoration, avatarSize = size)
        if (presence != null) {
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .size((size.value * 0.30f).dp)
                    .clip(CircleShape)
                    .background(ring)
                    .padding((size.value * 0.06f).coerceAtLeast(2f).dp),
            ) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .clip(CircleShape)
                        .background(presence),
                ) {
                    if (hollow) {
                        Box(
                            Modifier
                                .fillMaxSize()
                                .padding((size.value * 0.055f).coerceAtLeast(2f).dp)
                                .clip(CircleShape)
                                .background(ring),
                        )
                    }
                }
            }
        }
    }
}

/**
 * An avatar decoration, in art the web exports to /decorations and centred on
 * the photo, so it reaches past it on every side as it does on desktop. Takes
 * up no room itself: place it centred on the photo, outside any clip.
 *
 * Profile-sized avatars play a film of the decoration's hover performance,
 * where it has one; everywhere else it's a still.
 */
@Composable
fun AvatarDecoration(itemId: String?, avatarSize: Dp, modifier: Modifier = Modifier) {
    if (itemId.isNullOrBlank()) return
    val art = "${AppConfig.WEB_APP_URL}/decorations/$itemId"
    val context = LocalContext.current
    val playsFilm = avatarSize >= 80.dp && Build.VERSION.SDK_INT >= 28 && remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    var filmReady by remember(itemId) { mutableStateOf(false) }
    Box(modifier.centredOverflow(), contentAlignment = Alignment.Center) {
        AsyncImage(
            model = "$art.png",
            contentDescription = null,
            contentScale = ContentScale.Fit,
            alpha = if (playsFilm && filmReady) 0f else 1f,
            modifier = Modifier.size(avatarSize * 2),
        )
        if (playsFilm) {
            // Pieces swing out further than the still reaches, so it's a wider picture.
            AsyncImage(
                model = "$art.webp",
                imageLoader = rememberAnimatedImageLoader(),
                contentDescription = null,
                contentScale = ContentScale.Fit,
                alpha = if (filmReady) 1f else 0f,
                onSuccess = { filmReady = it.result.drawable is Animatable },
                modifier = Modifier.size(avatarSize * 8 / 3),
            )
        }
    }
}

/** Measures at its own size but reports none, drawing centred on where it's placed. */
private fun Modifier.centredOverflow() = layout { measurable, _ ->
    val content = measurable.measure(Constraints())
    layout(0, 0) { content.place(-content.width / 2, -content.height / 2) }
}
