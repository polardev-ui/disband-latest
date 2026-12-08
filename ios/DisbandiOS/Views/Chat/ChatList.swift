import SwiftUI
import UIKit

/*
 The scrolling list behind every conversation.

 It is drawn upside down (the list is flipped, and each row flipped back), so
 the newest message sits at the list's starting edge. That one choice is what
 makes a chat behave: it opens on the newest message without scrolling there,
 the keyboard lifts it, and a message that grows (an edit, a link preview, a
 picture finishing) pushes the conversation up instead of growing off the
 bottom of the screen.

 When the reader has scrolled up, or has a finger on the list, new messages
 are added without moving what they are looking at, and `onMissed` says how
 many there were.
*/

/// What a row can be asked to do by swiping it left.
enum ChatSwipe { case reply, edit }

/// The way a chat talks to its list, and hears back from it. One object for
/// the life of the screen, so handing it to the list never redraws anything.
@MainActor
final class ChatListProxy {
    fileprivate weak var list: (any ChatListScrolling)?

    var onHold: (String) -> Void = { _ in }
    var onDoubleTap: (String) -> Void = { _ in }
    var onSwipe: (String, ChatSwipe) -> Void = { _, _ in }
    /// Which swipes a row allows. Nil: the row doesn't swipe.
    var swipes: (String) -> [ChatSwipe] = { _ in [] }
    var onAtBottom: (Bool) -> Void = { _ in }
    var onMissed: (Int) -> Void = { _ in }
    var onReachTop: () -> Void = {}
    /// Secret DMs: pulling down past the oldest message. Off unless set.
    var secretPullEnabled = false
    /// 0...1 as the pull nears the threshold; >= 1 means the ghost is armed.
    var onSecretPull: (CGFloat) -> Void = { _ in }
    /// Let go on the ghost.
    var onSecretToggle: () -> Void = {}

    func scrollToBottom(animated: Bool = true) { list?.scrollToBottom(animated: animated) }
    /// False when the row isn't in the list.
    @discardableResult
    func scroll(to id: String) -> Bool { list?.scroll(to: id) ?? false }
}

/// Something inside a row has just handled a long press of its own (a
/// reaction's "who reacted"), so the row's hold must not also fire.
@MainActor
enum RowHold {
    static var handledAt = Date.distantPast
    static func handled() { handledAt = Date() }
}

@MainActor
fileprivate protocol ChatListScrolling: AnyObject {
    func scrollToBottom(animated: Bool)
    func scroll(to id: String) -> Bool
}

struct ChatList<Item: Identifiable & Equatable, Row: View>: UIViewRepresentable where Item.ID == String {
    /// Oldest first.
    let items: [Item]
    let proxy: ChatListProxy
    /// Rows counted as messages when they arrive out of sight.
    var countsAsMissed: (Item) -> Bool = { _ in true }
    /// The reader's own new row: always worth scrolling down for.
    var isMine: (Item) -> Bool = { _ in false }
    @ViewBuilder let row: (Item) -> Row

    func makeCoordinator() -> ChatListCoordinator<Item, Row> { ChatListCoordinator(proxy: proxy) }

    func makeUIView(context: Context) -> UITableView {
        context.coordinator.makeTable()
    }

    func updateUIView(_ table: UITableView, context: Context) {
        let c = context.coordinator
        c.row = row
        c.environment = context.environment
        c.countsAsMissed = countsAsMissed
        c.isMine = isMine
        c.show(items)
    }
}

/// One row: the hosted SwiftUI message, with the reply or edit symbol waiting
/// behind its trailing edge.
final class ChatListCell: UITableViewCell {
    let symbol = UIImageView()
    private let disc = UIView()

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        selectionStyle = .none
        backgroundColor = .clear
        backgroundConfiguration = .clear()
        transform = CGAffineTransform(scaleX: 1, y: -1)
        disc.layer.cornerRadius = 12
        disc.layer.cornerCurve = .continuous
        disc.alpha = 0
        symbol.contentMode = .center
        disc.addSubview(symbol)
        insertSubview(disc, at: 0)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        disc.bounds = CGRect(x: 0, y: 0, width: 36, height: 36)
        disc.center = CGPoint(x: bounds.width - 34, y: bounds.midY)
        symbol.frame = disc.bounds
        sendSubviewToBack(disc)
    }

    func pull(to x: CGFloat, progress: CGFloat) {
        // Moves what the content view draws, not the content view itself.
        // UIKit lays the content view out again on every pass (the hosted
        // SwiftUI row resizes itself), which put a `transform` straight back,
        // so a swipe gave the haptic and the reply disc but the message never
        // moved. Nothing in UIKit touches `sublayerTransform`.
        contentView.layer.sublayerTransform = x == 0
            ? CATransform3DIdentity
            : CATransform3DMakeTranslation(x, 0, 0)
        disc.alpha = progress
        let scale = 0.6 + 0.4 * progress
        disc.transform = CGAffineTransform(scaleX: scale, y: scale)
    }

    func show(_ swipe: ChatSwipe, armed: Bool) {
        let name = swipe == .edit ? "pencil" : "arrowshape.turn.up.left.fill"
        symbol.image = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold))
        symbol.tintColor = armed ? .white : UIColor(Brand.textSecondary)
        disc.backgroundColor = UIColor(armed ? Brand.accent : Brand.elevated)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        pull(to: 0, progress: 0)
    }
}

@MainActor
final class ChatListCoordinator<Item: Identifiable & Equatable, Row: View>: NSObject, UITableViewDelegate,
    UIGestureRecognizerDelegate, ChatListScrolling where Item.ID == String {

    private let proxy: ChatListProxy
    private var table: UITableView!
    private var source: UITableViewDiffableDataSource<Int, String>!
    private var items: [String: Item] = [:]
    /// Newest first: the order the flipped table shows them in.
    private var order: [String] = []
    private var heights: [String: CGFloat] = [:]
    var row: ((Item) -> Row)!
    var environment = EnvironmentValues()
    var countsAsMissed: (Item) -> Bool = { _ in true }
    var isMine: (Item) -> Bool = { _ in false }

    /// Showing the newest message, and staying on it.
    private var following = true {
        didSet {
            guard following != oldValue else { return }
            let value = following
            // Reported after the current update, never during one.
            DispatchQueue.main.async { [proxy] in proxy.onAtBottom(value) }
        }
    }
    private var askedForOlder = false

    init(proxy: ChatListProxy) {
        self.proxy = proxy
        super.init()
        proxy.list = self
    }

    func makeTable() -> UITableView {
        let table = UITableView(frame: .zero, style: .plain)
        table.transform = CGAffineTransform(scaleX: 1, y: -1)
        table.backgroundColor = .clear
        table.separatorStyle = .none
        table.allowsSelection = false
        table.showsVerticalScrollIndicator = false
        table.contentInsetAdjustmentBehavior = .never
        table.automaticallyAdjustsScrollIndicatorInsets = false
        table.keyboardDismissMode = .interactive
        table.scrollsToTop = false
        // A short chat still bounces, so the Secret Chat pull works in it too.
        table.alwaysBounceVertical = true
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 64
        table.selfSizingInvalidation = .enabledIncludingConstraints
        table.insetsContentViewsToSafeArea = false
        table.contentInset = UIEdgeInsets(top: 12, left: 0, bottom: 8, right: 0)
        table.register(ChatListCell.self, forCellReuseIdentifier: "row")
        if #available(iOS 26.0, *) {
            table.topEdgeEffect.isHidden = true
            table.bottomEdgeEffect.isHidden = true
        }
        self.table = table

        source = UITableViewDiffableDataSource<Int, String>(tableView: table) { [weak self] table, path, id in
            let cell = table.dequeueReusableCell(withIdentifier: "row", for: path)
            guard let self, let item = self.items[id] else { return cell }
            let environment = self.environment
            let content = self.row(item)
            cell.contentConfiguration = UIHostingConfiguration {
                content.environment(\.self, environment)
            }
            .margins(.all, 0)
            .minSize(width: 0, height: 0)
            return cell
        }
        source.defaultRowAnimation = .none
        table.delegate = self

        let swipe = UIPanGestureRecognizer(target: self, action: #selector(swiped(_:)))
        swipe.delegate = self
        table.addGestureRecognizer(swipe)
        // The list waits for the swipe to rule itself out, which it does on
        // the first movement unless that movement is sideways.
        table.panGestureRecognizer.require(toFail: swipe)
        self.swipe = swipe

        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        hold.minimumPressDuration = 0.36
        table.addGestureRecognizer(hold)

        let twice = UITapGestureRecognizer(target: self, action: #selector(tappedTwice(_:)))
        twice.numberOfTapsRequired = 2
        twice.cancelsTouchesInView = false
        twice.delaysTouchesEnded = false
        table.addGestureRecognizer(twice)
        return table
    }

    // MARK: - Rows

    private var restingOffset: CGFloat { -table.adjustedContentInset.top }
    private var touching: Bool { table.isTracking || table.isDragging || table.isDecelerating }

    func show(_ new: [Item]) {
        var changed: [String] = []
        var next: [String: Item] = [:]
        next.reserveCapacity(new.count)
        var nextOrder: [String] = []
        nextOrder.reserveCapacity(new.count)
        for item in new.reversed() {
            // A repeated id would crash the table; the newer row wins.
            guard next[item.id] == nil else { continue }
            next[item.id] = item
            nextOrder.append(item.id)
            if let old = items[item.id], old != item { changed.append(item.id) }
        }
        guard nextOrder != order || !changed.isEmpty else { return }

        let first = order.isEmpty
        let newestBefore = order.first
        let arrived: [Item] = newestBefore.flatMap { nextOrder.firstIndex(of: $0) }
            .map { nextOrder[..<$0].compactMap { next[$0] } } ?? []
        items = next
        order = nextOrder

        var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
        snapshot.appendSections([0])
        snapshot.appendItems(nextOrder, toSection: 0)
        snapshot.reconfigureItems(changed)

        if arrived.contains(where: isMine) { following = true }
        let stay = !first && (!following || touching)
        let anchor = first ? nil : anchorRow(stillIn: next)

        UIView.performWithoutAnimation {
            source.apply(snapshot, animatingDifferences: false)
            table.layoutIfNeeded()
            if first {
                table.contentOffset.y = restingOffset
            } else if stay || !arrived.isEmpty, let anchor {
                // Hold everything exactly where it was.
                hold(anchor)
            }
        }
        askedForOlder = false
        if !changed.isEmpty { redraw(changed) }
        guard !first else { return }

        if stay {
            let missed = arrived.filter { countsAsMissed($0) && !isMine($0) }.count
            if missed > 0 { DispatchQueue.main.async { [proxy] in proxy.onMissed(missed) } }
        } else if table.contentOffset.y > restingOffset {
            // The new message slides up into view. A long way (coming back to
            // a busy channel) is a jump instead.
            let far = table.contentOffset.y - restingOffset > table.bounds.height
            table.setContentOffset(CGPoint(x: 0, y: restingOffset), animated: !far)
            if far { settle() }
        }
    }

    /// A row that changed in place (a reaction added by a double tap, an
    /// edit) grew to its new height straight away but its new content only
    /// drew on the next scroll or new message, so a reaction showed as a
    /// blank gap. Lay those rows out again once the hosted SwiftUI content
    /// has caught up, and let the table settle their heights.
    private func redraw(_ ids: [String]) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let table = self.table else { return }
            var any = false
            for id in ids {
                guard let path = self.source.indexPath(for: id),
                      let cell = table.cellForRow(at: path) else { continue }
                cell.contentView.setNeedsLayout()
                cell.contentView.layoutIfNeeded()
                any = true
            }
            guard any else { return }
            let anchor = self.anchorRow(stillIn: self.items)
            UIView.performWithoutAnimation {
                table.performBatchUpdates(nil)
                table.layoutIfNeeded()
                if !self.following || self.touching, let anchor { self.hold(anchor) }
            }
        }
    }

    /// The row nearest the bottom of the screen that will still exist, and
    /// where it sits.
    private func anchorRow(stillIn next: [String: Item]) -> (id: String, y: CGFloat)? {
        guard let paths = table.indexPathsForVisibleRows else { return nil }
        for path in paths.sorted() {
            guard let id = source.itemIdentifier(for: path), next[id] != nil else { continue }
            return (id, table.rectForRow(at: path).minY - table.contentOffset.y)
        }
        return nil
    }

    private func hold(_ anchor: (id: String, y: CGFloat)) {
        // Twice: the first pass can bring rows on screen whose real heights
        // replace their estimates.
        for _ in 0..<2 {
            guard let path = source.indexPath(for: anchor.id) else { return }
            let target = table.rectForRow(at: path).minY - anchor.y
            guard abs(table.contentOffset.y - target) > 0.5 else { return }
            table.contentOffset.y = max(restingOffset, target)
            table.layoutIfNeeded()
        }
    }

    func tableView(_ tableView: UITableView, estimatedHeightForRowAt path: IndexPath) -> CGFloat {
        source.itemIdentifier(for: path).flatMap { heights[$0] } ?? 64
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt path: IndexPath) {
        if let id = source.itemIdentifier(for: path) { heights[id] = cell.bounds.height }
        // Close to the oldest loaded row: ask for the page before it.
        if path.row >= order.count - 8, !following || order.count < 12 { askForOlder() }
    }

    private func askForOlder() {
        guard !askedForOlder else { return }
        askedForOlder = true
        DispatchQueue.main.async { [proxy] in proxy.onReachTop() }
        // A page that failed to load can be asked for again.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.askedForOlder = false }
    }

    // MARK: - Scrolling

    private var lastAway: CGFloat = 0

    // MARK: - Secret pull

    /// How far the reader has pulled up past the newest message (the flipped
    /// table's resting end). The opposite end from loading older messages, so
    /// the two never compete, and it works however long the chat is.
    private var pastNewest: CGFloat { max(0, restingOffset - table.contentOffset.y) }
    private static var secretThreshold: CGFloat { 110 }
    private var secretStage = 0 // 0 idle, 1 arrow shown, 2 ghost armed
    private let lightTap = UIImpactFeedbackGenerator(style: .light)
    private let firmTap = UIImpactFeedbackGenerator(style: .rigid)

    private func trackSecretPull() {
        guard proxy.secretPullEnabled else { return }
        let pull = table.isTracking ? pastNewest : 0
        let progress = min(pull / Self.secretThreshold, 1)
        let stage = progress >= 1 ? 2 : (pull > 24 ? 1 : 0)
        if stage != secretStage {
            if stage == 1 && secretStage == 0 { lightTap.impactOccurred() }
            if stage == 2 { firmTap.impactOccurred() }
            if stage == 1 && secretStage == 2 { lightTap.impactOccurred(intensity: 0.5) }
            secretStage = stage
        }
        proxy.onSecretPull(table.isTracking ? progress : 0)
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint,
                                   targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        guard proxy.secretPullEnabled else { return }
        if secretStage == 2 {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            DispatchQueue.main.async { [proxy] in proxy.onSecretToggle() }
        }
        secretStage = 0
        proxy.onSecretPull(0)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        trackSecretPull()
        let away = table.contentOffset.y - restingOffset
        if touching {
            following = away < 24
            if table.contentSize.height - table.contentOffset.y - table.bounds.height < 600 { askForOlder() }
        } else if away < 1, away < lastAway {
            // Arriving at the newest, not just setting off from it: the first
            // step of a jump to an older message is this small too.
            following = true
        }
        lastAway = away
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { letGo() }
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { letGo() }

    /// Let go right by the newest message: sit on it again.
    private func letGo() {
        guard following else { return }
        if table.contentOffset.y > restingOffset {
            table.setContentOffset(CGPoint(x: 0, y: restingOffset), animated: true)
        }
        proxy.onAtBottom(true)
    }

    /// Rows sized on the way down move the end of the journey, so an animated
    /// scroll can stop a little short. Finish it.
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { settle() }

    private func settle(again: Bool = true) {
        guard following, !touching else { return }
        for _ in 0..<4 where table.contentOffset.y != restingOffset {
            table.setContentOffset(CGPoint(x: 0, y: restingOffset), animated: false)
            table.layoutIfNeeded()
        }
        // Once more when the rows that just appeared have their real heights.
        if again { DispatchQueue.main.async { [weak self] in self?.settle(again: false) } }
    }

    func scrollToBottom(animated: Bool) {
        following = true
        guard table.contentOffset.y > restingOffset else { return }
        // A very long way back: start near the end so it doesn't crawl
        // through (and lay out) everything in between.
        let limit = table.bounds.height * 2
        if animated, table.contentOffset.y - restingOffset > limit {
            table.setContentOffset(CGPoint(x: 0, y: restingOffset + limit), animated: false)
            table.layoutIfNeeded()
        }
        table.setContentOffset(CGPoint(x: 0, y: restingOffset), animated: animated)
        if !animated { settle() }
    }

    func scroll(to id: String) -> Bool {
        guard let path = source.indexPath(for: id) else { return false }
        following = false
        table.scrollToRow(at: path, at: .middle, animated: true)
        return true
    }

    // MARK: - Holding a row

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began,
              Date().timeIntervalSince(RowHold.handledAt) > 0.6,
              let path = table.indexPathForRow(at: gesture.location(in: table)),
              let id = source.itemIdentifier(for: path) else { return }
        proxy.onHold(id)
    }

    @objc private func tappedTwice(_ gesture: UITapGestureRecognizer) {
        guard Date().timeIntervalSince(RowHold.handledAt) > 0.6,
              let path = table.indexPathForRow(at: gesture.location(in: table)),
              let id = source.itemIdentifier(for: path) else { return }
        proxy.onDoubleTap(id)
    }

    // MARK: - Swiping a row

    private weak var swipe: UIPanGestureRecognizer?
    private weak var swipeCell: ChatListCell?
    private var swipeId: String?
    private var swipeActions: [ChatSwipe] = []
    private var armed: ChatSwipe?

    private let replyAt: CGFloat = 56
    private let editAt: CGFloat = 132

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === swipe, let pan = gesture as? UIPanGestureRecognizer else { return true }
        let speed = pan.velocity(in: table.superview)
        // Leftwards, and clearly sideways: anything else is scrolling.
        guard speed.x < 0, abs(speed.x) > abs(speed.y) * 1.5,
              let path = table.indexPathForRow(at: pan.location(in: table)),
              let id = source.itemIdentifier(for: path) else { return false }
        return !proxy.swipes(id).isEmpty
    }

    @objc private func swiped(_ pan: UIPanGestureRecognizer) {
        switch pan.state {
        case .began:
            guard let path = table.indexPathForRow(at: pan.location(in: table)),
                  let id = source.itemIdentifier(for: path) else { return }
            swipeId = id
            swipeCell = table.cellForRow(at: path) as? ChatListCell
            swipeActions = proxy.swipes(id)
            armed = nil
            swipeCell?.show(.reply, armed: false)
        case .changed:
            let canEdit = swipeActions.contains(.edit)
            let pulled = max(0, -pan.translation(in: table.superview).x)
            let limit: CGFloat = canEdit ? editAt + 12 : replyAt + 12
            // Past the last action it resists rather than stopping dead.
            let x = pulled <= limit ? pulled : limit + (pulled - limit) * 0.15
            let now: ChatSwipe? = canEdit && x >= editAt ? .edit : x >= replyAt ? .reply : nil
            if now != armed {
                armed = now
                if now != nil { now == .edit ? Haptics.success() : Haptics.tap() }
                swipeCell?.show(now ?? .reply, armed: now != nil)
            }
            swipeCell?.pull(to: -x, progress: min(1, x / replyAt))
        case .ended, .cancelled, .failed:
            let action = pan.state == .ended ? armed : nil
            let id = swipeId
            let cell = swipeCell
            // The row may have been rebuilt mid-swipe (a new message, a
            // reaction), leaving the disc showing on a cell we no longer
            // hold: settle every visible row, not only the one we started on.
            let cells = table.visibleCells.compactMap { $0 as? ChatListCell }
            UIView.animate(withDuration: 0.32, delay: 0, usingSpringWithDamping: 0.82, initialSpringVelocity: 0,
                           options: [.allowUserInteraction, .beginFromCurrentState]) {
                cell?.pull(to: 0, progress: 0)
                for other in cells where other !== cell { other.pull(to: 0, progress: 0) }
            }
            swipeCell = nil
            swipeId = nil
            armed = nil
            if let action, let id { proxy.onSwipe(id, action) }
        default:
            break
        }
    }
}
