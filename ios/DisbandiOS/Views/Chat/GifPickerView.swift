import SwiftUI

/// Giphy search grid. Tapping a GIF returns its URL to the caller to send.
struct GifPickerView: View {
    var onPick: (GiphyGif) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""
    /// Width over height of favourites measured while the picker is open.
    @State private var favouriteRatios: [String: Double] = [:]
    @State private var gifs: [GiphyGif] = []
    @State private var loading = false
    @State private var searchTask: Task<Void, Never>?
    @State private var tab: Tab = .browse
    @ObservedObject private var favorites = GifFavoritesService.shared

    private enum Tab: String, CaseIterable { case browse = "GIFs", favorites = "Favourites" }

    private let columns = [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(Brand.textMuted)
                    TextField("Search GIFs", text: $query)
                        .foregroundStyle(Brand.textPrimary)
                        .autocorrectionDisabled()
                        .onChange(of: query) { _, _ in debouncedSearch() }
                }
                .padding(12)
                .background(Brand.surface, in: .rect(cornerRadius: 12))
                .padding(.horizontal)
                .padding(.top)
                .opacity(tab == .browse ? 1 : 0.4)
                .disabled(tab == .favorites)

                Segments(selection: $tab, options: Tab.allCases.map { ($0, $0.rawValue) })
                .padding()

                if tab == .favorites {
                    favoritesGrid
                } else if loading && gifs.isEmpty {
                    StateView(kind: .loading)
                } else if gifs.isEmpty {
                    StateView(kind: .empty, title: "No GIFs", systemImage: "photo.on.rectangle")
                } else {
                    ScrollView {
                        // Two columns, each GIF in its own shape (web parity:
                        // the desktop picker is a masonry). Every tile used to
                        // be cropped to the same 120pt-tall box.
                        HStack(alignment: .top, spacing: 8) {
                            ForEach(Array(Self.masonry(gifs).enumerated()), id: \.offset) { _, column in
                                LazyVStack(spacing: 8) {
                                    ForEach(column) { gif in gifTile(gif) }
                                }
                            }
                        }
                        .padding(.horizontal)
                    }
                }
            }
            .background(Brand.background)
            .navigationTitle("GIFs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) { CloseButton(label: "Cancel") { dismiss() } }
            }
        }
        .task { await search() }
        .task { await favorites.refresh() }
    }

    /// Deals the GIFs into two columns, each to the shorter one so far.
    static func masonry(_ gifs: [GiphyGif]) -> [[GiphyGif]] {
        var columns: [[GiphyGif]] = [[], []]
        var heights: [Double] = [0, 0]
        for gif in gifs where gif.thumbUrl != nil {
            let i = heights[0] <= heights[1] ? 0 : 1
            columns[i].append(gif)
            heights[i] += gif.aspect
        }
        return columns
    }

    @ViewBuilder private func gifTile(_ gif: GiphyGif) -> some View {
        if let thumb = gif.thumbUrl {
            Button { onPick(gif); dismiss() } label: {
                Color.clear
                    .aspectRatio(1 / gif.aspect, contentMode: .fit)
                    .frame(maxWidth: .infinity)
                    .overlay {
                        RemoteImage(url: thumb, contentMode: .fill) {
                            Rectangle().fill(Brand.elevated)
                        }
                    }
                    .clipped()
                    .clipShape(.rect(cornerRadius: 8))
            }
            .holdMenu {
                if let full = gif.fullUrl {
                    let starred = favorites.isFavorite(full)
                    Button {
                        Task { await favorites.toggle(full) }
                    } label: {
                        Label(starred ? "Remove from Favourites" : "Add to Favourites",
                              systemImage: starred ? "star.slash" : "star")
                    }
                }
            }
        }
    }

    /// Height over width for a favourite, once its picture has been seen.
    private func favouriteAspect(_ url: String) -> Double {
        let ratio = favouriteRatios[url] ?? MediaSize.shared.aspect(for: url)
        guard let ratio, ratio > 0 else { return 1 }
        return min(2.5, max(0.4, 1 / ratio))
    }

    private var favouriteColumns: [[GifFavoritesService.Favorite]] {
        var columns: [[GifFavoritesService.Favorite]] = [[], []]
        var heights: [Double] = [0, 0]
        for fav in favorites.favorites {
            let i = heights[0] <= heights[1] ? 0 : 1
            columns[i].append(fav)
            heights[i] += favouriteAspect(fav.url)
        }
        return columns
    }

    private func favouriteTile(_ fav: GifFavoritesService.Favorite) -> some View {
        Button {
            onPick(GiphyGif(id: fav.stableId, url: fav.url, preview: nil, images: nil))
            dismiss()
        } label: {
            Color.clear
                .aspectRatio(1 / favouriteAspect(fav.url), contentMode: .fit)
                .frame(maxWidth: .infinity)
                .overlay {
                    RemoteImage(url: fav.url, contentMode: .fill, placeholder: {
                        Rectangle().fill(Brand.elevated)
                    }, onLoad: { image in
                        guard image.size.height > 0 else { return }
                        let ratio = Double(image.size.width / image.size.height)
                        if favouriteRatios[fav.url] != ratio { favouriteRatios[fav.url] = ratio }
                    })
                }
                .clipped()
                .clipShape(.rect(cornerRadius: 8))
        }
        .holdMenu {
            Button(role: .destructive) {
                Task { await favorites.toggle(fav.url) }
            } label: { Label("Remove from Favourites", systemImage: "star.slash") }
        }
    }

    /// Starred GIFs, newest first. Long-press one to unstar it.
    @ViewBuilder private var favoritesGrid: some View {
        if !favorites.loaded {
            StateView(kind: .loading)
        } else if favorites.favorites.isEmpty {
            StateView(kind: .empty, title: "No favourites yet", systemImage: "star")
        } else {
            ScrollView {
                // The same two-column masonry as search results. Favourites
                // carry no size, so each GIF is measured the first time it
                // loads (and remembered on the phone); until then it's square.
                HStack(alignment: .top, spacing: 8) {
                    ForEach(Array(favouriteColumns.enumerated()), id: \.offset) { _, column in
                        LazyVStack(spacing: 8) {
                            ForEach(column, id: \.stableId) { fav in favouriteTile(fav) }
                        }
                    }
                }
                .padding(.horizontal)
            }
        }
    }

    private func debouncedSearch() {
        searchTask?.cancel()
        searchTask = Task {
            try? await Task.sleep(nanoseconds: 350_000_000)
            if !Task.isCancelled { await search() }
        }
    }

    private func search() async {
        loading = true
        gifs = (try? await MediaService.searchGifs(query)) ?? []
        loading = false
    }
}
