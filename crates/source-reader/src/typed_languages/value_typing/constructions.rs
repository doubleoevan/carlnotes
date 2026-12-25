//! Finds what a construction of one file makes.

use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

impl FileTyping<'_, '_> {
    /// Finds what a construction makes. The map records the call under the constructed type's own name.
    pub(crate) fn find_construction(&mut self, written_name: FactId) -> OperationResolution {
        // find the type that the written name stands for
        let link_index = self.file_scope.link_index;
        let resolved_type = self.file_scope.resolve_type(written_name);
        let (mut constructed_type, alias_file) = (resolved_type.value_type, resolved_type.alias_file);
        if constructed_type.base_type.is_none() {
            constructed_type.base_type = self.file_scope.find_unlisted_type(written_name);
        }

        // a name that stands for no type constructs nothing
        let mut operation_resolution = OperationResolution::new(ValueType::NONE);
        if constructed_type.base_type.is_none() {
            return operation_resolution;
        }

        // mark the construction. its result is a value of the type and never the type's own name
        operation_resolution.is_construction = true;
        operation_resolution.value_type = ValueType {
            is_type_name: false,
            ..constructed_type
        };

        // record the call under the own name of a declared type of the read. a type of another part of a split read
        // gets no call
        if let Some(project_type) = constructed_type
            .base_type
            .to_project()
            .filter(|type_id| !link_index.project_types.is_unread(*type_id))
            .and_then(|type_id| link_index.project_types.get(type_id))
        {
            operation_resolution.call_name = link_index.to_called_name(project_type.name);

            // record a construction through a type alias under the file that declares the alias
            let is_aliased = alias_file != NO_FACT;
            operation_resolution.call_file = if is_aliased {
                alias_file
            } else {
                project_type.file_id
            };
        }

        // a type outside the read has a value but no call
        operation_resolution
    }
}
