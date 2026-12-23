//! Reads what a `pom.xml` declares as written. Nothing is inherited, interpolated or imported.

mod pom_rows;

use quick_xml::Reader;
use quick_xml::escape::resolve_xml_entity;
use quick_xml::events::{BytesRef, Event};

use crate::package_manifests::line_counter::LineCounter;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::maven_pom_rows::{MavenDependency, MavenParent, MavenPom};

/// Limits how deep the reader follows nested elements. The reader stops at a deeper element and keeps the rows
/// before it. A real POM stays far below the limit.
const MAXIMUM_ELEMENT_DEPTH: usize = 128;

/// Holds the depth of the deepest element that the reader reads, which is a field of a managed dependency.
const DEEPEST_FIELD_DEPTH: usize = 5;

/// Names the path of the parent.
const PARENT_PATH: &str = "/project/parent";

/// Names the path of the properties.
const PROPERTIES_PATH: &str = "/project/properties";

/// Names the path of a dependency. A dependency of a profile, of the build or of a plugin has another path.
const DEPENDENCY_PATH: &str = "/project/dependencies/dependency";

/// Names the path of an entry of the dependency management.
const MANAGED_DEPENDENCY_PATH: &str = "/project/dependencyManagement/dependencies/dependency";

/// Names the path of the relocation.
const RELOCATION_PATH: &str = "/project/distributionManagement/relocation";

/// Holds what the reader knows while it reads one POM.
struct PomReader<'text> {
    /// Holds the rows that the reader has read.
    maven_pom: MavenPom,
    /// Says whether the root element is `project`.
    is_project: bool,
    /// Counts the open elements.
    element_depth: usize,
    /// Holds the names of the open elements down to the deepest field, each after a slash.
    element_path: String,
    /// Holds the text of the innermost open element.
    element_text: String,
    /// Holds the line of the element that opened last.
    element_line: usize,
    /// Holds the parent that is being read.
    open_parent: MavenParent,
    /// Holds the dependency that is being read.
    open_dependency: MavenDependency,
    /// Finds the line of each element.
    line_counter: LineCounter<'text>,
}

/// Reads a `pom.xml`. Returns nothing if the file's root element is not `project`.
pub fn read_maven_pom(pom_path: &str, pom_text: &str) -> Option<PackageManifest> {
    let mut xml_reader = Reader::from_str(pom_text);
    let mut pom_reader = PomReader {
        maven_pom: MavenPom {
            path: pom_path.to_owned(),
            ..MavenPom::default()
        },
        is_project: false,
        element_depth: 0,
        element_path: String::new(),
        element_text: String::new(),
        element_line: 0,
        open_parent: MavenParent::default(),
        open_dependency: MavenDependency::default(),
        line_counter: LineCounter::new(pom_text),
    };
    loop {
        // read one tag or text. stop at broken XML and keep the rows before it
        let event_start = usize::try_from(xml_reader.buffer_position()).unwrap_or(usize::MAX);
        let Ok(xml_event) = xml_reader.read_event() else {
            break;
        };
        let can_go_on = match xml_event {
            Event::Start(xml_element) => pom_reader.open_element(xml_element.local_name().into_inner(), event_start),
            Event::Empty(xml_element) => {
                let is_open = pom_reader.open_element(xml_element.local_name().into_inner(), event_start);
                is_open && pom_reader.close_element()
            }
            Event::End(_) => pom_reader.close_element(),
            Event::Text(xml_text) => pom_reader.add_text(&xml_text),
            Event::CData(xml_text) => pom_reader.add_text(&xml_text),
            Event::GeneralRef(xml_reference) => pom_reader.add_reference(&xml_reference),
            Event::Eof => false,
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => true,
        };
        if !can_go_on {
            break;
        }
    }
    let maven_pom = Box::new(pom_reader.maven_pom);
    pom_reader.is_project.then_some(PackageManifest::MavenPom(maven_pom))
}

impl PomReader<'_> {
    /// Opens an element. Says whether the reader goes on. It stops at a root element other than `project` and at an
    /// element past the depth limit.
    fn open_element(&mut self, element_name: &str, element_start: usize) -> bool {
        let is_other_root = self.element_depth == 0 && element_name != "project";
        if is_other_root || self.element_depth >= MAXIMUM_ELEMENT_DEPTH {
            return false;
        }

        // follow the element. an element below the deepest field is counted alone
        self.is_project = true;
        self.element_depth += 1;
        self.element_text.clear();
        if self.element_depth > DEEPEST_FIELD_DEPTH {
            return true;
        }

        // add the element to the path and start the row that the element holds
        self.element_path.push('/');
        self.element_path.push_str(element_name);
        self.element_line = self.line_counter.to_line(element_start);
        match self.element_path.as_str() {
            PARENT_PATH => {
                self.open_parent = MavenParent {
                    line: self.element_line,
                    ..MavenParent::default()
                };
            }
            DEPENDENCY_PATH | MANAGED_DEPENDENCY_PATH => {
                self.open_dependency = MavenDependency {
                    line: self.element_line,
                    ..MavenDependency::default()
                };
            }
            _ => {}
        }
        true
    }

    /// Closes the innermost element and reads what the element holds. Always says that the reader goes on.
    fn close_element(&mut self) -> bool {
        // take the element's text without the blanks around it
        let element_text = self.element_text.trim().to_owned();
        self.element_text.clear();
        if self.element_depth <= DEEPEST_FIELD_DEPTH {
            // read the element and drop its name from the path
            self.read_element(element_text);
            let parent_path_length = self.element_path.rfind('/').unwrap_or_default();
            self.element_path.truncate(parent_path_length);
        }
        self.element_depth = self.element_depth.saturating_sub(1);
        true
    }

    /// Adds text to the innermost element. Text below the deepest field is skipped. Always says that the reader
    /// goes on.
    fn add_text(&mut self, xml_text: &str) -> bool {
        if self.element_depth <= DEEPEST_FIELD_DEPTH {
            self.element_text.push_str(xml_text);
        }
        true
    }

    /// Adds a reference such as `&amp;` or `&#38;` to the innermost element. Only a character reference and the
    /// five entities that XML defines are resolved. Any other entity stays as written.
    fn add_reference(&mut self, xml_reference: &BytesRef<'_>) -> bool {
        let character = xml_reference.resolve_char_ref().ok().flatten();
        match (character, resolve_xml_entity(xml_reference)) {
            (Some(character), _) => self.add_text(character.encode_utf8(&mut [0; 4])),
            (None, Some(entity_text)) => self.add_text(entity_text),
            (None, None) => self.add_text(&format!("&{};", &**xml_reference)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads a POM and returns its rows.
    pub(super) fn read_pom(pom_text: &str) -> MavenPom {
        let Some(PackageManifest::MavenPom(maven_pom)) = read_maven_pom("pom.xml", pom_text) else {
            panic!("expected a pom.xml");
        };
        *maven_pom
    }

    #[test]
    fn returns_nothing_for_another_root_element() {
        for other_text in [
            "<settings><groupId>com.acme</groupId></settings>",
            "",
            "plain text",
            "<",
        ] {
            assert!(read_maven_pom("pom.xml", other_text).is_none(), "{other_text}");
        }
    }

    #[test]
    fn never_expands_an_entity_that_the_file_declares() {
        let maven_pom = read_pom(
            "<?xml version=\"1.0\"?>\n<!DOCTYPE project [\n  <!ENTITY one \"1111111111\">\n  \
             <!ENTITY many \"&one;&one;&one;&one;&one;&one;&one;&one;\">\n  \
             <!ENTITY secret SYSTEM \"file:///etc/passwd\">\n]>\n<project>\n<groupId>&many;</groupId>\n\
             <artifactId>&secret;</artifactId>\n</project>",
        );
        assert_eq!(
            (maven_pom.group_id.as_deref(), maven_pom.artifact_id.as_deref()),
            (Some("&many;"), Some("&secret;"))
        );
    }

    #[test]
    fn keeps_the_rows_before_broken_xml() {
        let maven_pom = read_pom("<project><groupId>com.acme</groupId><artifactId>freight</wrong><version>1</version>");
        assert_eq!(
            (
                maven_pom.group_id.as_deref(),
                maven_pom.artifact_id.as_deref(),
                maven_pom.version.as_deref()
            ),
            (Some("com.acme"), None, None)
        );
    }

    #[test]
    fn stops_at_hostile_nesting_and_keeps_the_rows_before_it() {
        // nest elements far deeper than a thread's stack could follow by recursion
        let dependency_text = "<dependencies><dependency><groupId>late</groupId><artifactId>late</artifactId></dependency>\
                          </dependencies>";
        let closed_nesting = format!("{}{}", "<deep>".repeat(100_000), "</deep>".repeat(100_000));
        let closed_pom = read_pom(&format!(
            "<project><groupId>com.acme</groupId>{closed_nesting}{dependency_text}</project>"
        ));
        let open_pom = read_pom(&format!(
            "<project><artifactId>freight</artifactId>{}",
            "<deep>".repeat(1_000_000)
        ));
        assert_eq!(
            (closed_pom.group_id.as_deref(), closed_pom.dependencies.len()),
            (Some("com.acme"), 0)
        );
        assert_eq!(open_pom.artifact_id.as_deref(), Some("freight"));

        // read an element at the depth limit and stop one element deeper
        let limit_nesting = format!(
            "{}{}",
            "<deep>".repeat(MAXIMUM_ELEMENT_DEPTH - 1),
            "</deep>".repeat(MAXIMUM_ELEMENT_DEPTH - 1)
        );
        let limit_pom = read_pom(&format!("<project>{limit_nesting}{dependency_text}</project>"));
        assert_eq!(limit_pom.dependencies.len(), 1);
    }
}
