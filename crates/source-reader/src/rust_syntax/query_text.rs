//! Reads the text of a database query: where the query starts in it and whether it limits the rows that it returns.

use std::collections::HashSet;
use std::mem;

use super::values::has_limit_word;

/// Lists the words that start a query's text. A connection's address and a file's path start with none of them.
const QUERY_VERBS: [&str; 5] = ["select", "with", "insert", "update", "delete"];

/// Lists what a query's text holds beside the query, with the marks at its start and its end: a quoted value, a line
/// comment and a block comment.
const SKIPPED_TEXTS: [(&str, &str); 3] = [("'", "'"), ("--", "\n"), ("/*", "*/")];

/// Lists the marks around a quoted name, such as the one of a column named `"limit"`.
const NAME_QUOTES: [char; 2] = ['"', '`'];

/// Starts a name that was in quotes, which tells it from a keyword. No name without quotes starts with a digit.
const QUOTED_NAME_MARK: char = '0';

/// Replaces a query in brackets that returns a limited number of rows. A query is read in lower case, so a word in
/// capitals is no name of a table.
const LIMITED_ROWS: &str = "LIMITED";

/// Replaces a query in brackets that can return any number of rows.
const UNLIMITED_ROWS: &str = "UNLIMITED";

/// Lists the functions that turn all rows of a query into one.
const SINGLE_ROW_FUNCTIONS: [&str; 5] = ["count", "max", "min", "sum", "avg"];

/// Lists what makes such a function return a value for each group or for each row.
const MANY_ROW_CLAUSES: [&str; 3] = ["group by", " over ", " over("];

/// Lists the words before `join` that keep every row of the table before them.
const WHOLE_TABLE_JOINS: [&str; 3] = ["left", "outer", "cross"];

/// Holds a query whose closing bracket is still ahead.
#[derive(Default)]
struct OpenQuery<'text> {
    /// The name that a `WITH` clause gives the query.
    name: Option<&'text str>,
    /// The query's text so far, with one word in place of each query inside it.
    text: String,
    /// The number of other brackets that are open inside the query.
    open_brackets: usize,
}

/// Returns the query of a literal in lower case, from its first word on. Quoted values and comments are left out, because
/// their words and brackets are no part of the query. A quoted name starts with `QUOTED_NAME_MARK`.
pub(crate) fn to_bare_query(literal_text: &str) -> String {
    // read the escapes of a literal. a backslash at the end of a line continues it on the next one
    let query_text = literal_text
        .replace("\\n", "\n")
        .replace("\\r", " ")
        .replace("\\t", " ")
        .replace('\\', " ");

    // copy the text without its values and comments
    let mut bare_text = String::new();
    let mut text_left = query_text.as_str();
    while let Some(character) = text_left.chars().next() {
        // find the end of a value or a comment that starts here. one with no end mark ends with the text
        let text_after_skipped = SKIPPED_TEXTS.iter().find_map(|(start_mark, end_mark)| {
            let skipped_text = text_left.strip_prefix(start_mark)?;
            Some(
                skipped_text
                    .split_once(end_mark)
                    .map_or("", |(_, text_after_mark)| text_after_mark),
            )
        });

        // put a space in its place
        if let Some(text_after) = text_after_skipped {
            text_left = text_after;
            bare_text.push(' ');
            continue;
        }

        // find the end of a quoted name. a quote with no end mark starts no name
        text_left = &text_left[character.len_utf8()..];
        let quoted_name = NAME_QUOTES
            .contains(&character)
            .then(|| text_left.split_once(character))
            .flatten();

        // write the name as one word, and keep any other character
        if let Some((name_text, text_after)) = quoted_name {
            text_left = text_after;
            bare_text.push(QUOTED_NAME_MARK);
            bare_text += &name_text.trim().replace(is_word_end, "_");
        } else {
            bare_text.push(character);
        }
    }

    // put one space between two words, and start after the brackets that a union can start with
    let bare_words: Vec<&str> = bare_text.split_whitespace().collect();
    let bare_query = bare_words.join(" ").to_ascii_lowercase().replace("( ", "(");
    bare_query.trim_start_matches(['(', ' ']).to_owned()
}

/// Says whether a bare text starts the way a query does. A union can start with a query in brackets.
pub(crate) fn is_query_text(bare_text: &str) -> bool {
    let query_text = bare_text.strip_prefix('(').unwrap_or(bare_text);
    let first_word = query_text.split(is_word_end).next();
    first_word.is_some_and(|word| QUERY_VERBS.contains(&word))
}

/// Says whether a bare query reads rows with no limit. A write and a query for one value are no read of rows. The check
/// replaces each query in brackets with one word for its rows, from the inside out, because the words of a subquery say
/// nothing about how many rows the query around it returns.
pub(crate) fn is_unlimited_select(bare_query: &str) -> bool {
    // a limited subquery counts in the place of a table: by the word that replaces it, or by the name from its WITH
    let mut limited_tables = HashSet::from([LIMITED_ROWS]);
    let mut outer_queries = Vec::new();
    let mut open_query = OpenQuery::default();
    for (byte_offset, character) in bare_query.char_indices() {
        // open a query after its first bracket
        if character == '(' && is_query_text(&bare_query[byte_offset + 1..]) {
            open_query.text.push(character);
            outer_queries.push(mem::take(&mut open_query));
            open_query.name = to_query_name(&bare_query[..byte_offset]);
            continue;
        }

        // close it at its last bracket. the first query of a union closes too, although its first bracket is skipped
        if character == ')' && open_query.open_brackets == 0 {
            let closed_query = mem::replace(&mut open_query, outer_queries.pop().unwrap_or_default());
            let is_limited = has_limited_rows(&closed_query.text, &limited_tables);

            // write the word for its rows into the text of the query around it
            open_query.text += if is_limited {
                LIMITED_ROWS
            } else {
                UNLIMITED_ROWS
            };
            open_query.text.push(character);

            // keep the name of a limited query, because the rest of the text can read its rows by that name
            limited_tables.extend(closed_query.name.filter(|_| is_limited));
            continue;
        }

        // keep any other text, and count the brackets of a function or a condition
        match character {
            '(' => open_query.open_brackets += 1,
            ')' => open_query.open_brackets -= 1,
            _ => {}
        }
        open_query.text.push(character);
    }

    // the first verb outside the brackets says whether the query reads or writes. every other part is in brackets
    let mut outer_words = open_query.text.split(['(', ')']).step_by(2).flat_map(to_words);
    let main_verb = outer_words.find(|word| *word != "with" && QUERY_VERBS.contains(word));
    let is_read = main_verb.is_none_or(|query_verb| query_verb == "select");

    // a text with an open bracket is the start of a query that code completes, and it says nothing about the rows
    let is_whole_query = outer_queries.is_empty() && open_query.open_brackets == 0;
    is_read && is_whole_query && !has_limited_rows(&open_query.text, &limited_tables)
}

/// Returns the name that a `WITH` clause gives the query after a text, as in `page AS (SELECT …)`. A name is the same
/// with quotes and without.
fn to_query_name(text_before: &str) -> Option<&str> {
    let named_text = text_before
        .trim_end_matches("materialized ")
        .trim_end_matches("not ")
        .strip_suffix(" as ")?;

    // the names of its columns can stand between the two, as in `page(id) AS (SELECT …)`
    let name_text = named_text
        .strip_suffix(')')
        .and_then(|text_before_bracket| text_before_bracket.rsplit_once('('))
        .map_or(named_text, |(name_text, _)| name_text);
    to_words(name_text).next_back().map(drop_quote_mark)
}

/// Says whether a query returns a limited number of rows. A limit after a union holds for all of it. Without one, each
/// query of the union has to be limited.
fn has_limited_rows(query_text: &str, limited_tables: &HashSet<&str>) -> bool {
    has_limit_word(query_text)
        || query_text.split(" union ").all(|union_part| {
            // a query in brackets is one word by now
            let first_word = to_words(union_part).find(|word| !["all", "distinct"].contains(word));
            let is_limited = has_top_rows(union_part)
                || reads_limited_table(union_part, limited_tables)
                || returns_one_row(union_part);
            is_limited && first_word != Some(UNLIMITED_ROWS)
        })
}

/// Says whether a query names the number of its first rows, as `SELECT TOP (10)` does on SQL Server. A column can be
/// named `top` too, so a number or a parameter has to follow the word.
fn has_top_rows(query_text: &str) -> bool {
    let mut selected_text = query_text.trim_start();
    for word in ["select ", "distinct ", "all "] {
        selected_text = selected_text.strip_prefix(word).unwrap_or(selected_text);
    }

    // look for the number after the word
    selected_text.strip_prefix("top").is_some_and(|text_after_top| {
        let row_count_text = text_after_top.trim_start();
        row_count_text.starts_with(|character: char| character.is_ascii_digit() || ['(', '@'].contains(&character))
    })
}

/// Says whether a query takes its rows from a limited subquery. A join with one leaves out most rows of the table before
/// it, unless it keeps the whole table.
fn reads_limited_table(query_text: &str, limited_tables: &HashSet<&str>) -> bool {
    let query_words: Vec<&str> = to_words(query_text).collect();
    query_words.array_windows().any(|[word_before, keyword, table_name]| {
        let is_joined = *keyword == "join" && !WHOLE_TABLE_JOINS.contains(word_before);
        (*keyword == "from" || is_joined) && limited_tables.contains(drop_quote_mark(table_name))
    })
}

/// Says whether a query returns one row: it reads no table, as `SELECT EXISTS (…)`, or a function such as `count` turns
/// all its rows into one.
fn returns_one_row(query_text: &str) -> bool {
    // the word before a bracket names a function
    let has_single_row_function = query_text.match_indices('(').any(|(bracket_start, _)| {
        let function_name = query_text[..bracket_start].trim_end().rsplit(is_word_end).next();
        function_name.is_some_and(|called_name| SINGLE_ROW_FUNCTIONS.contains(&called_name))
    });

    // a function over each row or for each group returns more than one value
    let has_many_row_clause = MANY_ROW_CLAUSES.iter().any(|clause| query_text.contains(clause));
    !query_text.contains(" from ") || (has_single_row_function && !has_many_row_clause)
}

/// Returns a name without the mark of its quotes.
fn drop_quote_mark(table_name: &str) -> &str {
    table_name.strip_prefix(QUOTED_NAME_MARK).unwrap_or(table_name)
}

/// Lists the words of a query's text.
fn to_words(query_text: &str) -> impl DoubleEndedIterator<Item = &str> {
    query_text.split(is_word_end).filter(|word| !word.is_empty())
}

/// Says whether a character ends a word of a query's text.
fn is_word_end(character: char) -> bool {
    !character.is_ascii_alphanumeric() && character != '_'
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Says whether the query in a literal's text reads rows with no limit.
    fn is_unlimited(literal_text: &str) -> bool {
        is_unlimited_select(&to_bare_query(literal_text))
    }

    #[test]
    fn tells_an_unlimited_select_from_a_limited_one() {
        assert!(is_unlimited("SELECT * FROM parcels"));
        assert!(is_unlimited("with late as (select id from parcels) select * from late"));
        assert!(!is_unlimited("SELECT * FROM parcels LIMIT $1"));
        assert!(!is_unlimited("UPDATE parcels SET state = $1"));
    }

    #[test]
    fn reads_the_limit_of_the_rows_that_a_query_takes() {
        for query_text in [
            "SELECT * FROM ( SELECT * FROM parcels LIMIT 10 ) AS recent",
            "SELECT parcels.* FROM parcels JOIN (SELECT id FROM parcels LIMIT 10) AS page USING (id)",
            "WITH recent AS (SELECT * FROM parcels LIMIT 10) SELECT * FROM recent",
            "WITH page(parcel_id) AS (SELECT id FROM parcels LIMIT 10) SELECT parcel_id FROM page",
            "WITH page AS MATERIALIZED (SELECT id FROM parcels LIMIT 10), rows AS (SELECT parcels.* FROM parcels
                JOIN page ON page.id = parcels.id) SELECT * FROM rows",
            "WITH total AS (SELECT count(*) FROM parcels) SELECT * FROM total",
            "WITH next AS (SELECT id FROM parcels LIMIT 1) UPDATE parcels SET state = $1 WHERE id IN (SELECT id FROM next)",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn reads_the_number_of_rows_that_sql_server_returns() {
        for query_text in [
            "SELECT TOP 10 * FROM parcels",
            "SELECT TOP (@count) id FROM parcels",
            "SELECT DISTINCT TOP(5) state FROM parcels",
            "SELECT parcels.* FROM parcels JOIN (SELECT TOP 10 id FROM parcels) AS page ON page.id = parcels.id",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
        for query_text in [
            "SELECT top FROM pages",
            "SELECT top, bottom FROM pages",
            "SELECT topic FROM pages",
            "SELECT TOP 10 id FROM parcels UNION ALL SELECT id FROM depots",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn reads_every_row_beside_a_limited_subquery() {
        for query_text in [
            "SELECT * FROM parcels WHERE depot_id = (SELECT id FROM depots WHERE code = $1 LIMIT 1)",
            "SELECT * FROM parcels LEFT JOIN (SELECT id FROM depots LIMIT 1) AS depot ON depot.id = parcels.depot_id",
            "WITH oldest AS (SELECT days FROM settings LIMIT 1) SELECT * FROM parcels",
            "WITH page AS (SELECT id FROM parcels LIMIT 10) SELECT * FROM _page",
            "SELECT * FROM limited",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn leaves_the_start_of_a_query_that_code_completes() {
        assert!(!is_unlimited("SELECT * FROM parcels WHERE id IN ("));
        assert!(!is_unlimited(
            "SELECT * FROM parcels WHERE id IN (SELECT id FROM late WHERE state = "
        ));
    }

    #[test]
    fn reads_each_query_of_a_union() {
        // a union with no limit of its own is limited if each of its queries is
        for query_text in [
            "(select id from parcels)",
            "(select id from parcels limit 5) union all (select id from depots)",
            "( select id from parcels limit 5 ) union all select id from depots",
            "(select id from parcels limit 5) union distinct (select id from depots)",
            "select count(*) from parcels union all select id from depots",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
        for query_text in [
            "(select id from parcels limit 5) union all (select id from depots limit 5)",
            "(select id from parcels limit 5) union all select id from depots limit 5",
            "select id from parcels union select id from depots limit 5",
            "select count(*) from parcels where id in ((select id from late) union (select id from lost))",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn skips_what_a_value_or_a_comment_says() {
        for query_text in [
            "SELECT count(*) FROM parcels WHERE note = 'game over now'",
            "SELECT * FROM parcels WHERE depot_id = (SELECT min(id) FROM depots WHERE label = '(') LIMIT 10",
            "SELECT * FROM parcels WHERE note = '--' LIMIT 10",
            "SELECT id -- the driver's parcels\nFROM parcels LIMIT 10",
            "SELECT count(*) FROM parcels -- union all select * from depots",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
        for query_text in [
            "SELECT * FROM parcels WHERE note = 'it''s over the limit'",
            "SELECT * FROM parcels -- no limit here",
            "SELECT * FROM parcels /* ( */",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn tells_a_quoted_name_from_a_keyword() {
        for query_text in [
            r#"SELECT "limit" FROM quotas"#,
            r#"SELECT \"limit\" FROM quotas"#,
            "SELECT `limit` FROM quotas",
            "SELECT quotas.limit FROM quotas",
            r#"SELECT "parcel--id", "driver's note" FROM parcels"#,
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
        for query_text in [
            r#"WITH "last page" AS (SELECT id FROM parcels LIMIT 10) SELECT * FROM "last page""#,
            r#"WITH "page" AS (SELECT id FROM parcels LIMIT 10) SELECT * FROM page"#,
            r#"WITH page AS (SELECT id FROM parcels LIMIT 10) SELECT * FROM "page""#,
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn tells_a_write_after_a_with_clause_from_a_read() {
        for query_text in [
            "WITH late AS (SELECT id FROM parcels) UPDATE parcels SET state = $1 FROM late WHERE late.id = parcels.id",
            "WITH moved AS (DELETE FROM parcels RETURNING *) INSERT INTO old_parcels SELECT * FROM moved",
            "WITH claimed AS (UPDATE parcels SET state = $1 WHERE id = (SELECT id FROM parcels LIMIT 1) RETURNING *)
                SELECT * FROM claimed",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
        for query_text in [
            "WITH moved AS (DELETE FROM parcels RETURNING *) SELECT * FROM moved",
            "WITH late(id, update) AS (SELECT id, max(changed_at) FROM parcels GROUP BY id) SELECT * FROM late",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn reads_a_query_for_one_value_as_one_row() {
        for query_text in [
            "select  count(*) from parcels",
            "SELECT count (*) FROM parcels",
            "SELECT COALESCE(SUM(weight), 0) FROM parcels",
            "SELECT EXISTS (SELECT 1 FROM parcels)",
            "WITH late AS (SELECT id FROM parcels) SELECT max(id) FROM late",
            "SELECT count(*) FROM (SELECT state FROM parcels GROUP BY state) AS states",
        ] {
            assert!(!is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn reads_a_value_for_each_row_or_group_as_many_rows() {
        for query_text in [
            "select count(*) from parcels group by state",
            "select count(*) over () from parcels",
            "select count(*) over depot_parcels from parcels window depot_parcels as (partition by depot_id)",
            "select coalesce(sum(weight) over(partition by state), 0) from parcels",
            "select exists (select 1 from stops where stops.parcel_id = parcels.id) from parcels",
            "select id, (select count(*) from stops) as stop_count from parcels",
            "select discount(price) from parcels",
            "select count from parcels",
        ] {
            assert!(is_unlimited(query_text), "{query_text}");
        }
    }

    #[test]
    fn starts_a_query_at_its_first_word() {
        for literal_text in [
            "select id from parcels",
            "\n    SELECT id\n    FROM parcels",
            "\\\n    select id \\\n    from parcels",
            "select id\\nfrom parcels",
            "\\tselect id\\r\\n\\tfrom parcels",
            "/* one page */ select id from parcels",
            "-- one page\n-- by id\n/* newest\nfirst */\nselect id from parcels",
        ] {
            assert_eq!(to_bare_query(literal_text), "select id from parcels");
        }

        // a comment that never ends holds no query
        assert_eq!(to_bare_query("-- select id"), "");
        assert_eq!(to_bare_query("/* select id"), "");
    }

    #[test]
    fn tells_a_query_from_the_text_of_a_connection() {
        assert!(is_query_text("select id from parcels"));
        assert!(is_query_text("with late as (select 1) select * from late"));
        assert!(!is_query_text("postgres://localhost/parcels"));
        assert!(!is_query_text("selected.sql"));
    }
}
