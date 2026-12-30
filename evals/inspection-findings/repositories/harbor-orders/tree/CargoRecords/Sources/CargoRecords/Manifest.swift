import Foundation

public struct Manifest: Sendable {
    public enum ImportError: Error {
        case invalidCrates(Int)
        case missingPier(Int)
        case duplicateEntry(Int)
        case unsupportedReceipt(Int)
        case excessiveWeight(Int)
    }

    public struct Summary: Sendable {
        public let pier: String
        public let containers: Int
        public let parcels: Int
    }

    private let byIdentifier: [Int: CargoRecord]
    private let byPier: [String: [Int]]
    public let arrivalOrder: [Int]

    public init(entries: [CargoRecord]) throws {
        var index: [Int: CargoRecord] = [:]
        var arrivals: [Int] = []
        var piers: [String: [Int]] = [:]
        for record in entries {
            guard record.crates > 0 else { throw ImportError.invalidCrates(record.id) }
            let pier = record.pier.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !pier.isEmpty else { throw ImportError.missingPier(record.id) }
            guard record.receipt.scheme == "https" && record.receipt.host != nil else {
                throw ImportError.unsupportedReceipt(record.id)
            }
            guard index.updateValue(record, forKey: record.id) == nil else {
                throw ImportError.duplicateEntry(record.id)
            }
            arrivals.append(record.id)
            piers[pier, default: []].append(record.id)
        }
        self.byIdentifier = index
        self.arrivalOrder = arrivals
        self.byPier = piers
    }

    public func record(_ identifier: Int) -> CargoRecord? {
        byIdentifier[identifier]
    }

    public func incoming(at pier: String, offset: Int, limit: Int) -> [CargoRecord] {
        guard offset >= 0, limit > 0, let orders = byPier[pier] else { return [] }
        return orders.dropFirst(offset).prefix(min(limit, 50)).compactMap { byIdentifier[$0] }
    }

    public func summary(at pier: String) throws -> Summary {
        let identifiers = byPier[pier] ?? []
        let total = try identifiers.reduce(0) { result, identifier in
            guard let row = byIdentifier[identifier] else { return result }
            let (amount, overflow) = result.addingReportingOverflow(row.crates)
            guard !overflow else { throw ImportError.excessiveWeight(row.id) }
            return amount
        }
        return Summary(pier: pier, containers: identifiers.count, parcels: total)
    }
}
