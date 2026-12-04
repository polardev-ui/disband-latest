import SwiftUI

struct MessageRow: View {
    let message: DisplayMessage
    let isOwn: Bool
    let grouped: Bool
    var reactions: [ReactionSummary] = []
    var replyTo: DisplayMessage? = nil
    /// Who is reading, so a reply aimed at them can be marked.
    var currentUserId: String? = nil
    /// Tapping an @mention. The row does not resolve the name itself — the
    /// chat view owns the lookup and the card it opens.
    var onTapMention: (String) -> Void = { _ in }
    var onTapAuthor: (Profile) -> Void = { _ in }
    var onToggleReaction: (String) -> Void = { _ in }
    /// Lit for a moment after jumping here from a reply.
    var highlighted: Bool = false
    /// Tapping the reply line jumps to the message it answers.
    var onTapReply: ((String) -> Void)? = nil
    /// In a space: the colour of the author's top role, as the web colours
    /// chat names (`getMemberColor`). A personal name colour still wins.
    var authorRoleColor: Color? = nil

    /// The image or video opened full-screen from this row, if any.
    @State private var viewingMedia: ViewedMedia?
    /// The reaction whose reactor list is open, if any.
    @State private var showingReactorsFor: ReactedEmoji?
    /// The message's ||spoilers|| are showing.
    @State private var spoilersOpen = false
    /// Custom emoji and stickers, looked up by id as messages need them.
    @ObservedObject private var expressions = ExpressionStore.shared

    /// A webhook message shows the webhook's name and picture (or the
    /// per-message override), not the identity behind it.
    /// The newest copy of the author (a changed name or avatar shows at
    /// once, not on the next reload of the conversation).
    private var author: Profile? { ProfileLive.shared.fresh(message.author) }

    private var authorName: String { message.webhook?.name ?? author?.name ?? "Unknown" }
    private var authorAvatar: String? { message.webhook?.avatarUrl ?? author?.avatarUrl }
    /// Webhooks and bots get Discord's APP tag.
    private var isApp: Bool { message.webhook != nil || author?.isBot == true }

    /// Opens the author's profile, except for webhooks, which have none
    /// worth showing.
    private func tapAuthor() {
        guard message.webhook == nil, let a = author else { return }
        onTapAuthor(a)
    }

    /// The stored filename, or the last path component when one was never
    /// recorded — anything but a bare "Attachment".
    private func attachmentDisplayName(for url: URL) -> String {
        if let name = message.attachmentName, !name.isEmpty { return name }
        let last = url.lastPathComponent
        return last.isEmpty ? "File" : last
    }

    /// True when this message is aimed at the reader: it replies to one of
    /// their messages, or mentions them.
    private var pingedYou: Bool {
        guard let me = currentUserId, message.authorId != me else { return false }
        if let replyTo, replyTo.authorId == me { return true }
        if message.mentions?.contains(me) == true { return true }
        // @everyone and @here ping every member when the author was allowed
        // to (mention_everyone, migration 0284), as on the web. Only channel
        // messages carry it, so DMs and group chats are left alone.
        return message.mentionEveryone
            && message.content.range(of: #"@(everyone|here)\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    var body: some View {
        content
            // A reply to your message is a ping, addressed at you as directly
            // as an @mention, so it is marked like one.
            .background(highlighted ? Brand.accent.opacity(0.22)
                        : pingedYou ? Brand.idle.opacity(0.12) : Color.clear)
            .background(Brand.surfaceRaised)
            .animation(.easeOut(duration: 0.35), value: highlighted)
            // The gold edge, so a ping stands out at a glance.
            .overlay(alignment: .leading) {
                if pingedYou { Rectangle().fill(Brand.idle).frame(width: 2) }
            }
        .fullScreenCover(item: $viewingMedia) { media in
            MediaViewer(url: media.url, kind: media.kind, fileName: message.attachmentName, isGif: media.kind == .gif || media.url.pathExtension.lowercased() == "gif")
        }
        .sheet(item: $showingReactorsFor) { picked in
            ReactionDetailSheet(reactions: reactions, selected: picked.id)
                .sheetDetents([.medium, .large])
        }
    }

    private var content: some View {
      VStack(alignment: .leading, spacing: 3) {
        // The message this one answers, joined to the avatar by an elbow
        // line, as on desktop.
        if let replyTo { replyPreview(replyTo) }
        HStack(alignment: .top, spacing: 12) {
            if grouped {
                Color.clear.frame(width: 40)
            } else if isOfficial {
                OfficialAvatar()
            } else {
                // A tap gesture, not a Button: the row's hold-to-react
                // gesture swallowed Button taps, so the avatar never opened
                // the profile.
                AvatarView(url: authorAvatar, name: authorName, size: 40,
                           decoration: message.webhook == nil ? author?.equippedRingEffect : nil)
                    .contentShape(Circle())
                    .onTapGesture { tapAuthor() }
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel(authorName)
            }

            VStack(alignment: .leading, spacing: 2) {
                // "kai used /fact" above a bot's answer to a command.
                if let interaction = message.interaction, interaction.type == "command", interaction.name != nil {
                    InteractionHeader(interaction: interaction)
                }

                if !grouped && isOfficial {
                    HStack(spacing: 4) {
                        Text("Disband")
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(Brand.textPrimary)
                        Image(systemName: "checkmark.seal.fill")
                            .font(.system(size: 14))
                            .foregroundStyle(Brand.accentText)
                            .accessibilityLabel("Official")
                        Text(RelativeTime.short(message.createdAt))
                            .font(.system(size: 12)).foregroundStyle(Brand.textMuted)
                            .padding(.leading, 3)
                    }
                } else if !grouped {
                    HStack(spacing: 6) {
                        Group {
                            // Webhooks post under their own name, with no style.
                            if message.webhook == nil, let author {
                                StyledName(author, size: 16, fallbackColor: authorRoleColor ?? Brand.textPrimary)
                            } else {
                                Text(authorName)
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(Brand.textPrimary)
                            }
                        }
                        .lineLimit(1)
                        .onTapGesture { tapAuthor() }
                        if message.webhook == nil {
                            GuildTagView(userId: message.authorId, size: .small)
                        }
                        if isApp { AppTag() }
                        Text(RelativeTime.short(message.createdAt))
                            .font(.system(size: 12)).foregroundStyle(Brand.textMuted)
                    }
                }

                if isOfficial && !message.content.isEmpty {
                    officialCard
                } else if !message.content.isEmpty {
                    // Discord-style jumbo emoji: a message that is nothing
                    // but a handful of emoji renders large, because at body
                    // size a lone reaction emoji is nearly illegible.
                    let jumbo: CGFloat? = EmojiText.jumboSize(for: message.content)
                        ?? CustomEmojiText.jumboSize(for: message.content)
                    words(message.content, size: jumbo ?? UIFont.systemFontSize)
                    if message.editedAt != nil {
                        Text("(edited)")
                            .font(.caption2)
                            .foregroundStyle(Brand.textMuted)
                    }
                }

                // Invites and link previews, so a shared server can be joined
                // from the message instead of read out as raw text.
                if !message.content.isEmpty {
                    MessageEmbeds(text: message.content)
                }

                // Rich embeds from webhooks and bots.
                ForEach(Array(message.embeds.enumerated()), id: \.offset) { _, embed in
                    RichEmbedView(embed: embed, onTapMention: onTapMention)
                }

                // A bot's buttons.
                if !message.components.isEmpty {
                    BotButtonsView(messageId: message.id, rows: message.components)
                }

                attachment

                if !reactions.isEmpty { reactionChips }
            }
            Spacer(minLength: 0)
        }
      }
        .padding(.horizontal, 16)
        // Grouped rows are the same author continuing, so they stay tight — a
        // run of messages from one person should read as one block. A
        // non-grouped row is where the avatar and name reappear, i.e. the
        // speaker changed, and that boundary gets more room so the
        // conversation is easier to scan. iOS only; web/desktop is unchanged.
        .padding(.top, grouped ? 1 : 18)
        .contentShape(Rectangle())
    }

    /// Message text, with its markdown, mentions, custom emoji and spoilers.
    private func words(_ text: String, size: CGFloat) -> some View {
        let baseFont = UIFont.systemFont(ofSize: size)
        let color = UIColor(message.pending ? Brand.textMuted : Brand.textPrimary)
        let accent = UIColor(Brand.accent)
        return CustomEmojiText.text(text, store: expressions, font: baseFont) { part in
            ChatMarkdown.render(part, baseFont: baseFont, baseColor: color,
                                mentionColor: accent, revealSpoilers: spoilersOpen)
        }
        .fixedSize(horizontal: false, vertical: true)
        // Links take the tint, whatever colour the run asks for.
        .tint(Color(ChatMarkdown.mentionText(tint: accent, text: color)))
        .modifier(SpoilerToggle(active: ChatMarkdown.hasSpoiler(text), open: $spoilersOpen))
        .environment(\.openURL, OpenURLAction { url in
            guard let name = ChatMarkdown.mentionedUsername(from: url) else {
                return .systemAction
            }
            onTapMention(name)
            return .handled
        })
    }

    // MARK: - Messages from Disband

    /// The reserved @disband bot, whose name no person can take.
    private var isOfficial: Bool {
        message.webhook == nil && author?.username == "disband" && author?.isBot == true
    }

    /// A notice from Disband, as on the web: the first paragraph is its title.
    private var officialCard: some View {
        let parts = message.content.components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let text = parts.dropFirst().joined(separator: "\n\n")
        return HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                if let title = parts.first {
                    Text(title)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Brand.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !text.isEmpty { words(text, size: 15).lineSpacing(3) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            BrandMark(size: 50)
                .foregroundStyle(Brand.accentText)
                .opacity(0.3)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 15)
        .frame(maxWidth: 520, alignment: .leading)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.07)).allowsHitTesting(false))
        .padding(.top, 5)
    }

    // MARK: - Reply preview

    private func replyPreview(_ replied: DisplayMessage) -> some View {
        let name = replied.webhook?.name ?? replied.author?.name ?? "Unknown"
        return HStack(spacing: 5) {
            ReplyElbow()
                .stroke(Brand.textMuted.opacity(0.5), style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .frame(width: 27, height: 10)
                .offset(y: 5)
                .padding(.leading, 20)
            AvatarView(url: replied.webhook?.avatarUrl ?? replied.author?.avatarUrl, name: name, size: 16)
            Text(name)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Brand.textSecondary)
                .lineLimit(1)
                .layoutPriority(1)
            Text(replied.content.isEmpty ? "Attachment" : replied.content)
                .font(.system(size: 13))
                .foregroundStyle(Brand.textMuted)
                .lineLimit(1)
        }
        .padding(.bottom, 1)
        .contentShape(Rectangle())
        .onTapGesture { onTapReply?(replied.id) }
        .accessibilityLabel("Replying to \(name)")
        .accessibilityAddTraits(.isButton)
    }

    // MARK: - Reaction chips

    private var reactionChips: some View {
        // Bigger than they were: at caption size the emoji was smaller than the
        // text around it and the chip was an awkward tap target.
        FlowLayout(spacing: 6) {
            ForEach(reactions) { r in
                HStack(spacing: 5) {
                    Text(r.emoji).font(.system(size: 16))
                    Text("\(r.count)").font(.footnote.weight(.semibold))
                        .foregroundStyle(r.reacted ? Brand.accent : Brand.textSecondary)
                }
                .padding(.horizontal, 9).padding(.vertical, 5)
                // The desktop's reaction pill: rounded, outlined in the brand
                // colour when it's yours.
                .background(r.reacted ? Brand.accent.opacity(0.18) : Brand.elevated,
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(r.reacted ? Brand.accent : Color.white.opacity(0.05), lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .animation(Motion.quick, value: r.reacted)
                // No hover on a phone, so "who reacted" is a press and hold.
                // Not a Button: a Button's own tap swallowed the hold, and
                // the message's own hold fired instead. This one is shorter,
                // and tells the list it has been dealt with.
                .highPriorityGesture(
                    LongPressGesture(minimumDuration: 0.28).onEnded { _ in
                        RowHold.handled()
                        Haptics.soft()
                        showingReactorsFor = ReactedEmoji(id: r.emoji)
                    }
                )
                .onTapGesture { onToggleReaction(r.emoji) }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Double tap to react, press and hold to see who reacted")
                .accessibilityAction(named: "See who reacted") { showingReactorsFor = ReactedEmoji(id: r.emoji) }
            }
        }
        .padding(.top, 4)
    }

    // MARK: - Attachment

    @ViewBuilder private var attachment: some View {
        // Still uploading: show the upload, not a finished-looking attachment.
        if let progress = message.uploadProgress {
            AttachmentUploadCard(
                name: message.attachmentName ?? "File",
                size: message.attachmentSize,
                type: message.attachmentType,
                progress: progress,
            )
        } else if message.attachments.count == 1, let only = message.attachments.first, only.type == .sticker {
            // A sticker: its own message part, kept only in the attachments array.
            StickerMessageView(id: only.url, name: only.name)
                .padding(.top, 4)
        } else if message.attachments.count > 1 {
            multiAttachment
        } else if let urlString = message.attachmentUrl, let url = URL(string: urlString) {
            switch message.attachmentType {
            case .image, .gif:
                SizedChatImage(url: urlString)
                    .contentShape(Rectangle())
                    .onTapGesture { viewingMedia = ViewedMedia(url: url, kind: message.attachmentType == .gif ? .gif : .image) }
                    .padding(.top, 4)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel("Open image")

            case .video:
                // Opened in the app rather than handed to Safari, so it can be
                // scrubbed, zoomed and saved without leaving the conversation.
                VideoThumbnail(url: url, maxWidth: 280)
                    .contentShape(Rectangle())
                    .onTapGesture { viewingMedia = ViewedMedia(url: url, kind: .video) }
                    .padding(.top, 4)
                    .accessibilityAddTraits(.isButton)

            case .poll:
                PollCardView(pollId: urlString)

            default:
                AttachmentFileCard(
                    url: url,
                    name: attachmentDisplayName(for: url),
                    size: message.attachmentSize,
                )
            }
        }
    }

    /**
     A message carrying several attachments.

     Images and GIFs are tiled together; anything else keeps its own card
     underneath. A video needs its play control and a file needs its name and
     size, and neither survives being cropped into a mosaic cell — so a mixed
     set is a grid of the pictures with the rest listed below it, rather than
     everything forced into one shape.
     */
    @ViewBuilder private var multiAttachment: some View {
        let tiles = message.attachments.filter { $0.type == .image || $0.type == .gif }
        let rest = message.attachments.filter { $0.type != .image && $0.type != .gif }

        VStack(alignment: .leading, spacing: 6) {
            if tiles.count > 1 {
                AttachmentMosaic(attachments: tiles) { picked in
                    if let url = URL(string: picked.url) {
                        viewingMedia = ViewedMedia(url: url, kind: picked.type == .gif ? .gif : .image)
                    }
                }
                .frame(maxWidth: 280)
            } else if let only = tiles.first, let url = URL(string: only.url) {
                SizedChatImage(url: only.url)
                    .contentShape(Rectangle())
                    .onTapGesture { viewingMedia = ViewedMedia(url: url, kind: only.type == .gif ? .gif : .image) }
                    .accessibilityAddTraits(.isButton)
            }

            ForEach(rest) { item in
                if let url = URL(string: item.url) {
                    if item.type == .video {
                        VideoThumbnail(url: url, maxWidth: 280)
                            .contentShape(Rectangle())
                            .onTapGesture { viewingMedia = ViewedMedia(url: url, kind: .video) }
                            .accessibilityAddTraits(.isButton)
                    } else {
                        AttachmentFileCard(
                            url: url,
                            name: item.name ?? url.lastPathComponent,
                            size: item.size,
                        )
                    }
                }
            }
        }
        .padding(.top, 4)
    }
}

/// Disband's own avatar: the white mark on the accent colour.
private struct OfficialAvatar: View {
    var body: some View {
        BrandMark(size: 27)
            .foregroundStyle(.white)
            .frame(width: 40, height: 40)
            .background(Brand.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityLabel("Disband")
    }
}

/// Tap a message with spoilers to show them, and again to hide them.
private struct SpoilerToggle: ViewModifier {
    let active: Bool
    @Binding var open: Bool

    func body(content: Content) -> some View {
        if active {
            content
                .contentShape(Rectangle())
                .onTapGesture { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } }
                .accessibilityHint(open ? "Double tap to hide the spoiler" : "Double tap to show the spoiler")
        } else {
            content
        }
    }
}

/// The emoji whose reactor list is open. A bare String cannot be a sheet item.
struct ReactedEmoji: Identifiable {
    let id: String
}

/// The image or video the viewer is currently showing.
struct ViewedMedia: Identifiable {
    let url: URL
    let kind: AttachmentType
    var id: String { "\(kind.rawValue):\(url.absoluteString)" }
}

/// The small blurple tag Discord shows beside bots and webhooks.
struct AppTag: View {
    var body: some View {
        Text("APP")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .background(Color(hex: 0x4641D9), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .accessibilityLabel("App")
    }
}


/// The line from a reply up and across to the message it answers.
private struct ReplyElbow: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let radius: CGFloat = 6
        path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + radius))
        path.addQuadCurve(to: CGPoint(x: rect.minX + radius, y: rect.minY),
                          control: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        return path
    }
}
