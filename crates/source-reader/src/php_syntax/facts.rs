//! Holds what the walk of one PHP file keeps for the link: the file's declarations, its values and the operations of
//! its code. An index points into a list of the same file. The packed facts give a name its index among every file's
//! names.

mod expressions;

pub use crate::name_table::{FactId, NO_FACT};
pub use expressions::{DeclaredType, PhpExpression};

/// Marks the value that the walk does not follow.
pub const UNKNOWN_EXPRESSION: FactId = 0;

/// Marks the value whose text the facts leave out, such as a number or a long known text.
pub const CONSTANT_EXPRESSION: FactId = 1;

/// Marks the list with no item.
pub const EMPTY_LIST: FactId = 0;

/// Holds the text that PHP gives `true`. An array keeps an option that is on as this text.
pub const TRUE_TEXT: &str = "1";

/// Limits the values that the walk of one file writes down. The packed facts keep the ones that something reads.
pub const MAXIMUM_EXPRESSIONS: usize = 65_536;

/// Limits the operations that one file keeps.
pub const MAXIMUM_OPERATIONS: usize = 8192;

/// Limits the values of an array. An item takes two of them, its key and its value.
pub const MAXIMUM_LIST_VALUES: usize = 256;

/// Says what a type of the file is.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum PhpTypeKind {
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
pub struct PhpType {
    /// Holds the full name, or none for an anonymous class.
    pub name: FactId,
    /// Says what the type is.
    pub kind: PhpTypeKind,
    /// Holds the line of the declaration.
    pub line: u32,
    /// Names the traits, the parents and the interfaces, in the order in which PHP looks for a method.
    pub ancestor_names: Vec<FactId>,
    /// Says whether the type writes a property whose name only the running code knows, as in `$this->$name = 5`.
    pub can_write_any_property: bool,
}

/// Holds a function or a method.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PhpFunction {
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
pub struct PhpProperty {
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
}

/// Holds a constant of a type or of the whole program.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PhpConstant {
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
pub struct PhpAttribute {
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
pub struct PhpContext {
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
pub struct PhpOperation {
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
pub struct PhpImport {
    /// Holds the full name.
    pub full_name: FactId,
    /// Holds the name that the file's code writes.
    pub local_name: FactId,
    /// Says whether the statement imports a function or a constant.
    pub is_function_or_constant: bool,
}

/// Holds everything that one file keeps for the link.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PhpFileFacts {
    /// Lists the imported names.
    pub imports: Vec<PhpImport>,
    /// Lists the classes that the code names, each one once.
    pub class_names: Vec<FactId>,
    /// Lists the types.
    pub types: Vec<PhpType>,
    /// Lists the functions and the methods.
    pub functions: Vec<PhpFunction>,
    /// Lists the methods that have no body, as in an interface.
    pub abstract_functions: Vec<FactId>,
    /// Lists the properties.
    pub properties: Vec<PhpProperty>,
    /// Lists the constants.
    pub constants: Vec<PhpConstant>,
    /// Lists the attributes.
    pub attributes: Vec<PhpAttribute>,
    /// Holds the line of the first `$_GET`, `$_POST`, `$_REQUEST` or `$_FILES` outside every function, or none.
    pub request_line: Option<u32>,
    /// Marks the list of class aliases that the file returns, as Laravel's `config/app.php` does, or none.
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
    pub expressions: Vec<PhpExpression>,
    /// Holds the lists of values one after another. The number of a list's items stands before its items.
    pub value_lists: Vec<FactId>,
    /// Lists the loops, the closures and the counting conditions.
    pub contexts: Vec<PhpContext>,
    /// Lists the operations in the order of the code.
    pub operations: Vec<PhpOperation>,
}

impl Default for PhpFileFacts {
    /// Starts with the unknown value, the constant value and the empty list.
    fn default() -> Self {
        Self {
            imports: Vec::new(),
            class_names: Vec::new(),
            types: Vec::new(),
            functions: Vec::new(),
            abstract_functions: Vec::new(),
            properties: Vec::new(),
            constants: Vec::new(),
            attributes: Vec::new(),
            request_line: None,
            configured_aliases: NO_FACT,
            declaring_calls: Vec::new(),
            loaded_relation_names: Vec::new(),
            assigned_relation_names: Vec::new(),
            changed_property_names: Vec::new(),
            expressions: vec![PhpExpression::Unknown, PhpExpression::Constant],
            value_lists: vec![0],
            contexts: Vec::new(),
            operations: Vec::new(),
        }
    }
}

impl PhpFileFacts {
    /// Returns a value. A missing one is unknown.
    pub fn expression(&self, expression_id: FactId) -> PhpExpression {
        self.expressions
            .get(expression_id as usize)
            .copied()
            .unwrap_or(PhpExpression::Unknown)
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
            PhpExpression::Choice(choice_list) => self.list_values(choice_list),
            _ => std::slice::from_ref(given_value),
        }
    }

    /// Calls a function with each value that a value is made of.
    pub fn visit_inner_values(&self, php_expression: PhpExpression, visit_value: &mut dyn FnMut(FactId)) {
        // take the values that the expression names one by one
        let (inner_values, value_list) = match php_expression {
            PhpExpression::Joined(value_list)
            | PhpExpression::Choice(value_list)
            | PhpExpression::Array(value_list) => ([None, None], value_list),
            PhpExpression::Query {
                query_text: inner_value,
                ..
            }
            | PhpExpression::Address {
                address_text: inner_value,
                ..
            }
            | PhpExpression::ClassConstant {
                class_value: inner_value,
                ..
            }
            | PhpExpression::Property {
                object_value: inner_value,
                ..
            }
            | PhpExpression::NamedArgument {
                argument_value: inner_value,
                ..
            }
            | PhpExpression::Element(inner_value)
            | PhpExpression::ItemOf(inner_value)
            | PhpExpression::KeyOf(inner_value)
            | PhpExpression::Spread(inner_value) => ([Some(inner_value), None], EMPTY_LIST),
            PhpExpression::Call {
                object_value,
                argument_list,
                ..
            } => ([Some(object_value), None], argument_list),
            PhpExpression::New {
                class_value,
                argument_list,
            } => ([Some(class_value), None], argument_list),
            PhpExpression::FunctionCall { argument_list, .. } => ([None, None], argument_list),
            PhpExpression::AppendedList {
                earlier_list,
                added_item,
            } => ([Some(earlier_list), Some(added_item)], EMPTY_LIST),
            PhpExpression::ChangedVariable {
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

    /// Adds a list of values.
    pub fn add_list(&mut self, item_values: &[FactId]) -> FactId {
        if item_values.is_empty() {
            return EMPTY_LIST;
        }

        // write the number of the items before them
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
