import CargoRecords

func crateCount(_ manifest: [CargoRecord]) -> Int {
    manifest.reduce(0) { $0 + $1.crates }
}
