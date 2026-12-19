//! Keeps network code out of the binary. The source reader only ever reads what it is given.

/// Names crates that open sockets or send requests.
const NETWORK_CRATES: [&str; 8] = [
    "socket2",
    "mio",
    "tokio",
    "hyper",
    "reqwest",
    "ureq",
    "curl",
    "async-std",
];

#[test]
fn depends_on_no_network_crate() {
    let lockfile = include_str!("../Cargo.lock");
    let package_names: Vec<_> = lockfile
        .lines()
        .filter_map(|lock_line| lock_line.strip_prefix("name = \"")?.strip_suffix('"'))
        .collect();
    assert!(
        package_names.contains(&"tree-sitter"),
        "the lockfile lists its packages another way"
    );
    for network_crate in NETWORK_CRATES {
        assert!(
            !package_names.contains(&network_crate),
            "{network_crate} can reach the network"
        );
    }
}
