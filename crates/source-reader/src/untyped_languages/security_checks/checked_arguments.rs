//! Says whether an operation is a call that a Security check reads, and lists the values that it gives the check.

use super::SecurityReader;
use crate::name_table::FactId;
use crate::untyped_languages::facts::{Expression, TRUE_TEXT};
use crate::untyped_languages::linked_rules::{CheckedArgument, ListedCalls};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueKind;

/// Lists the content types of a page whose scripts a browser runs.
const PAGE_TYPES: [&str; 5] = [
    "application/xhtml+xml",
    "application/xml",
    "image/svg+xml",
    "text/html",
    "text/xml",
];

impl SecurityReader<'_, '_, '_> {
    /// Says whether an operation is one of the calls that an argument belongs to.
    pub(super) fn is_checked_call(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> bool {
        let is_named_call = self.is_listed_call(used_operation, &checked_argument.calls)
            || self.is_checked_query_call(used_operation, checked_argument);

        // ask what the rule says about the object, the package and the page
        let is_wanted_object = !checked_argument.argument_rule.is_class_call || starts_at_library_class(used_operation);
        is_named_call
            && is_wanted_object
            && self.is_checked_release(checked_argument)
            && self.is_checked_page(checked_argument)
    }

    /// Says whether the framework around the file treats a shown value as the rule asks. A rule that asks for nothing
    /// always fits.
    fn is_checked_page(&self, checked_argument: &CheckedArgument) -> bool {
        let wanted_output = checked_argument.argument_rule.page_output;
        wanted_output.is_none_or(|wanted_output| {
            // ask the language once for each file
            let linked_language = &self.file_typing.link_index.linked_language;
            let page_output = self
                .page_output
                .get_or_init(|| linked_language.page_output(self.file_typing));
            *page_output == wanted_output
        })
    }

    /// Says whether an operation calls one of the methods of a query that an argument belongs to.
    fn is_checked_query_call(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> bool {
        if used_operation.operation_kind != OperationKind::Method {
            return false;
        }

        // compare the name of a query's method, no matter which class its rows have
        let link_index = self.file_typing.link_index;
        let name_key = link_index.name_key(used_operation.operation_name);
        if checked_argument.query_methods.contains(&name_key) {
            return self
                .file_typing
                .to_started_query(used_operation.object_type, used_operation.operation_name)
                .is_query();
        }

        // look for a condition on a query for an entity, which is a text. one on a query for a model is not
        let object_type = used_operation.object_type;
        checked_argument.entity_query_methods.contains(&name_key)
            && object_type.is_query()
            && link_index.class_roles(object_type.class).has(ClassRoles::ENTITY)
    }

    /// Says whether the project has a release of a package in which the check counts, if the rule names one.
    fn is_checked_release(&self, checked_argument: &CheckedArgument) -> bool {
        let linked_file = self.file_typing.linked_file;
        let linked_language = &self.file_typing.link_index.linked_language;
        let package_release = checked_argument.argument_rule.below_release.as_ref();
        package_release.is_none_or(|package_release| {
            linked_language.is_package_below(linked_file, &package_release.package, &package_release.release)
        })
    }

    /// Says whether a list names the function, the method or the construction of an operation.
    pub(super) fn is_listed_call(&self, used_operation: &UsedOperation, listed_calls: &ListedCalls) -> bool {
        used_operation.is_listed(self.file_typing, &listed_calls.operations)
            || used_operation.is_listed_function(self.file_typing, &listed_calls.functions)
            || used_operation.is_listed_method(self.file_typing, &listed_calls.methods)
            || self.is_listed_type(used_operation, listed_calls)
            || self.is_named_function(used_operation, listed_calls)
    }

    /// Says whether an operation calls a method of a type of which every method is listed.
    fn is_listed_type(&self, used_operation: &UsedOperation, listed_calls: &ListedCalls) -> bool {
        let link_index = self.file_typing.link_index;
        let mut listed_types = listed_calls.types.iter();
        used_operation.operation_kind == OperationKind::Method
            && listed_types.any(|type_name| link_index.is_type(used_operation.object_type.class, *type_name))
    }

    /// Says whether an operation calls a function whose name has a listed start or end. A function or a property of the
    /// read does not count, and neither does the column of a model.
    fn is_named_function(&self, used_operation: &UsedOperation, listed_calls: &ListedCalls) -> bool {
        let (file_typing, link_index) = (self.file_typing, self.file_typing.link_index);
        if !self.has_listed_name(used_operation.operation_name, listed_calls)
            || !used_operation.is_function_call(file_typing)
        {
            return false;
        }

        // leave out a function of the read
        let called_function = file_typing.called_function(used_operation.operation_fact.expression);
        if called_function.is_some() {
            return false;
        }

        // look at the class around the code
        let own_class = used_operation.object_type.class;
        let linked_language = &link_index.linked_language;
        let own_property = own_class
            .to_project()
            .and_then(|type_id| linked_language.find_read_property(link_index, type_id, used_operation.operation_name));
        own_property.is_none() && !link_index.class_roles(own_class).has(ClassRoles::MODEL)
    }

    /// Says whether the name of a function has a listed start or end.
    pub(super) fn has_listed_name(&self, function_name: FactId, listed_calls: &ListedCalls) -> bool {
        let function_text = self.file_typing.link_index.name_table.text(function_name);
        let mut name_starts = listed_calls.function_starts.iter();
        let mut name_ends = listed_calls.function_ends.iter();
        name_starts.any(|name_start| function_text.starts_with(name_start))
            || name_ends.any(|name_end| function_text.ends_with(name_end))
    }

    /// Says whether an option of an operation, or a second argument, makes the call safe.
    pub(super) fn has_safe_option(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> bool {
        let (file_typing, argument_rule) = (self.file_typing, &checked_argument.argument_rule);
        if argument_rule.is_only_argument {
            let mut second_argument = file_typing.list_arguments(used_operation.argument_list, |_| false, 1);
            if second_argument.next().is_some() {
                return true;
            }
        }

        // look for an option that makes the call safe. `'allowed_classes' => true` allows every class, and any other
        // value limits them
        let safe_value = self.find_used_option(used_operation, argument_rule.safe_option.as_deref());
        let is_unsafe_option = |option_value| {
            let mut unsafe_values = argument_rule.unsafe_option_values.iter();
            self.matches_name(option_value, TRUE_TEXT)
                || unsafe_values.any(|unsafe_value| self.matches_name(option_value, unsafe_value))
        };

        // stop at an option whose value makes the call safe
        if safe_value.is_some_and(|safe_value| !is_unsafe_option(safe_value)) {
            return true;
        }

        // look for the option that turns the escape of a call off, as in `simple_format(text, {}, sanitize: false)`
        if argument_rule.needed_option.is_some() {
            let needed_option_value = self.find_used_option(used_operation, argument_rule.needed_option.as_deref());
            if needed_option_value.is_none_or(|needed_option_value| self.matches_name(needed_option_value, TRUE_TEXT)) {
                return true;
            }
        }

        // look for a type such as `'Content-Type' => 'text/csv'`, which says that the response is no page. an unknown
        // type counts as a page
        let type_value = self.find_used_option(used_operation, argument_rule.type_option.as_deref());
        type_value.is_some_and(|type_value| {
            let type_expression = self.file_typing.file_facts.expression(type_value);
            let mut page_types = PAGE_TYPES.iter();
            matches!(type_expression, Expression::Text(_))
                && !page_types.any(|page_type| self.matches_name(type_value, page_type))
        })
    }

    /// Finds the value of an option among the arguments of an operation.
    fn find_used_option(&self, used_operation: &UsedOperation, option_name: Option<&str>) -> Option<FactId> {
        let option_name = option_name?;
        let file_facts = self.file_typing.file_facts;
        let mut argument_values = file_facts.list_values(used_operation.argument_list).iter();
        argument_values.find_map(|option_argument| match file_facts.expression(*option_argument) {
            // take an option that the call names itself, as in `mode: :strict`
            Expression::NamedArgument {
                argument_name,
                argument_value,
            } if self.file_typing.link_index.name_table.text(argument_name) == option_name => Some(argument_value),

            // take the array out of its label
            Expression::NamedArgument { argument_value, .. } => self.find_option_value(argument_value, option_name),
            _ => self.find_option_value(*option_argument, option_name),
        })
    }

    /// Lists the values of an argument that a check reads.
    pub(super) fn list_checked_values(
        &self,
        used_operation: &UsedOperation,
        checked_argument: &CheckedArgument,
    ) -> Vec<FactId> {
        let argument_rule = &checked_argument.argument_rule;
        if argument_rule.reads_object {
            return vec![used_operation.object_value];
        }

        // take the result of the block of `Slim::Template.new { text }`. a block is no argument for any other check
        let file_facts = self.file_typing.file_facts;
        let is_block = |argument_value: &FactId| {
            self.file_typing.link_index.language_data.has_block_chains
                && matches!(file_facts.expression(*argument_value), Expression::Closure(_))
        };

        // look at the block alone
        if argument_rule.reads_block {
            let argument_values = file_facts.list_values(used_operation.argument_list).iter().copied();
            return argument_values.filter(is_block).collect();
        }

        // take every argument from the first checked one on
        let (argument_list, argument_index) = (used_operation.argument_list, checked_argument.argument_index);
        if argument_rule.reads_later_arguments {
            let is_checked_value = |argument_value: &FactId| {
                let is_named = matches!(file_facts.expression(*argument_value), Expression::NamedArgument { .. });
                !is_named && !is_block(argument_value)
            };

            // skip the ones in front
            let argument_values = file_facts.list_values(argument_list).iter().copied();
            return argument_values.skip(argument_index).filter(is_checked_value).collect();
        }

        // find the argument by its label or by its index
        let is_wanted_label = |argument_label: &str| {
            let mut argument_labels = argument_rule.labels.iter();
            argument_labels.any(|wanted_label| wanted_label == argument_label)
        };
        let file_typing = self.file_typing;
        let argument_values = file_typing.list_arguments(argument_list, is_wanted_label, argument_index);

        // take each argument as a whole if the check names no option
        let Some(option_name) = argument_rule.option_name.as_deref() else {
            return argument_values
                .filter(|argument_value| !is_block(argument_value))
                .collect();
        };

        // look for the option before its value, as in `curl_setopt($handle, CURLOPT_URL, $url)`
        let listed_arguments = self.file_typing.file_facts.list_values(argument_list);
        let option_argument = argument_index
            .checked_sub(1)
            .and_then(|option_index| listed_arguments.get(option_index));
        if option_argument.is_some_and(|option_argument| self.matches_name(*option_argument, option_name)) {
            return argument_values.collect();
        }

        // look for the option in an array, which holds the value beside the option's name
        argument_values
            .filter_map(|argument_value| self.find_option_value(argument_value, option_name))
            .collect()
    }

    /// Returns the value of an option in an array of options.
    fn find_option_value(&self, argument_value: FactId, option_name: &str) -> Option<FactId> {
        let Expression::Array(item_list) = self.file_typing.file_facts.expression(argument_value) else {
            return None;
        };

        // find the last item with the option's name, because it counts over an equal key before it. the list holds each
        // key before its value
        let (item_pairs, _) = self.file_typing.file_facts.list_values(item_list).as_chunks::<2>();
        let mut named_items = item_pairs
            .iter()
            .filter(|[item_key, _]| self.matches_name(*item_key, option_name));
        named_items.next_back().map(|[_, item_value]| *item_value)
    }

    /// Says whether a value is the constant or the text of a name. A header can have its name in any letter case.
    fn matches_name(&self, checked_value: FactId, wanted_name: &str) -> bool {
        let value_name = match self.file_typing.file_facts.expression(checked_value) {
            Expression::ConstantName {
                constant_name: name_id, ..
            }
            | Expression::Text(name_id) => name_id,
            _ => return false,
        };
        let value_text = self.file_typing.link_index.name_table.text(value_name);
        value_text.eq_ignore_ascii_case(wanted_name)
    }
}

/// Says whether the chain of an operation starts at a class that the read does not declare.
fn starts_at_library_class(used_operation: &UsedOperation) -> bool {
    let root_type = used_operation.root_type;
    root_type.kind == ValueKind::ClassName && root_type.class.to_outside().is_some()
}
