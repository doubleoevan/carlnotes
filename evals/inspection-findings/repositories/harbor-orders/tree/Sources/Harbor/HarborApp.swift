import SwiftUI

@main
struct HarborApp: App {
    var body: some Scene {
        WindowGroup {
            Orders(url: URL.documentsDirectory.appending(path: "arrivals.json"))
        }
    }
}
