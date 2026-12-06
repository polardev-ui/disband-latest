import SwiftUI

/// The whole note: its picture or file, the words (tap them to change them),
/// and any links it mentions.
struct NoteEditor: View {
    let note: Note
    @Environment(NotesService.self) private var service
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    @State private var text: String
    @State private var saving = false
    @State private var problem: String?
    @State private var discarding = false
    @State private var deleting = false
    @State private var copied = false
    @State private var viewing: ViewedMedia?
    @State private var pageHeight: CGFloat = 0
    @FocusState private var writing: Bool

    init(note: Note) {
        self.note = note
        _text = State(initialValue: note.content)
    }

    /// As it is now: it may have been pinned since this opened.
    private var current: Note { service.notes.first { $0.id == note.id } ?? note }
    private var changed: Bool { text != note.content }
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    attachment
                    TextField(note.attachmentUrl == nil ? "Write a note…" : "Add some words…",
                              text: $text, axis: .vertical)
                        .focused($writing)
                        .font(.body)
                        .lineSpacing(3)
                        .foregroundStyle(Brand.textPrimary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    links
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                // The empty space under a short note is part of the page:
                // tapping it starts writing.
                .frame(minHeight: pageHeight, alignment: .top)
                .contentShape(Rectangle())
                .onTapGesture { writing = true }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Brand.background)
            .onGeometryChange(for: CGFloat.self) { $0.size.height - $0.safeAreaInsets.top - $0.safeAreaInsets.bottom } action: { pageHeight = $0 }
            .safeAreaInset(edge: .bottom, spacing: 0) { footer }
            .navigationTitle("Note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) {
                    CloseButton { changed ? (discarding = true) : dismiss() }
                }
                BarItem(placement: .confirmationAction) {
                    ConfirmButton("Save", busy: saving) { save() }
                        .disabled(!changed || saving || (empty && note.attachmentUrl == nil))
                }
            }
        }
        .interactiveDismissDisabled(changed)
        .sheetDetents([.large])
        .dialog("Discard your changes?", isPresented: $discarding) {
            Button("Discard", role: .destructive) { dismiss() }
            Button("Keep writing", role: .cancel) {}
        }
        .fullScreenCover(item: $viewing) { media in
            MediaViewer(url: media.url, kind: media.kind, fileName: note.attachmentName,
                        isGif: media.kind == .gif)
        }
    }

    // MARK: - Pieces

    @ViewBuilder private var attachment: some View {
        if let raw = note.attachmentUrl, let url = URL(string: raw) {
            if note.attachmentType == .video {
                Button { viewing = ViewedMedia(url: url, kind: .video) } label: {
                    VideoThumbnail(url: url, maxWidth: .infinity)
                }
                .buttonStyle(.plain)
            } else if let label = note.fileLabel {
                AttachmentFileCard(url: url, name: label, size: note.attachmentSize)
            } else {
                Button {
                    viewing = ViewedMedia(url: url, kind: note.attachmentType == .gif ? .gif : .image)
                } label: {
                    NotePicture(url: raw)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder private var links: some View {
        let found = NoteLinks.all(in: text)
        if !found.isEmpty {
            VStack(spacing: 8) {
                ForEach(found, id: \.self) { url in
                    Button { openURL(url) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "safari")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(Brand.accentText)
                                .frame(width: 24)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(NoteLinks.site(url))
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Brand.textPrimary)
                                if let path = NoteLinks.path(url) {
                                    Text(path).font(.caption).foregroundStyle(Brand.textMuted)
                                }
                            }
                            .lineLimit(1)
                            Spacer(minLength: 8)
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(Brand.textMuted)
                        }
                        .padding(.horizontal, 14)
                        .frame(minHeight: 52)
                        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.98))
                }
            }
        }
    }

    private var footer: some View {
        VStack(spacing: 8) {
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Brand.dnd)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                Text(written)
                    .font(.footnote)
                    .foregroundStyle(Brand.textMuted)
                    .lineLimit(2)
                Spacer(minLength: 8)
                if !empty {
                    Button {
                        UIPasteboard.general.string = text
                        Haptics.tap()
                        copied = true
                    } label: { BarIcon(symbol: copied ? "checkmark" : "doc.on.doc") }
                        .accessibilityLabel(copied ? "Copied" : "Copy text")
                }
                Button {
                    Haptics.tap()
                    Task { await service.togglePin(current) }
                } label: { BarIcon(symbol: current.pinned ? "pin.fill" : "pin", filled: current.pinned) }
                    .accessibilityLabel(current.pinned ? "Unpin" : "Pin to top")
                Button { deleting = true } label: { BarIcon(symbol: "trash") }
                    .accessibilityLabel("Delete")
                    .dialog("Delete this note?", isPresented: $deleting) {
                        Button("Delete", role: .destructive) {
                            dismiss()
                            Task { await service.delete(current) }
                        }
                        Button("Cancel", role: .cancel) {}
                    } message: { Text("It can't be brought back.") }
            }
            .buttonStyle(PressScaleStyle(scale: 0.92))
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(Brand.background)
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.5))
            copied = false
        }
    }

    private var written: String {
        guard let date = RelativeTime.date(from: current.createdAt) else { return "" }
        let day = date.formatted(date: .abbreviated, time: .shortened)
        return current.editedAt == nil ? day : "\(day) · edited"
    }

    private func save() {
        saving = true
        problem = nil
        Task {
            problem = await service.edit(note, content: text)
            saving = false
            if problem == nil {
                Haptics.soft()
                dismiss()
            }
        }
    }
}
