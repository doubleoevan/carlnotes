//! Builds a Java or Kotlin file's facts while a reader walks the file's syntax tree.

// the names in reach of the walk's position, and the type, the function and the loop or lambda around it
pub mod bound_names;
pub mod walk_position;

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::jvm_syntax::fact_builder::bound_names::FieldBinding;
use crate::jvm_syntax::fact_builder::walk_position::WalkFrame;
use crate::jvm_syntax::facts::{
    FactId, JvmExpression, JvmFileFacts, JvmUse, JvmUseKind, MAXIMUM_EXPRESSIONS, MAXIMUM_USES, NO_FACT, NameUse,
    UNKNOWN_EXPRESSION, USE_RESULT, WrittenType, to_fact_id, to_use_place,
};
use crate::jvm_syntax::to_line_id;
use crate::language::SyntaxLanguage;
use crate::name_table::SharedNames;
use crate::syntax_tree::to_end_line;

/// Limits the arguments that a use keeps.
const MAXIMUM_ARGUMENTS: usize = 4;

/// Holds a use before the builder gives it its function and context.
pub struct NewUse<'tree> {
    /// Holds a node that ends with the called or read name. The use's line is the line of that name.
    pub name_node: Node<'tree>,
    /// Says what the use does.
    pub kind: JvmUseKind,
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
    pub file_facts: JvmFileFacts,
    /// Marks the type around the walk's position.
    pub current_type: FactId,
    /// Marks the function around the walk's position.
    pub current_function: FactId,
    /// Marks the loop or lambda around the walk's position.
    pub current_context: FactId,
    /// Holds the names of every Java and Kotlin file of the read.
    jvm_names: &'names SharedNames,
    /// Finds the place of a name that the file already wrote, without the lock on the read's names.
    name_ids: HashMap<String, FactId>,
    /// Finds the expression of a node that the walk left.
    expression_ids: HashMap<usize, FactId>,
    /// Finds the one expression of a type name or of a type's own instance.
    shared_expressions: HashMap<JvmExpression, FactId>,
    /// Finds the one place of each written type.
    written_type_ids: HashMap<WrittenType, FactId>,
    /// Holds the names of the functions that the file declares, as far as the walk has met their types.
    own_function_names: HashSet<FactId>,
    /// Holds the local names of each open scope.
    local_scopes: Vec<Vec<(FactId, FactId)>>,
    /// Holds a frame for each open node that opened a scope, a type, a function, a loop or a lambda.
    walk_frames: Vec<WalkFrame>,
    /// Holds the number of uses that the file had as each loop or lambda opened, by the place of the loop or lambda.
    first_use_places: Vec<usize>,
    /// Holds each type's fields by the type's place.
    type_fields: Vec<Vec<FieldBinding>>,
    /// Holds a Kotlin file's top-level properties.
    top_level_fields: Vec<FieldBinding>,
    /// Holds the type names that the facts already list.
    listed_type_names: HashSet<FactId>,
    /// Holds the value names that the facts already list.
    listed_value_names: HashSet<FactId>,
    /// Holds the expressions that the file alone shows to be compile-time constants.
    constant_expressions: HashSet<FactId>,
}

impl<'names> FactBuilder<'names> {
    /// Starts a file's facts.
    pub fn new(language: SyntaxLanguage, jvm_names: &'names SharedNames) -> Self {
        Self {
            file_facts: JvmFileFacts::new(language),
            current_type: NO_FACT,
            current_function: NO_FACT,
            current_context: NO_FACT,
            jvm_names,
            name_ids: HashMap::new(),
            expression_ids: HashMap::new(),
            shared_expressions: HashMap::new(),
            written_type_ids: HashMap::new(),
            own_function_names: HashSet::new(),
            local_scopes: Vec::new(),
            walk_frames: Vec::new(),
            first_use_places: Vec::new(),
            type_fields: Vec::new(),
            top_level_fields: Vec::new(),
            listed_type_names: HashSet::new(),
            listed_value_names: HashSet::new(),
            constant_expressions: HashSet::new(),
        }
    }

    /// Returns the place of a name among the read's names and adds a new name.
    pub fn intern(&mut self, name: &str) -> FactId {
        if let Some(name_id) = self.name_ids.get(name) {
            return *name_id;
        }

        // add a new name to the read's names and keep its place for the file's next use of the name
        let name_id = self.jvm_names.intern(name);
        self.name_ids.insert(name.to_owned(), name_id);
        name_id
    }

    /// Keeps the name of a function that the file declares. A call of the name with no receiver stays in the file.
    pub fn add_own_function_name(&mut self, function_name: FactId) {
        self.own_function_names.insert(function_name);
    }

    /// Adds an expression. A file past its limit gets the unknown expression.
    pub fn add_expression(&mut self, jvm_expression: JvmExpression) -> FactId {
        if jvm_expression == JvmExpression::Unknown || self.file_facts.expressions.len() >= MAXIMUM_EXPRESSIONS {
            return UNKNOWN_EXPRESSION;
        }
        self.file_facts.expressions.push(jvm_expression);
        to_fact_id(self.file_facts.expressions.len() - 1)
    }

    /// Returns the one expression that the file keeps for a literal, a type name or a type's own instance.
    pub fn share_expression(&mut self, jvm_expression: JvmExpression) -> FactId {
        if let Some(expression_id) = self.shared_expressions.get(&jvm_expression) {
            return *expression_id;
        }
        let expression_id = self.add_expression(jvm_expression);
        self.shared_expressions.insert(jvm_expression, expression_id);
        expression_id
    }

    /// Returns the expression of the instance that the code around the walk's position belongs to.
    pub fn own_expression(&mut self) -> FactId {
        self.share_expression(JvmExpression::Own(self.current_type))
    }

    /// Returns the one place of a written type and adds a new written type.
    pub fn add_written_type(&mut self, type_name: &str, type_arguments: Vec<FactId>) -> FactId {
        let written_type = WrittenType {
            name: self.intern(type_name),
            arguments: type_arguments,
        };
        if let Some(written_type_id) = self.written_type_ids.get(&written_type) {
            return *written_type_id;
        }

        // keep a new written type under its own place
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
        let expression_id = self.share_expression(JvmExpression::Constant);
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
                JvmExpression::Joined { .. } | JvmExpression::Member { .. } | JvmExpression::TypeName(_)
            )
    }

    /// Joins two values into one text, if both can be constants.
    pub fn join_values(&mut self, left_value: FactId, right_value: FactId) -> FactId {
        if !self.can_be_constant(left_value) || !self.can_be_constant(right_value) {
            return UNKNOWN_EXPRESSION;
        }

        // mark the joined text as a constant if the file shows both values to be constants
        let joined_id = self.add_expression(JvmExpression::Joined {
            left_value,
            right_value,
        });
        if self.is_constant(left_value) && self.is_constant(right_value) {
            self.mark_constant(joined_id);
        }
        joined_id
    }

    /// Adds a use at the walk's position and returns the expression of what the use yields. A file past its limit keeps
    /// no further use. A call of one of the file's own functions with no receiver is no use. Both keep only the
    /// expression.
    pub fn add_use(&mut self, new_use: NewUse<'_>) -> FactId {
        // keep only the expression of an own call and of a use past the file's limit
        let NewUse {
            kind: use_kind,
            name: used_name,
            receiver: receiver_id,
            ..
        } = new_use;
        let is_own_call = use_kind == JvmUseKind::BareCall && self.own_function_names.contains(&used_name);
        if is_own_call || self.file_facts.uses.len() >= MAXIMUM_USES {
            return self.add_expression(use_kind.to_expression(receiver_id, used_name));
        }

        // keep the first arguments of the use
        let first_argument = to_fact_id(self.file_facts.arguments.len());
        let kept_arguments = new_use.arguments.iter().take(MAXIMUM_ARGUMENTS);
        self.file_facts.arguments.extend(kept_arguments);

        // keep the use. its place is the id of what it yields
        let use_place = to_fact_id(self.file_facts.uses.len());
        self.file_facts.uses.push(JvmUse {
            line: to_fact_id(to_end_line(new_use.name_node)),
            name: used_name,
            receiver: receiver_id,
            function: self.current_function,
            context: self.current_context,
            first_argument,
            argument_count: u8::try_from(new_use.arguments.len().min(MAXIMUM_ARGUMENTS)).unwrap_or(u8::MAX),
            kind: use_kind,
            is_id_read: false,
            has_more_arguments: new_use.arguments.len() > MAXIMUM_ARGUMENTS,
        });
        USE_RESULT | use_place
    }

    /// Marks the use that a node recorded as a read whose result only gives its id.
    pub fn mark_id_read(&mut self, read_node: Node<'_>) {
        let use_place = self.recall_expression(read_node).and_then(to_use_place);
        if let Some(jvm_use) = use_place.and_then(|use_place| self.file_facts.uses.get_mut(use_place)) {
            jvm_use.is_id_read = true;
        }
    }

    /// Returns the facts with the constants that the walk marked.
    pub fn finish_facts(mut self) -> JvmFileFacts {
        // list the marked expressions in rising order. the result of a use is no constant of the list
        let mut constant_ids: Vec<FactId> = self
            .constant_expressions
            .into_iter()
            .filter(|expression_id| to_use_place(*expression_id).is_none())
            .collect();
        constant_ids.sort_unstable();
        self.file_facts.constants = constant_ids;

        self.file_facts
    }
}

/// Says whether a name starts as a type's name does.
pub fn starts_with_uppercase(name: &str) -> bool {
    name.chars().next().is_some_and(char::is_uppercase)
}
