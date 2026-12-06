import SwiftUI

/*
 The app's own forms, in place of the system `Form` and inset `List`, which iOS
 draws with full-pill rows, glass switches and glass back buttons.

 `AppForm` and `AppSection` read like the system ones: each view in a section
 is a row, with a hairline between them. A pushed page also needs
 `appBackButton()`.
*/

struct AppForm<Content: View>: View {
    var spacing: CGFloat = 22
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: spacing) { content() }
                .toggleStyle(AppToggleStyle())
                .textFieldStyle(RowFieldStyle())
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 36)
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .background(Brand.background)
        .toolbarBackground(Brand.background, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
    }
}

/// A card of rows, with words above and below it.
struct AppSection<Rows: View, Header: View, Footer: View>: View {
    @ViewBuilder let rows: () -> Rows
    @ViewBuilder let header: () -> Header
    @ViewBuilder let footer: () -> Footer

    init(@ViewBuilder rows: @escaping () -> Rows,
         @ViewBuilder header: @escaping () -> Header,
         @ViewBuilder footer: @escaping () -> Footer) {
        self.rows = rows
        self.header = header
        self.footer = footer
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header()
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Brand.textSecondary)
                .padding(.horizontal, 4)
                .accessibilityAddTraits(.isHeader)
            // Set out here: on the rows themselves it never reaches their buttons.
            _VariadicView.Tree(CardRows()) { rows() }
                .buttonStyle(RowButtonStyle())
            footer()
                .font(.system(size: 13))
                .foregroundStyle(Brand.textMuted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension AppSection where Header == EmptyView, Footer == EmptyView {
    init(@ViewBuilder rows: @escaping () -> Rows) {
        self.init(rows: rows, header: { EmptyView() }, footer: { EmptyView() })
    }
}

extension AppSection where Footer == EmptyView {
    init(@ViewBuilder rows: @escaping () -> Rows, @ViewBuilder header: @escaping () -> Header) {
        self.init(rows: rows, header: header, footer: { EmptyView() })
    }
}

extension AppSection where Header == EmptyView {
    init(@ViewBuilder rows: @escaping () -> Rows, @ViewBuilder footer: @escaping () -> Footer) {
        self.init(rows: rows, header: { EmptyView() }, footer: footer)
    }
}

extension AppSection where Header == Text, Footer == EmptyView {
    init(_ title: String, @ViewBuilder rows: @escaping () -> Rows) {
        self.init(rows: rows, header: { Text(title) }, footer: { EmptyView() })
    }
}

extension AppSection where Header == Text, Footer == Text {
    init(_ title: String, footer: String, @ViewBuilder rows: @escaping () -> Rows) {
        self.init(rows: rows, header: { Text(title) }, footer: { Text(footer) })
    }
}

/// Lays a section's views out as rows of one card. Nothing is drawn when there
/// are none.
private struct CardRows: _VariadicView.MultiViewRoot {
    @ViewBuilder func body(children: _VariadicView.Children) -> some View {
        if let last = children.last?.id {
            // Lazy, so a section can hold a long list.
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(children) { child in
                    child
                        .padding(child[RowInsets.self] ?? EdgeInsets(top: 11, leading: 14, bottom: 11, trailing: 14))
                        .frame(maxWidth: .infinity, minHeight: child[RowInsets.self] == nil ? 52 : nil, alignment: .leading)
                    if child.id != last {
                        Rectangle().fill(Brand.divider).frame(height: 1).padding(.leading, 14)
                    }
                }
            }
            .foregroundStyle(Brand.textPrimary)
            .background(Brand.surface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.06)).allowsHitTesting(false))
        }
    }
}

private struct RowInsets: _ViewTraitKey {
    static let defaultValue: EdgeInsets? = nil
}

extension View {
    /// Replaces the padding around one row of an `AppSection`.
    func rowInsets(_ insets: EdgeInsets) -> some View { _trait(RowInsets.self, insets) }
}

/// A whole row as a button: in the accent colour unless its label says
/// otherwise, red when it can't be undone.
struct RowButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .medium))
            .foregroundStyle(configuration.role == .destructive ? Brand.dnd : Brand.accentText)
            .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
            // The row's padding sits outside the button; reach over it.
            .background {
                Color.white.opacity(configuration.isPressed ? 0.06 : 0)
                    .padding(.horizontal, -14)
                    .padding(.vertical, -11)
            }
            .contentShape(Rectangle().inset(by: -11))
            .opacity(isEnabled ? 1 : 0.45)
    }
}

/// A small icon at the end of a row: take this one away, edit it.
struct RowIconButton: View {
    let symbol: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Brand.textMuted)
                .frame(width: 32, height: 32)
                .background(Brand.elevated, in: Squircle())
                .contentShape(Rectangle().inset(by: -6))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// A row that opens another page.
struct RowLink<Destination: View, Label: View>: View {
    @ViewBuilder let destination: () -> Destination
    @ViewBuilder let label: () -> Label

    var body: some View {
        NavigationLink(destination: destination) {
            HStack(spacing: 10) {
                label()
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Brand.textMuted.opacity(0.7))
            }
        }
        .buttonStyle(RowButtonStyle())
    }
}

/// Lets a tap anywhere on the row start typing, not only on the words.
private struct RowFieldStyle: TextFieldStyle {
    @MainActor func _body(configuration: TextField<Self._Label>) -> some View {
        RowField(field: configuration)
    }
}

private struct RowField<Field: View>: View {
    let field: Field
    @FocusState private var focused: Bool

    var body: some View {
        field
            .font(.system(size: 16))
            .foregroundStyle(Brand.textPrimary)
            .focused($focused)
            .background {
                Color.clear
                    .contentShape(Rectangle())
                    .padding(-11)
                    .onTapGesture { focused = true }
            }
    }
}

/// Words in the app's quiet "nothing here yet" style, for a page with no rows.
struct FormEmptyState: View {
    let symbol: String
    let title: String
    var message: String?

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(Brand.accentText)
                .frame(width: 52, height: 52)
                .background(Brand.accent.opacity(0.14), in: Squircle())
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Brand.textPrimary)
            if let message {
                Text(message)
                    .font(.system(size: 14))
                    .foregroundStyle(Brand.textMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
    }
}

/// A problem, in red, under whatever caused it.
struct FormError: View {
    let text: String?

    var body: some View {
        if let text {
            Label(text, systemImage: "exclamationmark.circle.fill")
                .font(.system(size: 14))
                .foregroundStyle(Brand.dnd)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 4)
        }
    }
}

extension View {
    /// A row of a plain `List` that draws its own card, for the few pages that
    /// need a list's dragging or very long contents.
    func looseRow() -> some View {
        listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

// MARK: - Bar buttons

/// The cross that closes a sheet without keeping anything.
struct CloseButton: View {
    var label = "Close"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            BarIcon(symbol: "xmark", filled: false)
        }
        .accessibilityLabel(label)
    }
}

/// The tick that saves, sends or creates, with a spinner while it works.
struct ConfirmButton: View {
    /// What it does, for VoiceOver.
    let label: String
    var symbol = "checkmark"
    var busy = false
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    init(_ label: String, symbol: String = "checkmark", busy: Bool = false, action: @escaping () -> Void) {
        self.label = label
        self.symbol = symbol
        self.busy = busy
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            if busy {
                ProgressView()
                    .controlSize(.small)
                    .tint(Brand.textSecondary)
                    .frame(width: 36, height: 36)
                    .background(Brand.surface, in: Squircle())
            } else {
                BarIcon(symbol: symbol, filled: isEnabled)
            }
        }
        .disabled(busy)
        .accessibilityLabel(label)
    }
}

/// A squircle icon for the navigation bar.
struct BarIcon: View {
    let symbol: String
    var filled = false
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 15, weight: .bold))
            .foregroundStyle(filled ? Color.white : isEnabled ? Brand.textPrimary : Brand.textMuted)
            .frame(width: 36, height: 36)
            .background(filled ? Brand.accent : Brand.surface, in: Squircle())
            .contentShape(Rectangle())
            .animation(Motion.quick, value: filled)
    }
}
