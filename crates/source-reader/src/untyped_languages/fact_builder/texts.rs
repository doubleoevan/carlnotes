//! Gives the texts of a file their values. A text can start a query or a web address, name something such as a
//! class or a path, or hold parts that can change.

use std::borrow::Cow;

use super::FactBuilder;
use crate::rust_syntax::query_text::{is_query_text, is_unlimited_select, to_bare_query};
use crate::syntax_tree::MAXIMUM_VALUE_BYTES;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, Expression, FactId, MAXIMUM_LIST_VALUES, NO_FACT, UNKNOWN_EXPRESSION,
};
use crate::untyped_languages::known_values::HOST_ENDS;
use crate::untyped_languages::name_words::holds_any_word;

/// Limits the bytes of a text that the facts keep. A longer text names nothing.
const MAXIMUM_TEXT_BYTES: usize = 128;

/// Limits the bytes that the texts of a file's queries take. Each step that joins a query keeps the text so far.
const MAXIMUM_QUERY_BYTES: usize = 4 * 1024 * 1024;

/// Lists the marks besides letters and digits that a text can hold if it names a class, a view, a path or a column.
const NAME_TEXT_MARKS: &[u8] = br"_.:@/\,*-{}?#";

/// Lists the starts of a web address.
const ADDRESS_STARTS: [&str; 2] = ["http://", "https://"];

/// Lists the names of the column that holds a table's key. `to_bare_query` writes a quoted name with a `0` before it.
const KEY_COLUMNS: [&str; 2] = ["id", "0id"];

/// Lists the characters that a placeholder in the text of a query starts with.
const PLACEHOLDER_STARTS: [char; 4] = ['?', ':', '$', '%'];

/// Starts a condition for the rows of a query.
const CONDITION_WORD: &str = "where";

/// Replaces a value that can change in the text of a query.
const CHANGING_VALUE: &str = " value ";

/// Replaces a value that can change and that names a limit.
const CHANGING_LIMIT: &str = " limit value ";

/// Limits the values that the search for the start of a text reads.
const MAXIMUM_START_VALUES: usize = 16;

/// Holds one part of a joined text.
#[derive(Clone, Copy)]
pub struct TextPart<'source> {
    /// Marks the part's value.
    pub value: FactId,
    /// Holds the known text or the code of the value.
    pub source_text: &'source str,
    /// Says whether the source text is the text itself.
    pub has_known_text: bool,
}

impl<'source> FactBuilder<'source> {
    /// Returns the value of a known text. The facts leave out the words of a long text and of a text of several words.
    pub fn add_text(&mut self, known_text: impl Into<Cow<'source, str>>) -> FactId {
        let known_text = known_text.into();
        let address_text = strip_address_start(&known_text);
        let has_fixed_host = address_text.is_some_and(|address_text| address_text.contains(HOST_ENDS));
        let is_address = address_text.is_some();

        // keep the text of a query for the parts that follow it. one word such as `update` is no query
        if starts_query(&known_text) && known_text.trim_start().contains(char::is_whitespace) {
            let has_condition = holds_any_word(&known_text, &[CONDITION_WORD]);
            let query_value = self.add_query(CONSTANT_EXPRESSION, known_text.to_string(), has_condition);
            if query_value != CONSTANT_EXPRESSION {
                return query_value;
            }
        }

        // keep the words of a text that can name something
        let text_value = if is_name_text(&known_text) {
            let text_name = self.intern(known_text);
            self.share_expression(Expression::Text(text_name))
        } else {
            CONSTANT_EXPRESSION
        };
        if is_address {
            return self.share_expression(Expression::Address {
                address_text: text_value,
                has_fixed_host,
            });
        }
        text_value
    }

    /// Joins the parts of a text. The first part says whether the text is a query or a web address, and a list with no
    /// part gives the empty text.
    pub fn join_text_parts(&mut self, text_parts: &[TextPart<'_>]) -> FactId {
        let Some((first_part, later_parts)) = text_parts.split_first() else {
            return self.add_text("");
        };
        if later_parts.is_empty() && first_part.has_known_text {
            return first_part.value;
        }

        // join the values of the parts
        let part_values: Vec<FactId> = text_parts
            .iter()
            .map(|text_part| self.to_text_value(text_part.value))
            .collect();
        let joined_value = self.join_values(&part_values);

        // go on with the query or the address that the first part starts
        let first_value = self.find_started_query(first_part.value).unwrap_or(first_part.value);
        match self.file_facts.expression(first_value) {
            Expression::Query { has_condition, .. } => {
                let mut query_text = self.query_texts.get(&first_value).cloned().unwrap_or_default();
                for text_part in later_parts {
                    query_text.push_str(to_query_part(text_part));
                }

                // look for a condition in the later parts, as in `$sql .= " where id = " . $id` and `$sql . $where`
                let mut later_texts = later_parts.iter().map(|text_part| text_part.source_text);
                let has_condition =
                    has_condition || later_texts.any(|source_text| holds_any_word(source_text, &[CONDITION_WORD]));
                self.add_query(joined_value, query_text, has_condition)
            }

            // close the host if the next part starts with a sign that ends one
            Expression::Address {
                address_text,
                has_fixed_host,
            } => {
                let first_text = self.file_facts.expression(address_text);
                let is_host_closed = matches!(first_text, Expression::Text(_) | Expression::Constant)
                    && later_parts.first().is_some_and(|text_part| {
                        text_part.has_known_text && text_part.source_text.starts_with(HOST_ENDS)
                    });
                self.add_expression(Expression::Address {
                    address_text: joined_value,
                    has_fixed_host: has_fixed_host || is_host_closed,
                })
            }
            _ => joined_value,
        }
    }

    /// Finds the query that a text starts with, also if a branch or a call could have changed the text before. A query
    /// with a limit or a condition says more than one without.
    fn find_started_query(&self, first_value: FactId) -> Option<FactId> {
        let mut started_query = None;
        let mut waiting_values = Vec::new();
        let mut next_value = Some(first_value);
        for _ in 0..MAXIMUM_START_VALUES {
            let Some(searched_value) = next_value else {
                break;
            };

            // look further only if this query reads a whole table
            match self.file_facts.expression(searched_value) {
                Expression::Query {
                    is_unlimited_query,
                    has_condition,
                    ..
                } => {
                    started_query = Some(searched_value);
                    if has_condition || !is_unlimited_query {
                        break;
                    }
                }

                // look at each value of a branch, and at the text that a call got
                Expression::Choice(choice_list) => waiting_values.extend(self.file_facts.list_values(choice_list)),
                Expression::ChangedVariable { earlier_value, .. } => waiting_values.push(earlier_value),
                _ => {}
            }
            next_value = waiting_values.pop();
        }
        started_query
    }

    /// Joins the values of a text's parts.
    pub fn join_values(&mut self, part_values: &[FactId]) -> FactId {
        if part_values.iter().all(|part_value| *part_value == CONSTANT_EXPRESSION) {
            return CONSTANT_EXPRESSION;
        }

        // check whether the start of the text is lost. a short text there says that `orders/$id` leads to no other
        // host, and only the link knows what a constant or a call starts the text with
        let is_start_unknown = part_values.first().is_none_or(|part_value| {
            *part_value == self.changing_text
                || matches!(
                    self.file_facts.expression(*part_value),
                    Expression::Unknown | Expression::RequestValue { .. } | Expression::Constant
                )
        });

        // return request data if the start is lost. it says more than another value that can change
        let mut searched_values = part_values.iter().copied();
        let request_part = searched_values.find(|part_value| {
            let part_expression = self.file_facts.expression(*part_value);
            matches!(part_expression, Expression::RequestValue { .. })
        });
        if let Some(request_part) = request_part.filter(|_| is_start_unknown) {
            return request_part;
        }

        // look for a part that says more. `$root . '/includes/header.php'` keeps its parts, because only the folder can
        // change, and so does `$title . $note->body`, because the link knows what a property and a call return
        let is_changing_part = |part_value: &FactId| [UNKNOWN_EXPRESSION, self.changing_text].contains(part_value);
        let is_useful_part = |part_value: &FactId| {
            !is_changing_part(part_value) && !self.file_facts.expression(*part_value).is_written()
        };

        // share one value for any other text with a lost start, because it only says that it can change
        if is_start_unknown
            && part_values.iter().any(is_changing_part)
            && !self.holds_path(part_values)
            && !part_values.iter().any(is_useful_part)
        {
            return self.share_changing_text();
        }

        // leave the parts to the link
        self.add_joined_text(part_values)
    }

    /// Adds a text with its parts. A long text is made of shorter ones, because a search reads the whole list of a
    /// text at once.
    fn add_joined_text(&mut self, part_values: &[FactId]) -> FactId {
        // join each group of parts first
        if part_values.len() > MAXIMUM_LIST_VALUES {
            let part_lists = part_values.chunks(MAXIMUM_LIST_VALUES);
            let inner_texts: Vec<FactId> = part_lists
                .map(|inner_parts| self.add_joined_text(inner_parts))
                .collect();
            return self.add_joined_text(&inner_texts);
        }

        // keep a short text as one list
        let value_list = self.file_facts.add_list(part_values);
        self.add_expression(Expression::Joined(value_list))
    }

    /// Returns the value of a text that keeps nothing but a part that can change.
    fn share_changing_text(&mut self) -> FactId {
        if self.changing_text == NO_FACT {
            self.changing_text = self.add_joined_text(&[UNKNOWN_EXPRESSION]);
        }
        self.changing_text
    }

    /// Says whether a text of the code after the first part names a folder or a file of a path.
    fn holds_path(&self, part_values: &[FactId]) -> bool {
        let mut later_parts = part_values.iter().skip(1);
        later_parts.any(|given_value| match self.file_facts.expression(*given_value) {
            Expression::Text(text_id) => self.name_text(text_id).contains('/'),
            _ => false,
        })
    }

    /// Adds a query. A text past a limit says nothing about the rows.
    fn add_query(&mut self, text_value: FactId, query_text: String, has_condition: bool) -> FactId {
        self.query_bytes += query_text.len();
        if query_text.len() > MAXIMUM_VALUE_BYTES || self.query_bytes > MAXIMUM_QUERY_BYTES {
            return text_value;
        }

        // leave out a text such as `Select a file`, which starts with the same word and reads no table
        let bare_query = to_bare_query(&query_text);
        if !is_query_text(&bare_query) {
            return text_value;
        }
        let query_value = self.add_expression(Expression::Query {
            query_text: text_value,
            is_unlimited_query: is_unlimited_select(&bare_query) && !finds_row_by_key(&bare_query),
            has_condition,
        });
        self.query_texts.insert(query_value, query_text);
        query_value
    }

    /// Returns what a value adds to a text. A query or a web address adds its text, a list adds a fixed word, and any
    /// other value adds itself.
    pub fn to_text_value(&self, given_value: FactId) -> FactId {
        match self.file_facts.expression(given_value) {
            Expression::Query {
                query_text: text_value, ..
            }
            | Expression::Address {
                address_text: text_value,
                ..
            } => text_value,
            Expression::Array(_) => CONSTANT_EXPRESSION,
            _ => given_value,
        }
    }
}

/// Says whether a bare query looks one row up by its key, as `where id = ?` and `where users.id = :id` do.
fn finds_row_by_key(bare_query: &str) -> bool {
    let condition_text = bare_query
        .rsplit_once(" where ")
        .map_or("", |(_, condition_text)| condition_text);
    let is_key_condition = |query_condition: &str| {
        let Some((column_name, compared_value)) = query_condition.split_once('=') else {
            return false;
        };

        // read the column and its value. a quoted value leaves nothing after the equals sign, and the key of another
        // table is no single value
        let own_name = column_name.rsplit('.').next().unwrap_or_default().trim();
        let is_single_value = compared_value.split_whitespace().next().is_none_or(|value_text| {
            value_text == CHANGING_VALUE.trim()
                || value_text.starts_with(|first_character: char| {
                    first_character.is_ascii_digit() || PLACEHOLDER_STARTS.contains(&first_character)
                })
        });

        // take a key column with one value
        KEY_COLUMNS.contains(&own_name) && is_single_value
    };

    // look for a key condition. the condition of an inner query and one of two conditions say nothing about the number
    // of rows
    let has_single_condition = !bare_query.contains("(select") && !condition_text.contains(" or ");
    has_single_condition && condition_text.split(" and ").any(is_key_condition)
}

/// Says whether a text is short and could name something, such as a class, a view or a path.
fn is_name_text(known_text: &str) -> bool {
    let is_name_byte = |text_byte: &u8| text_byte.is_ascii_alphanumeric() || NAME_TEXT_MARKS.contains(text_byte);
    known_text.len() <= MAXIMUM_TEXT_BYTES && known_text.as_bytes().iter().all(is_name_byte)
}

/// Returns the part of a web address after its scheme.
fn strip_address_start(known_text: &str) -> Option<&str> {
    ADDRESS_STARTS.iter().find_map(|address_start| {
        let start_text = known_text.get(..address_start.len())?;
        start_text
            .eq_ignore_ascii_case(address_start)
            .then(|| &known_text[address_start.len()..])
    })
}

/// Says whether a text could start a query: with the first letter of a statement, such as `select`, or with a comment.
/// The check costs less than reading the text as a query.
fn starts_query(known_text: &str) -> bool {
    let first_text =
        known_text.trim_start_matches(|text_character: char| text_character.is_whitespace() || text_character == '(');
    let first_byte = first_text.as_bytes().first().map(u8::to_ascii_lowercase);
    first_byte.is_some_and(|text_byte| b"swiud-/".contains(&text_byte))
}

/// Returns what a part of a query adds to the query's text.
fn to_query_part<'part>(text_part: &TextPart<'part>) -> &'part str {
    if text_part.has_known_text {
        return text_part.source_text;
    }

    // keep the word for a value such as `$limitClause`, which can hold the limit of the query
    if text_part.source_text.to_ascii_lowercase().contains("limit") {
        CHANGING_LIMIT
    } else {
        CHANGING_VALUE
    }
}
