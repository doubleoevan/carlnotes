//! Reads the loops of a Blade or a Twig template and what the code inside them reads from the template's variables.
//!
//! A template has no grammar here. The reader finds each loop, each variable and the members after it, and writes them
//! down as the values of a PHP file. The link gives the variables their types from the code that renders the template.

// the two template languages differ in their marks
mod blade;
mod twig;

use std::collections::HashMap;

use crate::php_syntax::fact_builder::FactBuilder;
use crate::php_syntax::facts::{ContextKind, EMPTY_LIST, FactId, NO_FACT, PhpExpression};
use crate::read_result::to_line_number;

/// Limits the bytes of one piece of code: the head of a loop, a tag of Twig or the members after a variable.
const MAXIMUM_CODE_BYTES: usize = 1024;

/// Holds a loop that the template is inside of.
struct OpenLoop<'source> {
    /// Lists the variables that the loop sets.
    variable_names: Vec<&'source str>,
    /// Marks the context around the loop.
    outer_context: FactId,
    /// Says whether the repeated code has ended before the loop's own end, as at Blade's `@empty`.
    is_code_ended: bool,
    /// Counts the open conditions inside the loop. Twig's `else` belongs to the last one.
    condition_count: usize,
}

/// Holds a member that the code reads or calls after a value.
struct TemplateMember<'source> {
    /// Names the member.
    name: &'source str,
    /// Holds the place of the name.
    name_start: usize,
    /// Says whether the code calls the member.
    is_call: bool,
    /// Holds the place after the member and its arguments.
    member_end: usize,
}

/// Reads one template.
struct TemplateReader<'source> {
    /// Holds the template's text.
    source_text: &'source str,
    /// Lists the marks between a value and its member.
    member_marks: [&'static str; 2],
    /// Writes down what the template reads.
    fact_builder: FactBuilder<'source>,
    /// Lists the loops around the reader's position.
    open_loops: Vec<OpenLoop<'source>>,
    /// Holds the values that the open loops give a variable, with the innermost loop last.
    loop_values: HashMap<&'source str, Vec<FactId>>,
    /// Holds the line of the last found offset.
    last_line: usize,
    /// Holds the last found offset.
    last_offset: usize,
}

/// Says whether a file's language is one of the template languages.
pub fn is_template_language(language_name: &str) -> bool {
    matches!(language_name, "blade" | "twig")
}

/// Reads a template. Returns nothing if no loop of it reads a member of a variable.
pub fn read_template<'source>(language_name: &str, source_text: &'source str) -> Option<FactBuilder<'source>> {
    let is_blade = language_name == "blade";
    let mut template_reader = TemplateReader {
        source_text,
        member_marks: if is_blade {
            ["->", "?->"]
        } else {
            [".", "?."]
        },
        fact_builder: FactBuilder::new(source_text),
        open_loops: Vec::new(),
        loop_values: HashMap::new(),
        last_line: 1,
        last_offset: 0,
    };

    // find the loops and the variables with the marks of the language
    if is_blade {
        template_reader.read_blade();
    } else {
        template_reader.read_twig();
    }
    let has_php_operation = !template_reader.fact_builder.file_facts.operations.is_empty();
    has_php_operation.then_some(template_reader.fact_builder)
}

impl<'source> TemplateReader<'source> {
    /// Returns the line of an offset. The offsets arrive in rising order.
    fn find_line_number(&mut self, text_offset: usize) -> usize {
        let passed_text = self.source_text.as_bytes().get(self.last_offset..text_offset);
        self.last_line += count_lines(passed_text.unwrap_or_default());
        self.last_offset = self.last_offset.max(text_offset);
        self.last_line
    }

    /// Reads a variable with the members after it. Each member that the code of a loop reads is an operation.
    fn read_variable_chain(&mut self, variable_name: &'source str, variable_start: usize) -> FactId {
        let mut chain_line = self.find_line_number(variable_start);
        let mut chain_value = self.read_variable(variable_name);

        // read one member after another
        let chain_start = variable_start + variable_name.len();
        let chain_text = to_limited_code(&self.source_text[chain_start..]);
        let mut chain_offset = 0;
        while let Some(template_member) = self.find_member(chain_text, chain_offset) {
            chain_line += count_lines(&chain_text.as_bytes()[chain_offset..template_member.name_start]);
            let member_name_id = self.fact_builder.intern(template_member.name);
            let member_value = if template_member.is_call {
                PhpExpression::Call {
                    object_value: chain_value,
                    method_name: member_name_id,
                    argument_list: EMPTY_LIST,
                }
            } else {
                PhpExpression::Property {
                    object_value: chain_value,
                    property_name: member_name_id,
                }
            };
            chain_value = self.fact_builder.add_expression(member_value);

            // add the operation of a member inside a loop, because code outside every loop runs once
            if self.fact_builder.current_context != NO_FACT {
                self.fact_builder.add_operation(chain_value, to_line_number(chain_line));
            }
            chain_line += count_lines(&chain_text.as_bytes()[template_member.name_start..template_member.member_end]);
            chain_offset = template_member.member_end;
        }
        chain_value
    }

    /// Returns the value that the innermost loop gives a variable, or the one that the code around the template passes.
    fn read_variable(&mut self, variable_name: &'source str) -> FactId {
        let loop_value = self
            .loop_values
            .get(variable_name)
            .and_then(|open_values| open_values.last());
        if let Some(loop_value) = loop_value {
            return *loop_value;
        }

        // keep the name for the value that the code around the template passes
        let variable_name_id = self.fact_builder.intern(variable_name);
        self.fact_builder
            .share_expression(PhpExpression::PassedVariable(variable_name_id))
    }

    /// Finds the member at a place of the code after a variable.
    fn find_member(&self, chain_text: &'source str, member_start: usize) -> Option<TemplateMember<'source>> {
        let next_text = chain_text[member_start..].trim_start();
        let member_text = self
            .member_marks
            .iter()
            .find_map(|member_mark| next_text.strip_prefix(member_mark))?;

        // read the name, which stands right after the mark
        let member_name = to_leading_name(member_text)?;
        let name_start = chain_text.len() - member_text.len();
        let name_end = name_start + member_name.len();

        // go on after the arguments of a call. a call with no end in sight ends the chain
        let is_call = chain_text[name_end..].starts_with('(');
        let member_end = if is_call {
            find_closing_bracket(chain_text, name_end + 1).map_or(chain_text.len(), |closing_offset| closing_offset + 1)
        } else {
            name_end
        };
        Some(TemplateMember {
            name: member_name,
            name_start,
            is_call,
            member_end,
        })
    }

    /// Opens a loop over a list. The loop hides a passed variable of the same name.
    fn open_loop(&mut self, loop_list: FactId, key_name: Option<&'source str>, item_name: Option<&'source str>) {
        let outer_context = self.fact_builder.current_context;
        self.fact_builder.open_context(ContextKind::ItemLoop, loop_list);

        // give the loop's variables their values
        let mut variable_names = Vec::new();
        for (variable_name, loop_value) in [
            (key_name, PhpExpression::KeyOf(loop_list)),
            (item_name, PhpExpression::ItemOf(loop_list)),
        ] {
            if let Some(variable_name) = variable_name {
                let loop_value = self.fact_builder.add_expression(loop_value);
                self.loop_values.entry(variable_name).or_default().push(loop_value);
                variable_names.push(variable_name);
            }
        }
        self.open_loops.push(OpenLoop {
            variable_names,
            outer_context,
            is_code_ended: false,
            condition_count: 0,
        });
    }

    /// Ends the repeated code of the innermost loop. The code of an empty list can follow before the loop's own end.
    fn end_loop_code(&mut self) {
        let Some(open_loop) = self.open_loops.last_mut().filter(|open_loop| !open_loop.is_code_ended) else {
            return;
        };
        open_loop.is_code_ended = true;

        // go back to the variables of the code around the loop
        self.fact_builder.current_context = open_loop.outer_context;
        for variable_name in &open_loop.variable_names {
            if let Some(open_values) = self.loop_values.get_mut(variable_name) {
                open_values.pop();
            }
        }
    }

    /// Closes the innermost loop.
    fn close_loop(&mut self) {
        self.end_loop_code();
        self.open_loops.pop();
    }
}

/// Counts the line ends in a text.
fn count_lines(text_bytes: &[u8]) -> usize {
    text_bytes.iter().filter(|text_byte| **text_byte == b'\n').count()
}

/// Returns the start of a text up to the limit for one piece of code.
fn to_limited_code(source_text: &str) -> &str {
    &source_text[..source_text.floor_char_boundary(MAXIMUM_CODE_BYTES)]
}

/// Splits the variables of a loop into the one for the key, if the loop sets one, and the one for the item.
fn split_loop_variables<'source>(
    variable_text: &'source str,
    name_separator: &str,
) -> (Option<&'source str>, &'source str) {
    match variable_text.split_once(name_separator) {
        Some((key_text, item_text)) => (Some(key_text), item_text),
        None => (None, variable_text),
    }
}

/// Returns the name that a text starts with.
fn to_leading_name(source_text: &str) -> Option<&str> {
    // read up to the first byte that no name can have
    let name_end = source_text
        .bytes()
        .position(|name_byte| !is_name_byte(name_byte))
        .unwrap_or(source_text.len());

    // check for a letter or an underscore, because a name starts with one
    let has_leading_name = source_text
        .starts_with(|first_character: char| first_character.is_ascii_alphabetic() || first_character == '_');
    has_leading_name.then(|| &source_text[..name_end])
}

/// Says whether a byte can stand in a name.
fn is_name_byte(name_byte: u8) -> bool {
    name_byte.is_ascii_alphanumeric() || name_byte == b'_'
}

/// Finds the bracket that closes the one before a place. A bracket inside a quoted text does not count.
fn find_closing_bracket(source_text: &str, search_start: usize) -> Option<usize> {
    let mut open_brackets = 1_usize;
    let mut text_offset = search_start;
    while let Some(text_byte) = source_text.as_bytes().get(text_offset) {
        match text_byte {
            b'\'' | b'"' => text_offset = find_text_end(source_text, text_offset)?,
            b'(' => open_brackets += 1,
            b')' => open_brackets -= 1,
            _ => {}
        }

        // stop at the bracket that closes the first one
        if open_brackets == 0 {
            return Some(text_offset);
        }
        text_offset += 1;
    }
    None
}

/// Finds the quote that closes a quoted text.
fn find_text_end(source_text: &str, quote_offset: usize) -> Option<usize> {
    let source_bytes = source_text.as_bytes();
    let opening_quote = source_bytes.get(quote_offset)?;
    let mut text_offset = quote_offset + 1;
    while let Some(text_byte) = source_bytes.get(text_offset) {
        if text_byte == opening_quote {
            return Some(text_offset);
        }

        // skip a backslash with the character after it
        text_offset += if *text_byte == b'\\' {
            2
        } else {
            1
        };
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::php_syntax::described_facts::to_described_facts;

    /// Lists the line and the value of each operation in a template.
    fn list_operations(language_name: &str, source_text: &str) -> Vec<String> {
        let fact_builder = read_template(language_name, source_text);
        fact_builder.map_or_else(Vec::new, |fact_builder| {
            to_described_facts(fact_builder).list_operations()
        })
    }

    #[test]
    fn reads_the_loops_of_a_blade_template() {
        let template_text = "{{ $title }} {{ $shop->owner }}
{{-- @foreach ($old as $order) {{ $order->customer }} --}}
@foreach ($orders->sortBy('date') as $number => $order)
    <li>{{ $order->customer->name }} {{ $order?->items()->count() }}</li>
    @forelse ($order->items as $item) {{ $item->product }}
    @empty {{ $order->note }}
    @endforelse
@endforeach
{{ $order->status }}";
        assert_eq!(
            list_operations("blade", template_text),
            [
                "4 item(passed(orders)->sortBy())->customer in foreach",
                "4 item(passed(orders)->sortBy())->customer->name in foreach",
                "4 item(passed(orders)->sortBy())->items() in foreach",
                "4 item(passed(orders)->sortBy())->items()->count() in foreach",
                "5 item(passed(orders)->sortBy())->items in foreach",
                "5 item(item(passed(orders)->sortBy())->items)->product in foreach in foreach",
                "6 item(passed(orders)->sortBy())->note in foreach",
            ]
        );
    }

    #[test]
    fn reads_code_over_several_lines_and_inside_arguments() {
        let template_text = "@foreach (
    $orders as $order
)
{{ $order->items
    ->where('kind', $order->customer->kind)
    ->count() }}
@endforeach";
        assert_eq!(
            list_operations("blade", template_text),
            [
                "4 item(passed(orders))->items in foreach",
                "5 item(passed(orders))->items->where() in foreach",
                "6 item(passed(orders))->items->where()->count() in foreach",
                "5 item(passed(orders))->customer in foreach",
                "5 item(passed(orders))->customer->kind in foreach",
            ]
        );
    }

    #[test]
    fn reads_the_loops_of_a_twig_template() {
        let template_text = "{{ post.title }}
{# {% for post in posts %} {{ post.author }} #}
{%- for number, post in posts|slice(0, 5) -%}
  {{ post.author.name }} {{ 'post.owner'|trans }}
  {% if post.isOpen() %}open{% else %}{{ post.closedBy }}{% endif %}
{% else %}
  {{ shop.owner }}
{% endfor %}
{{ post.comments }}";
        assert_eq!(
            list_operations("twig", template_text),
            [
                "4 item(passed(posts))->author in foreach",
                "4 item(passed(posts))->author->name in foreach",
                "5 item(passed(posts))->isOpen() in foreach",
                "5 item(passed(posts))->closedBy in foreach",
            ]
        );
    }

    #[test]
    fn reads_hostile_templates_in_bounded_time() {
        for (language_name, repeated_text) in [
            ("blade", "@foreach ($a as $b) "),
            ("blade", "$a->b($a->b("),
            ("blade", "{{-- "),
            ("blade", "@foreach ("),
            ("twig", "{% for a in b %}{{ a.b('\\' }} "),
            ("twig", "{{ a\\'"),
            ("twig", "{# "),
        ] {
            // expect a quick read. one whose time grows with the square of the length would take minutes
            let source_text = repeated_text.repeat(200_000 / repeated_text.len());
            let started_at = std::time::Instant::now();
            read_template(language_name, &source_text);
            assert!(started_at.elapsed().as_secs() < 5, "{repeated_text}");
        }
    }
}
