import SwiftUI
import PhotosUI
import Supabase

struct CreateServerSheet: View {
    var onDone: () async -> Void
    var body: some View { NewSpaceFlow(start: .pick, onDone: onDone) }
}

struct JoinServerSheet: View {
    var onDone: () async -> Void
    var body: some View { NewSpaceFlow(start: .join, onDone: onDone) }
}

/**
 Making a space, one question at a time: what it's for, its name and picture,
 then who to bring. Joining one with an invite is the same sheet.
 */
struct NewSpaceFlow: View {
    enum Step: Equatable { case pick, discord, details, invite, join }

    let start: Step
    var onDone: () async -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(AppState.self) private var app
    @State private var step: Step
    @State private var forward = true
    @State private var starter = SpaceStarter.all[0]
    @State private var discord: DiscordTemplate?
    @State private var link = ""
    @State private var name = ""
    @State private var photo: PhotosPickerItem?
    @State private var picture: UIImage?
    @State private var pictureData: Data?
    @State private var made: Server?
    @State private var found: DatabaseService.InvitePreview?
    @State private var looking = false
    @State private var busy = false
    @State private var error: String?
    @FocusState private var typing: Bool

    init(start: Step, onDone: @escaping () async -> Void) {
        self.start = start
        self.onDone = onDone
        _step = State(initialValue: start)
    }

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(title: step == .invite ? "Invite people" : "", onBack: back, onClose: { dismiss() })
            Group {
                switch step {
                case .pick: pick
                case .discord: discordLink
                case .details: details
                case .join: join
                case .invite: invite
                }
            }
            .transition(.asymmetric(
                insertion: .offset(x: forward ? 60 : -60).combined(with: .opacity),
                removal: .offset(x: forward ? -60 : 60).combined(with: .opacity)))
        }
        .background(Brand.background)
        .sheetDetents([.large])
        .interactiveDismissDisabled(busy)
    }

    private var back: (() -> Void)? {
        switch step {
        case .pick, .invite: return nil
        case .join: return start == .join ? nil : { go(.pick, forward: false) }
        case .discord: return { go(.pick, forward: false) }
        case .details: return busy ? nil : { go(discord == nil ? .pick : .discord, forward: false) }
        }
    }

    private func go(_ next: Step, forward: Bool = true) {
        error = nil
        typing = false
        self.forward = forward
        withAnimation(Motion.settle) { step = next }
    }

    private func heading(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 8) {
            Text(title)
                .font(.system(size: 27, weight: .bold))
                .foregroundStyle(Brand.textPrimary)
            Text(detail)
                .font(.system(size: 16))
                .foregroundStyle(Brand.textSecondary)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    private func field(_ prompt: String, text: Binding<String>) -> some View {
        TextField("", text: text, prompt: Text(prompt).foregroundStyle(Brand.textMuted))
            .font(.system(size: 17))
            .foregroundStyle(Brand.textPrimary)
            .focused($typing)
            .padding(.horizontal, 16)
            .frame(height: 54)
            .background(Brand.surface, in: Squircle())
            .overlay(Squircle().strokeBorder(typing ? Brand.accent : Brand.divider, lineWidth: typing ? 1.5 : 1))
    }

    /// Scrolls above a button that stays put over the keyboard.
    private func page<C: View, F: View>(@ViewBuilder _ content: () -> C, @ViewBuilder foot: () -> F) -> some View {
        ScrollView {
            VStack(spacing: 16) {
                content()
                if let error {
                    Text(error)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Brand.dnd)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 10) { foot() }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(Brand.background)
        }
    }

    // MARK: 1. What it's for

    private var pick: some View {
        page {
            heading("Make a space", "Pick a starting point. You can change everything later.")
            VStack(spacing: 10) {
                ForEach(SpaceStarter.all) { option in
                    choice(option.name, option.detail, option.symbol, Color(hex: option.tint)) {
                        starter = option
                        discord = nil
                        suggestName()
                        go(.details)
                    }
                }
                choice("Discord template", "Copy channels and roles from a link", "square.and.arrow.down.fill", Color(hex: 0x5865F2)) {
                    go(.discord)
                }
            }
        } foot: {
            Button("I have an invite") { go(.join) }
                .buttonStyle(WideButtonStyle(filled: false))
        }
    }

    private func choice(_ title: String, _ detail: String, _ symbol: String, _ tint: Color,
                        action: @escaping () -> Void) -> some View {
        Button {
            Haptics.select()
            action()
        } label: {
            HStack(spacing: 14) {
                Image(systemName: symbol)
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 46, height: 46)
                    .background(tint, in: Squircle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Brand.textPrimary)
                    Text(detail).font(.system(size: 14)).foregroundStyle(Brand.textSecondary)
                }
                .lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Brand.textMuted)
            }
            .padding(12)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(PressStyle())
    }

    // MARK: A Discord template

    private var discordLink: some View {
        page {
            heading("Copy a Discord server", "Paste its template link. Roles, permissions and channels come across; messages and members don't.")
            field("discord.new/AbCd1234", text: $link)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .onAppear { typing = true }
        } foot: {
            Button { Task { await loadTemplate() } } label: { waiting("Continue") }
                .buttonStyle(WideButtonStyle())
                .disabled(busy || link.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    private func loadTemplate() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let loaded = try await DiscordTemplate.load(link)
            discord = loaded
            name = String(loaded.serverName.prefix(32))
            go(.details)
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: 2. Name and picture

    private var details: some View {
        page {
            heading("Name your space", "Give it a name and a picture people will recognise.")
            PhotosPicker(selection: $photo, matching: .images) {
                ZStack {
                    if let picture {
                        Image(uiImage: picture).resizable().scaledToFill()
                    } else {
                        Color(seed: name)
                        Text(Profile.initials(of: name.isEmpty ? "?" : name))
                            .font(.system(size: 36, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 104, height: 104)
                .clipShape(RoundedRectangle(cornerRadius: 32, style: .continuous))
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: "camera.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(Brand.accent, in: Squircle())
                        .overlay(Squircle().stroke(Brand.background, lineWidth: 4))
                        .offset(x: 8, y: 8)
                }
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(picture == nil ? "Add a picture" : "Change the picture")
            .padding(.bottom, 10)
            .onChange(of: photo) { _, item in
                Task {
                    guard let data = try? await item?.loadTransferable(type: Data.self), let image = UIImage(data: data) else { return }
                    pictureData = data
                    picture = image
                }
            }

            field("Space name", text: $name)
                .submitLabel(.done)
                .onChange(of: name) { _, value in if value.count > 32 { name = String(value.prefix(32)) } }

            included
        } foot: {
            Button { Task { await create() } } label: { waiting("Create space") }
                .buttonStyle(WideButtonStyle())
                .disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    /// The channels it will open with.
    @ViewBuilder private var included: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let discord {
                Text(discord.title).font(.system(size: 15, weight: .bold)).foregroundStyle(Brand.textPrimary)
                Text("\(discord.counts.roles) roles, \(discord.counts.categories) categories, \(discord.counts.channels) channels")
                    .font(.system(size: 14)).foregroundStyle(Brand.textSecondary)
            } else {
                Text("Comes with").font(.system(size: 14, weight: .bold)).foregroundStyle(Brand.textSecondary)
                FlowLayout(spacing: 8, lineSpacing: 8) {
                    ForEach(starter.channels, id: \.self) { channel in
                        HStack(spacing: 5) {
                            Image(systemName: channel.symbol).font(.system(size: 11, weight: .bold))
                            Text(channel.name).font(.system(size: 14, weight: .medium))
                        }
                        .foregroundStyle(Brand.textSecondary)
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                        .background(Brand.elevated, in: Squircle())
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func suggestName() {
        guard name.isEmpty, let mine = app.profile?.name, !mine.isEmpty else { return }
        name = String("\(mine)'s space".prefix(32))
    }

    private func create() async {
        busy = true
        error = nil
        typing = false
        defer { busy = false }
        do {
            var icon: String?
            if let pictureData { icon = try await MediaService.uploadImage(pictureData).url }
            let server = try await DatabaseService.createSpace(
                name: name.trimmingCharacters(in: .whitespaces), iconUrl: icon,
                template: discord?.template ?? starter.template)
            made = server
            Haptics.success()
            await onDone()
            // It opens behind the sheet, ready for when this closes.
            NotificationCenter.default.post(name: .disbandJoinedSpace, object: server.id)
            go(.invite)
        } catch {
            self.error = "Your space wasn't created. \(error.localizedDescription)"
        }
    }

    // MARK: 3. Who to bring

    @ViewBuilder private var invite: some View {
        if let made {
            InvitePeople(server: made)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    Button("Go to \(made.name)") { dismiss() }
                        .lineLimit(1)
                        .buttonStyle(WideButtonStyle())
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                        .background(Brand.background)
                }
        }
    }

    // MARK: Joining

    private var join: some View {
        page {
            heading("Join a space", "Paste the invite link or code someone sent you.")
            field("disband.dev/server/aB3xY9", text: $link)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .submitLabel(.go)
                .onAppear { typing = true }
                // Looked up once typing stops: the server allows a few a minute.
                .task(id: link) { await lookUp() }
            if let found {
                HStack(spacing: 14) {
                    SpaceIcon(url: found.iconUrl, name: found.name, seed: found.id, size: 56)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 5) {
                            Text(found.name).font(.system(size: 18, weight: .bold)).foregroundStyle(Brand.textPrimary).lineLimit(1)
                            if found.verified == true {
                                ServerBadgeView(kind: .verified, size: 17)
                            }
                        }
                        Text("\(found.memberCount) member\(found.memberCount == 1 ? "" : "s")")
                            .font(.system(size: 14)).foregroundStyle(Brand.textSecondary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
            } else if looking {
                ProgressView().padding(.vertical, 16)
            }
        } foot: {
            Button { Task { await joinNow() } } label: { waiting(found.map { "Join \($0.name)" } ?? "Join space") }
                .buttonStyle(WideButtonStyle())
                .disabled(busy || code.isEmpty)
        }
    }

    /// The code at the end of a link, or the code itself.
    private var code: String {
        link.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "/")))
            .components(separatedBy: "?")[0].components(separatedBy: "/").last ?? ""
    }

    private func lookUp() async {
        withAnimation(Motion.quick) { found = nil }
        error = nil
        guard code.count >= 3 else { looking = false; return }
        looking = true
        defer { looking = false }
        try? await Task.sleep(for: .milliseconds(650))
        guard !Task.isCancelled else { return }
        let preview = try? await DatabaseService.serverByInvite(code: code)
        guard !Task.isCancelled else { return }
        withAnimation(Motion.settle) { found = preview }
    }

    private func joinNow() async {
        busy = true
        error = nil
        typing = false
        defer { busy = false }
        do {
            let id = try await DatabaseService.joinServer(invite: code)
            Haptics.success()
            await onDone()
            NotificationCenter.default.post(name: .disbandJoinedSpace, object: id)
            dismiss()
        } catch {
            self.error = "That invite didn't work. Check it with whoever sent it."
        }
    }

    @ViewBuilder private func waiting(_ title: String) -> some View {
        if busy { ProgressView().tint(.white) } else { Text(title).lineLimit(1) }
    }
}
