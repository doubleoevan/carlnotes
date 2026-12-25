//! Reads the items of a .NET build file: its packages, project references, usings and source files.

use quick_xml::events::BytesStart;

use crate::package_manifests::dotnet_build_file::{BuildFileReader, MAXIMUM_ROWS, read_attribute, to_written};
use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::build_files::dotnet_build_file_rows::{
    DotnetItemAction, DotnetPackage, DotnetPackageItemKind, DotnetUsing,
};

/// Holds an item that is being read.
pub(super) enum OpenItem {
    /// Holds a package item. Its name can list several packages.
    Package(DotnetPackage),
    /// Holds a `<Using>` item. Its name can list several namespaces.
    Using(DotnetUsing),
}

impl BuildFileReader<'_> {
    /// Opens an item. An item of a kind that says nothing about packages, names or source files is passed over. The
    /// build reads the names of items and of the fields inside them in any letter case.
    pub(super) fn open_item(&mut self, xml_element: &BytesStart<'_>, element_line: usize) {
        let item_name = xml_element.local_name().into_inner().to_ascii_lowercase();
        let item_kind = match item_name.as_str() {
            "packagereference" => DotnetPackageItemKind::PackageReference,
            "globalpackagereference" => DotnetPackageItemKind::GlobalPackageReference,
            "packageversion" => DotnetPackageItemKind::PackageVersion,
            _ => return self.open_source_item(&item_name, xml_element),
        };

        // read what the item does with its packages
        let Some((item_action, package_name)) = read_action(xml_element) else {
            self.skipped_depth = Some(self.element_depth);
            return;
        };
        self.open_item = Some(OpenItem::Package(DotnetPackage {
            item_kind,
            action: item_action,
            package_name,
            // a version can also be an element inside the item
            version: read_attribute(xml_element, "Version"),
            version_override: read_attribute(xml_element, "VersionOverride"),
            private_assets: read_attribute(xml_element, "PrivateAssets"),
            line: element_line,
            ..DotnetPackage::default()
        }));
    }

    /// Opens an item that says which source files or names a project has.
    fn open_source_item(&mut self, item_name: &str, xml_element: &BytesStart<'_>) {
        let source_items = &mut self.build_file.source_items;
        let item_action = read_action(xml_element);
        match (item_name, item_action) {
            ("using", Some((item_action, full_name))) if item_action != DotnetItemAction::Update => {
                self.open_item = Some(OpenItem::Using(DotnetUsing {
                    full_name,
                    alias: read_attribute(xml_element, "Alias"),
                    is_static: read_attribute(xml_element, "Static")
                        .is_some_and(|attribute_value| is_true(&attribute_value)),
                    is_removed: item_action == DotnetItemAction::Remove,
                }));
            }
            // list each path of the item. a path that another file adds first stays, even if this file removes it
            ("projectreference", Some((DotnetItemAction::Include, item_paths))) => {
                add_names(&mut source_items.project_references, &item_paths, self.row_budget);
            }
            ("compile", Some((DotnetItemAction::Include, item_paths))) => {
                add_names(&mut source_items.compiled_sources, &item_paths, self.row_budget);
            }
            _ => self.skipped_depth = Some(self.element_depth),
        }
    }

    /// Reads the element inside the open item that is closing. An element with a condition of its own has no known
    /// value, so its field gets an empty text.
    pub(super) fn read_item_field(&mut self, field_name: &str, field_depth: usize) {
        let inner_condition = self.open_conditions.last();
        let has_own_condition =
            inner_condition.is_some_and(|open_condition| open_condition.element_depth == field_depth);

        // read the value of the element
        let field_value = if has_own_condition {
            Some(String::new())
        } else {
            to_written(&self.element_text)
        };

        // set the field of the item that is open
        match (self.open_item.as_mut(), field_name.to_ascii_lowercase().as_str()) {
            (Some(OpenItem::Package(open_package)), "version") => open_package.version = field_value,
            (Some(OpenItem::Package(open_package)), "versionoverride") => open_package.version_override = field_value,
            (Some(OpenItem::Package(open_package)), "privateassets") => open_package.private_assets = field_value,
            (Some(OpenItem::Using(open_using)), "alias") => open_using.alias = field_value,
            (Some(OpenItem::Using(open_using)), "static") => {
                open_using.is_static = field_value.is_some_and(|field_text| is_true(&field_text));
            }
            _ => {}
        }
    }

    /// Adds one row for each name of the item that is closing.
    pub(super) fn close_item(&mut self) {
        match self.open_item.take() {
            Some(OpenItem::Package(open_package)) => self.add_packages(&open_package),
            Some(OpenItem::Using(open_using)) => self.add_usings(&open_using),
            None => {}
        }
    }

    /// Adds one row for each package that an item names. Each row repeats the item's version and condition.
    fn add_packages(&mut self, open_package: &DotnetPackage) {
        let package_fields = [
            &open_package.version,
            &open_package.version_override,
            &open_package.private_assets,
        ];
        let repeated_byte_count: usize = package_fields.into_iter().flatten().map(String::len).sum();
        for package_name in list_names(&open_package.package_name) {
            let condition_text = self.take_condition();
            let row_byte_count =
                package_name.len() + repeated_byte_count + condition_text.as_ref().map_or(0, String::len);

            // stop once the list or the snapshot is full or the rows repeat too much text
            let has_room = self.build_file.packages.len() < MAXIMUM_ROWS && self.row_budget.spend_text(row_byte_count);
            if !has_room || !self.spend_text(repeated_byte_count) {
                self.build_file.first_unread_line.get_or_insert(open_package.line);
                return;
            }
            self.build_file.packages.push(DotnetPackage {
                package_name: package_name.to_owned(),
                condition: condition_text,
                ..open_package.clone()
            });
        }
    }

    /// Adds one row for each namespace that an item names. Each row repeats the item's alias.
    fn add_usings(&mut self, open_using: &DotnetUsing) {
        let repeated_byte_count = open_using.alias.as_ref().map_or(0, String::len);
        let free_row_count = MAXIMUM_ROWS.saturating_sub(self.build_file.source_items.usings.len());
        for full_name in list_names(&open_using.full_name).take(free_row_count) {
            // stop once the snapshot is full or the rows repeat too much text
            let has_room = self.row_budget.spend_text(full_name.len() + repeated_byte_count);
            if !has_room || !self.spend_text(repeated_byte_count) {
                return;
            }
            self.build_file.source_items.usings.push(DotnetUsing {
                full_name: full_name.to_owned(),
                ..open_using.clone()
            });
        }
    }

    /// Adds a row of a `packages.config`. The file names the exact version of each package.
    pub(super) fn add_configured_package(&mut self, xml_element: &BytesStart<'_>, element_line: usize) {
        let Some(package_name) = read_attribute(xml_element, "id") else {
            return;
        };

        // stop once the list or the snapshot is full
        let version_text = read_attribute(xml_element, "version").map(|version_text| format!("[{version_text}]"));
        let row_byte_count = package_name.len() + version_text.as_ref().map_or(0, String::len);
        if self.build_file.packages.len() >= MAXIMUM_ROWS || !self.row_budget.spend_text(row_byte_count) {
            self.build_file.first_unread_line.get_or_insert(element_line);
            return;
        }

        // a package for development alone stays inside the project, as a package item with private assets does
        let is_development = read_attribute(xml_element, "developmentDependency")
            .is_some_and(|attribute_value| is_true(&attribute_value));
        self.build_file.packages.push(DotnetPackage {
            package_name,
            version: version_text,
            private_assets: is_development.then(|| "all".to_owned()),
            line: element_line,
            ..DotnetPackage::default()
        });
    }
}

/// Reads what an item does and the names that it does it with.
fn read_action(xml_element: &BytesStart<'_>) -> Option<(DotnetItemAction, String)> {
    [
        ("Include", DotnetItemAction::Include),
        ("Update", DotnetItemAction::Update),
        ("Remove", DotnetItemAction::Remove),
    ]
    .into_iter()
    .find_map(|(attribute_name, item_action)| Some((item_action, read_attribute(xml_element, attribute_name)?)))
}

/// Lists the names of an item. A semicolon separates two names.
fn list_names(item_names: &str) -> impl Iterator<Item = &str> {
    item_names
        .split(';')
        .map(str::trim)
        .filter(|item_name| !item_name.is_empty())
}

/// Adds each name of an item to a list, up to the limit of the list and of the snapshot.
fn add_names(listed_names: &mut Vec<String>, item_names: &str, row_budget: &mut ReadBudget) {
    let free_row_count = MAXIMUM_ROWS.saturating_sub(listed_names.len());
    let added_names = list_names(item_names)
        .take(free_row_count)
        .take_while(|item_name| row_budget.spend_text(item_name.len()));
    listed_names.extend(added_names.map(str::to_owned));
}

/// Says whether a value of a build file is true.
pub fn is_true(value_text: &str) -> bool {
    value_text.eq_ignore_ascii_case("true")
}
