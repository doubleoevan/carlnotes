//! Lists the uses of gems in one Ruby file: the constants, the `require` paths and the methods that a public gem
//! declares and no selected file does.
//! Ruby code never says which gem declares a name, so a use names every gem that lists the name.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use super::RubyLanguage;
use super::autoload_folders::RUBY_ENDING;
use super::constant_search::{ConstantPlace, ConstantSearch};
use super::file_roles::is_task_file;
use super::project_paths::ProjectPaths;
use super::written_constants::{WrittenConstant, list_module_names};
use crate::name_table::{FactId, NO_FACT};
use crate::repository_map::file_imports::MAXIMUM_CALLS;
use crate::repository_map::linked_results::PackageUse;
use crate::ruby_syntax::gem_contents::GEM_CONTENTS;
use crate::ruby_syntax::template_paths::is_template_path;
use crate::untyped_languages::facts::{Expression, OperationFact, to_fact_id};
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation, count_line_operations};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the function that loads a file of a gem.
const REQUIRE_FUNCTION: &str = "require";

/// Lists the signs that start a path outside every gem.
const PROJECT_PATH_STARTS: [char; 2] = ['.', '/'];

/// Names the method that creates an object of a class.
const CREATING_METHOD: &str = "new";

/// Limits the length of a used name. The one of a constant holds the modules around it.
const MAXIMUM_NAME_LENGTH: usize = 256;

/// Holds a constant that a gem declares.
struct GemConstant<'link> {
    /// Holds the constant as the code writes it.
    written_name: &'link str,
    /// Holds the constant with every module of the gem in front of it.
    full_name: String,
    /// Names the gems that list it.
    gem_names: &'static str,
}

/// Reads the uses of gems in one file.
struct GemUseReader<'typing, 'link, 'facts> {
    /// Finds the files of the project.
    project_paths: &'typing ProjectPaths,
    /// Holds the types of the file's values.
    file_typing: &'typing FileTyping<'link, 'facts>,
    /// Holds the constants of gems in the file, each by its value.
    gem_constants: HashMap<FactId, GemConstant<'link>>,
    /// Counts the operations of each line.
    operation_counts: HashMap<u32, usize>,
}

impl RubyLanguage<'_> {
    /// Lists the uses of a file in the order of their lines. A file that declares gems uses none.
    pub(super) fn list_gem_uses<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<PackageUse<'link>> {
        let file_path = file_typing.linked_file.path;
        if self.ruby_projects.is_gem_list(file_path) {
            return Vec::new();
        }

        // find the constants of gems first, because a call can name one
        let gem_use_reader = GemUseReader {
            project_paths: &self.ruby_declarations.borrow().project_paths,
            file_typing,
            gem_constants: self.find_gem_constants(file_typing),
            operation_counts: count_line_operations(used_operations),
        };

        // read each constant that no call on its line names
        let called_objects = used_operations
            .iter()
            .map(|used_operation| (used_operation.object_value, used_operation.operation_fact.line));
        let called_objects: HashSet<(FactId, u32)> = called_objects.collect();
        let file_operations = file_typing.file_facts.operations.iter();
        let constant_uses = file_operations
            .filter(|operation_fact| !called_objects.contains(&(operation_fact.expression, operation_fact.line)))
            .filter_map(|operation_fact| gem_use_reader.read_constant(*operation_fact));

        // read the calls
        let method_call_uses = used_operations
            .iter()
            .filter_map(|used_operation| gem_use_reader.read_call(used_operation));
        let mut package_uses: Vec<PackageUse<'link>> = constant_uses.chain(method_call_uses).collect();

        // sort the uses by line. if a template has too many, put its helpers last, because they say the least
        let has_late_helpers = is_template_path(file_path) && package_uses.len() > MAXIMUM_CALLS;
        package_uses.sort_by_key(|package_use| {
            (
                has_late_helpers && is_call_without_object(package_use),
                package_use.line,
            )
        });
        package_uses
    }

    /// Finds the constants of gems in a file, each by its value.
    fn find_gem_constants<'link>(&self, file_typing: &FileTyping<'link, '_>) -> HashMap<FactId, GemConstant<'link>> {
        let link_index = file_typing.link_index;
        let project_id = file_typing.linked_file.project_id;
        let file_values = file_typing.file_facts.expressions.iter().enumerate();
        file_values
            .filter_map(|(value_index, file_expression)| {
                let Expression::ConstantName {
                    constant_name,
                    namespace_name,
                } = *file_expression
                else {
                    return None;
                };

                // ask once for each constant, because the same one at another place is the same value
                let written_constant = WrittenConstant::new(link_index, constant_name, namespace_name);
                let gem_constant = find_gem_constant(written_constant)?;
                self.can_belong_to_gem(link_index, project_id, written_constant)
                    .then(|| (to_fact_id(value_index), gem_constant))
            })
            .collect()
    }

    /// Says whether a gem can declare a constant: the project declares no such one, or it only opens a module again that
    /// a gem declares.
    fn can_belong_to_gem(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        written_constant: WrittenConstant<'_>,
    ) -> bool {
        let ruby_declarations = self.ruby_declarations.borrow();
        let constant_search = ConstantSearch::new(link_index, &ruby_declarations);
        let Some(found_constant) = constant_search.find_constant(project_id, written_constant) else {
            return true;
        };

        // leave out a constant whose first part belongs to a module around the code
        if !written_constant.constant_name.starts_with(&found_constant.full_name) {
            return false;
        }

        // take a module that has no file of its own, and a missing part of a module
        let has_no_own_file = match &found_constant.constant_place {
            ConstantPlace::Module => true,
            ConstantPlace::Types(type_ids) => type_ids.iter().all(|type_id| link_index.type_path(*type_id).is_none()),
            ConstantPlace::Value(_) | ConstantPlace::Files(_) => false,
        };
        has_no_own_file || found_constant.missing_part.is_some()
    }
}

impl<'link> GemUseReader<'_, 'link, '_> {
    /// Reads a constant that no call is made on, such as a parent class.
    fn read_constant(&self, operation_fact: OperationFact) -> Option<PackageUse<'link>> {
        let gem_constant = self.gem_constants.get(&operation_fact.expression)?;
        Some(self.to_package_use(
            gem_constant.gem_names,
            gem_constant.written_name,
            gem_constant.full_name.clone().into(),
            operation_fact.line,
        ))
    }

    /// Reads a call of a method that a gem's class, an object of it or the gem itself has. A method of a class stands
    /// after a dot and one of an object after `#`, as the documentation of a gem writes them.
    fn read_call(&self, used_operation: &UsedOperation) -> Option<PackageUse<'link>> {
        let link_index = self.file_typing.link_index;
        let call_line = used_operation.operation_fact.line;
        let method_name = match used_operation.operation_kind {
            OperationKind::Creation => CREATING_METHOD,
            _ => link_index.name_table.text(used_operation.operation_name),
        };
        if method_name.len() > MAXIMUM_NAME_LENGTH {
            return None;
        }

        // read a call on a constant or on nothing
        if let Some(gem_constant) = self.gem_constants.get(&used_operation.object_value) {
            let api_name = format!("{}.{method_name}", gem_constant.full_name).into();
            return Some(self.to_package_use(gem_constant.gem_names, gem_constant.written_name, api_name, call_line));
        }
        if used_operation.is_function_call(self.file_typing) {
            return self.read_call_without_object(used_operation, method_name);
        }

        // leave out a call on a constant of the project
        let object_value = self.file_typing.file_facts.expression(used_operation.object_value);
        if matches!(object_value, Expression::ConstantName { .. }) {
            return None;
        }

        // read a call on an object whose class the code or a rule names
        let class_name = link_index
            .name_table
            .text(used_operation.find_outside_class(link_index)?);
        let (full_name, gem_names) = GEM_CONTENTS.find_constant(&[], class_name)?;
        let api_name = format!("{full_name}#{method_name}").into();
        Some(self.to_package_use(gem_names, class_name, api_name, call_line))
    }

    /// Reads a call with no object: a `require`, a function with the name of a constant such as `Nokogiri(page)`, or a
    /// method that a gem adds to the code outside every method, as in a class body, a routes file, a configuration or a
    /// template.
    fn read_call_without_object(
        &self,
        used_operation: &UsedOperation,
        method_name: &'link str,
    ) -> Option<PackageUse<'link>> {
        if method_name == REQUIRE_FUNCTION {
            return self.read_required_path(used_operation);
        }

        // leave out a method of the project
        let OperationFact {
            expression: call_value,
            line: call_line,
            function: outer_function,
            ..
        } = used_operation.operation_fact;
        if self.file_typing.called_function(call_value).is_some() {
            return None;
        }

        // read a function with the name of a constant in any code, and every other method only outside the methods
        if method_name.starts_with(char::is_uppercase) {
            let (_, gem_names) = GEM_CONTENTS.find_constant(&[], method_name)?;
            return Some(self.to_package_use(gem_names, method_name, method_name.into(), call_line));
        }
        let file_path = self.file_typing.linked_file.path;
        if outer_function != NO_FACT || is_task_file(file_path) {
            return None;
        }

        // find the gems that list the method for the kind of code
        let gem_names = if is_template_path(file_path) {
            GEM_CONTENTS.find_template_method(method_name)
        } else {
            GEM_CONTENTS.find_method(method_name)
        };
        Some(self.to_package_use(gem_names?, method_name, method_name.into(), call_line))
    }

    /// Reads the path that a `require` names, unless the project has the file.
    fn read_required_path(&self, used_operation: &UsedOperation) -> Option<PackageUse<'link>> {
        let FileTyping {
            link_index, file_facts, ..
        } = *self.file_typing;
        let path_value = file_facts.list_values(used_operation.argument_list).first()?;
        let Expression::Text(path_name) = file_facts.expression(*path_value) else {
            return None;
        };

        // look for the path in the gems, which leave out the ending
        let required_path = link_index.name_table.text(path_name);
        let gem_path = required_path.strip_suffix(RUBY_ENDING).unwrap_or(required_path);
        let gem_names = GEM_CONTENTS.find_required_path(gem_path)?;

        // look for a file of the project with the same path
        let own_file = || {
            let requiring_path = self.file_typing.linked_file.path;
            self.project_paths
                .find_required_file(link_index, requiring_path, required_path, false)
        };
        let is_own_path = required_path.starts_with(PROJECT_PATH_STARTS) || own_file().is_some();

        // name the function that the code calls, because the path has no constant of its own
        let path_line = used_operation.operation_fact.line;
        (!is_own_path).then(|| self.to_package_use(gem_names, REQUIRE_FUNCTION, required_path.into(), path_line))
    }

    /// Returns a use with the number of the operations on its line.
    fn to_package_use(
        &self,
        gem_names: &'link str,
        bound_name: &'link str,
        api_name: Cow<'link, str>,
        use_line: u32,
    ) -> PackageUse<'link> {
        PackageUse {
            imported_name: gem_names.into(),
            bound_name,
            api_name,
            line: use_line,
            calls_on_line: self.operation_counts.get(&use_line).copied().unwrap_or(1),
        }
    }
}

/// Finds the gems that list a constant. Finds none for a name past the limit.
fn find_gem_constant(written_constant: WrittenConstant<'_>) -> Option<GemConstant<'_>> {
    let WrittenConstant {
        scopes_text,
        constant_name,
    } = written_constant;

    // leave out most constants at once, because no gem declares the outer module of an app's own ones
    let is_in_gem = GEM_CONTENTS.lists_outer_module(constant_name) || GEM_CONTENTS.lists_outer_module(scopes_text);
    if !is_in_gem || scopes_text.len() + constant_name.len() > MAXIMUM_NAME_LENGTH {
        return None;
    }

    // look in the modules around the code first, as Ruby does
    let (full_name, gem_names) = GEM_CONTENTS.find_constant(&list_module_names(scopes_text), constant_name)?;
    Some(GemConstant {
        written_name: constant_name,
        full_name,
        gem_names,
    })
}

/// Says whether a use is the call of a method with no object, whose name starts with no capital letter.
fn is_call_without_object(package_use: &PackageUse<'_>) -> bool {
    package_use.api_name == package_use.bound_name && !package_use.bound_name.starts_with(char::is_uppercase)
}
