package com.wsgpolar.disband.ui.main

import com.wsgpolar.disband.core.Squircle
import androidx.compose.foundation.border
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Search
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.runtime.remember
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import com.wsgpolar.disband.ui.components.CapsuleSearchField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.ShellMetrics
import com.wsgpolar.disband.core.TimeFormat
import com.wsgpolar.disband.data.DmThread
import com.wsgpolar.disband.data.GroupChat
import com.wsgpolar.disband.data.UserStatus

/** All / Unread / Groups, matching iOS InboxPanel.Filter. */
enum class InboxFilter(val label: String) {
    All("All"),
    Unread("Unread"),
    Groups("Groups"),
}

/** A DM or a group chat, interleaved by recency as iOS does. */
private sealed interface InboxItem {
    val key: String

    data class Dm(val thread: DmThread) : InboxItem {
        override val key get() = "dm:${thread.id}"
    }

    data class Group(val group: GroupChat) : InboxItem {
        override val key get() = "group:${group.id}"
    }
}

@Composable
fun InboxPanel(
    dmThreads: List<DmThread>,
    groupChats: List<GroupChat>,
    selectedThreadId: String?,
    onThreadSelected: (String) -> Unit,
    onGroupSelected: (GroupChat) -> Unit,
    filter: InboxFilter,
    onFilterChanged: (InboxFilter) -> Unit,
    statusOf: (String) -> UserStatus = { UserStatus.Offline },
    unreadForThread: (String) -> Int = { 0 },
    unreadForGroup: (String) -> Int = { 0 },
    onCompose: () -> Unit = {},
    loading: Boolean = false,
    loadError: String? = null,
    onRetry: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val palette = LocalPalette.current
    var query by rememberSaveable { mutableStateOf("") }
    // Bottom clearance: fixed dock margin + the gesture/navigation bar inset,
    // so the last row clears the floating dock on every device.
    val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

    // Message requests (migration 0193): a non-friend started the thread and
    // you haven't accepted. They get their own section; ignored ones are hidden.
    // The peer is the friend, so "requested by the friend" means incoming.
    fun DmThread.incomingRequest() = requestedBy != null && acceptedAt == null && requestedBy == friend?.id
    val requests = if (filter == InboxFilter.Groups) emptyList() else dmThreads.filter {
        it.incomingRequest() && it.requestIgnoredAt == null &&
            (query.isBlank() || it.friend?.name?.contains(query.trim(), ignoreCase = true) == true ||
                it.friend?.handle?.contains(query.trim(), ignoreCase = true) == true)
    }

    // Unread first, then most recent — the same ordering iOS applies.
    val items: List<InboxItem> = buildList {
        if (filter != InboxFilter.Groups) {
            dmThreads.filter { !it.incomingRequest() }.forEach { add(InboxItem.Dm(it)) }
        }
        groupChats.forEach { add(InboxItem.Group(it)) }
    }.let { list ->
        val matching = list.filter {
            when (it) {
                is InboxItem.Dm -> listOf(it.thread.friend?.name, it.thread.friend?.handle,
                    it.thread.lastMessagePreview).any { value -> value?.contains(query.trim(), ignoreCase = true) == true }
                is InboxItem.Group -> it.group.name.contains(query.trim(), ignoreCase = true)
            } || query.isBlank()
        }
        val filtered = if (filter == InboxFilter.Unread) {
            matching.filter {
                when (it) {
                    is InboxItem.Dm -> unreadForThread(it.thread.id) > 0
                    is InboxItem.Group -> unreadForGroup(it.group.id) > 0
                }
            }
        } else {
            matching
        }
        filtered.sortedWith(
            compareByDescending<InboxItem> {
                when (it) {
                    is InboxItem.Dm -> unreadForThread(it.thread.id) > 0
                    is InboxItem.Group -> unreadForGroup(it.group.id) > 0
                }
            }.thenByDescending {
                when (it) {
                    is InboxItem.Dm -> it.thread.lastMessageAt ?: it.thread.createdAt ?: ""
                    is InboxItem.Group -> it.group.lastMessageAt ?: it.group.createdAt ?: ""
                }
            },
        )
    }

    LazyColumn(
        // The SpacesView panel supplies the surface background; the list sits
        // directly on it, as on iOS.
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = navBottom + ShellMetrics.listBottomMargin),
    ) {
        item(key = "header") {
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Messages",
                    color = palette.textPrimary,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f),
                )
                Box(
                    Modifier
                        .size(36.dp)
                        .clip(Squircle)
                        .background(palette.elevated)
                        .clickable(onClickLabel = "New message", onClick = onCompose),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Filled.Edit,
                        contentDescription = null,
                        tint = palette.textPrimary,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }

        item(key = "search") {
            InboxSearchField(query, { query = it })
        }
        item(key = "filters") {
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                InboxFilter.entries.forEach { option ->
                    val selected = option == filter
                    val fill by animateColorAsState(if (selected) palette.accent else palette.elevated, label = "inboxFilter")
                    Box(
                        Modifier
                            .height(32.dp)
                            .clip(Squircle)
                            .background(fill)
                            .selectable(selected = selected,
                                role = androidx.compose.ui.semantics.Role.Tab,
                                onClick = { onFilterChanged(option) },
                            )
                            .padding(horizontal = 14.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            option.label,
                            color = if (selected) Color.White else palette.textSecondary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }

        if (loading && items.isEmpty() && query.isBlank()) {
            item(key = "loading") {
                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                    androidx.compose.material3.CircularProgressIndicator(color = palette.accent)
                }
            }
        } else if (loadError != null && query.isBlank()) {
            item(key = "error") {
                Column(Modifier.fillMaxWidth().padding(20.dp)) {
                    Text(loadError, color = palette.textMuted, fontSize = 13.sp)
                    com.wsgpolar.disband.ui.components.TextButton(onClick = onRetry) { Text("Try again", color = palette.accent) }
                }
            }
        }
        if (items.isEmpty() && requests.isEmpty() && !loading && loadError == null) {
            item(key = "empty") {
                Column(
                    Modifier.fillMaxWidth().padding(top = 70.dp, start = 32.dp, end = 32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        if (query.isNotBlank()) "No matches" else if (filter == InboxFilter.Unread) "You're all caught up." else "No conversations yet.",
                        color = palette.textPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (query.isNotBlank()) {
                        Text("Try another name or message.", color = palette.textMuted, fontSize = 14.sp)
                    } else if (filter != InboxFilter.Unread) {
                        Text("Start one from Friends.", color = palette.textMuted, fontSize = 14.sp)
                        Spacer(Modifier.height(4.dp))
                        Box(
                            Modifier
                                .clip(Squircle)
                                .background(palette.accent)
                                .clickable(
                                    role = androidx.compose.ui.semantics.Role.Button,
                                    onClickLabel = "Find friends",
                                    onClick = onCompose,
                                )
                                .padding(horizontal = 18.dp, vertical = 10.dp),
                        ) {
                            Text(
                                "Find friends",
                                color = Color.White,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }

        if (requests.isNotEmpty()) {
            item(key = "requests-header") {
                Text(
                    "Message Requests (${requests.size})",
                    color = palette.textSecondary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(start = 20.dp, end = 16.dp, top = 4.dp, bottom = 6.dp),
                )
            }
            items(requests, key = { "request:${it.id}" }, contentType = { "conversation" }) { thread ->
                ConversationRow(
                    modifier = Modifier.animateItem(),
                    iconUrl = thread.friend?.avatarUrl,
                    name = thread.friend?.name ?: "Unknown",
                    profile = thread.friend?.let { com.wsgpolar.disband.data.ProfileStore.resolve(it) },
                    userId = thread.friend?.id,
                    status = thread.friend?.let { statusOf(it.id) },
                    preview = thread.lastMessagePreview,
                    time = TimeFormat.compact(thread.lastMessageAt ?: thread.createdAt),
                    unread = unreadForThread(thread.id),
                    selected = thread.id == selectedThreadId,
                    onClick = { onThreadSelected(thread.id) },
                )
            }
            item(key = "requests-footer") {
                Text(
                    "From people you share a space with. They won't know you've seen it unless you reply.",
                    color = palette.textMuted, fontSize = 12.sp,
                    modifier = Modifier.padding(start = 20.dp, end = 16.dp, top = 4.dp, bottom = 12.dp),
                )
            }
        }

        items(items, key = { it.key }, contentType = { "conversation" }) { item ->
            when (item) {
                is InboxItem.Dm -> {
                    val stored by com.wsgpolar.disband.data.ProfileStore.profiles.collectAsState()
                    val friend = item.thread.friend?.let { stored[it.id] ?: it }
                    ConversationRow(
                        profile = friend,
                        modifier = Modifier.animateItem(),
                        iconUrl = friend?.avatarUrl,
                        name = friend?.name ?: "Unknown",
                        userId = friend?.id,
                        status = friend?.let { statusOf(it.id) },
                        preview = item.thread.lastMessagePreview,
                        time = TimeFormat.compact(item.thread.lastMessageAt ?: item.thread.createdAt),
                        unread = unreadForThread(item.thread.id),
                        selected = item.thread.id == selectedThreadId,
                        onClick = { onThreadSelected(item.thread.id) },
                    )
                }

                is InboxItem.Group -> ConversationRow(
                    modifier = Modifier.animateItem(),
                    iconUrl = item.group.iconUrl,
                    name = item.group.name,
                    subtitle = "${item.group.members?.size ?: 0} members",
                    unread = unreadForGroup(item.group.id),
                    selected = item.group.id == selectedThreadId,
                    onClick = { onGroupSelected(item.group) },
                )
            }
        }
    }
}


/** iOS inbox search box: 38dp, 12dp radius, elevated fill, accent hairline while focused. */
@Composable
private fun InboxSearchField(query: String, onChange: (String) -> Unit) {
    val palette = LocalPalette.current
    var focused by remember { mutableStateOf(false) }
    val border by animateColorAsState(
        if (focused) palette.accent.copy(alpha = 0.7f) else Color.White.copy(alpha = 0.05f), label = "inboxSearch",
    )
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, bottom = 10.dp)
            .height(38.dp)
            .clip(shape)
            .background(palette.elevated)
            .border(1.dp, border, shape)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Icons.Filled.Search, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(16.dp))
        Box(Modifier.weight(1f)) {
            if (query.isEmpty()) Text("Search conversations", color = palette.textMuted, fontSize = 15.sp, maxLines = 1)
            androidx.compose.foundation.text.BasicTextField(
                value = query,
                onValueChange = onChange,
                singleLine = true,
                textStyle = androidx.compose.ui.text.TextStyle(color = palette.textPrimary, fontSize = 15.sp),
                cursorBrush = androidx.compose.ui.graphics.SolidColor(palette.accent),
                modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
            )
        }
        if (query.isNotEmpty()) {
            Icon(
                Icons.Filled.Cancel, contentDescription = "Clear search", tint = palette.textMuted,
                modifier = Modifier.size(16.dp).clickable { onChange("") },
            )
        }
    }
}
