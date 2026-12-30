//! Reads the methods, the constructors, the operators and the local functions of a C# file with their parameters.

use super::declarations::is_type_declaration;
use super::value_parts::ValueOwner;
use super::{CSharpReader, OpenNode};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, to_field};
use crate::read_request::InspectionKind;
use crate::read_result::SymbolKind;
use crate::shared_text::SharedText;
use crate::syntax_tree::to_line;
use crate::typed_languages::facts::{FactId, FieldFact, FunctionFact, NO_FACT, UNKNOWN_EXPRESSION, to_fact_id};

/// Names the type that every other type extends.
const OBJECT_TYPE_NAME: &str = "object";

/// Names the attribute of a parameter that the app gives a service.
const SERVICE_ATTRIBUTE: &str = "FromServices";

/// Lists the calls that give the second parameter of their lambda the index of the row in its list.
const COUNTING_CALLS: [&str; 3] = ["Select", "SelectMany", "Where"];

/// Says what a call gives a parameter.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ParameterRole {
    /// Takes the value that an extension method extends.
    Extended,
    /// Takes one argument of every call.
    Required,
    /// Has a value if the call gives none.
    Optional,
    /// Takes any number of arguments.
    VariableArguments,
}

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Enters a function. The code inside names the function by its index. The walk adds the name and the types as it
    /// leaves the function. A loop around the function does not repeat the code inside.
    pub(super) fn enter_function(&mut self, function_kind: CSharpKind) {
        let function_id = to_fact_id(self.fact_builder.file_facts.functions.len());
        self.fact_builder.file_facts.functions.push(FunctionFact {
            name: NO_FACT,
            owner: self.fact_builder.current_type,
            extension_receiver: self.extension_receiver,
            return_type: NO_FACT,
            parameters: Vec::new(),
            annotations: Vec::new(),
            line: 0,
            is_private: false,
            is_suspend: false,
            is_local: function_kind == CSharpKind::LocalFunction,
            required_count: 0,
            has_variable_arguments: false,
            has_no_code: false,
            is_public: false,
            has_fixed_result: false,
            is_static: false,
            labels: NO_FACT,
        });
        self.fact_builder.current_function = function_id;
        self.fact_builder.current_context = NO_FACT;
    }

    /// Leaves a function: lists its symbol and writes down its name, its return type and its marks.
    pub(super) fn leave_function(&mut self, open_node: &OpenNode<'tree>) {
        match open_node.kind {
            CSharpKind::LocalFunction => self.add_symbol(open_node, SymbolKind::Function, false),
            CSharpKind::Operator | CSharpKind::Conversion | CSharpKind::Destructor => {
                let written_name = self.to_special_member_name(open_node);
                let is_exported = self.is_member_exported(open_node);
                self.add_named_symbol(open_node, written_name, SymbolKind::Method, is_exported);
            }

            // every other function has the name that the code gives it
            _ => {
                let is_exported = self.is_member_exported(open_node);
                self.add_symbol(open_node, SymbolKind::Method, is_exported);
            }
        }

        // only a method and a local function can be called by a name of their own
        let name_child = self
            .find_child(open_node, CSHARP_FIELDS.name)
            .filter(|_| matches!(open_node.kind, CSharpKind::Method | CSharpKind::LocalFunction));
        let function_name_id = name_child.map_or(NO_FACT, |name_child| {
            let function_name = self.node_text(name_child.node);
            self.fact_builder.intern(function_name)
        });

        // read what it returns and its marks
        let return_type = self.read_return_type(open_node);
        let is_async = self.has_modifier(open_node, "async");

        // no code calls a static constructor by its name, or a method of an interface alone such as `void
        // IDisposable.Dispose()`
        let is_static_constructor = open_node.kind == CSharpKind::Constructor && self.has_modifier(open_node, "static");
        let is_private = is_static_constructor || self.has_child_of_kind(open_node, CSharpKind::ExplicitInterface);
        let is_public = self.has_modifier(open_node, "public");

        // a function whose code is one expression returns its value
        if let Some(body_child) = self.find_child(open_node, CSHARP_FIELDS.body)
            && body_child.kind == CSharpKind::ArrowBody
        {
            self.add_returned_value(body_child.value);
        }

        // check whether it returns the same value each time. a subclass can replace a virtual method
        let returned_value = self
            .returned_values
            .remove(&(self.fact_builder.current_function, NO_FACT));
        let has_fixed_result = returned_value.is_some_and(|returned_id| self.fact_builder.is_constant(returned_id))
            && !self.has_modifier(open_node, "virtual");

        // write down what the walk now knows about the function
        let function_index = self.fact_builder.current_function as usize;
        if let Some(function_fact) = self.fact_builder.file_facts.functions.get_mut(function_index) {
            function_fact.name = function_name_id;
            function_fact.return_type = return_type;
            function_fact.line =
                to_fact_id(name_child.map_or(open_node.declaration_line, |name_child| to_line(name_child.node)));
            // mark what the declaration says about it
            function_fact.is_suspend = is_async;
            function_fact.is_private = is_private;
            function_fact.has_no_code = to_field(open_node.node, CSHARP_FIELDS.body).is_none();
            function_fact.is_public = is_public;
            function_fact.has_fixed_result = has_fixed_result;
        }
    }

    /// Returns the index of the type that a function returns.
    pub(super) fn read_return_type(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let return_child = self
            .find_child(open_node, CSHARP_FIELDS.returns)
            .or_else(|| self.find_child(open_node, CSHARP_FIELDS.written_type));
        return_child.map_or(NO_FACT, |return_child| {
            self.read_member_type(return_child, open_node.next_type_parameter_count)
        })
    }

    /// Names a member that has no plain name: `operator +` for an operator, `operator int` for a conversion to a number
    /// and `~Order` for the finalizer of `Order`.
    fn to_special_member_name(&self, open_node: &OpenNode<'tree>) -> SharedText {
        // the name starts with the word `operator` or the sign `~` and ends before the parameters
        let mut tree_cursor = open_node.node.walk();
        let name_texts: Vec<&str> = open_node
            .node
            .children(&mut tree_cursor)
            .skip_while(|child_node| !matches!(child_node.kind(), "operator" | "~"))
            .take_while(|child_node| child_node.kind() != "parameter_list")
            .map(|child_node| self.node_text(child_node))
            .collect();

        // write a finalizer as the code does, such as `~Order`
        let name_text = name_texts.join(" ");
        SharedText::from(name_text.replace("~ ", "~").as_str())
    }

    /// Reads a parameter: a name of the function's code, or a field of the type for a primary constructor.
    pub(super) fn read_parameter(&mut self, open_node: &OpenNode<'tree>) {
        let written_type = self.read_declared_type(open_node);
        let name_node = self
            .find_child(open_node, CSHARP_FIELDS.name)
            .map(|name_child| name_child.node);
        let name_text = name_node.map(|name_node| self.node_text(name_node));

        // nothing follows the name of a parameter that every call gives a value
        let parameter_role = if self.has_modifier(open_node, "this") {
            ParameterRole::Extended
        } else if name_node.is_some_and(|name_node| name_node.end_byte() < open_node.node.end_byte()) {
            ParameterRole::Optional
        } else {
            ParameterRole::Required
        };

        // the value of an `extension` block belongs to every member of the block
        let owner_node = self.open_nodes.last().copied();
        let is_block_value = owner_node.is_some_and(|owner_node| owner_node.kind == CSharpKind::Extension);
        let extended_type = if is_block_value || parameter_role == ParameterRole::Extended {
            self.read_extended_type(open_node)
        } else {
            NO_FACT
        };

        // keep the type for the members of the block
        if is_block_value {
            self.extension_receiver = extended_type;
        }

        // a parameter stands in the list of its owner
        let parameter_index = owner_node.map_or(0, |list_node| open_node.first_child - list_node.first_child);
        let added_type = if parameter_role == ParameterRole::Extended {
            extended_type
        } else {
            written_type
        };
        self.add_parameter(added_type, parameter_role);

        // give the name a value. the app gives a service itself
        if let Some(name_text) = name_text {
            let is_service = self.is_security()
                && self.child_readings[open_node.first_child..]
                    .iter()
                    .any(|child_reading| {
                        child_reading.kind == CSharpKind::AttributeList
                            && self.node_text(child_reading.node).contains(SERVICE_ATTRIBUTE)
                    });
            // let the code after it read the name
            self.bind_parameter(name_text, written_type, parameter_index);
            self.name_bound_parameter(name_text, is_service);
        }
    }

    /// Reads the one parameter of a lambda with no brackets around it, as in `order => order.Id`.
    pub(super) fn read_implicit_parameter(&mut self, name_text: &'source str) {
        self.bind_parameter(name_text, NO_FACT, 0);
        self.name_bound_parameter(name_text, false);
    }

    /// Writes down which function or which lambda takes a parameter, for a Security check. A service that the app gives
    /// a parameter comes from no caller.
    fn name_bound_parameter(&mut self, name_text: &str, is_service: bool) {
        let Some(parameter_value) = self.local_names.find_value(name_text) else {
            return;
        };

        // say which code takes the value
        let value_owner = if is_service {
            ValueOwner::None
        } else if self.fact_builder.current_context == NO_FACT {
            ValueOwner::Function(self.fact_builder.current_function)
        } else {
            ValueOwner::Lambda(self.fact_builder.current_context)
        };

        // a check asks what the name says about the value
        self.name_parameter(name_text, parameter_value, value_owner);
    }

    /// Returns the index of the type that an extension method extends. Returns `object` for a type that has no name in
    /// the read, because the method can then extend every value.
    fn read_extended_type(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let method_node = self
            .open_nodes
            .iter()
            .rev()
            .find(|outer_node| outer_node.kind != CSharpKind::ParameterList);
        let method_start = method_node.map_or(0, |method_node| method_node.next_type_parameter_count);

        // read the type with the type parameters of the method
        let type_child = self.find_child(open_node, CSHARP_FIELDS.written_type);
        match type_child.map(|type_child| self.read_member_type(type_child, method_start)) {
            Some(extended_type) if extended_type != NO_FACT => extended_type,
            _ => self.fact_builder.add_written_type(OBJECT_TYPE_NAME, Vec::new()),
        }
    }

    /// Reads a `params` array. The grammar puts its type and its name straight into the list.
    pub(super) fn read_last_parameter(&mut self, open_node: &OpenNode<'tree>) {
        let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) else {
            return;
        };
        let written_type = self.read_declared_type(open_node);
        self.add_parameter(written_type, ParameterRole::VariableArguments);
        self.bind_parameter(self.node_text(name_child.node), written_type, usize::MAX);
    }

    /// Adds the type of a parameter to its function. The first one of an extension method is what the method extends.
    fn add_parameter(&mut self, written_type: FactId, parameter_role: ParameterRole) {
        // a lambda, an indexer and a type have no function of their own
        let owner_node = self
            .open_nodes
            .iter()
            .rev()
            .find(|open_node| !matches!(open_node.kind, CSharpKind::ParameterList));
        if !owner_node.is_some_and(|owner_node| is_function_kind(owner_node.kind)) {
            return;
        }

        // find the function around the walk's position
        let function_index = self.fact_builder.current_function as usize;
        let Some(function_fact) = self.fact_builder.file_facts.functions.get_mut(function_index) else {
            return;
        };
        if parameter_role == ParameterRole::Extended {
            function_fact.extension_receiver = written_type;
            return;
        }

        // count the arguments that a call has to write
        function_fact.parameters.push(written_type);
        match parameter_role {
            ParameterRole::Required => function_fact.required_count = function_fact.required_count.saturating_add(1),
            ParameterRole::VariableArguments => function_fact.has_variable_arguments = true,
            ParameterRole::Optional | ParameterRole::Extended => {}
        }
    }

    /// Gives the name of a parameter its value.
    fn bind_parameter(&mut self, name_text: &'source str, written_type: FactId, parameter_index: usize) {
        let owner_kind = self
            .open_nodes
            .iter()
            .rev()
            .find_map(|open_node| (open_node.kind != CSharpKind::ParameterList).then_some(open_node.kind));

        // the code of a type reads the parameters of its primary constructor as fields. a delegate has no code
        if owner_kind == Some(CSharpKind::Delegate) {
            return;
        }
        if owner_kind.is_some_and(is_type_declaration) {
            self.add_constructor_field(name_text, written_type, owner_kind == Some(CSharpKind::Record));
            return;
        }

        // the call that takes a lambda decides what the lambda's first parameter is
        let is_untyped_lambda = owner_kind == Some(CSharpKind::Lambda) && written_type == NO_FACT;
        let parameter_value = if is_untyped_lambda && self.reader_input.inspection_kind == InspectionKind::Upgrades {
            self.find_lambda_input(parameter_index)
        // the first parameter holds one row of the list
        } else if is_untyped_lambda && parameter_index == 0 {
            self.find_lambda_row()
        } else if is_untyped_lambda && parameter_index == 1 && self.is_security() && self.has_row_index() {
            self.value_of_number()
        } else {
            self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION)
        };

        // let the code after it read the name
        self.local_names.bind_name(name_text, parameter_value);
    }

    /// Says whether the call that takes the lambda around the walk's position gives it the index of each row.
    fn has_row_index(&mut self) -> bool {
        let context_index = self.fact_builder.current_context as usize;
        let context_fact = self.fact_builder.file_facts.contexts.get(context_index).copied();

        // compare the name of the call that takes the lambda
        context_fact.is_some_and(|context_fact| {
            COUNTING_CALLS
                .iter()
                .any(|counting_call| self.fact_builder.intern(counting_call) == context_fact.name)
        })
    }

    /// Adds a parameter of a primary constructor as a field. Only a record shows it to other code.
    fn add_constructor_field(&mut self, name_text: &str, written_type: FactId, is_visible_member: bool) {
        let field_fact = FieldFact {
            is_private: !is_visible_member,
            ..self.start_field_fact(name_text, written_type)
        };
        self.fact_builder.file_facts.fields.push(field_fact);
    }
}

/// Says whether a node declares a function with parameters of its own.
fn is_function_kind(csharp_kind: CSharpKind) -> bool {
    matches!(
        csharp_kind,
        CSharpKind::Method
            | CSharpKind::Constructor
            | CSharpKind::Operator
            | CSharpKind::Conversion
            | CSharpKind::LocalFunction
    )
}
