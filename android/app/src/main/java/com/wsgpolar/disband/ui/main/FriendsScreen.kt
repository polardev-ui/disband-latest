package com.wsgpolar.disband.ui.main

import androidx.compose.foundation.layout.height
import com.wsgpolar.disband.core.Squircle
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import com.wsgpolar.disband.ui.components.TextButton
import com.wsgpolar.disband.ui.components.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.TimeFormat
import com.wsgpolar.disband.core.color
import com.wsgpolar.disband.core.leave
import com.wsgpolar.disband.data.Database
import com.wsgpolar.disband.data.Friendship
import com.wsgpolar.disband.data.FriendshipStatus
import com.wsgpolar.disband.data.Profile
import com.wsgpolar.disband.data.UserStatus
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.AvatarImage
import com.wsgpolar.disband.ui.collectAsStateValue
import com.wsgpolar.disband.ui.components.CapsuleFilterBar
import com.wsgpolar.disband.ui.components.CapsuleSearchField
import com.wsgpolar.disband.ui.components.EmptyState
import com.wsgpolar.disband.ui.components.ErrorState
import com.wsgpolar.disband.ui.components.FriendRow
import com.wsgpolar.disband.ui.components.ScreenHeader
import com.wsgpolar.disband.ui.components.SectionCaption
import com.wsgpolar.disband.ui.components.SettingsDivider
import com.wsgpolar.disband.ui.components.SettingsGroup
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.wsgpolar.disband.data.RealtimeService
import io.github.jan.supabase.exceptions.RestException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** The server's own words for a failed request (RLS, duplicates, blocks), else the exception text. */
private fun serverMessage(e: Throwable): String {
    if (e is RestException) {
        val m = e.error.takeIf { it.isNotBlank() } ?: e.description
        if (!m.isNullOrBlank()) return m
    }
    return e.message?.takeIf { it.isNotBlank() } ?: "Something went wrong. Try again."
}

enum class FriendFilter(val title: String) {
    Online("Online"),
    All("All"),
    Pending("Pending"),
}

enum class FriendSort(val title: String) {
    Name("Name A–Z"),
    Recent("Recently added"),
    Oldest("Oldest first"),
}

/**
 * The friends list, matching iOS FriendsTab: a filter bar, a search field, an
 * "Active now" strip, and the pending requests both ways.
 *
 * Opening a DM is the caller's job. This screen only resolves the thread —
 * [onOpenDm] receives its id, and MainScreen loads the thread and points the
 * shell at it. Keeping navigation out of here means the screen has no opinion
 * about how the app is laid out.
 */
@Composable
fun FriendsScreen(
    app: AppState,
    onOpenDm: (threadId: String) -> Unit,
) {
    val palette = LocalPalette.current
    val uid = app.currentUserId
    var viewing by remember { mutableStateOf<Profile?>(null) }
    viewing?.let { com.wsgpolar.disband.ui.chat.UserProfileSheet(initial = it, serverId = null, onDismiss = { viewing = null }) }
    val onViewProfile: (Profile) -> Unit = { viewing = it }
    val scope = rememberCoroutineScope()

    var friendships by remember { mutableStateOf<List<Friendship>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var filter by remember { mutableStateOf(FriendFilter.Online) }
    var sort by remember { mutableStateOf(FriendSort.Name) }
    var sortMenu by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var showAdd by remember { mutableStateOf(false) }
    var openingDm by remember { mutableStateOf<String?>(null) }
    var busyIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var confirmRemove by remember { mutableStateOf<Profile?>(null) }
    var confirmBlock by remember { mutableStateOf<Profile?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    suspend fun refresh(silent: Boolean = false) {
        if (uid == null) return
        if (!silent) loading = friendships.isEmpty()
        loadError = null
        try {
            friendships = Database.friendships(uid)
            val people = friendships.flatMap { listOfNotNull(it.requester, it.addressee) }
            com.wsgpolar.disband.data.ProfileStore.putAll(people)
            com.wsgpolar.disband.data.ProfileStore.watch("friends", people.map { it.id })
        } catch (e: Exception) {
            loadError = e.message ?: e.toString()
        }
        loading = false
        refreshing = false
    }

    LaunchedEffect(uid) {
        loading = true
        refresh()
    }

    // Live: reload whenever a friendship row changes, and again on resume
    // (the channel is only held while the screen is started).
    LaunchedEffect(uid, lifecycle) {
        if (uid == null) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            refresh(silent = true)
            val live: com.wsgpolar.disband.data.LiveChannel<Unit>? = try {
                RealtimeService.observeChanges("friendships")
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            try {
                live?.flow?.collectLatest {
                    delay(300)
                    refresh(silent = true)
                }
            } finally {
                withContext(NonCancellable) { runCatching { live?.channel?.leave() } }
            }
        }
    }

    /** Runs a write once per [key]; the key stays busy until it finishes. */
    fun guarded(key: String, op: suspend () -> Unit) {
        if (key in busyIds) return
        busyIds = busyIds + key
        actionError = null
        scope.launch {
            try {
                op()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                actionError = serverMessage(e)
            }
            refresh(silent = true)
            busyIds = busyIds - key
        }
    }

    /** The other party in a friendship, whichever side of it we are on. */
    fun peerOf(f: Friendship): Profile? =
        if (f.requesterId == uid) f.addressee else f.requester

    val accepted = friendships.filter { it.status == FriendshipStatus.Accepted }
    val incoming = friendships.filter { it.status == FriendshipStatus.Pending && it.addresseeId == uid }
    val outgoing = friendships.filter { it.status == FriendshipStatus.Pending && it.requesterId == uid }

    val presenceMap by app.presence.statuses.collectAsStateValue()
    fun isOnline(f: Friendship): Boolean {
        val peer = peerOf(f) ?: return false
        return (presenceMap[peer.id] ?: UserStatus.Offline) != UserStatus.Offline
    }
    val onlineFriends = accepted.filter(::isOnline)

    fun sortList(list: List<Friendship>): List<Friendship> {
        val sorted = when (sort) {
            FriendSort.Name -> list.sortedBy { (peerOf(it)?.name ?: "").lowercase() }
            FriendSort.Recent -> list.sortedByDescending { it.createdAt ?: "" }
            FriendSort.Oldest -> list.sortedBy { it.createdAt ?: "" }
        }
        // A–Z keeps friends added in the last day at the top, like iOS — a
        // friend you just added should not be buried in the middle of the list.
        if (sort != FriendSort.Name) return sorted
        val cutoff = java.time.Instant.now().minusSeconds(24 * 60 * 60)
        val fresh = sorted.filter { TimeFormat.parse(it.createdAt)?.isAfter(cutoff) == true }
        if (fresh.isEmpty()) return sorted
        val freshIds = fresh.map { it.id }.toSet()
        return fresh.sortedByDescending { TimeFormat.parse(it.createdAt) ?: java.time.Instant.MIN } +
            sorted.filter { it.id !in freshIds }
    }

    // Searching looks across all friends, not just the visible tab — searching
    // while on Online never found offline friends, which read as broken.
    val searching = query.isNotBlank()
    val searchBase = if (searching) accepted else when (filter) {
        FriendFilter.Online -> onlineFriends
        FriendFilter.All -> accepted
        FriendFilter.Pending -> emptyList()
    }
    val needle = query.trim().lowercase()
    val matchedFriends = sortList(
        if (needle.isBlank()) searchBase
        else accepted.filter { f ->
            val peer = peerOf(f)
            (peer?.name ?: "").lowercase().contains(needle) ||
                (peer?.username ?: "").lowercase().contains(needle)
        }
    )

    fun openDm(peer: Profile) {
        if (openingDm != null) return
        openingDm = peer.id
        scope.launch {
            val threadId = runCatching { Database.getOrCreateDmThread(peer.id) }.getOrNull()
            openingDm = null
            if (threadId != null) onOpenDm(threadId)
        }
    }

    Column(Modifier.fillMaxSize().background(palette.background)) {
        ScreenHeader(
            title = "Friends",
            subtitle = "${onlineFriends.size} online · ${accepted.size} total",
            actions = {
                // Sort control mirroring iOS (Name / Recently added / Oldest).
                Box {
                    IconButton(onClick = { sortMenu = true }, modifier = Modifier.size(48.dp)) {
                        Icon(
                            Icons.AutoMirrored.Filled.Sort,
                            contentDescription = "Sort friends: ${sort.title}",
                            tint = palette.textPrimary,
                        )
                    }
                    DropdownMenu(expanded = sortMenu, onDismissRequest = { sortMenu = false }) {
                        FriendSort.entries.forEach { option ->
                            DropdownMenuItem(
                                text = { Text(option.title) },
                                onClick = { sort = option; sortMenu = false },
                                trailingIcon = {
                                    if (option == sort) Icon(
                                        Icons.Filled.Check,
                                        contentDescription = null,
                                        tint = palette.accent,
                                        modifier = Modifier.size(18.dp),
                                    )
                                },
                            )
                        }
                    }
                }
                // Add pill mirroring iOS — a labelled capsule, not a bare icon.
                Box(
                    Modifier
                        .clip(Squircle)
                        .background(Brush.horizontalGradient(listOf(palette.accent, palette.accentSoft)))
                        .clickable(role = Role.Button, onClickLabel = "Add friend", onClick = { showAdd = true })
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Filled.PersonAdd,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Add", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Spacer(Modifier.width(4.dp))
                IconButton(
                    onClick = { scope.launch { refreshing = true; refresh(silent = true) } },
                    modifier = Modifier.size(48.dp),
                ) {
                    Icon(Icons.Filled.Refresh, contentDescription = "Refresh friends", tint = palette.textPrimary)
                }
            },
        )
        HorizontalDivider(color = palette.divider)

        actionError?.let { msg ->
            Text(
                msg,
                color = Brand.dnd,
                fontSize = 13.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { actionError = null }
                    .padding(horizontal = 20.dp, vertical = 8.dp),
            )
        }

        CapsuleFilterBar(
            options = FriendFilter.entries,
            selected = filter,
            onSelect = { filter = it },
            title = { it.title },
            badge = { if (it == FriendFilter.Pending) incoming.size else 0 },
            modifier = Modifier.padding(top = 10.dp),
        )

        if (filter != FriendFilter.Pending) {
            CapsuleSearchField(
                text = query,
                onValueChange = { query = it },
                prompt = "Search friends",
                modifier = Modifier.padding(top = 10.dp),
            )
        }

        when {
            loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = palette.accent)
            }

            loadError != null && friendships.isEmpty() -> ErrorState(
                message = loadError ?: "Unknown error",
                onRetry = { scope.launch { loading = true; refresh() } },
            )

            filter == FriendFilter.Pending -> PendingContent(
                incoming = incoming,
                outgoing = outgoing,
                busyIds = busyIds,
                onRespond = { id, accept ->
                    guarded(id) { Database.respondToFriendRequest(id, accept) }
                },
                onViewProfile = { viewing = it },
            )

            matchedFriends.isEmpty() -> {
                if (searching) {
                    EmptyState(title = "No matches", detail = "No friends match \"$query\".")
                } else if (accepted.isEmpty()) {
                    EmptyState(
                        title = "No friends yet",
                        detail = "Find someone by their exact username.",
                        actionLabel = "Add friend",
                        onAction = { showAdd = true },
                    )
                } else if (filter == FriendFilter.Online) {
                    EmptyState(title = "Nobody's online", detail = "Your friends will show up here when they are.")
                } else {
                    EmptyState(title = "No friends here yet")
                }
            }

            else -> Column(Modifier.verticalScroll(rememberScrollState())) {
                // Active-now strip only on the All view, as on iOS.
                if (query.isBlank() && filter == FriendFilter.All && onlineFriends.isNotEmpty()) {
                    ActiveNowStrip(
                        profiles = onlineFriends.mapNotNull { peerOf(it) },
                        statusOf = { presenceMap[it.id] ?: UserStatus.Offline },
                        onSelect = onViewProfile,
                    )
                }
                SectionCaption(
                    when {
                        searching -> "Results — ${matchedFriends.size}"
                        filter == FriendFilter.Online -> "Online — ${matchedFriends.size}"
                        else -> "All friends — ${matchedFriends.size}"
                    }
                )
                FriendsList(
                    friends = matchedFriends,
                    peerOf = ::peerOf,
                    statusOf = { presenceMap[it.id] ?: UserStatus.Offline },
                    onOpenDm = ::openDm,
                    onViewProfile = onViewProfile,
                    openingDmId = openingDm,
                    onRemove = { confirmRemove = it },
                    onBlock = { confirmBlock = it },
                )
                Spacer(Modifier.height(com.wsgpolar.disband.core.dockClearance()))
            }
        }
    }

    confirmRemove?.let { peer ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text("Remove ${peer.name}?") },
            text = { Text("They will no longer be in your friends list.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmRemove = null
                    if (uid != null) guarded("remove:${peer.id}") { Database.removeFriend(uid, peer.id) }
                }) { Text("Remove", color = Brand.dnd) }
            },
            dismissButton = { TextButton(onClick = { confirmRemove = null }) { Text("Cancel") } },
        )
    }
    confirmBlock?.let { peer ->
        AlertDialog(
            onDismissRequest = { confirmBlock = null },
            title = { Text("Block ${peer.name}?") },
            text = { Text("They won't be able to message or call you, and you'll stop being friends.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmBlock = null
                    guarded("block:${peer.id}") { Database.blockUser(peer.id) }
                }) { Text("Block", color = Brand.dnd) }
            },
            dismissButton = { TextButton(onClick = { confirmBlock = null }) { Text("Cancel") } },
        )
    }

    if (showAdd) {
        AddFriendSheet(
            app = app,
            onDismiss = { showAdd = false },
            onAdded = { scope.launch { refresh(silent = true) } },
        )
    }
}

@Composable
private fun ActiveNowStrip(
    profiles: List<Profile>,
    statusOf: (Profile) -> UserStatus,
    onSelect: (Profile) -> Unit,
) {
    val palette = LocalPalette.current
    if (profiles.isEmpty()) return
    Column {
        SectionCaption("Active now")
        LazyRow(
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
        ) {
            items(profiles, key = { it.id }) { profile ->
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .width(64.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClickLabel = "View ${profile.name}", onClick = { onSelect(profile) })
                        .padding(vertical = 4.dp),
                ) {
                    AvatarImage(
                        url = profile.avatarUrl,
                        name = profile.name,
                        size = 58.dp,
                        presence = statusOf(profile).color(palette),
                    )
                    Spacer(Modifier.size(4.dp))
                    Text(
                        profile.name,
                        color = palette.textSecondary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun FriendsList(
    friends: List<Friendship>,
    peerOf: (Friendship) -> Profile?,
    statusOf: (Profile) -> UserStatus,
    onOpenDm: (Profile) -> Unit,
    onViewProfile: (Profile) -> Unit,
    openingDmId: String? = null,
    onRemove: (Profile) -> Unit = {},
    onBlock: (Profile) -> Unit = {},
) {
    val palette = LocalPalette.current
    SettingsGroup {
        friends.forEachIndexed { index, friendship ->
            val peer = peerOf(friendship) ?: return@forEachIndexed
            if (index > 0) SettingsDivider(Modifier.padding(start = 66.dp))
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClickLabel = "View ${peer.name}", onClick = { onViewProfile(peer) })
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FriendRow(
                    profile = peer,
                    status = statusOf(peer),
                    modifier = Modifier.weight(1f),
                    trailing = {
                        if (openingDmId == peer.id) {
                            CircularProgressIndicator(
                                color = palette.accent,
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp,
                            )
                        } else {
                            var menu by remember { mutableStateOf(false) }
                            Box {
                                IconButton(onClick = { menu = true }, modifier = Modifier.size(48.dp)) {
                                    Icon(
                                        Icons.Filled.MoreVert,
                                        contentDescription = "More options for ${peer.name}",
                                        tint = palette.textSecondary,
                                        modifier = Modifier.size(20.dp),
                                    )
                                }
                                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                    DropdownMenuItem(
                                        text = { Text("Remove friend", color = Brand.dnd) },
                                        onClick = { menu = false; onRemove(peer) },
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Block", color = Brand.dnd) },
                                        onClick = { menu = false; onBlock(peer) },
                                    )
                                }
                            }
                            IconButton(
                                onClick = { onOpenDm(peer) },
                                modifier = Modifier.size(48.dp),
                            ) {
                                Icon(
                                    Icons.AutoMirrored.Filled.Chat,
                                    contentDescription = "Message ${peer.name}",
                                    tint = palette.textSecondary,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun PendingContent(
    incoming: List<Friendship>,
    outgoing: List<Friendship>,
    busyIds: Set<String>,
    onRespond: (id: String, accept: Boolean) -> Unit,
    onViewProfile: (Profile) -> Unit,
) {
    val palette = LocalPalette.current
    if (incoming.isEmpty() && outgoing.isEmpty()) {
        EmptyState(title = "No pending requests", detail = "Friend requests will show up here.")
        return
    }

    Column(Modifier.verticalScroll(rememberScrollState())) {
        if (incoming.isNotEmpty()) {
            SectionCaption("Incoming — ${incoming.size}")
            SettingsGroup {
                incoming.forEachIndexed { index, friendship ->
                    val peer = friendship.requester ?: return@forEachIndexed
                    if (index > 0) SettingsDivider(Modifier.padding(start = 66.dp))
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        FriendRow(profile = peer, modifier = Modifier.weight(1f).clickable { onViewProfile(peer) })
                        IconButton(
                            onClick = { onRespond(friendship.id, false) },
                            enabled = friendship.id !in busyIds,
                            modifier = Modifier.size(48.dp),
                        ) {
                            Icon(Icons.Filled.Close, "Decline request from ${peer.name}", tint = Brand.dnd, modifier = Modifier.size(20.dp))
                        }
                        IconButton(
                            onClick = { onRespond(friendship.id, true) },
                            enabled = friendship.id !in busyIds,
                            modifier = Modifier.size(48.dp),
                        ) {
                            Icon(Icons.Filled.Check, "Accept request from ${peer.name}", tint = Brand.online, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }

        if (outgoing.isNotEmpty()) {
            SectionCaption("Sent — ${outgoing.size}")
            SettingsGroup {
                outgoing.forEachIndexed { index, friendship ->
                    val peer = friendship.addressee ?: return@forEachIndexed
                    if (index > 0) SettingsDivider(Modifier.padding(start = 66.dp))
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        FriendRow(profile = peer, modifier = Modifier.weight(1f).clickable { onViewProfile(peer) })
                        Text(
                            "Waiting",
                            color = palette.textMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier
                                .clip(Squircle)
                                .background(palette.elevated)
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                }
            }
        }
        Spacer(Modifier.size(96.dp))
        Spacer(Modifier.height(com.wsgpolar.disband.core.dockClearance()))
    }
}

@Composable
private fun AddFriendSheet(
    app: AppState,
    onDismiss: () -> Unit,
    onAdded: () -> Unit,
) {
    val palette = LocalPalette.current
    val uid = app.currentUserId ?: return
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Profile>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf<Set<String>>(emptySet()) }
    var adding by remember { mutableStateOf<Set<String>>(emptySet()) }
    var addError by remember { mutableStateOf<String?>(null) }

    // Debounced so a search does not fire on every keystroke. Database
    // .searchProfiles is an exact username match, so a partial word finds
    // nothing until the name is complete — which is what the prompt says.
    LaunchedEffect(query) {
        val needle = query.trim()
        if (needle.isBlank()) {
            results = emptyList()
            searching = false
            return@LaunchedEffect
        }
        searching = true
        delay(350)
        results = runCatching { Database.searchProfiles(needle) }.getOrDefault(emptyList())
        searching = false
    }

    Box(Modifier.fillMaxSize().background(palette.background)) {
        Column {
            ScreenHeader(
                title = "Add friend",
                subtitle = "Find someone by their exact username",
                actions = {
                    IconButton(onClick = onDismiss, modifier = Modifier.size(48.dp)) {
                        Icon(Icons.Filled.Close, contentDescription = "Close", tint = palette.textPrimary)
                    }
                },
            )
            HorizontalDivider(color = palette.divider)

            CapsuleSearchField(
                text = query,
                onValueChange = { query = it },
                prompt = "Enter their exact username",
                modifier = Modifier.padding(top = 12.dp),
            )

            addError?.let {
                Text(it, color = Brand.dnd, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            }
            when {
                searching -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = palette.accent, modifier = Modifier.size(22.dp))
                }

                query.isNotBlank() && results.isEmpty() -> Box(
                    Modifier.fillMaxWidth().padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("No account with that exact username", color = palette.textMuted, fontSize = 14.sp)
                }

                else -> LazyColumn {
                    items(results, key = { it.id }) { profile ->
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            FriendRow(profile = profile, modifier = Modifier.weight(1f))
                            when {
                                profile.id == uid ->
                                    Text("You", color = palette.textMuted, fontSize = 12.sp)
                                profile.id in sent ->
                                    Text("Sent", color = palette.textMuted, fontSize = 12.sp)
                                else -> Button(
                                    enabled = profile.id !in adding,
                                    onClick = {
                                        if (profile.id in adding) return@Button
                                        adding = adding + profile.id
                                        addError = null
                                        scope.launch {
                                            try {
                                                Database.sendFriendRequest(uid, profile.id)
                                                sent = sent + profile.id
                                                onAdded()
                                            } catch (e: CancellationException) {
                                                throw e
                                            } catch (e: Exception) {
                                                addError = serverMessage(e)
                                            }
                                            adding = adding - profile.id
                                        }
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.accent,
                                        contentColor = Color.White,
                                    ),
                                ) {
                                    Text("Add", fontSize = 13.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
