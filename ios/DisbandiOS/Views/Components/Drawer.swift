import SwiftUI

/*
 The app's own menus and dialogs.

 Everything that used to be a system menu, action sheet or alert is a drawer
 from the bottom of the screen, drawn in the app's colours and draggable. The
 call sites keep their ordinary `Button`s: inside a drawer those are drawn as
 rows, and tapping one closes it.
*/

// MARK: - The drawer itself

/// The sheet every drawer sits in: as tall as its content, or the whole screen
/// and scrollable when that is more than fits. It never opens part-way: the
/// last row is often the important one, and it went unseen (Delete Message).
struct DrawerShell<Content: View>: View {
    @ViewBuilder var content: () -> Content
    @State private var height: CGFloat = 260

    private var detents: Set<PresentationDetent> {
        height < UIScreen.main.bounds.height * 0.85 ? [.height(height)] : [.large]
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(Brand.textMuted.opacity(0.5))
                    .frame(width: 38, height: 5)
                content()
            }
            .padding(.top, 10)
            .padding(.horizontal, 14)
            .padding(.bottom, 10)
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .presentationDetents(detents)
        .presentationDragIndicator(.hidden)
        .presentationBackground(Brand.background)
        .presentationCornerRadius(26)
    }
}

/// A card of drawer rows, with hairlines between them.
struct DrawerGroup<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        // The gaps show the background through, which draws the hairlines
        // without knowing how many rows there are.
        VStack(spacing: 1) { content() }
            .background(Brand.divider)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// One row: symbol, words, and red when it can't be undone.
struct DrawerRow: View {
    let title: String
    let symbol: String
    var destructive = false
    let action: () -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Button {
            Haptics.tap()
            dismiss()
            action()
        } label: {
            HStack(spacing: 14) {
                Image(systemName: symbol)
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 24)
                Text(title).font(.system(size: 16, weight: .medium))
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(DrawerRowStyle(destructive: destructive))
    }
}

struct DrawerRowStyle: ButtonStyle {
    var destructive = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(destructive ? Brand.dnd : Brand.textPrimary)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .background(configuration.isPressed ? Brand.elevated : Brand.surface)
            .contentShape(Rectangle())
    }
}

// MARK: - Ordinary buttons, drawn as drawer rows

/// Applied to the contents of a drawer, so a plain `Button("Rename") {}` or
/// `Button(role: .destructive)` from a call site becomes a row.
private struct DrawerButtons: PrimitiveButtonStyle {
    /// Spaced buttons (a dialog) rather than rows in one card (a menu).
    var dialog = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        Button {
            Haptics.tap()
            dismiss()
            configuration.trigger()
        } label: {
            configuration.label
                .labelStyle(DrawerLabelStyle())
                .font(.system(size: 16, weight: dialog ? .semibold : .medium))
                .frame(maxWidth: .infinity, alignment: dialog ? .center : .leading)
        }
        .buttonStyle(Look(role: configuration.role, dialog: dialog))
        .opacity(isEnabled ? 1 : 0.45)
    }

    private struct Look: ButtonStyle {
        let role: ButtonRole?
        let dialog: Bool

        func makeBody(configuration: Configuration) -> some View {
            if dialog {
                configuration.label
                    .foregroundStyle(role == .cancel ? Brand.textPrimary : .white)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(role == .destructive ? Brand.danger : role == .cancel ? Brand.elevated : Brand.accent,
                                in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .scaleEffect(configuration.isPressed ? 0.98 : 1)
                    .opacity(configuration.isPressed ? 0.9 : 1)
                    .animation(Motion.quick, value: configuration.isPressed)
            } else {
                DrawerRowStyle(destructive: role == .destructive).makeBody(configuration: configuration)
            }
        }
    }
}

private struct DrawerLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 14) {
            configuration.icon.font(.system(size: 17, weight: .semibold)).frame(width: 24)
            configuration.title
        }
    }
}

private struct DrawerFieldStyle: TextFieldStyle {
    @MainActor func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .font(.system(size: 16))
            .foregroundStyle(Brand.textPrimary)
            .padding(.horizontal, 14)
            .frame(height: 48)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Brand.divider))
    }
}

private struct DrawerMenuContent<Actions: View>: View {
    var title: String?
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        DrawerShell {
            if let title {
                Text(title)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Brand.textSecondary)
                    .lineLimit(1)
            }
            DrawerGroup { actions() }
                .buttonStyle(DrawerButtons())
        }
    }
}

private struct DrawerDialogContent<Actions: View, Message: View>: View {
    let title: Text
    @ViewBuilder let actions: () -> Actions
    @ViewBuilder let message: () -> Message

    var body: some View {
        DrawerShell {
            VStack(spacing: 6) {
                title
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Brand.textPrimary)
                message()
                    .font(.system(size: 15))
                    .foregroundStyle(Brand.textSecondary)
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10)
            VStack(spacing: 9) { actions() }
                .buttonStyle(DrawerButtons(dialog: true))
                .textFieldStyle(DrawerFieldStyle())
        }
    }
}

extension View {
    /// A question or message with its buttons: what `alert` and
    /// `confirmationDialog` did, as a drawer.
    func dialog<A: View, M: View>(_ title: String, isPresented: Binding<Bool>,
                                  titleVisibility _: Visibility = .automatic,
                                  @ViewBuilder actions: @escaping () -> A,
                                  @ViewBuilder message: @escaping () -> M) -> some View {
        sheet(isPresented: isPresented) {
            DrawerDialogContent(title: Text(title), actions: actions, message: message)
        }
    }

    func dialog<A: View>(_ title: String, isPresented: Binding<Bool>,
                         titleVisibility: Visibility = .automatic,
                         @ViewBuilder actions: @escaping () -> A) -> some View {
        dialog(title, isPresented: isPresented, titleVisibility: titleVisibility, actions: actions) { EmptyView() }
    }

    /// A drawer of actions, opened by whatever sets `isPresented`.
    func drawerMenu<A: View>(_ title: String? = nil, isPresented: Binding<Bool>,
                             @ViewBuilder _ actions: @escaping () -> A) -> some View {
        sheet(isPresented: isPresented) { DrawerMenuContent(title: title, actions: actions) }
    }

    /// Press and hold for a drawer of actions: what `contextMenu` did.
    func holdMenu<A: View>(_ title: String? = nil, @ViewBuilder _ actions: @escaping () -> A) -> some View {
        modifier(HoldMenu(title: title, actions: actions))
    }
}

private struct HoldMenu<Actions: View>: ViewModifier {
    let title: String?
    @ViewBuilder let actions: () -> Actions
    @State private var open = false

    func body(content: Content) -> some View {
        content
            // High priority, so letting go doesn't also press the row.
            .highPriorityGesture(
                LongPressGesture(minimumDuration: 0.4, maximumDistance: 10).onEnded { _ in
                    Haptics.soft()
                    open = true
                }
            )
            .accessibilityAction(named: "More actions") { open = true }
            .drawerMenu(title, isPresented: $open, actions)
    }
}

/// A button that opens a drawer of actions: what `Menu` did.
struct DrawerMenu<Actions: View, Label: View>: View {
    @ViewBuilder let actions: () -> Actions
    @ViewBuilder let label: () -> Label
    @State private var open = false

    init(@ViewBuilder content actions: @escaping () -> Actions, @ViewBuilder label: @escaping () -> Label) {
        self.actions = actions
        self.label = label
    }

    var body: some View {
        Button {
            Haptics.tap()
            open = true
        } label: { label() }
            .sheet(isPresented: $open) { DrawerMenuContent(actions: actions) }
    }
}

// MARK: - Choosing one of several

/// A row showing the current choice; tapping it opens a drawer of the rest.
struct ChoiceRow<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [(value: Value, label: String)]
    var showsTitle = true
    @State private var open = false

    var body: some View {
        Button {
            Haptics.tap()
            open = true
        } label: {
            HStack(spacing: 8) {
                if showsTitle {
                    Text(title).foregroundStyle(Brand.textPrimary)
                    Spacer(minLength: 8)
                }
                Text(options.first { $0.value == selection }?.label ?? "Choose")
                    .foregroundStyle(Brand.textSecondary)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Brand.textMuted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(options.first { $0.value == selection }?.label ?? "")
        .sheet(isPresented: $open) {
            DrawerMenuContent(title: title) {
                ForEach(options, id: \.value) { option in
                    Button { selection = option.value } label: {
                        Label(option.label, systemImage: option.value == selection ? "checkmark.circle.fill" : "circle")
                    }
                }
            }
        }
    }
}

/// Two to four choices side by side, the current one filled in.
struct Segments<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(value: Value, label: String)]
    @Namespace private var marker

    var body: some View {
        HStack(spacing: 4) {
            ForEach(options, id: \.value) { option in
                let on = option.value == selection
                Button {
                    guard !on else { return }
                    Haptics.tap()
                    withAnimation(.snappy(duration: 0.22)) { selection = option.value }
                } label: {
                    Text(option.label)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(on ? Brand.textPrimary : Brand.textSecondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background {
                            if on {
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(Brand.elevated)
                                    .matchedGeometryEffect(id: "on", in: marker)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
