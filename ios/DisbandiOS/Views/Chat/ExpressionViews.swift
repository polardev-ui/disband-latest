import SwiftUI
import UIKit

// MARK: - Custom emoji in message text

/**
 Message text with custom emoji (`<:name:id>`) drawn inline, as on the web.

 `Text` can't show pictures inside an `AttributedString`, so the message is
 split at each emoji: the text runs go through the normal markdown renderer
 and the emoji are `Text(Image)` pieces joined between them. Until an emoji's
 picture has loaded (or if it's gone) its `:name:` shows instead.
 */
enum CustomEmojiText {
    static let token = try! NSRegularExpression(pattern: #"<a?:([a-zA-Z0-9_]{2,32}):(\d+)>"#)

    /// A message of only custom emoji (up to three) shows them large.
    static func jumboSize(for content: String) -> CGFloat? {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        let range = NSRange(location: 0, length: (trimmed as NSString).length)
        let count = token.numberOfMatches(in: trimmed, range: range)
        guard count > 0, count <= 3 else { return nil }
        let rest = token.stringByReplacingMatches(in: trimmed, range: range, withTemplate: "")
        return rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 48 : nil
    }

    @MainActor
    static func text(_ content: String, store: ExpressionStore, font: UIFont,
                     render: (String) -> AttributedString) -> Text {
        let full = NSRange(location: 0, length: (content as NSString).length)
        guard content.contains("<:") || content.contains("<a:"),
              token.firstMatch(in: content, range: full) != nil
        else { return Text(render(content)) }

        var result = Text("")
        var buffer = ""
        let height = (font.lineHeight * 1.15).rounded()
        for (i, part) in ExpressionStore.splitCode(content).enumerated() {
            if i % 2 == 1 { buffer += part; continue }
            let ns = part as NSString
            var last = 0
            for m in token.matches(in: part, range: NSRange(location: 0, length: ns.length)) {
                buffer += ns.substring(with: NSRange(location: last, length: m.range.location - last))
                last = m.range.location + m.range.length
                let name = ns.substring(with: m.range(at: 1))
                let id = ns.substring(with: m.range(at: 2))
                if let emoji = store.emoji(id: id), let image = store.image(for: emoji) {
                    if !buffer.isEmpty { result = result + Text(render(buffer)); buffer = "" }
                    result = result + Text(Image(uiImage: scaled(image, key: emoji.key, height: height))
                        .renderingMode(.original))
                        .baselineOffset(font.descender)
                } else {
                    buffer += ":\(name):"
                }
            }
            buffer += ns.substring(from: last)
        }
        if !buffer.isEmpty { result = result + Text(render(buffer)) }
        return result
    }

    private static var scaledCache: [String: UIImage] = [:]

    /// `Text(Image)` draws at the picture's own size, so it's drawn to the line height first.
    @MainActor
    private static func scaled(_ image: UIImage, key: String, height: CGFloat) -> UIImage {
        let cacheKey = "\(key)@\(height)"
        if let hit = scaledCache[cacheKey] { return hit }
        let source = image.images?.first ?? image
        let ratio = source.size.height > 0 ? source.size.width / source.size.height : 1
        let size = CGSize(width: min(height * ratio, height * 3), height: height)
        let out = UIGraphicsImageRenderer(size: size).image { _ in
            source.draw(in: CGRect(origin: .zero, size: size))
        }
        scaledCache[cacheKey] = out
        return out
    }
}

// MARK: - A sticker in chat

/// A sticker sent in chat: 160pt with no frame, like the web. GIF, APNG and
/// animated WebP stickers animate. One that can't be found shows its name.
struct StickerMessageView: View {
    let id: String
    let name: String?
    @ObservedObject private var store = ExpressionStore.shared

    var body: some View {
        Group {
            if let sticker = store.sticker(id: id) {
                StickerImage(url: sticker.url)
                    .accessibilityLabel("\(sticker.name) sticker")
            } else if store.isStickerMissing(id) {
                VStack(spacing: 6) {
                    Image(systemName: "face.smiling")
                        .font(.system(size: 30))
                        .foregroundStyle(Brand.textMuted)
                    Text(name ?? "Sticker")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Brand.textSecondary)
                    Text("This sticker isn't available.")
                        .font(.system(size: 12))
                        .foregroundStyle(Brand.textMuted)
                        .multilineTextAlignment(.center)
                }
                .padding(10)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Brand.textMuted.opacity(0.4),
                                                                          style: StrokeStyle(lineWidth: 2, dash: [6, 4])))
            } else {
                Color.clear
            }
        }
        .frame(width: 160, height: 160)
    }
}

/**
 A sticker's picture, played frame by frame at its own rate (60 fps for the
 built-in packs). Each frame is decoded as it's due, so only the file is
 held in memory, not every decoded frame: decoding all 150 frames of a 320px
 sticker up front costs about 60 MB.
 */
struct StickerImage: UIViewRepresentable {
    let url: String
    /// Told once its first frame is up, for a caller showing a still until then.
    var onPlay: (() -> Void)? = nil

    func makeUIView(context: Context) -> StickerPlayerView { StickerPlayerView(frame: .zero) }
    func updateUIView(_ view: StickerPlayerView, context: Context) {
        view.onPlay = onPlay
        view.load(url)
    }
}

final class StickerPlayerView: UIImageView {
    /// The files themselves (about 1 MB each), shared by every sticker on screen.
    private static let files = NSCache<NSString, NSData>()
    /// Files the website doesn't have, so they aren't asked for again this session.
    private static var missing = Set<String>()
    var onPlay: (() -> Void)?
    private var url: String?
    /// Bumped whenever a load starts, so a late download for an old url is dropped.
    private var generation = 0

    private var source: CGImageSource?
    private var delays: [CFTimeInterval] = []
    private var frameIndex = 0
    private var nextFrameAt: CFTimeInterval = 0
    private var link: CADisplayLink?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentMode = .scaleAspectFit
        isUserInteractionEnabled = false
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        setContentHuggingPriority(.defaultLow, for: .horizontal)
        setContentHuggingPriority(.defaultLow, for: .vertical)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: UIView.noIntrinsicMetric) }

    func load(_ newURL: String) {
        guard newURL != url else { return }
        url = newURL
        generation += 1
        stop()
        source = nil
        image = nil
        guard let parsed = URL(string: newURL), !Self.missing.contains(newURL) else { return }
        if let data = Self.files.object(forKey: newURL as NSString) {
            prepare(data as Data)
            return
        }
        let gen = generation
        Task { [weak self] in
            var req = URLRequest(url: parsed)
            req.cachePolicy = .returnCacheDataElseLoad
            guard let (data, response) = try? await URLSession.shared.data(for: req) else { return }
            if (response as? HTTPURLResponse)?.statusCode == 404 {
                // A kept 404 would still answer after the file exists.
                URLCache.shared.removeCachedResponse(for: req)
                await MainActor.run { _ = Self.missing.insert(newURL) }
                return
            }
            Self.files.setObject(data as NSData, forKey: newURL as NSString, cost: data.count)
            await MainActor.run { [weak self] in
                guard let self, self.generation == gen else { return }
                self.prepare(data)
            }
        }
    }

    // Plays only while on screen; a sticker scrolled away stops decoding.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { start() }
    }

    private func prepare(_ data: Data) {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return }
        let count = CGImageSourceGetCount(src)
        guard count > 1 else {
            image = UIImage(data: data)
            return
        }
        source = src
        delays = (0..<count).map { Self.delay(src, $0) }
        frameIndex = 0
        showFrame()
        start()
    }

    private func start() {
        guard link == nil, window != nil, source != nil, !delays.isEmpty else { return }
        let link = CADisplayLink(target: WeakTarget(self), selector: #selector(WeakTarget.tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        self.link = link
        nextFrameAt = CACurrentMediaTime() + delays[frameIndex]
    }

    private func stop() {
        link?.invalidate()
        link = nil
    }

    fileprivate func tick(_ link: CADisplayLink) {
        guard !delays.isEmpty else { return }
        let now = link.targetTimestamp
        guard now >= nextFrameAt else { return }
        // Step to the frame that's due, skipping any we fell behind on.
        repeat {
            frameIndex = (frameIndex + 1) % delays.count
            nextFrameAt += delays[frameIndex]
        } while nextFrameAt <= now
        showFrame()
    }

    /// Frames are decoded away from the main thread, so a chat full of
    /// stickers still scrolls; a frame that isn't ready in time is skipped.
    private static let decoder = DispatchQueue(label: "dev.disband.stickers", qos: .userInitiated)
    private var decoding = false

    private func showFrame() {
        guard !decoding, let source else { return }
        decoding = true
        let (index, gen) = (frameIndex, generation)
        Self.decoder.async { [weak self] in
            let frame = CGImageSourceCreateImageAtIndex(
                source, index, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
            DispatchQueue.main.async {
                guard let self else { return }
                self.decoding = false
                if let frame, self.generation == gen {
                    self.image = UIImage(cgImage: frame)
                    self.onPlay?()
                    self.onPlay = nil
                }
            }
        }
    }

    private static func delay(_ source: CGImageSource, _ index: Int) -> CFTimeInterval {
        let props = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
        let dict = (props?[kCGImagePropertyWebPDictionary] ?? props?[kCGImagePropertyGIFDictionary]
            ?? props?[kCGImagePropertyPNGDictionary]) as? [CFString: Any]
        let d = dict?[kCGImagePropertyWebPUnclampedDelayTime] as? Double
            ?? dict?[kCGImagePropertyGIFUnclampedDelayTime] as? Double
            ?? dict?[kCGImagePropertyAPNGUnclampedDelayTime] as? Double
            ?? dict?[kCGImagePropertyWebPDelayTime] as? Double
            ?? dict?[kCGImagePropertyGIFDelayTime] as? Double
            ?? dict?[kCGImagePropertyAPNGDelayTime] as? Double
            ?? 0.1
        return d < 0.011 ? 0.1 : d
    }

    /// A display link holds its target strongly; this keeps it from holding the view.
    private final class WeakTarget: NSObject {
        weak var view: StickerPlayerView?
        init(_ view: StickerPlayerView) { self.view = view }
        @objc func tick(_ link: CADisplayLink) {
            guard let view else { link.invalidate(); return }
            view.tick(link)
        }
    }
}

// MARK: - Picker

/**
 Stickers and custom emoji from every space you're in, like the web's sticker
 and emoji pickers. A sticker sends straight away; an emoji goes into the
 message as `:name:` (sent as `<:name:id>`, so it shows in any chat).
 */
struct ExpressionPickerSheet: View {
    enum Tab: String, CaseIterable { case stickers = "Stickers", emoji = "Emoji" }

    var onSticker: (ExpressionStore.SpaceSticker) -> Void
    var onEmoji: (String) -> Void
    @State var tab: Tab = .stickers
    @State private var query = ""
    @ObservedObject private var store = ExpressionStore.shared
    @Environment(\.dismiss) private var dismiss

    private let stickerColumns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)
    private let emojiColumns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Segments(selection: $tab, options: Tab.allCases.map { ($0, $0.rawValue) })
                .padding(.horizontal, 16)
                .padding(.vertical, 8)

                ScrollView {
                    // Lazy, so a long list only draws what's on screen.
                    LazyVStack(alignment: .leading, spacing: 14, pinnedViews: [.sectionHeaders]) {
                        if tab == .stickers { stickerSections } else { emojiSections }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
            }
            .background(Brand.background)
            .navigationTitle(tab.rawValue)
            .navigationBarTitleDisplayMode(.inline)
            .searchBar($query, prompt: tab == .stickers ? "Find the perfect sticker" : "Find the perfect emoji")
            .toolbar {
                BarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
            }
            .task { await store.loadMySpaces() }
            .task { await store.loadStickerPrefs() }
        }
        .sheetDetents([.medium, .large])
    }

    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }

    /// Favourites and recents first, then each pack, as on the web.
    private var stickerGroups: [(id: String, title: String, symbol: String?, space: ExpressionStore.Space?, stickers: [ExpressionStore.SpaceSticker])] {
        let packs = store.stickerSpaces
        if !q.isEmpty {
            return packs.compactMap { pack in
                let hits = pack.stickers.filter { $0.name.lowercased().contains(q) || ($0.tags ?? "").lowercased().contains(q) }
                return hits.isEmpty ? nil : (pack.space.id, pack.space.name, nil, pack.space, hits)
            }
        }
        let byId = Dictionary(packs.flatMap(\.stickers).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let favourites = store.favourites.compactMap { byId[$0] }
        let recent = store.recent.compactMap { byId[$0] }
        var groups: [(id: String, title: String, symbol: String?, space: ExpressionStore.Space?, stickers: [ExpressionStore.SpaceSticker])] = []
        if !favourites.isEmpty { groups.append(("favourites", "Favourites", "star.fill", nil, favourites)) }
        if !recent.isEmpty { groups.append(("recent", "Recently used", "clock.fill", nil, recent)) }
        return groups + packs.map { ($0.space.id, $0.space.name, nil, $0.space, $0.stickers) }
    }

    @ViewBuilder private var stickerSections: some View {
        let groups = stickerGroups
        if groups.isEmpty {
            empty(q.isEmpty ? "No stickers yet. A space's owner can add them in its settings."
                            : "No stickers match “\(query)”.")
        }
        ForEach(groups, id: \.id) { group in
            Section {
                LazyVGrid(columns: stickerColumns, spacing: 8) {
                    ForEach(group.stickers) { sticker in stickerCell(sticker) }
                }
            } header: {
                if let space = group.space { header(space) } else { header(group.title, symbol: group.symbol ?? "star.fill") }
            }
        }
    }

    private func stickerCell(_ sticker: ExpressionStore.SpaceSticker) -> some View {
        let favourite = store.favourites.contains(sticker.id)
        return Button {
            Haptics.tap()
            store.recordUse(sticker.id)
            onSticker(sticker)
            dismiss()
        } label: {
            // The still first, then the sticker playing over it once its
            // first frame is decoded (web parity: the picker animates).
            // `StickerImage` only plays while the cell is on screen.
            RemoteImage(url: ExpressionStore.still(sticker), contentMode: .fit, placeholder: {
                Squircle().fill(Brand.elevated.opacity(0.5))
            }, maxPixelSize: 220, maxFrames: 1)
                .overlay {
                    if sticker.format == "image" { StickerImage(url: sticker.url) }
                }
                .frame(maxWidth: .infinity)
                .aspectRatio(1, contentMode: .fit)
                .padding(4)
                .overlay(alignment: .topTrailing) {
                    if favourite {
                        Image(systemName: "star.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(Color(red: 0.98, green: 0.75, blue: 0.2))
                            .padding(4)
                    }
                }
                // The picture itself takes no touches, so the whole square does.
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel(sticker.name)
        .holdMenu(sticker.name) {
            Button {
                store.toggleFavourite(sticker.id)
            } label: {
                Label(favourite ? "Remove from favourites" : "Add to favourites", systemImage: favourite ? "star.slash" : "star")
            }
        }
    }

    @ViewBuilder private var emojiSections: some View {
        let choices = store.choices.filter { q.isEmpty || $0.label.lowercased().contains(q) }
        let bySpace = Dictionary(grouping: choices, by: \.emoji.serverId)
        let spaces = store.spaces.filter { bySpace[$0.id] != nil }
        if spaces.isEmpty {
            empty(q.isEmpty ? "None of your spaces have custom emoji yet."
                            : "No emoji match “\(query)”.")
        }
        ForEach(spaces) { space in
            Section {
                LazyVGrid(columns: emojiColumns, spacing: 6) {
                    ForEach(bySpace[space.id] ?? []) { choice in
                        Button {
                            Haptics.tap()
                            onEmoji(":\(choice.label):")
                            dismiss()
                        } label: {
                            RemoteImage(url: choice.emoji.url, contentMode: .fit) { Color.clear }
                                .frame(width: 34, height: 34)
                                .frame(maxWidth: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressScaleStyle(scale: 0.9))
                        .accessibilityLabel(":\(choice.label):")
                    }
                }
            } header: { header(space) }
        }
    }

    private func header(_ space: ExpressionStore.Space) -> some View {
        HStack(spacing: 8) {
            RemoteImage(url: space.iconUrl, contentMode: .fill, placeholder: {
                Text(String(space.name.prefix(2)))
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Brand.textPrimary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Brand.elevated)
            }, maxPixelSize: 66, maxFrames: 30)
            .frame(width: 22, height: 22)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            Text(space.name)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Brand.textSecondary)
            Spacer()
        }
        .padding(.vertical, 6)
        .background(Brand.background)
    }

    private func header(_ title: String, symbol: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .frame(width: 22, height: 22)
            Text(title).font(.system(size: 14, weight: .semibold))
            Spacer()
        }
        .foregroundStyle(Brand.textSecondary)
        .padding(.vertical, 6)
        .background(Brand.background)
    }

    private func empty(_ message: String) -> some View {
        Text(message)
            .font(.system(size: 14))
            .foregroundStyle(Brand.textMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 40)
    }
}
