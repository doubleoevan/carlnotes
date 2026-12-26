//! Says what a value of a file is. A value names its parts by their indexes among the file's values and lists.

use crate::name_table::{FactId, NO_FACT};

/// Says what a value of the file is.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Expression {
    /// Marks a value that the walk does not follow. The value can change.
    Unknown,
    /// Marks a value that cannot change the meaning of a text around it: a number, a truth value, a cast to one or a
    /// long fixed text.
    Constant,
    /// Holds a short known text.
    Text(FactId),
    /// Holds a text that starts as a database query.
    Query {
        /// Marks the text's own value.
        query_text: FactId,
        /// Says whether the query reads rows with no limit.
        is_unlimited_query: bool,
        /// Says whether the query has a condition for the rows.
        has_condition: bool,
    },
    /// Holds a text that starts as a web address.
    Address {
        /// Marks the text's own value.
        address_text: FactId,
        /// Says whether the text names its host before any value that can change.
        has_fixed_host: bool,
    },
    /// Joins the values of a list to one text.
    Joined(FactId),
    /// Holds one of the values of a list, such as the two sides of `??`.
    Choice(FactId),
    /// Holds a value with a declared type.
    Typed(DeclaredType),
    /// Names a class, as `Order::class` and `Order::find()` do.
    ClassName(FactId),
    /// Holds `$this`, with the index of the type around the code.
    OwnObject(FactId),
    /// Names the class around the code, as `self` and `static` do, with the index of its type.
    OwnClass(FactId),
    /// Names the parent of the class around the code, with the index of its type.
    ParentClass(FactId),
    /// Reads a constant or a case of a class.
    ClassConstant {
        /// Marks the class.
        class_value: FactId,
        /// Names the constant.
        constant_name: FactId,
    },
    /// Reads a constant that belongs to no class.
    ConstantName {
        /// Names the constant.
        constant_name: FactId,
        /// Names the namespace that the program looks in before the global one, or none if the name is a full one.
        namespace_name: FactId,
    },
    /// Holds a value of the request, such as `$_GET`.
    RequestValue {
        /// Says whether the server itself writes some of the value's keys, as in `$_SERVER`.
        has_server_keys: bool,
    },
    /// Holds the folder of the file, as `__DIR__` does.
    OwnFolder,
    /// Holds the path of the file, as `__FILE__` does.
    OwnPath,
    /// Holds a variable of a template that no loop of it sets. The code that renders the template passes its value.
    PassedVariable(FactId),
    /// Holds what the callers of a method pass for one of its parameters.
    Parameter {
        /// Marks the method among the file's functions.
        function_index: FactId,
        /// Says which parameter it is.
        parameter_key: ParameterKey,
    },
    /// Reads a property of an object or of a class.
    Property {
        /// Marks the object or the class.
        object_value: FactId,
        /// Names the property.
        property_name: FactId,
    },
    /// Calls a method of an object or of a class.
    Call {
        /// Marks the object or the class.
        object_value: FactId,
        /// Names the method.
        method_name: FactId,
        /// Marks the list of the arguments.
        argument_list: FactId,
    },
    /// Calls a function, or runs a statement such as `echo` that a check reads as one.
    FunctionCall {
        /// Names the function.
        function_name: FactId,
        /// Names the namespace that the program looks in before the global one, or none if the name is a full one.
        namespace_name: FactId,
        /// Marks the list of the arguments.
        argument_list: FactId,
    },
    /// Creates an object of a class.
    New {
        /// Marks the class.
        class_value: FactId,
        /// Marks the list of the arguments.
        argument_list: FactId,
    },
    /// Holds the value at one index of a list, such as `$orders[0]`.
    Element(FactId),
    /// Holds each value of a list in turn, as the variable of a `foreach` does.
    ItemOf(FactId),
    /// Holds each key of a list in turn.
    KeyOf(FactId),
    /// Holds an array. Its list has a key and a value for each item, with the unknown value for a missing key.
    Array(FactId),
    /// Holds a list that the code adds to inside a loop, or inside a closure that shares the list.
    AppendedList {
        /// Marks the list before.
        earlier_list: FactId,
        /// Marks the added item.
        added_item: FactId,
    },
    /// Holds an argument with a label, such as `concurrency: 5`.
    NamedArgument {
        /// Names the parameter.
        argument_name: FactId,
        /// Marks the value.
        argument_value: FactId,
    },
    /// Holds a list that a call spreads over its arguments.
    Spread(FactId),
    /// Holds a closure by the index of its context.
    Closure(FactId),
    /// Holds what a parameter of a closure gets from the call that receives the closure.
    ClosureParameter {
        /// Marks the closure's context.
        context_id: FactId,
        /// Counts the parameters before it.
        parameter_index: u32,
    },
    /// Holds a variable after a statement that calls one of its methods, such as `$query->with('customer');`.
    ChangedVariable {
        /// Marks the variable's value before the statement.
        earlier_value: FactId,
        /// Marks the call.
        changing_call: FactId,
    },
}

impl Expression {
    /// Says whether the code writes the value itself, so nothing outside the code can change it.
    pub fn is_written(self) -> bool {
        matches!(
            self,
            Self::Constant
                | Self::Text(_)
                | Self::ClassName(_)
                | Self::OwnClass(_)
                | Self::ParentClass(_)
                | Self::ClassConstant { .. }
                | Self::ConstantName { .. }
                | Self::OwnFolder
                | Self::OwnPath
        )
    }

    /// Says whether the value is a class that the code names, as the object of a static call is.
    pub fn is_class(self) -> bool {
        matches!(self, Self::ClassName(_) | Self::OwnClass(_) | Self::ParentClass(_))
    }
}

/// Says which argument of a call a parameter gets.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum ParameterKey {
    /// Counts the parameters before it.
    Index(u32),
    /// Names the label that the caller writes.
    Label(FactId),
}

/// Holds the type that a declaration or a comment gives a value.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct DeclaredType {
    /// Names the class, which is the first one for `Order|Invoice`, or none if the type does not tell it.
    pub class_name: FactId,
    /// Names the class of each element, such as `Order` in `Collection<int, Order>` and `Order[]`.
    pub element_class_name: FactId,
    /// Marks a number or a truth value.
    pub is_number: bool,
    /// Marks `self`, `static` and `$this`, which stand for the class that the declaration is read on.
    pub is_own_class: bool,
    /// Marks a parameter whose rows bring no relation: a row that a route finds, or the query of a local scope.
    pub has_no_relations_loaded: bool,
}

impl DeclaredType {
    /// Holds no type.
    pub const NONE: Self = Self {
        class_name: NO_FACT,
        element_class_name: NO_FACT,
        is_number: false,
        is_own_class: false,
        has_no_relations_loaded: false,
    };

    /// Says whether the declaration gives no type that the link can use.
    pub fn is_none(self) -> bool {
        self == Self::NONE
    }
}
