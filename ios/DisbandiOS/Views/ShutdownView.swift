import SwiftUI

/// The announcement, worded like the one on disband.dev (src/app/shutdown/page.tsx).
struct ShutdownView: View {
    @Environment(\.openURL) private var openURL
    @ScaledMetric(relativeTo: .largeTitle) private var titleSize = 40
    @ScaledMetric(relativeTo: .title3) private var leadSize = 19
    @ScaledMetric(relativeTo: .body) private var bodySize = 17
    @ScaledMetric(relativeTo: .footnote) private var smallSize = 15

    private let background = Color(red: 0x13 / 255, green: 0x14 / 255, blue: 0x17 / 255)
    private let text = Color(red: 0xB9 / 255, green: 0xBB / 255, blue: 0xC2 / 255)
    private let muted = Color(red: 0x8E / 255, green: 0x90 / 255, blue: 0x99 / 255)

    var body: some View {
        GeometryReader { screen in
            ScrollView {
                announcement
                    .frame(maxWidth: 608, alignment: .leading)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 32)
                    .frame(maxWidth: .infinity, minHeight: screen.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(background.ignoresSafeArea())
    }

    private var announcement: some View {
        VStack(alignment: .leading, spacing: 0) {
            Image("DisbandMark")
                .resizable()
                .scaledToFit()
                .frame(width: 56, height: 56)
                // The artwork has clear space around it; this lines it up with the text.
                .padding(.leading, -13)
                .accessibilityHidden(true)

            Text("Disband has shut down.")
                .font(.system(size: titleSize, weight: .heavy))
                .tracking(-1.2)
                .foregroundStyle(.white)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, 28)

            VStack(alignment: .leading, spacing: 18) {
                Text("We couldn't raise the money to keep it running.")
                    .font(.system(size: leadSize))
                    .foregroundStyle(.white)
                Text("Disband was always meant to be run by its community: kept online by the people who used it. Plenty of you were here, talking every day. But the funding we received came nowhere near what it takes to keep a place that active alive.")
                Text("To everyone who chipped in, reported a bug, built a bot or just brought their friends along: thank you. You're the reason it lasted as long as it did.")
            }
            .font(.system(size: bodySize))
            .lineSpacing(5)
            .foregroundStyle(text)
            .padding(.top, 24)

            Text("The Disband team")
                .font(.system(size: smallSize))
                .foregroundStyle(muted)
                .padding(.top, 22)

            // Out to Safari, which can save the file; signing in happens there.
            Button {
                openURL(AppConfig.inviteBaseURL)
            } label: {
                Text("Export my data on disband.dev")
                    .font(.system(size: smallSize, weight: .semibold))
                    .foregroundStyle(background)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .frame(minHeight: 44)
                    .background(.white, in: RoundedRectangle(cornerRadius: 8))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isLink)
            .padding(.top, 30)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}
