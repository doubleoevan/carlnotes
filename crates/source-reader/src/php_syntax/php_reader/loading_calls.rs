//! Collects the relations that a PHP file loads anywhere. A row that a declaration types comes from code that the link
//! does not follow, so it brings each relation that a loading call of its file names.

use std::collections::{BTreeSet, HashMap};
use std::slice;

use super::PhpReader;
use crate::php_syntax::php_language::PHP_LANGUAGE_DATA;
use crate::php_syntax::written_names::is_method_name;
use crate::untyped_languages::fact_builder::MAXIMUM_NAME_BYTES;
use crate::untyped_languages::facts::{Expression, FactId, NO_FACT};
use crate::untyped_languages::loaded_relations::{
    ALL_RELATIONS, LOADED_RELATIONS_PROPERTY, LOADING_METHODS, to_all_relations_below, to_parent_relation,
    to_relation_path,
};

/// Names the method that loads relations with a query. A view takes its data with a method of the same name.
const QUERY_METHOD: &str = "with";

/// Names the method that gives a row the rows of one relation.
const SETTING_METHOD: &str = "setRelation";

/// Lists the methods that also give each row of a relation its parent.
const PARENT_METHODS: [&str; 2] = ["chaperone", "inverse"];

/// Lists the other methods whose arguments name relations. The last two ask whether a row came with one.
const NAMING_METHODS: [&str; 4] = ["withOnly", "withWhereHas", "relationLoaded", "whenLoaded"];

/// Limits the loading calls that the reader keeps of one file. A file at the limit can load any relation.
const MAXIMUM_LOADING_CALLS: usize = 512;

/// Limits the values that the search for the names of one call reads. A call with more can load any relation.
const MAXIMUM_NAME_VALUES: usize = 256;

/// Limits the values that one member of a type can stand for.
const MAXIMUM_MEMBER_VALUES: usize = 8;

/// Limits the relations that a file loads. A file with more counts as one that loads every relation.
const MAXIMUM_LOADED_RELATIONS: usize = 256;

/// Limits how often a file lists one name. The checks only ask whether two calls load a relation.
const MAXIMUM_NAME_COPIES: usize = 2;

/// Holds the values of the file's own members by their type and their name.
type MemberValues = HashMap<(FactId, FactId), Vec<FactId>>;

/// Holds a call that names relations.
#[derive(Clone, Copy)]
pub(super) struct LoadingCall<'source> {
    /// Names the called method.
    method_name: &'source str,
    /// Marks the list of the arguments.
    argument_list: FactId,
    /// Marks the type around the call, or none.
    outer_type: FactId,
    /// Says whether an API resource loads the relations of its own row.
    is_for_own_row: bool,
    /// Says whether an API resource loads the relations of rows that it does not reach through itself, such as the ones
    /// of a whole page.
    is_for_other_rows: bool,
}

impl<'source> PhpReader<'source, '_> {
    /// Keeps a call that names relations. The names can stand in a constant that the file declares further down.
    pub(super) fn add_loading_call(&mut self, method_name: &'source str, object_value: FactId, argument_list: FactId) {
        // leave out `$order->fresh()`, which reads the row again and loads no relation
        let has_arguments = !self.fact_builder.file_facts.list_values(argument_list).is_empty();
        let can_load_relations = has_arguments && is_method_name(method_name, &LOADING_METHODS);
        let has_relation_names = can_load_relations
            || is_method_name(method_name, &[QUERY_METHOD, SETTING_METHOD])
            || is_method_name(method_name, &PARENT_METHODS)
            || is_method_name(method_name, &NAMING_METHODS);

        // only the Performance checks ask for relations. `$order->load(...)` names a method and calls nothing
        let should_read_call = self.should_read_relations && argument_list != NO_FACT;
        if !has_relation_names || !should_read_call || self.loading_calls.len() >= MAXIMUM_LOADING_CALLS {
            return;
        }

        // find the object that holds the row. an API resource reaches its row through itself and through
        // `$this->resource`
        let file_facts = &self.fact_builder.file_facts;
        let (owner_object, is_row) = match file_facts.expression(object_value) {
            Expression::Property {
                object_value,
                property_name,
            } => (
                object_value,
                self.fact_builder.name_text(property_name) == PHP_LANGUAGE_DATA.row_property,
            ),
            _ => (object_value, true),
        };
        let is_own_object = matches!(file_facts.expression(owner_object), Expression::OwnObject(_));
        let is_api_resource = self
            .open_types
            .last()
            .is_some_and(|open_type| open_type.is_api_resource);
        self.loading_calls.push(LoadingCall {
            method_name,
            argument_list,
            outer_type: self.current_type(),
            is_for_own_row: can_load_relations && is_api_resource && is_own_object && is_row,
            is_for_other_rows: can_load_relations && is_api_resource && !is_own_object,
        });
    }

    /// Reads the names of the kept calls once the walk knows every member of the file.
    pub(super) fn read_loading_calls(&mut self) {
        if !self.should_read_relations {
            return;
        }

        // find the lists such as `protected $with = ['customer'];`, which load the relation with every row
        let property_facts = self.fact_builder.file_facts.properties.iter();
        let loaded_lists: Vec<FactId> = property_facts
            .filter(|property_fact| self.fact_builder.name_text(property_fact.name) == LOADED_RELATIONS_PROPERTY)
            .map(|property_fact| property_fact.default_value)
            .collect();

        // stop if the file loads nothing, as most files do
        let loading_calls = std::mem::take(&mut self.loading_calls);
        if loaded_lists.is_empty() && loading_calls.is_empty() {
            return;
        }

        // read the property first
        let (mut loaded_relation_names, mut assigned_relation_names) = (Vec::new(), Vec::new());
        let member_values = self.list_member_values();
        for relation_name in to_known_names(self.read_relation_names(&loaded_lists, &member_values)) {
            self.add_relation(&mut loaded_relation_names, relation_name);
        }

        // count every relation as loaded if the reader dropped a call past the limit
        if loading_calls.len() == MAXIMUM_LOADING_CALLS {
            self.add_relation(&mut loaded_relation_names, ALL_RELATIONS.to_owned());
            self.add_relation(&mut assigned_relation_names, ALL_RELATIONS.to_owned());
        }

        // read the calls one after another
        for loading_call in loading_calls {
            let relation_names = self.read_call_relation_names(loading_call, &member_values);

            // count every relation as loaded if `$models->loadMissing($relation)` in the parent of all resources can
            // load any
            let can_load_any = relation_names.as_ref().is_none_or(BTreeSet::is_empty);
            if loading_call.is_for_other_rows && can_load_any {
                self.add_relation(&mut assigned_relation_names, ALL_RELATIONS.to_owned());
            }

            // keep what the code sets and what a resource loads for its own row, because both count for the rows of a
            // query too
            for relation_name in to_known_names(relation_names) {
                if is_method_name(loading_call.method_name, &[SETTING_METHOD]) {
                    self.add_relation(&mut assigned_relation_names, to_all_relations_below(&relation_name));
                } else if loading_call.is_for_own_row {
                    self.add_relation(&mut assigned_relation_names, relation_name.clone());
                }

                // count every name for the rows of a declared type too
                self.add_relation(&mut loaded_relation_names, relation_name);
            }
        }

        // keep both lists for the link
        let file_facts = &mut self.fact_builder.file_facts;
        (file_facts.loaded_relation_names, file_facts.assigned_relation_names) =
            (loaded_relation_names, assigned_relation_names);
    }

    /// Adds a relation to one of the file's lists. A full list takes the name of every relation instead.
    fn add_relation(&mut self, relation_ids: &mut Vec<FactId>, relation_name: String) {
        let is_list_full = relation_ids.len() >= MAXIMUM_LOADED_RELATIONS;
        let relation_id = match is_list_full {
            true => self.fact_builder.intern(ALL_RELATIONS),
            false => self.fact_builder.intern(relation_name),
        };

        // add the name unless the list already has enough copies of it
        let copy_count = relation_ids.iter().filter(|known_id| **known_id == relation_id).count();
        if copy_count < MAXIMUM_NAME_COPIES {
            relation_ids.push(relation_id);
        }
    }

    /// Finds what the constants, the properties and the methods of the file's types hold.
    fn list_member_values(&self) -> MemberValues {
        let file_facts = &self.fact_builder.file_facts;
        let constant_facts = file_facts.constants.iter();
        let constant_values = constant_facts.map(|constant_fact| {
            (
                constant_fact.owner,
                constant_fact.name,
                slice::from_ref(&constant_fact.value),
            )
        });
        let property_facts = file_facts.properties.iter();
        let property_values = property_facts.map(|property_fact| {
            (
                property_fact.owner,
                property_fact.name,
                slice::from_ref(&property_fact.default_value),
            )
        });

        // add the names that a method returns
        let function_facts = file_facts.functions.iter();
        let returned_values = function_facts.map(|function_fact| {
            (
                function_fact.owner,
                function_fact.name,
                &function_fact.returned_values[..],
            )
        });

        // keep a few values for each member
        let mut member_values = MemberValues::new();
        for (owner_type, member_name, own_values) in constant_values.chain(property_values).chain(returned_values) {
            let kept_values = member_values.entry((owner_type, member_name)).or_default();
            let remaining_values = MAXIMUM_MEMBER_VALUES.saturating_sub(kept_values.len());
            kept_values.extend(own_values.iter().take(remaining_values));
        }
        member_values
    }

    /// Reads the relations that a call names, or nothing if it can name any relation.
    fn read_call_relation_names(
        &self,
        loading_call: LoadingCall<'source>,
        member_values: &MemberValues,
    ) -> Option<BTreeSet<String>> {
        let file_facts = &self.fact_builder.file_facts;
        let argument_values = file_facts.list_values(loading_call.argument_list);

        // follow `chaperone()` back to the class around the call
        if is_method_name(loading_call.method_name, &PARENT_METHODS) && argument_values.is_empty() {
            let outer_type = file_facts.types.get(loading_call.outer_type as usize);
            let class_name = outer_type.map(|type_fact| self.fact_builder.name_text(type_fact.name));
            return Some(class_name.map(to_parent_relation).into_iter().collect());
        }

        // skip `view('orders')->with('orders', $orders)`, which names a variable of the view
        let is_view_data = is_method_name(loading_call.method_name, &[QUERY_METHOD])
            && argument_values.get(1).is_some_and(|second_value| {
                !matches!(
                    file_facts.expression(*second_value),
                    Expression::Text(_) | Expression::Closure(_) | Expression::Array(_)
                )
            });
        if is_view_data {
            return Some(BTreeSet::new());
        }
        self.read_relation_names(argument_values, member_values)
    }

    /// Reads the relations that values name, such as `items` and `items.product` in `['items' => ['product']]`. A value
    /// that the file does not show names none. Returns nothing for more values or a longer path than the search reads.
    fn read_relation_names(&self, first_values: &[FactId], member_values: &MemberValues) -> Option<BTreeSet<String>> {
        let file_facts = &self.fact_builder.file_facts;
        let mut relation_names = BTreeSet::new();
        let mut remaining_values = MAXIMUM_NAME_VALUES.checked_sub(first_values.len())?;
        let first_values = first_values.iter().map(|first_value| (*first_value, String::new()));
        let mut waiting_values: Vec<(FactId, String)> = first_values.collect();

        // read each value and then the ones that it holds. they keep the relation around them
        while let Some((name_value, outer_path)) = waiting_values.pop() {
            if let Expression::Text(text_id) = file_facts.expression(name_value) {
                relation_names.insert(self.join_relation_path(&outer_path, text_id)?);
                continue;
            }

            // search what a value stands for if it is no array
            let Expression::Array(item_list) = file_facts.expression(name_value) else {
                let inner_values = self.list_inner_values(name_value, member_values);
                remaining_values = remaining_values.checked_sub(inner_values.len())?;
                let inner_values = inner_values.into_iter();
                waiting_values.extend(inner_values.map(|inner_value| (inner_value, outer_path.clone())));
                continue;
            };

            // read each key. it names a relation if the value beside it chooses the rows or names more relations
            let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
            remaining_values = remaining_values.checked_sub(item_pairs.len())?;
            for [item_key, item_value] in item_pairs {
                let Expression::Text(key_text) = file_facts.expression(*item_key) else {
                    waiting_values.push((*item_value, outer_path.clone()));
                    continue;
                };

                // go on with the relations of the relation
                let relation_path = self.join_relation_path(&outer_path, key_text)?;
                match file_facts.expression(*item_value) {
                    Expression::Array(_) => waiting_values.push((*item_value, format!("{relation_path}."))),
                    Expression::Closure(_) => {}
                    _ => continue,
                }
                relation_names.insert(relation_path);
            }
        }
        Some(relation_names)
    }

    /// Joins the relation that a text names to the ones around it, or returns nothing for a path past a name's limit.
    fn join_relation_path(&self, outer_path: &str, relation_text: FactId) -> Option<String> {
        let relation_name = to_relation_path(self.fact_builder.name_text(relation_text));
        (outer_path.len() + relation_name.len() <= MAXIMUM_NAME_BYTES).then(|| format!("{outer_path}{relation_name}"))
    }

    /// Lists the values that a value stands for or is one of.
    fn list_inner_values(&self, name_value: FactId, member_values: &MemberValues) -> Vec<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let (object_value, member_name) = match file_facts.expression(name_value) {
            Expression::NamedArgument {
                argument_value: inner_value,
                ..
            }
            | Expression::Spread(inner_value) => return vec![inner_value],
            Expression::Choice(value_list) => return file_facts.list_values(value_list).to_vec(),
            Expression::FunctionCall {
                function_name: member_name,
                argument_list,
                ..
            } if self
                .fact_builder
                .name_text(member_name)
                .eq_ignore_ascii_case("array_merge") =>
            {
                return file_facts.list_values(argument_list).to_vec();
            }

            // find the member that `self::RELATIONS`, `$this->relations` or `$this->relations()` stands for
            Expression::ClassConstant {
                class_value: object_value,
                constant_name: member_name,
            }
            | Expression::Property {
                object_value,
                property_name: member_name,
            }
            | Expression::Call {
                object_value,
                method_name: member_name,
                ..
            } => (object_value, member_name),
            _ => return Vec::new(),
        };

        // look the member up in the class around the code, because only that class is read here
        let (Expression::OwnObject(type_id) | Expression::OwnClass(type_id)) = file_facts.expression(object_value)
        else {
            return Vec::new();
        };
        member_values.get(&(type_id, member_name)).cloned().unwrap_or_default()
    }
}

/// Returns the names that a call loads, or the name of every relation if the call can load any.
fn to_known_names(relation_names: Option<BTreeSet<String>>) -> BTreeSet<String> {
    relation_names.unwrap_or_else(|| BTreeSet::from([ALL_RELATIONS.to_owned()]))
}

#[cfg(test)]
mod tests {
    use crate::php_syntax::php_reader::tests::read_facts;

    #[test]
    fn lists_the_relations_that_each_call_names() {
        let source_text = r"<?php
class Order extends Model {
    protected $with = ['owner'];
    public function read(Order $order) {
        $order->load(self::RELATIONS, ['items' => ['product:id,name', 'notes' => fn ($query) => $query]]);
        $order->with(['total' => $total, 'city' => fn ($query) => $query]);
        view('orders')->with('title', $title);
        $order->loadMissing($names);
        return $this->hasMany(Item::class)->chaperone();
    }
    private const RELATIONS = ['customer.address'];
}
";
        let loaded_relation_names = [
            "owner",
            "customer.address",
            "items",
            "items.notes",
            "items.product",
            "city",
            "order",
        ];
        assert_eq!(
            read_facts(source_text).list_loaded_relation_names(),
            [loaded_relation_names.to_vec(), vec![]]
        );
    }

    #[test]
    fn keeps_what_the_code_sets_for_every_row() {
        let source_text = r"<?php
class OrderResource extends JsonResource {
    public function toArray($request) {
        $this->resource->loadMissing('customer');
        $this->load('city');
        $this->items->load('product');
        $this->items->each(fn ($item) => $item->setRelation('order', $this->resource));
    }
}
";
        assert_eq!(
            read_facts(source_text).list_loaded_relation_names(),
            [
                vec!["customer", "city", "product", "order"],
                vec!["customer", "city", "order.*"]
            ]
        );
    }

    #[test]
    fn counts_a_file_past_a_limit_as_one_that_loads_every_relation() {
        let list_names = |code_text: &str| {
            let source_text = format!("<?php\nfunction read(Order $order) {{\n{code_text}\n}}\n");
            let file_facts = read_facts(&source_text);

            // return the names as texts, because the facts end here
            let loaded_relation_names = &file_facts.list_loaded_relation_names()[0];
            loaded_relation_names
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
        };

        // name more relations in one call than the search reads, and write a path of too many parts
        let name_texts: String = (0..100).map(|name_index| format!("'name{name_index}', ")).collect();
        let many_names = format!("[{name_texts}], [{name_texts}], [{name_texts}]");
        let long_path = "['orders_of_the_customer' => ".repeat(40) + "[]" + &"]".repeat(40);
        for argument_text in [many_names, long_path] {
            assert_eq!(list_names(&format!("$order->load({argument_text});")), ["*"]);
        }

        // name more relations in many calls than the file keeps
        let many_calls: String = (0..300)
            .map(|call_index| format!("$order->load('call{call_index}');\n"))
            .collect();
        let kept_names = list_names(&many_calls);
        assert_eq!((kept_names.len(), kept_names[255].as_str()), (258, "call255"));
        assert_eq!(kept_names[256..], ["*", "*"]);

        // repeat one call. a third one says nothing new, but the reader does not know what a dropped call loads
        assert_eq!(list_names(&"$order->load('customer');\n".repeat(3)), ["customer"; 2]);
        let repeated_calls = "$order->load('customer');\n".repeat(super::MAXIMUM_LOADING_CALLS);
        assert_eq!(list_names(&repeated_calls), ["*", "customer", "customer"]);
    }
}
