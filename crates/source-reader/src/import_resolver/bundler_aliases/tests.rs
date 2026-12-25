//! Check the resolver against selections containing only in-memory source and settings.
use crate::import_resolver::{ImportResolution, ImportResolver, is_resolver_manifest, to_selection};

/// Checks what each import of a file stands for. An empty path expects nothing.
fn assert_imports(files: &[(&str, &str)], importer_path: &str, imports: &[(&str, &str)]) {
    let (paths, manifest_texts) = to_selection(files, is_resolver_manifest);
    let import_resolver = ImportResolver::new(&paths, &manifest_texts);

    for (specifier, expected_path) in imports {
        let expected_resolution = if expected_path.is_empty() {
            ImportResolution::Unresolved
        } else {
            ImportResolution::File((*expected_path).to_owned())
        };

        assert_eq!(
            import_resolver.resolve(importer_path, specifier),
            expected_resolution,
            "{specifier}"
        );
    }
}

#[test]
fn reads_each_way_to_write_a_target() {
    for alias_setting in [
        r#"alias: { "@": "/src" }"#,
        r#"alias: { "@": path.resolve(__dirname, "src") }"#,
        r#"alias: { "@": path.join(process.cwd(), "./src") }"#,
        r#"alias: { "@": resolve("src") }"#,
        r#"alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) }"#,
        r#"alias: { "@": new URL("./src", import.meta.url).pathname }"#,
        r#"alias: { "@": `${root}/src` }"#,
        r#"alias: { "@": toFolder("src") }"#,
        r#"alias: [{ find: "@", replacement: path.resolve(__dirname, "src") }]"#,
        "alias: sharedAliases",
        r#"alias: { "@/*": "./src/*" }"#,
    ] {
        let settings_text = format!(
            r#"import path, {{ resolve }} from "node:path"
            const root = __dirname
            const toFolder = (folder: string) => path.resolve(root, folder)
            const sharedAliases = {{ "@": path.resolve(root, "src") }}

            export default defineConfig({{ resolve: {{ {alias_setting} }} }})"#
        );

        assert_imports(
            &[
                ("package.json", "{}"),
                ("vite.config.ts", &settings_text),
                ("src/money.ts", ""),
                ("src/orders/OrderList.vue", ""),
            ],
            "src/orders/OrderList.vue",
            &[
                ("@/money", "src/money.ts"),
                ("@/orders/OrderList.vue", "src/orders/OrderList.vue"),
                ("@/missing", ""),
                ("@scope/money", ""),
            ],
        );
    }
}

#[test]
fn knows_the_aliases_of_the_webpack_template() {
    // the settings file stands in `build/`, so the reader never gets it
    assert_imports(
        &[
            ("package.json", r#"{"devDependencies": {"vue-loader": "^13.0.0"}}"#),
            ("src/api/orders.js", ""),
        ],
        "src/orders/OrderList.vue",
        &[
            ("@/api/orders", "src/api/orders.js"),
            ("src/api/orders", "src/api/orders.js"),
            ("@/missing", ""),
        ],
    );
}

#[test]
fn leaves_wide_path_calls_unresolved_without_losing_the_next_alias() {
    let segments = "'x','..',".repeat(10000);
    let settings =
        format!("export default {{ resolve: {{ alias: {{ '@': path.join({segments}'src'), 'ok': './src' }} }} }}");
    assert_imports(
        &[
            ("package.json", "{}"),
            ("vite.config.ts", &settings),
            ("src/money.ts", ""),
            ("src/App.vue", ""),
        ],
        "src/App.vue",
        &[("@/money", ""), ("ok/money", "src/money.ts")],
    );
}

#[test]
fn reads_the_aliases_of_a_webpack_chain() {
    let settings_text = r#"
        const resolve = (folder) => require("path").join(__dirname, folder)
        module.exports = { chainWebpack: (config) => {
            config.resolve.alias.set("@ui", resolve("src/ui")).set("@money", resolve("src/money"))
            config.resolve.alias["@api"] = resolve("src/api")
        } }"#;
    assert_imports(
        &[
            ("shop/package.json", "{}"),
            ("shop/vue.config.js", settings_text),
            ("shop/src/ui/PriceTag.vue", ""),
            ("shop/src/money.js", ""),
            ("shop/src/api/index.js", ""),
        ],
        "shop/src/main.js",
        &[
            ("@ui/PriceTag", "shop/src/ui/PriceTag.vue"),
            ("@money", "shop/src/money.js"),
            ("@api", "shop/src/api/index.js"),
            // Vue's command line tool brings this alias along
            ("@/money", "shop/src/money.js"),
        ],
    );
}

#[test]
fn skips_a_target_that_the_file_does_not_write_out() {
    assert_imports(
        &[
            ("package.json", "{}"),
            (
                "vite.config.ts",
                r#"export default { resolve: { alias: { "@": process.env.SOURCE_FOLDER, "~": loadFolder() } } }"#,
            ),
            ("src/money.ts", ""),
        ],
        "src/index.ts",
        &[("@/money", ""), ("~/money", "")],
    );
}

#[test]
fn follows_the_aliases_of_a_framework() {
    let kit_manifest = r#"{ "devDependencies": { "@sveltejs/kit": "2" } }"#;

    assert_imports(
        &[
            ("package.json", kit_manifest),
            ("src/lib/money.ts", ""),
            ("src/lib/index.ts", ""),
        ],
        "src/routes/+page.svelte",
        &[("$lib/money", "src/lib/money.ts"), ("$lib", "src/lib/index.ts")],
    );

    assert_imports(
        &[
            ("package.json", kit_manifest),
            (
                "svelte.config.js",
                r#"export default { kit: { files: { lib: "source/lib" } } }"#,
            ),
            ("source/lib/money.ts", ""),
        ],
        "source/routes/+page.svelte",
        &[("$lib/money", "source/lib/money.ts")],
    );

    // Nuxt looks below `app/` first and then at the root
    assert_imports(
        &[
            ("package.json", r#"{ "dependencies": { "nuxt": "4" } }"#),
            ("app/utils/money.ts", ""),
            ("server/orders.ts", ""),
            ("shared/prices.ts", ""),
        ],
        "app/pages/index.vue",
        &[
            ("~/utils/money", "app/utils/money.ts"),
            ("~~/server/orders", "server/orders.ts"),
            ("#shared/prices", "shared/prices.ts"),
        ],
    );
}

#[test]
fn keeps_the_aliases_of_two_apps_apart() {
    let to_settings = |folder: &str| format!(r#"export default {{ resolve: {{ alias: {{ "@": "/{folder}" }} }} }}"#);
    let (first_settings, second_settings) = (to_settings("src"), to_settings("client"));

    let files = [
        ("shop/package.json", "{}"),
        ("shop/vite.config.js", first_settings.as_str()),
        ("shop/src/money.ts", ""),
        ("admin/package.json", "{}"),
        ("admin/build/vite.config.js", second_settings.as_str()),
        ("admin/client/money.ts", ""),
    ];

    assert_imports(&files, "shop/src/index.ts", &[("@/money", "shop/src/money.ts")]);
    assert_imports(&files, "admin/client/index.ts", &[("@/money", "admin/client/money.ts")]);
    assert_imports(&files, "tools/index.ts", &[("@/money", "")]);
}

#[test]
fn follows_the_private_imports_of_a_manifest() {
    assert_imports(
        &[
            (
                "package.json",
                r##"{ "imports": { "#lib/*": "./source/lib/*", "#money": { "default": "./source/money.js" } } }"##,
            ),
            ("source/lib/orders.ts", ""),
            ("source/money.ts", ""),
        ],
        "source/index.ts",
        &[
            ("#lib/orders.ts", "source/lib/orders.ts"),
            ("#money", "source/money.ts"),
            ("#other", ""),
        ],
    );
}
