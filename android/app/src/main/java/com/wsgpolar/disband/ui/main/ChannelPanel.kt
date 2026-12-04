package com.wsgpolar.disband.ui.main

import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Videocam
import com.wsgpolar.disband.core.Squircle
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material.icons.filled.Podcasts
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.Radii
import com.wsgpolar.disband.core.ShellMetrics
import com.wsgpolar.disband.data.Channel
import com.wsgpolar.disband.data.ChannelCategory
import com.wsgpolar.disband.data.ChannelType
import com.wsgpolar.disband.data.Server
import com.wsgpolar.disband.ui.AvatarImage

/**
 * One occupant of a voice channel, for the live member strip under a voice
 * row. `speaking` drives the green ring, matching iOS.
 */
data class VoiceOccupant(
    val id: String,
    val name: String,
    val avatarUrl: String? = null,
    val speaking: Boolean = false,
    val muted: Boolean = false,
    val deafened: Boolean = false,
    val camera: Boolean = false,
    val sharing: Boolean = false,
    val profile: com.wsgpolar.disband.data.Profile? = null,
    /** False for a stage's audience, who are counted but not pictured. */
    val onStage: Boolean = true,
)

/**
 * A server's channels, grouped by category — the Android counterpart of iOS
 * ChannelPanel: a banner header carrying the space's name, Invite and Members,
 * then collapsible category sections.
 */
@Composable
fun ChannelPanel(
    server: Server?,
    categories: List<ChannelCategory>,
    channels: List<Channel>,
    selectedChannelId: String?,
    onChannelSelected: (Channel) -> Unit,
    onInvite: () -> Unit = {},
    onMembers: () -> Unit = {},
    onOverflow: () -> Unit = {},
    modifier: Modifier = Modifier,
    occupantsFor: (Channel) -> List<VoiceOccupant> = { emptyList() },
) {
    val palette = LocalPalette.current
    // Survives rotation — losing every collapsed section on rotate read as broken.
    var collapsed by rememberSaveable { mutableStateOf(emptySet<String>()) }
    val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

    // Channels in no category come first and un-headed, as on iOS.
    val uncategorised = channels.filter { it.categoryId == null }.sortedBy { it.position }
    val sections = categories.sortedBy { it.position }
        .map { it to channels.inCategory(it) }
        .filter { (_, inside) -> inside.isNotEmpty() }

    LazyColumn(
        // The SpacesView panel supplies the surface background.
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = navBottom + ShellMetrics.listBottomMargin),
    ) {
        if (server != null) {
            item(key = "header") { ServerHeader(server, onInvite, onMembers, onOverflow) }
        }

        if (channels.isEmpty()) {
            item(key = "empty") {
                Column(
                    Modifier.fillMaxWidth().padding(top = 60.dp, start = 32.dp, end = 32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        "No channels yet.",
                        color = palette.textPrimary,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "Channels your spaces create will show up here.",
                        color = palette.textMuted,
                        fontSize = 13.sp,
                    )
                }
            }
        }

        items(uncategorised, key = { it.id }) { channel ->
            ChannelRow(
                channel = channel,
                isSelected = channel.id == selectedChannelId,
                onSelected = { onChannelSelected(channel) },
                occupants = occupantsFor(channel),
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }

        sections.forEach { (category, inside) ->
            val isCollapsed = category.id in collapsed
            item(key = "cat-${category.id}") {
                CategoryHeader(
                    title = category.name,
                    collapsed = isCollapsed,
                    onToggle = {
                        collapsed = if (isCollapsed) collapsed - category.id else collapsed + category.id
                    },
                )
            }
            if (!isCollapsed) {
                items(inside, key = { it.id }) { channel ->
                    ChannelRow(
                        channel = channel,
                        isSelected = channel.id == selectedChannelId,
                        onSelected = { onChannelSelected(channel) },
                        occupants = occupantsFor(channel),
                        modifier = Modifier.padding(horizontal = 8.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun ServerHeader(
    server: Server,
    onInvite: () -> Unit,
    onMembers: () -> Unit,
    onOverflow: () -> Unit,
) {
    val palette = LocalPalette.current
    Column {
        Box(Modifier.fillMaxWidth().height(118.dp)) {
            // Coil directly rather than AvatarImage: that one clips to a
            // circle at a fixed size, which is right for a face and wrong for
            // a banner. Spaces without a banner fall back to the accent
            // gradient, as iOS does.
            if (!server.bannerUrl.isNullOrBlank()) {
                AsyncImage(
                    model = server.bannerUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.verticalGradient(listOf(palette.accent, palette.accentSoft)),
                    ),
                )
            }
            // Fade the banner into the surface so the name stays readable over
            // whatever image the space happens to use.
            Box(
                Modifier.fillMaxSize().background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, palette.surface.copy(alpha = 0.95f)),
                    ),
                ),
            )
            Row(
                Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    server.name,
                    color = palette.textPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                SpaceBadge(verified = server.verified, partner = server.partner)
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier
                        .size(48.dp)
                        .clip(Squircle)
                        .background(palette.surface.copy(alpha = 0.55f))
                        .border(1.dp, Color.White.copy(alpha = 0.08f), Squircle)
                        .clickable(onClickLabel = "Space options", onClick = onOverflow),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Filled.MoreHoriz,
                        contentDescription = null,
                        tint = palette.textPrimary,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PillButton("Invite", Icons.Filled.PersonAdd, Modifier.weight(1f), onInvite)
            PillButton("Members", Icons.Filled.People, Modifier.weight(1f), onMembers)
        }
    }
}

@Composable
private fun PillButton(
    label: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val palette = LocalPalette.current
    Row(
        modifier
            .heightIn(min = 40.dp)
            .clip(Squircle)
            .background(palette.elevated)
            .clickable(
                role = androidx.compose.ui.semantics.Role.Button,
                onClickLabel = label,
                onClick = onClick,
            )
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = palette.textPrimary, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(label, color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun CategoryHeader(title: String, collapsed: Boolean, onToggle: () -> Unit) {
    val palette = LocalPalette.current
    val rotation by animateFloatAsState(if (collapsed) -90f else 0f, label = "categoryChevron")
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radii.press))
            .clickable(
                role = androidx.compose.ui.semantics.Role.Button,
                onClickLabel = if (collapsed) "Expand $title" else "Collapse $title",
                onClick = onToggle,
            )
            .padding(start = 16.dp, end = 16.dp, top = 18.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            title.uppercase(),
            color = palette.textMuted,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
        )
        Icon(
            Icons.Filled.ExpandMore,
            contentDescription = null,
            tint = palette.textMuted,
            modifier = Modifier.size(12.dp).rotate(rotation),
        )
    }
}

@Composable
private fun ChannelRow(
    channel: Channel,
    isSelected: Boolean,
    onSelected: () -> Unit,
    occupants: List<VoiceOccupant>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalPalette.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val unreadChannels by com.wsgpolar.disband.data.ChannelUnreads.channels.collectAsState()
    val unread = !isSelected && channel.type != ChannelType.Voice && channel.id in unreadChannels
    val mentionCounts by com.wsgpolar.disband.data.ChannelUnreads.mentions.collectAsState()
    val mentions = if (isSelected) 0 else mentionCounts[channel.id] ?: 0

    // Voice takes the speaker, read-only announcement channels the lock, the
    // rest the hash — the same three iOS uses. The glyph carries the "#", so
    // the name is printed plain rather than with one typed in front of it.
    val isStage = channel.isStage == true
    val liveTopic = channel.stageTopic?.takeIf { isStage && channel.stageStartedAt != null }
    val icon = when {
        isStage -> Icons.Filled.Podcasts
        channel.type == ChannelType.Voice -> Icons.Filled.VolumeUp
        channel.type == ChannelType.Forum -> Icons.Filled.Forum
        channel.readOnly == true -> Icons.Filled.Lock
        else -> Icons.Filled.Tag
    }
    val iconDescription = when {
        isStage -> "Stage channel"
        channel.type == ChannelType.Voice -> "Voice channel"
        channel.type == ChannelType.Forum -> "Forum"
        channel.readOnly == true -> "Announcement channel"
        else -> "Text channel"
    }

    val inVoice = if (channel.type == ChannelType.Voice) occupants else emptyList()
    Column(modifier.fillMaxWidth()) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 38.dp)
            .clip(RoundedCornerShape(Radii.press))
            .background(
                when {
                    isSelected -> palette.accent.copy(alpha = 0.15f)
                    pressed -> palette.elevated
                    else -> Color.Transparent
                },
            )
            .clickable(
                interactionSource = interaction,
                indication = androidx.compose.foundation.LocalIndication.current,
                role = androidx.compose.ui.semantics.Role.Button,
                onClickLabel = "Open #${channel.name}",
                onClick = onSelected,
            )
            .padding(horizontal = 10.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(
            icon,
            contentDescription = iconDescription,
            tint = if (isSelected) palette.accent else if (liveTopic != null) Brand.online else if (unread) palette.textPrimary else palette.textMuted,
            modifier = Modifier.size(20.dp),
        )
        Column(Modifier.weight(1f, fill = false)) {
            Text(
                channel.name,
                color = if (isSelected || unread) palette.textPrimary else palette.textSecondary,
                fontSize = 16.sp,
                fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (liveTopic != null) {
                Text(liveTopic, color = Brand.online, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.weight(1f))
        // The web's red mention count on the channel row.
        if (mentions > 0) MentionBadge(mentions)
    }
    if (inVoice.isNotEmpty()) VoiceOccupants(inVoice)
    }
}

/** A red pill with a count, as the web's channel and DM ping badges. */
@Composable
fun MentionBadge(count: Int, modifier: Modifier = Modifier) {
    Box(
        modifier
            .clip(Squircle)
            .background(Brand.dnd)
            .padding(horizontal = 6.dp, vertical = 1.dp)
            .defaultMinSize(minWidth = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (count > 99) "99+" else "$count",
            color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1,
        )
    }
}

/** Who is in a voice channel, listed under it as on the web. A name opens their profile. */
@Composable
private fun VoiceOccupants(occupants: List<VoiceOccupant>) {
    val palette = LocalPalette.current
    var viewing by remember { mutableStateOf<com.wsgpolar.disband.data.Profile?>(null) }
    viewing?.let {
        com.wsgpolar.disband.ui.chat.UserProfileSheet(initial = it, serverId = null, onDismiss = { viewing = null })
    }
    val listening = occupants.count { !it.onStage }
    Column(Modifier.padding(start = 34.dp, bottom = 6.dp)) {
        occupants.filter { it.onStage }.forEach { person ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.press))
                    .clickable(enabled = person.profile != null, onClickLabel = "View profile") { viewing = person.profile }
                    .padding(horizontal = 8.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box {
                    AvatarImage(url = person.avatarUrl, name = person.name, size = 24.dp)
                    if (person.speaking) Box(Modifier.size(24.dp).border(2.dp, Brand.online, CircleShape))
                }
                Text(person.name, color = palette.textSecondary, fontSize = 14.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (person.sharing) Text(
                    "LIVE", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.clip(RoundedCornerShape(5.dp)).background(Brand.dnd).padding(horizontal = 5.dp, vertical = 1.dp),
                )
                if (person.camera) Icon(Icons.Filled.Videocam, "Camera on", tint = palette.textMuted, modifier = Modifier.size(16.dp))
                if (person.deafened) Icon(Icons.Filled.HeadsetOff, "Deafened", tint = palette.textMuted, modifier = Modifier.size(16.dp))
                else if (person.muted) Icon(Icons.Filled.MicOff, "Muted", tint = palette.textMuted, modifier = Modifier.size(16.dp))
            }
        }
        if (listening > 0) Text("$listening listening", color = palette.textMuted, fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
    }
}

private fun List<Channel>.inCategory(category: ChannelCategory): List<Channel> =
    filter { it.categoryId == category.id }.sortedBy { it.position }
