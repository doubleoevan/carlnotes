import Foundation

public struct ArrivalTime: Sendable, Comparable {
    public let planned: Date
    public let latest: Date

    public init?(planned: Date, latest: Date) {
        guard latest >= planned else { return nil }
        self.planned = planned
        self.latest = latest
    }

    public static func < (left: ArrivalTime, right: ArrivalTime) -> Bool {
        if left.planned == right.planned { return left.latest < right.latest }
        return left.planned < right.planned
    }

    public func overlaps(_ other: ArrivalTime) -> Bool {
        latest >= other.planned && other.latest >= planned
    }

    public func delayed(by seconds: TimeInterval) -> ArrivalTime? {
        guard seconds >= 0, seconds.isFinite else { return nil }
        return ArrivalTime(
            planned: planned.addingTimeInterval(seconds),
            latest: latest.addingTimeInterval(seconds)
        )
    }
}
