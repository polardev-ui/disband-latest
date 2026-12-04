import PhotosUI
import SwiftUI

/**
 Space Settings: the phone's version of the web's settings modal. Each page
 appears only when the person holds the permission the web asks for, so a
 moderator sees Members and Bans, a channel manager sees Channels, and only
 the owner can edit the space's identity or delete it.
 */
struct SpaceSettingsView: View {
    let server: Server
    var onChanged: () async -> Void
    /// The space is gone (deleted); the caller should leave it.
    var onDeleted: () -> Void

    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss

    @State private var permissions: [String: Bool] = [:]
    @State private var catalysts = 0
    @State private var showInvite = false
    @State private var showCatalysts = false
    @State private var confirmDelete = false
    @State private var deleteName = ""
    @State private var deleting = false
    @State private var error: String?

    private var isOwner: Bool { server.ownerId == app.currentUserId }
    private func can(_ key: String) -> Bool { isOwner || permissions[key] == true }

    private var canSeeMembers: Bool {
        can("manage_roles") || can("kick") || can("ban") || can("timeout_members")
    }

    var body: some View {
        NavigationStack {
            AppForm {
                header

                AppSection("Space") {
                    page("Overview", "info.circle.fill", 0x5865F2) {
                        SpaceOverviewView(server: server, editable: isOwner, onSaved: onChanged)
                    }
                    if can("manage_server") {
                        page("Guild tag", "tag.fill", 0xEB459E) { SpaceGuildTagView(server: server) }
                        page("Welcome messages", "hand.wave.fill", 0xF0A232) { WelcomeAdminView(server: server) }
                    }
                    Button { showInvite = true } label: {
                        SpaceSettingsRow(title: "Invites", symbol: "link", tint: Color(hex: 0x23A55A), chevron: true)
                    }
                    if can("manage_webhooks") {
                        page("Integrations", "point.3.connected.trianglepath.dotted", 0x00A8FC) { WebhooksAdminView(server: server) }
                    }
                    Button { showCatalysts = true } label: {
                        SpaceSettingsRow(title: "Catalysts", symbol: "bolt.fill", tint: Color(hex: 0x9B59B6),
                                         detail: catalysts > 0 ? "Level \(CatalystLevel.forCount(catalysts).level)" : nil, chevron: true)
                    }
                    if can("manage_server") {
                        page("Insights", "chart.bar.fill", 0x1ABC9C) { InsightsView(server: server) }
                    }
                }

                if canSeeMembers || can("ban") {
                    AppSection("People") {
                        if canSeeMembers {
                            page("Members", "person.2.fill", 0x5865F2) {
                                SpaceMembersAdminView(server: server, permissions: permissions)
                            }
                        }
                        if can("manage_roles") {
                            page("Roles", "shield.fill", 0xE67E22) { RolesAdminView(serverId: server.id) }
                        }
                        if can("ban") {
                            page("Bans", "nosign", 0xED4245) { BansAdminView(serverId: server.id) }
                        }
                    }
                }

                if can("manage_channels") || isOwner {
                    AppSection("Content") {
                        if can("manage_channels") {
                            page("Channels", "number", 0x7A7D85) { ChannelsAdminView(server: server, onChanged: onChanged) }
                        }
                        if isOwner {
                            page("Emoji", "face.smiling.fill", 0xF0B232) { EmojiAdminView(server: server, catalysts: catalysts) }
                            page("Stickers", "seal.fill", 0xEB459E) { StickerAdminView(server: server) }
                            page("Soundboard", "speaker.wave.2.fill", 0x00A8FC) { SoundboardAdminView(server: server) }
                        }
                    }
                }

                if can("manage_server") {
                    AppSection("Apps") {
                        page("Apps", "cpu.fill", 0x23A55A) { AppsAdminView(server: server, canRemove: can("kick")) }
                    }
                }

                if can("view_audit_log") {
                    AppSection("Moderation") {
                        page("Audit log", "list.bullet.rectangle.fill", 0x7A7D85) { AuditLogView(serverId: server.id) }
                    }
                }

                if isOwner {
                    AppSection {
                        Button(role: .destructive) {
                            deleteName = ""
                            confirmDelete = true
                        } label: {
                            HStack {
                                Label("Delete Space", systemImage: "trash")
                                Spacer()
                                if deleting { ProgressView() }
                            }
                        }
                        .disabled(deleting)
                    } footer: {
                        Text("Removes every channel and message for everyone. This can't be undone.")
                    }
                    FormError(text: error)
                }
            }
            .navigationTitle("Space Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .confirmationAction) { CloseButton { dismiss() } }
            }
            .task { permissions = await ServerAdmin.permissions(serverId: server.id) }
            .task { catalysts = (try? await DatabaseService.catalystCount(serverId: server.id)) ?? 0 }
            .sheet(isPresented: $showInvite) { InviteSheet(server: server) }
            .sheet(isPresented: $showCatalysts) {
                CatalystSheet(serverId: server.id, serverName: server.name)
            }
            .dialog("Delete \(server.name)?", isPresented: $confirmDelete) {
                TextField("Space name", text: $deleteName)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Delete", role: .destructive, action: deleteSpace)
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Type the space's name to confirm. Every channel and message goes with it.")
            }
        }
        .tint(Brand.accent)
    }

    private func page<Page: View>(_ title: String, _ symbol: String, _ tint: UInt32,
                                  @ViewBuilder _ destination: @escaping () -> Page) -> some View {
        RowLink(destination: destination) {
            SpaceSettingsRow(title: title, symbol: symbol, tint: Color(hex: tint))
        }
    }

    private var header: some View {
        VStack(spacing: 0) {
            BannerImage(url: server.bannerUrl, height: 92) {
                LinearGradient(colors: [Color(seed: server.id), Color(seed: server.id + "2")],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            HStack(alignment: .bottom, spacing: 12) {
                SpaceIcon(url: server.iconUrl, name: server.name, seed: server.id, size: 64)
                    .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Brand.surface).padding(-4))
                    .padding(.top, -28)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(server.name)
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(Brand.textPrimary)
                            .lineLimit(1)
                        if server.verified == true {
                            Image(systemName: "checkmark.seal.fill")
                                .font(.subheadline)
                                .foregroundStyle(Brand.verified)
                        }
                    }
                    Text(isOwner ? "You own this space" : "You can manage parts of this space")
                        .font(.system(size: 14))
                        .foregroundStyle(Brand.textMuted)
                        .lineLimit(1)
                }
                .padding(.bottom, 2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .padding(.bottom, 14)
        }
        .background(Brand.surface)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.06)))
    }

    private func deleteSpace() {
        guard deleteName.trimmingCharacters(in: .whitespaces) == server.name else {
            error = "The name didn't match, so nothing was deleted."
            return
        }
        deleting = true
        error = nil
        Task {
            do {
                try await ServerAdmin.deleteServer(serverId: server.id)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                dismiss()
                onDeleted()
            } catch {
                self.error = error.localizedDescription
            }
            deleting = false
        }
    }
}

/// An icon and title for a settings row; `chevron` draws the disclosure
/// arrow on rows that open a sheet rather than push.
struct SpaceSettingsRow: View {
    let title: String
    let symbol: String
    /// Draws the icon white on a tile of this colour.
    var tint: Color? = nil
    var detail: String? = nil
    var chevron = false

    var body: some View {
        HStack(spacing: 12) {
            if let tint {
                Image(systemName: symbol)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 30, height: 30)
                    .background(tint.gradient, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            } else {
                Image(systemName: symbol)
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Brand.textSecondary)
                    .frame(width: 24)
            }
            Text(title).foregroundStyle(Brand.textPrimary)
            if detail != nil || chevron { Spacer(minLength: 8) }
            if let detail {
                Text(detail).font(.system(size: 15)).foregroundStyle(Brand.textMuted)
            }
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Brand.textMuted.opacity(0.7))
            }
        }
        .contentShape(Rectangle())
    }
}

// MARK: - Overview

/**
 Name, description, icon, banner and discoverability. Everyone who can open
 Space Settings sees it; only the owner can change it, as on the web.
 */
struct SpaceOverviewView: View {
    let server: Server
    var editable: Bool
    var onSaved: () async -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var description = ""
    @State private var iconItem: PhotosPickerItem?
    @State private var bannerItem: PhotosPickerItem?
    @State private var newIconUrl: String?
    @State private var newBannerUrl: String?
    @State private var uploadingIcon = false
    @State private var uploadingBanner = false
    @State private var discoverable = false
    @State private var discoverableLoaded = false
    @State private var busy = false
    @State private var error: String?

    private var iconUrl: String? { newIconUrl ?? server.iconUrl }
    private var bannerUrl: String? { newBannerUrl ?? server.bannerUrl }
    private var shownName: String { name.isEmpty ? server.name : name }

    private var dirty: Bool {
        name.trimmingCharacters(in: .whitespaces) != server.name
            || description.trimmingCharacters(in: .whitespaces) != (server.description ?? "")
            || newIconUrl != nil || newBannerUrl != nil
    }

    private var canSave: Bool {
        editable && dirty && !busy && !uploadingIcon && !uploadingBanner
            && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        AppForm {
            VStack(alignment: .leading, spacing: 8) {
                identityCard
                if editable {
                    Text("Tap the banner or icon to change them.")
                        .font(.system(size: 13)).foregroundStyle(Brand.textMuted).padding(.horizontal, 4)
                }
            }

            AppSection("Name") {
                TextField("Space name", text: $name)
                    .disabled(!editable)
            }

            AppSection {
                TextField("What's this space about?", text: $description, axis: .vertical)
                    .lineLimit(3...6)
                    .disabled(!editable)
            } header: {
                Text("Description")
            } footer: {
                Text("Shown to people who find this space through Discover.")
            }

            AppSection {
                Toggle("Show in Discover", isOn: Binding(
                    get: { discoverable },
                    set: { setDiscoverable($0) }
                ))
                .disabled(!editable || !discoverableLoaded)
            } footer: {
                Text(editable
                     ? "Anyone can find and join a space that's in Discover."
                     : "Only the owner can change these.")
            }

            FormError(text: error)
        }
        .solidNavigationBar()
        .navigationTitle("Overview")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if editable {
                BarItem(placement: .confirmationAction) {
                    ConfirmButton("Save", busy: busy, action: save).disabled(!canSave)
                }
            }
        }
        .onAppear {
            if name.isEmpty { name = server.name; description = server.description ?? "" }
        }
        .task {
            discoverable = await ServerAdmin.isDiscoverable(serverId: server.id)
            discoverableLoaded = true
        }
        .onChange(of: iconItem) { _, item in
            if let item { Task { await upload(item, banner: false) } }
        }
        .onChange(of: bannerItem) { _, item in
            if let item { Task { await upload(item, banner: true) } }
        }
    }

    /// Banner with the icon overlapping its lower edge, so the space is
    /// edited as it will actually appear rather than as a list of fields.
    private var identityCard: some View {
        VStack(spacing: 0) {
            PhotosPicker(selection: $bannerItem, matching: .images) {
                ZStack {
                    BannerImage(url: bannerUrl, height: 112) {
                        LinearGradient(
                            colors: [Color(seed: server.id), Color(seed: server.id + "2")],
                            startPoint: .topLeading, endPoint: .bottomTrailing
                        )
                    }
                    if uploadingBanner {
                        Color.black.opacity(0.35)
                        ProgressView().tint(.white)
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if editable { EditPip(symbol: "photo").padding(10) }
                }
            }
            .buttonStyle(.plain)
            .disabled(!editable)

            HStack(alignment: .bottom, spacing: 12) {
                PhotosPicker(selection: $iconItem, matching: .images) {
                    SpaceIcon(url: iconUrl, name: shownName, seed: server.id, size: 72)
                        .background(RoundedRectangle(cornerRadius: 25, style: .continuous).fill(Brand.surface).padding(-4))
                        .overlay(alignment: .bottomTrailing) {
                            if uploadingIcon {
                                ProgressView().controlSize(.small)
                            } else if editable {
                                EditPip(symbol: "camera.fill").offset(x: 6, y: 6)
                            }
                        }
                        .padding(.top, -36)
                }
                .buttonStyle(.plain)
                .disabled(!editable)

                VStack(alignment: .leading, spacing: 2) {
                    Text(shownName)
                        .font(.headline)
                        .foregroundStyle(Brand.textPrimary)
                        .lineLimit(1)
                    Text(description.isEmpty ? "No description yet" : description)
                        .font(.caption)
                        .foregroundStyle(Brand.textMuted)
                        .lineLimit(2)
                }
                .padding(.leading, 4)

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .padding(.bottom, 14)
        }
        .background(Brand.surface)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func upload(_ item: PhotosPickerItem, banner: Bool) async {
        if banner { uploadingBanner = true } else { uploadingIcon = true }
        defer {
            if banner { uploadingBanner = false } else { uploadingIcon = false }
        }
        guard let data = try? await item.loadTransferable(type: Data.self),
              let result = try? await MediaService.uploadImage(data) else {
            error = "That image couldn't be uploaded. Try another."
            return
        }
        error = nil
        if banner { newBannerUrl = result.url } else { newIconUrl = result.url }
    }

    private func setDiscoverable(_ on: Bool) {
        let before = discoverable
        discoverable = on
        Task {
            do {
                try await ServerAdmin.setDiscoverable(serverId: server.id, on)
            } catch {
                discoverable = before
                self.error = error.localizedDescription
            }
        }
    }

    private func save() {
        busy = true
        Task {
            do {
                try await DatabaseService.updateServer(
                    serverId: server.id,
                    name: name.trimmingCharacters(in: .whitespaces),
                    description: description.trimmingCharacters(in: .whitespaces),
                    iconUrl: newIconUrl,
                    bannerUrl: newBannerUrl)
                await onSaved()
                dismiss()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}
