//! Read CocoaPods declarations with the Ruby grammar, without running project code.

use super::literal_values::to_literal_text;
use crate::language::SyntaxLanguage;
use crate::read_result::PackageManifest;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{
    PARSE_TIME_LIMIT, SyntaxWalk, WalkStep, list_syntax_children, parse_source, to_line, to_text, to_tree,
};
use serde::Serialize;
use tree_sitter::Node;

/// Preserve a literal pod name and its declared constraints.
#[derive(Debug, Serialize)]
pub struct PodDeclaration {
    /// Include the subspec, when present.
    name: String,
    /// Require every declared constraint to match the installed version.
    requirements: Vec<String>,
    /// Locate the declaration in the Podfile.
    line: usize,
}

/// Exclude computed expressions, keyword options and overrides.
fn literal_arguments(call: Node<'_>, source: &str) -> Option<Vec<String>> {
    let arguments = to_field(call, RUBY_FIELDS.arguments)?;
    list_syntax_children(arguments)
        .into_iter()
        .map(|value| {
            // Reject options and computed values before unquoting.
            if to_ruby_kind(value) != RubyKind::Text {
                return None;
            }
            to_literal_text(value, source, None)
        })
        .collect()
}

/// Accept only the default public index and its official Git mirror.
fn public_source(arguments: Option<&[String]>) -> bool {
    matches!(arguments, Some([url]) if matches!(url.trim_end_matches('/'),
        "https://cdn.cocoapods.org" | "https://github.com/CocoaPods/Specs.git" | "https://github.com/CocoaPods/Specs"))
}

/// Read the Podfile DSL on the implicit or explicit current object.
pub(crate) fn read_podfile(path: &str, source: &str) -> Option<PackageManifest> {
    let syntax = parse_source(source, SyntaxLanguage::Ruby, PARSE_TIME_LIMIT).ok()?;
    let root = to_tree(&syntax).root_node();
    if root.has_error() {
        return None;
    }
    // Keep other declarations when a single dependency is computed or local.
    let mut pods = Vec::new();
    let mut is_incomplete = false;
    for step in SyntaxWalk::new(root) {
        let WalkStep::Enter(call) = step else {
            continue;
        };
        // Treat self.source like source and leave other objects' methods alone.
        if to_ruby_kind(call) != RubyKind::Call
            || to_field(call, RUBY_FIELDS.receiver).is_some_and(|receiver| to_text(receiver, source) != "self")
        {
            continue;
        }
        // Treat a custom index anywhere in the file as an uncertain source for all pods.
        let Some(method) = to_field(call, RUBY_FIELDS.method) else {
            continue;
        };
        match to_text(method, source) {
            "source" if !public_source(literal_arguments(call, source).as_deref()) => return None,
            "pod" => {
                let Some(mut arguments) = literal_arguments(call, source).filter(|args| !args.is_empty()) else {
                    is_incomplete = true;
                    continue;
                };
                // Keep the rest of the positional arguments as version constraints.
                pods.push(PodDeclaration {
                    name: arguments.remove(0),
                    requirements: arguments,
                    line: to_line(call),
                });
            }
            _ => {}
        }
    }
    Some(PackageManifest::Podfile {
        path: path.to_owned(),
        pods,
        is_incomplete,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_literal_public_pods() {
        let source = r#"source "https://cdn.cocoapods.org/"
# pod 'Comment'
target 'App' do
  self.pod('Library/Core', # version policy
      '~> 0.1', '< 0.6')
  pod "Dynamic#{name}"
  pod 'Local', :path => '../Local'
end"#;
        let Some(PackageManifest::Podfile {
            pods, is_incomplete, ..
        }) = read_podfile("Podfile", source)
        else {
            panic!("missing declarations")
        };
        // Verify the multiline call and its source location.
        assert!(is_incomplete);
        assert_eq!(pods.len(), 1);
        assert_eq!(pods[0].name, "Library/Core");
        assert_eq!(pods[0].line, 4);
        assert_eq!(pods[0].requirements, ["~> 0.1", "< 0.6"]);
        assert!(read_podfile("Podfile", "pod 'Private'\nsource private_repo").is_none());
        // Reject private indexes even when the pod has an exact version and no lock.
        for receiver in ["", "self."] {
            let private = format!("{receiver}source 'https://private.example/specs'\npod 'Library', '5.0.0'");
            assert!(read_podfile("Podfile", &private).is_none());
        }
    }
}
