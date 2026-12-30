import Foundation

public struct CargoRecord: Identifiable, Decodable, Sendable {
    public let id: Int
    public let pier: String
    public let crates: Int
    public let receipt: URL
}
