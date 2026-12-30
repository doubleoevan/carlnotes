// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Harbor",
    platforms: [.iOS(.v17), .macOS(.v14)],
    dependencies: [.package(path: "CargoRecords")],
    targets: [
        .executableTarget(name: "Harbor", dependencies: [.product(name: "CargoRecords", package: "CargoRecords")])
    ]
)
