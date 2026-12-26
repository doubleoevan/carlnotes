//! Tests which methods make a value safe in a query, and which ones only look like it.

use crate::projects::{assert_safe_statements, assert_unsafe_statements};

#[test]
fn takes_a_sanitized_text_as_unchanged() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.where(Rental.sanitize_sql(value)).limit(5)",
            "Rental.where(Rental.sanitize_sql(\"number = '#{value}'\")).limit(5)",
            "Rental.where(Rental.sanitize_sql_for_conditions(value)).limit(5)",
            "Rental.where(Rental.sanitize_sql([\"number = '#{value}'\"])).limit(5)",
            "Rental.where(\"number LIKE '#{Rental.sanitize_sql_like(value)}%'\").limit(5)",
        ],
    );
    assert_safe_statements(
        "rawQuery",
        &[
            "Rental.where(Rental.sanitize_sql([\"number = ?\", value])).limit(5)",
            "Rental.where(Rental.sanitize_sql_array([\"number = ?\", value])).limit(5)",
            "Rental.where(Rental.sanitize_sql_array([\"number = :number\", { number: value }])).limit(5)",
            "Rental.where(\"number LIKE ?\", \"#{Rental.sanitize_sql_like(value)}%\").limit(5)",
        ],
    );
}

#[test]
fn takes_the_escape_of_another_language_as_none() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.where(\"number = #{Regexp.escape(value)}\").limit(5)",
            "Rental.where(\"number = '#{Regexp.escape(value)}'\").limit(5)",
            "Rental.where(\"number = #{Shellwords.escape(value)}\").limit(5)",
            "Rental.where(\"number = #{CGI.escape(value)}\").limit(5)",
        ],
    );
}

#[test]
fn wants_quotes_around_a_text_that_only_loses_its_own() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.where(\"id = #{Rental.connection.quote_string(value)}\").limit(5)",
            "Rental.where(\"number = 'open' AND id = #{Rental.connection.quote_string(value)}\").limit(5)",
        ],
    );
    assert_safe_statements(
        "rawQuery",
        &[
            "Rental.where(\"number = '#{Rental.connection.quote_string(value)}'\").limit(5)",
            "Rental.where(\"number LIKE '%#{Rental.connection.quote_string(value)}%'\").limit(5)",
            "Rental.where(\"number = #{Rental.connection.quote(value)}\").limit(5)",
        ],
    );
}

#[test]
fn reports_the_columns_and_tables_that_the_request_lists() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.select(value.split(\",\")).limit(5)",
            "Rental.select(*value).limit(5)",
            "Rental.group(*value).count",
            "Rental.joins(*value).limit(5)",
            "Rental.where(*value).limit(5)",
        ],
    );
    assert_safe_statements(
        "rawQuery",
        &[
            "Rental.select(\"number\", \"note\").limit(5)",
            "Rental.select(value & %w[number note]).limit(5)",
            "Rental.order(value.to_sym => :asc).limit(5)",
            "Rental.connection.tables.each { |table_name| Rental.connection.execute(\"TRUNCATE #{table_name}\") }",
        ],
    );
}
