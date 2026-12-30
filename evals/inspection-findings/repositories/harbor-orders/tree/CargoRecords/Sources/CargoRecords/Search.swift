import Foundation

public func arrivalPages(at service: URL, pageCount: Int) async throws -> [CargoRecord] {
    var arrivals: [CargoRecord] = []
    for page in 0..<pageCount {
        let url = service.appending(queryItems: [URLQueryItem(name: "page", value: String(page))])
        let (data, _) = try await URLSession.shared.data(from: url)
        arrivals += try JSONDecoder().decode([CargoRecord].self, from: data)
    }
    return arrivals
}
