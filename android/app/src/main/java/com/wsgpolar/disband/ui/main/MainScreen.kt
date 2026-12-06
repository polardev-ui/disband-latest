package com.wsgpolar.disband.ui.main

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.compose.animation.togetherWith
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.leave
import com.wsgpolar.disband.data.Channel
import com.wsgpolar.disband.data.ChannelCategory
import com.wsgpolar.disband.data.ChannelType
import com.wsgpolar.disband.data.DmThread
import com.wsgpolar.disband.data.GroupChat
import com.wsgpolar.disband.data.Server
import com.wsgpolar.disband.data.Database
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.chat.DmChatScreen
import com.wsgpolar.disband.ui.chat.GroupChatScreen
import com.wsgpolar.disband.ui.calls.CallOverlay
import com.wsgpolar.disband.ui.calls.VoiceStageView
import com.wsgpolar.disband.ui.collectAsStateValue
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.async
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch

@Composable
fun MainScreen(
    app: AppState,
    modifier: Modifier = Modifier,
    /** Deep link from a notification tap; applied once, then reported consumed. */
    pendingNav: PendingNav? = null,
    onPendingNavConsumed: () -> Unit = {},
) {
    /*
     Invite, Members and the ⋯ menu used to be PARAMETERS of this composable,
     each defaulting to `{}`, under a comment calling them "wiring hooks for
     later agents". The one call site — AppRoot — passed none of them, so
     every one of those buttons ran an empty lambda: nothing on screen, no
     crash, no log, and nothing for the compiler to complain about.

     They are owned here now. This screen already has `app`, which is
     everything the sheets need, so there was never a reason for the caller to
     supply them — and a required callback that defaults to `{}` is exactly
     how a dead button survives a compile and a review.
    */
    var inviteFor by remember { mutableStateOf<Server?>(null) }
    var membersFor by remember { mutableStateOf<Server?>(null) }
    var overflowFor by remember { mutableStateOf<Server?>(null) }
    var settingsFor by remember { mutableStateOf<Server?>(null) }
    var showAddSpace by remember { mutableStateOf(false) }
    var showDiscover by remember { mutableStateOf(false) }
    var inviteToJoin by remember { mutableStateOf<String?>(null) }
    androidx.compose.runtime.DisposableEffect(Unit) {
        com.wsgpolar.disband.ui.chat.InviteRouter.open = { code -> inviteToJoin = code }
        onDispose { com.wsgpolar.disband.ui.chat.InviteRouter.open = {} }
    }
    AskForNotificationsOnce()
    val shellChrome = rememberShellChrome()
    val currentUserId = app.currentUserId
    // `app.servers.value` read the flow ONCE at composition and never
    // subscribed, so Compose never learned when loadServers() finished. The
    // rail stayed empty until something unrelated forced a recomposition —
    // which is why spaces looked like they took forever to load, or simply
    // never appeared after a cold start. They were loading fine; the screen
    // was not listening.
    val servers by app.servers.collectAsStateValue()
    val palette = LocalPalette.current

    var allChannels by remember { mutableStateOf<List<Channel>>(emptyList()) }
    var allCategories by remember { mutableStateOf<List<ChannelCategory>>(emptyList()) }
    var dmThreads by remember { mutableStateOf<List<DmThread>>(emptyList()) }
    var groupChats by remember { mutableStateOf<List<GroupChat>>(emptyList()) }
    var creatingGroup by remember { mutableStateOf(false) }

    val scope = rememberCoroutineScope()
    var inboxLoading by remember { mutableStateOf(true) }
    var inboxError by remember { mutableStateOf<String?>(null) }
    // A restored space has a selected id but no channels yet. Starting false
    // briefly showed "This conversation couldn't be opened" before the load.
    var spaceLoading by remember { mutableStateOf(shellChrome.selectedServerId != null) }
    var spaceError by remember { mutableStateOf<String?>(null) }
    var retryVersion by remember { mutableStateOf(0) }

    suspend fun refreshInbox() {
        val uid = currentUserId ?: return
        inboxLoading = true
        try {
            coroutineScope {
                val threads = async { Database.myDmThreads(uid) }
                val groups = async { Database.myGroups(uid) }
                // The unread maps used to be seeded once at sign-in and never
                // again, so every dot, bold row, Unread filter and dock badge
                // stayed frozen at their launch-time values.
                val dmCounts = async { runCatching { Database.unreadDmCounts() }.getOrNull() }
                val groupCounts = async { runCatching { Database.unreadGroupCounts() }.getOrNull() }
                dmThreads = threads.await()
                groupChats = groups.await()
                // DM partners and group members: their profile edits arrive live.
                com.wsgpolar.disband.data.ProfileStore.watch(
                    "inbox",
                    dmThreads.mapNotNull { it.friend?.id } + groupChats.flatMap { g -> g.members.orEmpty().map { it.id } },
                )
                dmCounts.await()?.let { rows ->
                    app.dmUnread.seedUnread(rows.associate { it.threadId to it.unreadCount })
                }
                groupCounts.await()?.let { rows ->
                    app.dmUnread.seedGroupUnread(rows.associate { it.groupId to it.unreadCount })
                }
                inboxError = null
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            android.util.Log.e("Disband", "refreshInbox failed", e)
            inboxError = "Couldn't refresh conversations. Try again."
        }
        finally { inboxLoading = false }
    }

    // Load the visible space on demand. Opening Messages no longer downloads
    // every channel/category in every space the account belongs to.
    val loadedSpaces = remember(currentUserId) { mutableSetOf<String>() }
    LaunchedEffect(currentUserId, shellChrome.selectedServerId, retryVersion) {
        spaceError = null
        spaceLoading = false
        val id = shellChrome.selectedServerId ?: return@LaunchedEffect
        if (id in loadedSpaces) return@LaunchedEffect
        spaceLoading = true
        try {
            coroutineScope {
                val channels = async { Database.channels(id) }
                val categories = async { Database.categories(id) }
                allChannels = allChannels.filterNot { it.serverId == id } + channels.await()
                allCategories = allCategories.filterNot { it.serverId == id } + categories.await()
                loadedSpaces.add(id)
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { spaceError = "Couldn't load this space. Try again." }
        finally { spaceLoading = false }
    }

    // Who's in each voice channel of the open space, and live stages'
    // topics. Polled while the space is open, like iOS.
    var voiceOccupants by remember { mutableStateOf<Map<String, List<com.wsgpolar.disband.call.VoiceMember>>>(emptyMap()) }
    val voiceSpeaking by app.voice.speaking.collectAsStateValue()
    LaunchedEffect(currentUserId, shellChrome.selectedServerId) {
        val id = shellChrome.selectedServerId ?: return@LaunchedEffect
        while (true) {
            val voiceChannels = allChannels.filter { it.serverId == id && it.type == ChannelType.Voice }
            runCatching { com.wsgpolar.disband.call.VoiceSession.occupants(voiceChannels.map { it.id }) }
                .getOrNull()?.let { voiceOccupants = it }
            val stageIds = voiceChannels.filter { it.isStage == true }.map { it.id }
            if (stageIds.isNotEmpty()) {
                runCatching { Database.stageStates(stageIds) }.getOrNull()?.let { states ->
                    allChannels = allChannels.map { channel ->
                        val state = states[channel.id] ?: return@map channel
                        if (state.stageTopic == channel.stageTopic && state.stageStartedAt == channel.stageStartedAt) channel
                        else channel.copy(stageTopic = state.stageTopic, stageStartedAt = state.stageStartedAt)
                    }
                }
            }
            delay(6_000)
        }
    }

    // --- Notification deep link: route once, then tell the caller it's done. ---
    LaunchedEffect(pendingNav) {
        if (pendingNav == null || pendingNav.isBlank) return@LaunchedEffect

        pendingNav.inviteCode?.let { code ->
            inviteToJoin = code
            onPendingNavConsumed()
            return@LaunchedEffect
        }

        // A raw push source has to be identified before it can be opened:
        // it is a bare uuid, and a channel, a DM thread and a group all look
        // the same. Anything already resolved goes straight through.
        val resolved = pendingNav.source?.let { raw ->
            when (val answer = Database.resolveNotificationSource(raw)) {
                null -> null
                else -> when (answer.kind) {
                    "channel" -> PendingNav(serverId = answer.serverId, channelId = answer.id)
                    "dm", "group" -> PendingNav(threadId = answer.id)
                    // A friend request has no conversation to open, and an
                    // unreadable source is not ours to guess at.
                    else -> null
                }
            }
        } ?: pendingNav.takeIf { it.source == null }

        if (resolved != null) shellChrome.applyPending(resolved)
        onPendingNavConsumed()
    }

    val selectedChannelId = shellChrome.selectedChannelId
    val selectedServerId = shellChrome.selectedServerId
    val hasChatOpen = selectedChannelId != null
    // When the conversation last closed. A tap aimed at the chat (its text
    // box, the reply bar) that lands just after it closes, say because Back
    // dismissed the keyboard and the chat with it, must not open whichever
    // channel row sits under the finger (bug 2b8fdd2f).
    var chatClosedAt by remember { mutableStateOf(0L) }
    LaunchedEffect(hasChatOpen) { if (!hasChatOpen) chatClosedAt = android.os.SystemClock.uptimeMillis() }
    val shellTapsBlocked = { android.os.SystemClock.uptimeMillis() - chatClosedAt < 600 }

    // The dock hides for an open conversation AND while the keyboard is up
    // (filters, note editors, ...), matching iOS.
    val imeVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    val dockBlocked = hasChatOpen || imeVisible
    LaunchedEffect(dockBlocked) {
        if (dockBlocked) shellChrome.hideDock() else shellChrome.showDock()
    }

    // Dock badge: total unread across DM threads and group chats.
    val dmUnreadMap by app.dmUnread.unread.collectAsStateValue()
    val groupUnreadMap by app.dmUnread.groupUnread.collectAsStateValue()
    val homeBadge = dmUnreadMap.values.sum() + groupUnreadMap.values.sum()
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(currentUserId, hasChatOpen, homeBadge, lifecycle, retryVersion) {
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            // Refresh on resume, unread changes and returning from a chat.
            // Preserve the visible inbox on a failed request.
            refreshInbox()
        }
    }

    // Keep the inbox live while it is on screen. The old screen loaded once
    // and only refreshed on resume, so a message arriving in front of you did
    // not reorder the list, update its preview or raise an unread count.
    LaunchedEffect(currentUserId, lifecycle) {
        if (currentUserId == null) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            val dmLive = try {
                com.wsgpolar.disband.data.RealtimeService.observeChanges("dm_messages")
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            val groupLive = try {
                com.wsgpolar.disband.data.RealtimeService.observeChanges("group_messages")
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            try {
                val flows = listOfNotNull(dmLive?.flow, groupLive?.flow)
                if (flows.isNotEmpty()) {
                    merge(*flows.toTypedArray()).collectLatest {
                        // A burst of messages is one inbox refresh.
                        delay(350)
                        refreshInbox()
                    }
                }
            } finally {
                // The effect is cancelled whenever the screen stops, so the
                // unsubscribe must not inherit that cancellation or the
                // channels are left subscribed for the next screen.
                kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) {
                    runCatching { dmLive?.channel?.leave() }
                    runCatching { groupLive?.channel?.leave() }
                }
            }
        }
    }


    val openChannel = allChannels.firstOrNull { it.id == selectedChannelId && it.serverId == selectedServerId }
    val openGroup = groupChats.firstOrNull { it.id == selectedChannelId }
    if (creatingGroup) currentUserId?.let { me ->
        com.wsgpolar.disband.ui.chat.CreateGroupSheet(
            uid = me,
            onDismiss = { creatingGroup = false },
            onCreated = { id -> scope.launch { refreshInbox(); shellChrome.selectedChannelId = id } },
        )
    }
    val openDm = dmThreads.firstOrNull { it.id == selectedChannelId }

    /**
     * Resolve a friend to a DM thread, make sure the thread is actually in
     * `dmThreads` — the overlay below finds the open chat by looking it up
     * there — and only then point the shell at it. Selecting first would land
     * on a thread the lookup cannot see, and show nothing.
     */
    fun openDmThread(threadId: String) {
        scope.launch {
            if (currentUserId != null && dmThreads.none { it.id == threadId }) {
                dmThreads = runCatching { Database.myDmThreads(currentUserId) }
                    .getOrDefault(dmThreads)
            }
            /*
             Switch tab as well as thread.

             Setting `selectedChannelId` alone opened the conversation while
             the Friends tab was still the visible destination — the chat
             screen called hidesDock(), so the dock disappeared and the friend
             list stayed on screen looking broken, with the DM rendered
             underneath where nobody could see it. Tapping the message button
             on a friend simply appeared to do nothing.

             `navigateTo` moves to Home with no server selected, which is the
             inbox, and points it at the thread.
            */
            shellChrome.navigateTo(Destination.Home, serverId = null, channelId = threadId)
        }
    }

    fun openNotificationSource(source: String) {
        scope.launch {
            // Notification inbox rows store "channel:<uuid>" / "dm:<uuid>" /
            // "/group/<uuid>"; push payloads store a bare uuid. The resolver
            // only understands the bare id, so drop the kind hint first.
            val raw = notificationSourceId(source)
            val resolved = when (val answer = Database.resolveNotificationSource(raw)) {
                null -> null
                else -> when (answer.kind) {
                    "channel" -> PendingNav(serverId = answer.serverId, channelId = answer.id)
                    "dm", "group" -> PendingNav(threadId = answer.id)
                    else -> null
                }
            }
            if (resolved != null) shellChrome.applyPending(resolved)
        }
    }

    val visited = remember { mutableStateListOf(Destination.Home) }
    SideEffect { if (shellChrome.currentDestination !in visited) visited.add(shellChrome.currentDestination) }
    val chatStates = rememberSaveableStateHolder()
    val route = selectedChannelId?.let {
        OpenConversation(it, openChannel, openDm, openGroup,
            servers.firstOrNull { server -> server.id == selectedServerId }?.name.orEmpty())
    }

    Box(modifier.fillMaxSize().background(palette.background)) {
        // Every destination sits under the status bar otherwise — the clock and
        // the notch were landing on top of headers. Applied once here rather
        // than repeated in each screen, so they cannot disagree.
        //
        // Compose each tab on its first visit and retain its state afterwards.
        // Inactive tabs are not measured, drawn, or exposed to accessibility.
        Box(Modifier.fillMaxSize().statusBarsPadding()) {
            Destination.entries.filter { it in visited || it == shellChrome.currentDestination }.forEach { destination ->
                key(destination) {
                val isActive = shellChrome.currentDestination == destination
                val opacity by animateFloatAsState(if (isActive) 1f else 0f,
                    animationSpec = tween(160), label = "destination")
                Layout(
                    modifier = Modifier.fillMaxSize()
                        .then(if (!isActive || hasChatOpen) Modifier.clearAndSetSemantics {} else Modifier)
                        // While a chat covers the shell (or has only just closed),
                        // nothing underneath may take a tap: consumed before any
                        // channel row or rail button sees it.
                        .pointerInput(hasChatOpen) {
                            awaitPointerEventScope {
                                while (true) {
                                    val event = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                                    if (hasChatOpen || shellTapsBlocked()) event.changes.forEach { it.consume() }
                                }
                            }
                        }
                        .graphicsLayer { alpha = opacity },
                    content = {
                    when (destination) {
                        Destination.Friends -> FriendsScreen(
                            app = app,
                            onOpenDm = ::openDmThread,
                        )
                        Destination.Notes -> NotesScreen(app)
                        Destination.You -> YouScreen(app, onOpenNotification = ::openNotificationSource)
                        Destination.Home -> SpacesView(
                            app = app,
                            state = shellChrome,
                            servers = servers,
                            categories = allCategories,
                            channels = allChannels,
                            dmThreads = dmThreads,
                            groupChats = groupChats,
                            loading = if (selectedServerId == null) inboxLoading else spaceLoading,
                            loadError = if (selectedServerId == null) inboxError else spaceError,
                            onRetry = { retryVersion++ },
                            onServerSelected = { server ->
                                shellChrome.navigateTo(Destination.Home, server.id)
                            },
                            onChannelSelected = { channel ->
                                shellChrome.selectedChannelId = channel.id
                            },
                            onThreadSelected = { id ->
                                shellChrome.selectedChannelId = id
                            },
                            onNewGroup = { creatingGroup = true },
                            onGroupSelected = { group ->
                                shellChrome.selectedChannelId = group.id
                            },
                            onInvite = { inviteFor = it },
                            onMembers = { membersFor = it },
                            onOverflow = { overflowFor = it },
                            occupantsFor = { channel ->
                                voiceOccupants[channel.id].orEmpty().map { member ->
                                    VoiceOccupant(
                                        id = member.userId,
                                        name = member.name,
                                        avatarUrl = member.profile?.avatarUrl,
                                        speaking = member.userId in voiceSpeaking,
                                        muted = member.muted,
                                        deafened = member.deafened,
                                        camera = "camera" in member.sfuTracks,
                                        sharing = "screen" in member.sfuTracks,
                                        profile = member.profile,
                                        onStage = channel.isStage != true || member.stageSpeaker,
                                    )
                                }
                            },
                            onAddServer = { showAddSpace = true },
                            onExplore = { showDiscover = true },
                            // Still unwired, but deliberately left as the
                            // panel's own defaults rather than dead params
                            // here: server unread counts and live voice
                            // occupants have no source on Android yet.
                            
                        )
                    }
                    },
                ) { measurables, constraints ->
                    if (isActive) {
                        val placeables = measurables.map { it.measure(constraints) }
                        layout(constraints.maxWidth, constraints.maxHeight) { placeables.forEach { it.place(0, 0) } }
                    } else layout(0, 0) {}
                }
                }
            }
        }

        AnimatedContent(
            targetState = route,
            contentKey = { it?.id },
            transitionSpec = {
                if (targetState != null) {
                    (slideInHorizontally(tween(280)) { it / 5 } + fadeIn(tween(180))) togetherWith fadeOut(tween(120))
                } else {
                    fadeIn(tween(100)) togetherWith (slideOutHorizontally(tween(240)) { it / 4 } + fadeOut(tween(180)))
                }
            },
            label = "conversationNavigation",
        ) { destination ->
            if (destination != null && currentUserId != null) {
                // The conversation is drawn over the space's channel list.
                // Taps on any part of it with nothing tappable (around the
                // message box, the reply banner) used to fall through to the
                // channel underneath and open it. This layer now catches them.
                androidx.compose.foundation.layout.Box(
                    Modifier
                        .fillMaxSize()
                        // Consumed, so nothing behind the chat can treat it as a tap.
                        .pointerInput(Unit) {
                            awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } }
                        },
                ) {
                chatStates.SaveableStateProvider(destination.id) {
                    val close = { shellChrome.selectedChannelId = null }
                    when {
                        destination.channel != null -> {
                            val channel = destination.channel
                            if (channel.type == ChannelType.Voice) VoiceStageView(app, channel, onMinimize = close, onBack = close)
                            else if (channel.type == ChannelType.Forum) com.wsgpolar.disband.ui.chat.ForumScreen(app, channel, destination.serverName, close)
                            else com.wsgpolar.disband.ui.chat.ChannelChatScreen(app, channel, destination.serverName, close)
                        }
                        destination.dm != null -> DmChatScreen(app, destination.dm, close,
                            onRequestChanged = { scope.launch { refreshInbox() } })
                        destination.group != null -> GroupChatScreen(app, destination.group, close,
                            onGroupChanged = { scope.launch { refreshInbox() } })
                        else -> {
                            androidx.activity.compose.BackHandler(onBack = close)
                            androidx.compose.foundation.layout.Column(
                                Modifier.fillMaxSize().background(palette.background).statusBarsPadding().padding(24.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                            ) {
                                val waiting = if (selectedServerId != null) spaceLoading else inboxLoading
                                if (waiting) androidx.compose.material3.CircularProgressIndicator(color = palette.accent)
                                androidx.compose.material3.Text(
                                    if (waiting) "Opening conversation…" else "This conversation couldn't be opened.",
                                    color = palette.textSecondary,
                                )
                                if (!waiting) com.wsgpolar.disband.ui.components.TextButton(onClick = { retryVersion++ }) {
                                    androidx.compose.material3.Text("Try again")
                                }
                                com.wsgpolar.disband.ui.components.TextButton(onClick = close) { androidx.compose.material3.Text("Back") }
                            }
                        }
                    }
                }
                }
            } else Box(Modifier.fillMaxSize())
        }

        // Offline indicator, overlaid at the very top of the shell.
        com.wsgpolar.disband.core.OfflineBanner(Modifier.align(Alignment.TopCenter).statusBarsPadding())

        // Rows fade out behind the dock instead of showing above and below it.
        AnimatedVisibility(
            visible = shellChrome.dockVisible, enter = fadeIn(), exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            Box(
                Modifier.fillMaxWidth().height(com.wsgpolar.disband.core.dockClearance() + 12.dp)
                    .background(Brush.verticalGradient(0f to palette.background.copy(alpha = 0f), 0.6f to palette.background)),
            )
        }

        // The dock sits above the shell but below an open chat, and slides away
        // whenever a conversation takes the screen. It floats: a small inset
        // above the navigation bar, not edge-attached.
        AnimatedVisibility(
            visible = shellChrome.dockVisible,
            enter = slideInVertically { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            FloatingDock(
                state = shellChrome,
                onDestinationSelected = { destination ->
                    shellChrome.navigateTo(destination)
                },
                homeBadge = homeBadge,
                modifier = Modifier
                    .navigationBarsPadding()
                    .padding(bottom = 6.dp)
                    .background(Color.Transparent),
            )
        }

        // In voice but looking elsewhere: a pill to get back, mute or leave.
        val voiceRoom by app.voice.room.collectAsStateValue()
        val voiceMembers by app.voice.members.collectAsStateValue()
        val voiceMuted by app.voice.micMuted.collectAsStateValue()
        val voiceStage by app.voice.stage.collectAsStateValue()
        val inVoice = voiceRoom
        var groupCallOpen by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
        AnimatedVisibility(
            visible = inVoice != null && shellChrome.dockVisible,
            enter = slideInVertically { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            if (inVoice != null) {
                val me = voiceMembers.firstOrNull { it.userId == currentUserId }
                com.wsgpolar.disband.ui.calls.VoicePill(
                    participantCount = voiceMembers.size,
                    channelName = inVoice.name,
                    micMuted = voiceMuted,
                    canMute = voiceStage == null || me?.stageSpeaker == true,
                    isStage = voiceStage != null,
                    onToggleMute = { app.voice.toggleMute() },
                    onLeave = { app.voice.leave() },
                    onReturn = {
                        if (inVoice.isGroup) { groupCallOpen = true; return@VoicePill }
                        shellChrome.navigateTo(Destination.Home, inVoice.serverId)
                        shellChrome.selectedChannelId = inVoice.channelId
                    },
                    modifier = Modifier.navigationBarsPadding().padding(bottom = 78.dp),
                )
            }
        }

        com.wsgpolar.disband.ui.calls.GroupCallOverlay(app, open = groupCallOpen, onOpenChange = { groupCallOpen = it })
        CallOverlay(app, shellChrome = shellChrome)
        com.wsgpolar.disband.ui.calls.GroupRingBanner(app, Modifier.align(Alignment.TopCenter))
        MessageBannerHost(onOpen = ::openNotificationSource, modifier = Modifier.align(Alignment.TopCenter))
    }

    // The rail's + and Explore, and an invite link that opened the app.
    val openSpace: (String) -> Unit = { id -> shellChrome.navigateTo(Destination.Home, id) }
    if (showAddSpace) {
        AddSpaceSheet(
            app = app,
            onDismiss = { showAddSpace = false },
            onOpenSpace = openSpace,
            onExplore = { showDiscover = true },
        )
    }
    if (showDiscover) {
        DiscoverSheet(app = app, onDismiss = { showDiscover = false }, onOpenSpace = openSpace)
    }
    inviteToJoin?.let { code ->
        InviteJoinSheet(app = app, code = code, onDismiss = { inviteToJoin = null }, onOpenSpace = openSpace)
    }

    // The three sheets the space header opens.
    inviteFor?.let { server ->
        InviteSheet(server = server, onDismiss = { inviteFor = null })
    }
    membersFor?.let { server ->
        MembersSheet(server = server, presence = app.presence.statuses, onDismiss = { membersFor = null })
    }
    overflowFor?.let { server ->
        ServerOverflowSheet(
            app = app,
            server = server,
            onDismiss = { overflowFor = null },
            // Leaving a space you are looking at has to put you somewhere
            // else, or the panel renders a server you are no longer in.
            onLeft = { shellChrome.selectedServerId = null },
            onOpenSettings = { settingsFor = server },
        )
    }
    settingsFor?.let { server ->
        SpaceSettingsScreen(
            app = app,
            server = servers.firstOrNull { it.id == server.id } ?: server,
            onDismiss = { settingsFor = null },
            onDeleted = {
                settingsFor = null
                shellChrome.selectedServerId = null
            },
            onChannelsChanged = {
                loadedSpaces.remove(server.id)
                retryVersion++
            },
        )
    }
}

private data class OpenConversation(
    val id: String,
    val channel: Channel?,
    val dm: DmThread?,
    val group: GroupChat?,
    val serverName: String,
)

/**
 * Android 13+ shows nothing until the app is allowed to post notifications,
 * and the only place that asked was a row deep in You — so most people never
 * got a message or call notification at all. Ask once after sign-in, as iOS
 * does; after that the row in You is the way back.
 */
@Composable
private fun AskForNotificationsOnce() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        val prefs = context.getSharedPreferences("disband_prefs", Context.MODE_PRIVATE)
        if (granted || prefs.getBoolean(NOTIFICATIONS_ASKED, false)) return@LaunchedEffect
        prefs.edit().putBoolean(NOTIFICATIONS_ASKED, true).apply()
        launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}

private const val NOTIFICATIONS_ASKED = "notifications_asked_v1"
