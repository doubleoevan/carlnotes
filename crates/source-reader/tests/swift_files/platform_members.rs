//! Checks how a call tells a function that the app adds to a type of the platform from the platform's own one.

use crate::support::{list_calls, read_files};

/// Holds keys of the app and functions for them, beside the ones of Foundation for a text.
const KEY_FILE: (&str, &str) = (
    "Sources/Keys.swift",
    "import Foundation

extension UserDefaults {
    enum Key: String { case markdown, theme }
    func bool(forKey key: Key) -> Bool { bool(forKey: key.rawValue) }
}
",
);

/// Holds more functions for the keys of the other file.
const SETTER_FILE: (&str, &str) = (
    "Sources/Setters.swift",
    "import Foundation

extension UserDefaults {
    func set(_ isOn: Bool, forKey key: Key) { set(isOn, forKey: key.rawValue) }
    func string(forKey key: UserDefaults.Key) -> String? { string(forKey: key.rawValue) }
}
",
);

#[test]
fn a_value_of_the_app_leads_to_the_function_of_the_app() {
    let caller_text = "import Foundation

func save(isOn: Bool) {
    let defaults = UserDefaults.standard
    defaults.set(isOn, forKey: .theme)
    defaults.set(isOn, forKey: \"theme\")
    _ = defaults.bool(forKey: .markdown)
    _ = defaults.bool(forKey: \"markdown\")
    _ = UserDefaults.standard.string(forKey: .theme)
    _ = UserDefaults.standard.string(forKey: \"theme\")
}
";
    let read_result = read_files(
        "performance",
        &[KEY_FILE, SETTER_FILE, ("Sources/Settings.swift", caller_text)],
    );

    // a text is a key of the platform's own function
    assert_eq!(
        list_calls(&read_result, "Sources/Settings.swift"),
        [
            "set Sources/Setters.swift:5",
            "bool Sources/Keys.swift:7",
            "string Sources/Setters.swift:9",
        ]
    );
}

#[test]
fn a_value_of_no_known_type_has_the_platform_member() {
    let source_files = [
        (
            "Sources/Helpers.swift",
            "import Foundation

extension Sequence {
    func map<Value>(_ path: KeyPath<Element, Value>) -> [Value] { map { $0[keyPath: path] } }
    func sorted<Value: Comparable>(by path: KeyPath<Element, Value>) -> [Element] { [] }
    func countEach() -> Int { 0 }
}
",
        ),
        (
            "Sources/List.swift",
            "func show(rows: UnknownRows) {
    _ = rows.map(\\.name)
    _ = rows.map { $0.name }
    _ = rows.sorted(by: \\.name)
    _ = rows.countEach()
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "Sources/List.swift"),
        ["countEach Sources/Helpers.swift:5"]
    );
}

#[test]
fn a_known_type_decides_whether_the_platform_has_the_member() {
    let source_files = [
        (
            "Sources/Dates.swift",
            "import Foundation

extension Date {
    enum DateStyle { case short, long }
    func formatted(_ style: DateStyle) -> String { \"\" }
    func isBefore(_ other: Date) -> Bool { self < other }
}
extension String {
    func formatted(_ width: Int) -> String { \"\" }
}
",
        ),
        (
            "Sources/Labels.swift",
            "import Foundation

func show(day: Date, name: String) {
    _ = day.formatted(.short)
    _ = day.formatted(.iso8601)
    _ = day.isBefore(Date())
    _ = name.formatted(3)
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // a text has no `formatted` of its own, so the one of the app is the only one
    assert_eq!(
        list_calls(&read_result, "Sources/Labels.swift"),
        [
            "formatted Sources/Dates.swift:4",
            "isBefore Sources/Dates.swift:6",
            "formatted Sources/Dates.swift:7",
        ]
    );
}
