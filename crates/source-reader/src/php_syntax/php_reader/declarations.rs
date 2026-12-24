//! Reads what a PHP file declares: its imports, its types with their members, and its functions.

use tree_sitter::Node;

use super::attributes::NEXT_PROPERTY;
use super::{ChildReading, OpenFunction, OpenType, PhpReader};
use crate::php_syntax::declared_types::{join_types, read_type};
use crate::php_syntax::doc_comments::read_doc_tags;
use crate::php_syntax::facts::{
    AttributeTarget, CONSTANT_EXPRESSION, DeclaredType, FactId, NO_FACT, PhpConstant, PhpExpression, PhpFunction,
    PhpImport, PhpProperty, PhpType, PhpTypeKind, UNKNOWN_EXPRESSION, to_fact_id,
};
use crate::php_syntax::leading_comments::LeadingComments;
use crate::php_syntax::node_kinds::{PHP_FIELDS, PhpKind, to_field};
use crate::php_syntax::symbols::to_symbol;
use crate::php_syntax::written_names::{NameKind, TABLE_CLASS_END, to_last_part};
use crate::read_result::{SymbolKind, to_line_number};
use crate::syntax_tree::to_line;

/// Limits the parents, the interfaces and the traits that a type keeps. The search for a member can visit all of them.
const MAXIMUM_ANCESTORS: usize = 64;

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Enters the namespace of a `namespace` statement or block.
    pub(super) fn enter_namespace(&mut self, namespace_node: Node<'tree>) {
        let namespace_text =
            to_field(namespace_node, PHP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        self.written_names.enter_namespace(namespace_text);
        self.full_names.clear();

        // keep the namespace, because PHP looks there first for a function or a constant
        self.current_namespace = if namespace_text.is_empty() {
            NO_FACT
        } else {
            self.fact_builder.intern(namespace_text)
        };
    }

    /// Reads the names that a `use` statement imports.
    pub(super) fn read_imports(&mut self, imports_node: Node<'tree>) {
        for written_import in self.written_names.add_imports(imports_node, self.source_text) {
            let php_import = PhpImport {
                full_name: self.fact_builder.intern(written_import.full_name),
                local_name: self.fact_builder.intern(written_import.local_name),
                is_function_or_constant: written_import.name_kind != NameKind::Class,
            };
            self.fact_builder.file_facts.imports.push(php_import);
        }
        self.full_names.clear();
    }

    /// Lists the symbol of a declaration and returns the declaration's own line.
    fn add_symbol(
        &mut self,
        declaration_node: Node<'tree>,
        symbol_kind: SymbolKind,
        leading_comments: &LeadingComments,
    ) -> u32 {
        let class_name = self.open_types.last().and_then(|open_type| open_type.name);
        let container_name = class_name.filter(|_| symbol_kind == SymbolKind::Method);
        let source_symbol = to_symbol(
            declaration_node,
            symbol_kind,
            container_name,
            leading_comments,
            self.source_text,
        );

        // take the line of the declaration itself if a file that is still being typed has no name for it
        let symbol_line = source_symbol.as_ref().map_or_else(
            || to_line_number(to_line(declaration_node)),
            |source_symbol| source_symbol.line,
        );
        self.file_symbols.extend(source_symbol);
        symbol_line
    }

    /// Enters a class, an interface, a trait or an enum.
    pub(super) fn enter_type(
        &mut self,
        type_node: Node<'tree>,
        node_kind: PhpKind,
        leading_comments: &LeadingComments,
    ) {
        let (symbol_kind, type_kind) = match node_kind {
            PhpKind::Interface => (SymbolKind::Interface, PhpTypeKind::Interface),
            PhpKind::Trait => (SymbolKind::Trait, PhpTypeKind::Trait),
            PhpKind::Enum => (SymbolKind::Enum, PhpTypeKind::Enum),
            _ => (SymbolKind::Class, PhpTypeKind::Class),
        };
        let type_name = to_field(type_node, PHP_FIELDS.name).map(|name_node| self.node_text(name_node));
        let type_line = if node_kind == PhpKind::AnonymousClass {
            to_line_number(to_line(type_node))
        } else {
            self.add_symbol(type_node, symbol_kind, leading_comments)
        };

        // write down the type with its full name
        let full_name = type_name.map(|type_name| self.written_names.to_declared_name(type_name));
        let type_id = to_fact_id(self.fact_builder.file_facts.types.len());
        let php_type = PhpType {
            name: full_name.map_or(NO_FACT, |full_name| self.fact_builder.intern(full_name)),
            kind: type_kind,
            line: type_line,
            ancestor_names: Vec::new(),
            can_write_any_property: false,
        };
        self.fact_builder.file_facts.types.push(php_type);
        self.open_types.push(OpenType {
            name: type_name,
            type_id,
            is_api_resource: false,
        });
        self.read_annotations(AttributeTarget::Type(type_id), leading_comments);
        self.read_doc_comment_tables(leading_comments);
    }

    /// Reads the tables that the comment of a class names, as `@property \App\Model\Table\OrdersTable $Orders` does.
    /// CakePHP gives the class an object of each. Any other property of a comment can be a relation or a column.
    fn read_doc_comment_tables(&mut self, leading_comments: &LeadingComments) {
        let doc_tags = read_doc_tags(leading_comments.to_doc_comment(self.source_text));

        // keep each property whose class has a name like `OrdersTable`
        for (property_name, type_text) in doc_tags.properties {
            if type_text.ends_with(TABLE_CLASS_END) {
                let declared_type = self.read_declared_type(type_text, false);
                self.add_property(property_name, declared_type, NO_FACT, true);
            }
        }
    }

    /// Leaves a type and returns an object of it, which is the value of `new class {}`.
    pub(super) fn leave_type(&mut self) -> FactId {
        let Some(open_type) = self.open_types.pop() else {
            return UNKNOWN_EXPRESSION;
        };
        self.fact_builder
            .share_expression(PhpExpression::OwnObject(open_type.type_id))
    }

    /// Adds the parents, the interfaces or the traits of the type around the walk's position, each one once.
    pub(super) fn add_ancestors(&mut self, node_kind: PhpKind, child_readings: &[ChildReading<'tree>]) {
        // read the names and see whether one of them is named like an API resource
        let mut ancestor_names = Vec::new();
        let mut is_api_resource = false;
        for name_child in child_readings.iter().filter(|name_child| is_name_kind(name_child.kind)) {
            let class_name = self.intern_class(self.node_text(name_child.node));
            self.fact_builder.add_class_name(class_name);

            // keep each name once
            if ancestor_names.len() < MAXIMUM_ANCESTORS && !ancestor_names.contains(&class_name) {
                ancestor_names.push(class_name);
            }
            is_api_resource |= to_last_part(self.node_text(name_child.node)).ends_with("Resource");
        }

        // remember whether the parent of the type is named like an API resource
        if let Some(open_type) = self.open_types.last_mut().filter(|_| node_kind == PhpKind::Parents) {
            open_type.is_api_resource |= is_api_resource;
        }

        // find the type that the names belong to
        let type_id = self.current_type() as usize;
        let Some(php_type) = self.fact_builder.file_facts.types.get_mut(type_id) else {
            return;
        };

        // add the names that the type does not have yet. the traits come first, because PHP looks for a method in them
        // before the parent
        ancestor_names.retain(|class_name| !php_type.ancestor_names.contains(class_name));
        let insertion_index = php_type.ancestor_names.len() * usize::from(node_kind != PhpKind::UsedTraits);
        php_type
            .ancestor_names
            .splice(insertion_index..insertion_index, ancestor_names);
        php_type.ancestor_names.truncate(MAXIMUM_ANCESTORS);
    }

    /// Enters a function or a method. No loop and no variable of the code around it goes on inside.
    pub(super) fn enter_function(
        &mut self,
        function_node: Node<'tree>,
        node_kind: PhpKind,
        leading_comments: &LeadingComments,
    ) {
        // name the function. a method belongs to its type and a function to its namespace
        let written_name = to_field(function_node, PHP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        let (symbol_kind, owner_type, function_name) = if node_kind == PhpKind::Method {
            let method_name = self.fact_builder.intern(written_name);
            (SymbolKind::Method, self.current_type(), method_name)
        } else {
            let full_name = self.written_names.to_declared_name(written_name);
            (SymbolKind::Function, NO_FACT, self.fact_builder.intern(full_name))
        };

        // write down the function
        let is_route_action = node_kind == PhpKind::Method && self.is_route_action(function_node);
        self.add_symbol(function_node, symbol_kind, leading_comments);
        let function_id = to_fact_id(self.fact_builder.file_facts.functions.len());
        self.fact_builder.file_facts.functions.push(PhpFunction {
            name: function_name,
            owner: owner_type,
            return_type: DeclaredType::NONE,
            returned_values: Vec::new(),
        });
        if to_field(function_node, PHP_FIELDS.body).is_none() {
            self.fact_builder.file_facts.abstract_functions.push(function_id);
        }

        // open its code
        self.open_functions.push(OpenFunction {
            function_id,
            closure_id: NO_FACT,
            scope_query_name: None,
            is_route_action,
        });
        self.fact_builder.current_function = function_id;
        self.fact_builder.current_context = NO_FACT;
        self.scoped_variables.open_scope(false);

        // take the types that its comment gives
        let doc_tags = read_doc_tags(leading_comments.to_doc_comment(self.source_text));
        for (parameter_name, type_text) in doc_tags.parameters {
            let doc_comment_type = self.read_declared_type(type_text, false);
            self.scoped_variables
                .set_doc_comment_type(parameter_name, doc_comment_type);
        }

        // keep the returned type until the walk leaves the function
        if let Some(type_text) = doc_tags.return_type {
            let return_type = self.read_declared_type(type_text, false);
            self.fact_builder.file_facts.functions[function_id as usize].return_type = return_type;
        }
        self.read_annotations(AttributeTarget::Function(function_id), leading_comments);
    }

    /// Leaves a function or a method.
    pub(super) fn leave_function(&mut self, child_readings: &[ChildReading<'tree>]) {
        let Some(open_function) = self.open_functions.pop() else {
            return;
        };
        let scope_query = open_function
            .scope_query_name
            .and_then(|query_name| self.scoped_variables.find_variable(query_name));

        // go on with the variables of the code around the function
        self.scoped_variables.close_scope();
        let outer_function = self.open_functions.last();
        self.fact_builder.current_function = outer_function.map_or(NO_FACT, |open_function| open_function.function_id);

        // join the written type with the one of the comment
        let written_type = self.read_written_type(child_readings);
        let function_index = open_function.function_id as usize;
        if let Some(php_function) = self.fact_builder.file_facts.functions.get_mut(function_index) {
            php_function.return_type = join_types(written_type, php_function.return_type);

            // return the query of a local scope that returns nothing, because it can change the query
            if php_function.returned_values.is_empty() {
                php_function.returned_values.extend(scope_query);
            }
        }
    }

    /// Reads the comment of a property for its type and its annotations.
    pub(super) fn enter_property(&mut self, leading_comments: &LeadingComments) {
        let doc_tags = read_doc_tags(leading_comments.to_doc_comment(self.source_text));
        let variable_type = doc_tags.variable_type;
        self.doc_comment_property_type = variable_type.map_or(DeclaredType::NONE, |type_text| {
            self.read_declared_type(type_text, false)
        });
        self.read_annotations(NEXT_PROPERTY, leading_comments);
    }

    /// Reads the properties of one statement. They share its type.
    pub(super) fn read_properties(&mut self, statement_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) {
        let declared_type = join_types(self.read_written_type(child_readings), self.doc_comment_property_type);
        let is_writable_outside = self.is_writable_outside(statement_node);

        // add each property with its own name and its own first value
        for property_child in child_readings {
            if property_child.kind != PhpKind::Property {
                continue;
            }

            // leave out a property that a syntax error leaves with no name
            let Some(name_node) = to_field(property_child.node, PHP_FIELDS.name) else {
                continue;
            };
            let property_name = self.to_variable_name(name_node);
            self.add_property(property_name, declared_type, property_child.value, is_writable_outside);
        }
    }

    /// Says whether code outside a type can write the properties that a node declares. One with no modifier is public.
    pub(super) fn is_writable_outside(&self, declaring_node: Node<'tree>) -> bool {
        let mut tree_cursor = declaring_node.walk();
        let mut modifier_nodes = declaring_node.children(&mut tree_cursor);
        !modifier_nodes.any(|modifier_node| match modifier_node.kind() {
            "readonly_modifier" => true,

            // read `private`, `protected` and `private(set)`
            "visibility_modifier" => !self.node_text(modifier_node).eq_ignore_ascii_case("public"),
            _ => false,
        })
    }

    /// Writes down a property of the type around the walk's position.
    pub(super) fn add_property(
        &mut self,
        property_name: &'source str,
        declared_type: DeclaredType,
        default_value: FactId,
        is_writable_outside: bool,
    ) {
        let property_name_id = self.fact_builder.intern(property_name);
        let property_index = self.fact_builder.add_property(PhpProperty {
            name: property_name_id,
            owner: self.current_type(),
            declared_type,
            default_value,
            assigned_value: NO_FACT,
            is_reassigned: false,
            has_added_items: false,
            is_set_on_other_object: false,
            is_writable_outside,
        });

        // give the attributes before the property its index
        let last_attributes = self.fact_builder.file_facts.attributes.iter_mut().rev();
        for php_attribute in last_attributes.take_while(|php_attribute| php_attribute.target == NEXT_PROPERTY) {
            php_attribute.target = AttributeTarget::Property(property_index);
        }
    }

    /// Reads a constant of a type or of the whole program, or a case of an enum.
    pub(super) fn read_constant(&mut self, node_kind: PhpKind, child_readings: &[ChildReading<'tree>]) {
        let Some(name_index) = child_readings
            .iter()
            .position(|child_reading| child_reading.kind == PhpKind::Name)
        else {
            return;
        };

        // name the constant. one of a type keeps its own name, and any other one belongs to its namespace
        let written_name = self.node_text(child_readings[name_index].node);
        let owner_type = self.current_type();
        let constant_name = if owner_type == NO_FACT {
            let full_name = self.written_names.to_declared_name(written_name);
            self.fact_builder.intern(full_name)
        } else {
            self.fact_builder.intern(written_name)
        };

        // read the value. a case of an enum is a fixed value of its own
        let constant_value = if node_kind == PhpKind::EnumCase {
            CONSTANT_EXPRESSION
        } else {
            self.last_value(child_readings, name_index + 1)
        };
        let php_constants = &mut self.fact_builder.file_facts.constants;
        php_constants.push(PhpConstant {
            name: constant_name,
            owner: owner_type,
            value: constant_value,
        });
    }

    /// Reads the type that a declaration writes among its children.
    pub(super) fn read_written_type(&mut self, child_readings: &[ChildReading<'tree>]) -> DeclaredType {
        match child_readings
            .iter()
            .find(|child_reading| child_reading.kind == PhpKind::WrittenType)
        {
            Some(type_child) => self.read_declared_type(self.node_text(type_child.node), true),
            None => DeclaredType::NONE,
        }
    }

    /// Reads a type that the code or a comment writes. The facts list its classes only if the code writes it.
    pub(super) fn read_declared_type(&mut self, type_text: &'source str, is_type_in_code: bool) -> DeclaredType {
        // resolve each name. a name in a comment links nothing
        let mut read_class = |class_name| {
            let class_id = self.intern_class(class_name);
            if is_type_in_code {
                self.fact_builder.add_class_name(class_id);
            }
            class_id
        };

        // read the classes in the order of the type
        read_type(type_text, &mut read_class)
    }

    /// Returns the full name of a class that the code writes.
    pub(super) fn intern_class(&mut self, class_name: &'source str) -> FactId {
        self.resolve_name(NameKind::Class, class_name).name_id
    }

    /// Joins a declared type with a value. The value says more if the link can type it.
    pub(super) fn join_declared_type(&mut self, declared_type: DeclaredType, given_value: FactId) -> FactId {
        if declared_type.is_none() {
            return given_value;
        }
        if declared_type.is_number {
            return CONSTANT_EXPRESSION;
        }

        // keep both if the value is known
        let typed_value = self.fact_builder.share_expression(PhpExpression::Typed(declared_type));
        if given_value == UNKNOWN_EXPRESSION {
            return typed_value;
        }
        self.add_choice(&[typed_value, given_value])
    }
}

/// Says whether a node is a name that can name a class.
pub(super) fn is_name_kind(node_kind: PhpKind) -> bool {
    matches!(node_kind, PhpKind::Name | PhpKind::LongName)
}
