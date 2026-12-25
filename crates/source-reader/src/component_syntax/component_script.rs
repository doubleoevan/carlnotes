//! Holds the script that a component's file stands for.

use std::ops::{Range, RangeInclusive};

use crate::read_result::{SourceSymbol, SymbolKind};
use crate::repository_path::to_file_name;
use crate::shared_text::SharedText;

use crate::component_syntax::imported_tags::to_component_name;
use crate::component_syntax::svelte_component::read_svelte_component;
use crate::component_syntax::vue_component::read_vue_component;
use crate::language::SyntaxLanguage;

/// Names a framework that keeps a component's script, template and style in one file.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum ComponentFramework {
    /// Reads `.vue`.
    #[default]
    Vue,
    /// Reads `.svelte`.
    Svelte,
}

/// Holds a component's code, with the lines and the offsets of the component's file.
#[derive(Debug, Default)]
pub struct ComponentScript {
    /// Names the component's framework.
    pub framework: ComponentFramework,
    /// Holds the script blocks and the template's expressions in their place. Everything else is blank.
    pub code: String,
    /// Holds the value of the script's `lang` attribute, or an empty text.
    pub script_language: String,
    /// Holds where each script block stands.
    pub script_blocks: Vec<Range<usize>>,
    /// Holds Vue setup and Svelte instance blocks that run for each component.
    pub instance_blocks: Vec<Range<usize>>,
    /// Holds the tags that can name a component.
    pub template_tags: Vec<TemplateTag>,
    /// Holds each expression whose value the template writes as HTML.
    pub raw_html_values: Vec<Range<usize>>,
    /// Record raw values shadowed by a Svelte loop in source order.
    pub loop_html_offsets: Vec<usize>,
    /// Holds each other expression of the template.
    pub expressions: Vec<Range<usize>>,
    /// Holds each element that the template repeats for every item of a list.
    pub repeated_elements: Vec<Range<usize>>,
}

/// Holds one tag of a template.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TemplateTag {
    /// Holds the name as written.
    pub name: String,
    /// Holds the offset of the name.
    pub offset: usize,
}

impl ComponentScript {
    /// Reads a component's file.
    pub fn read(source_text: &str, framework: ComponentFramework) -> Self {
        let component_script = match framework {
            ComponentFramework::Vue => read_vue_component(source_text),
            ComponentFramework::Svelte => read_svelte_component(source_text),
        };
        Self {
            framework,
            ..component_script
        }
    }

    /// Adds the component itself to the symbols of its file, and takes the properties out of the file's exports.
    pub fn finish_symbols(&self, path: &str, symbols: &mut Vec<SourceSymbol>) {
        // both lists have the order of the file, so one step through the lines serves every symbol
        let instance_lines = self.list_instance_lines();
        for symbol in symbols.iter_mut() {
            let line = symbol.line as usize;
            let block_index = instance_lines.partition_point(|block_lines| *block_lines.end() < line);
            let block_lines = instance_lines.get(block_index);
            symbol.exported &= !block_lines.is_some_and(|block_lines| block_lines.contains(&line));
        }

        // the component spans its whole file
        let file_stem = to_file_name(path).split('.').next().unwrap_or_default();
        let line_count = self.code.lines().count().max(1);

        // a file that uses the component imports it, so the component is an export
        let component_symbol = SourceSymbol {
            name: SharedText::from(to_component_name(file_stem).as_str()),
            kind: SymbolKind::Class,
            container: None,
            start_line: None,
            line: 1,
            end_line: u32::try_from(line_count).unwrap_or(u32::MAX),
            exported: true,
        };
        symbols.insert(0, component_symbol);
    }

    /// Lists the lines of each block that runs once for each component.
    fn list_instance_lines(&self) -> Vec<RangeInclusive<usize>> {
        let code = self.code.as_bytes();
        let mut line = 1;
        let mut counted_offset = 0;

        // go on from the last offset, so that each line counts once
        let mut to_line = |offset: usize| {
            let passed_code = code.get(counted_offset..offset).unwrap_or_default();
            line += passed_code.iter().filter(|byte| **byte == b'\n').count();
            counted_offset = offset;
            line
        };

        let blocks = self.instance_blocks.iter();
        blocks.map(|block| to_line(block.start)..=to_line(block.end)).collect()
    }

    /// Keep a supported script even when an adjacent block uses a preprocessor.
    pub fn accepts_script(&mut self, language: &str) -> bool {
        match language {
            "ts" | "typescript" | "text/typescript" | "tsx" => language.clone_into(&mut self.script_language),
            "" | "js" | "javascript" | "jsx" | "babel" | "module" | "text/javascript" | "text/babel" => {
                if self.script_language.is_empty() {
                    language.clone_into(&mut self.script_language);
                }
            }
            _ => return false,
        }
        true
    }

    /// Leave the scripts at their source offsets when damaged markup interferes with parsing.
    pub fn scripts_only(&self) -> Option<String> {
        let mut script_code = super::code_in_place::CodeInPlace::new(&self.code);
        for block_range in &self.script_blocks {
            script_code.keep(block_range.clone());
            script_code.write(block_range.end, ";");
        }
        script_code.into_code()
    }

    /// Returns the grammar that reads the code. Text in another language has no grammar.
    pub fn to_syntax_language(&self) -> Option<SyntaxLanguage> {
        match self.script_language.as_str() {
            "" if self.framework == ComponentFramework::Svelte => Some(SyntaxLanguage::TypeScript),
            "ts" | "typescript" | "text/typescript" => Some(SyntaxLanguage::TypeScript),
            "tsx" => Some(SyntaxLanguage::Tsx),
            "" | "js" | "javascript" | "jsx" | "babel" | "module" | "text/javascript" | "text/babel" => {
                Some(SyntaxLanguage::JavaScript)
            }

            _ => None,
        }
    }
}
