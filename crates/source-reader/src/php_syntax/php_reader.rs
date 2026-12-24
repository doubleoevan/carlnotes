//! Reads a PHP file in one walk of its tree. The walk visits each named node once before its children and once after
//! them, so a node takes the values of its children from a list.

// what the declarations, the parameters and the attributes of a file add to its facts
mod attributes;
mod declarations;
mod parameters;

// what its statements and its calls add
mod assignments;
mod calls;
mod closures;
mod keyword_calls;
mod statements;

// what a format text, a page and a request say about the values of a call, and the relations that a call loads
mod format_arguments;
mod loading_calls;
mod page_values;
mod request_values;

// what its values add
mod list_items;
mod texts;
mod values;

use std::borrow::Cow;
use std::cell::OnceCell;
use std::collections::HashMap;

use tree_sitter::Node;

use crate::php_syntax::fact_builder::FactBuilder;
use crate::php_syntax::fact_builder::variables::ScopedVariables;
use crate::php_syntax::facts::{DeclaredType, FactId, NO_FACT, PhpFileFacts, UNKNOWN_EXPRESSION};
use crate::php_syntax::leading_comments::LeadingComments;
use crate::php_syntax::node_kinds::{PhpKind, to_php_kind};
use crate::php_syntax::php_reader::loading_calls::LoadingCall;
use crate::php_syntax::php_reader::page_values::PageTags;
pub use crate::php_syntax::php_reader::statements::MAXIMUM_RETURNED_VALUES;
use crate::php_syntax::written_names::{NameKind, WrittenNames};
use crate::read_result::SourceSymbol;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_text};

/// Holds what one walk of a PHP file found.
#[derive(Debug)]
pub struct PhpReading<'source> {
    /// Lists the file's symbols in line order.
    pub symbols: Vec<SourceSymbol>,
    /// Holds what the file declares and does.
    pub file_facts: PhpFileFacts,
    /// Lists the names of the facts by their indexes.
    pub name_texts: Vec<Cow<'source, str>>,
}

/// Holds a node that the walk is inside of.
#[derive(Clone, Copy)]
struct OpenNode<'tree> {
    /// Holds the node.
    node: Node<'tree>,
    /// Says how the walk reads the node.
    kind: PhpKind,
    /// Marks the first of the node's children among the read children.
    first_child_index: usize,
    /// Marks the loop, the closure or the counting condition around the node.
    outer_context: FactId,
    /// Counts the blocks around the node.
    outer_block_count: usize,
}

/// Holds a named node that the walk has read.
#[derive(Clone, Copy)]
struct ChildReading<'tree> {
    /// Holds the node.
    node: Node<'tree>,
    /// Says how the walk reads the node.
    kind: PhpKind,
    /// Marks the node's value, or its list of values for the arguments of a call and for a sequence.
    value: FactId,
    /// Marks the key of an array's item.
    key: FactId,
}

/// Holds a class, an interface, a trait or an enum around the walk's position.
#[derive(Clone, Copy)]
struct OpenType<'source> {
    /// Holds the name that the file writes, or none for an anonymous class.
    name: Option<&'source str>,
    /// Marks the type among the file's types.
    type_id: FactId,
    /// Says whether the type's parent is named like an API resource, whose code reads the properties of a row.
    is_api_resource: bool,
}

/// Holds a function or a closure around the walk's position.
#[derive(Clone, Copy)]
struct OpenFunction<'source> {
    /// Marks the function, or the function around a closure.
    function_id: FactId,
    /// Marks a closure's context, or none for a function.
    closure_id: FactId,
    /// Names the variable that holds the query of a model's local scope.
    scope_query_name: Option<&'source str>,
    /// Says whether a route can call the function.
    is_route_action: bool,
}

/// Holds the name of a class, a function or a constant.
#[derive(Clone, Copy)]
struct NameIds {
    /// Marks the name.
    name_id: FactId,
    /// Marks the namespace that PHP looks in before the global one, or none if the name is a full one.
    namespace_id: FactId,
}

/// Reads one PHP file.
struct PhpReader<'source, 'tree> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Says whether the facts keep the relations that the code loads and reads.
    should_read_relations: bool,
    /// Resolves the names that the file writes.
    written_names: WrittenNames,
    /// Marks the namespace around the walk's position, or none for the global one.
    current_namespace: FactId,
    /// Finds the full name of each name that the code of the current namespace wrote so far.
    full_names: HashMap<(NameKind, &'source str), NameIds>,
    /// Holds the comments right before the walk's position.
    leading_comments: LeadingComments,
    /// Holds the line where the code before the walk's position ends.
    previous_end_line: usize,
    /// Says whether the last tag was `<?=`, which prints the value after it.
    is_echo_tag: bool,
    /// Keeps what the file's text says about its pages.
    page_tags: OnceCell<PageTags>,
    /// Holds the nodes around the walk's position, from the root down.
    open_nodes: Vec<OpenNode<'tree>>,
    /// Holds the read children of every open node, one node's children after another's.
    child_readings: Vec<ChildReading<'tree>>,
    /// Holds the types around the walk's position.
    open_types: Vec<OpenType<'source>>,
    /// Holds the functions and the closures around the walk's position.
    open_functions: Vec<OpenFunction<'source>>,
    /// Holds the type that the comment above a property gives it.
    doc_comment_property_type: DeclaredType,
    /// Holds the values of the variables.
    scoped_variables: ScopedVariables<'source>,
    /// Lists the calls that name relations.
    loading_calls: Vec<LoadingCall<'source>>,
    /// Writes down what the file declares and does.
    fact_builder: FactBuilder<'source>,
    /// Lists the symbols so far.
    file_symbols: Vec<SourceSymbol>,
}

/// Reads a parsed PHP file. Only the Performance checks need the relations that the code loads and reads.
pub fn read_php<'source>(
    root_node: Node<'_>,
    source_text: &'source str,
    should_read_relations: bool,
) -> PhpReading<'source> {
    let mut php_reader = PhpReader {
        source_text,
        should_read_relations,
        written_names: WrittenNames::default(),
        current_namespace: NO_FACT,
        full_names: HashMap::new(),
        leading_comments: LeadingComments::default(),
        previous_end_line: 0,
        is_echo_tag: false,
        page_tags: OnceCell::new(),
        open_nodes: Vec::new(),
        child_readings: Vec::new(),
        open_types: Vec::new(),
        open_functions: Vec::new(),
        doc_comment_property_type: DeclaredType::NONE,
        scoped_variables: ScopedVariables::default(),
        loading_calls: Vec::new(),
        fact_builder: FactBuilder::new(source_text),
        file_symbols: Vec::new(),
    };

    // read each named node once before its children and once after them
    let mut syntax_walk = SyntaxWalk::new(root_node);
    while let Some(walk_step) = syntax_walk.next() {
        match walk_step {
            WalkStep::Enter(syntax_node) => {
                if !php_reader.enter_syntax_node(syntax_node, to_php_kind(syntax_node)) {
                    syntax_walk.skip_node();
                }
            }
            WalkStep::Leave(syntax_node) => php_reader.leave_syntax_node(syntax_node),
        }
    }

    // read the loading calls last, because a constant below a call can hold the names of its relations
    php_reader.read_loading_calls();

    // list the symbols in line order
    let mut file_symbols = php_reader.file_symbols;
    file_symbols.sort_by_key(|source_symbol| source_symbol.line);
    PhpReading {
        symbols: file_symbols,
        file_facts: php_reader.fact_builder.file_facts,
        name_texts: php_reader.fact_builder.name_texts,
    }
}

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Returns the text of a node.
    fn node_text(&self, syntax_node: Node<'tree>) -> &'source str {
        to_text(syntax_node, self.source_text)
    }

    /// Reads a node before its children. Says whether the walk goes into it.
    fn enter_syntax_node(&mut self, syntax_node: Node<'tree>, node_kind: PhpKind) -> bool {
        match node_kind {
            PhpKind::Token => return false,
            PhpKind::Comment => {
                self.leading_comments.add(syntax_node, self.previous_end_line);
                return false;
            }

            // pass over a modifier, a tag or html. the comments before it still belong to the next node
            PhpKind::Leaf | PhpKind::OpeningTag => {
                self.is_echo_tag = node_kind == PhpKind::OpeningTag && self.node_text(syntax_node) == "<?=";
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }

            // read every name of a `use` statement here, so the walk passes over it
            PhpKind::Imports => {
                self.read_imports(syntax_node);
                self.leading_comments = LeadingComments::default();
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }
            _ => {}
        }

        // list a name, a literal or a type for the node around it, which reads its value only if it needs one
        if is_name_or_literal_kind(node_kind) {
            self.previous_end_line = to_end_line(syntax_node);
            self.child_readings.push(ChildReading {
                node: syntax_node,
                kind: node_kind,
                value: UNKNOWN_EXPRESSION,
                key: UNKNOWN_EXPRESSION,
            });
            return false;
        }

        // read `<?= $total ?>` as an `echo`, because it prints its value
        let is_printed_statement = node_kind == PhpKind::ExpressionStatement && std::mem::take(&mut self.is_echo_tag);
        let node_kind = if is_printed_statement {
            PhpKind::Echo
        } else {
            node_kind
        };

        // open the node and remember the context and the blocks around it
        let mut open_node = OpenNode {
            node: syntax_node,
            kind: node_kind,
            first_child_index: self.child_readings.len(),
            outer_context: self.fact_builder.current_context,
            outer_block_count: self.scoped_variables.open_block_count(),
        };
        self.enter_code_part(&mut open_node);
        self.enter_node(&open_node);
        self.open_nodes.push(open_node);

        // let a comment on the first line of the node belong to that line. the file itself has no code before it
        self.previous_end_line = if self.open_nodes.len() == 1 {
            0
        } else {
            to_line(syntax_node)
        };
        true
    }

    /// Reads what a node declares or opens.
    fn enter_node(&mut self, open_node: &OpenNode<'tree>) {
        let leading_comments = std::mem::take(&mut self.leading_comments);
        let syntax_node = open_node.node;
        match open_node.kind {
            PhpKind::Namespace => self.enter_namespace(syntax_node),
            PhpKind::Class | PhpKind::Interface | PhpKind::Trait | PhpKind::Enum | PhpKind::AnonymousClass => {
                self.enter_type(syntax_node, open_node.kind, &leading_comments);
            }
            PhpKind::Method | PhpKind::Function => self.enter_function(syntax_node, open_node.kind, &leading_comments),
            PhpKind::Closure | PhpKind::ArrowFunction => self.enter_closure(open_node.kind),
            PhpKind::Properties | PhpKind::PromotedParameter => self.enter_property(&leading_comments),
            PhpKind::Foreach | PhpKind::For | PhpKind::While | PhpKind::Branch | PhpKind::Catch => {
                // open a block, because the code of the statement may not run
                self.scoped_variables.open_block();
            }
            _ => {}
        }

        // read the type that a comment above a statement gives a variable
        if matches!(
            open_node.kind,
            PhpKind::ExpressionStatement | PhpKind::Return | PhpKind::Foreach
        ) {
            self.read_variable_comment(&leading_comments);
        }
    }

    /// Reads a node after its children and gives its value to the node around it.
    fn leave_syntax_node(&mut self, syntax_node: Node<'tree>) {
        let Some(open_node) = self.open_nodes.pop() else {
            return;
        };

        // take the list of read children out of the reader while the node reads its own
        let mut child_readings = std::mem::take(&mut self.child_readings);
        let mut read_node = ChildReading {
            node: syntax_node,
            kind: open_node.kind,
            value: UNKNOWN_EXPRESSION,
            key: UNKNOWN_EXPRESSION,
        };
        self.leave_node(
            &open_node,
            &child_readings[open_node.first_child_index..],
            &mut read_node,
        );
        child_readings.truncate(open_node.first_child_index);

        // leave out broken code, which gives the node around it no value and takes no place among its children
        if open_node.kind != PhpKind::Broken {
            child_readings.push(read_node);
        }
        self.child_readings = child_readings;

        // close the contexts and the blocks that the node opened, and go on after it
        self.fact_builder.current_context = open_node.outer_context;
        while self.scoped_variables.open_block_count() > open_node.outer_block_count {
            self.close_block();
        }
        self.leading_comments = LeadingComments::default();
        self.previous_end_line = to_end_line(syntax_node);
    }

    /// Reads what a node declares or does and writes down its value.
    fn leave_node(
        &mut self,
        open_node: &OpenNode<'tree>,
        child_readings: &[ChildReading<'tree>],
        read_node: &mut ChildReading<'tree>,
    ) {
        match open_node.kind {
            // declarations
            PhpKind::Class | PhpKind::Interface | PhpKind::Trait | PhpKind::Enum | PhpKind::AnonymousClass => {
                read_node.value = self.leave_type();
            }
            PhpKind::Parents | PhpKind::Interfaces | PhpKind::UsedTraits => {
                self.add_ancestors(open_node.kind, child_readings)
            }
            PhpKind::Method | PhpKind::Function => self.leave_function(child_readings),
            PhpKind::Parameter => {
                let first_parameter_index = self
                    .open_nodes
                    .last()
                    .map_or(0, |list_node| list_node.first_child_index);
                self.read_parameter(open_node.first_child_index - first_parameter_index, child_readings);
            }
            PhpKind::PromotedParameter => self.read_promoted_parameter(open_node.node, child_readings),
            PhpKind::Properties => self.read_properties(open_node.node, child_readings),
            PhpKind::Property => read_node.value = self.last_value(child_readings, 1),
            PhpKind::ConstantElement | PhpKind::EnumCase => self.read_constant(open_node.kind, child_readings),
            PhpKind::Attribute => self.read_attribute(open_node.node, child_readings),
            // statements
            PhpKind::ExpressionStatement => self.read_statement(child_readings),
            PhpKind::Echo => self.read_echo(open_node.node, child_readings),
            PhpKind::Return => self.read_return(child_readings),
            PhpKind::SharedVariables => self.read_shared_variables(child_readings),
            PhpKind::Foreach => self.leave_loop(open_node, child_readings),
            // values
            PhpKind::Assignment | PhpKind::OperatorAssignment => {
                read_node.value = self.read_assignment(open_node, child_readings);
            }
            PhpKind::Arguments | PhpKind::Sequence => read_node.value = self.read_arguments(child_readings),
            PhpKind::ArrayItem => (read_node.key, read_node.value) = self.read_array_item(child_readings),
            PhpKind::Closure | PhpKind::ArrowFunction => {
                read_node.value = self.leave_closure(open_node.kind, child_readings)
            }
            PhpKind::CapturedVariables => self.read_captured_variables(child_readings),
            PhpKind::MemberCall | PhpKind::StaticCall | PhpKind::FunctionCall | PhpKind::New => {
                read_node.value = self.read_call(open_node, child_readings);
            }
            PhpKind::MemberRead | PhpKind::StaticRead => read_node.value = self.read_member(open_node, child_readings),
            PhpKind::Include => self.read_include(open_node.node, child_readings),
            PhpKind::ShellCommand => read_node.value = self.read_shell_command(open_node.node, child_readings),
            _ => read_node.value = self.read_value(open_node, child_readings),
        }
    }

    /// Returns the full name of a class, a function or a constant that the code writes.
    fn resolve_name(&mut self, name_kind: NameKind, written_name: &'source str) -> NameIds {
        if let Some(name_ids) = self.full_names.get(&(name_kind, written_name)) {
            return *name_ids;
        }

        // keep the name for the next place that writes it
        let full_name = self.written_names.to_full_name(written_name, name_kind);
        let name_ids = if full_name.can_be_global {
            NameIds {
                name_id: self.fact_builder.intern(written_name),
                namespace_id: self.current_namespace,
            }
        } else {
            NameIds {
                name_id: self.fact_builder.intern(full_name.text),
                namespace_id: NO_FACT,
            }
        };
        self.full_names.insert((name_kind, written_name), name_ids);
        name_ids
    }

    /// Returns the type around the walk's position, or none outside every type.
    fn current_type(&self) -> FactId {
        self.open_types.last().map_or(NO_FACT, |open_type| open_type.type_id)
    }
}

/// Says whether a node has nothing below it that the walk goes into, and still says something to the node around it.
fn is_name_or_literal_kind(node_kind: PhpKind) -> bool {
    matches!(
        node_kind,
        PhpKind::Name
            | PhpKind::LongName
            | PhpKind::OwnScope
            | PhpKind::Variable
            | PhpKind::Text
            | PhpKind::TextPart
            | PhpKind::Number
            | PhpKind::Constant
            | PhpKind::WrittenType
            | PhpKind::CastType
            | PhpKind::CallableMark
    )
}

#[cfg(test)]
mod tests;
