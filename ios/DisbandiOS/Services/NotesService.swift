import Foundation
import Observation
import Realtime
import Supabase

/// A private note. Owner-only by RLS (`auth.uid() = user_id`) — there is no
/// sharing path, so nothing here is ever visible to another account.
struct Note: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let userId: String
    var content: String
    var attachmentUrl: String?
    var attachmentType: AttachmentType?
    var attachmentName: String?
    var attachmentSize: Int?
    var pinned: Bool
    let createdAt: String?
    var editedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, content, pinned
        case userId = "user_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentName = "attachment_name"
        case attachmentSize = "attachment_size"
        case createdAt = "created_at"
        case editedAt = "edited_at"
    }
}

private struct NewNote: Encodable {
    let userId: String
    let content: String
    let attachmentUrl: String?
    let attachmentType: String?
    let attachmentKey: String?

    enum CodingKeys: String, CodingKey {
        case content
        case userId = "user_id"
        case attachmentUrl = "attachment_url"
        case attachmentType = "attachment_type"
        case attachmentKey = "attachment_key"
    }
}

private struct NoteEdit: Encodable {
    let content: String
    let editedAt: String
    enum CodingKeys: String, CodingKey {
        case content
        case editedAt = "edited_at"
    }
}

private struct NotePin: Encodable {
    let pinned: Bool
}

/// Backs the Notes tab: paged history, pin/edit/delete, and realtime so a note
/// written on the desktop shows up here without a refresh.
@MainActor
@Observable
final class NotesService {
    private(set) var notes: [Note] = []
    private(set) var loading = true
    private(set) var hasMore = false
    var error: String?

    private static let pageSize = 50

    private var hasLoadedOnce = false
    /// How far back the paged history reaches. Kept apart from `notes`, which
    /// also holds older notes that were pinned or found by searching.
    private var oldestPaged: String?
    private var loadingMore = false
    private var channel: RealtimeChannelV2?
    private var watchTask: Task<Void, Never>?
    private var changeChannel: RealtimeChannelV2?
    private var changeTask: Task<Void, Never>?
    private var userId: String?

    private var client: SupabaseClient { SupabaseManager.client }

    var pinned: [Note] { notes.filter(\.pinned) }

    func start(userId: String?) async {
        guard self.userId != userId else { return }
        stop()
        self.userId = userId
        hasLoadedOnce = false
        oldestPaged = nil
        hasMore = false
        error = nil
        notes = []
        guard userId != nil else {
            loading = false
            return
        }
        await load()
        await subscribe()
    }

    func stop() {
        watchTask?.cancel()
        watchTask = nil
        changeTask?.cancel()
        changeTask = nil
        let ch = channel
        let changes = changeChannel
        channel = nil
        changeChannel = nil
        Task {
            await ch?.leave()
            await changes?.leave()
        }
    }

    func load() async {
        guard let userId else { return }
        if !hasLoadedOnce { loading = true }
        defer {
            loading = false
            hasLoadedOnce = true
        }
        do {
            let rows: [Note] = try await client
                .from("notes")
                .select("*")
                .eq("user_id", value: userId)
                .newestFirst()
                .limit(Self.pageSize)
                .execute().value
            notes = rows
            oldestPaged = rows.last?.createdAt
            hasMore = rows.count == Self.pageSize
        } catch {
            self.error = friendlyMessage(error)
            return
        }
        // Pinned notes sit at the top whatever their age.
        if hasMore, let older: [Note] = try? await client
            .from("notes")
            .select("*")
            .eq("user_id", value: userId)
            .eq("pinned", value: true)
            .newestFirst()
            .limit(100)
            .execute().value {
            merge(older)
        }
    }

    /// Adds notes fetched outside the paged history, keeping newest first.
    private func merge(_ rows: [Note]) {
        let known = Set(notes.map(\.id))
        let new = rows.filter { !known.contains($0.id) }
        guard !new.isEmpty else { return }
        notes = (notes + new).sorted { ($0.createdAt ?? "") > ($1.createdAt ?? "") }
    }

    /// Looks through every note, not just the ones loaded so far. Matches join
    /// `notes`, so the screen only has to filter that.
    func search(_ query: String) async {
        guard let userId, hasMore else { return }
        let pattern = query
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "%", with: "\\%")
            .replacingOccurrences(of: "_", with: "\\_")
        guard let rows: [Note] = try? await client
            .from("notes")
            .select("*")
            .eq("user_id", value: userId)
            .ilike("content", pattern: "%\(pattern)%")
            .newestFirst()
            .limit(100)
            .execute().value, !Task.isCancelled, self.userId == userId else { return }
        merge(rows)
    }

    func loadMore() async {
        guard let userId, hasMore, !loadingMore, let oldest = oldestPaged else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let rows: [Note] = try await client
                .from("notes")
                .select("*")
                .eq("user_id", value: userId)
                .lt("created_at", value: oldest)
                .newestFirst()
                .limit(Self.pageSize)
                .execute().value
            merge(rows)
            oldestPaged = rows.last?.createdAt ?? oldest
            hasMore = rows.count == Self.pageSize
        } catch {
            self.error = friendlyMessage(error)
        }
    }

    /// False when it couldn't be saved, so the writing box can keep the text.
    @discardableResult
    func send(content: String, attachment: OutgoingAttachment? = nil) async -> Bool {
        guard let userId else { return false }
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        // Matches the `notes_not_empty` check constraint.
        guard !trimmed.isEmpty || attachment != nil else { return false }
        error = nil
        do {
            let payload = NewNote(
                userId: userId,
                content: trimmed,
                attachmentUrl: attachment?.url,
                attachmentType: attachment?.type,
                attachmentKey: attachment?.key
            )
            let inserted: [Note] = try await client
                .from("notes").insert(payload).select("*").execute().value
            if let note = inserted.first, !notes.contains(where: { $0.id == note.id }) {
                notes.insert(note, at: 0)
            }
            return true
        } catch {
            self.error = friendlyMessage(error)
            return false
        }
    }

    /// Nil once saved, otherwise what went wrong.
    func edit(_ note: Note, content: String) async -> String? {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || note.attachmentUrl != nil else { return "A note can't be empty." }
        let stamp = ISO8601DateFormatter().string(from: Date())
        do {
            try await client.from("notes")
                .update(NoteEdit(content: trimmed, editedAt: stamp))
                .eq("id", value: note.id)
                .execute()
            if let idx = notes.firstIndex(where: { $0.id == note.id }) {
                notes[idx].content = trimmed
                notes[idx].editedAt = stamp
            }
            return nil
        } catch {
            return friendlyMessage(error)
        }
    }

    func togglePin(_ note: Note) async {
        let next = !note.pinned
        // Optimistic: pinning should feel instant.
        if let idx = notes.firstIndex(where: { $0.id == note.id }) {
            notes[idx].pinned = next
        }
        do {
            try await client.from("notes")
                .update(NotePin(pinned: next))
                .eq("id", value: note.id)
                .execute()
        } catch {
            if let idx = notes.firstIndex(where: { $0.id == note.id }) {
                notes[idx].pinned = !next
            }
            self.error = friendlyMessage(error)
        }
    }

    func delete(_ note: Note) async {
        let previous = notes
        notes.removeAll { $0.id == note.id }
        do {
            try await client.from("notes").delete().eq("id", value: note.id).execute()
        } catch {
            notes = previous
            self.error = friendlyMessage(error)
        }
    }

    private func subscribe() async {
        guard let userId else { return }
        let (channel, stream) = await RealtimeService.observeInserts(
            table: "notes",
            filter: "user_id=eq.\(userId)",
            as: Note.self
        )
        self.channel = channel
        watchTask = Task { [weak self] in
            for await note in stream {
                await MainActor.run {
                    guard let self, !self.notes.contains(where: { $0.id == note.id }) else { return }
                    self.notes.insert(note, at: 0)
                }
            }
        }

        // Inserts alone are not enough: deleting, editing or pinning a note on
        // the desktop produced no event here, so the phone kept showing notes
        // that no longer existed. Any change triggers a reconcile against the
        // server.
        let (anyChannel, anyStream) = await RealtimeService.observeChanges(
            table: "notes",
            filter: "user_id=eq.\(userId)"
        )
        changeChannel = anyChannel
        changeTask = Task { [weak self] in
            for await _ in anyStream {
                await self?.reconcile()
            }
        }
    }

    /// Re-read the newest page and bring local state in line with it.
    ///
    /// Deletions are only applied within the window the fetch actually covers —
    /// an older note that simply falls outside the page must not be mistaken
    /// for one that was deleted.
    private func reconcile() async {
        guard let userId else { return }
        do {
            let rows: [Note] = try await client
                .from("notes")
                .select("*")
                .eq("user_id", value: userId)
                .newestFirst()
                .limit(Self.pageSize)
                .execute().value

            let serverIds = Set(rows.map(\.id))
            let windowFloor = rows.count == Self.pageSize ? rows.last?.createdAt : nil

            var merged = notes.filter { note in
                if serverIds.contains(note.id) { return true }
                // Outside the fetched window — keep it, we cannot tell.
                if let floor = windowFloor, let created = note.createdAt, created < floor {
                    return true
                }
                return false
            }

            // Apply server values for rows we still hold, and add anything new.
            for row in rows {
                if let idx = merged.firstIndex(where: { $0.id == row.id }) {
                    merged[idx] = row
                } else {
                    merged.append(row)
                }
            }
            merged.sort { ($0.createdAt ?? "") > ($1.createdAt ?? "") }
            notes = merged
        } catch {
            // A failed reconcile should not surface as a user-facing error;
            // the next change (or a manual refresh) will try again.
        }
    }

    private func friendlyMessage(_ error: Error) -> String {
        let text = error.localizedDescription
        if text.localizedCaseInsensitiveContains("notes") && text.localizedCaseInsensitiveContains("exist") {
            return "Notes isn't set up on this account yet."
        }
        return text
    }
}
