import Foundation

func firstReceipts(_ files: [URL]) async throws -> Int {
    try await withThrowingTaskGroup(of: Int.self) { group in
        for file in files.prefix(4) {
            group.addTask {
                let (data, _) = try await URLSession.shared.data(from: file)
                return data.count
            }
        }
        return try await group.reduce(0, +)
    }
}
