//! Reads the types of C# files that a page names. A Razor file names its model, its base class and its services. A XAML
//! window and a WebForms page name their own class. The rest of a page stays text.

use regex::Regex;

use crate::csharp_syntax::async_names::parse_csharp;
use crate::csharp_syntax::csharp_reader::{CSharpReaderInput, read_csharp};
use crate::language::PageLanguage;
use crate::rules::RuleError;
use crate::syntax_tree::to_tree;
use crate::text_rules::text_patterns::TextPatterns;
use crate::typed_languages::facts::FactId;

/// Limits the types that one page names. A public page names nine at most.
const MAXIMUM_PAGE_TYPES: usize = 64;

/// Limits the text of one named type.
const MAXIMUM_TYPE_BYTES: usize = 512;

/// Finds the types that each kind of page names. One group of each pattern holds the type.
pub struct PageTypes {
    /// Finds the model, the base class and the services of a Razor file.
    razor_type: Regex,
    /// Finds the class of a XAML window.
    window_class: Regex,
    /// Finds the class of a WebForms page.
    web_forms_class: Regex,
}

impl PageTypes {
    /// Picks the patterns.
    pub fn load(text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        Ok(Self {
            razor_type: text_patterns.get("razorType")?,
            window_class: text_patterns.get("windowClass")?,
            web_forms_class: text_patterns.get("webFormsClass")?,
        })
    }

    /// Lists the names of the types that a page names, as a C# file with the same types lists them.
    pub(crate) fn list_names(
        &self,
        page_language: PageLanguage,
        source_text: &str,
        reader_input: CSharpReaderInput<'_>,
    ) -> Box<[FactId]> {
        let type_pattern = match page_language {
            PageLanguage::Razor => &self.razor_type,
            PageLanguage::Xaml => &self.window_class,
            PageLanguage::WebForms => &self.web_forms_class,
        };

        // write each type as the type of a field, so that the parser of C# reads it
        let mut field_text = String::new();
        for type_captures in type_pattern.captures_iter(source_text).take(MAXIMUM_PAGE_TYPES) {
            let named_type = type_captures.iter().skip(1).flatten().next();
            if let Some(named_type) = named_type.filter(|named_type| named_type.len() <= MAXIMUM_TYPE_BYTES) {
                field_text.push_str(named_type.as_str());
                field_text.push_str(" _;\n");
            }
        }

        // most pages name no type
        if field_text.is_empty() {
            return Box::default();
        }

        // a text that no parser reads names no type
        let class_text = format!("class _ {{\n{field_text}}}\n");
        let Ok(syntax_root) = parse_csharp(&class_text) else {
            return Box::default();
        };
        let page_facts = read_csharp(to_tree(&syntax_root).root_node(), &class_text, reader_input).file_facts;
        page_facts.type_uses.iter().map(|type_use| type_use.name).collect()
    }
}
