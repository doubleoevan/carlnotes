//! Reads a .NET build file as written: a `.csproj`, a `.props`, `.targets` or `.projitems` file that projects import,
//! and a `packages.config`. No property is resolved, no condition is evaluated and no file is imported.

mod build_items;

use quick_xml::escape::resolve_xml_entity;
use quick_xml::events::{BytesRef, BytesStart, Event};
use quick_xml::{Reader, XmlVersion};

use crate::package_manifests::dotnet_build_file::build_items::OpenItem;
pub use crate::package_manifests::dotnet_build_file::build_items::is_true;
use crate::package_manifests::line_counter::LineCounter;
use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::build_files::dotnet_build_file_rows::{DotnetBuildFile, DotnetImport, DotnetProperty};
use crate::syntax_tree::BUILT_TEXT_RATIO;

/// Limits how deep the reader follows nested elements. The reader stops at a deeper element and keeps the rows
/// before it.
const MAXIMUM_ELEMENT_DEPTH: usize = 128;

/// Limits the rows of each list of one file. A central file of a large repository has a few hundred.
const MAXIMUM_ROWS: usize = 5_000;

/// Limits the length of a value in bytes. A longer value, such as the notes of a release, says nothing about a
/// version or a path.
const MAXIMUM_VALUE_BYTES: usize = 1_024;

/// Says what the children of an open group are.
#[derive(Clone, Copy, Eq, PartialEq)]
enum GroupKind {
    /// Marks a `PropertyGroup`. Each child is a property.
    Properties,
    /// Marks an `ItemGroup`. Each child is an item.
    Items,
}

/// Holds the condition of an open element.
struct OpenCondition {
    /// Holds the element's depth.
    element_depth: usize,
    /// Holds the condition with those of the elements around it. An empty text is a condition that is not known.
    condition_text: String,
}

/// Holds what the reader knows while it reads one file.
struct BuildFileReader<'file> {
    /// Holds the rows that the reader has read.
    build_file: DotnetBuildFile,
    /// Says whether the root element is one that a build file has.
    has_known_root: bool,
    /// Counts the open elements.
    element_depth: usize,
    /// Holds the depth of the outermost open element whose content the reader passes over.
    skipped_depth: Option<usize>,
    /// Lists the conditions of the open elements, the outermost first.
    open_conditions: Vec<OpenCondition>,
    /// Counts the bytes of text that the rows can still repeat. One condition can cover thousands of rows, and one
    /// version can belong to thousands of names.
    remaining_text_bytes: usize,
    /// Counts the rows that all build files of the snapshot can still have together.
    row_budget: &'file mut ReadBudget,
    /// Holds the open group and its depth.
    open_group: Option<(GroupKind, usize)>,
    /// Holds the item that is being read.
    open_item: Option<OpenItem>,
    /// Holds the property that is being read.
    open_property: Option<DotnetProperty>,
    /// Holds the text of the innermost open element.
    element_text: String,
    /// Finds the line of each element.
    line_counter: LineCounter<'file>,
}

/// Reads a .NET build file. Returns nothing if the root element is no root of a build file. The rows end too early once
/// the build files of the snapshot have used the budget up.
pub fn read_dotnet_build_file(file_path: &str, xml_text: &str, row_budget: &mut ReadBudget) -> Option<DotnetBuildFile> {
    let mut xml_reader = Reader::from_str(xml_text);
    let mut build_file_reader = BuildFileReader {
        build_file: DotnetBuildFile {
            path: file_path.to_owned(),
            ..DotnetBuildFile::default()
        },
        has_known_root: false,
        element_depth: 0,
        skipped_depth: None,
        open_conditions: Vec::new(),
        remaining_text_bytes: xml_text.len() * BUILT_TEXT_RATIO,
        row_budget,
        open_group: None,
        open_item: None,
        open_property: None,
        element_text: String::new(),
        line_counter: LineCounter::new(xml_text),
    };
    let mut event_start;
    loop {
        // read one tag or text. stop at broken XML and keep the rows before it
        event_start = usize::try_from(xml_reader.buffer_position()).unwrap_or(usize::MAX);
        let Ok(xml_event) = xml_reader.read_event() else {
            break;
        };
        let can_go_on = match xml_event {
            Event::Start(xml_element) => build_file_reader.open_element(&xml_element, event_start),
            Event::Empty(xml_element) => {
                let is_open = build_file_reader.open_element(&xml_element, event_start);
                is_open && build_file_reader.close_element(xml_element.local_name().into_inner())
            }
            Event::End(xml_element) => build_file_reader.close_element(xml_element.local_name().into_inner()),
            Event::Text(xml_text) => build_file_reader.add_text(&xml_text),
            Event::CData(xml_text) => build_file_reader.add_text(&xml_text),
            Event::GeneralRef(xml_reference) => build_file_reader.add_reference(&xml_reference),
            Event::Eof => false,
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => true,
        };
        if !can_go_on {
            break;
        }
    }

    // a root element that is still open means that the reader stopped too early
    if build_file_reader.element_depth > 0 {
        let last_line = build_file_reader.line_counter.to_line(event_start);
        build_file_reader.build_file.first_unread_line.get_or_insert(last_line);
    }
    build_file_reader.has_known_root.then_some(build_file_reader.build_file)
}

impl BuildFileReader<'_> {
    /// Opens an element. Says whether the reader goes on. It stops at a root element of another kind of file and at an
    /// element past the depth limit.
    fn open_element(&mut self, xml_element: &BytesStart<'_>, element_start: usize) -> bool {
        // read the root element
        let element_name = xml_element.local_name().into_inner();
        if self.element_depth == 0 {
            self.has_known_root = matches!(element_name, "Project" | "packages");
            self.build_file.sdk = read_attribute(xml_element, "Sdk");
            self.element_depth = 1;
            return self.has_known_root;
        }

        // stop at hostile nesting
        if self.element_depth >= MAXIMUM_ELEMENT_DEPTH {
            return false;
        }

        // count an element inside a skipped one and read nothing of it
        self.element_depth += 1;
        self.element_text.clear();
        if self.skipped_depth.is_some() {
            return true;
        }

        // remember the condition, then read the element by the group around it
        self.open_condition(xml_element);
        let element_line = self.line_counter.to_line(element_start);
        match self.open_group {
            None => self.open_build_element(xml_element, element_line),
            Some((group_kind, group_depth)) if self.element_depth == group_depth + 1 => match group_kind {
                GroupKind::Items => self.open_item(xml_element, element_line),
                GroupKind::Properties => {
                    self.open_property = Some(DotnetProperty {
                        name: element_name.to_owned(),
                        line: element_line,
                        ..DotnetProperty::default()
                    });
                }
            },
            // an element inside an item says something about the item. nothing below it does
            Some((GroupKind::Items, group_depth)) if self.element_depth == group_depth + 2 => {}
            Some(_) => self.skipped_depth = Some(self.element_depth),
        }
        true
    }

    /// Adds the condition of an element to those of the elements around it. An `Otherwise` writes no condition, but the
    /// `When` elements before it can leave it out.
    fn open_condition(&mut self, xml_element: &BytesStart<'_>) {
        let own_condition = match xml_element.local_name().into_inner() {
            "Otherwise" => Some(String::new()),
            _ => read_condition(xml_element),
        };
        let Some(own_condition) = own_condition else {
            return;
        };

        // join it with the ones around it. a condition that is not known stays so
        let condition_text = match self.open_conditions.last() {
            Some(outer_condition) if outer_condition.condition_text.is_empty() || own_condition.is_empty() => {
                String::new()
            }
            Some(outer_condition) => format!("({}) And ({own_condition})", outer_condition.condition_text),
            None => own_condition,
        };
        let is_short = condition_text.len() <= MAXIMUM_VALUE_BYTES;
        self.open_conditions.push(OpenCondition {
            element_depth: self.element_depth,
            condition_text: if is_short {
                condition_text
            } else {
                String::new()
            },
        });
    }

    /// Returns the condition of the row that is closing, or nothing if no condition can leave it out.
    fn take_condition(&mut self) -> Option<String> {
        let condition_text = self.open_conditions.last()?.condition_text.clone();
        let is_within_limit = self.spend_text(condition_text.len());
        // an empty text says that the condition is not known
        Some(if is_within_limit {
            condition_text
        } else {
            String::new()
        })
    }

    /// Takes the bytes of a repeated text from what is left. Says no if they are more.
    fn spend_text(&mut self, text_bytes: usize) -> bool {
        let remaining_text_bytes = self.remaining_text_bytes.checked_sub(text_bytes);
        self.remaining_text_bytes = remaining_text_bytes.unwrap_or(self.remaining_text_bytes);
        remaining_text_bytes.is_some()
    }

    /// Reads an element that is in no group. A target runs commands at build time, so nothing in it counts.
    fn open_build_element(&mut self, xml_element: &BytesStart<'_>, element_line: usize) {
        match xml_element.local_name().into_inner() {
            "PropertyGroup" => self.open_group = Some((GroupKind::Properties, self.element_depth)),
            "ItemGroup" => self.open_group = Some((GroupKind::Items, self.element_depth)),
            "Import" => self.add_import(xml_element, element_line),
            "Sdk" => {
                if self.build_file.sdk.is_none() {
                    self.build_file.sdk = read_attribute(xml_element, "Name");
                }
            }
            "package" => self.add_configured_package(xml_element, element_line),
            // these elements hold groups of their own
            "ImportGroup" | "Choose" | "When" | "Otherwise" => {}
            _ => self.skipped_depth = Some(self.element_depth),
        }
    }

    /// Adds the file that an `<Import>` names. A file of an SDK is no file of the repository, and it names the SDK of
    /// a project that has no `Sdk` attribute.
    fn add_import(&mut self, xml_element: &BytesStart<'_>, element_line: usize) {
        if let Some(sdk_name) = read_attribute(xml_element, "Sdk") {
            self.build_file.sdk.get_or_insert(sdk_name);
            return;
        }

        // stop once the list or the snapshot is full
        let Some(imported_path) = read_attribute(xml_element, "Project") else {
            return;
        };
        let file_imports = &mut self.build_file.source_items.imports;
        if file_imports.len() >= MAXIMUM_ROWS || !self.row_budget.spend_text(imported_path.len()) {
            self.build_file.first_unread_line.get_or_insert(element_line);
            return;
        }

        // remember how many properties are set before the import. an imported file can use them
        file_imports.push(DotnetImport {
            path: imported_path,
            property_count: self.build_file.properties.len(),
            line: element_line,
        });
    }

    /// Closes the innermost element and adds the row that it holds. Always says that the reader goes on.
    fn close_element(&mut self, element_name: &str) -> bool {
        let closed_depth = self.element_depth;
        self.element_depth = self.element_depth.saturating_sub(1);
        if self.skipped_depth.is_none() {
            self.close_read_element(element_name, closed_depth);
        }

        // go on after a skipped element and after a condition
        self.element_text.clear();
        self.skipped_depth = self.skipped_depth.filter(|skipped_depth| *skipped_depth < closed_depth);
        self.open_conditions
            .pop_if(|open_condition| open_condition.element_depth >= closed_depth);
        true
    }

    /// Adds the row of an element that the reader did not skip.
    fn close_read_element(&mut self, element_name: &str, closed_depth: usize) {
        let Some((group_kind, group_depth)) = self.open_group else {
            return;
        };
        match (group_kind, closed_depth - group_depth) {
            (_, 0) => self.open_group = None,
            (GroupKind::Properties, _) => self.close_property(),
            (GroupKind::Items, 1) => self.close_item(),
            (GroupKind::Items, _) => self.read_item_field(element_name, closed_depth),
        }
    }

    /// Adds the property that is closing. A value that is too long is dropped.
    fn close_property(&mut self) {
        let property_value = self.element_text.trim();
        let Some(open_property) = self.open_property.take() else {
            return;
        };
        if property_value.len() > MAXIMUM_VALUE_BYTES {
            return;
        }

        // stop once the list or the snapshot is full
        let value_text = property_value.to_owned();
        let condition_text = self.take_condition();
        let text_bytes = open_property.name.len() + value_text.len() + condition_text.as_ref().map_or(0, String::len);
        if self.build_file.properties.len() >= MAXIMUM_ROWS || !self.row_budget.spend_text(text_bytes) {
            self.build_file.first_unread_line.get_or_insert(open_property.line);
            return;
        }
        self.build_file.properties.push(DotnetProperty {
            value: value_text,
            condition: condition_text,
            ..open_property
        });
    }

    /// Adds text to the innermost element. Always says that the reader goes on.
    fn add_text(&mut self, xml_text: &str) -> bool {
        if self.open_group.is_some() && self.skipped_depth.is_none() {
            self.element_text.push_str(xml_text);
        }
        true
    }

    /// Adds a reference such as `&amp;` or `&#38;` to the innermost element. Only a character reference and the five
    /// entities that XML defines are resolved. Any other entity stays as written.
    fn add_reference(&mut self, xml_reference: &BytesRef<'_>) -> bool {
        let referenced_character = xml_reference.resolve_char_ref().ok().flatten();
        match (referenced_character, resolve_xml_entity(xml_reference)) {
            (Some(referenced_character), _) => self.add_text(referenced_character.encode_utf8(&mut [0; 4])),
            (None, Some(entity_text)) => self.add_text(entity_text),
            (None, None) => self.add_text(&format!("&{};", &**xml_reference)),
        }
    }
}

/// Reads an attribute of an element. An empty or broken value and a value that is too long count as no attribute.
fn read_attribute(xml_element: &BytesStart<'_>, attribute_name: &str) -> Option<String> {
    find_attribute(xml_element, attribute_name).and_then(|attribute_value| to_written(&attribute_value))
}

/// Reads the condition of an element. A blank one always holds, so it counts as none. A condition that is too long is
/// returned as an empty text.
fn read_condition(xml_element: &BytesStart<'_>) -> Option<String> {
    let condition_text = find_attribute(xml_element, "Condition")?;
    let is_blank = condition_text.trim().is_empty();
    (!is_blank).then(|| to_written(&condition_text).unwrap_or_default())
}

/// Finds the value of an attribute, in any letter case. A broken value counts as none.
fn find_attribute(xml_element: &BytesStart<'_>, attribute_name: &str) -> Option<String> {
    let mut element_attributes = xml_element.attributes();
    let element_attributes = element_attributes.with_checks(false).flatten();
    let xml_attribute = element_attributes.into_iter().find(|xml_attribute| {
        let written_name = xml_attribute.key.local_name().into_inner();
        written_name.eq_ignore_ascii_case(attribute_name)
    })?;

    // resolve the entities of XML alone
    let attribute_value = xml_attribute.normalized_value(XmlVersion::Implicit1_0).ok()?;
    Some(attribute_value.into_owned())
}

/// Returns a value without the blanks around it, or nothing if it is empty or too long.
fn to_written(written_text: &str) -> Option<String> {
    let written_value = written_text.trim();
    (!written_value.is_empty() && written_value.len() <= MAXIMUM_VALUE_BYTES).then(|| written_value.to_owned())
}

#[cfg(test)]
mod tests;
