//! Names the components that a Nuxt app uses without an import, from their paths alone.
//!
//! `components/cart/ItemRow.vue` is `<CartItemRow>`. A folder that the file's name repeats counts once, so
//! `components/base/BaseButton.vue` is `<BaseButton>`. The names were compared with what Nuxt 4.7 writes for 12 apps.

use std::collections::{BTreeSet, HashMap};

use crate::repository_path::{strip_folder, to_file_name, to_folder, to_folder_chain};

/// Lists the endings of a file that can be a component.
const COMPONENT_ENDINGS: [&str; 6] = [".vue", ".ts", ".js", ".tsx", ".jsx", ".mjs"];

/// Lists the folders whose components have no part of the folder in their names. The first match counts.
const COMPONENT_FOLDERS: [&str; 3] = ["components/islands", "components/global", "components"];

/// Holds the components of every Nuxt app.
#[derive(Default)]
pub struct NuxtComponents {
    /// Lists the components below each app's folder.
    apps_by_folder: HashMap<String, AppComponents>,
}

/// Holds the components of one app.
#[derive(Default)]
struct AppComponents {
    /// Lists the paths by the name that Nuxt gives them, without dashes and in lower case. A component for the browser
    /// and one for the server can share a name.
    paths_by_full_name: HashMap<String, Vec<String>>,
    /// Lists the paths by the file's name alone, which an app can choose with `pathPrefix: false`.
    paths_by_file_name: HashMap<String, Vec<String>>,
}

impl NuxtComponents {
    /// Lists the components below each folder that Nuxt searches, such as `app` or the app's root.
    pub fn read(paths: &[String], source_folders: &BTreeSet<String>) -> Self {
        let mut nuxt_components = Self::default();
        for path in paths {
            let Some((source_folder, component_path)) = find_component_path(path, source_folders) else {
                continue;
            };
            let (full_name, file_name) = to_component_names(component_path);

            // a file with no name of its own, such as `components/index.ts`, is no component
            if full_name.is_empty() {
                continue;
            }

            // a layer's component belongs to the layer and to the app around it
            for app_folder in std::iter::once(source_folder).chain(find_outer_app(source_folder)) {
                let app_components = nuxt_components.apps_by_folder.entry(app_folder.to_owned()).or_default();

                // A full match already wins every lookup of that same filename.
                app_components
                    .paths_by_full_name
                    .entry(full_name.clone())
                    .or_default()
                    .push(path.clone());
                // Index shorter names only when the folder adds a prefix.
                if file_name != full_name {
                    // Allow the short form only for a unique owner.
                    app_components
                        .paths_by_file_name
                        .entry(file_name.clone())
                        .or_default()
                        .push(path.clone());
                }
            }
        }

        nuxt_components
    }

    /// Finds the files that a tag without an import stands for. The nearest app that has the name decides.
    pub fn find(&self, importer_folder: &str, tag_name: &str) -> &[String] {
        let written_name = to_flat_name(tag_name);
        let names = [
            written_name.as_str(),
            written_name.strip_prefix("lazy").unwrap_or_default(),
        ];

        // look for the whole name first, then for the file's name alone
        for app_components in to_folder_chain(importer_folder).filter_map(|folder| self.apps_by_folder.get(folder)) {
            for name in names.into_iter().filter(|name| !name.is_empty()) {
                if let Some(paths) = app_components.paths_by_full_name.get(name) {
                    return paths;
                }

                // the file's name alone has to lead to one file
                if let Some(paths @ [_]) = app_components.paths_by_file_name.get(name).map(Vec::as_slice) {
                    return paths;
                }
            }
        }
        &[]
    }
}

/// Returns the folder of the app that a folder such as `shop/layers/checkout/app` belongs to.
fn find_outer_app(source_folder: &str) -> Option<&str> {
    let layers_folder = to_folder_chain(source_folder).find(|folder| to_file_name(folder) == "layers")?;
    Some(to_folder(layers_folder))
}

/// Returns the folder that Nuxt searches and the path below its components, or nothing for any other file.
fn find_component_path<'path>(
    path: &'path str,
    source_folders: &'path BTreeSet<String>,
) -> Option<(&'path str, &'path str)> {
    let file_stem = COMPONENT_ENDINGS.iter().find_map(|ending| path.strip_suffix(ending))?;
    let is_other_file = [".d", ".stories", ".spec", ".test", "ixin"]
        .iter()
        .any(|stem_end| file_stem.ends_with(stem_end));
    if is_other_file {
        return None;
    }

    // take the nearest folder, because an app can stand below another one
    let source_folder = to_folder_chain(to_folder(path)).find(|folder| source_folders.contains(*folder))?;
    let path_below = strip_folder(file_stem, source_folder)?;
    COMPONENT_FOLDERS
        .iter()
        .find_map(|component_folder| strip_folder(path_below, component_folder))
        .map(|component_path| (source_folder, component_path))
}

/// Returns the name that Nuxt gives a component, and the name of its file alone.
fn to_component_names(component_path: &str) -> (String, String) {
    let mut file_stem = to_file_name(component_path);
    for mode in [".client", ".server", ".global", ".island"] {
        file_stem = file_stem.strip_suffix(mode).unwrap_or(file_stem);
    }

    // an index file takes the name of its folder
    let is_index = file_stem.eq_ignore_ascii_case("index");
    let file_words = list_words(if is_index {
        ""
    } else {
        file_stem
    });

    let folder_words: Vec<String> = list_words(to_folder(component_path))
        .into_iter()
        .filter(|word| !(word.starts_with('(') && word.ends_with(')')))
        .collect();

    // leave out the last folders if the file's name starts with them
    let mut kept_length = folder_words.len();
    for index in (0..folder_words.len()).rev() {
        let repeats_folder = file_words.starts_with(&folder_words[index..]);

        let repeats_twice =
            file_words == folder_words[index..=index] && folder_words.get(index + 1) == folder_words.get(index);
        if repeats_folder || repeats_twice {
            kept_length = index;
        }
    }

    let file_name = if is_index {
        to_flat_name(to_file_name(to_folder(component_path)))
    } else {
        file_words.concat()
    };
    (folder_words[..kept_length].concat() + &file_words.concat(), file_name)
}

/// Returns a name without its dashes and in lower case, because `<item-row>` and `<ItemRow>` are one component.
fn to_flat_name(name: &str) -> String {
    name.replace(['-', '_'], "").to_lowercase()
}

/// Splits a path or a name into its words in lower case. `SVGIcon` is `svg` and `icon`.
fn list_words(name: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut was_upper_case = None;

    for letter in name.chars() {
        if matches!(letter, '-' | '_' | '/' | '.') {
            words.push(String::new());
            was_upper_case = None;
            continue;
        }

        // a capital behind a small letter starts a word, and so does the last capital of a row
        let is_upper_case = (!letter.is_numeric()).then(|| letter.is_uppercase());
        let current_length = words.last().map_or(0, |word| word.chars().count());
        if was_upper_case == Some(false) && is_upper_case == Some(true) {
            words.push(String::new());
        } else if was_upper_case == Some(true) && is_upper_case == Some(false) && current_length > 1 {
            let last_letter = words.last_mut().and_then(String::pop);
            words.push(last_letter.into_iter().collect());
        }

        if let Some(word) = words.last_mut() {
            word.extend(letter.to_lowercase());
        }
        was_upper_case = is_upper_case;
    }
    words.retain(|word| !word.is_empty());
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads one app at the repository's root with components below `app/` and `components/`.
    fn to_components(paths: &[&str]) -> NuxtComponents {
        let paths: Vec<String> = paths.iter().map(|path| (*path).to_owned()).collect();
        NuxtComponents::read(&paths, &BTreeSet::from([String::new(), "app".to_owned()]))
    }

    #[test]
    fn names_components_as_nuxt_does() {
        for (path, tag_name) in [
            ("app/components/cart/ItemRow.vue", "CartItemRow"),
            ("app/components/cart/ItemRow.vue", "cart-item-row"),
            ("app/components/cart/ItemRow.vue", "LazyCartItemRow"),
            ("components/base/BaseButton.vue", "BaseButton"),
            ("components/Order/order-list/OrderListRow.vue", "OrderListRow"),
            ("components/order/index.vue", "Order"),
            ("components/order/Index.vue", "Order"),
            ("components/icons/SVGIcon.vue", "IconsSVGIcon"),
            ("components/(shop)/PriceTag.vue", "PriceTag"),
            ("components/Map.client.vue", "Map"),
            ("components/global/PageTitle.vue", "PageTitle"),
            ("components/islands/StockCount.vue", "StockCount"),
            ("components/chart/line-chart.ts", "ChartLineChart"),
            // `pathPrefix: false` leaves the folders out
            ("components/cart/ItemRow.vue", "ItemRow"),
        ] {
            assert_eq!(to_components(&[path]).find("app/pages", tag_name), [path], "{tag_name}");
        }
    }

    #[test]
    fn finds_the_components_of_a_layer() {
        let paths = ["layers/checkout/components/PayButton.vue".to_owned()];
        let source_folders = BTreeSet::from([String::new(), "layers/checkout".to_owned()]);
        let nuxt_components = NuxtComponents::read(&paths, &source_folders);

        for importer_folder in ["app/pages", "layers/checkout/pages"] {
            assert_eq!(
                nuxt_components.find(importer_folder, "PayButton"),
                paths,
                "{importer_folder}"
            );
        }
    }

    #[test]
    fn finds_nothing_for_another_name() {
        let nuxt_components = to_components(&[
            "components/cart/ItemRow.vue",
            "components/order/ItemRow.vue",
            "components/ItemRow.stories.ts",
            "components/cartMixin.ts",
            "pages/OrderPage.vue",
        ]);

        for tag_name in ["ItemRow", "ItemRowStories", "CartMixin", "OrderPage", "div", "Lazy"] {
            assert!(nuxt_components.find("pages", tag_name).is_empty(), "{tag_name}");
        }
    }

    #[test]
    fn keeps_the_browser_and_the_server_part_of_one_component() {
        let paths = ["components/AccountMenu.client.vue", "components/AccountMenu.server.vue"];
        assert_eq!(to_components(&paths).find("pages", "AccountMenu"), paths);
    }
}
