//! Builds the facts of a Java, Kotlin or C# file while a reader walks the file's syntax tree.

// the names in reach of the walk's position, and the type, the function and the loop or lambda around it
pub mod bound_names;
pub mod walk_position;

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::language::SyntaxLanguage;
use crate::name_table::SharedNames;
use crate::syntax_tree::to_end_line;
use crate::typed_languages::fact_builder::bound_names::FieldBinding;
use crate::typed_languages::fact_builder::walk_position::WalkFrame;
use crate::typed_languages::facts::{
    Expression, FactId, FileFacts, FirstArgumentKind, MAXIMUM_EXPRESSIONS, MAXIMUM_OPERATIONS, NO_FACT, NameUse,
    OPERATION_RESULT, OperationFact, OperationKind, UNKNOWN_EXPRESSION, WrittenType, to_fact_id, to_operation_index,
};
use crate::typed_languages::to_line_id;

/// Limits the arguments that an operation keeps, unless a reader asks for more.
const MAXIMUM_ARGUMENTS: usize = 4;

/// Holds an operation before the builder gives it its function and context.
pub struct NewOperation<'tree> {
    /// Holds a node that ends with the called or read name. The operation's line is the line of that name.
    pub name_node: Node<'tree>,
    /// Says what the operation does.
    pub kind: OperationKind,
    /// Marks the called or read name.
    pub name: FactId,
    /// Marks the receiver's expression.
    pub receiver: FactId,
    /// Lists the argument expressions.
    pub arguments: Vec<FactId>,
}

/// Builds one file's facts.
pub struct FactBuilder<'names> {
    /// Holds the facts so far.
    pub file_facts: FileFacts,
    /// Marks the type around the walk's position.
    pub current_type: FactId,
    /// Marks the function around the walk's position.
    pub current_function: FactId,
    /// Marks the loop or lambda around the walk's position.
    pub current_context: FactId,
    /// Limits the arguments that an operation keeps.
    pub argument_limit: usize,
    /// Holds the names that every file of the read shares.
    shared_names: &'names SharedNames,
    /// Finds the index of a name that the file already wrote, without the lock on the read's names.
    name_ids: HashMap<String, FactId>,
    /// Finds the expression of a node that the walk left.
    expression_ids: HashMap<usize, FactId>,
    /// Finds the one expression of a type name or of a type's own instance.
    shared_expressions: HashMap<Expression, FactId>,
    /// Finds the one index of each written type.
    written_type_ids: HashMap<WrittenType, FactId>,
    /// Holds the names of the functions that the file declares, as far as the walk has met their types.
    own_function_names: HashSet<FactId>,
    /// Holds the local names of each open scope.
    local_scopes: Vec<Vec<(FactId, FactId)>>,
    /// Holds a frame for each open node that opened a scope, a type, a function, a loop or a lambda.
    walk_frames: Vec<WalkFrame>,
    /// Holds the number of operations that the file had as each loop or lambda opened, by the index of the loop or
    /// lambda.
    first_operation_indexes: Vec<usize>,
    /// Holds each type's fields by the type's index.
    type_fields: Vec<Vec<FieldBinding>>,
    /// Holds a Kotlin file's top-level properties.
    top_level_fields: Vec<FieldBinding>,
    /// Holds the type names that the facts already list.
    listed_type_names: HashSet<FactId>,
    /// Holds the value names that the facts already list.
    listed_value_names: HashSet<FactId>,
    /// Holds the listed value names that stand somewhere without a dot after them.
    names_without_dot: HashSet<FactId>,
    /// Holds the expressions that the file alone shows to be compile-time constants.
    constant_expressions: HashSet<FactId>,
}

impl<'names> FactBuilder<'names> {
    /// Starts a file's facts.
    pub fn new(language: SyntaxLanguage, shared_names: &'names SharedNames) -> Self {
        Self {
            file_facts: FileFacts::new(language),
            current_type: NO_FACT,
            current_function: NO_FACT,
            current_context: NO_FACT,
            argument_limit: MAXIMUM_ARGUMENTS,
            shared_names,
            name_ids: HashMap::new(),
            expression_ids: HashMap::new(),
            shared_expressions: HashMap::new(),
            written_type_ids: HashMap::new(),
            own_function_names: HashSet::new(),
            local_scopes: Vec::new(),
            walk_frames: Vec::new(),
            first_operation_indexes: Vec::new(),
            type_fields: Vec::new(),
            top_level_fields: Vec::new(),
            listed_type_names: HashSet::new(),
            listed_value_names: HashSet::new(),
            names_without_dot: HashSet::new(),
            constant_expressions: HashSet::new(),
        }
    }

    /// Returns the index of a name among the read's names and adds a new name.
    pub fn intern(&mut self, name: &str) -> FactId {
        if let Some(name_id) = self.name_ids.get(name) {
            return *name_id;
        }

        // add a new name to the read's names and keep its index for the file's next use of the name
        let name_id = self.shared_names.intern(name);
        self.name_ids.insert(name.to_owned(), name_id);
        name_id
    }

    /// Keeps the name of a function that the file declares. A call of the name with no receiver stays in the file.
    pub fn add_own_function_name(&mut self, function_name: FactId) {
        self.own_function_names.insert(function_name);
    }

    /// Adds an expression. A file past its limit gets the unknown expression.
    pub fn add_expression(&mut self, new_expression: Expression) -> FactId {
        if new_expression == Expression::Unknown || self.file_facts.expressions.len() >= MAXIMUM_EXPRESSIONS {
            return UNKNOWN_EXPRESSION;
        }
        self.file_facts.expressions.push(new_expression);
        to_fact_id(self.file_facts.expressions.len() - 1)
    }

    /// Returns the one expression that the file keeps for a literal, a type name or a type's own instance.
    pub fn share_expression(&mut self, new_expression: Expression) -> FactId {
        if let Some(expression_id) = self.shared_expressions.get(&new_expression) {
            return *expression_id;
        }
        let expression_id = self.add_expression(new_expression);
        self.shared_expressions.insert(new_expression, expression_id);
        expression_id
    }

    /// Returns the expression of the instance that the code around the walk's position belongs to.
    pub fn own_expression(&mut self) -> FactId {
        self.share_expression(Expression::Own(self.current_type))
    }

    /// Returns the one index of a written type and adds a new written type.
    pub fn add_written_type(&mut self, type_name: &str, type_arguments: Vec<FactId>) -> FactId {
        let written_type = WrittenType {
            name: self.intern(type_name),
            arguments: type_arguments,
        };
        if let Some(written_type_id) = self.written_type_ids.get(&written_type) {
            return *written_type_id;
        }

        // keep a new written type under its own index
        let written_type_id = to_fact_id(self.file_facts.written_types.len());
        self.file_facts.written_types.push(written_type.clone());
        self.written_type_ids.insert(written_type, written_type_id);
        written_type_id
    }

    /// Lists a type name that the file writes, once.
    pub fn add_type_use(&mut self, type_name: &str, name_node: Node<'_>) {
        let type_name_id = self.intern(type_name);
        if self.listed_type_names.insert(type_name_id) {
            self.file_facts.type_uses.push(NameUse {
                name: type_name_id,
                line: to_line_id(name_node),
            });
        }
    }

    /// Lists an unbound value name that the file reads, once.
    pub fn add_value_use(&mut self, value_name: FactId, name_node: Node<'_>) {
        if self.listed_value_names.insert(value_name) {
            self.file_facts.value_uses.push(NameUse {
                name: value_name,
                line: to_line_id(name_node),
            });
        }
    }

    /// Marks a listed value name that stands somewhere without a dot after it.
    pub fn mark_name_without_dot(&mut self, value_name: FactId) {
        self.names_without_dot.insert(value_name);
    }

    /// Keeps the expression of a node for the nodes around it.
    pub fn remember_expression(&mut self, node: Node<'_>, expression_id: FactId) {
        if expression_id != UNKNOWN_EXPRESSION {
            self.expression_ids.insert(node.id(), expression_id);
        }
    }

    /// Returns the expression that a node was given.
    pub fn recall_expression(&self, node: Node<'_>) -> Option<FactId> {
        self.expression_ids.get(&node.id()).copied()
    }

    /// Returns the one expression of a literal value.
    pub fn constant_expression(&mut self) -> FactId {
        let expression_id = self.share_expression(Expression::Constant);
        self.constant_expressions.insert(expression_id);
        expression_id
    }

    /// Marks an expression that the file alone shows to be a compile-time constant.
    pub fn mark_constant(&mut self, expression_id: FactId) {
        if expression_id != UNKNOWN_EXPRESSION {
            self.constant_expressions.insert(expression_id);
        }
    }

    /// Says whether the file alone shows an expression to be a compile-time constant.
    pub fn is_constant(&self, expression_id: FactId) -> bool {
        self.constant_expressions.contains(&expression_id)
    }

    /// Says whether an expression can be a constant. The file shows a constant, or the expression is a name that
    /// another file can declare.
    pub fn can_be_constant(&self, expression_id: FactId) -> bool {
        self.is_constant(expression_id)
            || matches!(
                self.file_facts.expression(expression_id),
                Expression::Joined { .. } | Expression::Member { .. } | Expression::TypeName(_)
            )
    }

    /// Joins two values into one text, if both can be constants.
    pub fn join_values(&mut self, left_value: FactId, right_value: FactId) -> FactId {
        if !self.can_be_constant(left_value) || !self.can_be_constant(right_value) {
            return UNKNOWN_EXPRESSION;
        }

        // mark the joined text as a constant if the file shows both values to be constants
        let joined_id = self.add_expression(Expression::Joined {
            left_value,
            right_value,
        });
        if self.is_constant(left_value) && self.is_constant(right_value) {
            self.mark_constant(joined_id);
        }
        joined_id
    }

    /// Adds an operation at the walk's position and returns the expression of what the operation yields. A file past
    /// its limit keeps no further operation. A call of one of the file's own functions with no receiver is no
    /// operation. Both keep only the expression.
    pub fn add_operation(&mut self, new_operation: NewOperation<'_>) -> FactId {
        // keep only the expression of an own call and of an operation past the file's limit
        let NewOperation {
            kind: operation_kind,
            name: used_name,
            receiver: receiver_id,
            ..
        } = new_operation;
        let is_own_call = operation_kind == OperationKind::BareCall && self.own_function_names.contains(&used_name);
        if is_own_call || self.file_facts.operations.len() >= MAXIMUM_OPERATIONS {
            return self.add_expression(operation_kind.to_expression(receiver_id, used_name));
        }

        // keep the first arguments of the operation
        let first_argument = to_fact_id(self.file_facts.arguments.len());
        let kept_arguments = new_operation.arguments.iter().take(self.argument_limit);
        self.file_facts.arguments.extend(kept_arguments);

        // keep the operation. its index is the id of what it yields
        let operation_index = to_fact_id(self.file_facts.operations.len());
        self.file_facts.operations.push(OperationFact {
            line: to_fact_id(to_end_line(new_operation.name_node)),
            name: used_name,
            receiver: receiver_id,
            function: self.current_function,
            context: self.current_context,
            first_argument,
            argument_count: u8::try_from(new_operation.arguments.len().min(self.argument_limit)).unwrap_or(u8::MAX),
            kind: operation_kind,
            is_id_read: false,
            has_more_arguments: new_operation.arguments.len() > self.argument_limit,
            is_awaited: false,
            first_argument_kind: FirstArgumentKind::Other,
            type_argument: NO_FACT,
            labels: NO_FACT,
        });
        OPERATION_RESULT | operation_index
    }

    /// Marks the operation that a node recorded as a read whose result only gives its id.
    pub fn mark_id_read(&mut self, read_node: Node<'_>) {
        let operation_index = self.recall_expression(read_node).and_then(to_operation_index);
        if let Some(operation_fact) =
            operation_index.and_then(|operation_index| self.file_facts.operations.get_mut(operation_index))
        {
            operation_fact.is_id_read = true;
        }
    }

    /// Returns the facts with the constants that the walk marked.
    pub fn finish_facts(mut self) -> FileFacts {
        // list the marked expressions in rising order. the result of an operation is no constant of the list
        let mut constant_ids: Vec<FactId> = self
            .constant_expressions
            .into_iter()
            .filter(|expression_id| to_operation_index(*expression_id).is_none())
            .collect();
        constant_ids.sort_unstable();
        self.file_facts.constants = constant_ids;

        // list the names that the code writes alone in rising order too
        self.file_facts.names_without_dot = self.names_without_dot.into_iter().collect();
        self.file_facts.names_without_dot.sort_unstable();

        // list the names in the order of their values, so that a check finds the names of one
        self.file_facts.named_values.sort_unstable();
        self.file_facts
    }
}

/// Says whether a name starts as a type's name does.
pub fn starts_with_uppercase(name: &str) -> bool {
    name.chars().next().is_some_and(char::is_uppercase)
}
