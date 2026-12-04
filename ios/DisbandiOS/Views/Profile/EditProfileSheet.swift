import PhotosUI
import Supabase
import SwiftUI

/// Changing your avatar or banner, from the You tab or the profile editor.
enum ProfilePicture {
    /// What went wrong, or nil once it's saved.
    @MainActor
    static func change(_ item: PhotosPickerItem, banner: Bool, app: AppState) async -> String? {
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            return "Couldn't read that image. Try picking a different one."
        }
        guard let result = try? await MediaService.uploadImage(data) else {
            return "Couldn't upload that image. Check your connection and try again."
        }
        // The database has a 60-second cooldown and a daily banner limit, so
        // its answer is shown rather than dropped.
        return await app.saveProfile(banner ? DatabaseService.ProfilePatch(bannerUrl: result.url)
                                            : DatabaseService.ProfilePatch(avatarUrl: result.url))
    }
}

/// Your profile as others see it, with everything on it editable. Pictures
/// save as you pick them; the rest saves with the tick.
struct EditProfileSheet: View {
    @Environment(AppState.self) private var app
    @Environment(PresenceService.self) private var presence
    @Environment(SubscriptionService.self) private var subscriptions
    @Environment(\.dismiss) private var dismiss

    private struct Draft: Equatable {
        var displayName = ""
        var username = ""
        var bio = ""
        var pronouns = ""
        var accent: String?
        var accent2: String?
        var nameStyle = NameStyle()
    }

    @State private var draft = Draft()
    /// As it was when the sheet opened, to know what changed.
    @State private var original = Draft()
    @State private var loaded = false
    @State private var avatarItem: PhotosPickerItem?
    @State private var bannerItem: PhotosPickerItem?
    @State private var uploadingAvatar = false
    @State private var uploadingBanner = false
    @State private var showPaywall = false
    @State private var confirmDiscard = false
    @State private var busy = false
    @State private var checkingUsername = false
    @State private var usernameProblem: String?
    @State private var saveError: String?

    private var username: String { draft.username.trimmingCharacters(in: .whitespaces) }
    private var usernameChanged: Bool { username.lowercased() != original.username.lowercased() }
    private var dirty: Bool { draft != original }
    private var isAero: Bool { subscriptions.plan == .aero }
    private var bioLimit: Int { subscriptions.entitlements.maxBioLength }

    private static let palette = ["#7a7d85", "#5865f2", "#eb459e", "#ed4245", "#faa61a", "#57f287", "#9b59b6", "#1abc9c"]

    var body: some View {
        NavigationStack {
            AppForm {
                card

                AppSection {
                    field("Display name") { TextField("Display name", text: $draft.displayName) }
                    field("Username", note: usernameNote) {
                        HStack(spacing: 1) {
                            Text("@").foregroundStyle(Brand.textMuted)
                            TextField("username", text: $draft.username)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        }
                    }
                    field("Pronouns") {
                        TextField("she/her, they/them\u{2026}", text: $draft.pronouns)
                            .textInputAutocapitalization(.never)
                            .onChange(of: draft.pronouns) { _, value in
                                if value.count > 40 { draft.pronouns = String(value.prefix(40)) }
                            }
                    }
                    field("About me", note: draft.bio.count > bioLimit - 40
                          ? ("\(bioLimit - draft.bio.count)", draft.bio.count > bioLimit ? Brand.dnd : Brand.textMuted) : nil) {
                        TextField("Tell people about yourself", text: $draft.bio, axis: .vertical).lineLimit(1...8)
                    }
                }

                AppSection {
                    fontPicker.rowInsets(EdgeInsets(top: 11, leading: 0, bottom: 11, trailing: 0))
                    nameColourRows
                } header: {
                    Text("Your name")
                } footer: {
                    Text("Shows everywhere your name does, on every device.")
                }

                AppSection("Profile colours") {
                    colours("First", selection: $draft.accent)
                    colours("Second", selection: $draft.accent2)
                    if draft.accent != nil || draft.accent2 != nil {
                        Button("Reset colours", role: .destructive) {
                            draft.accent = nil
                            draft.accent2 = nil
                        }
                    }
                }

                AppSection("Shown beside your name") {
                    RowLink { BadgeSettingsView() } label: {
                        SpaceSettingsRow(title: "Badges", symbol: "rosette", tint: Color(hex: 0xF0A232))
                    }
                    RowLink { GuildTagPickerView().solidNavigationBar() } label: {
                        SpaceSettingsRow(title: "Guild tag", symbol: "tag.fill", tint: Color(hex: 0x9B59B6))
                    }
                }
            }
            .navigationTitle("Edit Profile")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) {
                    CloseButton(label: "Cancel") { if dirty { confirmDiscard = true } else { dismiss() } }
                }
                BarItem(placement: .confirmationAction) {
                    ConfirmButton("Save", busy: busy, action: save)
                        .disabled(!dirty || !loaded || checkingUsername || usernameProblem != nil
                                  || (draft.bio != original.bio && draft.bio.count > bioLimit))
                }
            }
        }
        .interactiveDismissDisabled(dirty)
        .presentationBackground(Brand.background)
        .presentationCornerRadius(26)
        .onAppear(perform: load)
        .sheet(isPresented: $showPaywall) { AeroPaywallSheet() }
        .onChange(of: avatarItem) { _, item in if let item { Task { await upload(item, banner: false) } } }
        .onChange(of: bannerItem) { _, item in if let item { Task { await upload(item, banner: true) } } }
        // Checked once typing settles, rather than on every letter.
        .task(id: draft.username) {
            guard usernameChanged else { usernameProblem = nil; checkingUsername = false; return }
            checkingUsername = true
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            let candidate = username.lowercased()
            let problem: String?
            if let format = DatabaseService.usernameFormatError(candidate) {
                problem = format
            } else {
                problem = await DatabaseService.usernameUnavailableReason(candidate)
            }
            guard !Task.isCancelled else { return }
            usernameProblem = problem
            checkingUsername = false
        }
        .dialog("Discard your changes?", isPresented: $confirmDiscard) {
            Button("Discard", role: .destructive) { dismiss() }
            Button("Keep editing", role: .cancel) {}
        }
        .dialog("Couldn't save", isPresented: Binding(get: { saveError != nil }, set: { if !$0 { saveError = nil } })) {
            Button("OK") { saveError = nil }
        } message: {
            Text(saveError ?? "")
        }
    }

    // MARK: - The card

    /// Your profile as it will look. The banner and avatar are buttons.
    private var card: some View {
        let first = Color(hexString: draft.accent) ?? Brand.accent
        let second = Color(hexString: draft.accent2) ?? Color(hexString: draft.accent) ?? Brand.accentSoft
        return VStack(alignment: .leading, spacing: 0) {
            PhotosPicker(selection: $bannerItem, matching: .images) {
                BannerImage(url: app.profile?.bannerUrl, height: 118) {
                    LinearGradient(colors: [first, second], startPoint: .topLeading, endPoint: .bottomTrailing)
                }
                .overlay { if uploadingBanner { Color.black.opacity(0.4).overlay { ProgressView().tint(.white) } } }
                .overlay(alignment: .topTrailing) {
                    Label("Banner", systemImage: "photo")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11).frame(height: 32)
                        .background(.black.opacity(0.55), in: Squircle())
                        .padding(10)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Change banner")

            PhotosPicker(selection: $avatarItem, matching: .images) {
                AvatarView(url: app.profile?.avatarUrl, name: draft.displayName.isEmpty ? "?" : draft.displayName,
                           size: 84, ringColors: [first, second], ringWidth: 4,
                           decoration: app.profile?.equippedRingEffect)
                    .padding(5)
                    .background(Circle().fill(Brand.surface))
                    .overlay { if uploadingAvatar { Circle().fill(.black.opacity(0.45)).padding(5).overlay { ProgressView().tint(.white) } } }
                    .overlay(alignment: .bottomTrailing) { EditPip(symbol: "camera.fill") }
            }
            .buttonStyle(PressScaleStyle(scale: 0.96))
            .accessibilityLabel("Change avatar")
            .padding(.leading, 12)
            .padding(.top, -47)

            VStack(alignment: .leading, spacing: 3) {
                StyledName(text: draft.displayName.isEmpty ? username : draft.displayName, style: previewStyle, size: 21)
                    .lineLimit(1)
                Text(["@\(username)", draft.pronouns.trimmingCharacters(in: .whitespaces)].filter { !$0.isEmpty }.joined(separator: "  \u{2022}  "))
                    .font(.system(size: 14))
                    .foregroundStyle(Brand.textSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Brand.surface)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Color.white.opacity(0.06)).allowsHitTesting(false))
    }

    /// What the card shows: colours only count with Aero, as when saved.
    private var previewStyle: NameStyle {
        isAero ? draft.nameStyle : NameStyle(font: draft.nameStyle.font)
    }

    // MARK: - Rows

    /// A small label with its field underneath, and a note on the right.
    private func field<Content: View>(_ title: String, note: (text: String, colour: Color)? = nil,
                                      @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(title).foregroundStyle(Brand.textMuted)
                Spacer(minLength: 0)
                if let note { Text(note.text).foregroundStyle(note.colour).multilineTextAlignment(.trailing) }
            }
            .font(.system(size: 13, weight: .medium))
            content().accessibilityLabel(title)
        }
    }

    private var usernameNote: (text: String, colour: Color)? {
        guard usernameChanged, !username.isEmpty else { return nil }
        if checkingUsername { return ("Checking\u{2026}", Brand.textMuted) }
        if let usernameProblem { return (usernameProblem, Brand.dnd) }
        return ("Available", Brand.online)
    }

    /// Every font, each label drawn in its own face.
    private var fontPicker: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(NameFont.allCases.filter { $0.isOffered || $0 == draft.nameStyle.font }) { font in
                    let selected = draft.nameStyle.font == font
                    Button {
                        Haptics.select()
                        draft.nameStyle.font = font
                    } label: {
                        Text(font.label)
                            .font(font.font(size: 17) ?? .system(size: 15, weight: .semibold))
                            .foregroundStyle(selected ? .white : Brand.textPrimary)
                            .padding(.horizontal, 14)
                            .frame(height: 40)
                            .background(selected ? Brand.accent : Brand.elevated, in: Squircle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .padding(.horizontal, 14)
        }
    }

    @ViewBuilder private var nameColourRows: some View {
        if isAero {
            ColorPicker("Colour", selection: colour($draft.nameStyle.color, fallback: .white), supportsOpacity: false)
            ColorPicker("Blend to", selection: colour($draft.nameStyle.color2, fallback: Brand.accent), supportsOpacity: false)
            if draft.nameStyle.color2 != nil {
                Segments(selection: Binding(get: { draft.nameStyle.direction ?? "135deg" }, set: { draft.nameStyle.direction = $0 }),
                         options: [("90deg", "\u{2192}"), ("135deg", "\u{2198}"), ("180deg", "\u{2193}"), ("45deg", "\u{2197}")])
            }
            if draft.nameStyle.color != nil || draft.nameStyle.color2 != nil {
                Button("Use the default colour", role: .destructive) {
                    draft.nameStyle.color = nil
                    draft.nameStyle.color2 = nil
                    draft.nameStyle.direction = nil
                }
            }
        } else {
            Button { showPaywall = true } label: {
                HStack {
                    Label("Colour and gradient names", systemImage: "lock.fill")
                        .foregroundStyle(Brand.textPrimary)
                    Spacer(minLength: 8)
                    Text("AERO")
                        .font(.system(size: 11, weight: .heavy))
                        .padding(.horizontal, 8).frame(height: 22)
                        .background(SubscriptionPlan.aeroGold.opacity(0.2), in: Squircle())
                        .foregroundStyle(SubscriptionPlan.aeroGold)
                }
            }
        }
    }

    /// A row of colours, ending in a well for any other.
    private func colours(_ title: String, selection: Binding<String?>) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Brand.textMuted)
            HStack(spacing: 0) {
                ForEach(Self.palette, id: \.self) { hex in
                    let on = selection.wrappedValue?.lowercased() == hex
                    Button {
                        Haptics.select()
                        selection.wrappedValue = hex
                    } label: {
                        Squircle()
                            .fill(Color(hexString: hex) ?? Brand.accent)
                            .frame(width: 28, height: 28)
                            .overlay {
                                if on { Image(systemName: "checkmark").font(.system(size: 12, weight: .heavy)).foregroundStyle(.white) }
                            }
                            .frame(maxWidth: .infinity, minHeight: 36)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.9))
                    .accessibilityLabel("Colour \(hex)")
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
                ColorPicker("Another colour", selection: colour(selection, fallback: Brand.accent), supportsOpacity: false)
                    .labelsHidden()
                    .frame(maxWidth: .infinity)
            }
        }
    }

    /// A colour well bound to a stored "#rrggbb", which stays nil until a
    /// colour is actually picked.
    private func colour(_ hex: Binding<String?>, fallback: Color) -> Binding<Color> {
        Binding(
            get: { Color(hexString: hex.wrappedValue) ?? fallback },
            set: { hex.wrappedValue = $0.hexString }
        )
    }

    // MARK: - Loading and saving

    private func load() {
        guard !loaded, let profile = app.profile else { return }
        draft = Draft(displayName: profile.displayName ?? "", username: profile.username ?? "",
                      bio: profile.bio ?? "", pronouns: profile.pronouns ?? "",
                      accent: profile.accentColor, accent2: profile.accentColor2, nameStyle: NameStyle(profile))
        original = draft
        loaded = true
    }

    private func upload(_ item: PhotosPickerItem, banner: Bool) async {
        if banner { uploadingBanner = true } else { uploadingAvatar = true }
        saveError = await ProfilePicture.change(item, banner: banner, app: app)
        if banner { uploadingBanner = false; bannerItem = nil } else { uploadingAvatar = false; avatarItem = nil }
    }

    private func save() {
        busy = true
        Task {
            // Username goes first: if the rename is rejected we stop rather
            // than saving half the form and dismissing as though it worked.
            if usernameChanged {
                do {
                    try await DatabaseService.updateUsername(username)
                } catch {
                    saveError = friendlyRenameError(error)
                    busy = false
                    return
                }
            }

            if let error = await app.saveProfile(.init(
                displayName: draft.displayName.trimmingCharacters(in: .whitespaces),
                bio: draft.bio.trimmingCharacters(in: .whitespaces))) {
                saveError = error
                busy = false
                return
            }
            do {
                // Saved on their own because both can be cleared, and the
                // shared patch can't send a null.
                try await ProfileService.updateAccent(color1: draft.accent, color2: draft.accent2)
                try await ProfileService.updateNameStyle(draft.nameStyle, aero: isAero)
            } catch {
                saveError = "Couldn't save your profile style. Try again."
                busy = false
                return
            }
            if draft.pronouns != original.pronouns {
                do {
                    try await ProfileService.updatePronouns(draft.pronouns)
                } catch {
                    saveError = "Couldn't save your pronouns. Try again."
                    busy = false
                    return
                }
            }
            await app.loadProfile()
            busy = false
            dismiss()
        }
    }

    /// The database raises these as P0001 with a readable message; strip the
    /// PostgREST wrapper so the user sees the sentence, not the envelope.
    private func friendlyRenameError(_ error: Error) -> String {
        let text = (error as? PostgrestError)?.message ?? error.localizedDescription
        if (error as? PostgrestError)?.code == "23505" || text.localizedCaseInsensitiveContains("duplicate key") {
            return "That username is already taken."
        }
        if text.localizedCaseInsensitiveContains("already taken") {
            return "That username is already taken."
        }
        if text.localizedCaseInsensitiveContains("not allowed") {
            return "That username isn't allowed."
        }
        if text.localizedCaseInsensitiveContains("2–25") || text.localizedCaseInsensitiveContains("2-25") {
            return "Usernames must be 2–25 characters: letters, numbers and underscores."
        }
        if text.localizedCaseInsensitiveContains("limit") {
            return "You've changed your username too many times today. Try again tomorrow."
        }
        return text
    }
}
