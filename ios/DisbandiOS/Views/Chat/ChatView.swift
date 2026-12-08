import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

/// Shared conversation screen used for channels, DMs, and group chats.
struct ChatView: View {
    @Environment(AppState.self) private var app
    @Environment(CallManager.self) private var call
    @Environment(DmUnreadStore.self) private var unreadStore
    @Environment(VoiceSession.self) private var voice
    @Environment(DirectMessagesViewModel.self) private var directMessages
    @Environment(PresenceService.self) private var presence
    @State private var model: ChatViewModel
    /// The channel's space and how many of its members are online, for the
    /// line under the title. Nil until known.
    @State private var channelServerId: String?
    /// The bots' slash commands in this space, loaded when "/" is typed.
    @State private var botCommands: [BotCommand] = []
    @State private var runningCommand: BotCommand?
    @State private var onlineCount: Int?
    /// The space's roles and holders, for author name colours.
    @State private var spaceRoles: SpaceRoles?
    /// The message being forwarded (the sheet is open while set).
    @State private var forwarding: DisplayMessage?
    @State private var showPins = false
    /// Ids of this conversation's pinned messages, for Pin / Unpin.
    @State private var pinnedIds: Set<String> = []
    /// Pin messages here: anyone in a DM, `pin_messages` in a space.
    @State private var canPin = false
    /// Read here as well as passed in: a chat opened from a notification or a
    /// saved message arrives without `canModerate`.
    @State private var managesMessages = false
    /// A pinned message to scroll to once the sheet has closed.
    @State private var pendingJumpId: String?
    /// A short confirmation ("Forwarded to Sam").
    @State private var notice: String?
    @State private var showSearch = false
    @State private var reportingMessage: DisplayMessage?
    /// A search result in another channel of the space, opened on top.
    @State private var openedElsewhere: ChatSource?
    @State private var saved = SavedMessages.shared
    /// The composer's text is kept per conversation, as the web does.
    @State private var draftLoaded = false
    @State private var draft = ""
    /// The list of messages, and whether it is showing the newest one.
    @State private var list = ChatListProxy()
    /// Secret DMs: set for a DM once the chat opens.
    @State private var secret: SecretChatState?
    @State private var showSecretSettings = false
    @Environment(\.scenePhase) private var scenePhase
    @State private var rowActions = ChatRowActions()
    @State private var atBottom = true
    @State private var showGifPicker = false
    @State private var showExpressions = false
    @State private var showPollSheet = false
    @State private var showGiftPicker = false
    @State private var showPhotoPicker = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var openProfile: Profile?
    /// Set while a tapped mention is being looked up, so the sheet can show
    /// something immediately rather than after a round trip.
    @State private var mentionLookup: String?
    /// The message whose actions drawer is open.
    @State private var actionTarget: DisplayMessage?
    @State private var replyingTo: DisplayMessage?
    /// My message being edited: the composer holds its text until saved.
    @State private var editingMessage: DisplayMessage?
    /// What was in the composer before editing began, given back afterwards.
    @State private var draftBeforeEdit = ""
    /// Photos and videos picked for the next message, as on desktop: they
    /// wait above the composer (up to ten) until you send.
    @State private var staged: [StagedAttachment] = []
    /// Who an "@" being typed could mean.
    @State private var mentions: MentionSearch
    /// The last text sent and when, to catch the keyboard re-inserting it.
    @State private var lastSent: (text: String, at: Date) = ("", .distantPast)

    /// Height of the software keyboard: the composer sits differently with it up.
    @State private var keyboardHeight: CGFloat = 0
    /// Unread messages waiting when the chat was opened (DMs and groups).
    @State private var unreadAtOpen = 0
    /// The first of those: the "NEW" line is drawn above it.
    @State private var unreadAnchorId: String?
    /// Messages that arrived while the reader was scrolled up.
    @State private var missedCount = 0
    /// A message lit for a moment after jumping to it from a reply.
    @State private var highlightedId: String?

    /// The DM peer, when `source` is `.dm`. Enables the header call button.
    var callPeer: Profile?
    /// True when the reader may remove other people's messages here — the
    /// server owner, or a role with manage_messages. Only meaningful for a
    /// server channel; nobody moderates a DM or a group chat.
    var canModerate: Bool = false
    /// Set when you can't post here (read-only, no permission, timed out);
    /// the composer is replaced by this explanation, as on the web.
    var composerLockedReason: String?

    init(source: ChatSource, callPeer: Profile? = nil, canModerate: Bool = false,
         composerLockedReason: String? = nil) {
        _model = State(initialValue: ChatViewModel(source: source))
        _mentions = State(initialValue: MentionSearch(source: source))
        self.canModerate = canModerate
        self.callPeer = callPeer
        self.composerLockedReason = composerLockedReason
    }

    var body: some View {
        VStack(spacing: 0) {
            if let secret {
                SecretChatBanner(state: secret, currentUserId: app.currentUserId,
                                 peerName: callPeer?.name ?? "They") { showSecretSettings = true }
            }
            messageList
                .overlay(alignment: .bottom) {
                    if let secret, secret.pull > 0 { SecretPullIndicator(state: secret) }
                }
                // Floating, not stacked: the pill must not take layout height
                // or the composer and the last message jump every time
                // somebody starts and stops typing.
                .overlay(alignment: .bottomTrailing) {
                    TypingBubble(
                        typers: model.typers,
                        profiles: model.typingProfiles,
                        groupContext: model.isGroupScope
                    )
                    .animation(.spring(response: 0.32, dampingFraction: 0.82),
                               value: model.typers.map(\.userId))
                }
            if let error = model.sendError { sendErrorBanner(error) }
            if let notice {
                Label(notice, systemImage: "checkmark.circle.fill")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Brand.textSecondary)
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .background(Brand.surface, in: Squircle())
                    .padding(.bottom, 6)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if case .dm(let threadId, _) = model.source {
                MessageRequestBar(threadId: threadId, peer: callPeer)
            }
            if let composerLockedReason {
                lockedComposer(composerLockedReason)
            } else {
                if let editingMessage { editBanner(editingMessage) }
                else if let replyingTo { replyBanner(replyingTo) }
                if case .channel = model.source,
                   let matches = BotCommandSuggestionList.matching(draft, in: botCommands) {
                    BotCommandSuggestionList(commands: matches) { cmd in
                        draft = ""
                        runningCommand = cmd
                    }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
                }
                                if mentionQuery != nil, !mentions.results.isEmpty {
                    MentionSuggestionList(results: mentions.results) { pick in
                        draft = MentionSearch.applying(pick, to: draft)
                        mentions.clear()
                    }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
                }
                if !staged.isEmpty { stagedStrip }
                // Progress shows on the message itself, so the composer stays usable.
                MessageComposer(text: $draft, uploading: false, onSend: sendDraft,
                                onGif: { showGifPicker = true },
                                onExpressions: editingMessage == nil ? { showExpressions = true } : nil,
                                onPhoto: { if staged.count < maxAttachments { showPhotoPicker = true } },
                                onPoll: editingMessage == nil ? { showPollSheet = true } : nil,
                                onGift: editingMessage == nil ? { showGiftPicker = true } : nil,
                                placeholder: composerPlaceholder,
                                hasAttachments: !staged.isEmpty,
                                onPasteImages: editingMessage == nil ? { stagePasted($0) } : nil)
                                // With the keyboard closed, sit down into the
                                // home-indicator strip as Discord and Messages
                                // do. Above the full 34pt safe area plus its
                                // own padding, the box floated over a band of
                                // empty space. With the keyboard up it keeps
                                // its normal gap above the keys.
                                .padding(.bottom, keyboardHeight > 0 ? 0 : -6)
                                .animation(.easeOut(duration: 0.25), value: keyboardHeight > 0)
                                .onChange(of: draft) {
                                    if let name = app.profile?.name, !draft.isEmpty, !draft.hasPrefix("/") {
                                        model.notifyTyping(displayName: name)
                                    }
                                    if draft.hasPrefix("/") { Task { await loadBotCommands() } }
                                }
            }
        }
        .background(Brand.surfaceRaised)
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)
        ) { note in
            let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
            keyboardHeight = frame?.height ?? 0
        }
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)
        ) { _ in
            keyboardHeight = 0
        }
        .sheet(item: $runningCommand) { cmd in
            if case .channel(let id, _) = model.source, let serverId = channelServerId {
                BotCommandSheet(command: cmd, channelId: id, serverId: serverId) {}
                    .sheetDetents([.medium, .large])
            }
        }
        .navigationTitle(model.source.title)
        .navigationBarTitleDisplayMode(.inline)
        .solidNavigationBar()
        .toolbar {
            BarItem(placement: .principal) { headerTitle }
            BarItem(placement: .topBarTrailing) {
                Button { showSearch = true } label: {
                    Image(systemName: "magnifyingglass").foregroundStyle(Brand.textSecondary)
                }
                .accessibilityLabel("Search messages")
            }
            if secret != nil {
                BarItem(placement: .topBarTrailing) {
                    Button { showSecretSettings = true } label: {
                        Image(systemName: secret?.mode == .off ? "eye.slash" : "eye.slash.fill")
                            .foregroundStyle(secret?.mode == .off ? Brand.textSecondary : Color.purple)
                    }
                    .accessibilityLabel("Secret Chat")
                }
            }
            if showsPinsButton {
                BarItem(placement: .topBarTrailing) {
                    Button { showPins = true } label: {
                        Image(systemName: "pin")
                            .foregroundStyle(Brand.textSecondary)
                    }
                    .accessibilityLabel("Pinned messages")
                }
            }
            if case .group(let groupId, let name) = model.source {
                BarItem(placement: .topBarTrailing) {
                    groupCallButton(groupId: groupId, name: name)
                }
            }
            if case .dm = model.source {
                BarItem(placement: .topBarTrailing) {
                    Button {
                        guard let peer = callPeer else { return }
                        Task { await call.startCall(peer: peer) }
                    } label: {
                        Image(systemName: "phone.fill")
                            .foregroundStyle(call.phase == .idle ? Brand.online : Brand.textMuted)
                    }
                    .disabled(call.phase != .idle || callPeer == nil)
                }
            }
        }
        .hidesDock()
        .sheet(item: $actionTarget) { target in
            MessageActionsSheet(message: target,
                                reacted: Set((model.reactions[target.id] ?? []).filter(\.reacted).map(\.emoji)),
                                groups: actions(for: target)) { emoji in
                Task { await model.toggleReaction(messageId: target.id, emoji: emoji) }
            }
        }
        .task {
            switch model.source {
            case .dm(let threadId, _):
                let state = SecretChatState(threadId: threadId)
                secret = state
                list.secretPullEnabled = true
                list.onSecretPull = { state.pull = $0 }
                list.onSecretToggle = { [app] in Task { await state.toggle(by: app.currentUserId) } }
                Task { await state.load() }
                unreadAtOpen = unreadStore.count(for: threadId)
                unreadStore.markActive(threadId: threadId)
                // Opening the chat always brings its row back, even if the
                // user closed it from the list earlier.
                directMessages.unhideThread(threadId)
                // Persist the read cursor so the state syncs across devices and
                // survives relaunch.
                Task { try? await DatabaseService.markDmRead(threadId: threadId) }
            case .group(let groupId, _):
                unreadAtOpen = unreadStore.countGroup(for: groupId)
                unreadStore.markGroupActive(groupId: groupId)
                Task { try? await DatabaseService.markGroupRead(groupId: groupId) }
            case .channel(let channelId, _):
                // Clears the channel's dot here and, through channel_reads,
                // on every other device.
                ChannelUnreadStore.shared.open(channelId: channelId)
            }
            // Silences push banners for this conversation while it is open.
            ActiveChat.shared.open(model.source.notificationSourceId)
            await model.start(currentUserId: app.currentUserId, profile: app.profile)
            placeUnreadLine()
        }
        .onDisappear {
            switch model.source {
            case .dm(let threadId, _):
                SecretChatState.leave(threadId: threadId)
                unreadStore.clearActive()
            case .group:
                unreadStore.clearGroupActive()
            case .channel(let channelId, _):
                ChannelUnreadStore.shared.close(channelId: channelId)
            }
            ActiveChat.shared.close(model.source.notificationSourceId)
            model.stop()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background, case .dm(let threadId, _) = model.source {
                SecretChatState.leave(threadId: threadId)
            } else if phase == .active, let secret {
                // Left while in the background: what was on screen is gone for you.
                if secret.mode == .leave { model.messages = [] }
                Task { await secret.load() }
            }
        }
        .sheet(isPresented: $showSecretSettings) {
            if let secret { SecretChatSettingsSheet(state: secret, currentUserId: app.currentUserId) }
        }
        .sheet(isPresented: $showGifPicker) { GifPickerView { sendGif($0) } }
        .sheet(item: $forwarding) { message in
            if let uid = app.currentUserId {
                ForwardSheet(message: message, currentUserId: uid) { done in
                    showNotice(done)
                }
            }
        }
        .sheet(isPresented: $showPins) {
            PinnedMessagesSheet(source: model.source, canUnpin: canPin,
                                onJump: { pendingJumpId = $0 },
                                onChanged: { Task { await loadPins() } })
        }
        .task(id: model.source) { await loadPinPermissionAndPins() }
        .task(id: app.currentUserId) {
            if !saved.loaded { await saved.load(userId: app.currentUserId) }
        }
        .sheet(isPresented: $showSearch) {
            MessageSearchView(source: model.source, serverId: channelServerId) { hit, channelName in
                openSearchResult(hit, channelName: channelName)
            }
        }
        .sheet(item: $reportingMessage) { message in
            ReportSheet(target: .message(id: message.id, surface: model.source.contextType,
                                         preview: ExpressionStore.shared.decode(message.content)))
        }
        .navigationDestination(item: $openedElsewhere) { source in
            ChatView(source: source, canModerate: canModerate)
        }
        .onAppear {
            restoreDraft()
            // Coming back to this chat from one pushed over it: the shared
            // role table belongs to whichever chat is on screen.
            if isChannel, let spaceRoles {
                ChatMarkdown.setRoles(spaceRoles.roles.map { (name: $0.name, color: $0.color) })
            } else if !isChannel {
                ChatMarkdown.setRoles([])
            }
        }
        .onChange(of: draft) { _, value in storeDraft(value) }
        .sheet(isPresented: $showExpressions) {
            ExpressionPickerSheet(
                onSticker: { sendSticker($0) },
                onEmoji: { code in
                    let needsSpace = !(draft.last?.isWhitespace ?? true)
                    draft += (needsSpace ? " " : "") + code + " "
                })
        }
        .task { await ExpressionStore.shared.loadMySpaces() }
        .sheet(isPresented: $showGiftPicker) {
            GiftPickerSheet { link in
                let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                draft = trimmed.isEmpty ? link : "\(trimmed) \(link)"
            }
        }
        .sheet(isPresented: $showPollSheet) { PollCreateSheet { sendPoll($0) } }
        .sheet(item: $openProfile) {
            // Re-inject the services at the sheet's root: SwiftUI on Mac
            // (Designed for iPad) does not carry the presenter's environment
            // into a sheet (FB16112395), and the chat opened by "Message"
            // needs all of these. The profile itself takes its viewer values
            // directly for the same reason.
            ProfileDetailView(profile: $0, viewerId: app.currentUserId, presence: presence,
                              onCall: call.phase == .idle ? { peer in Task { await call.startCall(peer: peer) } } : nil,
                              // Roles belong to a space: never in a DM or group.
                              serverId: isChannel ? channelServerId : nil)
                .environment(app)
                .environment(call)
                .environment(unreadStore)
                .environment(voice)
                .environment(directMessages)
                .environment(presence)
                // A glance, not a destination: it opens part-height and is
                // dragged up only if you want the whole profile.
                .sheetDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        // Up to ten, matching the database constraint and the web composer.
        // A video still travels alone: it needs converting and streaming from
        // disk, which does not belong in a batch of photos.
        .photosPicker(isPresented: $showPhotoPicker, selection: $photoItems,
                      maxSelectionCount: max(1, maxAttachments - staged.count),
                      matching: .any(of: [.images, .videos]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task { await stage(items) }
        }
        .task(id: mentionQuery) {
            guard let query = mentionQuery else { mentions.clear(); return }
            await mentions.search(query, local: mentionLocals)
        }
        // Re-counted whenever the set of visible people changes.
        .task(id: onlinePresenceKey) { await refreshOnlineCount() }
        // The space's roles, so role pings show in their colour.
        .task(id: model.source) {
            guard case .channel(let id, _) = model.source else {
                // Role chips are drawn from one shared table; a DM or group
                // must not keep the last space's roles (reports 1984bf74,
                // ad0498d5).
                ChatMarkdown.setRoles([])
                spaceRoles = nil
                return
            }
            if channelServerId == nil { channelServerId = await ServerOnlineCount.serverId(forChannel: id) }
            guard let serverId = channelServerId,
                  let space = await SpaceRoles.load(serverId: serverId) else { return }
            ChatMarkdown.setRoles(space.roles.map { (name: $0.name, color: $0.color) })
            spaceRoles = space
        }
        .onAppear { connectList() }
    }

    // MARK: - Mentions

    private var mentionQuery: String? { MentionSearch.query(in: draft) }

    /// Who can be mentioned outside a space: the DM's other person, the
    /// group's members, and anyone who has spoken here.
    private var mentionLocals: [Profile] {
        var people: [Profile] = []
        if let callPeer { people.append(callPeer) }
        if case .group(let id, _) = model.source,
           let members = directMessages.groups.first(where: { $0.id == id })?.members {
            people += members
        }
        people += model.messages.compactMap(\.author)
        var seen = Set<String>()
        return people.filter { $0.id != app.currentUserId && seen.insert($0.id).inserted }
    }

    // MARK: - Header

    private var composerPlaceholder: String {
        switch model.source {
        case .channel(_, let name): return "Message #\(name)"
        case .dm(_, let title): return "Message @\(title)"
        case .group(_, let name): return "Message \(name)"
        }
    }

    /// Who or where this is, at a glance: the person's avatar with their
    /// live status (a DM), the group's picture, or the channel's #, then the
    /// name and a status line: "● 16 Online", "Online", "4 members".
    private var headerTitle: some View {
        Button {
            if case .dm = model.source, let peer = callPeer {
                Haptics.tap()
                openProfile = peer
            }
        } label: {
            HStack(spacing: 9) {
                headerIcon
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 4) {
                        Text(headerName)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Brand.textPrimary)
                            .lineLimit(1)
                        if case .dm = model.source, callPeer != nil {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Brand.textMuted)
                        }
                    }
                    if let subtitle = headerSubtitle {
                        HStack(spacing: 4) {
                            if let dot = subtitle.dot, !isDm {
                                Circle().fill(dot).frame(width: 6, height: 6)
                            }
                            Text(subtitle.text)
                                .font(.system(size: 12))
                                .foregroundStyle(Brand.textMuted)
                                .contentTransition(.numericText())
                        }
                        .transition(.opacity)
                    }
                }
            }
            .animation(.snappy, value: onlineCount)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    private var isDm: Bool {
        if case .dm = model.source { return true }
        return false
    }

    /// The channel's name without its "#": the glyph is drawn beside it.
    private var headerName: String {
        if case .channel(_, let name) = model.source { return name }
        return model.source.title
    }

    @ViewBuilder private var headerIcon: some View {
        switch model.source {
        case .dm:
            if let peer = callPeer {
                AvatarView(url: peer.avatarUrl, name: peer.name, size: 32,
                           status: presence.status(for: peer.id))
            }
        case .group(let id, let name):
            AvatarView(url: directMessages.groups.first { $0.id == id }?.iconUrl, name: name, size: 32)
        case .channel:
            Image(systemName: "number")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Brand.textSecondary)
                .frame(width: 30, height: 30)
                .background(Brand.elevated, in: Circle())
        }
    }

    /// Where the "NEW" line goes: above the oldest message that was unread
    /// when the chat opened.
    private func placeUnreadLine() {
        guard unreadAtOpen > 0, unreadAnchorId == nil else { return }
        let theirs = model.messages.filter { $0.authorId != app.currentUserId }
        guard !theirs.isEmpty else { return }
        let first = theirs[max(0, theirs.count - unreadAtOpen)]
        withAnimation(Motion.quick) { unreadAnchorId = first.id }
    }

    private var draftKey: String? {
        app.currentUserId.map { "draft:\($0):\(model.source.cacheKey)" }
    }

    private func restoreDraft() {
        guard !draftLoaded else { return }
        draftLoaded = true
        guard let key = draftKey, draft.isEmpty,
              let saved = UserDefaults.standard.string(forKey: key), !saved.isEmpty else { return }
        draft = saved
    }

    /// An edit borrows the composer, so it is never saved as the draft.
    private func storeDraft(_ value: String) {
        guard draftLoaded, editingMessage == nil, let key = draftKey else { return }
        if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            UserDefaults.standard.removeObject(forKey: key)
        } else {
            UserDefaults.standard.set(value, forKey: key)
        }
    }

    private func openSearchResult(_ hit: MessageSearchView.Hit, channelName: String?) {
        if hit.containerId == model.source.notificationSourceId {
            pendingJumpId = hit.messageId
        } else if hit.sourceKind == "channel" {
            openedElsewhere = .channel(id: hit.containerId, name: channelName ?? "channel")
        }
    }

    private var isChannel: Bool {
        if case .channel = model.source { return true }
        return false
    }

    /// Pins exist in DMs and channels (the web has none in group chats).
    private var showsPinsButton: Bool {
        if case .group = model.source { return false }
        return true
    }

    private func showNotice(_ text: String) {
        withAnimation(Motion.quick) { notice = text }
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            withAnimation(Motion.quick) { if notice == text { notice = nil } }
        }
    }

    private func loadPinPermissionAndPins() async {
        switch model.source {
        case .dm:
            canPin = true
        case .group:
            // The web offers pins in DMs and spaces only.
            canPin = false
            return
        case .channel(let id, _):
            if channelServerId == nil { channelServerId = await ServerOnlineCount.serverId(forChannel: id) }
            if let serverId = channelServerId {
                let permissions = await ServerAdmin.permissions(serverId: serverId)
                canPin = permissions["pin_messages"] == true
                managesMessages = permissions["manage_messages"] == true
            }
        }
        await loadPins()
    }

    private func loadPins() async {
        guard let pins = try? await PinService.pins(source: model.source) else { return }
        pinnedIds = Set(pins.map(\.messageId))
    }

    private func togglePin(_ message: DisplayMessage, pinned: Bool) async {
        do {
            if pinned {
                try await PinService.unpin(messageId: message.id, in: model.source)
                pinnedIds.remove(message.id)
                showNotice("Message unpinned")
            } else {
                try await PinService.pin(message, in: model.source)
                pinnedIds.insert(message.id)
                showNotice("Message pinned")
            }
        } catch {
            model.sendError = pinned ? "Couldn't unpin that message." : "Couldn't pin that message."
        }
    }

    /// Scrolls to a message (the one a reply points at) and lights it briefly.
    private func jump(to id: String) {
        guard let row = model.messages.first(where: { $0.id == id }) else { return }
        Haptics.tap()
        list.scroll(to: row.listId)
        highlightedId = id
        Task {
            try? await Task.sleep(for: .milliseconds(1600))
            if highlightedId == id { highlightedId = nil }
        }
    }

    /// Everything the list reports back, wired up once.
    private func connectList() {
        func message(_ rowId: String) -> DisplayMessage? { model.messages.first { $0.listId == rowId } }
        list.onHold = { id in
            guard let target = message(id), !target.pending else { return }
            Haptics.soft()
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            actionTarget = target
        }
        list.onDoubleTap = { id in
            guard let target = message(id), !target.pending, let emoji = DoubleTapReaction.emoji else { return }
            Haptics.tap()
            Task { await model.toggleReaction(messageId: target.id, emoji: emoji) }
        }
        list.swipes = { id in
            guard composerLockedReason == nil, let target = message(id), !target.pending else { return [] }
            return canEdit(target) ? [.reply, .edit] : [.reply]
        }
        list.onSwipe = { id, swipe in
            guard let target = message(id) else { return }
            switch swipe {
            case .reply: withAnimation(Motion.quick) { replyingTo = target }
            case .edit: startEditing(target)
            }
        }
        list.onAtBottom = { at in
            withAnimation(Motion.quick) {
                atBottom = at
                if at { missedCount = 0 }
            }
        }
        list.onMissed = { count in
            Haptics.soft()
            withAnimation(Motion.pop) { missedCount += count }
        }
        list.onReachTop = { Task { await model.loadOlder() } }
        rowActions.openMention = { openMention($0) }
        rowActions.openAuthor = { openProfile = $0 }
        rowActions.openReply = { jump(to: $0) }
        rowActions.react = { message, emoji in
            Task { await model.toggleReaction(messageId: message.id, emoji: emoji) }
        }
    }

    private func canEdit(_ message: DisplayMessage) -> Bool {
        message.authorId == app.currentUserId && !message.pending && message.webhook == nil && !message.content.isEmpty
    }

    /// What the drawer offers for a message, in its groups.
    private func actions(for target: DisplayMessage) -> [[MessageActionsSheet.Action]] {
        typealias Action = MessageActionsSheet.Action
        let mine = target.authorId == app.currentUserId
        var main: [Action] = []
        if composerLockedReason == nil {
            if canEdit(target) { main.append(Action(id: "Edit Message", symbol: "pencil") { startEditing(target) }) }
            main.append(Action(id: "Reply", symbol: "arrowshape.turn.up.left.fill") {
                withAnimation(Motion.quick) { replyingTo = target }
            })
        }
        if app.currentUserId != nil {
            main.append(Action(id: "Forward", symbol: "arrowshape.turn.up.right.fill") { forwarding = target })
        }

        var more: [Action] = []
        if !target.content.isEmpty {
            more.append(Action(id: "Copy Text", symbol: "doc.on.doc.fill") {
                UIPasteboard.general.string = ExpressionStore.shared.decode(target.content)
                showNotice("Copied")
            })
            more.append(Action(id: "Speak Message", symbol: "speaker.wave.2.fill") { Speaker.shared.speak(target.content) })
        }
        let savedRow = saved.saved(target.id, context: model.source.contextType)
        more.append(Action(id: savedRow == nil ? "Save Message" : "Remove from Saved",
                           symbol: savedRow == nil ? "bookmark.fill" : "bookmark.slash.fill") {
            Task {
                if let savedRow {
                    if let problem = await saved.unsave(savedRow) { model.sendError = problem }
                    else { showNotice("Removed from saved") }
                } else if let problem = await saved.save(target, in: model.source) {
                    model.sendError = problem
                } else {
                    showNotice("Message saved")
                }
            }
        })
        if canPin {
            let pinned = pinnedIds.contains(target.id)
            more.append(Action(id: pinned ? "Unpin Message" : "Pin Message", symbol: pinned ? "pin.slash.fill" : "pin.fill") {
                Task { await togglePin(target, pinned: pinned) }
            })
        }

        var last: [Action] = []
        if !mine, target.webhook == nil {
            last.append(Action(id: "Report Message", symbol: "exclamationmark.shield.fill", destructive: true) {
                reportingMessage = target
            })
        }
        if mine || canModerate || managesMessages {
            last.append(Action(id: "Delete Message", symbol: "trash.fill", destructive: true) {
                Task { await model.deleteMessage(target) }
            })
        }
        return [main, more, last]
    }

    private var headerSubtitle: (text: String, dot: Color?)? {
        switch model.source {
        case .channel:
            guard let onlineCount else { return nil }
            return ("\(onlineCount) Online", Brand.online)
        case .dm:
            guard let peer = callPeer else { return nil }
            let status = presence.status(for: peer.id)
            let color: Color = switch status {
            case .online: Brand.online
            case .idle: Brand.idle
            case .dnd: Brand.dnd
            case .offline: Brand.textMuted
            }
            return (status == .offline ? "Offline" : status.label, color)
        case .group(let id, _):
            guard let count = directMessages.groups.first(where: { $0.id == id })?.members?.count else { return nil }
            return ("\(count) member\(count == 1 ? "" : "s")", nil)
        }
    }

    /// Key the recount on *who* is visible, not how many entries the map has.
    /// An online → invisible transition keeps the same number of keys, so the
    /// old `.task(id: statuses.count)` never re-ran and the header kept showing
    /// the person as online.
    private var onlinePresenceKey: String {
        presence.statuses
            .filter { $0.value != .offline }
            .keys
            .sorted()
            .joined(separator: ",")
    }

    private func refreshOnlineCount() async {
        guard case .channel(let id, _) = model.source else { return }
        if channelServerId == nil { channelServerId = await ServerOnlineCount.serverId(forChannel: id) }
        guard let serverId = channelServerId else { return }
        let online = presence.statuses.filter { $0.value != .offline }.map(\.key)
        onlineCount = await ServerOnlineCount.count(serverId: serverId, online: online)
    }

    private func lockedComposer(_ reason: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "lock.fill").foregroundStyle(Brand.textMuted)
            Text(reason)
                .font(.subheadline)
                .foregroundStyle(Brand.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Brand.divider, lineWidth: 1))
        .padding(.horizontal, 10)
        .padding(.top, 6)
        .padding(.bottom, 8)
    }

    private func sendErrorBanner(_ message: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Brand.dnd)
            Text(message).font(.subheadline).foregroundStyle(Brand.textPrimary)
            Spacer(minLength: 0)
            Button { withAnimation { model.sendError = nil } } label: {
                Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(Brand.textMuted)
            }
            .accessibilityLabel("Dismiss")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Brand.dnd.opacity(0.15), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(.horizontal, 10)
        .padding(.top, 6)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .task(id: message) {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            withAnimation { if model.sendError == message { model.sendError = nil } }
        }
    }

    /// Joins the group's call if one is running, otherwise starts one and
    /// rings everyone — the same behaviour as the web.
    private func groupCallButton(groupId: String, name: String) -> some View {
        let inThisCall = voice.isIn(groupId)
        return Button {
            if inThisCall {
                voice.minimized = false
                return
            }
            let group = directMessages.groups.first { $0.id == groupId }
            Task {
                await voice.startGroupCall(groupId: groupId, name: name,
                                           iconUrl: group?.iconUrl,
                                           memberIds: group?.members?.map(\.id) ?? [])
            }
        } label: {
            Image(systemName: inThisCall ? "phone.connection.fill" : "phone.fill")
                .foregroundStyle(call.phase == .idle ? Brand.online : Brand.textMuted)
        }
        .disabled(call.phase != .idle)
        .accessibilityLabel(inThisCall ? "Return to call" : "Start group call")
    }

    private var messageList: some View {
        ChatMessages(model: model, proxy: list, actions: rowActions, currentUserId: app.currentUserId,
                     unreadAnchorId: unreadAnchorId, highlightedId: highlightedId, roles: spaceRoles,
                     peer: callPeer, groupIconUrl: groupIconUrl)
            .equatable()
            .overlay(alignment: .bottom) { jumpButton }
            .onChange(of: pendingJumpId) { _, id in
                guard let id else { return }
                pendingJumpId = nil
                if model.messages.contains(where: { $0.id == id }) {
                    jump(to: id)
                } else {
                    showNotice("That message is further back than what's loaded.")
                }
            }
    }

    private var groupIconUrl: String? {
        guard case .group(let id, _) = model.source else { return nil }
        return directMessages.groups.first { $0.id == id }?.iconUrl
    }

    /// Back to the newest message: a plain arrow, or "3 new messages" when
    /// some arrived while you were reading further up.
    @ViewBuilder private var jumpButton: some View {
        if !atBottom || missedCount > 0, !model.messages.isEmpty {
            Button {
                Haptics.tap()
                list.scrollToBottom()
                withAnimation(Motion.quick) { missedCount = 0 }
            } label: {
                HStack(spacing: 7) {
                    if missedCount > 0 {
                        Text(missedCount == 1 ? "New message" : "\(missedCount) new messages")
                            .font(.system(size: 14, weight: .bold))
                            .contentTransition(.numericText())
                    }
                    Image(systemName: "arrow.down").font(.system(size: 14, weight: .bold))
                }
                .foregroundStyle(missedCount > 0 ? Color.white : Brand.textPrimary)
                .padding(.horizontal, missedCount > 0 ? 15 : 0)
                .frame(minWidth: 40, minHeight: 40)
                .background(missedCount > 0 ? Brand.accent : Brand.elevated, in: Squircle())
                .overlay(Squircle().strokeBorder(Color.white.opacity(missedCount > 0 ? 0.18 : 0.07)))
                .shadow(color: .black.opacity(0.3), radius: 10, y: 4)
            }
            .buttonStyle(PressScaleStyle(scale: 0.94))
            .frame(maxWidth: .infinity, alignment: missedCount > 0 ? .center : .trailing)
            .padding(.horizontal, 14)
            // Above the typing pill, which shares this corner.
            .padding(.bottom, model.typers.isEmpty ? 10 : 52)
            .transition(.scale(scale: 0.85).combined(with: .opacity))
            .accessibilityLabel(missedCount > 0 ? "\(missedCount) new messages, jump to latest" : "Jump to latest messages")
        }
    }

    private func startEditing(_ message: DisplayMessage) {
        if editingMessage == nil { draftBeforeEdit = draft }
        staged = []
        withAnimation {
            replyingTo = nil
            editingMessage = message
        }
        // Custom emoji back to the names you'd type (<:name:id> -> :name:).
        draft = ExpressionStore.shared.decode(message.content)
    }

    private func stopEditing() {
        withAnimation { editingMessage = nil }
        draft = draftBeforeEdit
        draftBeforeEdit = ""
    }

    private func editBanner(_ message: DisplayMessage) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "pencil").foregroundStyle(Brand.accent)
            VStack(alignment: .leading, spacing: 1) {
                Text("Editing message")
                    .font(.caption.weight(.semibold)).foregroundStyle(Brand.textSecondary)
                Text(message.content)
                    .font(.caption2).foregroundStyle(Brand.textMuted).lineLimit(1)
            }
            Spacer()
            Button { stopEditing() } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(Brand.textMuted)
            }
            .accessibilityLabel("Cancel editing")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Brand.surface)
    }

    private func replyBanner(_ message: DisplayMessage) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "arrowshape.turn.up.left.fill").foregroundStyle(Brand.accent)
            VStack(alignment: .leading, spacing: 1) {
                Text("Replying to \(message.author?.name ?? "Unknown")")
                    .font(.caption.weight(.semibold)).foregroundStyle(Brand.textSecondary)
                Text(message.content.isEmpty ? "attachment" : message.content)
                    .font(.caption2).foregroundStyle(Brand.textMuted).lineLimit(1)
            }
            Spacer()
            Button { withAnimation { replyingTo = nil } } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(Brand.textMuted)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Brand.surface)
    }

    /// Resolve a tapped @mention to a profile and show it.
    ///
    /// Anything shaped like a mention is tappable, so a name that belongs to
    /// nobody simply does nothing rather than opening an empty card. The
    /// author of a message already on screen is used when it matches, which
    /// covers the common case without a request.
    private func openMention(_ username: String) {
        guard mentionLookup == nil else { return }
        let wanted = username.lowercased()

        if let known = model.messages.compactMap({ $0.author })
            .first(where: { ($0.username ?? "").lowercased() == wanted }) {
            openProfile = known
            return
        }

        mentionLookup = username
        Task {
            defer { mentionLookup = nil }
            if let found = try? await DatabaseService.profile(username: username) {
                openProfile = found
            }
        }
    }

    /// The space's bot commands, for the "/" list (cached for a minute).
    private func loadBotCommands() async {
        guard case .channel(let id, _) = model.source else { return }
        if channelServerId == nil { channelServerId = await ServerOnlineCount.serverId(forChannel: id) }
        guard let serverId = channelServerId else { return }
        botCommands = await BotCommandService.commands(serverId: serverId)
    }

    private func sendDraft() {
        let content = draft
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        if let editing = editingMessage {
            // Saving an edit: an emptied message is left alone (delete is
            // its own action), as on the web.
            guard !trimmed.isEmpty else { return }
            stopEditing()
            Task { await model.editMessage(editing, to: ExpressionStore.shared.encode(trimmed)) }
            return
        }
        // The same text again within a moment is the keyboard handing the
        // last message back (see below) and a second tap on send, not a new
        // message. It used to post twice.
        if !trimmed.isEmpty, trimmed == lastSent.text, Date().timeIntervalSince(lastSent.at) < 2 {
            draft = ""
            return
        }
        if !staged.isEmpty {
            sendStaged(caption: trimmed)
            return
        }
        lastSent = (trimmed, Date())
        let reply = replyingTo?.id
        draft = ""
        // The keyboard commits a pending autocorrect or prediction after the
        // box is cleared, which put the whole message straight back in the
        // composer. Clear it again once the keyboard has done that.
        for delay in [0.05, 0.3] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                if !draft.isEmpty, draft.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed { draft = "" }
            }
        }
        withAnimation { replyingTo = nil }
        guard let uid = app.currentUserId else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        if case .dm(let threadId, _) = model.source { directMessages.markRepliedTo(threadId) }
        // :name: for a custom emoji from any of your spaces goes out as
        // <:name:id>, so it shows in every chat (as on the web).
        let encoded = ExpressionStore.shared.encode(content)
        Task { await model.send(content: encoded, authorId: uid, replyToId: reply) }
    }

    private func sendSticker(_ sticker: ExpressionStore.SpaceSticker) {
        guard let uid = app.currentUserId else { return }
        let reply = replyingTo?.id
        withAnimation { replyingTo = nil }
        Task { await model.sendSticker(id: sticker.id, name: sticker.name, replyToId: reply, authorId: uid) }
    }

    private func sendGif(_ gif: GiphyGif) {
        guard let uid = app.currentUserId, let url = gif.fullUrl else { return }
        let reply = replyingTo?.id
        withAnimation { replyingTo = nil }
        Task { await model.sendAttachment(OutgoingAttachment(url: url, type: "gif", key: nil),
                                          replyToId: reply, authorId: uid) }
    }

    private func sendPoll(_ pollId: String) {
        guard let uid = app.currentUserId else { return }
        let reply = replyingTo?.id
        withAnimation { replyingTo = nil }
        Task { await model.sendAttachment(OutgoingAttachment(url: pollId, type: "poll", key: nil),
                                          replyToId: reply, authorId: uid) }
    }

    /// Load what was picked into the strip above the composer.
    private func stage(_ items: [PhotosPickerItem]) async {
        defer { photoItems = [] }
        for item in items {
            guard staged.count < maxAttachments else { break }
            // Videos travel as files, never as one big `Data`: see `PickedMovie`.
            if item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }) {
                if let movie = try? await item.loadTransferable(type: PickedMovie.self) {
                    staged.append(StagedAttachment(kind: .video(movie.url)))
                } else {
                    model.sendError = "Couldn't open that video."
                }
            } else if let data = try? await item.loadTransferable(type: Data.self) {
                staged.append(StagedAttachment(kind: .photo(data, UIImage(data: data))))
            }
        }
    }

    /// Images and GIFs pasted into the composer wait with picked photos.
    private func stagePasted(_ images: [Data]) {
        for data in images.prefix(max(0, maxAttachments - staged.count)) {
            staged.append(StagedAttachment(kind: .photo(data, UIImage(data: data))))
        }
    }

    private func removeStaged(_ item: StagedAttachment) {
        if case .video(let url) = item.kind { try? FileManager.default.removeItem(at: url) }
        withAnimation(.snappy) { staged.removeAll { $0.id == item.id } }
    }

    /// The waiting attachments, each with a remove button, and a tile to add more.
    private var stagedStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(staged) { item in
                    ZStack(alignment: .topTrailing) {
                        Group {
                            switch item.kind {
                            case .photo(_, let image):
                                if let image {
                                    Image(uiImage: image).resizable().scaledToFill()
                                } else {
                                    Brand.elevated.overlay(Image(systemName: "photo").foregroundStyle(Brand.textMuted))
                                }
                            case .video:
                                Brand.elevated.overlay(
                                    Image(systemName: "video.fill").font(.title3).foregroundStyle(Brand.textSecondary))
                            }
                        }
                        .frame(width: 72, height: 72)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                        Button { removeStaged(item) } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 22, height: 22)
                                .background(Color.black.opacity(0.7), in: Circle())
                                .frame(width: 34, height: 34)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .offset(x: 8, y: -8)
                        .accessibilityLabel("Remove attachment")
                    }
                    .transition(.scale.combined(with: .opacity))
                }
                if staged.count < maxAttachments {
                    Button { showPhotoPicker = true } label: {
                        Image(systemName: "plus")
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(Brand.textSecondary)
                            .frame(width: 72, height: 72)
                            .background(Brand.elevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add more")
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 14)
            .padding(.bottom, 2)
        }
    }

    /// Send what is waiting, with the composer text as its caption.
    private func sendStaged(caption: String) {
        guard let uid = app.currentUserId else { return }
        let items = staged
        let reply = replyingTo?.id
        staged = []
        draft = ""
        withAnimation { replyingTo = nil }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        if case .dm(let threadId, _) = model.source { directMessages.markRepliedTo(threadId) }

        let photos: [(data: Data, filename: String, mimeType: String, type: AttachmentType)] =
            items.enumerated().compactMap { index, item in
                guard case .photo(let data, _) = item.kind else { return nil }
                // Numbered so a set does not arrive as ten files all called
                // "image.jpg", which is what the file card would show.
                // By its bytes, not assumed JPEG: a GIF sent as image/jpeg
                // arrived as a still.
                let format = ImageFormat.sniff(data)
                return (data, items.count == 1 ? "image.\(format.ext)" : "image-\(index + 1).\(format.ext)",
                        format.mime, .image)
            }
        let videos = items.compactMap { item -> URL? in
            if case .video(let url) = item.kind { return url }
            return nil
        }
        Task {
            // Photos share one message with the caption. Each video is its
            // own message: it needs converting and streaming from disk, and
            // the mosaic has no cell that keeps a play control.
            if !photos.isEmpty {
                await model.uploadAndSendAttachments(items: photos, caption: caption, replyToId: reply, authorId: uid)
            } else if !caption.isEmpty {
                await model.send(content: caption, authorId: uid, replyToId: reply)
            }
            for video in videos {
                await model.uploadAndSendVideo(source: video, replyToId: photos.isEmpty && caption.isEmpty ? reply : nil,
                                               authorId: uid)
            }
        }
    }
}

/// What kind of image some bytes are, from their first few.
enum ImageFormat {
    static func sniff(_ data: Data) -> (ext: String, mime: String) {
        let head = [UInt8](data.prefix(12))
        if head.starts(with: [0x47, 0x49, 0x46, 0x38]) { return ("gif", "image/gif") }
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return ("png", "image/png") }
        if head.count >= 12, head[0...3] == [0x52, 0x49, 0x46, 0x46], head[8...11] == [0x57, 0x45, 0x42, 0x50] {
            return ("webp", "image/webp")
        }
        // Anything else (JPEG, and HEIC from the photo library) goes as it
        // always has.
        return ("jpg", "image/jpeg")
    }
}

/// A photo or video waiting above the composer.
private struct StagedAttachment: Identifiable {
    enum Kind {
        case photo(Data, UIImage?)
        case video(URL)
    }
    let id = UUID()
    let kind: Kind
}
