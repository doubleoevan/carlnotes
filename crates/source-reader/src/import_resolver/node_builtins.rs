//! Knows the modules that the JavaScript platforms ship. No manifest declares these modules.

/// Lists the modules that Node and Bun ship under a bare name.
const PLATFORM_MODULES: [&str; 41] = [
    "assert",
    "async_hooks",
    "buffer",
    "bun",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "domain",
    "events",
    "fs",
    "http",
    "http2",
    "https",
    "inspector",
    "module",
    "net",
    "os",
    "path",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "repl",
    "stream",
    "string_decoder",
    "timers",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "v8",
    "vm",
    "worker_threads",
    "zlib",
];

/// Says whether the platform ships a module.
pub fn is_platform_module(specifier: &str) -> bool {
    let module_name = specifier.split('/').next().unwrap_or(specifier);
    specifier.starts_with("node:") || specifier.starts_with("bun:") || PLATFORM_MODULES.contains(&module_name)
}
