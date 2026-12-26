//! Finds the templates that a Ruby file renders and the variables that each one gets.

use std::collections::HashMap;
use std::rc::Rc;

use super::RubyLanguage;
use super::action_variables::{ActionVariables, MAXIMUM_TEMPLATE_VARIABLES, TemplateVariables};
use super::passed_arguments::{to_passed_type, to_row_type};
use super::route_links::{find_call_option, read_text_or_symbol};
use super::template_names::{PARTIAL_OPTION, TemplateKind, TemplateNames, list_row_partials};
use crate::name_table::{FactId, NO_FACT};
use crate::repository_path::to_file_name;
use crate::ruby_syntax::template_paths::{JSON_TEMPLATE_ENDING, is_template_path};
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::file_links::RenderedTemplate;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the calls that render a part of a page.
const PARTIAL_CALLS: [&str; 2] = ["partial", "partial!"];

/// Lists the options that name a page.
const PAGE_OPTIONS: [&str; 2] = ["action", "template"];

/// Names the option with the page around a template.
const LAYOUT_OPTION: &str = "layout";

/// Names the folder of the pages around the templates.
const LAYOUT_FOLDER: &str = "layouts";

/// Names the option with the variables of a template.
const VARIABLES_OPTION: &str = "locals";

/// Limits the templates that one file renders.
const MAXIMUM_RENDERED_TEMPLATES: usize = 1024;

/// Looks for the templates that the code of one file renders.
pub(super) struct TemplateFinder<'typing, 'link, 'read> {
    /// Links Ruby.
    pub(super) ruby_language: &'typing RubyLanguage<'typing>,
    /// Finds a template by its name.
    pub(super) template_names: &'typing TemplateNames,
    /// Types the file's values.
    pub(super) file_typing: &'typing FileTyping<'link, 'read>,
    /// Says whether the file is a template itself.
    is_template: bool,
    /// Lists what each action leaves to its template.
    pub(super) action_variables: ActionVariables<'typing, 'link, 'read>,
    /// Holds the folders in which the code of each type looks for a template.
    search_folders: HashMap<FactId, Rc<[String]>>,
    /// Lists the found templates.
    rendered_templates: Vec<RenderedTemplate<'link>>,
}

impl RubyLanguage<'_> {
    /// Lists the templates that a file renders.
    pub(super) fn find_rendered_templates<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<RenderedTemplate<'link>> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let mut template_finder = TemplateFinder {
            ruby_language: self,
            template_names: &ruby_declarations.template_names,
            file_typing,
            is_template: is_template_path(file_typing.linked_file.path),
            action_variables: ActionVariables::new(file_typing),
            search_folders: HashMap::new(),
            rendered_templates: Vec::new(),
        };

        // read the calls first and then the names of the methods and of the file
        for used_operation in used_operations {
            if ruby_declarations
                .template_names
                .is_render_call(file_typing, used_operation)
            {
                template_finder.read_render_call(used_operation);
            }
        }

        // add the templates of the actions and of the components
        template_finder.add_action_templates();
        template_finder.add_component_template();
        template_finder.rendered_templates
    }
}

impl<'link> TemplateFinder<'_, 'link, '_> {
    /// Adds the templates that one call renders.
    fn read_render_call(&mut self, used_operation: &UsedOperation) {
        let (file_typing, argument_list) = (self.file_typing, used_operation.argument_list);
        let partial_value = find_call_option(file_typing, argument_list, PARTIAL_OPTION);
        let call_name = file_typing.link_index.name_table.text(used_operation.operation_name);
        let is_partial_call = partial_value.is_some() || PARTIAL_CALLS.contains(&call_name);

        // try a partial first for a call in a template, and a page first for a call in any other code
        let template_kinds = match (is_partial_call, self.is_template) {
            (true, _) => &[TemplateKind::Partial][..],
            (false, true) => &[TemplateKind::Partial, TemplateKind::Page],
            (false, false) => &[TemplateKind::Page, TemplateKind::Partial],
        };

        // list the variables that the call passes to its template
        let function_index = used_operation.operation_fact.function;
        let template_variables = self.list_call_variables(argument_list, function_index);

        // find the row that a partial gets by itself
        let first_value = find_first_value(file_typing.file_facts, argument_list);
        let row_type = is_partial_call
            .then(|| self.find_partial_row(argument_list, first_value.filter(|_| partial_value.is_some())))
            .flatten();
        let rendered_value = partial_value.or(first_value).unwrap_or(NO_FACT);

        // go through the names that the code can mean
        for named_value in file_typing.file_facts.list_choices(&rendered_value) {
            let Some(written_name) = read_text_or_symbol(file_typing, *named_value) else {
                self.add_row_partial(argument_list, *named_value, &template_variables, function_index);
                continue;
            };

            // give the partial of a list each of its rows
            let row_variable =
                row_type.and_then(|row_type| self.name_partial_row(argument_list, written_name, row_type));
            let template_variables = [row_variable.as_slice(), &template_variables].concat();
            self.add_written_template(written_name, template_kinds, &template_variables, function_index);
        }

        // render the page that an option names, and the page around it
        // ponytail: the default layout gets no variables, because every controller would lead to it
        for option_name in PAGE_OPTIONS {
            if let Some(written_name) = self.read_option_text(argument_list, option_name) {
                self.add_written_template(written_name, &[TemplateKind::Page], &template_variables, function_index);
            }
        }
        if let Some(layout_name) = self.read_option_text(argument_list, LAYOUT_OPTION) {
            let (layout_name, layout_kind) = match is_partial_call || self.is_template {
                true => (layout_name.to_owned(), TemplateKind::Partial),
                false => (format!("{LAYOUT_FOLDER}/{layout_name}"), TemplateKind::Page),
            };
            self.add_written_template(&layout_name, &[layout_kind], &template_variables, function_index);
        }
    }

    /// Adds the partial that Rails finds by the class of a row or of the rows in a list.
    fn add_row_partial(
        &mut self,
        argument_list: FactId,
        rendered_value: FactId,
        template_variables: &[(FactId, ValueType)],
        function_index: FactId,
    ) {
        let row_type = to_row_type(to_passed_type(self.file_typing, rendered_value));
        let link_index = self.file_typing.link_index;
        let row_class = row_type.class.to_project().filter(|_| row_type.kind == ValueKind::Row);
        let Some(linked_type) = row_class.and_then(|type_id| link_index.linked_type(type_id)) else {
            return;
        };

        // take the first name with a file, and give the partial its row under its own name
        let search_folders = self.list_search_folders(function_index);
        for partial_name in list_row_partials(link_index.name_table.text(linked_type.name), &search_folders) {
            // give the partial its row and what the call passes
            let row_variable = self.name_partial_row(argument_list, &partial_name, row_type);
            let template_variables = [row_variable.as_slice(), template_variables].concat();
            let partial_kinds = [TemplateKind::Partial];
            if self.add_written_template(&partial_name, &partial_kinds, &template_variables, function_index) {
                return;
            }
        }
    }

    /// Finds the row that a partial gets by itself: each element of a collection, or one object. A template that builds
    /// JSON writes either in front of the options.
    fn find_partial_row(&self, argument_list: FactId, first_value: Option<FactId>) -> Option<ValueType> {
        let file_typing = self.file_typing;
        if let Some(object_value) = find_call_option(file_typing, argument_list, "object") {
            return Some(to_passed_type(file_typing, object_value));
        }

        // give each element of a list a partial of its own
        let is_json_template = file_typing.linked_file.path.ends_with(JSON_TEMPLATE_ENDING);
        let collection_value = find_call_option(file_typing, argument_list, "collection");
        let row_value = collection_value.or(first_value.filter(|_| is_json_template))?;
        Some(to_row_type(to_passed_type(file_typing, row_value)))
    }

    /// Names the variable that holds a partial's own row: by the name after `as:`, or by the one of the partial.
    fn name_partial_row(
        &self,
        argument_list: FactId,
        partial_name: &str,
        row_type: ValueType,
    ) -> Option<(FactId, ValueType)> {
        let variable_name = self
            .read_option_text(argument_list, "as")
            .unwrap_or_else(|| to_file_name(partial_name).trim_start_matches('_'));
        let variable_name = self.file_typing.link_index.name_table.find(variable_name)?;
        Some((variable_name, row_type))
    }

    /// Lists the variables that a call passes to its template: its named arguments, the ones in `locals` and the
    /// instance variables of the function around the call.
    fn list_call_variables(&mut self, argument_list: FactId, function_index: FactId) -> TemplateVariables {
        let (file_typing, file_facts) = (self.file_typing, self.file_typing.file_facts);
        let mut call_variables = TemplateVariables::new();
        for argument_value in file_facts.list_values(argument_list) {
            let Expression::NamedArgument {
                argument_name,
                argument_value,
            } = file_facts.expression(*argument_value)
            else {
                continue;
            };
            call_variables.push((argument_name, to_passed_type(file_typing, argument_value)));

            // read the variables in `locals: { rental: rental }`
            let is_variable_list = file_typing.link_index.name_table.text(argument_name) == VARIABLES_OPTION;
            if is_variable_list && let Expression::Array(value_list) = file_facts.expression(argument_value) {
                let (named_values, _) = file_facts.list_values(value_list).as_chunks::<2>();

                // add each named value
                for [name_value, variable_value] in named_values {
                    if let Expression::Text(variable_name) = file_facts.expression(*name_value) {
                        call_variables.push((variable_name, to_passed_type(file_typing, *variable_value)));
                    }
                }
            }
        }

        // leave out the values with no class of the read. a template shares its own instance variables by itself
        call_variables.retain(|(_, value_type)| value_type.class.to_project().is_some());
        if !self.is_template {
            let function_variables = self.action_variables.list_function_variables(function_index);
            call_variables.extend(function_variables.iter());
        }
        call_variables.truncate(MAXIMUM_TEMPLATE_VARIABLES);
        call_variables
    }

    /// Reads the text or the symbol of an option.
    fn read_option_text(&self, argument_list: FactId, option_name: &str) -> Option<&'link str> {
        let option_value = find_call_option(self.file_typing, argument_list, option_name)?;
        read_text_or_symbol(self.file_typing, option_value)
    }

    /// Lists the folders in which the code of a function looks for a template.
    pub(super) fn list_search_folders(&mut self, function_index: FactId) -> Rc<[String]> {
        self.list_type_folders(self.file_typing.find_outer_type(function_index))
    }

    /// Lists the folders in which the code of a type looks for a template.
    pub(super) fn list_type_folders(&mut self, type_index: FactId) -> Rc<[String]> {
        if let Some(search_folders) = self.search_folders.get(&type_index) {
            return Rc::clone(search_folders);
        }

        // read them once for each type. code outside every type is the one of a template or of a script
        let (link_index, linked_file) = (self.file_typing.link_index, self.file_typing.linked_file);
        let search_folders = match type_index {
            NO_FACT if self.is_template => self.ruby_language.list_template_folders(link_index, linked_file),
            NO_FACT => vec![String::new()],
            _ => {
                let type_id = linked_file.first_type_id + type_index;
                self.ruby_language.list_class_folders(link_index, type_id)
            }
        };

        // keep the folders for the next function of the type
        let search_folders: Rc<[String]> = Rc::from(search_folders);
        self.search_folders.insert(type_index, Rc::clone(&search_folders));
        search_folders
    }

    /// Adds the files of a name that the code of a function writes. Says whether there is one.
    fn add_written_template(
        &mut self,
        written_name: &str,
        template_kinds: &[TemplateKind],
        template_variables: &[(FactId, ValueType)],
        function_index: FactId,
    ) -> bool {
        let search_folders = self.list_search_folders(function_index);
        let (link_index, project_id) = (self.file_typing.link_index, self.file_typing.linked_file.project_id);
        let template_paths = self.template_names.list_written_template_paths(
            link_index,
            project_id,
            written_name,
            template_kinds,
            &search_folders,
        );
        self.add_templates(&template_paths, template_variables, function_index);
        !template_paths.is_empty()
    }

    /// Says whether the file renders as many templates as the limit allows.
    pub(super) fn is_template_limit_reached(&self) -> bool {
        self.rendered_templates.len() >= MAXIMUM_RENDERED_TEMPLATES
    }

    /// Adds the files of one template with its variables.
    pub(super) fn add_templates(
        &mut self,
        template_paths: &[&'link str],
        template_variables: &[(FactId, ValueType)],
        rendering_function: FactId,
    ) {
        let free_template_count = MAXIMUM_RENDERED_TEMPLATES.saturating_sub(self.rendered_templates.len());
        let rendered_templates =
            template_paths
                .iter()
                .take(free_template_count)
                .map(|template_path| RenderedTemplate {
                    path: template_path,
                    variables: template_variables.to_vec(),
                    rendering_function,
                });
        self.rendered_templates.extend(rendered_templates);
    }
}

/// Finds the argument in front of the options and the block of a call.
pub(super) fn find_first_value(file_facts: &FileFacts, argument_list: FactId) -> Option<FactId> {
    let first_value = file_facts.list_values(argument_list).first().copied()?;
    let is_named_or_block = matches!(
        file_facts.expression(first_value),
        Expression::NamedArgument { .. } | Expression::Closure(_)
    );
    (!is_named_or_block).then_some(first_value)
}
