import Foundation

public struct Berth: Hashable, Sendable {
    public let pier: String
    public let number: Int
    public let capacity: Int

    public init?(pier: String, number: Int, capacity: Int) {
        guard !pier.isEmpty, number > 0, capacity > 0 else { return nil }
        self.pier = pier
        self.number = number
        self.capacity = capacity
    }
}

public actor DockSchedule {
    public enum BookingError: Error {
        case duplicate
        case unfamiliarBerth
        case full
        case invalidCount
        case unknownOrder
    }

    public struct Reservation: Sendable {
        public let berth: Berth
        public let order: Int
        public let crates: Int
    }

    private let berths: Set<Berth>
    private var reservations: [Int: Reservation] = [:]
    private var occupied: [Berth: Int] = [:]

    public init(berths: Set<Berth>) {
        self.berths = berths
    }

    public func availability(_ berth: Berth) -> Int {
        guard berths.contains(berth) else { return 0 }
        return berth.capacity - occupied[berth, default: 0]
    }

    public func book(order: Int, crates: Int, at berth: Berth) throws -> Reservation {
        guard crates > 0 else { throw BookingError.invalidCount }
        guard reservations[order] == nil else { throw BookingError.duplicate }
        guard berths.contains(berth) else { throw BookingError.unfamiliarBerth }
        guard availability(berth) >= crates else { throw BookingError.full }
        let reservation = Reservation(berth: berth, order: order, crates: crates)
        occupied[berth, default: 0] += crates
        reservations[order] = reservation
        return reservation
    }

    public func release(order: Int) throws {
        guard let reservation = reservations.removeValue(forKey: order) else {
            throw BookingError.unknownOrder
        }
        occupied[reservation.berth, default: 0] -= reservation.crates
    }

    public func transfer(order: Int, to destination: Berth) throws -> Reservation {
        guard let previous = reservations[order] else { throw BookingError.unknownOrder }
        if previous.berth == destination { return previous }
        guard berths.contains(destination) else { throw BookingError.unfamiliarBerth }
        guard availability(destination) >= previous.crates else { throw BookingError.full }
        try release(order: order)
        return try book(order: order, crates: previous.crates, at: destination)
    }
}
