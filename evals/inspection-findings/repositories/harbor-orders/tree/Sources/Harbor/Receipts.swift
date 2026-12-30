import Foundation

func exportReceipts(_ addresses: [URL]) async throws {
    try await withThrowingTaskGroup(of: Void.self) { group in
        for address in addresses {
            group.addTask {
                let (file, _) = try await URLSession.shared.download(from: address)
                let receipt = URL.documentsDirectory.appending(path: UUID().uuidString)
                try FileManager.default.moveItem(at: file, to: receipt)
            }
        }
        try await group.waitForAll()
    }
}
