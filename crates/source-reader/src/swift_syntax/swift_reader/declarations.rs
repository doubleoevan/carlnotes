//! Reads the types, the enum cases, the type aliases and the imports that a Swift file declares.

mod type_parameters;

use tree_sitter::Node;

use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::shared_text::SharedText;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::open_nodes::{OpenNode, is_type_kind};
use crate::syntax_tree::{to_end_line, to_line};
use crate::typed_languages::facts::{AnnotationFact, FactId, FetchMode, FieldFact, ImportFact, NO_FACT, TypeFact};
use crate::typed_languages::to_line_id;

/// Says who can use a declaration and lists its attributes.
#[derive(Debug, Default)]
pub(super) struct DeclarationWords {
    /// Marks a declaration that only its own file or type can use.
    pub(super) is_private: bool,
    /// Marks a declaration that other modules can use.
    pub(super) is_public: bool,
    /// Marks a member of the type itself and not of its values.
    pub(super) is_static: bool,
    /// Marks a variable that never gets another value.
    pub(super) is_fixed: bool,
    /// Lists the attributes.
    pub(super) annotations: Vec<AnnotationFact>,
}

/// Holds what the first lines of a type declaration say.
#[derive(Default)]
struct TypeHeader<'source> {
    /// Holds the word that starts the declaration, such as `struct` or `extension`.
    declaration_word: &'source str,
    /// Holds the name as written, with dots for an extension of a nested type.
    written_name: String,
    /// Lists the written types that the type extends or conforms to.
    supertypes: Vec<FactId>,
    /// Says whether the declaration is only about some values of the type, as `extension Array where Element == Order` is.
    is_constrained: bool,
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Adds a type, a protocol or an extension and goes into it.
    pub(super) fn enter_type(&mut self, open_node: &OpenNode<'tree>) {
        // Record the name before resolving the declaration’s type parameters.
        let type_node = open_node.node;
        let declaration_words = self.read_declaration_words(type_node);
        let mut type_header = TypeHeader::default();

        // read the parts in front of the body
        let mut node_cursor = type_node.walk();
        for (child_node, field_number) in list_children_with_fields(&mut node_cursor) {
            match to_swift_kind(child_node) {
                // read the word and the name of the declaration
                _ if field_number == SWIFT_FIELDS.declaration_word => {
                    type_header.declaration_word = self.node_text(child_node);
                }
                _ if field_number == SWIFT_FIELDS.name => {
                    type_header.written_name = self.to_declared_name(child_node);
                    type_header.is_constrained |= self.node_text(child_node).contains(['<', '[', '?']);
                }
                SwiftKind::Leaf if child_node.kind() == "type_constraints" => type_header.is_constrained = true,
                SwiftKind::TypeParameters => self.read_type_parameters(child_node),
                SwiftKind::Supertype => {
                    let inherited_type = child_node.named_child(0);
                    let supertype_id = inherited_type.map(|inherited_node| self.read_written_type(inherited_node));
                    type_header
                        .supertypes
                        .extend(supertype_id.filter(|supertype_id| *supertype_id != NO_FACT));
                }

                // the walk goes through the body
                _ if field_number == SWIFT_FIELDS.body => break,
                _ => {}
            }
        }

        // an extension continues a type that any file can declare. another type stands inside the type around it
        let is_extension = type_header.declaration_word == "extension";
        let is_local = !self.is_in_type_or_file();
        let own_name = type_header.written_name;
        // Qualify a nested type only while its containing name fits.
        let full_name = match self.outer_types.last() {
            Some(outer_name)
                if !is_extension && !is_local && outer_name.len() + own_name.len() < self.remaining_type_bytes =>
            {
                self.remaining_type_bytes -= outer_name.len() + own_name.len() + 1;
                format!("{outer_name}.{own_name}")
            }
            _ => own_name.clone(),
        };

        // Keep the extension range for citations without declaring another type.
        if is_extension {
            self.add_symbol(open_node, &own_name, SymbolKind::Impl, false);
        } else {
            let symbol_kind = match type_header.declaration_word {
                "enum" => SymbolKind::Enum,
                _ if open_node.kind == SwiftKind::Protocol => SymbolKind::Interface,
                _ => SymbolKind::Class,
            };
            self.add_symbol(
                open_node,
                &own_name,
                symbol_kind,
                !declaration_words.is_private && !is_local,
            );
        }

        // go into the type
        let type_fact = TypeFact {
            name: self.fact_builder.intern(&own_name),
            container: if is_extension {
                NO_FACT
            } else {
                self.fact_builder.current_type
            },
            package_name: NO_FACT,
            supertypes: type_header.supertypes,
            annotations: declaration_words.annotations,
            is_private: declaration_words.is_private && !is_extension || is_local,
            is_companion: false,
            is_partial: is_extension,
            is_constrained: is_extension && type_header.is_constrained,
        };
        self.fact_builder.enter_type(type_node, type_fact);

        // an extension stands outside every type, so a type at the top of the file ends the one before it
        if self.outer_types.is_empty() {
            self.is_private_extension = is_extension && declaration_words.is_private;
            self.has_public_members =
                declaration_words.is_public && (is_extension || open_node.kind == SwiftKind::Protocol);
        }
        self.outer_types.push(full_name);
    }

    /// Returns the name of the type that a declaration declares or extends. An extension can write a list as `[Order]`.
    fn to_declared_name(&self, name_node: Node<'tree>) -> String {
        match name_node.kind() {
            "array_type" => "Array".to_owned(),
            "dictionary_type" => "Dictionary".to_owned(),
            "optional_type" => "Optional".to_owned(),
            _ => self.to_dotted_name(name_node),
        }
    }

    /// Says whether the walk's position is right inside a type or outside every declaration, and not in code.
    pub(super) fn is_in_type_or_file(&self) -> bool {
        self.open_nodes
            .last()
            .is_none_or(|outer_node| is_type_kind(outer_node.kind) || outer_node.kind == SwiftKind::File)
    }

    /// Reads the words and the attributes before a declaration.
    pub(super) fn read_declaration_words(&mut self, declaration_node: Node<'tree>) -> DeclarationWords {
        // what stands right inside a `private extension` is private too, unless it has a word of its own. a `public
        // extension` works the same way
        let is_right_inside = self.outer_types.len() == 1;
        let mut declaration_words = DeclarationWords {
            is_private: self.is_private_extension && is_right_inside,
            is_public: self.has_public_members && is_right_inside,
            ..DeclarationWords::default()
        };
        let mut node_cursor = declaration_node.walk();
        for child_node in declaration_node.children(&mut node_cursor) {
            // `class func` has its word right before the declaration
            if to_swift_kind(child_node) != SwiftKind::Modifiers {
                // the first other word ends the list, and only `let` fixes the value
                let first_word = self.node_text(child_node);
                if child_node.is_named() || first_word != "class" {
                    declaration_words.is_fixed = first_word == "let";
                    break;
                }
                declaration_words.is_static = true;
                continue;
            }

            // read each word and each attribute
            let mut word_cursor = child_node.walk();
            for word_node in child_node.children(&mut word_cursor) {
                if to_swift_kind(word_node) == SwiftKind::Attribute {
                    declaration_words.annotations.extend(self.read_annotation(word_node));
                    continue;
                }

                // `private(set)` hides only the setter
                match self.node_text(word_node) {
                    "private" | "fileprivate" => {
                        declaration_words.is_private = true;
                        declaration_words.is_public = false;
                    }
                    "internal" => {
                        declaration_words.is_private = false;
                        declaration_words.is_public = false;
                    }
                    "public" | "open" | "package" => {
                        declaration_words.is_private = false;
                        declaration_words.is_public = true;
                    }
                    "static" | "class" => declaration_words.is_static = true,
                    _ => {}
                }
            }
        }
        declaration_words
    }

    /// Returns an attribute with its name, such as `Published` for `@Published`.
    fn read_annotation(&mut self, attribute_node: Node<'tree>) -> Option<AnnotationFact> {
        let name_node = attribute_node.named_child(0)?;
        let attribute_name = self.to_dotted_name(name_node);
        Some(AnnotationFact {
            name: self.fact_builder.intern(&attribute_name),
            line: to_line_id(name_node),
            literal_id: NO_FACT,
            fetch_mode: FetchMode::Unset,
            has_join_fetch: false,
        })
    }

    /// Returns the type that an attribute names for its property, as `@Environment(Shop.self)` does.
    pub(super) fn read_attribute(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let children = self.list_children(open_node);
        let is_environment = children
            .first()
            .is_some_and(|name_child| self.node_text(name_child.node) == "Environment");

        // take the value in the parentheses
        let named_type = children
            .last()
            .copied()
            .filter(|_| is_environment && children.len() == 2);
        named_type.map_or(NO_FACT, |value_child| self.find_named_type(value_child))
    }

    /// Adds the cases of one `case` line. Each case is a fixed value of its enum.
    pub(super) fn read_enum_case(&mut self, case_node: Node<'tree>) {
        let enum_name = self.outer_types.last().cloned().unwrap_or_default();
        let enum_type = self.fact_builder.add_written_type(&enum_name, Vec::new());
        let mut node_cursor = case_node.walk();
        for (child_node, field_number) in list_children_with_fields(&mut node_cursor) {
            if field_number != SWIFT_FIELDS.name || to_swift_kind(child_node) != SwiftKind::Name {
                continue;
            }

            // add the case as a member of the enum's own type
            let case_name = without_backticks(self.node_text(child_node));
            let case_fact = FieldFact {
                name: self.fact_builder.intern(case_name),
                is_static: true,
                is_constant: true,
                ..self.new_member_field(enum_type)
            };
            self.fact_builder.file_facts.fields.push(case_fact);
        }
    }

    /// Returns a field of the type around the walk's position with no name yet.
    pub(super) fn new_member_field(&self, written_type: FactId) -> FieldFact {
        FieldFact {
            name: NO_FACT,
            owner: self.fact_builder.current_type,
            written_type,
            extension_receiver: NO_FACT,
            annotations: Vec::new(),
            is_private: false,
            is_constant: false,
            is_virtual: false,
            is_fixed_size_list: false,
            is_unlimited_select: false,
            is_loaded_on_read: false,
            is_static: false,
            has_code: false,
        }
    }

    /// Adds an `import` line. It names a module, or one declaration of a module after a word such as `struct`.
    pub(super) fn read_import(&mut self, import_node: Node<'tree>) {
        let declaration_words = self.read_declaration_words(import_node);
        let [testable_name, exported_name] = ["testable", "_exported"].map(|word| self.fact_builder.intern(word));
        let has_wanted_word = |word_name: FactId| {
            let mut annotation_facts = declaration_words.annotations.iter();
            annotation_facts.any(|annotation_fact| annotation_fact.name == word_name)
        };
        let is_testable = has_wanted_word(testable_name);

        // the files that import this module see an exported one too
        let is_exported = has_wanted_word(exported_name);

        // the module's name is the first part of a dotted name, or of all of it without a word before it
        let mut node_cursor = import_node.walk();
        let name_node = import_node
            .named_children(&mut node_cursor)
            .find(|child_node| to_swift_kind(*child_node) != SwiftKind::Modifiers);
        let Some(name_node) = name_node else {
            return;
        };

        // write down the module with the two marks
        let imported_name = self.to_dotted_name(name_node);
        let import_fact = ImportFact {
            name: self.fact_builder.intern(&imported_name),
            alias: NO_FACT,
            is_wildcard: true,
            is_static: false,
            is_global: is_exported,
            is_inside_namespace: is_testable,
            line: to_line_id(name_node),
        };
        self.fact_builder.file_facts.imports.push(import_fact);
    }

    /// Lists the symbol of a declaration.
    pub(super) fn add_symbol(
        &mut self,
        open_node: &OpenNode<'tree>,
        symbol_name: &str,
        symbol_kind: SymbolKind,
        is_exported: bool,
    ) {
        if symbol_name.is_empty() {
            return;
        }

        // name the innermost type around the declaration
        let symbol_line = self.to_declaration_line(open_node.node);
        let container_name = self.outer_types.last().map(|outer_name| {
            let own_name = outer_name.rsplit('.').next().unwrap_or(outer_name);
            SharedText::from(own_name)
        });
        self.symbols.push(SourceSymbol {
            name: SharedText::from(symbol_name),
            kind: symbol_kind,
            container: container_name,
            start_line: to_start_line(open_node.start_line, symbol_line),
            line: to_line_number(symbol_line),
            end_line: to_line_number(to_end_line(open_node.node)),
            exported: is_exported,
        });
    }

    /// Returns the line where a declaration starts after its attributes.
    fn to_declaration_line(&self, declaration_node: Node<'tree>) -> usize {
        let mut node_cursor = declaration_node.walk();
        for child_node in declaration_node.children(&mut node_cursor) {
            if to_swift_kind(child_node) != SwiftKind::Modifiers {
                return to_line(child_node);
            }

            // take the first word after the attributes
            let mut word_cursor = child_node.walk();
            let first_word = child_node
                .children(&mut word_cursor)
                .find(|word_node| to_swift_kind(*word_node) != SwiftKind::Attribute);

            // a line with nothing but attributes has no such word
            if let Some(first_word) = first_word {
                return to_line(first_word);
            }
        }
        to_line(declaration_node)
    }
}

/// Lists the children of the node that a cursor stands on, each with the number of its field.
pub(super) fn list_children_with_fields<'tree>(
    node_cursor: &mut tree_sitter::TreeCursor<'tree>,
) -> Vec<(Node<'tree>, u16)> {
    let mut children = Vec::new();

    // go to each child in turn, and back to the node at the end
    let mut has_child = node_cursor.goto_first_child();
    while has_child {
        children.push((node_cursor.node(), node_cursor.field_id().map_or(0, u16::from)));
        has_child = node_cursor.goto_next_sibling();
    }
    node_cursor.goto_parent();
    children
}

/// Returns a name without the backticks that let it be a word of the language, as in `` `default` ``.
pub(super) fn without_backticks(name_text: &str) -> &str {
    name_text.trim_matches('`')
}

/// Says whether a module declares an attribute, as SwiftUI declares `@State`. The attributes of the language, such as
/// `@available`, start in lower case.
pub(super) fn is_declared_attribute(attribute_text: &str) -> bool {
    let attribute_name = attribute_text.trim_start_matches(['@', ' ']);
    attribute_name.starts_with(char::is_uppercase)
}
