//! Takes the Ruby code out of a template, so that the walk of a Ruby file reads it. The code stays at its lines, and
//! blocks that open in one place and close in another fit together.

mod erb_code;
mod haml_code;
mod indented_code;
mod slim_code;

/// Holds the Ruby code of a template.
#[derive(Debug, Default)]
pub struct TemplateCode {
    /// Holds the code at its lines.
    pub code_text: String,
    /// Lists the values that the template prints, in the order of the code.
    pub printed_values: Vec<PrintedValue>,
}

/// Marks the code of a value that a template prints.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PrintedValue {
    /// Marks the byte of the code where the value starts.
    pub byte_offset: usize,
    /// Says whether the template asks for the value as it is, as `<%== total %>` does.
    pub is_raw: bool,
}

/// Returns the code of a template, or nothing for any other language.
pub fn read_template_code(language_name: &str, source_text: &str) -> Option<TemplateCode> {
    match language_name {
        "erb" => Some(erb_code::read_erb_code(source_text)),
        "haml" => Some(haml_code::read_haml_code(source_text)),
        "slim" => Some(slim_code::read_slim_code(source_text)),
        _ => None,
    }
}

impl TemplateCode {
    /// Marks that the code after this place prints its value.
    fn mark_printed_value(&mut self, is_raw: bool) {
        self.printed_values.push(PrintedValue {
            byte_offset: self.code_text.len(),
            is_raw,
        });
    }

    /// Lists the code of each line that has any, with its line number, and marks each printed value.
    #[cfg(test)]
    fn describe_code(&self) -> Vec<String> {
        // insert the last mark first, so that the place of each earlier value stays the same
        let mut marked_text = self.code_text.clone();
        for printed_value in self.printed_values.iter().rev() {
            let print_mark = if printed_value.is_raw {
                "<raw>"
            } else {
                "<print>"
            };

            // write the mark in front of the value
            marked_text.insert_str(printed_value.byte_offset, print_mark);
        }

        // write one space for each group of spaces
        let mut code_lines = Vec::new();
        for (line_index, line_text) in marked_text.lines().enumerate() {
            let line_words: Vec<&str> = line_text.split_whitespace().collect();

            // leave out a line with no code
            if !line_words.is_empty() {
                code_lines.push(format!("{} {}", line_index + 1, line_words.join(" ")));
            }
        }
        code_lines
    }
}

#[cfg(test)]
mod tests;
