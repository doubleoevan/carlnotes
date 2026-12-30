//! Holds the objects of a project file. Each one has an identifier, and the other objects name it by that.

use std::borrow::Cow;
use std::collections::HashMap;

use crate::package_manifests::property_list::{PropertyDictionary, PropertyListReader, PropertyValue};

/// Lists the kinds of objects that say what a target builds. A file with thousands of settings for other tools keeps
/// only these.
const KEPT_KINDS: [&str; 17] = [
    "PBXBuildFile",
    "PBXFileReference",
    "PBXFileSystemSynchronizedBuildFileExceptionSet",
    "PBXFileSystemSynchronizedRootGroup",
    "PBXFrameworksBuildPhase",
    "PBXGroup",
    "PBXNativeTarget",
    "PBXProject",
    "PBXSourcesBuildPhase",
    "PBXTargetDependency",
    "PBXVariantGroup",
    "XCBuildConfiguration",
    "XCConfigurationList",
    "XCLocalSwiftPackageReference",
    "XCRemoteSwiftPackageReference",
    "XCSwiftPackageProductDependency",
    "XCVersionGroup",
];

/// Holds the objects of one project file.
#[derive(Debug, Default)]
pub struct ProjectObjects<'text> {
    /// Finds an object by its identifier.
    objects: HashMap<Cow<'text, str>, PropertyDictionary<'text>>,
    /// Holds the identifier of the project itself.
    project_id: Option<Cow<'text, str>>,
}

impl<'text> ProjectObjects<'text> {
    /// Reads the text of a project file. Returns nothing if the text is no project file.
    pub fn read(source_text: &'text str) -> Option<Self> {
        let mut project_objects = Self::default();
        let mut list_reader = PropertyListReader::new(source_text);
        list_reader.read_entries(|list_reader, key, _| match key.as_ref() {
            "objects" => project_objects.read_objects(list_reader),

            // this entry names the project itself
            "rootObject" => {
                if let PropertyValue::Text(project_id) = list_reader.read_value()? {
                    project_objects.project_id = Some(project_id);
                }
                Some(())
            }
            _ => list_reader.read_value().map(|_| ()),
        })?;
        Some(project_objects)
    }

    /// Reads the objects one by one and keeps the ones that say what a target builds.
    fn read_objects(&mut self, list_reader: &mut PropertyListReader<'text>) -> Option<()> {
        list_reader.read_entries(|list_reader, object_id, _| {
            let PropertyValue::Dictionary(object) = list_reader.read_value()? else {
                return Some(());
            };

            // drop the other objects at once
            if object
                .text("isa")
                .is_some_and(|object_kind| KEPT_KINDS.contains(&object_kind))
            {
                self.objects.insert(object_id, object);
            }

            Some(())
        })
    }

    /// Returns the project itself.
    pub fn project(&self) -> Option<&PropertyDictionary<'text>> {
        self.objects.get(self.project_id.as_ref()?)
    }

    /// Returns the object of an identifier.
    pub fn object(&self, object_id: &str) -> Option<&PropertyDictionary<'text>> {
        self.objects.get(object_id)
    }

    /// Returns the object of an identifier if it is of a kind.
    pub fn object_of_kind(&self, object_id: &str, object_kind: &str) -> Option<&PropertyDictionary<'text>> {
        self.object(object_id)
            .filter(|object| object.text("isa") == Some(object_kind))
    }

    /// Lists the identifiers and the objects of some kinds, in no order.
    pub fn objects_of_kinds<'objects>(
        &'objects self,
        object_kinds: &'objects [&str],
    ) -> impl Iterator<Item = (&'objects str, &'objects PropertyDictionary<'text>)> {
        let has_kind = |object: &PropertyDictionary<'text>| {
            object
                .text("isa")
                .is_some_and(|object_kind| object_kinds.contains(&object_kind))
        };

        // name each object by its identifier
        self.objects
            .iter()
            .filter(move |(_, object)| has_kind(object))
            .map(|(object_id, object)| (object_id.as_ref(), object))
    }
}
