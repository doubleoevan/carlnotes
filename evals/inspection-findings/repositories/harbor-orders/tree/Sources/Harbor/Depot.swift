import Foundation
import CargoRecords

actor Depot {
    private var orders: [CargoRecord] = []
    func refresh(from service: URL, pageCount: Int) async throws {
        orders = try await arrivalPages(at: service, pageCount: pageCount)
    }
    func docked(at pier: String) -> [CargoRecord] {
        orders.filter { $0.pier == pier }
    }
}
