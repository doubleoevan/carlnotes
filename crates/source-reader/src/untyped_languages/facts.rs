//! Holds the declarations, the values and the operations that the walk of one file keeps for the link. An index points
//! into a list of the same file. The packed facts give a name its index among every file's names.

mod expressions;

pub use crate::name_table::{FactId, NO_FACT};
pub use expressions::{DeclaredType, Expression, ParameterKey};

/// Marks the value that the walk does not follow.
pub const UNKNOWN_EXPRESSION: FactId = 0;

/// Marks the value whose text the facts leave out, such as a number or a long known text.
pub const CONSTANT_EXPRESSION: FactId = 1;

/// Marks the list with no item.
pub const EMPTY_LIST: FactId = 0;

/// Holds the text of `true`. An array keeps an option that is on as this text.
pub const TRUE_TEXT: &str = "1";

/// Limits the values that the walk of one file writes down. The packed facts keep the ones that something reads.
pub const MAXIMUM_EXPRESSIONS: usize = 65_536;

/// Limits the operations that one file keeps. A long test file of a real app has about 20,000 of them.
pub const MAXIMUM_OPERATIONS: usize = 32_768;

/// Limits the values of an array. An item takes two of them, its key and its value.
pub const MAXIMUM_LIST_VALUES: usize = 256;

/// Limits the values of all lists of one file. A short file passes it if many calls copy one long list.
const MAXIMUM_FILE_LIST_VALUES: usize = 4 * MAXIMUM_EXPRESSIONS;

/// Limits the returned values that a function keeps. The last one replaces the one before it past the limit.
pub const MAXIMUM_RETURNED_VALUES: usize = 4;

/// Says what a type of the file is.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum TypeKind {
    /// Marks a class.
    #[default]
    Class,
    /// Marks an interface.
    Interface,
    /// Marks a trait.
    Trait,
    /// Marks an enum.
    Enum,
}

/// Holds a class, an interface, a trait or an enum.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct TypeFact {
    /// Holds the full name, or none for an anonymous class.
    pub name: FactId,
    /// Says what the type is.
    pub kind: TypeKind,
    /// Holds the line of the declaration.
    pub line: u32,
    /// Names the traits, the parents and the interfaces, in the order in which the program looks for a method.
    pub ancestor_names: Vec<FactId>,
    /// Says whether the type writes a property whose name only the running code knows, as in `$this->$name = 5`.
    pub can_write_any_property: bool,
}

/// Holds a function or a method.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FunctionFact {
    /// Holds a function's full name or a method's own name.
    pub name: FactId,
    /// Marks the method's type, or none for a function.
    pub owner: FactId,
    /// Holds the declared type of the returned value.
    pub return_type: DeclaredType,
    /// Lists the first returned values and the last one, in the order of the code.
    pub returned_values: Vec<FactId>,
}

/// Holds a property of a type.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PropertyFact {
    /// Names the property with no `$`.
    pub name: FactId,
    /// Marks the property's type.
    pub owner: FactId,
    /// Holds the property's declared type.
    pub declared_type: DeclaredType,
    /// Marks the value that the declaration starts with, or none.
    pub default_value: FactId,
    /// Marks the value that a method of the type assigns, or none.
    pub assigned_value: FactId,
    /// Says whether a second statement assigns the property.
    pub is_reassigned: bool,
    /// Says whether the code adds items to the property's list.
    pub has_added_items: bool,
    /// Says whether the type also sets the property on another object, as in `$copy->total = $total`.
    pub is_set_on_other_object: bool,
    /// Says whether code outside the type can write the property.
    pub is_writable_outside: bool,
    /// Says whether the type compares the property with known values and goes on with no other one.
    pub has_checked_value: bool,
}

/// Holds a constant of a type or of the whole program.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ConstantFact {
    /// Holds a global constant's full name or a class constant's own name.
    pub name: FactId,
    /// Marks the constant's type, or none for a global constant.
    pub owner: FactId,
    /// Marks the value, or none if the code gives none.
    pub value: FactId,
}

/// Says what an attribute stands before.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AttributeTarget {
    /// Marks a type by its index.
    Type(FactId),
    /// Marks a function or a method by its index.
    Function(FactId),
    /// Marks a property by its index.
    Property(FactId),
}

/// Holds an attribute, or an annotation that a comment writes in its place.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AttributeFact {
    /// Names the attribute's class.
    pub class_name: FactId,
    /// Marks the list of the arguments.
    pub argument_list: FactId,
    /// Says what the attribute stands before.
    pub target: AttributeTarget,
    /// Holds the attribute's line.
    pub line: u32,
}

/// Says how often the code of a context runs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ContextKind {
    /// Marks a `foreach`, whose code runs once for each item.
    ItemLoop,
    /// Marks a `for`, a `while` or a `do`.
    ConditionLoop,
    /// Marks a closure. The call that receives the closure says how often its code runs.
    Closure,
    /// Marks code that runs for few rounds of a loop: the body of `if ($count % 100 === 0)`, or what follows `??` in
    /// `$order->items_count ?? $order->items()->count()`.
    Batch,
}

/// Holds a loop, a closure or a counting condition around code.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ContextFact {
    /// Says how often the code runs.
    pub kind: ContextKind,
    /// Marks the context around this one.
    pub parent: FactId,
    /// Marks the list of a `foreach`, or the call that receives a closure.
    pub list_or_call: FactId,
    /// Counts the arguments before the closure.
    pub argument_index: u32,
    /// Marks the value that a closure returns last.
    pub returned_value: FactId,
}

/// Holds one place in the code that calls, creates or reads something.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct OperationFact {
    /// Marks the call, the creation or the read among the values.
    pub expression: FactId,
    /// Holds the line of the called, created or read name.
    pub line: u32,
    /// Marks the loop, the closure or the counting condition around the operation.
    pub context: FactId,
    /// Marks the function around the operation.
    pub function: FactId,
}

/// Holds a name that a `use` statement imports.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ImportFact {
    /// Holds the full name.
    pub full_name: FactId,
    /// Holds the name that the file's code writes.
    pub local_name: FactId,
    /// Says whether the statement imports a function or a constant.
    pub is_function_or_constant: bool,
}

/// Holds everything that one file keeps for the link.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FileFacts {
    /// Lists the imported names.
    pub imports: Vec<ImportFact>,
    /// Lists the classes that the code names, each one once.
    pub class_names: Vec<FactId>,
    /// Lists the types.
    pub types: Vec<TypeFact>,
    /// Lists the functions and the methods.
    pub functions: Vec<FunctionFact>,
    /// Lists the methods that have no body, as in an interface.
    pub abstract_functions: Vec<FactId>,
    /// Lists the methods with a parameter that takes any number of arguments, as `*names` does. The index of a later
    /// argument says nothing about its parameter there.
    pub variadic_functions: Vec<FactId>,
    /// Lists the properties.
    pub properties: Vec<PropertyFact>,
    /// Lists the constants.
    pub constants: Vec<ConstantFact>,
    /// Lists the attributes.
    pub attributes: Vec<AttributeFact>,
    /// Holds the line of the first `$_GET`, `$_POST`, `$_REQUEST` or `$_FILES` outside every function, or none.
    pub request_line: Option<u32>,
    /// Marks the list of class aliases that the file returns, as the settings of a framework do, or none.
    pub configured_aliases: FactId,
    /// Lists the calls that count for every file, such as `class_alias`, `bind` and the call of a parent's constructor
    /// with a class.
    pub declaring_calls: Vec<FactId>,
    /// Names the relations that the file loads. A relation that more than one call or property names is there twice.
    pub loaded_relation_names: Vec<FactId>,
    /// Names the relations that every row of the file brings, such as `order.*` for
    /// `$item->setRelation('order', $order)`.
    pub assigned_relation_names: Vec<FactId>,
    /// Names the properties that the file sets on other objects and classes, each one once, such as `total` for
    /// `$order->total = $total`. A property that only gets fixed values is not there.
    pub changed_property_names: Vec<FactId>,
    /// Lists the values. The first two are the unknown value and the constant one.
    pub expressions: Vec<Expression>,
    /// Holds the lists of values one after another. The number of a list's items stands before its items.
    pub value_lists: Vec<FactId>,
    /// Lists the loops, the closures and the counting conditions.
    pub contexts: Vec<ContextFact>,
    /// Lists the operations in the order of the code.
    pub operations: Vec<OperationFact>,
    /// Says whether the file has more values, lists or operations than its facts can hold.
    pub has_left_out_facts: bool,
}

impl Default for FileFacts {
    /// Starts with the unknown value, the constant value and the empty list.
    fn default() -> Self {
        Self {
            imports: Vec::new(),
            class_names: Vec::new(),
            types: Vec::new(),
            functions: Vec::new(),
            abstract_functions: Vec::new(),
            variadic_functions: Vec::new(),
            properties: Vec::new(),
            constants: Vec::new(),
            attributes: Vec::new(),
            request_line: None,
            configured_aliases: NO_FACT,
            declaring_calls: Vec::new(),
            loaded_relation_names: Vec::new(),
            assigned_relation_names: Vec::new(),
            changed_property_names: Vec::new(),
            expressions: vec![Expression::Unknown, Expression::Constant],
            value_lists: vec![0],
            contexts: Vec::new(),
            operations: Vec::new(),
            has_left_out_facts: false,
        }
    }
}

impl FileFacts {
    /// Returns a value. A missing one is unknown.
    pub fn expression(&self, expression_id: FactId) -> Expression {
        self.expressions
            .get(expression_id as usize)
            .copied()
            .unwrap_or(Expression::Unknown)
    }

    /// Lists the items of a list of values.
    pub fn list_values(&self, list_id: FactId) -> &[FactId] {
        let list_start = list_id as usize;
        let item_count = self.value_lists.get(list_start).copied().unwrap_or(0) as usize;
        self.value_lists
            .get(list_start + 1..list_start + 1 + item_count)
            .unwrap_or_default()
    }

    /// Lists the values that a choice is one of, or any other value alone. None of the listed ones is a choice.
    pub fn list_choices<'values>(&'values self, given_value: &'values FactId) -> &'values [FactId] {
        match self.expression(*given_value) {
            Expression::Choice(choice_list) => self.list_values(choice_list),
            _ => std::slice::from_ref(given_value),
        }
    }

    /// Finds a property of a type by its name.
    pub fn find_property(&self, type_index: FactId, property_name: FactId) -> Option<&PropertyFact> {
        let mut property_facts = self.properties.iter();
        property_facts.find(|property_fact| (property_fact.owner, property_fact.name) == (type_index, property_name))
    }

    /// Calls a function with each value that a value is made of.
    pub fn visit_inner_values(&self, outer_expression: Expression, visit_value: &mut dyn FnMut(FactId)) {
        // take the values that the expression names one by one
        let (inner_values, value_list) = match outer_expression {
            Expression::Joined(value_list) | Expression::Choice(value_list) | Expression::Array(value_list) => {
                ([None, None], value_list)
            }
            Expression::Query {
                query_text: inner_value,
                ..
            }
            | Expression::Address {
                address_text: inner_value,
                ..
            }
            | Expression::ClassConstant {
                class_value: inner_value,
                ..
            }
            | Expression::Property {
                object_value: inner_value,
                ..
            }
            | Expression::NamedArgument {
                argument_value: inner_value,
                ..
            }
            | Expression::Element(inner_value)
            | Expression::ItemOf(inner_value)
            | Expression::KeyOf(inner_value)
            | Expression::Spread(inner_value) => ([Some(inner_value), None], EMPTY_LIST),
            Expression::Call {
                object_value,
                argument_list,
                ..
            } => ([Some(object_value), None], argument_list),
            Expression::New {
                class_value,
                argument_list,
            } => ([Some(class_value), None], argument_list),
            Expression::FunctionCall { argument_list, .. } => ([None, None], argument_list),
            Expression::AppendedList {
                earlier_list,
                added_item,
            } => ([Some(earlier_list), Some(added_item)], EMPTY_LIST),
            Expression::ChangedVariable {
                earlier_value,
                changing_call,
            } => ([Some(earlier_value), Some(changing_call)], EMPTY_LIST),
            // stop at any other value, which is made of no value
            _ => return,
        };

        // visit the named values and then the values of the list
        inner_values.into_iter().flatten().for_each(&mut *visit_value);
        self.list_values(value_list).iter().copied().for_each(visit_value);
    }

    /// Adds a list of values. A list past the limit of the file has no item.
    pub fn add_list(&mut self, item_values: &[FactId]) -> FactId {
        if item_values.is_empty() {
            return EMPTY_LIST;
        }

        // leave room for the number of the items, which stands before them
        if self.value_lists.len() + item_values.len() >= MAXIMUM_FILE_LIST_VALUES {
            self.has_left_out_facts = true;
            return EMPTY_LIST;
        }

        // write the list
        let list_id = to_fact_id(self.value_lists.len());
        self.value_lists.push(to_fact_id(item_values.len()));
        self.value_lists.extend_from_slice(item_values);
        list_id
    }
}

/// Returns the index of an item in a list. A list never reaches the largest number, because the walk limits it.
pub fn to_fact_id(item_index: usize) -> FactId {
    FactId::try_from(item_index).unwrap_or(NO_FACT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_a_list_past_the_limit_of_the_file_empty() {
        let mut file_facts = FileFacts::default();
        let long_list = [CONSTANT_EXPRESSION; MAXIMUM_LIST_VALUES];
        let list_count = MAXIMUM_FILE_LIST_VALUES / MAXIMUM_LIST_VALUES + 1;
        let list_ids: Vec<FactId> = (0..list_count).map(|_| file_facts.add_list(&long_list)).collect();

        // the first lists keep their values
        assert_eq!(file_facts.list_values(list_ids[0]), long_list);
        assert_eq!(list_ids.last(), Some(&EMPTY_LIST));
        assert!(file_facts.value_lists.len() <= MAXIMUM_FILE_LIST_VALUES);
        assert!(file_facts.has_left_out_facts);
    }
}
