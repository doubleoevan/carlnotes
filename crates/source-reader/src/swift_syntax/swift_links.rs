//! Lists the files that the names of one Swift file lead to. An import adds no file by itself. A type that the file
//! names adds the file that declares it, and an extension the file of the type that it continues.

use crate::typed_languages::declared_names::MAXIMUM_CANDIDATE_FILES;
use crate::typed_languages::facts::to_fact_id;
use crate::typed_languages::file_links::FileLinks;
use crate::typed_languages::value_typing::FileTyping;

/// Adds the files of the types that a Swift file names and the files that continue one of its types.
pub(crate) fn add_swift_name_links<'paths>(
    file_typing: &mut FileTyping<'_, 'paths>,
    file_links: &mut FileLinks<'paths>,
) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    for type_use in &file_facts.type_uses {
        let resolved_type = file_typing.file_scope.resolve_type(type_use.name);

        // lead to every file that declares a part of it
        let declaring_files = resolved_type.file_ids.iter();
        file_links
            .referenced_paths
            .extend(declaring_files.map(|file_id| link_index.path(*file_id)));
    }

    // add the declaration that an extension continues, and some of the extensions of a type
    for local_type in 0..to_fact_id(file_facts.types.len()) {
        let type_id = file_typing.file_scope.to_type_id(local_type);
        let type_parts = link_index.project_types.list_type_parts(type_id).into_iter();

        // lead from each part of a type to the others
        let part_paths = type_parts
            .take(MAXIMUM_CANDIDATE_FILES)
            .map(|part_id| link_index.type_path(part_id));
        file_links.referenced_paths.extend(part_paths);
    }
}
