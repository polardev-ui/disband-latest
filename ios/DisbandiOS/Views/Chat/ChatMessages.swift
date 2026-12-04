import SwiftUI

/// One row of a conversation, with everything that decides how it looks. Rows
/// are compared, and only the ones that changed are redrawn.
struct ChatRow: Identifiable, Equatable {
    enum Kind: Equatable {
        case message(DisplayMessage)
        /// The top of the history: who or where this is.
        case start
        case loadingOlder
    }

    let id: String
    let kind: Kind
    var grouped = false
    var newDay = false
    var unreadLine = false
    var reactions: [ReactionSummary] = []
    var replyTo: DisplayMessage?
    var highlighted = false
    var roleColor: Color?

    var message: DisplayMessage? {
        if case .message(let m) = kind { return m }
        return nil
    }
}

/// What a row needs from the screen around it. A class, so the list isn't
/// redrawn because a closure is "new" (it always is).
@MainActor
final class ChatRowActions {
    var openMention: (String) -> Void = { _ in }
    var openAuthor: (Profile) -> Void = { _ in }
    var openReply: (String) -> Void = { _ in }
    var react: (DisplayMessage, String) -> Void = { _, _ in }
}

/**
 The messages of a conversation.

 A view of its own, redrawn only when the messages or the few values below
 change. As part of the chat screen it was rebuilt for every keystroke, every
 "is typing" and every person who came online, which in a busy space left the
 phone too busy to show new messages.
 */
struct ChatMessages: View, Equatable {
    let model: ChatViewModel
    let proxy: ChatListProxy
    let actions: ChatRowActions
    let currentUserId: String?
    let unreadAnchorId: String?
    let highlightedId: String?
    let roles: SpaceRoles?
    let peer: Profile?
    let groupIconUrl: String?

    nonisolated static func == (a: ChatMessages, b: ChatMessages) -> Bool {
        a.model === b.model && a.currentUserId == b.currentUserId
            && a.unreadAnchorId == b.unreadAnchorId && a.highlightedId == b.highlightedId
            && a.roles === b.roles && a.peer == b.peer && a.groupIconUrl == b.groupIconUrl
    }

    var body: some View {
        if model.messages.isEmpty {
            placeholder
        } else {
            ChatList(items: rows, proxy: proxy,
                     countsAsMissed: { $0.message != nil },
                     isMine: { [currentUserId] row in
                         guard let m = row.message else { return false }
                         return m.pending && m.authorId == currentUserId
                     }) { row in
                view(for: row)
            }
        }
    }

    @ViewBuilder private var placeholder: some View {
        if model.loading {
            // The shape of a conversation, where the messages will land,
            // instead of a spinner.
            Color.clear.overlay(alignment: .bottom) { SkeletonMessageList() }.clipped()
        } else if let error = model.loadError {
            StateView(kind: .error, title: error, retry: { await model.load() })
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            StateView(kind: .empty, title: "No messages yet.\nSay hello! 👋", systemImage: "bubble.left")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var rows: [ChatRow] {
        let messages = model.messages
        let byId = Dictionary(messages.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
        var rows: [ChatRow] = []
        rows.reserveCapacity(messages.count + 1)
        rows.append(model.hasMoreHistory ? ChatRow(id: "older", kind: .loadingOlder) : ChatRow(id: "start", kind: .start))
        var previous: DisplayMessage?
        for message in messages {
            let newDay = Self.startsNewDay(message, after: previous)
            rows.append(ChatRow(
                id: message.listId, kind: .message(message),
                grouped: !newDay && Self.continues(previous, message),
                newDay: newDay,
                unreadLine: message.id == unreadAnchorId,
                reactions: model.reactions[message.id] ?? [],
                replyTo: message.replyToId.flatMap { byId[$0] },
                highlighted: message.id == highlightedId,
                roleColor: roles?.topRole(of: message.authorId)?.swiftColor))
            previous = message
        }
        return rows
    }

    @ViewBuilder private func view(for row: ChatRow) -> some View {
        switch row.kind {
        case .start:
            ConversationStart(source: model.source, peer: peer, groupIconUrl: groupIconUrl,
                              openProfile: actions.openAuthor)
        case .loadingOlder:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small).tint(Brand.textMuted)
                Text("Loading earlier messages").font(.caption).foregroundStyle(Brand.textMuted)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
        case .message(let message):
            VStack(alignment: .leading, spacing: 2) {
                if row.newDay { ChatDayDivider(timestamp: message.createdAt) }
                if row.unreadLine { NewMessagesDivider() }
                MessageRow(
                    message: message,
                    isOwn: message.authorId == currentUserId,
                    grouped: row.grouped,
                    reactions: row.reactions,
                    replyTo: row.replyTo,
                    currentUserId: currentUserId,
                    onTapMention: { actions.openMention($0) },
                    onTapAuthor: { actions.openAuthor($0) },
                    onToggleReaction: { actions.react(message, $0) },
                    highlighted: row.highlighted,
                    onTapReply: { actions.openReply($0) },
                    authorRoleColor: row.roleColor)
            }
            .padding(.bottom, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private static func startsNewDay(_ message: DisplayMessage, after previous: DisplayMessage?) -> Bool {
        guard let previous else { return true }
        guard let a = RelativeTime.date(from: previous.createdAt),
              let b = RelativeTime.date(from: message.createdAt) else { return false }
        // The calendar is slow to ask, and neighbours are nearly always
        // minutes apart.
        if b.timeIntervalSince(a) < 60, b.timeIntervalSince1970.truncatingRemainder(dividingBy: 900) > 60 { return false }
        return !Calendar.current.isDate(a, inSameDayAs: b)
    }

    /// The same person carrying on, so the name and avatar aren't repeated.
    private static func continues(_ previous: DisplayMessage?, _ message: DisplayMessage) -> Bool {
        guard let previous else { return false }
        // A bot's answer to a command starts its own block, under "used /x".
        guard previous.authorId == message.authorId, message.replyToId == nil, message.interaction == nil else { return false }
        // One webhook can post as several names; each name is its own speaker.
        guard previous.webhook?.name == message.webhook?.name,
              previous.webhook?.avatarUrl == message.webhook?.avatarUrl else { return false }
        guard let a = RelativeTime.date(from: previous.createdAt),
              let b = RelativeTime.date(from: message.createdAt) else { return false }
        return b.timeIntervalSince(a) < 300
    }
}

/// The top of the history, once there is nothing older to load: who you are
/// talking to, or which channel this is.
private struct ConversationStart: View {
    let source: ChatSource
    let peer: Profile?
    let groupIconUrl: String?
    let openProfile: (Profile) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch source {
            case .dm(_, let title):
                if let peer {
                    AvatarView(url: peer.avatarUrl, name: peer.name, size: 72, decoration: peer.equippedRingEffect)
                        .contentShape(Circle())
                        .onTapGesture { openProfile(peer) }
                    StyledName(peer, size: 26, weight: .bold)
                    if let handle = peer.username {
                        Text(handle).font(.system(size: 15, weight: .medium)).foregroundStyle(Brand.textSecondary)
                    }
                } else {
                    Text(title).font(.system(size: 26, weight: .bold)).foregroundStyle(Brand.textPrimary)
                }
                detail("This is the very beginning of your direct messages with \(peer?.name ?? title).")
            case .group(_, let name):
                AvatarView(url: groupIconUrl, name: name, size: 72)
                Text(name).font(.system(size: 26, weight: .bold)).foregroundStyle(Brand.textPrimary)
                detail("Welcome to the beginning of the \(name) group.")
            case .channel(_, let name):
                Image(systemName: "number")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(Brand.textPrimary)
                    .frame(width: 68, height: 68)
                    .background(Brand.elevated, in: Squircle())
                Text("Welcome to #\(name)!").font(.system(size: 26, weight: .bold)).foregroundStyle(Brand.textPrimary)
                detail("This is the start of the #\(name) channel.")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.top, 24)
        .padding(.bottom, 6)
    }

    private func detail(_ text: String) -> some View {
        Text(text).font(.system(size: 14)).foregroundStyle(Brand.textMuted)
    }
}

/// The red "NEW" line above the first message you haven't read.
private struct NewMessagesDivider: View {
    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(Brand.dnd.opacity(0.7)).frame(height: 1)
            Text("NEW")
                .font(.system(size: 10, weight: .heavy))
                .foregroundStyle(.white)
                .padding(.horizontal, 6)
                .frame(height: 16)
                .background(Brand.dnd, in: Squircle())
        }
        .padding(.leading, 16)
        .padding(.trailing, 12)
        .padding(.top, 10)
        .accessibilityLabel("New messages")
    }
}

/// A quiet date break between days of conversation.
private struct ChatDayDivider: View {
    let timestamp: String

    private var label: String {
        guard let date = RelativeTime.date(from: timestamp) else { return "Earlier" }
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())
    }

    var body: some View {
        HStack(spacing: 10) {
            line
            Text(label).font(.caption2.weight(.semibold)).foregroundStyle(Brand.textMuted).fixedSize()
            line
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Messages from \(label)")
    }

    private var line: some View { Rectangle().fill(Brand.divider).frame(height: 0.5) }
}
