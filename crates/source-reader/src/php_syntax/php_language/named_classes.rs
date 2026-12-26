//! Reads the names that a PHP file gives to classes: aliases, bindings of a container and the entities of repositories.

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::written_names::{NAME_SEPARATOR, is_method_name};
use crate::untyped_languages::facts::{Expression, FileFacts, UNKNOWN_EXPRESSION};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};

/// Names the switch that loads every relation ahead of its first read.
const EAGER_LOADING_METHOD: &str = "automaticallyEagerLoadRelationships";

/// Names the function that gives a class a second name.
const ALIAS_FUNCTION: &str = "class_alias";

/// Names the method in which a repository tells its parent the entity.
const CONSTRUCTOR_NAME: &str = "__construct";

/// Names the method that adds aliases to the ones of the framework.
const MERGE_METHOD: &str = "merge";

/// Limits the calls that a list of aliases goes through, such as `defaultAliases()->merge([...])->toArray()`.
const MAXIMUM_ALIAS_CALLS: usize = 16;

impl PhpLanguage<'_> {
    /// Adds the names that a file gives to classes: aliases, bindings of a container and entities of repositories.
    pub(super) fn add_named_classes(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        for declaring_call in &file_facts.declaring_calls {
            match file_facts.expression(*declaring_call) {
                // read `class_alias(Order::class, 'LegacyOrder')`
                Expression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } => {
                    let [class_value, alias_value, ..] = *file_facts.list_values(argument_list) else {
                        continue;
                    };

                    // leave out every other function
                    if link_index
                        .name_table
                        .text(function_name)
                        .eq_ignore_ascii_case(ALIAS_FUNCTION)
                    {
                        self.add_alias(link_index, linked_file, alias_value, class_value, file_facts);
                    }
                }

                // read `$this->app->bind('orders', OrderList::class)`
                Expression::Call {
                    object_value,
                    method_name,
                    argument_list,
                } => {
                    self.add_declaring_call(
                        link_index,
                        linked_file,
                        object_value,
                        method_name,
                        file_facts.list_values(argument_list),
                        file_facts,
                    );
                }
                _ => {}
            }
        }
        self.add_configured_aliases(link_index, linked_file, file_facts);
    }

    /// Adds the aliases that `config/app.php` returns as an array, alone or merged with the framework's own ones.
    fn add_configured_aliases(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        let mut aliases_value = file_facts.configured_aliases;
        for _ in 0..MAXIMUM_ALIAS_CALLS {
            let Expression::Call {
                object_value,
                method_name,
                argument_list,
            } = file_facts.expression(aliases_value)
            else {
                break;
            };

            // add the aliases of each `merge` in `Facade::defaultAliases()->merge([...])->toArray()`
            if is_method_name(link_index.name_table.text(method_name), &[MERGE_METHOD])
                && let Some(merged_value) = file_facts.list_values(argument_list).first()
            {
                self.add_listed_aliases(link_index, linked_file, *merged_value, file_facts);
            }

            // go on with the value that the call is made on
            aliases_value = object_value;
        }
        self.add_listed_aliases(link_index, linked_file, aliases_value, file_facts);
    }

    /// Adds the aliases of an array. Each key of the array is an alias.
    fn add_listed_aliases(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        aliases_value: FactId,
        file_facts: &FileFacts,
    ) {
        let Expression::Array(value_list) = file_facts.expression(aliases_value) else {
            return;
        };

        // read the items as pairs, because the list holds each key before its value
        let (alias_items, _) = file_facts.list_values(value_list).as_chunks::<2>();
        for [alias_value, class_value] in alias_items {
            self.add_alias(link_index, linked_file, *alias_value, *class_value, file_facts);
        }
    }

    /// Adds an alias of a class.
    fn add_alias(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        alias_value: FactId,
        class_value: FactId,
        file_facts: &FileFacts,
    ) {
        let alias_name = read_class_text(link_index, alias_value, file_facts);
        let class_name = read_class_text(link_index, class_value, file_facts);
        let (Some(alias_name), Some(class_name)) = (alias_name, class_name) else {
            return;
        };

        // keep the alias by its key, because the code can write it in any letter case
        let alias_name = link_index.name_table.intern(&alias_name.to_ascii_lowercase());
        let class_name = link_index.name_table.intern(&class_name);
        self.php_declarations.borrow_mut().declared_aliases.add_declaration(
            alias_name,
            linked_file.project_id,
            linked_file.file_id,
            class_name,
        );
    }

    /// Adds what a call such as `$this->app->bind('orders', OrderList::class)` declares.
    fn add_declaring_call(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        object_value: FactId,
        method_name: FactId,
        argument_values: &[FactId],
        file_facts: &FileFacts,
    ) {
        let method_text = link_index.name_table.text(method_name);
        if is_method_name(method_text, &[EAGER_LOADING_METHOD]) {
            link_index.add_eager_project(linked_file.project_id);
            return;
        }

        // read the entity that `parent::__construct($registry, Order::class)` gives a repository
        if is_method_name(method_text, &[CONSTRUCTOR_NAME]) {
            let mut argument_values = argument_values.iter();
            let class_argument =
                argument_values.find_map(|argument_value| match file_facts.expression(*argument_value) {
                    Expression::ClassName(class_name) => Some(class_name),
                    _ => None,
                });

            // take the class only from a call on the parent
            if let (Expression::ParentClass(type_index), Some(class_name)) =
                (file_facts.expression(object_value), class_argument)
            {
                let repository_id = linked_file.first_type_id + type_index;
                let waiting_names = &mut self.php_declarations.borrow_mut().waiting_names;
                waiting_names.repository_entities.push((repository_id, class_name));
            }

            // stop here, because a constructor binds no name
            return;
        }

        // read the name and the class of a binding. the second argument names or creates the class
        let [name_value, bound_value, ..] = *argument_values else {
            return;
        };
        let Expression::Text(binding_name) = file_facts.expression(name_value) else {
            return;
        };

        // keep the name with the class
        if let Some(class_name) = find_bound_class(bound_value, file_facts) {
            self.php_declarations.borrow_mut().declared_bindings.add_declaration(
                binding_name,
                linked_file.project_id,
                linked_file.file_id,
                class_name,
            );
        }
    }
}

/// Finds the class that a binding names, creates or returns from its closure.
fn find_bound_class(bound_value: FactId, file_facts: &FileFacts) -> Option<FactId> {
    let created_value = match file_facts.expression(bound_value) {
        Expression::Closure(context_id) => {
            let closure_context = file_facts.contexts.get(context_id as usize);
            closure_context.map_or(UNKNOWN_EXPRESSION, |closure_context| closure_context.returned_value)
        }
        _ => bound_value,
    };
    let class_value = match file_facts.expression(created_value) {
        Expression::New { class_value, .. } => class_value,
        _ => created_value,
    };
    match file_facts.expression(class_value) {
        Expression::ClassName(class_name) => Some(class_name),
        _ => None,
    }
}

/// Reads the class that a value names, as `Order::class` or as a text.
fn read_class_text(link_index: &LinkIndex<'_>, class_value: FactId, file_facts: &FileFacts) -> Option<String> {
    let (Expression::ClassName(class_name) | Expression::Text(class_name)) = file_facts.expression(class_value) else {
        return None;
    };

    // cut the separator that a full name can start with
    let class_text = link_index
        .name_table
        .text(class_name)
        .trim_start_matches(NAME_SEPARATOR);
    Some(class_text.to_owned()).filter(|class_text| !class_text.is_empty())
}
