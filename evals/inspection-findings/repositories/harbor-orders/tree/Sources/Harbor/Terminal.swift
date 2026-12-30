import SwiftUI

struct Terminal: View {
    let harbor: String
    let gate: Int
    var body: some View {
        Text("\(harbor) | Gate \(gate)")
    }
}
