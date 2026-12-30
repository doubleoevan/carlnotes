import Foundation

func loadPreview(_ image: URL) async throws -> Data {
    let (data, _) = try await URLSession.shared.data(from: image)
    return data
}
