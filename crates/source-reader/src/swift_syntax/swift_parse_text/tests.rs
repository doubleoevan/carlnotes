use super::prepare_swift_text;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

/// Tells whether the grammar reads a text without an error.
fn is_read(parse_text: &str) -> bool {
    let syntax_root = parse_source(parse_text, SyntaxLanguage::Swift, PARSE_TIME_LIMIT).unwrap();
    !to_tree(&syntax_root).root_node().has_error()
}

/// Checks that the prepared text of each source parses, keeps its length and keeps its lines.
fn check_forms(source_texts: &[&str]) {
    for source_text in source_texts {
        let prepared_text = prepare_swift_text(source_text);
        assert_eq!(prepared_text.len(), source_text.len(), "{source_text}");

        // the line breaks keep their places
        let list_breaks = |text: &str| text.match_indices('\n').map(|(offset, _)| offset).collect::<Vec<_>>();
        assert_eq!(list_breaks(&prepared_text), list_breaks(source_text), "{source_text}");
        assert!(is_read(&prepared_text), "{source_text}\n{prepared_text}");
    }
}

#[test]
fn leaves_plain_code_alone() {
    for source_text in [
        "struct Bike: Codable, Hashable {\n    let id: Int\n    func price(hours: Int) async throws -> Decimal { try await rate(for: self) * Decimal(hours) }\n}\n",
        "let total = bikes.filter { $0.isFree }.map(\\.price).reduce(0, +)\n",
        "extension Array where Element == Bike {\n    var free: [Bike] { filter(\\.isFree) }\n}\n",
        "let text = \"\"\"\n    <a href=\"#\">\\(name)</a>\n    \"\"\"\n",
        "open class Shop { open func close() {} }\n",
        "case_1: while true { break case_1 }\n",
    ] {
        assert_eq!(prepare_swift_text(source_text), source_text);
        assert!(
            is_read(source_text) || source_text.starts_with("case_1"),
            "{source_text}"
        );
    }
}

#[test]
fn reads_every_branch_of_a_compiler_condition() {
    check_forms(&[
        "switch part {\n#if os(iOS)\ncase .wheel: print(1)\n#else\ncase .saddle: print(2)\n#endif\ndefault: break\n}\n",
        "let list = Bikes()\n    #if os(iOS)\n    .padding()\n    #endif\n    .background(.red)\n",
        "#if canImport(UIKit) ||\n    os(macOS)\nimport UIKit\n#elseif DEBUG\nimport AppKit\n#endif\n",
        "#warning(\"not done: }\")\nlet bikes = 1\n",
        "@Model final class Bike {\n    #Index<Bike>([\\.name], [\\.name, \\.price])\n    #Unique<Bike>([\\.id])\n    var name = \"\"\n}\n",
    ]);
}

#[test]
fn reads_attributes_that_the_grammar_misses() {
    check_forms(&[
        "extension Shop {\n    @objc(addBikes:)\n    @NSManaged public func addToBikes(_ values: NSSet)\n\n    @objc(removeBikes:)\n    @NSManaged public func removeFromBikes(_ values: NSSet)\n}\n",
        "@_silgen_name(\"bike_ring\") func ring(_ times: Int) -> Int\nlet bell = ring(2)\n",
        "@_silgen_name(\"bike_sum\")\nmutating func sum<Row>(body: (Row) throws -> Int) throws -> Int\n\nlet bell = 1\n",
        "@available(iOS 17, *)\n#Preview { BikeView() }\n",
        "@objc(tableView:didSelect:)\nfunc select(_ table: Table, _ row: Int) {}\n",
        "@_spi(Internal) @_disfavoredOverload public func ring() {}\n",
        "switch part {\ncase .wheel:\n    @MainActor func turn() {}\n    @Shared(.width) var width\n    turn()\ndefault: break\n}\n",
        "func lock(_ body: @convention(c) (Int) -> Void) {}\n",
    ]);
}

#[test]
fn reads_words_about_memory_and_actors() {
    check_forms(&[
        "final class Lock { nonisolated(unsafe) var isOpen = false }\n",
        "func rent(_ bike: consuming Bike, by rider: borrowing Rider, _ time: sending Date) {}\n",
        "let bike = unsafe pointer.pointee\nlet other = consume bike\nif unsafe !pointer.isEmpty { ring() }\n",
        "struct Row: nonisolated Equatable, Sendable {}\n",
        "init(copy order: Order) { copy(order) }\n",
        "sending -= 1\nlet copy = sending + 1\n",
    ]);
}

#[test]
fn reads_keywords_that_are_names() {
    check_forms(&[
        "let first = bikes.prefix(3) + prefix(2)\nlet optional = required(prefix: 2)\n",
        "switch part {\ncase .wheel:\n    open(bike)\n    open.insert(bike)\n    yield()\ndefault: break\n}\n",
        "let step = Step.await\nlet other = Step.try\n",
        "let any = 1\nvar final = [any]\nfinal.append(2)\n",
        "view.registerForTraitChanges(traits) { (self: Self, previous: Traits) in self.update() }\n",
        "let row = \\Bike._$id\n",
    ]);
}

#[test]
fn reads_conditions_with_waiting_calls() {
    check_forms(&[
        "func run() async throws {\n    if await store.isReady { ring() }\n    while await !store.isDone { ring() }\n}\n",
        "func run() async throws {\n    if let bike = try? await task.value { ring(bike) } else if await store.isEmpty { ring() }\n}\n",
        "func run() async throws {\n    guard let bike = await $selected.bike else { return }\n    switch await task.result {\n    case let .success(bike): ring(bike)\n    case .failure(_): break\n    }\n}\n",
        "func run() throws {\n    for bike in try shop.bikes { ring(bike) }\n    for page in 1... { load(page) }\n}\n",
        "func run() async -> Bool { return await !store.isReady }\n",
        "func run() async {\n    var problem: Error?\n    async let bikes = shop.bikes()\n    async let riders = shop.riders()\n    await ring(bikes, riders)\n}\n",
    ]);
}

#[test]
fn reads_clauses_with_several_parts() {
    check_forms(&[
        "do { try rent() } catch RentError.taken, RentError.broken(_) { ring() } catch { stop() }\n",
        "protocol Shop {\n    associatedtype Part: Codable, Hashable, Collection\n    associatedtype Parts: Collection = [Part] where Parts.Element == Part\n}\n",
        "public typealias Field<Value> = FieldProperty<Self, Value>\n    where Value: Codable & Sendable,\n    Value: Hashable\npublic struct Bike {}\n",
        "init<Pivot, Target>(\n    using target: Target)\nwhere Pivot: Association,\n      Target.Row == Destination,\n      Pivot.Rows == [Destination]\n{\n    ring()\n}\n",
        "switch part {\ncase .wheel where size == 1, .saddle: ring()\ncase let .bell(tone) where tone.isLoud: stop()\ndefault: break\n}\n",
    ]);
}

#[test]
fn reads_empty_tuples_and_types_between_brackets() {
    check_forms(&[
        "continuation.resume(returning: ())\npromise.succeed(())\nself.init(state: ())\nsend(value: (), error: nil)\n",
        "let answers = bikes.map { _ in () }\nlet nothing = isOpen ? ring() : ()\n",
        "switch part {\ncase .success(): ring()\ndefault: ()\n}\n",
        "() = try promise.wait()\n",
        "func rent(_ done: (), then: () -> Void) -> () {}\nlet onTap: (() -> Void)? = nil\nonTap?()\nlet bike = { Bike() }()\n",
        "await withTaskGroup(of: (Int, Bike?).self) { group in group.addTask { (1, nil) } }\n",
        "let ring = unsafeBitCast(address, to: (@convention(c) (Int) -> Bool).self)\n",
        "convenience init?() { nil }\n",
    ]);
}

#[test]
fn reads_macros_paths_and_placeholders() {
    check_forms(&[
        "let free = #Predicate<Shop.Bike> { $0.isFree && $0.price < 10 }\n",
        "let bike = <#bike#>\nrent(<#T##bike: Bike##Bike#>)\n",
        "func stop() -> Swift::Never { Swift::fatalError() }\n",
        "Scope(state: /Shop.State.rent, action: /Shop.Action.rent)\n",
        "Button {\n    ring()\n}\nlabel: {\n    Text(\"Ring\")\n}\n",
    ]);
}

#[test]
fn reads_strings_with_signs_of_the_grammar() {
    check_forms(&[
        "let quote = #\"\"\"#\nlet empty = #\"\"\"\"#\nlet path = #\"C:\\bikes\\#(name)\\\"a\"\"#\n",
        "let page = #\"\"\"\n    { \"name\": \"\\#(name)\", \"path\": \"a\\b\" }\n    \"\"\"#\nlet color = \"#fff\"\nlet other = \"\"\"\n    fill=\"#fff\"\n    \"\"\"\n",
        "let start = text.range(of: \"/*\")\nguard let end = text[start...].range(of: \"*/\") else { return }\n",
        "let text = \"\"\"\n    one line \\ \n    and its rest \\\\  \n    \"\"\"\n",
        "let name = \"\\(bikes.map { \"\\($0.name) \\(\"in\")\" }.joined(separator: \", \"))\"\n",
        "let digits = /[0-9]+\\/\"x\"/\nlet half = total / 2 + rest / 2\nif text.contains(/^#[a-f]{6}$/) { ring() }\n",
        "let pattern = #/\n    (?<year> \\d{4} )  # the \"year\"\n/#\n",
    ]);
}

#[test]
fn keeps_the_place_of_text_after_a_crafted_file() {
    // open brackets, quotes and comments without an end must neither fail nor take long
    for source_text in [
        "(".repeat(200_000),
        "{ if await ".repeat(40_000),
        "#if ".repeat(60_000),
        "where a == b, ".repeat(30_000),
        "func where a == b, ".repeat(30_000),
        "#\"\\#(".repeat(60_000),
        "/*".repeat(100_000),
        "\"\"\"\n\\(".repeat(60_000),
        "@objc(".repeat(60_000),
        "typealias a = b where ".repeat(20_000),
        "associatedtype a = ".repeat(20_000),
        "catch a, ".repeat(40_000),
        "#Index<".repeat(60_000),
        "<#".repeat(100_000),
        "#Predicate<".repeat(60_000),
        "#/".repeat(100_000),
        "/a".repeat(100_000),
    ] {
        let started = std::time::Instant::now();
        assert_eq!(prepare_swift_text(&source_text).len(), source_text.len());
        let elapsed = started.elapsed();
        assert!(elapsed.as_secs() < 5, "{} took {elapsed:?}", &source_text[..12]);
        println!("{:?} {:?}", &source_text[..12], elapsed);
    }
}

#[test]
fn preserve_offsets_in_incomplete_strings_and_long_delimiters() {
    for source in [
        r##"let text = #"open"##.to_owned(),
        "#".repeat(180_000),
        "/\\ ".repeat(50_000),
    ] {
        assert_eq!(prepare_swift_text(&source).len(), source.len());
    }
}
