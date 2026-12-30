import SwiftUI
import CargoRecords

struct Orders: View {
    let url: URL
    @State private var search = ""
    @State private var records: [CargoRecord] = []

    var body: some View {
        List(records) { record in
            Text(record.pier)
        }
        .searchable(text: $search)
        .onChange(of: search, initial: true) { _, term in
            records = (try? matchingOrders(url, term)) ?? []
        }
        .toolbar {
            Button("Export all receipts") {
                Task { try await exportReceipts(records.map(\.receipt)) }
            }
        }
    }
}
