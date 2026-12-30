//! Finds the names that a C# file declares without parsing the file: its types with their namespaces, its extension
//! methods and the usings of its whole project. If the files of a read come in parts, each part finds the types of the
//! others through these names. A file that ends the parser cannot end the scan.

mod code_tokens;
mod declaration_head;

#[cfg(test)]
mod tests;

use crate::csharp_syntax::async_names::parse_csharp;
use crate::csharp_syntax::csharp_reader::{CSharpReaderInput, read_csharp};
use crate::csharp_syntax::declaration_scanner::code_tokens::{CodeToken, CodeTokens};
use crate::csharp_syntax::declaration_scanner::declaration_head::{DeclarationHead, HeadKind};
use crate::csharp_syntax::open_namespaces::OpenNamespaces;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::to_tree;
use crate::typed_languages::facts::{
    FactId, FileFacts, FunctionFact, METHOD_PARAMETER_NAME, NO_FACT, TypeFact, WrittenType, to_fact_id,
};

/// Limits the bytes of a using that counts in the whole project. The parser reads these usings.
const MAXIMUM_USING_BYTES: usize = 512;

/// Says what the braces around the position of the scan belong to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ScopeKind {
    /// Holds the declarations of a namespace.
    Namespace,
    /// Holds the members of a type.
    Type,
    /// Holds members that extend a value.
    ExtensionBlock,
}

/// Holds braces around the position of the scan.
#[derive(Debug)]
struct OpenScope {
    /// Says what the braces belong to.
    kind: ScopeKind,
    /// Marks the type around the braces.
    outer_type: FactId,
}

/// Scans one C# file.
struct DeclarationScanner<'source, 'scan> {
    /// Lists the words and the punctuation marks of the file.
    code_tokens: CodeTokens<'source>,
    /// Holds what every C# file of the read shares.
    reader_input: CSharpReaderInput<'scan>,
    /// Lists the names of the settings that count for the whole read.
    setting_names: &'scan [&'scan str],
    /// Lists the types so far.
    types: Vec<TypeFact>,
    /// Lists the extension methods and the extension properties so far.
    extensions: Vec<FunctionFact>,
    /// Holds the text of the usings that count in the whole project.
    global_usings: String,
    /// Holds the namespaces around the position of the scan.
    open_namespaces: OpenNamespaces,
    /// Holds the braces around the position of the scan.
    open_scopes: Vec<OpenScope>,
    /// Marks the type around the position of the scan.
    current_type: FactId,
    /// Holds the declaration at the position of the scan.
    head: DeclarationHead<'source>,
}

/// Lists what a file declares. A type has its name and no member, and an extension method has its name and no type. The
/// names of `setting_names` that the code holds join the names of the read.
pub(crate) fn scan_declarations(
    source_text: &str,
    reader_input: CSharpReaderInput<'_>,
    setting_names: &[&str],
) -> FileFacts {
    let mut declaration_scanner = DeclarationScanner {
        code_tokens: CodeTokens::new(source_text),
        reader_input,
        setting_names,
        types: Vec::new(),
        extensions: Vec::new(),
        global_usings: String::new(),
        open_namespaces: OpenNamespaces::new(source_text),
        open_scopes: Vec::new(),
        current_type: NO_FACT,
        head: DeclarationHead::default(),
    };

    // braces and semicolons end the start of a declaration
    while let Some(code_token) = declaration_scanner.next_token() {
        match code_token.text {
            "{" => declaration_scanner.open_braces(),
            "}" => declaration_scanner.close_braces(),
            ";" if declaration_scanner.head.open_bracket_count == 0 => {
                let declaration_head = std::mem::take(&mut declaration_scanner.head);
                declaration_scanner.add_global_using(&declaration_head);
                declaration_scanner.add_declaration(&declaration_head);
            }
            _ => declaration_scanner.head.read_token(code_token),
        }
    }
    declaration_scanner.finish_scan()
}

impl<'source> DeclarationScanner<'source, '_> {
    /// Returns the next word or punctuation mark. The name of a listed setting joins the names of the read.
    fn next_token(&mut self) -> Option<CodeToken<'source>> {
        let code_token = self.code_tokens.next()?;
        if self.setting_names.contains(&code_token.text) {
            self.reader_input.csharp_names.intern(code_token.text);
        }
        Some(code_token)
    }

    /// Goes into the braces of a namespace, a type or an extension block and over all others.
    fn open_braces(&mut self) {
        if self.head.can_continue_after_braces() {
            self.skip_code();
            return;
        }
        let declaration_head = std::mem::take(&mut self.head);
        let outer_type = self.current_type;
        let declared_type = self.add_declaration(&declaration_head);

        // say what the braces belong to. only a type can hold an extension block
        let scope_kind = match (declaration_head.kind, declared_type) {
            (HeadKind::Namespace, _) => ScopeKind::Namespace,
            (HeadKind::Type, Some(type_index)) => {
                self.current_type = type_index;
                ScopeKind::Type
            }
            (HeadKind::ExtensionBlock, _) if self.is_inside(ScopeKind::Type) => ScopeKind::ExtensionBlock,
            _ => {
                self.skip_code();
                return;
            }
        };
        self.open_scopes.push(OpenScope {
            kind: scope_kind,
            outer_type,
        });
    }

    /// Leaves the braces around the position of the scan.
    fn close_braces(&mut self) {
        self.head = DeclarationHead::default();
        let Some(open_scope) = self.open_scopes.pop() else {
            return;
        };

        // go back to the type or the namespace around the braces
        self.current_type = open_scope.outer_type;
        if open_scope.kind == ScopeKind::Namespace {
            self.open_namespaces.close_namespace();
        }
    }

    /// Goes on after braces that hold no declaration.
    fn skip_code(&mut self) {
        let mut open_bracket_count = 1;
        while open_bracket_count > 0
            && let Some(code_token) = self.next_token()
        {
            match code_token.text {
                "{" => open_bracket_count += 1,
                "}" => open_bracket_count -= 1,
                _ => {}
            }
        }
    }

    /// Says whether the innermost braces are of a kind.
    fn is_inside(&self, scope_kind: ScopeKind) -> bool {
        self.open_scopes
            .last()
            .is_some_and(|open_scope| open_scope.kind == scope_kind)
    }

    /// Keeps what a declaration names. Returns the index of a type.
    fn add_declaration(&mut self, declaration_head: &DeclarationHead<'source>) -> Option<FactId> {
        // a method or a property of an extension block extends the value of the block
        let is_extension = (declaration_head.is_extension_method && self.is_inside(ScopeKind::Type))
            || self.is_inside(ScopeKind::ExtensionBlock);

        // a namespace with no braces holds for the rest of the file
        match declaration_head.kind {
            HeadKind::Namespace => {
                let csharp_names = self.reader_input.csharp_names;
                self.open_namespaces
                    .open_namespace(&declaration_head.namespace_name, |full_name| {
                        csharp_names.intern(full_name)
                    });
            }

            // the scan keeps no type without a name
            HeadKind::Type | HeadKind::Enum | HeadKind::Delegate if !declaration_head.name.is_empty() => {
                return Some(self.add_type(declaration_head));
            }
            HeadKind::Member | HeadKind::Value if is_extension => self.add_extension(declaration_head.name),
            _ => {}
        }
        None
    }

    /// Keeps the text of a using that counts in the whole project.
    fn add_global_using(&mut self, declaration_head: &DeclarationHead<'source>) {
        let using_text = self
            .code_tokens
            .text_since(declaration_head.using_start.unwrap_or_default());

        // leave out a using of one file, and a text that is too long for a using
        if declaration_head.kind == HeadKind::GlobalUsing && using_text.len() <= MAXIMUM_USING_BYTES {
            self.global_usings.push_str(using_text);
            self.global_usings.push('\n');
        }
    }

    /// Adds a type inside the type around it. A type is known by its name and the number of its type parameters.
    fn add_type(&mut self, declaration_head: &DeclarationHead<'source>) -> FactId {
        let type_name = match declaration_head.type_parameter_count {
            0 => declaration_head.name.to_owned(),
            parameter_count => format!("{}`{parameter_count}", declaration_head.name),
        };
        let type_index = to_fact_id(self.types.len());
        self.types.push(TypeFact {
            name: self.reader_input.csharp_names.intern(&type_name),
            container: self.current_type,
            package_name: self.open_namespaces.to_full_name_id(),
            supertypes: Vec::new(),
            annotations: Vec::new(),
            is_private: declaration_head.is_file_local_type,
            is_companion: false,
            is_partial: declaration_head.is_partial,
            is_constrained: false,
        });
        type_index
    }

    /// Adds an extension method or an extension property of the type around the position of the scan. It takes any
    /// number of arguments, because the scan does not read its parameters.
    fn add_extension(&mut self, extension_name: &str) {
        self.extensions.push(FunctionFact {
            name: self.reader_input.csharp_names.intern(extension_name),
            owner: self.current_type,
            extension_receiver: NO_FACT,
            return_type: NO_FACT,
            parameters: Vec::new(),
            annotations: Vec::new(),
            line: 0,
            is_private: false,
            is_suspend: false,
            is_local: false,
            required_count: 0,
            has_variable_arguments: true,
            has_no_code: false,
            is_public: false,
            has_fixed_result: false,
            is_static: false,
            labels: NO_FACT,
        });
    }

    /// Returns what the scan found as the facts of the file.
    fn finish_scan(self) -> FileFacts {
        // the parser reads the usings of the whole project. a file has few of them, and most files have none
        let mut file_facts = if self.global_usings.is_empty() {
            FileFacts::new(SyntaxLanguage::CSharp)
        } else if let Ok(syntax_root) = parse_csharp(&self.global_usings) {
            read_csharp(
                to_tree(&syntax_root).root_node(),
                &self.global_usings,
                self.reader_input,
            )
            .file_facts
        } else {
            FileFacts::new(SyntaxLanguage::CSharp)
        };

        // an extension can extend a value of any type, as far as the scan knows
        let any_type = to_fact_id(file_facts.written_types.len());
        file_facts.written_types.push(WrittenType {
            name: self.reader_input.csharp_names.intern(METHOD_PARAMETER_NAME),
            arguments: Vec::new(),
        });
        file_facts.functions = self.extensions;
        for extension_fact in &mut file_facts.functions {
            extension_fact.extension_receiver = any_type;
        }

        // the facts are packed smaller if they name the namespace of the first type
        file_facts.package_name = self.types.first().map_or(NO_FACT, |type_fact| type_fact.package_name);
        file_facts.types = self.types;
        file_facts.has_declared_names_only = true;
        file_facts
    }
}
