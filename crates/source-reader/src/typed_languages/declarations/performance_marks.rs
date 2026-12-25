//! Reads the marks that a Performance read gives a type and its members. The marks name a type that maps to database
//! rows, a relation that loads on its first read, a query whose rows come with their relations and a method that limits
//! its rows.

use std::collections::HashSet;

use crate::jvm_syntax::bean_names::{to_field_name, to_getter_name};
use crate::typed_languages::facts::{AnnotationFact, FactId, FetchMode};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::linked_rules::{NameSet, PerformanceLists};
use crate::typed_languages::project_types::{MEMBER_LAZY_RELATION, TypeMember};

/// Says whether an annotation of a declaration is one of a list's types. Only a Performance read has the lists.
pub(super) fn has_listed_annotation(
    file_scope: &mut FileScope<'_, '_>,
    annotation_facts: &[AnnotationFact],
    to_list: impl Fn(&PerformanceLists) -> &NameSet,
) -> bool {
    let Some(performance_lists) = file_scope.link_index.linked_rules.performance_lists.as_ref() else {
        return false;
    };

    // look for an annotation whose type the list holds
    let listed_types = to_list(performance_lists);
    annotation_facts.iter().any(|annotation_fact| {
        let annotation_type = file_scope.type_of_name(annotation_fact.name).base_type.to_outside();
        annotation_type.is_some_and(|type_name| listed_types.contains(&type_name))
    })
}

/// Says whether a member's annotations make it a relation that loads on its first read. A relation that loads for
/// many owners in one query is no lazy relation.
pub(super) fn is_lazy_relation(file_scope: &mut FileScope<'_, '_>, annotation_facts: &[AnnotationFact]) -> bool {
    let Some(performance_lists) = file_scope.link_index.linked_rules.performance_lists.as_ref() else {
        return false;
    };

    // read each annotation whose type is a class outside the selection
    let (mut is_lazy, mut is_batched) = (false, false);
    for annotation_fact in annotation_facts {
        let Some(annotation_type) = file_scope.type_of_name(annotation_fact.name).base_type.to_outside() else {
            continue;
        };

        // a to-many relation is lazy unless it says eager. a to-one relation is eager unless it says lazy
        is_lazy |= performance_lists.lazy_relation_types.contains(&annotation_type)
            && annotation_fact.fetch_mode != FetchMode::Eager;
        is_lazy |= performance_lists.eager_relation_types.contains(&annotation_type)
            && annotation_fact.fetch_mode == FetchMode::Lazy;
        is_batched |= performance_lists.batched_relation_types.contains(&annotation_type);
    }
    is_lazy && !is_batched
}

/// Says whether a repository method's rows come with their relations, through an entity graph or a query that joins and
/// fetches.
pub(super) fn fetches_relations(file_scope: &mut FileScope<'_, '_>, annotation_facts: &[AnnotationFact]) -> bool {
    let Some(performance_lists) = file_scope.link_index.linked_rules.performance_lists.as_ref() else {
        return false;
    };

    // look for an entity graph, or for a query whose text joins and fetches
    annotation_facts.iter().any(|annotation_fact| {
        let Some(annotation_type) = file_scope.type_of_name(annotation_fact.name).base_type.to_outside() else {
            return false;
        };
        performance_lists.fetching_types.contains(&annotation_type)
            || (annotation_fact.has_join_fetch && performance_lists.query_text_types.contains(&annotation_type))
    })
}

/// Says whether a method takes a parameter that limits the rows.
pub(super) fn has_bound_parameter(file_scope: &mut FileScope<'_, '_>, parameter_types: &[FactId]) -> bool {
    let Some(performance_lists) = file_scope.link_index.linked_rules.performance_lists.as_ref() else {
        return false;
    };

    // look for a parameter whose type limits the rows
    parameter_types.iter().any(|written_type| {
        let parameter_type = file_scope.type_of_written(*written_type).base_type.to_outside();
        parameter_type.is_some_and(|type_name| performance_lists.bound_types.contains(&type_name))
    })
}

/// Gives a lazy relation's mark to the field and to its getter. The annotation can sit on either one.
pub(super) fn share_relation_marks(file_scope: &FileScope<'_, '_>, type_members: &mut [TypeMember]) {
    // name the member that shares the mark of each lazy relation. a method has the true mark
    let name_table = &file_scope.link_index.name_table;
    let mut marked_names: HashSet<(FactId, bool)> = HashSet::new();
    let lazy_relations = type_members
        .iter()
        .filter(|type_member| type_member.flags & MEMBER_LAZY_RELATION != 0);
    for type_member in lazy_relations {
        // name the getter of a marked field
        let member_text = name_table.text(type_member.name);
        if !type_member.is_method() {
            if let Some(getter_name) = name_table.find(&to_getter_name(member_text)) {
                marked_names.insert((getter_name, true));
            }
            continue;
        }

        // name the field of a marked getter
        let field_name = to_field_name(member_text).and_then(|field_text| name_table.find(&field_text));
        if let Some(field_name) = field_name {
            marked_names.insert((field_name, false));
        }
    }

    // mark the members with those names
    for type_member in type_members {
        let is_method = type_member.is_method();
        if marked_names.contains(&(type_member.name, is_method)) {
            type_member.flags |= MEMBER_LAZY_RELATION;
        }
    }
}
