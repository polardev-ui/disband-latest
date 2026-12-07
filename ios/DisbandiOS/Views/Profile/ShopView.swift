import SwiftUI

/// An avatar decoration from the shop.
struct ShopDecoration: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let description: String?
    var priceCents: Int = 0
    var salePriceCents: Int?

    enum CodingKeys: String, CodingKey {
        case id, name, description
        case priceCents = "price_cents"
        case salePriceCents = "sale_price_cents"
    }

    /// What it costs today: the sale price while it's a real discount, as the
    /// server charges it (`effectivePriceCents`).
    var price: String {
        let cents = salePriceCents.flatMap { $0 > 0 && $0 < priceCents ? $0 : nil } ?? priceCents
        return (Double(cents) / 100).formatted(.currency(code: "USD"))
    }

    /// Without what happens when you hover: there's no hovering on a phone.
    var summary: String? { description?.components(separatedBy: " Hover").first }
}

extension Notification.Name {
    /// disband://shop opened the app, back from buying in the browser. The
    /// object is the item id, when the link has one.
    static let shopPurchaseReturned = Notification.Name("disband.shopPurchaseReturned")
    /// disband://purchased opened the app, back from paying for Aero or
    /// Catalysts. The object is the space's id for Catalysts.
    static let stripePurchaseReturned = Notification.Name("disband.stripePurchaseReturned")
}

/// The shop's avatar decorations: try any of them on your picture, put on or
/// take off the ones you own, and buy the rest on Stripe's checkout in the
/// browser (disband.dev/shop/purchased gives the item and opens the app again).
///
/// Buying shows only in the United States App Store. That's the one
/// storefront where Apple lets an app link out to its own checkout for
/// digital goods (guideline 3.1.1(a)); everywhere else it needs In-App
/// Purchase or an entitlement this app doesn't have.
struct ShopView: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @State private var buying = false
    @State private var items: [ShopDecoration] = []
    @State private var owned: Set<String> = []
    @State private var selected: String?
    @State private var filter = Filter.all
    @State private var loading = true
    @State private var loadError: String?
    @State private var saveError: String?
    @State private var saving = false

    private enum Filter { case all, owned }

    private var canBuy: Bool { CallKitAvailability.storefrontCountry == "USA" }
    private var worn: String? { app.profile?.equippedRingEffect.flatMap { $0.isEmpty ? nil : $0 } }
    private var shown: [ShopDecoration] { filter == .all ? items : items.filter { owned.contains($0.id) } }

    var body: some View {
        Group {
            if items.isEmpty {
                if loading {
                    StateView(kind: .loading)
                } else {
                    StateView(kind: .error, title: loadError ?? "Couldn't load the shop.") { await load() }
                }
            } else {
                VStack(spacing: 0) {
                    fittingRoom
                    Segments(selection: $filter, options: [(.all, "All"), (.owned, "Owned")])
                        .padding(.horizontal, 16)
                        .padding(.bottom, 10)
                    grid
                }
            }
        }
        .background(Brand.background)
        .navigationTitle("Shop")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        // Back from the browser: whatever was bought is on the account now.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await load() } }
        }
        .onReceive(NotificationCenter.default.publisher(for: .shopPurchaseReturned)) { note in
            if let item = note.object as? String, items.contains(where: { $0.id == item }) { selected = item }
            Task { await load() }
        }
    }

    // MARK: - Your picture, wearing the one you picked

    private var fittingRoom: some View {
        let item = items.first { $0.id == selected }
        return HStack(spacing: 12) {
            AvatarView(url: app.profile?.avatarUrl, name: app.profile?.name ?? "?", size: 84, decoration: selected)
                .frame(width: 150, height: 168)
            VStack(alignment: .leading, spacing: 6) {
                Text(item?.name ?? "Your decoration")
                    .font(.headline)
                    .foregroundStyle(Brand.textPrimary)
                if let summary = item?.summary {
                    Text(summary)
                        .font(.footnote)
                        .foregroundStyle(Brand.textSecondary)
                        .lineLimit(4)
                }
                if let saveError {
                    Text(saveError).font(.footnote).foregroundStyle(Brand.dnd)
                }
                action.padding(.top, 4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }

    @ViewBuilder private var action: some View {
        if let selected {
            if selected == worn {
                Button("Take off") { Task { await wear(nil) } }
                    .buttonStyle(AppButtonStyle(filled: false))
                    .disabled(saving)
            } else if owned.contains(selected) {
                Button("Put on") { Task { await wear(selected) } }
                    .buttonStyle(AppButtonStyle())
                    .disabled(saving)
            } else if canBuy, let item = items.first(where: { $0.id == selected }) {
                Button(buying ? "Opening checkout…" : "Buy for \(item.price)") { Task { await buy(item) } }
                    .buttonStyle(AppButtonStyle())
                    .disabled(buying)
            } else {
                Text("You don't own this one")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Brand.textMuted)
            }
        }
    }

    // MARK: - Every decoration

    private var grid: some View {
        ScrollView {
            if shown.isEmpty {
                Text("You don't own any decorations yet.")
                    .font(.subheadline)
                    .foregroundStyle(Brand.textMuted)
                    .padding(.top, 40)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 3), spacing: 10) {
                ForEach(shown) { cell($0) }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .refreshable { await load() }
    }

    private func cell(_ item: ShopDecoration) -> some View {
        let on = item.id == selected
        let state = item.id == worn ? "Wearing" : owned.contains(item.id) ? "Owned" : nil
        return Button {
            Haptics.select()
            saveError = nil
            selected = item.id
        } label: {
            VStack(spacing: 2) {
                AvatarView(url: app.profile?.avatarUrl, name: app.profile?.name ?? "?", size: 50, decoration: item.id)
                    .frame(height: 92)
                Text(item.name)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Brand.textPrimary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2, reservesSpace: true)
            }
            .padding(.horizontal, 6)
            .padding(.bottom, 8)
            .frame(maxWidth: .infinity)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(alignment: .topTrailing) {
                if state != nil {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 15))
                        .foregroundStyle(item.id == worn ? Brand.online : Brand.textMuted)
                        .padding(7)
                }
            }
            .overlay {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(on ? Brand.accent : .clear, lineWidth: 2)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([item.name, state].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }

    // MARK: - Loading and wearing

    private func load() async {
        guard let uid = app.currentUserId else { return }
        // The last list seen, straight away; the fresh one replaces it.
        if items.isEmpty, let saved = Self.savedItems() {
            items = saved
            if selected == nil { selected = worn ?? items.first?.id }
        }
        loading = items.isEmpty
        do {
            async let all = DatabaseService.shopDecorations()
            async let mine = DatabaseService.ownedShopItems(userId: uid)
            (items, owned) = try await (all, mine)
            Self.save(items)
            DecorationStore.prefetch(items.map(\.id))
            if selected == nil { selected = worn ?? items.first?.id }
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        loading = false
    }

    private static var savedFile: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("shop-decorations.json")
    }

    private static func savedItems() -> [ShopDecoration]? {
        guard let file = savedFile, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode([ShopDecoration].self, from: data)
    }

    private static func save(_ items: [ShopDecoration]) {
        guard let file = savedFile, let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: file, options: .atomic)
    }

    private func buy(_ item: ShopDecoration) async {
        guard !buying else { return }
        buying = true
        saveError = nil
        do {
            openURL(try await DatabaseService.shopCheckoutURL(itemId: item.id))
        } catch {
            saveError = error.localizedDescription
            // "You already own this": bought elsewhere since the shop loaded.
            await load()
        }
        buying = false
    }

    private func wear(_ item: String?) async {
        guard !saving, let uid = app.currentUserId else { return }
        saving = true
        saveError = nil
        do {
            try await DatabaseService.wearDecoration(item, userId: uid)
            await app.loadProfile()
            Haptics.success()
        } catch {
            saveError = "That didn't save. Please try again."
        }
        saving = false
    }
}
