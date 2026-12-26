//! Reads a Ruby file in one walk of its tree. The walk visits each named node once before its children and once after
//! them, and gives the value of each node to the node around it.

// what the declarations of a file add
pub(super) mod declared_methods;
pub(super) mod declared_types;
mod method_types;
mod parameters;

// what the calls in the body of a class add
pub(super) mod autoload_calls;
mod class_calls;
mod delegated_methods;
mod enum_values;
mod registered_jobs;
mod relations;

// what a serializer or a RABL template shows of its row
mod serialized_members;
mod template_rows;

// how the declared types and methods are named and hidden
pub(super) mod type_names;
pub(super) mod visibility;

// what the statements and the assignments of a file do
mod added_items;
mod assigned_targets;
pub(super) mod assignments;
mod changed_texts;
mod shell_commands;
mod statements;

// what its calls and their blocks do
mod block_code;
mod blocks;
pub(super) mod calls;
mod known_calls;
mod loading_calls;
mod preloaded_rows;
pub(super) mod repeated_blocks;

// what the values in the code are
mod addresses;
pub(super) mod array_values;
mod names;
pub(super) mod page_texts;
pub(super) mod paths;
mod texts;
mod values;

// which values a visitor sent, and what makes a value safe
mod checked_values;
mod condition_checks;
mod query_escapes;
mod request_values;

// what the walk reads and finds, and what is open around its position
mod open_nodes;
mod ruby_reading;

use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

pub use crate::ruby_syntax::ruby_reader::ruby_reading::{RubyCode, RubyReading, RubySource};

use crate::leading_comments::LeadingComments;
use crate::read_result::SourceSymbol;
use crate::ruby_syntax::node_kinds::{RubyKind, to_ruby_kind};
use crate::ruby_syntax::ruby_reader::checked_values::{CheckedValue, LaterValueChecks};
use crate::ruby_syntax::ruby_reader::open_nodes::{
    ChildReading, CodeContext, OpenCode, OpenNode, OpenType, find_child, is_assigned_node, list_argument_children,
};
use crate::ruby_syntax::ruby_reader::template_rows::TemplateRows;
use crate::ruby_syntax::ruby_reader::texts::SYMBOL_SIGN;
use crate::ruby_syntax::ruby_reader::visibility::{HiddenMethods, HiddenNames};
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_text};
use crate::untyped_languages::fact_builder::FactBuilder;
use crate::untyped_languages::fact_builder::variables::ScopedVariables;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Reads one Ruby file.
struct RubyReader<'source, 'tree> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Holds the root of the file's tree.
    root_node: Node<'tree>,
    /// Says what the walk reads.
    ruby_source: RubySource<'source>,
    /// Says whether a value that the code has checked counts as fixed.
    trusts_checks: bool,
    /// Says whether a macro that the walk reads itself is written down as a call too.
    keeps_macros: bool,
    /// Says whether the array that Ruby makes of a value by itself is written down as a call.
    loads_arrays: bool,
    /// Holds the comments right before the walk's position.
    leading_comments: LeadingComments,
    /// Holds the line where the code before the walk's position ends.
    previous_end_line: usize,
    /// Holds the nodes around the walk's position, from the root down.
    open_nodes: Vec<OpenNode<'tree>>,
    /// Holds the read children of every open node, one node's children after another's.
    child_readings: Vec<ChildReading<'tree>>,
    /// Holds the types around the walk's position.
    open_types: Vec<OpenType<'source>>,
    /// Holds the bodies around the walk's position.
    open_code: Vec<OpenCode>,
    /// Says what holds for the code at the walk's position.
    code_context: CodeContext,
    /// Holds the rows that a call of a RABL template shows in the code after it.
    next_template_rows: Option<TemplateRows>,
    /// Finds a type of the file by its full name, because a file can open a type more than once.
    type_ids: HashMap<FactId, FactId>,
    /// Holds the text of the `sig` above the next method, or no text.
    signature_text: &'source str,
    /// Holds the text that starts below the walk's position and is read at its sign.
    open_heredoc: texts::OpenHeredoc,
    /// Holds the values of the variables.
    scoped_variables: ScopedVariables<'source>,
    /// Lists the names of the variables that hold a text of several words.
    text_variables: HashSet<&'source str>,
    /// Lists the values that a variable holds as an address, as after `uri = URI.parse(url)`.
    address_values: HashSet<FactId>,
    /// Holds the last value that a call changed in place and the variable that keeps it.
    last_change: (FactId, &'source str),
    /// Holds the last value whose texts go to a shell: the one that `IO.popen("sh", "w")` returns or gives its block.
    open_shell: Expression,
    /// Counts the values of the file's enums, which several columns can share.
    enum_value_count: usize,
    /// Counts the bodies around the code whose response is no page, or none. Zero stands for every later route.
    other_format_depth: Option<usize>,
    /// Holds the patterns that the file's constants hold by the names of the constants, once a condition names one.
    constant_patterns: OnceCell<HashMap<&'source str, &'source str>>,
    /// Lists the code of the values that the conditions around the walk's position have checked.
    checked_values: Vec<CheckedValue<'source>>,
    /// Holds what the last statement says about the code after it.
    later_value_checks: LaterValueChecks<'source>,
    /// Writes down what the file declares and does.
    fact_builder: FactBuilder<'source>,
    /// Holds the names that the file makes private after their declarations.
    hidden_names: HiddenNames<'source>,
    /// Lists the symbols so far.
    file_symbols: Vec<SourceSymbol>,
}

/// Reads a parsed Ruby file.
pub fn read_ruby<'source>(root_node: Node<'_>, ruby_code: RubyCode<'source>) -> RubyReading<'source> {
    let RubyCode {
        source_text,
        ruby_source,
        trusts_checks,
        keeps_macros,
        loads_arrays,
    } = ruby_code;
    let mut ruby_reader = RubyReader {
        source_text,
        root_node,
        ruby_source,
        trusts_checks,
        keeps_macros,
        loads_arrays,
        leading_comments: LeadingComments::default(),
        previous_end_line: 0,
        open_nodes: Vec::new(),
        child_readings: Vec::new(),
        open_types: Vec::new(),
        open_code: Vec::new(),
        code_context: CodeContext {
            hidden_methods: HiddenMethods::None,
            declares_class_methods: false,
            own_value: UNKNOWN_EXPRESSION,
            constant_scopes: NO_FACT,
            declares_block_methods: false,
            row_value: UNKNOWN_EXPRESSION,
            shared_options: EMPTY_LIST,
        },
        next_template_rows: None,
        type_ids: HashMap::new(),
        signature_text: "",
        open_heredoc: texts::OpenHeredoc::default(),
        scoped_variables: ScopedVariables::default(),
        text_variables: HashSet::new(),
        address_values: HashSet::new(),
        last_change: (UNKNOWN_EXPRESSION, ""),
        open_shell: Expression::Unknown,
        enum_value_count: 0,
        other_format_depth: None,
        constant_patterns: OnceCell::new(),
        checked_values: Vec::new(),
        later_value_checks: LaterValueChecks::default(),
        fact_builder: FactBuilder::new(source_text),
        hidden_names: HiddenNames::default(),
        file_symbols: Vec::new(),
    };
    if ruby_source == RubySource::RowTemplate {
        ruby_reader.code_context.row_value = ruby_reader.share_given_row();
    }
    ruby_reader.read_tree(root_node);

    // hide what the file makes private after its declaration, and list the symbols in line order
    let mut file_symbols = ruby_reader.file_symbols;
    ruby_reader.hidden_names.hide_symbols(&mut file_symbols);
    file_symbols.sort_by_key(|source_symbol| source_symbol.line);
    RubyReading {
        symbols: file_symbols,
        file_facts: ruby_reader.fact_builder.file_facts,
        name_texts: ruby_reader.fact_builder.name_texts,
    }
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Reads each named node of a tree once before its children and once after them.
    fn read_tree(&mut self, root_node: Node<'tree>) {
        let mut syntax_walk = SyntaxWalk::new(root_node);
        while let Some(walk_step) = syntax_walk.next() {
            match walk_step {
                // pass over the children of a node that is read as a whole
                WalkStep::Enter(syntax_node) => {
                    let node_kind = to_ruby_kind(syntax_node);
                    let is_open = node_kind != RubyKind::Token
                        && self.enter_syntax_node(syntax_node, node_kind, syntax_walk.field_number());
                    if !is_open {
                        syntax_walk.skip_node();
                    }
                }

                // give the value of the node to the node around it
                WalkStep::Leave(syntax_node) => self.leave_syntax_node(syntax_node),
            }
        }
    }

    /// Returns the text of a node.
    fn node_text(&self, syntax_node: Node<'tree>) -> &'source str {
        to_text(syntax_node, self.source_text)
    }

    /// Reads a node before its children. Says whether the walk goes into it.
    fn enter_syntax_node(&mut self, syntax_node: Node<'tree>, node_kind: RubyKind, field_number: u16) -> bool {
        match node_kind {
            RubyKind::Comment => {
                self.leading_comments.add(syntax_node, self.previous_end_line);
                return false;
            }

            // go into the arguments of a call, which count as children of the call itself
            RubyKind::Arguments => return true,

            // keep the types that a `sig` gives the next method, and pass over the code of the `sig`
            RubyKind::Call if self.read_signature(syntax_node) => {
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }

            // pass over a text that the walk read at its sign
            RubyKind::HeredocBody if !self.open_heredoc.is_reading_text_at(syntax_node) => {
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }
            _ => {}
        }

        // remember what holds around the node, and open the loop or the branch that it is the code of
        let open_node = OpenNode {
            node: syntax_node,
            kind: node_kind,
            field: field_number,
            first_child_index: self.child_readings.len(),
            outer_type_count: self.open_types.len(),
            outer_code_context: self.code_context,
            outer_context: self.fact_builder.current_context,
            outer_branch_count: self.scoped_variables.open_block_count(),
            outer_check_count: self.checked_values.len(),
        };
        self.enter_code_part(&open_node);

        // read a name or a literal at its place, because an assignment below it changes no value above. a name such as
        // `private` changes the rules for the code after it
        if self.is_single_value(syntax_node, node_kind) {
            let child_reading = self.read_single_value(&open_node);
            self.child_readings.push(child_reading);
            self.close_context(&open_node);
            self.keep_printed_value(&child_reading);
            self.previous_end_line = to_end_line(syntax_node);
            return false;
        }

        // open any other node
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

    /// Reads what a node declares or opens. The comments before `private def total` belong to the method inside it too.
    fn enter_node(&mut self, open_node: &OpenNode<'tree>) {
        match open_node.kind {
            RubyKind::Class | RubyKind::Module => self.enter_type(open_node.node, open_node.kind),
            RubyKind::SingletonClass => self.enter_singleton_class(open_node.node),
            RubyKind::Assignment => self.enter_assigned_type(open_node.node),
            RubyKind::Method | RubyKind::SingletonMethod => self.enter_method(open_node.node, open_node.kind),
            RubyKind::Block | RubyKind::Lambda => self.enter_block(open_node),
            RubyKind::Call => self.enter_call(open_node.node),
            RubyKind::Yield => self.keep_repeated_block(open_node),
            RubyKind::BlockArgument if self.passes_block_on(open_node.node) => self.keep_repeated_block(open_node),

            // open a branch, because the code of the node may not run
            RubyKind::When | RubyKind::Rescue | RubyKind::Else => self.scoped_variables.open_block(),
            _ => {}
        }
    }

    /// Reads a node after its children and gives its value to the node around it.
    fn leave_syntax_node(&mut self, syntax_node: Node<'tree>) {
        if to_ruby_kind(syntax_node) == RubyKind::Arguments {
            return;
        }
        let Some(open_node) = self.open_nodes.pop() else {
            return;
        };

        // take the list of read children out of the reader while the node reads its own
        let mut child_readings = std::mem::take(&mut self.child_readings);
        let mut read_node = ChildReading {
            node: syntax_node,
            kind: open_node.kind,
            field: open_node.field,
            value: UNKNOWN_EXPRESSION,
            key: UNKNOWN_EXPRESSION,
        };
        self.leave_node(
            &open_node,
            &child_readings[open_node.first_child_index..],
            &mut read_node,
        );
        child_readings.truncate(open_node.first_child_index);
        self.limit_checked_value(&mut read_node);

        // leave out broken code, which gives the node around it no value and takes no place among its children
        if open_node.kind != RubyKind::Broken {
            child_readings.push(read_node);
        }
        self.child_readings = child_readings;

        // close what the node opened, and go on after it
        self.code_context = open_node.outer_code_context;
        self.close_context(&open_node);
        self.open_types.truncate(open_node.outer_type_count);
        self.leading_comments = LeadingComments::default();
        self.previous_end_line = to_end_line(syntax_node);

        // write down what a template prints, and go on with what the node says about the code after it
        self.keep_printed_value(&read_node);
        self.open_next_checks();

        // show the rows of `collection @rentals` in the code after it
        if let Some(template_rows) = self.next_template_rows.take() {
            self.start_template_rows(template_rows);
        }
    }

    /// Goes back to the loop or the block around a node, and closes the branches and the checks in the node.
    fn close_context(&mut self, open_node: &OpenNode<'tree>) {
        self.fact_builder.current_context = open_node.outer_context;
        self.checked_values.truncate(open_node.outer_check_count);
        while self.scoped_variables.open_block_count() > open_node.outer_branch_count {
            self.scoped_variables.close_block(&mut self.fact_builder);
        }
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
            RubyKind::Class | RubyKind::Module => self.leave_type(open_node, child_readings),
            RubyKind::Method | RubyKind::SingletonMethod => self.leave_method(child_readings),
            RubyKind::Alias => self.read_alias(child_readings),
            RubyKind::OptionalParameter
            | RubyKind::KeywordParameter
            | RubyKind::SplatParameter
            | RubyKind::BlockParameter
            | RubyKind::DestructuredParameter => self.read_parameter(open_node, child_readings),
            // statements
            RubyKind::Body => read_node.value = self.read_body(child_readings),
            RubyKind::If | RubyKind::IfModifier | RubyKind::Conditional | RubyKind::Case | RubyKind::RescueModifier => {
                read_node.value = self.read_branches(child_readings);
                if matches!(open_node.kind, RubyKind::If | RubyKind::IfModifier) {
                    self.read_next_checks(open_node.node, child_readings);
                }
            }
            RubyKind::Return => self.read_return(child_readings),
            RubyKind::Block | RubyKind::Lambda => read_node.value = self.leave_block(open_node, child_readings),
            // calls
            RubyKind::Call => read_node.value = self.read_call(open_node, child_readings),
            RubyKind::ParentCall => read_node.value = self.read_parent_call(open_node),
            RubyKind::Yield => read_node.value = self.read_yield(open_node.node, child_readings),
            RubyKind::BlockArgument => read_node.value = self.read_block_argument(child_readings),
            // values
            RubyKind::Assignment => read_node.value = self.read_assignment(open_node, child_readings),
            RubyKind::OperatorAssignment => {
                read_node.value = self.read_operator_assignment(open_node.node, child_readings);
            }
            // texts
            RubyKind::Text if self.node_text(open_node.node).starts_with(SYMBOL_SIGN) => {
                read_node.value = self.read_mixed_symbol(child_readings);
            }
            RubyKind::Text | RubyKind::BareText | RubyKind::HeredocBody | RubyKind::ChainedText => {
                read_node.value = self.read_mixed_text(child_readings);
            }
            RubyKind::ShellCommand => read_node.value = self.read_shell_command(open_node.node, child_readings),
            RubyKind::Pair => (read_node.key, read_node.value) = self.read_key_value_pair(child_readings),
            _ => read_node.value = self.read_value(open_node, child_readings),
        }
    }

    /// Returns the kind of the node around the one that the walk reads.
    fn outer_kind(&self) -> RubyKind {
        self.open_nodes
            .last()
            .map_or(RubyKind::Other, |outer_node| outer_node.kind)
    }
}

#[cfg(test)]
mod tests;
