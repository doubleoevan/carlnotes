//! Finds a type by its full name or by a dotted name that goes on from a namespace around the code.

use crate::csharp_syntax::package_types::to_full_name_text;
use crate::csharp_syntax::project_names::NAMESPACE_NAME;
use crate::csharp_syntax::type_names::{SearchRange, SearchedName, TYPE_SEARCH_RANGES};
use crate::csharp_syntax::visible_names::{NameScope, to_visible_namespace};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, ResolvedType};

/// Limits the names of one dotted name that a search reads as a namespace.
pub(crate) const MAXIMUM_NAME_PARTS: usize = 32;

impl<'link, 'paths> FileScope<'link, 'paths> {
    /// Finds a dotted name that goes on from a namespace around the code, such as `Billing.Invoice` inside `Acme.Shop`
    /// for `Acme.Billing.Invoice`.
    pub(super) fn find_in_enclosing_namespaces(
        &self,
        name_scope: &NameScope<'link>,
        dotted_text: &str,
        search_range: SearchRange,
    ) -> Option<ResolvedType<'paths>> {
        let link_index = self.link_index;
        let (first_text, _) = dotted_text.split_once('.')?;
        for visible_namespace in &name_scope.namespaces {
            let namespace_text = link_index.name_table.text(visible_namespace.name);

            // go on only if the first name is a namespace there
            let first_namespace = link_index
                .name_table
                .find(&to_full_name_text(namespace_text, first_text));
            if !first_namespace.is_some_and(|name_id| link_index.project_names.has_mark(name_id, NAMESPACE_NAME)) {
                continue;
            }

            // take the first namespace that leads to a type. the type lies in this namespace or in one inside it
            let full_name_text = to_full_name_text(namespace_text, dotted_text);
            let qualified_type = self.find_qualified_type(&full_name_text, namespace_text, search_range);
            if qualified_type.is_some() {
                return qualified_type;
            }
        }
        None
    }

    /// Finds the type that a full name stands for.
    pub(crate) fn find_type_by_full_name(&self, full_name_text: &str) -> ResolvedType<'paths> {
        let mut found_types = TYPE_SEARCH_RANGES
            .into_iter()
            .filter_map(|search_range| self.find_qualified_type(full_name_text, "", search_range));
        found_types.next().unwrap_or_else(ResolvedType::none)
    }

    /// Finds a type by its full name in the files of a range. The longest namespace that declares the next name wins.
    /// The name starts with an outer namespace, and no namespace around that one counts.
    fn find_qualified_type(
        &self,
        full_name_text: &str,
        outer_namespace: &str,
        search_range: SearchRange,
    ) -> Option<ResolvedType<'paths>> {
        let link_index = self.link_index;
        let name_dots = full_name_text.rmatch_indices('.').take(MAXIMUM_NAME_PARTS);
        let inner_dots = name_dots.take_while(|(namespace_end, _)| *namespace_end >= outer_namespace.len());
        for (namespace_end, _) in inner_dots {
            let namespace_text = full_name_text.get(..namespace_end).unwrap_or_default();
            let type_text = full_name_text.get(namespace_end + 1..).unwrap_or_default();

            // take only a name that a namespace has
            let namespace_name = link_index.name_table.find(namespace_text);
            let namespace_name = namespace_name
                .filter(|namespace_name| link_index.project_names.has_mark(*namespace_name, NAMESPACE_NAME));

            // find the names after the namespace as a type in it
            let namespace_type = namespace_name
                .and_then(|namespace_name| self.find_in_namespace(namespace_name, type_text, search_range));
            if namespace_type.is_some() {
                return namespace_type;
            }
        }

        // read the whole name as a type outside every namespace
        outer_namespace
            .is_empty()
            .then(|| self.find_in_namespace(NO_FACT, full_name_text, search_range))
            .flatten()
    }

    /// Finds a type of one namespace, with the types that it nests under the names after the first one.
    fn find_in_namespace(
        &self,
        namespace_name: FactId,
        type_text: &str,
        search_range: SearchRange,
    ) -> Option<ResolvedType<'paths>> {
        let link_index = self.link_index;
        let (first_text, rest_text) = type_text.split_once('.').unwrap_or((type_text, ""));
        let first_name = link_index.name_table.find(first_text)?;
        let name_scope = NameScope {
            namespaces: vec![to_visible_namespace(link_index, namespace_name, NO_FACT)],
            ..NameScope::default()
        };
        self.find_in_scope(&name_scope, SearchedName { first_name, rest_text }, search_range)
    }
}
