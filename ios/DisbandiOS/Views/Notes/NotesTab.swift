import AVFoundation
import PhotosUI
import SwiftUI

/// Private notes, on a board: pinned ones first, then newest first. The box
/// at the bottom is for jotting, since most notes are only a word or two;
/// tapping a note opens the whole of it.
struct NotesTab: View {
    @Environment(AppState.self) private var app
    @Environment(NotesService.self) private var service
    @Environment(\.horizontalSizeClass) private var widthClass
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var search = ""
    @State private var opened: Note?
    @State private var deleting: Note?
    @State private var confirmingDelete = false

    private var query: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var shown: [Note] {
        query.isEmpty ? service.notes : service.notes.filter {
            $0.content.localizedCaseInsensitiveContains(query)
                || ($0.attachmentName?.localizedCaseInsensitiveContains(query) ?? false)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    ScreenHeader("Notes", subtitle: "Only you can see these")
                    if !service.notes.isEmpty {
                        CapsuleSearchField(prompt: "Search notes", text: $search)
                            .padding(.bottom, 14)
                    }
                    board
                }
                .padding(.bottom, 12)
            }
            .scrollIndicators(.hidden)
            .statusBarScrim()
            .scrollDismissesKeyboard(.interactively)
            .background(Brand.background)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                // Tucked away while searching, keeping whatever is in it.
                NoteJotter()
                    .frame(height: query.isEmpty ? nil : 0, alignment: .top)
                    .clipped()
                    .opacity(query.isEmpty ? 1 : 0)
                    .accessibilityHidden(!query.isEmpty)
            }
            .aboveDock()
            .background(Brand.background)
            .toolbar(.hidden, for: .navigationBar)
            .task(id: app.currentUserId) {
                await service.start(userId: app.currentUserId)
            }
            .task(id: query) {
                guard !query.isEmpty else { return }
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled else { return }
                await service.search(query)
            }
        }
        .sheet(item: $opened) { NoteEditor(note: $0) }
        .dialog("Delete this note?", isPresented: $confirmingDelete) {
            Button("Delete", role: .destructive) {
                guard let note = deleting else { return }
                Task { await service.delete(note) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("It can't be brought back.") }
    }

    // MARK: - The board

    @ViewBuilder private var board: some View {
        let notes = shown
        if service.loading {
            ProgressView().tint(Brand.accent).padding(.top, 60)
        } else if notes.isEmpty {
            emptyState
        } else {
            let pinned = notes.filter(\.pinned)
            let rest = notes.filter { !$0.pinned }
            if !pinned.isEmpty {
                SectionCaption("Pinned")
                columns(pinned)
                if !rest.isEmpty { SectionCaption("Everything else").padding(.top, 6) }
            }
            columns(rest)
            if service.hasMore, query.isEmpty {
                ProgressView().controlSize(.small).tint(Brand.textMuted).padding(.vertical, 18)
            }
        }
    }

    private func columns(_ notes: [Note]) -> some View {
        let last = notes.last?.id
        return HStack(alignment: .top, spacing: 10) {
            ForEach(Array(split(notes).enumerated()), id: \.offset) { _, column in
                LazyVStack(spacing: 10) {
                    ForEach(column) { note in
                        NoteCard(note: note,
                                 onOpen: { opened = note },
                                 onTogglePin: { Task { await service.togglePin(note) } },
                                 onDelete: {
                                     deleting = note
                                     confirmingDelete = true
                                 })
                            .onAppear {
                                // Page in older notes as the board nears its end.
                                if query.isEmpty, note.id == last, !note.pinned {
                                    Task { await service.loadMore() }
                                }
                            }
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 20)
        .animation(Motion.quick, value: notes.map(\.id))
    }

    /// Deals the notes into columns, always to the shortest so far. Heights
    /// are estimated from the words alone, so a picture arriving late never
    /// reshuffles the board.
    private func split(_ notes: [Note]) -> [[Note]] {
        let count = typeSize.isAccessibilitySize ? 1 : widthClass == .regular ? 3 : 2
        var columns = Array(repeating: [Note](), count: count)
        var heights = Array(repeating: 0, count: count)
        for note in notes {
            let shortest = heights.indices.min { heights[$0] < heights[$1] } ?? 0
            columns[shortest].append(note)
            let lines = note.content.split(separator: "\n", omittingEmptySubsequences: false)
                .prefix(10).reduce(0) { $0 + 1 + $1.count / 22 }
            let picture = note.attachmentUrl != nil && note.fileLabel == nil
            heights[shortest] += 62 + min(lines, 10) * 19 + (picture ? 170 : 0)
        }
        return columns
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Image(systemName: query.isEmpty ? "note.text" : "magnifyingglass")
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(Brand.textSecondary)
                .frame(width: 60, height: 60)
                .background(Brand.surface, in: Squircle())
                .padding(.bottom, 4)
            Text(query.isEmpty ? "Nothing here yet" : "No notes found")
                .font(.headline).foregroundStyle(Brand.textPrimary)
            Text(query.isEmpty ? "Jot down a thought or save a photo below. Your notes are on your computer too."
                               : "Nothing you've written mentions “\(query)”.")
                .font(.subheadline).foregroundStyle(Brand.textMuted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 40)
        .padding(.top, 70)
    }
}

// MARK: - Writing

/// The writing box: the chat's message box, for yourself. A photo or video
/// waits in it until the note is saved.
private struct NoteJotter: View {
    @Environment(NotesService.self) private var service

    @State private var text = ""
    @State private var focused = false
    @State private var scrolls = false
    @State private var picked: [PhotosPickerItem] = []
    /// Up to ten photos or videos, each saved as its own note.
    @State private var media: [StagedMedia] = []
    @State private var opening = false
    @State private var saving = false

    private static let maxFiles = 10

    private struct StagedMedia: Identifiable {
        let id = UUID()
        enum Source { case image(Data), video(URL) }
        let source: Source
        let preview: UIImage?
    }

    private var canSave: Bool {
        !media.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 6) {
            if let error = service.error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Brand.dnd)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 24)
            }
            VStack(alignment: .leading, spacing: 0) {
                if !media.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 0) {
                            ForEach(media) { preview($0) }
                        }
                        .padding(.trailing, 12)
                    }
                }
                HStack(alignment: .bottom, spacing: 0) {
                    photoButton
                    ComposerTextView(text: $text, focused: $focused, onPasteImages: { images in
                        for image in images.prefix(Self.maxFiles - media.count) { stage(image) }
                    }, scrolls: $scrolls)
                        .frame(minHeight: ComposerTextView.minHeight)
                        .overlay(alignment: .topLeading) {
                            if text.isEmpty {
                                Text("Write a note…")
                                    .font(.body)
                                    .foregroundStyle(Brand.textMuted)
                                    .padding(.top, ComposerTextView.verticalInset)
                                    .allowsHitTesting(false)
                            }
                        }
                        .accessibilityLabel("Write a note")
                    if canSave {
                        saveButton.transition(.scale(scale: 0.6).combined(with: .opacity))
                    }
                }
                .padding(.leading, 4)
                .padding(.trailing, canSave ? 4 : 14)
            }
            .background(Brand.elevated, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(focused ? Brand.accent.opacity(0.7) : Color.white.opacity(0.07), lineWidth: 1)
            )
            .padding(.horizontal, 12)
        }
        .padding(.top, 6)
        .padding(.bottom, 8)
        // A solid strip, so notes scrolling past never show through the gap
        // between the box and the tab bar (or the keyboard).
        .background(Brand.background)
        .animation(Motion.quick, value: canSave)
        .animation(Motion.quick, value: media.count)
        .animation(.easeOut(duration: 0.15), value: focused)
        .onChange(of: text) { service.error = nil }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            Task { await open(items) }
        }
    }

    private var photoButton: some View {
        PhotosPicker(selection: $picked, maxSelectionCount: max(1, Self.maxFiles - media.count),
                     selectionBehavior: .ordered, matching: .any(of: [.images, .videos])) {
            ZStack {
                if opening {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "photo")
                        .font(.system(size: 19))
                        .foregroundStyle(Brand.textSecondary)
                }
            }
            .frame(width: 46, height: ComposerTextView.minHeight)
            .contentShape(Rectangle())
        }
        .disabled(opening || saving || media.count >= Self.maxFiles)
        .accessibilityLabel("Add photos or videos")
    }

    private var saveButton: some View {
        Button { Task { await save() } } label: {
            Group {
                if saving {
                    ProgressView().controlSize(.small).tint(.white)
                } else {
                    Image(systemName: "checkmark")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.white)
                }
            }
            .frame(width: 44, height: 36)
            .background(Brand.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .frame(width: 50, height: ComposerTextView.minHeight)
            .contentShape(Rectangle())
        }
        .disabled(saving)
        .accessibilityLabel("Save note")
    }

    private func preview(_ media: StagedMedia) -> some View {
        ZStack {
            Brand.surface
            if let image = media.preview {
                Image(uiImage: image).resizable().scaledToFill()
            }
            if case .video = media.source {
                Image(systemName: "play.fill")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .shadow(radius: 4)
            }
        }
        .frame(width: 84, height: 84)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(alignment: .topTrailing) {
            Button { discard(media.id) } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: 24, height: 24)
                    .background(.black.opacity(0.6), in: Squircle())
                    .padding(4)
                    .contentShape(Rectangle())
            }
            .disabled(saving)
            .accessibilityLabel("Remove")
        }
        .padding([.top, .leading], 12)
    }

    // MARK: - Photos and videos

    private func stage(_ data: Data) {
        guard media.count < Self.maxFiles else { return }
        media.append(StagedMedia(source: .image(data), preview: UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 320, height: 320)) ?? UIImage(data: data)))
    }

    private func discard(_ id: UUID) {
        guard let i = media.firstIndex(where: { $0.id == id }) else { return }
        if case .video(let url) = media[i].source { try? FileManager.default.removeItem(at: url) }
        media.remove(at: i)
    }

    /// Stages each picked item in the order it was picked.
    private func open(_ items: [PhotosPickerItem]) async {
        opening = true
        service.error = nil
        defer {
            opening = false
            picked = []
        }
        for item in items {
            guard media.count < Self.maxFiles else { break }
            await open(item)
        }
    }

    private func open(_ item: PhotosPickerItem) async {
        guard item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }) else {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                service.error = "Couldn't open one of those photos."
                return
            }
            stage(data)
            return
        }
        guard let movie = try? await item.loadTransferable(type: PickedMovie.self) else {
            service.error = "Couldn't open one of those videos."
            return
        }
        defer { try? FileManager.default.removeItem(at: movie.url) }
        do {
            let mp4 = try await MediaService.prepareVideo(movie.url)
            let generator = AVAssetImageGenerator(asset: AVURLAsset(url: mp4))
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 320, height: 320)
            let frame = try? await generator.image(at: .zero).image
            media.append(StagedMedia(source: .video(mp4), preview: frame.map { UIImage(cgImage: $0) }))
        } catch {
            service.error = error.localizedDescription
        }
    }

    private func upload(_ item: StagedMedia) async throws -> OutgoingAttachment {
        switch item.source {
        case .image(let data):
            let gif = data.starts(with: [0x47, 0x49, 0x46, 0x38])
            let result = gif
                ? try await MediaService.uploadImage(data, filename: "note.gif", mimeType: "image/gif")
                : try await MediaService.uploadImage(data)
            return OutgoingAttachment(url: result.url, type: gif ? "gif" : "image", key: result.key)
        case .video(let url):
            let result = try await MediaService.uploadFile(at: url, filename: "video.mp4", mimeType: "video/mp4")
            return OutgoingAttachment(url: result.url, type: "video", key: result.key)
        }
    }

    /// One note per file, in the order they were picked, with the words on
    /// the first. Each is taken out of the box once it's safely saved, so a
    /// failure part-way leaves only the unsaved ones to try again.
    private func save() async {
        saving = true
        defer { saving = false }
        do {
            if media.isEmpty {
                let sent = text
                guard await service.send(content: sent, attachment: nil) else { return }
                if text == sent { text = "" }
            }
            while let item = media.first {
                let attachment = try await upload(item)
                let sent = text
                guard await service.send(content: sent, attachment: attachment) else { return }
                if text == sent { text = "" }
                discard(item.id)
            }
            Haptics.soft()
        } catch {
            service.error = error.localizedDescription
        }
    }
}
