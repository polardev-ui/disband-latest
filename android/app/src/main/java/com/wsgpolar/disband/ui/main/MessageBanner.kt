package com.wsgpolar.disband.ui.main

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.data.MessageBanners
import com.wsgpolar.disband.ui.AvatarImage
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch

/** Draws [MessageBanners.current]: who, what they said, and a line that runs down until it goes. */
@Composable
fun MessageBannerHost(onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            MessageBanners.onScreen = true
            try { awaitCancellation() } finally { MessageBanners.onScreen = false }
        }
    }
    val item by MessageBanners.current.collectAsState()
    item?.let { key(it.id) { BannerCard(it, onOpen, modifier) } }
}

@Composable
private fun BannerCard(item: MessageBanners.Item, onOpen: (String) -> Unit, modifier: Modifier) {
    val palette = LocalPalette.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val shape = RoundedCornerShape(18.dp)
    val flick = with(androidx.compose.ui.platform.LocalDensity.current) { 18.dp.toPx() }
    // 0 is off the top of the screen, 1 is in place.
    val shown = remember { Animatable(0f) }
    val remaining = remember { Animatable(1f) }
    val drag = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        launch { shown.animateTo(1f, spring(dampingRatio = 0.82f, stiffness = 280f)) }
        remaining.animateTo(0f, tween(MessageBanners.DURATION_MS, easing = LinearEasing))
        shown.animateTo(0f, tween(220))
        MessageBanners.dismiss(item.id)
    }
    Row(
        modifier
            .statusBarsPadding()
            .padding(horizontal = 10.dp, vertical = 6.dp)
            .graphicsLayer { translationY = (shown.value - 1f) * 170.dp.toPx() + drag.value.coerceAtMost(8.dp.toPx()) }
            .fillMaxWidth()
            .shadow(14.dp, shape)
            .clip(shape)
            .background(palette.surface)
            .border(1.dp, palette.textPrimary.copy(alpha = 0.08f), shape)
            .drawWithContent {
                drawContent()
                val line = 3.dp.toPx()
                drawRect(palette.accent, Offset(0f, size.height - line), Size(size.width * remaining.value, line))
            }
            .draggable(
                orientation = Orientation.Vertical,
                state = rememberDraggableState { delta -> scope.launch { drag.snapTo(drag.value + delta) } },
                onDragStopped = { velocity ->
                    if (drag.value < -flick || velocity < -600f) {
                        shown.animateTo(0f, tween(160))
                        MessageBanners.dismiss(item.id)
                    } else drag.animateTo(0f)
                },
            )
            .clickable(onClickLabel = "Open chat") {
                MessageBanners.dismiss(item.id)
                item.source?.let(onOpen)
            }
            .heightIn(min = 64.dp)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        AvatarImage(url = item.avatarUrl, name = item.name, size = 40.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(item.name, color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                item.context?.let { Text(it, color = palette.textMuted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            Text(item.text, color = palette.textSecondary, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}
