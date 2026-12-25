//! Finds the tags of a component's template that stand for an import.

use std::collections::HashSet;
use std::sync::LazyLock;

use crate::component_syntax::component_script::{ComponentFramework, ComponentScript};
use crate::package_call_sites::imported_calls::ScriptSyntax;
use crate::script_syntax::script_imports::{ImportedExport, ImportedName};

/// Holds the elements of HTML and SVG. Vue never takes one of them for a component.
static NATIVE_ELEMENTS: LazyLock<HashSet<&str>> = LazyLock::new(|| {
    let html_and_svg_elements = concat!(
        "a abbr address animate animateMotion animateTransform area article aside audio b base bdi bdo ",
        "blockquote body br button canvas caption circle cite clipPath code col colgroup color-profile data ",
        "datalist dd defs del desc details dfn dialog discard div dl dt ellipse em embed feBlend feColorMatrix ",
        "feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight ",
        "feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode ",
        "feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence fieldset ",
        "figcaption figure filter footer foreignObject form g h1 h2 h3 h4 h5 h6 hatch hatchpath head header ",
        "hgroup hr html i iframe image img input ins kbd label legend li line linearGradient link main map mark ",
        "marker mask menu mesh meshgradient meshpatch meshrow meta metadata meter mpath nav noscript object ol ",
        "optgroup option output p param path pattern picture polygon polyline pre progress q radialGradient rect ",
        "rp rt ruby s samp script section select set small solidcolor source span stop strong style sub summary ",
        "sup svg switch symbol table tbody td template text textPath textarea tfoot th thead time title tr track ",
        "tspan u ul unknown use var video view wbr",
    );
    html_and_svg_elements.split_whitespace().collect()
});

/// Holds one tag that stands for an import.
#[derive(Debug)]
pub struct ImportedTag<'syntax> {
    /// Says what the tag's name stands for.
    pub imported_name: &'syntax ImportedName,
    /// Holds the local name of the import.
    pub symbol_name: &'syntax str,
    /// Holds the name behind a dot, as `Content` in `<Dialog.Content>`.
    pub member_name: Option<&'syntax str>,
    /// Holds the line of the tag's name.
    pub line: usize,
}

impl ImportedTag<'_> {
    /// Returns the name that the import's own file or package gives the component.
    pub fn to_component_name(&self) -> &str {
        match (self.member_name, &self.imported_name.export) {
            (Some(member_name), _) => member_name,
            (None, ImportedExport::Named(export_name)) if export_name != "default" => export_name,
            (None, _) => self.symbol_name,
        }
    }
}

/// Lists the tags that stand for an import, in the template's order.
pub fn list_imported_tags<'syntax>(
    script_syntax: &'syntax ScriptSyntax<'_, '_>,
    component_script: &'syntax ComponentScript,
) -> Vec<ImportedTag<'syntax>> {
    let source = script_syntax.source_text.as_bytes();
    let mut imported_tags = Vec::new();
    let mut line = 1;
    let mut counted_offset = 0;

    for template_tag in &component_script.template_tags {
        // count the lines up to the tag. the tags stand in the template's order
        let lines_before = source.get(counted_offset..template_tag.offset).unwrap_or_default();
        line += lines_before.iter().filter(|byte| **byte == b'\n').count();
        counted_offset = counted_offset.max(template_tag.offset);

        // look the name up in the module's scope. an inner scope of the template declares no component
        let (written_name, member_name) = split_member(&template_tag.name);
        let imported_name = list_local_names(written_name, component_script.framework)
            .into_iter()
            .find_map(|local_name| find_import(script_syntax, &local_name));
        if let Some((symbol_name, imported_name)) = imported_name {
            imported_tags.push(ImportedTag {
                imported_name,
                symbol_name,
                member_name,
                line,
            });
        }
    }
    imported_tags
}

/// Splits `Dialog.Content` into the import and the member.
fn split_member(tag_name: &str) -> (&str, Option<&str>) {
    match tag_name.split_once('.') {
        Some((object_name, member_name)) => (object_name, Some(member_name)),
        None => (tag_name, None),
    }
}

/// Finds the import that a name of the module's scope stands for.
fn find_import<'syntax>(
    script_syntax: &'syntax ScriptSyntax<'_, '_>,
    local_name: &str,
) -> Option<(&'syntax str, &'syntax ImportedName)> {
    let (symbol_name, binding) = script_syntax.scopes.find_module_name(local_name)?;
    let (_, imported_name) = script_syntax.imports.to_import(binding)?;
    Some((symbol_name, imported_name))
}

/// Lists the names that a script can give the component of a tag.
pub(super) fn list_local_names(tag_name: &str, framework: ComponentFramework) -> Vec<String> {
    match framework {
        // Svelte takes a lowercase name for an element
        ComponentFramework::Svelte => {
            let is_component = tag_name.starts_with(|letter: char| letter.is_uppercase());
            is_component.then(|| tag_name.to_owned()).into_iter().collect()
        }
        // Vue finds `order-row` as `orderRow` and as `OrderRow` too
        ComponentFramework::Vue if NATIVE_ELEMENTS.contains(tag_name) => Vec::new(),
        ComponentFramework::Vue => {
            let camel_name = to_camel_name(tag_name);
            let pascal_name = to_pascal_name(tag_name);
            vec![tag_name.to_owned(), camel_name, pascal_name]
        }
    }
}

/// Writes `order-row` as `orderRow`.
pub(super) fn to_camel_name(written_name: &str) -> String {
    let mut words = written_name.split('-');
    let first_word = words.next().unwrap_or_default();
    std::iter::once(first_word.to_owned())
        .chain(words.map(to_capitalized))
        .collect()
}

/// Writes `order-row` and `orderRow` as `OrderRow`.
fn to_pascal_name(written_name: &str) -> String {
    written_name.split('-').map(to_capitalized).collect()
}

/// Writes a word with a capital letter at its start.
fn to_capitalized(word: &str) -> String {
    let mut letters = word.chars();
    let first_letter = letters.next().map(|letter| letter.to_uppercase().to_string());
    first_letter.unwrap_or_default() + letters.as_str()
}

/// Names a component after its file, so that `order-row.vue` declares `OrderRow`.
pub fn to_component_name(file_stem: &str) -> String {
    let words = file_stem.split(|letter: char| !letter.is_alphanumeric());
    words.filter(|word| !word.is_empty()).map(to_capitalized).collect()
}
