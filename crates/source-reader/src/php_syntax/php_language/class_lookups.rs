//! Finds what the declarations of PHP say about a class: a scope, a relation, a facade, a table and a repository.

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::php_language::php_declarations::{EntityRelation, PhpDeclarations};
use crate::type_ref::TypeRef;
use crate::untyped_languages::link_index::LinkIndex;

impl PhpLanguage<'_> {
    /// Finds the method of a local scope by the key of the name that a query calls it by.
    pub(super) fn find_scope(&self, link_index: &LinkIndex<'_>, type_id: u32, called_name: FactId) -> Option<u32> {
        let named_scope = self
            .php_declarations
            .borrow()
            .scope_names
            .get(&called_name)
            .and_then(|scope_name| link_index.find_method(type_id, *scope_name));

        // look for a method that has the called name itself and an attribute that marks it as a scope
        named_scope.or_else(|| {
            let marked_scope = link_index
                .find_method(type_id, called_name)
                .filter(|_| !self.php_declarations.borrow().marked_scopes.is_empty());
            marked_scope.filter(|function_id| self.php_declarations.borrow().marked_scopes.contains(function_id))
        })
    }

    /// Finds the relation that a property or a getter of an entity leads to. A getter's name is a key.
    pub(super) fn find_entity_relation(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        member_name: FactId,
    ) -> Option<EntityRelation> {
        if self.php_declarations.borrow().entity_relations.is_empty() {
            return None;
        }

        // look at the entity itself before the classes that it extends
        self.find_inherited_declaration(link_index, type_id, |php_declarations, visited_type_id| {
            php_declarations
                .entity_relations
                .get(&(visited_type_id, member_name))
                .copied()
        })
    }

    /// Finds the class behind a facade.
    pub(super) fn find_facade_class(&self, link_index: &LinkIndex<'_>, type_id: u32) -> TypeRef {
        let facade_class = self.find_inherited_declaration(link_index, type_id, |php_declarations, visited_type_id| {
            php_declarations.facade_classes.get(&visited_type_id).copied()
        });
        facade_class.unwrap_or(TypeRef::NONE)
    }

    /// Finds the class of a table by the table's name. A plugin's name can stand before a dot, as in `Shop.Orders`.
    pub(super) fn find_table_class(&self, link_index: &LinkIndex<'_>, table_text: &str) -> Option<TypeRef> {
        let own_text = table_text.rsplit_once('.').map_or(table_text, |(_, own_text)| own_text);
        let table_name = link_index.name_table.find(own_text)?;
        let php_declarations = self.php_declarations.borrow();
        let table_class = php_declarations.table_classes.get(&table_name).copied();
        table_class.filter(|table_class| !table_class.is_none())
    }

    /// Finds the entity whose rows a repository reads.
    pub(super) fn find_repository_entity(&self, link_index: &LinkIndex<'_>, type_id: u32) -> TypeRef {
        let repository_entity =
            self.find_inherited_declaration(link_index, type_id, |php_declarations, visited_type_id| {
                php_declarations.repository_entities.get(&visited_type_id).copied()
            });
        repository_entity.unwrap_or(TypeRef::NONE)
    }

    /// Finds the repository that an entity names.
    pub(super) fn find_entity_repository(&self, type_id: u32) -> TypeRef {
        let php_declarations = self.php_declarations.borrow();
        let entity_repository = php_declarations.entity_repositories.get(&type_id);
        entity_repository.copied().unwrap_or(TypeRef::NONE)
    }

    /// Finds what the files declare for a type, or for the nearest type that it extends.
    fn find_inherited_declaration<Declared>(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        find_own_declaration: impl Fn(&PhpDeclarations, u32) -> Option<Declared>,
    ) -> Option<Declared> {
        let php_declarations = self.php_declarations.borrow();
        link_index.visit_type_and_ancestors(type_id, |visited_type_id, _| {
            find_own_declaration(&php_declarations, visited_type_id)
        })
    }
}
