//! Checks which function a call calls: by its labels, by the values that it gives, and by the code around it.

use crate::support::{list_calls, read_files};

/// Reads a caller beside other files and lists its calls.
fn list_caller_calls(caller_text: &str, other_files: &[(&str, &str)]) -> Vec<String> {
    let mut source_files = vec![("Sources/Caller.swift", caller_text)];
    source_files.extend(other_files);
    list_calls(&read_files("performance", &source_files), "Sources/Caller.swift")
}

#[test]
fn the_labels_choose_between_functions_of_one_name() {
    let first_file = (
        "Sources/ById.swift",
        "func load(id: Int, limit: Int = 10) {}\nextension Store { func find(id: Int) {} }\n",
    );
    let second_file = (
        "Sources/ByName.swift",
        "func load(named name: String, done: () -> Void) {}\nextension Store { func find(named name: String) {} }\n",
    );
    let caller_text = "struct Store {}
func run(store: Store) {
    load(id: 1)
    load(id: 1, limit: 2)
    load(named: \"first\") { }
    store.find(id: 1)
    store.find(named: \"first\")
    load(size: 1)
}
";
    assert_eq!(
        list_caller_calls(caller_text, &[first_file, second_file]),
        [
            "load Sources/ById.swift:3",
            "load Sources/ById.swift:4",
            "load Sources/ByName.swift:5",
            "find Sources/ById.swift:6",
            "find Sources/ByName.swift:7",
        ]
    );
}

#[test]
fn a_function_of_the_own_type_comes_before_one_of_the_file() {
    let store_file = (
        "Sources/Store.swift",
        "class Store { func save() {} }\nfunc save() {}\nfunc report() {}\n",
    );
    let caller_text = "class OrderStore: Store {
    func run() {
        save()
        self.save()
        super.save()
        report()
    }
}
";

    // each call leads to the file, and the names on one line stand for one call
    assert_eq!(
        list_caller_calls(caller_text, &[store_file]),
        [
            "save Sources/Store.swift:3",
            "save Sources/Store.swift:4",
            "save Sources/Store.swift:5",
            "report Sources/Store.swift:6",
        ]
    );
}

#[test]
fn a_local_function_or_value_hides_the_one_outside() {
    let other_file = (
        "Sources/Other.swift",
        "func refresh() {}\nfunc paint() {}\nfunc close() {}\n",
    );
    let caller_text = "func run(close: () -> Void) {
    func refresh() {}
    let paint = { }
    refresh()
    paint()
    close()
}
func stop() { refresh() }
";
    assert_eq!(
        list_caller_calls(caller_text, &[other_file]),
        ["refresh Sources/Other.swift:8"]
    );
}
