//! Prepares methods such as `def event = raise NotImplementedError, "…"` for the grammar. The grammar can't read a call
//! there that has several arguments and no parentheses. At such a call the grammar can lose the class around the
//! method.

use std::ops::Range;

use super::ruby_text::is_name_letter;

/// Starts a method.
const METHOD_START: &str = "def ";

/// Limits the bytes that the search reads for one method, because a file can start thousands of them.
const MAXIMUM_READ_LENGTH: usize = 1024;

/// Lists the words that start a statement and no call.
const STATEMENT_WORDS: [&str; 10] = [
    "begin", "case", "class", "def", "for", "if", "module", "unless", "until", "while",
];

/// Lists the words that end the arguments of a call.
const ENDING_WORDS: [&str; 8] = ["and", "do", "if", "or", "rescue", "unless", "until", "while"];

/// Holds a call without parentheses that is the whole body of a method.
#[derive(Clone, Copy, Debug)]
struct BareCall {
    /// Marks the first letter of the called name. A blank stands before it.
    called_name_offset: usize,
    /// Marks the blank after the called name.
    blank_offset: usize,
    /// Marks the end of the last argument.
    end_offset: usize,
}

/// Holds where a piece of code ends.
#[derive(Clone, Copy, Debug)]
struct CodeEnd {
    /// Marks the end of the last sign or word.
    end_offset: usize,
    /// Says whether a comma stands outside every bracket.
    has_comma: bool,
}

/// Lists each call that needs parentheses with its new text, in the order of the file. The new text is as long as the
/// old one and has the same lines, because the parentheses take the place of the blanks around the called name.
pub(super) fn list_wrapped_calls(source_text: &str) -> Vec<(Range<usize>, String)> {
    let mut wrapped_calls: Vec<(Range<usize>, String)> = Vec::new();
    for (method_offset, method_start) in source_text.match_indices(METHOD_START) {
        // leave out a longer word and a method inside the call before it
        let is_whole_word = !source_text[..method_offset].ends_with(is_name_letter);
        let is_in_last_call = wrapped_calls
            .last()
            .is_some_and(|(call_range, _)| method_offset < call_range.end);
        if !is_whole_word || is_in_last_call {
            continue;
        }

        // put parentheses around the arguments in place of the blanks around the called name
        if let Some(bare_call) = find_bare_call(source_text, method_offset + method_start.len()) {
            let called_name = &source_text[bare_call.called_name_offset..bare_call.blank_offset];

            // keep the length of the text, so that every line and every offset stays
            let argument_text = &source_text[bare_call.blank_offset + 1..bare_call.end_offset];
            let call_range = bare_call.called_name_offset - 1..bare_call.end_offset;
            wrapped_calls.push((call_range, format!("{called_name}({argument_text})")));
        }
    }
    wrapped_calls
}

/// Finds the call that is the body of a one-line method, from the offset of the method's name.
fn find_bare_call(source_text: &str, method_name_offset: usize) -> Option<BareCall> {
    let source_bytes = source_text.as_bytes();
    let mut sign_offset = skip_bytes(source_bytes, method_name_offset, is_method_byte);
    if source_bytes.get(sign_offset) == Some(&b'(') {
        sign_offset = find_code_end(source_text, sign_offset + 1, Some(b')'))?.end_offset;
    }

    // expect a sign that stands apart from the name, because `def total=(value)` sets an attribute
    let name_end_offset = sign_offset;
    sign_offset = skip_bytes(source_bytes, sign_offset, |source_byte| source_byte == b' ');
    let is_one_line_method = source_bytes.get(sign_offset) == Some(&b'=')
        && (sign_offset > name_end_offset || source_bytes[sign_offset - 1] == b')');

    // the called name starts after the sign
    let name_offset = skip_bytes(source_bytes, sign_offset + 1, |source_byte| {
        source_byte.is_ascii_whitespace()
    });
    if !is_one_line_method || name_offset == sign_offset + 1 {
        return None;
    }

    // read the called name up to the blank after it
    let blank_offset = skip_bytes(source_bytes, name_offset, |source_byte| {
        is_method_byte(source_byte) || source_byte == b':'
    });
    let called_name = &source_text[name_offset..blank_offset];

    // leave out a word of the language and a name without an argument
    let is_call = called_name.starts_with(|first_letter: char| first_letter.is_alphabetic() || first_letter == '_')
        && !STATEMENT_WORDS.contains(&called_name)
        && source_bytes.get(blank_offset) == Some(&b' ');
    if !is_call || !starts_argument(source_text[blank_offset + 1..].trim_start_matches(' ')) {
        return None;
    }

    // leave out a call with one argument, which the grammar knows, and one whose last argument is missing
    let argument_end = find_code_end(source_text, blank_offset + 1, None)?;
    let has_several_arguments = argument_end.has_comma && source_bytes[argument_end.end_offset - 1] != b',';
    has_several_arguments.then_some(BareCall {
        called_name_offset: name_offset,
        blank_offset,
        end_offset: argument_end.end_offset,
    })
}

/// Says whether a text starts with an argument and not with an operator or a word that ends the call.
fn starts_argument(argument_text: &str) -> bool {
    let first_word = argument_text
        .split(|argument_letter| !is_name_letter(argument_letter))
        .next();
    let mut first_letters = argument_text.chars();
    match first_letters.next() {
        Some('_' | '"' | '\'' | '@' | '$') => true,
        Some(first_letter) if first_letter.is_alphanumeric() => {
            !first_word.is_some_and(|first_word| ENDING_WORDS.contains(&first_word))
        }

        // tell `*names`, `&block` and `:name` from a product, a mask and the second side of a choice
        Some('*' | '&' | ':') => first_letters
            .next()
            .is_some_and(|second_letter| !second_letter.is_whitespace()),
        _ => false,
    }
}

/// Finds the end of a statement, or of the brackets around the code if their closing sign is known. Finds nothing if a
/// text or a bracket stays open for too long.
fn find_code_end(source_text: &str, start_offset: usize, closing_sign: Option<u8>) -> Option<CodeEnd> {
    let last_offset = source_text.len().min(start_offset + MAXIMUM_READ_LENGTH);
    let read_bytes = &source_text.as_bytes()[..last_offset];
    let mut open_signs: Vec<u8> = closing_sign.into_iter().collect();
    let mut code_end = CodeEnd {
        end_offset: start_offset,
        has_comma: false,
    };

    // read one sign after another
    let mut read_offset = start_offset;
    while let Some(read_byte) = read_bytes.get(read_offset).copied() {
        let open_sign = open_signs.last().copied();
        let follows_blank = read_bytes[read_offset - 1].is_ascii_whitespace();
        match read_byte {
            // read a text up to its end or to the code in it
            _ if open_sign == Some(read_byte) => {
                open_signs.pop();
            }
            b'\\' => read_offset += 1,
            _ if matches!(open_sign, Some(b'"' | b'\'' | b'`')) => {
                if read_byte == b'#' && open_sign != Some(b'\'') && read_bytes.get(read_offset + 1) == Some(&b'{') {
                    open_signs.push(b'}');
                    read_offset += 1;
                }
            }

            // open a text or a bracket
            b'"' | b'\'' | b'`' => open_signs.push(read_byte),
            b'(' => open_signs.push(b')'),
            b'[' => open_signs.push(b']'),
            b'{' => open_signs.push(b'}'),

            // stop at the end of the code around the statement, at the end of the line and at a word that ends a call. a
            // comma goes on in the next line
            b')' | b']' | b'}' => return open_sign.is_none().then_some(code_end),
            b'\n' if open_sign.is_none() && read_bytes[code_end.end_offset - 1] != b',' => return Some(code_end),
            _ if open_sign.is_none() && follows_blank && starts_ending_word(&source_text[read_offset..]) => {
                return Some(code_end);
            }

            // pass over a comment
            b'#' if follows_blank => {
                read_offset = skip_bytes(read_bytes, read_offset, |read_byte| read_byte != b'\n');
                continue;
            }
            b',' if open_sign.is_none() => code_end.has_comma = true,
            _ => {}
        }

        // move the end past the sign. a `\` can be the last sign of the file
        read_offset += 1;
        if !read_byte.is_ascii_whitespace() {
            code_end.end_offset = read_offset.min(last_offset);
        }
        if closing_sign.is_some() && open_signs.is_empty() {
            return Some(code_end);
        }
    }

    // take the end of the file for the end of a statement
    (open_signs.is_empty() && last_offset == source_text.len()).then_some(code_end)
}

/// Says whether a text starts with a word that ends the arguments of a call. `if:` is the name of an argument.
fn starts_ending_word(source_text: &str) -> bool {
    ENDING_WORDS.iter().any(|ending_word| {
        source_text.strip_prefix(ending_word).is_some_and(|later_text| {
            !later_text.starts_with(|next_letter| is_name_letter(next_letter) || ":?!".contains(next_letter))
        })
    })
}

/// Returns the offset after the bytes that fit.
fn skip_bytes(source_bytes: &[u8], start_offset: usize, is_skipped: impl Fn(u8) -> bool) -> usize {
    let later_bytes = source_bytes.get(start_offset..).unwrap_or_default();
    start_offset
        + later_bytes
            .iter()
            .take_while(|later_byte| is_skipped(**later_byte))
            .count()
}

/// Says whether a byte can stand in the name of a method and of the object before it. Every byte of a letter outside
/// the English alphabet can.
fn is_method_byte(source_byte: u8) -> bool {
    source_byte.is_ascii_alphanumeric() || matches!(source_byte, b'_' | b'?' | b'!' | b'.') || !source_byte.is_ascii()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Returns a text with its wrapped calls.
    fn wrap_calls(source_text: &str) -> String {
        let mut wrapped_text = source_text.to_owned();
        for (call_range, call_text) in list_wrapped_calls(source_text) {
            wrapped_text.replace_range(call_range, &call_text);
        }
        wrapped_text
    }

    #[test]
    fn puts_parentheses_around_several_arguments() {
        for (source_text, wrapped_text) in [
            (
                "def event = raise NotImplementedError, \"a, b\"\nend\n",
                "def event =raise(NotImplementedError, \"a, b\")\nend\n",
            ),
            (
                "  private def self.kinds(from, to: [1, 2]) = raise Fault, \"#{self} #{names(\"a\", \")\")}\" # later, on\n",
                "  private def self.kinds(from, to: [1, 2]) =raise(Fault, \"#{self} #{names(\"a\", \")\")}\") # later, on\n",
            ),
            (
                "def show?(\n  day\n)= assert_equal EXPECTED, text(**), if: :known?\r\n",
                "def show?(\n  day\n)=assert_equal(EXPECTED, text(**), if: :known?)\r\n",
            ),
            (
                "def page =\n  Page.render :index,\n    rentals: 'it\\'s' if ready?\n",
                "def page =\n Page.render(:index,\n    rentals: 'it\\'s') if ready?\n",
            ),
            ("def größe = max *werte, 5", "def größe =max(*werte, 5)"),
            ("def a = b c, d\\", "def a =b(c, d\\)"),
        ] {
            assert_eq!(wrap_calls(source_text), wrapped_text);
            assert_eq!(source_text.len(), wrapped_text.len(), "{source_text}");
        }
    }

    #[test]
    fn leaves_every_other_method_alone() {
        for source_text in [
            "def event = raise NotImplementedError\n",
            "def event = raise(NotImplementedError, \"text\")\n",
            "def visit_step = visit step_path(type, step: 1)\n",
            "def total(rate = tax 1, 2)\n  rate\nend\n",
            "def rates = days.map { |day, rate| [day, rate] }\n",
            "def late? = due_on ? [1, 2] : [3, 4]\n",
            "def sorts = default_sorts << Sort.new(type), other\n",
            "def rate = if weekend? then 2 else tax 1, 2 end\n",
            "def rate = known if store 1, 2\n",
            "def rate=(value, other)\n  store value, other\nend\n",
            "def ==(other) = compare self, other\n",
            "undef total = raise Fault, 1\n",
            "def open = raise Fault, \"text\n",
            "def open = raise Fault, (1\n",
            "def",
            "def ",
            "def a",
            "def a =",
            "def a = b ",
        ] {
            assert_eq!(wrap_calls(source_text), source_text);
        }
    }

    #[test]
    fn reads_a_limited_part_for_each_method() {
        for repeated_text in ["def a(", "def a = b c(", "def a( # ", "def a = b c, # "] {
            let long_text = repeated_text.repeat(50_000);
            assert!(list_wrapped_calls(&long_text).is_empty(), "{repeated_text}");
        }
    }
}
