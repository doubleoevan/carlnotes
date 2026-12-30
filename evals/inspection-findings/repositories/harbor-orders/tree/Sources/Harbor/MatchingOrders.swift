import Foundation
import CargoRecords

func matchingOrders(_ archive: URL, _ term: String) throws -> [CargoRecord] {
    let bytes = try Data(contentsOf: archive)
    let records = try JSONDecoder().decode([CargoRecord].self, from: bytes)
    return records.filter { term.isEmpty || $0.pier.localizedCaseInsensitiveContains(term) }
}
