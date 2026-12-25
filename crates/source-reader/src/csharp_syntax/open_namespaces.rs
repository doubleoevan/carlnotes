//! Holds the namespaces around a position in a C# file with their full names. The parser and the scan of declarations
//! share them.

use crate::csharp_syntax::full_type_names::MAXIMUM_NAME_PARTS;
use crate::syntax_tree::BUILT_TEXT_RATIO;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::strip_whitespace;

/// Limits the bytes of a namespace's full name. Each namespace inside another one repeats the names around it. The
/// names of a full name have a limit too, because the read keeps the full name of each namespace around another one.
const MAXIMUM_NAMESPACE_BYTES: usize = 512;

/// Holds one namespace around a position in a file.
#[derive(Debug)]
struct OpenNamespace {
    /// Holds the full name.
    full_name: String,
    /// Marks the full name among the names of the C# files.
    name_id: FactId,
}

/// Lists the namespaces around a position in a file from the outer to the inner one.
#[derive(Debug)]
pub(super) struct OpenNamespaces {
    /// Holds each namespace.
    open_namespaces: Vec<OpenNamespace>,
    /// Counts the bytes that the full names of the file can still take.
    remaining_name_bytes: usize,
}

impl OpenNamespaces {
    /// Starts a file. The full names that it builds have a limit by its size.
    pub(super) fn new(source_text: &str) -> Self {
        Self {
            open_namespaces: Vec::new(),
            remaining_name_bytes: source_text.len() * BUILT_TEXT_RATIO,
        }
    }

    /// Opens a namespace and returns the index of its full name. The full name of an inner namespace starts with the
    /// name of the namespace around it. A namespace whose full name goes past a limit has no name.
    pub(super) fn open_namespace(&mut self, own_name: &str, intern_name: impl FnOnce(&str) -> FactId) -> FactId {
        let mut full_name = strip_whitespace(own_name);
        if let Some(outer_namespace) = self.open_namespaces.last()
            && !outer_namespace.full_name.is_empty()
        {
            full_name = format!("{}.{full_name}", outer_namespace.full_name);
        }

        // leave out a name that is too long
        let is_too_long = full_name.len() > MAXIMUM_NAMESPACE_BYTES.min(self.remaining_name_bytes);
        if is_too_long || full_name.split('.').count() > MAXIMUM_NAME_PARTS {
            full_name.clear();
        }
        self.remaining_name_bytes -= full_name.len();

        // keep the name for the namespaces inside
        let name_id = if full_name.is_empty() {
            NO_FACT
        } else {
            intern_name(&full_name)
        };
        self.open_namespaces.push(OpenNamespace { full_name, name_id });
        name_id
    }

    /// Leaves the innermost namespace.
    pub(super) fn close_namespace(&mut self) {
        self.open_namespaces.pop();
    }

    /// Says whether the position is outside every namespace.
    pub(super) fn is_empty(&self) -> bool {
        self.open_namespaces.is_empty()
    }

    /// Returns the mark of the innermost namespace's full name.
    pub(super) fn to_full_name_id(&self) -> FactId {
        self.open_namespaces
            .last()
            .map_or(NO_FACT, |open_namespace| open_namespace.name_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_the_names_of_a_file_by_its_size() {
        // a file of 20 bytes can build 200 bytes of names
        let mut open_namespaces = OpenNamespaces::new(&" ".repeat(20));
        let mut built_names = Vec::new();

        // open one namespace after the other
        for own_name in ["A".repeat(150), "B".repeat(60), "Shop".to_owned()] {
            open_namespaces.open_namespace(&own_name, |full_name| {
                built_names.push(full_name.to_owned());
                FactId::try_from(built_names.len()).unwrap_or(NO_FACT)
            });
            open_namespaces.close_namespace();
        }

        // expect the name that still fits after the one that does not
        assert_eq!(built_names, ["A".repeat(150), "Shop".to_owned()]);
        assert_eq!(open_namespaces.to_full_name_id(), NO_FACT);
    }

    #[test]
    fn joins_the_names_of_inner_namespaces() {
        let mut open_namespaces = OpenNamespaces::new(&" ".repeat(20));
        open_namespaces.open_namespace("Acme . Shop", |full_name| {
            assert_eq!(full_name, "Acme.Shop");
            1
        });

        // open a namespace inside the first one
        open_namespaces.open_namespace("Orders", |full_name| {
            assert_eq!(full_name, "Acme.Shop.Orders");
            2
        });

        // expect the outer name again after the inner namespace
        assert_eq!(open_namespaces.to_full_name_id(), 2);
        open_namespaces.close_namespace();
        assert_eq!(open_namespaces.to_full_name_id(), 1);
    }
}
