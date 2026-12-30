import Foundation

func harborTides(_ ports: [URL]) async throws -> [Data] {
    var forecasts = [Data]()
    for port in ports.prefix(3) {
        let (data, _) = try await URLSession.shared.data(from: port)
        forecasts.append(data)
    }
    return forecasts
}
