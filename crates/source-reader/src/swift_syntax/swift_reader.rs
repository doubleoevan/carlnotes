//! Reads a Swift file in one walk of its tree. The walk visits each node once before its children and once after them,
//! so a node takes what it needs from the list of its read children.
//!
//! The tree holds a prepared text, whose bytes stand where the file has them. The walk takes every text from the file.

// the nodes around the walk's position
mod open_nodes;

// what the declarations of a file add to its facts
mod declarations;
mod functions;
mod variables;
mod written_types;

// what the statements, the calls and the values add
mod calls;
mod closures;
mod expected_types;
mod member_values;
mod patterns;
mod values;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::language::SyntaxLanguage;
use crate::leading_comments::LeadingComments;
use crate::name_table::SharedNames;
use crate::read_result::SourceSymbol;
use crate::swift_syntax::nested_types::NestedTypes;
use crate::swift_syntax::node_kinds::{FieldNumber, SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::closures::ClosureInputs;
use crate::swift_syntax::swift_reader::declarations::is_declared_attribute;
use crate::swift_syntax::swift_reader::open_nodes::{
    ChildReading, OpenNode, TypeParameter, is_header_kind, is_leaf_kind, is_type_kind,
};
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_text};
use crate::typed_languages::fact_builder::FactBuilder;
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};

/// Starts a value that the code waits for.
const AWAIT_WORD: &str = "await ";

/// Holds what one walk of a Swift file found.
#[derive(Debug)]
pub struct SwiftReading {
    /// Record byte offsets of receivers bound to parameters or local values.
    pub(super) local_receivers: HashSet<usize>,
    /// Lists the file's symbols in line order.
    pub symbols: Vec<SourceSymbol>,
    /// Holds what the file declares and does.
    pub file_facts: FileFacts,
}

/// Names a read of a member: the value that has the member, the member's name, and the function and the loop around the
/// read.
type MemberKey = (FactId, FactId, (FactId, FactId));

/// Reads one Swift file.
struct SwiftReader<'source, 'tree, 'names> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Writes down what the file declares and does.
    fact_builder: FactBuilder<'names>,
    /// Holds the comments right before the walk's position.
    leading_comments: LeadingComments,
    /// Holds the line where the code before the walk's position ends.
    previous_end_line: usize,
    /// Holds the nodes around the walk's position, from the root down.
    open_nodes: Vec<OpenNode<'tree>>,
    /// Holds the read children of every open node, one node's children after another's.
    child_readings: Vec<ChildReading<'source, 'tree>>,
    /// Holds the types that the file declares inside other types.
    nested_types: NestedTypes,
    /// Holds the full name of each type around the walk's position, from the outside in.
    outer_types: Vec<String>,
    /// Limit the bytes copied for qualified nested types.
    remaining_type_bytes: usize,
    /// Marks an extension around the walk's position that hides what it declares, as `private extension Shop` does.
    is_private_extension: bool,
    /// Marks an extension or a protocol around the walk's position that shows every module what it declares, as `public
    /// extension Date` does.
    has_public_members: bool,
    /// Holds the type parameters around the walk's position.
    type_parameters: Vec<TypeParameter<'source>>,
    /// Share non-generic type references only in their enclosing declaration.
    written_types: HashMap<(FactId, &'source str), FactId>,
    /// Finds the value of a member that the code already read, by the value that has the member, the member's name and
    /// the function and the loop around the read.
    member_values: HashMap<MemberKey, FactId>,
    /// Finds the type of the parameter that a default value belongs to, by the value's node.
    default_types: HashMap<usize, FactId>,
    /// Holds what the call around each open closure gives the closure's parameters.
    closure_inputs: Vec<ClosureInputs>,
    /// Keep receiver positions while their local scope is open.
    local_receivers: HashSet<usize>,
    /// Lists the symbols so far.
    symbols: Vec<SourceSymbol>,
}

/// Reads a parsed Swift file.
pub fn read_swift(root_node: Node<'_>, source_text: &str, swift_names: &SharedNames) -> SwiftReading {
    let mut swift_reader = SwiftReader {
        source_text,
        fact_builder: FactBuilder::new(SyntaxLanguage::Swift, swift_names),
        leading_comments: LeadingComments::default(),
        previous_end_line: 0,
        open_nodes: Vec::new(),
        child_readings: Vec::new(),
        nested_types: NestedTypes::read(root_node, source_text),
        outer_types: Vec::new(),
        remaining_type_bytes: source_text.len().saturating_mul(crate::syntax_tree::BUILT_TEXT_RATIO),
        is_private_extension: false,
        has_public_members: false,
        type_parameters: Vec::new(),
        written_types: HashMap::new(),
        member_values: HashMap::new(),
        default_types: HashMap::new(),
        closure_inputs: Vec::new(),
        local_receivers: HashSet::new(),
        symbols: Vec::new(),
    };

    // read each node once before its children and once after them. a token costs only the look at its kind
    let mut syntax_walk = SyntaxWalk::new(root_node);
    while let Some(walk_step) = syntax_walk.next() {
        match walk_step {
            WalkStep::Enter(syntax_node) => {
                let node_kind = to_swift_kind(syntax_node);

                // go past a token and past a node that the reader has read whole
                if node_kind == SwiftKind::Token
                    || !swift_reader.enter_syntax_node(syntax_node, node_kind, syntax_walk.field_number())
                {
                    syntax_walk.skip_node();
                }
            }
            WalkStep::Leave(syntax_node) => swift_reader.leave_syntax_node(syntax_node),
        }
    }
    swift_reader.finish_reading()
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Returns the text of a node.
    fn node_text(&self, syntax_node: Node<'tree>) -> &'source str {
        to_text(syntax_node, self.source_text)
    }

    /// Reads a node before its children. Says whether the walk goes into it.
    fn enter_syntax_node(&mut self, syntax_node: Node<'tree>, node_kind: SwiftKind, field_number: FieldNumber) -> bool {
        match node_kind {
            SwiftKind::Comment => {
                self.leading_comments.add(syntax_node, self.previous_end_line);
                return false;
            }

            // other code reads these with the node around them
            SwiftKind::Leaf | SwiftKind::Parameter | SwiftKind::TypeParameters | SwiftKind::Supertype => {
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }

            // `@available(iOS 17, *)` belongs to the language. an attribute that a module declares is capitalized
            SwiftKind::Attribute if !is_declared_attribute(self.node_text(syntax_node)) => {
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }

            // an `import` line has a reader of its own
            SwiftKind::Import => {
                self.read_import(syntax_node);
                self.leading_comments = LeadingComments::default();
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }

            // the next child of a condition is the value of the name before the sign
            SwiftKind::EqualSign => {
                self.open_condition_value();
                return false;
            }

            // the children of a list belong to the node around the list
            _ if self.is_transparent(syntax_node, node_kind) => {
                self.previous_end_line = to_line(syntax_node);
                return true;
            }
            _ => {}
        }

        // a name, a fixed value or a type is a value for the node around it. a declaration has read its own types
        if is_leaf_kind(node_kind) {
            self.previous_end_line = to_end_line(syntax_node);
            let outer_kind = self.open_nodes.last().map(|outer_node| outer_node.kind);
            if node_kind != SwiftKind::WrittenType || !outer_kind.is_some_and(is_header_kind) {
                self.enter_end_node(syntax_node, node_kind, field_number);
            }
            return false;
        }

        // every other node waits for its children
        self.open_syntax_node(syntax_node, node_kind, field_number);
        true
    }

    /// Says whether the children of a node belong to the node around it. A sign changes no type, and the parser takes
    /// `!store.isOpen(order)` for a call of `!store.isOpen`.
    fn is_transparent(&self, syntax_node: Node<'tree>, node_kind: SwiftKind) -> bool {
        match node_kind {
            SwiftKind::Transparent | SwiftKind::Modifiers => true,
            SwiftKind::SignedValue => !self.node_text(syntax_node).starts_with('.'),
            _ => false,
        }
    }

    /// Opens a node inside the type, the function and the loop around it.
    fn open_syntax_node(&mut self, syntax_node: Node<'tree>, node_kind: SwiftKind, field_number: FieldNumber) {
        let leading_comments = std::mem::take(&mut self.leading_comments);
        let first_child = self.child_readings.len();

        // `await` counts for every call to its right, but not for the code of a closure
        let is_inside_awaited = self.open_nodes.last().is_some_and(|outer_node| outer_node.is_awaited);
        let open_node = OpenNode {
            node: syntax_node,
            kind: node_kind,
            field: field_number,
            first_child,
            start_line: leading_comments.to_start_line(syntax_node),
            type_parameter_count: self.type_parameters.len(),
            has_open_name: false,
            first_variable_child: first_child,
            is_awaited: is_inside_awaited && node_kind != SwiftKind::Closure
                || self.node_text(syntax_node).starts_with(AWAIT_WORD),
        };
        self.enter_node(&open_node);
        self.open_nodes.push(open_node);

        // the code before the first child is the start of the node. the file itself starts with nothing
        self.previous_end_line = if self.open_nodes.len() == 1 {
            0
        } else {
            to_line(syntax_node)
        };
    }

    /// Reads what a node declares or opens.
    fn enter_node(&mut self, open_node: &OpenNode<'tree>) {
        match open_node.kind {
            SwiftKind::Type | SwiftKind::Protocol => self.enter_type(open_node),
            SwiftKind::Function | SwiftKind::Initializer | SwiftKind::Deinitializer | SwiftKind::Subscript => {
                self.enter_function(open_node);
            }
            SwiftKind::TypeAlias => self.read_type_alias(open_node.node),
            SwiftKind::AssociatedType => self.read_associated_type(open_node.node),
            SwiftKind::ComputedValue => self.enter_computed_value(open_node.node),
            SwiftKind::Closure => self.enter_closure(open_node.node),
            SwiftKind::For | SwiftKind::While | SwiftKind::Repeat => self.enter_loop(open_node),
            SwiftKind::If | SwiftKind::Scope => self.fact_builder.enter_scope(open_node.node),
            SwiftKind::Catch => {
                // the code after `catch` knows the error by this name unless it writes another one
                self.fact_builder.enter_scope(open_node.node);
                self.bind_typed_local("error", NO_FACT);
            }
            _ => {}
        }
    }

    /// Reads a node with nothing below it that the walk goes into.
    fn enter_end_node(&mut self, syntax_node: Node<'tree>, node_kind: SwiftKind, field_number: FieldNumber) {
        let mut read_node = ChildReading::new(syntax_node, node_kind, field_number);
        match node_kind {
            SwiftKind::Name => self.read_name(&mut read_node),
            SwiftKind::MemberName | SwiftKind::ArgumentLabel => read_node.text = self.to_last_name(syntax_node),
            SwiftKind::WrittenType => read_node.written_type = self.read_written_type(syntax_node),
            SwiftKind::TypeAnnotation => read_node.written_type = self.read_annotated_type(syntax_node),
            SwiftKind::KeyPath => self.read_key_path_type(syntax_node),
            SwiftKind::Pattern => self.enter_pattern(syntax_node, field_number),
            SwiftKind::ClosureParameters => self.read_closure_parameters(syntax_node),
            SwiftKind::OwnInstance => read_node.value = self.fact_builder.own_expression(),
            SwiftKind::BaseInstance => read_node.value = self.read_base_instance(),
            SwiftKind::Literal => read_node.value = self.fact_builder.constant_expression(),
            _ => {}
        }
        self.push_child(read_node);
    }

    /// Reads a node after its children and gives its value to the node around it.
    fn leave_syntax_node(&mut self, syntax_node: Node<'tree>) {
        if self.is_transparent(syntax_node, to_swift_kind(syntax_node)) {
            return;
        }
        let Some(open_node) = self.open_nodes.last().copied() else {
            return;
        };

        // read the node with its children, while the names that it declares still count
        let read_node = self.leave_node(&open_node);
        self.open_nodes.pop();
        self.child_readings.truncate(open_node.first_child);

        // go on after the node. the names that it declared end with it
        self.fact_builder.leave_node(syntax_node);
        if is_type_kind(open_node.kind) {
            self.outer_types.pop();
        }

        // the inputs of a closure end with it too
        if open_node.kind == SwiftKind::Closure {
            self.closure_inputs.pop();
        }
        if open_node.kind != SwiftKind::AssociatedType {
            self.type_parameters.truncate(open_node.type_parameter_count);
        }

        // put the node in the place of its children. broken code takes no place
        if open_node.kind != SwiftKind::Broken {
            self.push_child(read_node);
        }

        // a comment inside the node leads nothing after it
        self.leading_comments = LeadingComments::default();
        self.previous_end_line = to_end_line(syntax_node);
    }

    /// Reads what a node declares or does and returns what the node around it reads from it.
    fn leave_node(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'source, 'tree> {
        let mut read_node = ChildReading::new(open_node.node, open_node.kind, open_node.field);
        match open_node.kind {
            // the declarations
            SwiftKind::Variables => self.leave_variables(open_node),
            SwiftKind::EnumCase => self.read_enum_case(open_node.node),
            SwiftKind::Attribute => read_node.written_type = self.read_attribute(open_node),
            // the calls and the reads
            SwiftKind::Call => self.read_call(open_node, &mut read_node),
            SwiftKind::Construction => self.read_construction(open_node, &mut read_node),
            SwiftKind::Macro => self.read_macro(open_node, &mut read_node),
            SwiftKind::Argument => self.read_argument(open_node, &mut read_node),
            SwiftKind::Member => self.read_member(open_node, &mut read_node),
            SwiftKind::Assignment => self.read_assignment(open_node),
            // the other values
            _ => self.read_value(open_node, &mut read_node),
        }
        if matches!(open_node.kind, SwiftKind::Call | SwiftKind::Member) {
            self.add_left_value(open_node, &mut read_node);
        }
        read_node
    }

    /// Adds a read node to the children of the node around it.
    fn push_child(&mut self, read_node: ChildReading<'source, 'tree>) {
        let child_index = self.child_readings.len();
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };

        // the names of a declaration end the declaration of the names before them
        if outer_node.kind == SwiftKind::Variables && read_node.kind == SwiftKind::Pattern {
            self.declare_variable(&outer_node);
            if let Some(outer_node) = self.open_nodes.last_mut() {
                outer_node.first_variable_child = child_index;
            }
        }

        // a condition gives the name before the sign its value, and a loop gives its names one item
        if outer_node.has_open_name {
            self.close_condition_value(&outer_node, read_node);
        }
        if outer_node.kind == SwiftKind::For && read_node.field == SWIFT_FIELDS.collection {
            self.read_loop_collection(&outer_node, read_node);
        }
        self.child_readings.push(read_node);
    }

    /// Returns the read children of an open node.
    fn list_children(&self, open_node: &OpenNode<'tree>) -> &[ChildReading<'source, 'tree>] {
        self.child_readings.get(open_node.first_child..).unwrap_or_default()
    }

    /// Returns the node around the innermost open node.
    fn find_outer_node(&self) -> Option<&OpenNode<'tree>> {
        self.open_nodes.iter().rev().nth(1)
    }

    /// Returns what the walk found.
    fn finish_reading(mut self) -> SwiftReading {
        // Restore source order after leaving nested computed properties.
        self.symbols.sort_by_key(|source_symbol| source_symbol.line);
        SwiftReading {
            local_receivers: self.local_receivers,
            symbols: self.symbols,
            file_facts: self.fact_builder.finish_facts(),
        }
    }
}
