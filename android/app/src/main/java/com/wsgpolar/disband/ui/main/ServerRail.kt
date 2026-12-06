package com.wsgpolar.disband.ui.main

import com.wsgpolar.disband.core.Squircle
import androidx.compose.ui.layout.ContentScale
import coil.compose.AsyncImage
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.zIndex
import com.wsgpolar.disband.data.SpaceDrop
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.core.AppConfig
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.Radii
import com.wsgpolar.disband.core.seeded
import com.wsgpolar.disband.data.RailLayout
import com.wsgpolar.disband.data.Server
import com.wsgpolar.disband.data.ServerFolder
import com.wsgpolar.disband.data.ServerFolders
import com.wsgpolar.disband.data.ServerListState
import com.wsgpolar.disband.data.UserStatus

private val RAIL_WIDTH = 72.dp
private val ICON_SIZE = 48.dp

/**
 * The strip of spaces down the left edge, mirroring iOS ServerRail: the
 * Messages tile on an accent gradient, a hairline, then the spaces, then
 * add/explore. Scrollable, because an account in a dozen spaces overflows any
 * phone.
 */
@Composable
fun ServerRail(
    servers: List<Server>,
    selectedServerId: String?,
    onServerSelected: (Server) -> Unit,
    onInboxSelected: () -> Unit,
    modifier: Modifier = Modifier,
    selfStatus: UserStatus = UserStatus.Offline,
    unreadForServer: (String) -> Int = { 0 },
    onAddServer: () -> Unit = {},
    onExplore: () -> Unit = {},
    /** Unread DMs and group messages, the red count on the Messages tile. */
    inboxBadge: Int = 0,
) {
    val palette = LocalPalette.current
    // Red ping counts per space (get_channel_mention_unread), as on the web.
    val serverMentions by com.wsgpolar.disband.data.ChannelUnreads.serverMentions.collectAsState()
    val badgeFor: (String) -> Int = { id -> (serverMentions[id] ?: 0) + unreadForServer(id) }

    // Folders and order come from the account, so they match the web and
    // desktop. Until they load (or if they can't), spaces show as before.
    var saved by remember { mutableStateOf<Pair<List<ServerFolder>, List<ServerListState>>?>(null) }
    LaunchedEffect(servers.map { it.id }) {
        runCatching { ServerFolders.load() }.getOrNull()?.let { saved = it }
    }
    val layout = remember(servers, saved) {
        saved?.let { (folders, states) -> ServerFolders.layout(servers, folders, states) } ?: RailLayout(servers, emptyList())
    }

    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    // Press and hold a space, then drag it to where it should go.
    val tiles = remember { RailTiles() }
    var held by remember { mutableStateOf<Server?>(null) }
    var heldY by remember { mutableFloatStateOf(0f) }
    val drop = held?.let { space ->
        scroll.value // scrolling under a still finger changes it too
        tiles.drop(space.id, heldY, layout, with(LocalDensity.current) { 8.dp.toPx() })
    }
    LaunchedEffect(drop) { if (drop != null) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val move by rememberUpdatedState { space: Server, target: SpaceDrop ->
        val before = saved
        ServerFolders.move(space.id, target, layout)?.let { slots ->
            val ids = slots.map { it.serverId }.toSet()
            saved = before?.first.orEmpty() to before?.second.orEmpty().filter { it.serverId !in ids } + slots
            scope.launch { runCatching { ServerFolders.save(slots) }.onFailure { saved = before } }
        }
        Unit
    }
    val latestDrop by rememberUpdatedState(drop)
    val edge = with(LocalDensity.current) { 110.dp.toPx() }
    val step = when {
        held == null -> 0
        heldY < edge / 2 -> -1
        heldY > tiles.height - edge -> 1
        else -> 0
    }
    LaunchedEffect(step) {
        while (step != 0) { scroll.scrollBy(step * 14f); withFrameNanos { } }
    }

    Box(modifier.width(RAIL_WIDTH).fillMaxHeight().zIndex(1f).onGloballyPositioned { tiles.rail = it }) {
    Column(
        modifier = Modifier
            .width(RAIL_WIDTH)
            .fillMaxHeight()
            .background(palette.background)
            .verticalScroll(scroll)
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RailButton(
            selected = selectedServerId == null,
            label = if (inboxBadge > 0) "Messages, $inboxBadge unread" else "Messages",
            badge = inboxBadge,
            onClick = onInboxSelected,
        ) {
            Box(
                Modifier
                    .size(ICON_SIZE)
                    .background(Brush.verticalGradient(listOf(palette.accent, palette.accentSoft))),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Filled.Forum,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(19.dp),
                )
                // Own presence dot on the inbox tile, as on iOS.
                if (selfStatus == UserStatus.Online) {
                    Box(
                        Modifier
                            .align(Alignment.BottomEnd)
                            .offset(x = 2.dp, y = 2.dp)
                            .size(14.dp)
                            .clip(CircleShape)
                            .border(2.dp, palette.background, CircleShape)
                            .background(Brand.online),
                    )
                }
            }
        }

        Box(
            Modifier
                .width(26.dp)
                .height(2.dp)
                .clip(CircleShape)
                .background(palette.divider),
        )

        var expanded by remember { mutableStateOf(setOf<String>()) }

        // Shared read state (0229): the small white pill for a space with
        // a channel you haven't read, as on desktop and iOS.
        LaunchedEffect(Unit) { com.wsgpolar.disband.data.ChannelUnreads.start() }
        val unreadServers by com.wsgpolar.disband.data.ChannelUnreads.servers.collectAsState()
        val spaceButton: @Composable (Server) -> Unit = { server ->
            RailButton(
                selected = server.id == selectedServerId,
                label = if (server.id in unreadServers) "${server.name}, unread messages" else server.name,
                badge = badgeFor(server.id),
                unread = server.id in unreadServers,
                onClick = { onServerSelected(server) },
                tile = Modifier
                    .onGloballyPositioned { tiles.places[server.id] = it }
                    .alpha(if (held?.id == server.id) 0.3f else 1f)
                    .pointerInput(server.id) {
                        detectDragGesturesAfterLongPress(
                            onDragStart = { at ->
                                heldY = tiles.top(server.id) + at.y
                                held = server
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            },
                            onDrag = { change, _ ->
                                change.consume()
                                heldY = tiles.top(server.id) + change.position.y
                            },
                            onDragEnd = {
                                latestDrop?.let { move(server, it) }
                                held = null
                            },
                            onDragCancel = { held = null },
                        )
                    }
                    .semantics {
                        val list = layout.folders.firstOrNull { f -> f.second.any { it.id == server.id } }?.second ?: layout.top
                        val index = list.indexOfFirst { it.id == server.id }
                        customActions = listOfNotNull(
                            list.getOrNull(index - 1)?.let { above ->
                                CustomAccessibilityAction("Move up") { move(server, SpaceDrop.Beside(above.id, true)); true }
                            },
                            list.getOrNull(index + 1)?.let { below ->
                                CustomAccessibilityAction("Move down") { move(server, SpaceDrop.Beside(below.id, false)); true }
                            },
                        )
                    },
            ) {
                ServerIcon(server, ICON_SIZE)
            }
        }

        layout.top.forEach { spaceButton(it) }

        layout.folders.forEach { (folder, members) ->
            val open = folder.id in expanded
            val tint = runCatching { Color(android.graphics.Color.parseColor(folder.color)) }.getOrDefault(palette.accent)
            Column(
                Modifier
                    .clip(RoundedCornerShape(Radii.railSquircle))
                    .background(if (open) tint.copy(alpha = 0.18f) else Color.Transparent),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                RailButton(
                    selected = !open && members.any { it.id == selectedServerId },
                    label = if (open) "Close ${folder.name}" else "Open ${folder.name}",
                    badge = if (open) 0 else members.sumOf { badgeFor(it.id) },
                    unread = !open && members.any { it.id in unreadServers },
                    onClick = { expanded = if (open) expanded - folder.id else expanded + folder.id },
                    tile = Modifier
                        .onGloballyPositioned { tiles.places[tileKey(folder)] = it }
                        .then(
                            if (drop == SpaceDrop.Folder(folder.id)) {
                                Modifier.border(3.dp, palette.accent, RoundedCornerShape(Radii.railSquircle))
                            } else Modifier,
                        ),
                ) {
                    Box(
                        Modifier.size(ICON_SIZE).background(tint.copy(alpha = if (open) 0.9f else 0.35f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (open) {
                            Icon(Icons.Filled.Folder, contentDescription = null, tint = Color.White, modifier = Modifier.size(22.dp))
                        } else {
                            // Up to four of its spaces, two by two, like the web.
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                members.take(4).chunked(2).forEach { pair ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                        pair.forEach { ServerIcon(it, 17.dp) }
                                    }
                                }
                            }
                        }
                    }
                }
                if (open) members.forEach { spaceButton(it) }
            }
        }

        RailActionButton(label = "Add a space", tint = Brand.online, onClick = onAddServer) {
            Icon(
                Icons.Filled.Add,
                contentDescription = null,
                tint = Brand.online,
                modifier = Modifier.size(19.dp),
            )
        }

        RailActionButton(label = "Explore spaces", tint = palette.accent, onClick = onExplore) {
            Icon(
                Icons.Filled.Explore,
                contentDescription = null,
                tint = palette.accent,
                modifier = Modifier.size(19.dp),
            )
        }

        // Clears the floating dock so the last space is never trapped under it.
        Spacer(Modifier.height(80.dp))
    }

    // The held space beside the finger, and a line where it will land.
    held?.let { space ->
        tiles.lineY(drop, layout, with(LocalDensity.current) { 5.dp.toPx() })?.let { y ->
            Box(
                Modifier.offset { IntOffset(8.dp.roundToPx(), (y - 2.dp.toPx()).roundToInt()) }
                    .size(56.dp, 4.dp).clip(CircleShape).background(Color.White),
            )
        }
        Box(
            Modifier.wrapContentSize(Alignment.TopStart, unbounded = true)
                .offset { IntOffset(68.dp.roundToPx(), (heldY - 42.dp.toPx()).roundToInt()) }
                .shadow(12.dp, RoundedCornerShape(Radii.railSquircle)),
        ) { ServerIcon(space, 52.dp) }
    }
    }
}

private fun tileKey(folder: ServerFolder) = "folder:${folder.id}"

/** Where each space and folder is on the rail, in the rail's own coordinates. */
private class RailTiles {
    var rail: LayoutCoordinates? = null
    val places = mutableMapOf<String, LayoutCoordinates>()
    val height: Float get() = rail?.size?.height?.toFloat() ?: 0f

    private fun bounds(key: String): Rect? {
        val rail = rail?.takeIf { it.isAttached } ?: return null
        return places[key]?.takeIf { it.isAttached }?.let { rail.localBoundingBoxOf(it, clipBounds = false) }
    }

    fun top(key: String): Float = bounds(key)?.top ?: 0f

    fun drop(id: String, y: Float, layout: RailLayout, slack: Float): SpaceDrop? {
        val (key, at) = places.keys.mapNotNull { k -> bounds(k)?.let { k to it } }
            .minByOrNull { kotlin.math.abs(it.second.center.y - y) } ?: return null
        val folder = layout.folders.firstOrNull { tileKey(it.first) == key }?.first
        if (folder != null) {
            // Just above the first folder is the end of the loose spaces.
            val first = folder.id == layout.folders.first().first.id
            return if (first && y < at.top + slack) SpaceDrop.TopEnd else SpaceDrop.Folder(folder.id)
        }
        return if (key == id) null else SpaceDrop.Beside(key, before = y < at.center.y)
    }

    fun lineY(drop: SpaceDrop?, layout: RailLayout, gap: Float): Float? = when (drop) {
        is SpaceDrop.Beside -> bounds(drop.id)?.let { if (drop.before) it.top - gap else it.bottom + gap }
        SpaceDrop.TopEnd -> layout.folders.firstOrNull()?.let { bounds(tileKey(it.first)) }?.let { it.top - gap }
        is SpaceDrop.Folder, null -> null
    }
}

/**
 * One space: a squircle with the white marker on the leading edge. Pressing
 * scales the tile to 0.92, matching the iOS spring.
 */
@Composable
private fun RailButton(
    selected: Boolean,
    label: String,
    onClick: () -> Unit,
    badge: Int = 0,
    unread: Boolean = false,
    tile: Modifier = Modifier,
    icon: @Composable () -> Unit,
) {
    val palette = LocalPalette.current
    val pillHeight by animateDpAsState(if (selected) 38.dp else if (unread) 8.dp else 0.dp, label = "railPill")
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.92f else 1f, label = "railScale")

    Box(
        Modifier.width(RAIL_WIDTH).height(ICON_SIZE),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .align(Alignment.CenterStart)
                .padding(start = 2.dp)
                .width(4.dp)
                .height(pillHeight)
                .clip(CircleShape)
                .background(Color.White),
        )
        Box(
            Modifier
                .size(ICON_SIZE)
                .then(tile)
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                }
                .clip(RoundedCornerShape(Radii.railSquircle))
                .clickable(
                    interactionSource = interaction,
                    indication = null,
                    onClickLabel = label,
                    onClick = onClick,
                ),
        ) {
            icon()
        }
        // Outside the clipped tile, so the count isn't cut off with it.
        if (badge > 0) {
            Box(Modifier.size(ICON_SIZE)) { RailBadge(count = badge, strokeColor = palette.background) }
        }
    }
}

/** Action tile (add / explore) on the surface colour. */
@Composable
private fun RailActionButton(
    label: String,
    tint: Color,
    onClick: () -> Unit,
    icon: @Composable () -> Unit,
) {
    val palette = LocalPalette.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.92f else 1f, label = "railActionScale")

    Box(
        Modifier
            .size(ICON_SIZE)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(Squircle)
            .background(palette.surface)
            .clickable(
                interactionSource = interaction,
                indication = null,
                onClickLabel = label,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        icon()
    }
}

/** Unread count on a tile's corner, with a ring in the rail's colour so it reads as cut out. */
@Composable
private fun BoxScope.RailBadge(count: Int, strokeColor: Color) {
    Box(
        Modifier
            .align(Alignment.BottomEnd)
            .offset(x = 7.dp, y = 5.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(strokeColor)
            .padding(3.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(Brand.dnd)
            .defaultMinSize(minWidth = 18.dp, minHeight = 18.dp)
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (count > 99) "99+" else "$count",
            color = Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
    }
}

@Composable
private fun ServerIcon(server: Server, size: androidx.compose.ui.unit.Dp) {
    if (server.iconUrl != null) {
        AsyncImage(
            model = AppConfig.iconThumb(server.iconUrl),
            imageLoader = com.wsgpolar.disband.ui.chat.rememberAnimatedImageLoader(),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(size).clip(Squircle),
        )
    } else {
        Box(
            Modifier.size(size).clip(Squircle).background(Color.seeded(server.id)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                initials(server.name),
                color = Color.White,
                fontSize = if (size < 30.dp) 7.sp else 15.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

private fun initials(name: String): String =
    name.trim().split(" ").filter { it.isNotBlank() }.take(2)
        .joinToString("") { it.first().uppercase() }
        .ifEmpty { "?" }
