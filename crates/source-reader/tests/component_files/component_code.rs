//! Reads the code that a component stands for.

use source_reader::component_syntax::component_script::{ComponentFramework, ComponentScript};

/// Reads a component, checks that no line and no offset moved and returns its code with single spaces.
pub fn to_compact_code(source_text: &str, framework: ComponentFramework) -> String {
    let component_script = ComponentScript::read(source_text, framework);
    assert_eq!(component_script.code.len(), source_text.len(), "{source_text}");
    assert_eq!(
        component_script.code.lines().count(),
        source_text.lines().count(),
        "{source_text}"
    );

    component_script.code.split_whitespace().collect::<Vec<_>>().join(" ")
}
