import Foundation
import Security
import Supabase

/// Session storage backed by the iOS Keychain.
///
/// Only when the Keychain refuses with OSStatus `-34018`
/// (`errSecMissingEntitlement`) — a build that can't have a keychain at all,
/// such as an unsigned local build — does this fall back to a backup-excluded,
/// file-protected file in Application Support. Any other Keychain error (the
/// device being locked, for one) is passed on, never answered with a
/// downgrade. A session left in the file by an earlier launch is moved into
/// the Keychain once the Keychain works, and `remove(key:)` always wipes the
/// file.
final class ResilientAuthStorage: AuthLocalStorage, @unchecked Sendable {
    /// True once the Keychain has refused for want of an entitlement and the
    /// file fallback is in use. Read by diagnostics; not used to make
    /// decisions about auth itself.
    private(set) var usingFallback = false

    private let keychain = KeychainLocalStorage()
    private let lock = NSLock()
    private let directory: URL?

    init() {
        directory = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first?
            .appendingPathComponent("DisbandAuth", isDirectory: true)
    }

    func store(key: String, value: Data) throws {
        lock.lock()
        defer { lock.unlock() }

        if !usingFallback {
            do {
                try keychain.store(key: key, value: value)
                wipeFallbackFile(for: key)
                return
            } catch {
                guard Self.isMissingEntitlement(error) else { throw error }
                fallBack(because: error, while: "storing")
            }
        }
        try writeFile(key: key, value: value)
    }

    func retrieve(key: String) throws -> Data? {
        lock.lock()
        defer { lock.unlock() }

        if !usingFallback {
            do {
                if let data = try keychain.retrieve(key: key) { return data }
            } catch {
                guard Self.isMissingEntitlement(error) else { throw error }
                fallBack(because: error, while: "reading")
                return try readFile(key: key)
            }
            // The Keychain works and has nothing: move over a session an
            // earlier launch wrote to the file, so nobody is signed out.
            guard let legacy = try readFile(key: key) else { return nil }
            if (try? keychain.store(key: key, value: legacy)) != nil {
                wipeFallbackFile(for: key)
            }
            return legacy
        }
        return try readFile(key: key)
    }

    func remove(key: String) throws {
        lock.lock()
        defer { lock.unlock() }

        try? keychain.remove(key: key)
        // Always wipe any fallback file on delete/logout (including legacy files).
        wipeFallbackFile(for: key)
    }

    // MARK: - File backend

    private static func isMissingEntitlement(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.code == Int(errSecMissingEntitlement) { return true }
        return String(describing: error).contains("-34018")
    }

    private func fallBack(because error: Error, while action: String) {
        usingFallback = true
        print("""
        Auth storage: the Keychain rejected \(action) (\(error)). \
        Falling back to Application Support so the session still persists. \
        This usually means the build is missing its application-identifier \
        entitlement.
        """)
    }

    private func writeFile(key: String, value: Data) throws {
        guard let directory, let url = fileURL(for: key) else {
            throw CocoaError(.fileNoSuchFile)
        }
        let fm = FileManager.default
        if !fm.fileExists(atPath: directory.path) {
            try fm.createDirectory(at: directory, withIntermediateDirectories: true,
                                   attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        }
        try value.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])

        // A session token has no business in iCloud or an iTunes backup.
        var mutableURL = url
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try? mutableURL.setResourceValues(resourceValues)
    }

    private func readFile(key: String) throws -> Data? {
        guard let url = fileURL(for: key), FileManager.default.fileExists(atPath: url.path) else {
            return nil
        }
        return try Data(contentsOf: url)
    }

    private func fileURL(for key: String) -> URL? {
        guard let directory else { return nil }
        // Keys are library-controlled ("supabase.auth.token"), but a path
        // separator in one would escape the directory, so encode defensively.
        let safe = key.replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "..", with: "_")
        return directory.appendingPathComponent(safe)
    }

    private func wipeFallbackFile(for key: String) {
        guard let url = fileURL(for: key) else { return }
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else { return }
        if let attrs = try? fm.attributesOfItem(atPath: url.path),
           let size = attrs[.size] as? Int, size > 0,
           let handle = try? FileHandle(forWritingTo: url) {
            try? handle.write(contentsOf: Data(repeating: 0, count: size))
            try? handle.synchronize()
            try? handle.close()
        }
        try? fm.removeItem(at: url)
    }
}
