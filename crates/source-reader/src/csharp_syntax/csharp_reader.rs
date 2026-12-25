//! Reads a C# file in one walk of its tree. The walk visits each node once before its children and once after them, so
//! a node takes what it needs from the list of its read children and asks the tree for nothing twice.

// the nodes around the walk's position and the names that the code sees there
mod local_names;
mod open_nodes;

// what the declarations of a file add to its facts
mod attributes;
mod declarations;
mod functions;
mod members;
mod written_types;

// what the statements, the calls and the values add
mod calls;
mod contexts;
mod created_values;
mod known_texts;
mod lambda_inputs;
mod value_parts;
mod values;
mod written_arguments;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::ops::Range;

use tree_sitter::Node;

use crate::csharp_syntax::csharp_reader::local_names::LocalNames;
use crate::csharp_syntax::csharp_reader::open_nodes::{
    ChildReading, InnerMember, JoinedTasks, OpenNode, TypeParameter, is_leaf_kind, is_scope_kind,
};
use crate::csharp_syntax::name_roles::NameRoles;
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber, to_csharp_kind};
use crate::csharp_syntax::open_namespaces::OpenNamespaces;
use crate::language::SyntaxLanguage;
use crate::leading_comments::LeadingComments;
use crate::name_table::SharedNames;
use crate::read_request::InspectionKind;
use crate::read_result::SourceSymbol;
use crate::shared_text::SharedText;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_text};
use crate::typed_languages::fact_builder::FactBuilder;
use crate::typed_languages::facts::{AnnotationFact, FactId, FileFacts, NO_FACT};

/// Limits the arguments that an operation keeps for a Security check. A text such as the one of `string.Format` can
/// hold them all.
const MAXIMUM_CHECKED_ARGUMENTS: usize = 16;

/// Holds what one walk of a C# file found.
#[derive(Debug)]
pub struct CSharpReading {
    /// Lists the file's symbols in line order.
    pub symbols: Vec<SourceSymbol>,
    /// Holds what the file declares and does.
    pub file_facts: FileFacts,
    /// Lists the lines of the repository map that the file's own text shows.
    pub map_lines: MapLines,
}

/// Lists the lines of a file that the repository map marks.
#[derive(Debug, Default)]
pub struct MapLines {
    /// Lists the lines that register a route.
    pub routes: Vec<usize>,
    /// Lists the lines that schedule or start a job.
    pub jobs: Vec<usize>,
    /// Lists the lines that run a query.
    pub queries: Vec<usize>,
}

/// Holds what the walk of every C# file of a read shares.
#[derive(Clone, Copy)]
pub struct CSharpReaderInput<'names> {
    /// Holds the names that every C# file of the read shares.
    pub csharp_names: &'names SharedNames,
    /// Holds the names that the walk acts on.
    pub name_roles: &'names NameRoles,
    /// Says what the read is for. Performance needs the reads of relations and the text of queries, and Security needs
    /// every part of a value.
    pub inspection_kind: InspectionKind,
}

/// Reads one C# file.
struct CSharpReader<'source, 'tree, 'names> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Holds what every C# file of the read shares.
    reader_input: CSharpReaderInput<'names>,
    /// Writes down what the file declares and does.
    fact_builder: FactBuilder<'names>,
    /// Holds the comments right before the walk's position.
    leading_comments: LeadingComments,
    /// Holds the line where the code before the walk's position ends.
    previous_end_line: usize,
    /// Holds the nodes around the walk's position, from the root down.
    open_nodes: Vec<OpenNode<'tree>>,
    /// Holds the read children of every open node, one node's children after another's.
    child_readings: Vec<ChildReading<'tree>>,
    /// Holds the namespaces around the walk's position.
    open_namespaces: OpenNamespaces,
    /// Holds the name of each type around the walk's position, or nothing for a very long name.
    open_types: Vec<Option<SharedText>>,
    /// Holds the values of the names that the code around the walk's position declares.
    local_names: LocalNames<'source>,
    /// Holds the type parameters around the walk's position.
    type_parameters: Vec<TypeParameter<'source>>,
    /// Finds the index of a type that the file already wrote, by where the last type parameter around it stands and by
    /// its text.
    written_types: HashMap<(usize, &'source str), FactId>,
    /// Marks the written type that the `extension` block around the walk's position extends.
    extension_receiver: FactId,
    /// Holds the lines of the statements outside every type.
    program_lines: Option<Range<usize>>,
    /// Lists the values of the local names that the code writes into a list, by the list's value.
    list_items: HashMap<FactId, Vec<FactId>>,
    /// Holds the last call that waits for several tasks.
    joined_tasks: JoinedTasks,
    /// Lists the members between the inner braces of the new objects around the walk's position.
    inner_members: Vec<InnerMember<'tree>>,
    /// Holds the last new object that a lambda asked for, by the offset of its node. Every setting of an object asks
    /// for it. Only a read of package uses keeps it.
    lambda_creation: Option<(usize, FactId)>,
    /// Holds what each function and each lambda around the walk's position returned so far, by the function and the
    /// lambda. Only a Security read keeps it.
    returned_values: HashMap<(FactId, FactId), FactId>,
    /// Lists the attributes of the property around the walk's position. Only a Security read keeps them.
    property_attributes: Vec<AnnotationFact>,
    /// Says whether an attribute of the property around the walk's position marks a relation that loads on its first
    /// read.
    has_relation_attribute: bool,
    /// Lists the symbols so far.
    symbols: Vec<SourceSymbol>,
    /// Lists the lines of the repository map so far.
    map_lines: MapLines,
}

/// Reads a parsed C# file.
pub fn read_csharp(root_node: Node<'_>, source_text: &str, reader_input: CSharpReaderInput<'_>) -> CSharpReading {
    let mut csharp_reader = CSharpReader {
        source_text,
        reader_input,
        fact_builder: FactBuilder::new(SyntaxLanguage::CSharp, reader_input.csharp_names),
        leading_comments: LeadingComments::default(),
        previous_end_line: 0,
        open_nodes: Vec::new(),
        child_readings: Vec::new(),
        open_namespaces: OpenNamespaces::new(source_text),
        open_types: Vec::new(),
        local_names: LocalNames::default(),
        type_parameters: Vec::new(),
        written_types: HashMap::new(),
        extension_receiver: NO_FACT,
        program_lines: None,
        list_items: HashMap::new(),
        joined_tasks: JoinedTasks::default(),
        inner_members: Vec::new(),
        lambda_creation: None,
        returned_values: HashMap::new(),
        property_attributes: Vec::new(),
        has_relation_attribute: false,
        symbols: Vec::new(),
        map_lines: MapLines::default(),
    };
    if reader_input.inspection_kind == InspectionKind::Security {
        csharp_reader.fact_builder.argument_limit = MAXIMUM_CHECKED_ARGUMENTS;
    }

    // read each node once before its children and once after them. a token costs only the look at its kind
    let mut syntax_walk = SyntaxWalk::new(root_node);
    while let Some(walk_step) = syntax_walk.next() {
        match walk_step {
            WalkStep::Enter(syntax_node) => {
                let node_kind = to_csharp_kind(syntax_node);

                // go past a token and past a node that the reader has read whole
                if node_kind == CSharpKind::Token
                    || !csharp_reader.enter_syntax_node(syntax_node, node_kind, syntax_walk.field_number())
                {
                    syntax_walk.skip_node();
                }
            }
            WalkStep::Leave(syntax_node) => csharp_reader.leave_syntax_node(syntax_node),
        }
    }
    csharp_reader.finish_reading()
}

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Returns the text of a node.
    fn node_text(&self, syntax_node: Node<'tree>) -> &'source str {
        to_text(syntax_node, self.source_text)
    }

    /// Reads a node before its children. Says whether the walk goes into it.
    fn enter_syntax_node(
        &mut self,
        syntax_node: Node<'tree>,
        node_kind: CSharpKind,
        field_number: FieldNumber,
    ) -> bool {
        match node_kind {
            CSharpKind::Comment => {
                self.leading_comments.add(syntax_node, self.previous_end_line);
                return false;
            }
            CSharpKind::Leaf => {
                // a preprocessor line ends with its line break, so the grammar ends it on the next line
                self.previous_end_line = to_line(syntax_node);
                return false;
            }

            // a `using` line has a reader of its own
            CSharpKind::Using => {
                self.read_using(syntax_node);
                self.leading_comments = LeadingComments::default();
                self.previous_end_line = to_end_line(syntax_node);
                return false;
            }
            _ => {}
        }

        // a declaration starts after its attributes
        if let Some(outer_node) = self.open_nodes.last_mut()
            && outer_node.declaration_line == 0
            && node_kind != CSharpKind::AttributeList
        {
            outer_node.declaration_line = to_line(syntax_node);
        }
        self.enter_part(field_number);

        // the children of a list belong to the node around the list
        if matches!(node_kind, CSharpKind::Transparent | CSharpKind::InitializerStart) {
            self.previous_end_line = to_line(syntax_node);
            if node_kind == CSharpKind::InitializerStart {
                self.child_readings
                    .push(ChildReading::new(syntax_node, node_kind, field_number));
            }
            return true;
        }

        // a name, a fixed value or a type is a value for the node around it
        if is_leaf_kind(node_kind) {
            self.previous_end_line = to_end_line(syntax_node);
            self.enter_end_node(syntax_node, node_kind, field_number);
            return false;
        }
        self.open_syntax_node(syntax_node, node_kind, field_number);
        true
    }

    /// Opens a node inside the type, the function and the loop around it.
    fn open_syntax_node(&mut self, syntax_node: Node<'tree>, node_kind: CSharpKind, field_number: FieldNumber) {
        let leading_comments = std::mem::take(&mut self.leading_comments);
        let open_node = OpenNode {
            node: syntax_node,
            kind: node_kind,
            field: field_number,
            first_child: self.child_readings.len(),
            start_line: leading_comments.to_start_line(syntax_node),
            declaration_line: 0,
            outer_type: self.fact_builder.current_type,
            outer_function: self.fact_builder.current_function,
            next_context: self.fact_builder.current_context,
            operation_count: self.fact_builder.file_facts.operations.len(),
            local_count: self.local_names.count_names(),
            next_type_parameter_count: self.type_parameters.len(),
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
        let syntax_node = open_node.node;
        match open_node.kind {
            CSharpKind::Namespace => self.enter_namespace(syntax_node),
            CSharpKind::Class
            | CSharpKind::Struct
            | CSharpKind::Record
            | CSharpKind::Interface
            | CSharpKind::Enum
            | CSharpKind::Union
            | CSharpKind::Delegate => self.enter_type(syntax_node, open_node.kind),
            CSharpKind::Method
            | CSharpKind::Constructor
            | CSharpKind::Destructor
            | CSharpKind::Operator
            | CSharpKind::Conversion
            | CSharpKind::LocalFunction => self.enter_function(open_node.kind),
            CSharpKind::Lambda => self.enter_lambda(),
            CSharpKind::While => self.open_while_loop(),
            _ => {}
        }
    }

    /// Reads a node with nothing below it.
    fn enter_end_node(&mut self, syntax_node: Node<'tree>, node_kind: CSharpKind, field_number: FieldNumber) {
        match node_kind {
            CSharpKind::Name => self.enter_name(syntax_node, field_number),
            CSharpKind::Modifier => self.read_modifier(syntax_node),
            CSharpKind::ImplicitParameter => self.read_implicit_parameter(self.node_text(syntax_node)),
            _ => {}
        }
        self.child_readings
            .push(ChildReading::new(syntax_node, node_kind, field_number));
    }

    /// Reads a node after its children and gives its value to the node around it.
    fn leave_syntax_node(&mut self, syntax_node: Node<'tree>) {
        if matches!(
            to_csharp_kind(syntax_node),
            CSharpKind::Transparent | CSharpKind::InitializerStart
        ) {
            return;
        }
        let Some(mut open_node) = self.open_nodes.pop() else {
            return;
        };

        // read the node with its children and put it in their place. broken code takes no place
        let read_node = self.leave_node(&mut open_node);
        self.child_readings.truncate(open_node.first_child);
        if open_node.kind != CSharpKind::Broken {
            self.child_readings.push(read_node);
        }

        // go on after the node
        self.fact_builder.current_type = open_node.outer_type;
        self.fact_builder.current_function = open_node.outer_function;
        self.fact_builder.current_context = open_node.next_context;
        self.type_parameters.truncate(open_node.next_type_parameter_count);

        // join what the branches of the node wrote and close its names
        self.leave_branch();
        if is_scope_kind(open_node.kind) {
            self.local_names.close_scope(open_node.local_count);
        }

        // a comment inside the node leads nothing after it
        self.leading_comments = LeadingComments::default();
        self.previous_end_line = to_end_line(syntax_node);
    }

    /// Reads what a node declares or does and returns what the node around it reads from it.
    fn leave_node(&mut self, open_node: &mut OpenNode<'tree>) -> ChildReading<'tree> {
        let mut read_node = ChildReading::new(open_node.node, open_node.kind, open_node.field);
        match open_node.kind {
            // the parts of a file
            CSharpKind::Namespace => self.leave_namespace(),
            CSharpKind::GlobalStatement => self.read_global_statement(open_node),
            // the types
            CSharpKind::Class
            | CSharpKind::Struct
            | CSharpKind::Record
            | CSharpKind::Interface
            | CSharpKind::Enum
            | CSharpKind::Union
            | CSharpKind::Delegate => self.leave_type(open_node),
            CSharpKind::Extension => self.extension_receiver = NO_FACT,
            CSharpKind::BaseList => self.read_base_types(open_node),
            CSharpKind::TypeParameter => self.read_type_parameter(open_node),
            CSharpKind::TypeParameterList => self.read_type_parameters(open_node),
            // the members
            CSharpKind::Method
            | CSharpKind::Constructor
            | CSharpKind::Destructor
            | CSharpKind::Operator
            | CSharpKind::Conversion
            | CSharpKind::LocalFunction => self.leave_function(open_node),
            CSharpKind::Parameter => self.read_parameter(open_node),
            CSharpKind::ParameterList => self.read_last_parameter(open_node),
            CSharpKind::Property => self.read_property(open_node),
            CSharpKind::Indexer | CSharpKind::Event => self.read_member_with_body(open_node),
            CSharpKind::EnumMember => self.read_enum_member(open_node),
            CSharpKind::Attribute => self.read_attribute(open_node),
            CSharpKind::ExplicitInterface => self.read_mentioned_type(open_node, CSHARP_FIELDS.name),
            // the names that statements and patterns declare
            CSharpKind::VariableDeclaration => self.read_variables(open_node),
            CSharpKind::VariableDeclarator => read_node = self.read_declarator(open_node),
            CSharpKind::NameDeclaration | CSharpKind::CatchDeclaration => self.read_name_declaration(open_node),
            CSharpKind::NameGroup => self.read_name_group(open_node),
            CSharpKind::TypeMention => self.read_mentioned_type(open_node, CSHARP_FIELDS.written_type),
            CSharpKind::TypeTest => self.read_mentioned_type(open_node, CSHARP_FIELDS.right),
            // the queries
            CSharpKind::FromClause => self.read_query_rows(open_node),
            CSharpKind::LetClause => self.read_query_value(open_node),
            CSharpKind::Query => read_node.value = self.read_query(open_node),
            // the calls and the reads
            CSharpKind::Lambda => read_node.value = self.leave_lambda(open_node),
            CSharpKind::For | CSharpKind::While => self.leave_counting_loop(open_node),
            CSharpKind::Argument => read_node.value = self.read_argument(open_node),
            CSharpKind::Invocation => read_node.value = self.read_invocation(open_node),
            CSharpKind::MemberAccess | CSharpKind::MemberBinding => read_node = self.read_member(open_node),
            CSharpKind::Assignment => read_node = self.read_assignment(open_node),
            CSharpKind::Creation | CSharpKind::ImplicitCreation => read_node.value = self.read_creation(open_node),
            CSharpKind::ListCreation => read_node.value = self.read_created_list(open_node),
            CSharpKind::Copy => read_node.value = self.read_copy(open_node),
            CSharpKind::CopiedMember => read_node = self.read_copied_member(open_node),
            CSharpKind::Return => {
                let returned_value = self.last_value(open_node);
                self.add_returned_value(returned_value);
            }
            CSharpKind::ChoiceArm => {
                // an arm that throws an exception gives the choice no value
                let last_child_kind = self.last_child(open_node).map(|child_reading| child_reading.kind);
                read_node.kind = last_child_kind
                    .filter(|node_kind| *node_kind == CSharpKind::Throw)
                    .unwrap_or(read_node.kind);
                read_node.value = self.last_value(open_node);
            }
            _ => read_node.value = self.read_value(open_node),
        }

        // a type and a test hold no text
        let has_no_text = matches!(
            open_node.kind,
            CSharpKind::PatternTest | CSharpKind::TypeMention | CSharpKind::TypeTest
        );
        if has_no_text && self.is_security() {
            read_node.value = self.fact_builder.constant_expression();
        }
        read_node
    }

    /// Returns what the walk found.
    fn finish_reading(mut self) -> CSharpReading {
        self.add_program_symbol();

        // list the symbols in line order, because a type leaves the walk after its members. list each marked line once
        self.symbols.sort_by_key(|source_symbol| source_symbol.line);
        let map_lines = &mut self.map_lines;
        for marked_lines in [&mut map_lines.routes, &mut map_lines.jobs, &mut map_lines.queries] {
            marked_lines.sort_unstable();
            marked_lines.dedup();
        }
        CSharpReading {
            symbols: self.symbols,
            file_facts: self.fact_builder.finish_facts(),
            map_lines: self.map_lines,
        }
    }
}
