import AVFoundation
import ImageIO
import PhotosUI
import Supabase
import SwiftUI
import UniformTypeIdentifiers

/*
 A space's own emoji, stickers and soundboard, for its owner. The same tables,
 limits and names as the web's Space Settings.
*/

// MARK: - Choosing a picture

/// A picture picked from Photos or Files, made small enough to use.
struct PickedPicture: Equatable {
    let data: Data
    let name: String
    /// "png", "apng", "gif", "webp" or "jpeg".
    let format: String

    private static let types = ["png": "image/png", "apng": "image/png", "gif": "image/gif", "webp": "image/webp", "jpeg": "image/jpeg"]

    /// Still pictures are shrunk to `side` pixels, since a phone's photos are
    /// far over the size limits. Animations are kept as they are.
    init?(_ original: Data, name: String, side: CGFloat) {
        self.name = name
        guard let source = CGImageSourceCreateWithData(original as CFData, nil), let image = UIImage(data: original) else { return nil }
        let kind = Self.format(of: original)
        let long = max(image.size.width * image.scale, image.size.height * image.scale)
        if let kind, CGImageSourceGetCount(source) > 1 || long <= side {
            data = original
            format = kind
            return
        }
        let ratio = min(1, side / max(long, 1))
        let size = CGSize(width: image.size.width * image.scale * ratio, height: image.size.height * image.scale * ratio)
        let canvas = UIGraphicsImageRendererFormat()
        canvas.scale = 1
        canvas.opaque = false
        let small = UIGraphicsImageRenderer(size: size, format: canvas).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let png = small.pngData() else { return nil }
        data = png
        format = "png"
    }

    private static func format(of data: Data) -> String? {
        let head = [UInt8](data.prefix(12))
        if head.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpeg" }
        if head.starts(with: [0x47, 0x49, 0x46, 0x38]) { return "gif" }
        if head.count >= 12, head[0...3] == [0x52, 0x49, 0x46, 0x46], head[8...11] == [0x57, 0x45, 0x42, 0x50] { return "webp" }
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) {
            return data.prefix(64 * 1024).range(of: Data("acTL".utf8)) == nil ? "png" : "apng"
        }
        return nil
    }

    func upload() async throws -> String {
        let ext = format == "apng" ? "png" : format == "jpeg" ? "jpg" : format
        return try await MediaService.uploadImage(data, filename: "expression.\(ext)", mimeType: Self.types[format] ?? "image/png").url
    }
}

/// The picture so far, with buttons to choose one from Photos or Files.
private struct PicturePicker: View {
    @Binding var picture: PickedPicture?
    let side: CGFloat
    var onError: (String) -> Void

    @State private var item: PhotosPickerItem?
    @State private var browsing = false

    var body: some View {
        HStack(spacing: 14) {
            Group {
                if let picture, let image = UIImage(data: picture.data) {
                    Image(uiImage: image).resizable().scaledToFit().padding(6)
                } else {
                    Image(systemName: "photo").font(.system(size: 22)).foregroundStyle(Brand.textMuted)
                }
            }
            .frame(width: 72, height: 72)
            .background(Brand.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            VStack(alignment: .leading, spacing: 8) {
                PhotosPicker(selection: $item, matching: .images) { Label("Photos", systemImage: "photo.on.rectangle") }
                    .buttonStyle(AppButtonStyle(filled: picture == nil))
                Button { browsing = true } label: { Label("Files", systemImage: "folder") }
                    .buttonStyle(AppButtonStyle(filled: false))
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .onChange(of: item) { _, picked in
            guard let picked else { return }
            item = nil
            Task { take(try? await picked.loadTransferable(type: Data.self), name: "") }
        }
        .fileImporter(isPresented: $browsing, allowedContentTypes: [.image]) { result in
            guard case .success(let url) = result else { return }
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            take(try? Data(contentsOf: url), name: url.deletingPathExtension().lastPathComponent)
        }
    }

    private func take(_ data: Data?, name: String) {
        guard let data, let made = PickedPicture(data, name: name, side: side) else {
            onError("That image couldn't be read. PNG, GIF, WebP and JPEG work.")
            return
        }
        Haptics.tap()
        picture = made
    }
}

/// "12 of 60", with a bar.
private struct SlotMeter: View {
    let title: String
    let used: Int
    /// Nil when there's no limit.
    let limit: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack {
                Text(title).font(.system(size: 16, weight: .medium))
                Spacer(minLength: 8)
                Text(limit.map { "\(used) of \($0)" } ?? "\(used)")
                    .font(.system(size: 15)).monospacedDigit()
                    .foregroundStyle(Brand.textMuted)
            }
            if let limit, limit > 0 {
                GeometryReader { box in
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 3, style: .continuous).fill(Brand.elevated)
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .fill(used >= limit ? Brand.idle : Brand.accent)
                            .frame(width: box.size.width * min(1, Double(used) / Double(limit)))
                    }
                }
                .frame(height: 6)
                .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 2)
    }
}

private struct RemoveButton: View {
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "trash")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Brand.dnd)
                .frame(width: 38, height: 38)
                .background(Brand.elevated, in: Squircle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel(label)
    }
}

// MARK: - Emoji

struct EmojiAdminView: View {
    let server: Server
    let catalysts: Int

    @Environment(AppState.self) private var app
    @Environment(SubscriptionService.self) private var subscriptions
    @State private var emoji: [ExpressionStore.CustomEmoji]?
    @State private var picture: PickedPicture?
    @State private var name = ""
    @State private var busy = false
    @State private var removing: ExpressionStore.CustomEmoji?
    @State private var error: String?

    private struct New: Encodable, Sendable {
        let server_id: String; let name: String; let url: String; let uploader_id: String
    }

    /// Aero has no limit. Any Catalyst level adds 50.
    private var limit: Int? { subscriptions.plan == .aero ? nil : catalysts >= 1 ? 50 : 0 }
    private var full: Bool { limit.map { (emoji?.count ?? 0) >= $0 } ?? false }
    private var clean: String { name.lowercased() }
    private var taken: Bool { emoji?.contains { $0.name.lowercased() == clean } == true }
    private var ready: Bool { picture != nil && clean.count >= 2 && !taken }

    var body: some View {
        AppForm {
            if let emoji {
                AppSection { SlotMeter(title: "Custom emoji", used: emoji.count, limit: limit) } footer: {
                    if limit == 0 {
                        Text("Emoji slots come with Disband Aero, or with a Catalyst on this space.")
                    }
                }
                if !full {
                    AppSection {
                        PicturePicker(picture: $picture, side: 256) { error = $0 }
                        HStack(spacing: 2) {
                            Text(":").foregroundStyle(Brand.textMuted)
                            TextField("party_parrot", text: $name)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                                .onChange(of: name) {
                                    let kept = String(name.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }.prefix(32))
                                    if kept != name { name = kept }
                                }
                            Text(":").foregroundStyle(Brand.textMuted)
                        }
                        Button(action: add) { Label(busy ? "Adding\u{2026}" : "Add emoji", systemImage: "plus") }
                            .disabled(!ready || busy)
                    } header: {
                        Text("Add emoji")
                    } footer: {
                        Text(taken ? ":\(clean): is already taken here." : "Square pictures look best. GIFs animate, up to 1 MB.")
                            .foregroundStyle(taken ? Brand.dnd : Brand.textMuted)
                    }
                }
                AppSection("In this space") {
                    if emoji.isEmpty {
                        FormEmptyState(symbol: "face.smiling", title: "No custom emoji yet",
                                       message: "Add one and everyone here can use it.")
                    }
                    ForEach(emoji) { item in
                        HStack(spacing: 12) {
                            RemoteImage(url: item.url, contentMode: .fit) { Color.clear }
                                .frame(width: 36, height: 36)
                            Text(":\(item.name):").font(.system(size: 16, weight: .medium)).lineLimit(1)
                            Spacer(minLength: 8)
                            RemoveButton(label: "Delete \(item.name)") { removing = item }
                        }
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .solidNavigationBar()
        .navigationTitle("Emoji")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .onChange(of: picture) { if name.isEmpty, let picked = picture?.name { name = picked.replacingOccurrences(of: " ", with: "_") } }
        .dialog("Delete :\(removing?.name ?? "emoji"):?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Delete", role: .destructive) {
                guard let item = removing else { return }
                Task {
                    do {
                        try await SupabaseManager.client.from("custom_emoji").delete().eq("id", value: item.id).execute()
                        emoji?.removeAll { $0.id == item.id }
                        await ExpressionStore.shared.loadMySpaces(force: true)
                    } catch { self.error = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Messages that used it show its name instead.")
        }
    }

    private func load() async {
        do {
            emoji = try await SupabaseManager.client.from("custom_emoji").select("id, name, url, server_id")
                .eq("server_id", value: server.id).order("name").execute().value
            error = nil
        } catch { self.error = "Couldn't load this space's emoji. Try again." }
    }

    private func add() {
        guard let picture, let uid = app.currentUserId, ready, !busy else { return }
        guard picture.data.count <= 1024 * 1024 else { error = "Emoji can be up to 1 MB."; return }
        busy = true
        error = nil
        Task {
            do {
                let url = try await picture.upload()
                let made: ExpressionStore.CustomEmoji = try await SupabaseManager.client.from("custom_emoji")
                    .insert(New(server_id: server.id, name: clean, url: url, uploader_id: uid))
                    .select("id, name, url, server_id").single().execute().value
                emoji = ((emoji ?? []) + [made]).sorted { $0.name < $1.name }
                self.picture = nil
                name = ""
                Haptics.success()
                await ExpressionStore.shared.loadMySpaces(force: true)
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

// MARK: - Stickers

struct StickerAdminView: View {
    let server: Server

    @Environment(AppState.self) private var app
    @State private var stickers: [ExpressionStore.SpaceSticker]?
    @State private var picture: PickedPicture?
    @State private var name = ""
    @State private var tags = ""
    @State private var busy = false
    @State private var removing: ExpressionStore.SpaceSticker?
    @State private var error: String?

    private static let limit = 60

    private struct New: Encodable, Sendable {
        let server_id: String; let name: String; let tags: String; let url: String
        let format: String; let size: Int; let uploader_id: String
    }

    private var clean: String { name.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    private var taken: Bool { stickers?.contains { $0.name.lowercased() == clean.lowercased() } == true }
    private var ready: Bool { picture != nil && clean.count >= 2 && !taken }

    var body: some View {
        AppForm {
            if let stickers {
                AppSection { SlotMeter(title: "Stickers", used: stickers.count, limit: Self.limit) }
                if stickers.count < Self.limit {
                    AppSection {
                        PicturePicker(picture: $picture, side: 512) { error = $0 }
                        TextField("Name", text: $name)
                            .onChange(of: name) { if name.count > 30 { name = String(name.prefix(30)) } }
                        TextField("Search words (optional)", text: $tags)
                            .onChange(of: tags) { if tags.count > 200 { tags = String(tags.prefix(200)) } }
                        Button(action: add) { Label(busy ? "Adding\u{2026}" : "Add sticker", systemImage: "plus") }
                            .disabled(!ready || busy)
                    } header: {
                        Text("Add a sticker")
                    } footer: {
                        Text(taken ? "There's already a sticker called \(clean) here." : "PNG, GIF or WebP with a clear background works best, up to 2 MB.")
                            .foregroundStyle(taken ? Brand.dnd : Brand.textMuted)
                    }
                }
                AppSection("In this space") {
                    if stickers.isEmpty {
                        FormEmptyState(symbol: "face.dashed", title: "No stickers yet",
                                       message: "Add one and everyone here can send it.")
                    }
                    ForEach(stickers) { item in
                        HStack(spacing: 12) {
                            RemoteImage(url: item.url, contentMode: .fit, placeholder: { Color.clear },
                                        maxPixelSize: 160, maxFrames: 40)
                                .frame(width: 56, height: 56)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.name).font(.system(size: 16, weight: .medium)).lineLimit(1)
                                if let words = item.tags, !words.isEmpty {
                                    Text(words).font(.system(size: 13)).foregroundStyle(Brand.textMuted).lineLimit(1)
                                }
                            }
                            Spacer(minLength: 8)
                            RemoveButton(label: "Delete \(item.name)") { removing = item }
                        }
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .solidNavigationBar()
        .navigationTitle("Stickers")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .onChange(of: picture) {
            if name.isEmpty, let picked = picture?.name { name = picked.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ") }
        }
        .dialog("Delete \(removing?.name ?? "sticker")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Delete", role: .destructive) {
                guard let item = removing else { return }
                Task {
                    do {
                        try await SupabaseManager.client.from("server_stickers").delete().eq("id", value: item.id).execute()
                        stickers?.removeAll { $0.id == item.id }
                        await ExpressionStore.shared.loadMySpaces(force: true)
                    } catch { self.error = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It disappears from messages it was sent in.")
        }
    }

    private func load() async {
        do {
            stickers = try await SupabaseManager.client.from("server_stickers")
                .select("id, server_id, name, tags, url, format")
                .eq("server_id", value: server.id).order("created_at").execute().value
            error = nil
        } catch { self.error = "Couldn't load this space's stickers. Try again." }
    }

    private func add() {
        guard let picture, let uid = app.currentUserId, ready, !busy else { return }
        guard picture.data.count <= 2 * 1024 * 1024 else { error = "Stickers can be up to 2 MB."; return }
        busy = true
        error = nil
        Task {
            do {
                let url = try await picture.upload()
                let made: ExpressionStore.SpaceSticker = try await SupabaseManager.client.from("server_stickers")
                    .insert(New(server_id: server.id, name: clean, tags: tags.trimmingCharacters(in: .whitespaces),
                                url: url, format: picture.format, size: picture.data.count, uploader_id: uid))
                    .select("id, server_id, name, tags, url, format").single().execute().value
                stickers?.append(made)
                self.picture = nil
                name = ""
                tags = ""
                Haptics.success()
                await ExpressionStore.shared.loadMySpaces(force: true)
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

// MARK: - Soundboard

struct SoundboardAdminView: View {
    let server: Server

    @Environment(AppState.self) private var app
    @State private var sounds: [SoundboardSheet.Sound]?
    @State private var file: (data: Data, name: String, type: String)?
    @State private var name = ""
    @State private var emoji = ""
    @State private var browsing = false
    @State private var busy = false
    @State private var removing: SoundboardSheet.Sound?
    @State private var playing: String?
    @State private var player: AVPlayer?
    @State private var error: String?

    private static let limit = 15

    private struct New: Encodable, Sendable {
        let server_id: String; let name: String; let emoji: String; let url: String; let uploader_id: String
    }

    private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { file != nil && !clean.isEmpty && !emoji.isEmpty }

    var body: some View {
        AppForm {
            if let sounds {
                AppSection { SlotMeter(title: "Sounds", used: sounds.count, limit: Self.limit) }
                if sounds.count < Self.limit {
                    AppSection {
                        Button { browsing = true } label: {
                            Label(file?.name ?? "Choose a sound", systemImage: file == nil ? "folder" : "waveform").lineLimit(1)
                        }
                        HStack(spacing: 12) {
                            TextField("🎉", text: $emoji)
                                .multilineTextAlignment(.center)
                                .frame(width: 44)
                                .onChange(of: emoji) { if emoji.count > 1 { emoji = String(emoji.suffix(1)) } }
                                .accessibilityLabel("Emoji")
                            Rectangle().fill(Brand.divider).frame(width: 1, height: 24)
                            TextField("Name", text: $name)
                                .onChange(of: name) { if name.count > 32 { name = String(name.prefix(32)) } }
                        }
                        Button(action: add) { Label(busy ? "Adding\u{2026}" : "Add sound", systemImage: "plus") }
                            .disabled(!ready || busy)
                    } header: {
                        Text("Add a sound")
                    } footer: {
                        Text("A few seconds plays best. MP3, WAV or M4A, up to 10 MB.")
                    }
                }
                AppSection("In this space") {
                    if sounds.isEmpty {
                        FormEmptyState(symbol: "speaker.wave.2", title: "No sounds yet",
                                       message: "Add one and people can play it in voice channels.")
                    }
                    ForEach(sounds) { sound in
                        HStack(spacing: 12) {
                            Text(sound.emoji ?? "🔊").font(.system(size: 24)).frame(width: 36)
                            Text(sound.name).font(.system(size: 16, weight: .medium)).lineLimit(1)
                            Spacer(minLength: 8)
                            Button { play(sound) } label: {
                                Image(systemName: playing == sound.id ? "stop.fill" : "play.fill")
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(Brand.textPrimary)
                                    .frame(width: 38, height: 38)
                                    .background(Brand.elevated, in: Squircle())
                            }
                            .buttonStyle(PressScaleStyle(scale: 0.94))
                            .accessibilityLabel(playing == sound.id ? "Stop" : "Play \(sound.name)")
                            RemoveButton(label: "Delete \(sound.name)") { removing = sound }
                        }
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
            }
            FormError(text: error)
        }
        .solidNavigationBar()
        .navigationTitle("Soundboard")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .onDisappear { player?.pause() }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) { note in
            if note.object as? AVPlayerItem === player?.currentItem { playing = nil }
        }
        .fileImporter(isPresented: $browsing, allowedContentTypes: [.audio]) { result in
            if case .success(let url) = result { take(url) }
        }
        .dialog("Delete \(removing?.name ?? "sound")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Delete", role: .destructive) {
                guard let sound = removing else { return }
                Task {
                    do {
                        try await SupabaseManager.client.from("server_sounds").delete().eq("id", value: sound.id).execute()
                        sounds?.removeAll { $0.id == sound.id }
                    } catch { self.error = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It's removed from the soundboard for everyone.")
        }
    }

    private func take(_ url: URL) {
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        guard size <= 10 * 1024 * 1024 else { error = "Sounds can be up to 10 MB."; return }
        guard let data = try? Data(contentsOf: url) else { error = "That sound couldn't be read. Try another."; return }
        error = nil
        file = (data, url.lastPathComponent, UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "audio/mpeg")
        if name.isEmpty { name = String(url.deletingPathExtension().lastPathComponent.prefix(32)) }
    }

    private func play(_ sound: SoundboardSheet.Sound) {
        player?.pause()
        guard playing != sound.id, let url = URL(string: sound.url) else { playing = nil; return }
        let next = AVPlayer(url: url)
        player = next
        playing = sound.id
        next.play()
    }

    private func load() async {
        do {
            sounds = try await SupabaseManager.client.from("server_sounds")
                .select("id, server_id, name, emoji, url")
                .eq("server_id", value: server.id).newestFirst().execute().value
            error = nil
        } catch { self.error = "Couldn't load this space's sounds. Try again." }
    }

    private func add() {
        guard let file, let uid = app.currentUserId, ready, !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                let ext = (file.name as NSString).pathExtension.lowercased()
                let path = "\(server.id)/\(uid)-\(Int(Date().timeIntervalSince1970 * 1000)).\(ext.isEmpty ? "mp3" : ext)"
                let bucket = SupabaseManager.client.storage.from("server-sounds")
                try await bucket.upload(path, data: file.data,
                                        options: FileOptions(cacheControl: "3600", contentType: file.type, upsert: false))
                let url = try bucket.getPublicURL(path: path).absoluteString
                let made: SoundboardSheet.Sound = try await SupabaseManager.client.from("server_sounds")
                    .insert(New(server_id: server.id, name: clean, emoji: emoji, url: url, uploader_id: uid))
                    .select("id, server_id, name, emoji, url").single().execute().value
                sounds?.insert(made, at: 0)
                self.file = nil
                name = ""
                emoji = ""
                Haptics.success()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}
