//! Tests the parts of a query and the words of a command that the code collects in a list.

use crate::projects::{
    CONTROLLER_PATH, SERVICE_PATH, assert_safe_statements, assert_unsafe_statements, list_security_lines,
};

#[test]
fn follows_the_items_that_every_method_adds() {
    let tested_statements = [
        "parts = [\"id\"]; parts << value; Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.push(value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.push(\"number\", value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.append(value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.unshift(value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.prepend(value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.insert(1, value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = [\"id\"]; parts.concat([value]); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "parts = []; value.each { |name| parts.push(\"#{name} ASC\") }; Rental.order(Arel.sql(parts.join(\", \")))",
        "parts = []; value.each_with_index { |name, index| parts.push(name) }; Rental.where(parts.join(\" OR \"))",
        "parts = [\"id\"]; parts.push(\"number\").push(value); Rental.order(Arel.sql(parts.join(\", \"))).limit(5)",
        "Rental.order(Arel.sql([\"id\"].push(value).join(\", \"))).limit(5)",
        "parts = [value]; parts << \"number\"; Rental.order(Arel.sql(parts.first)).limit(5)",
        "parts = []; parts << value; parts << \"number\"; Rental.order(Arel.sql(parts[0])).limit(5)",
    ];
    assert_unsafe_statements("rawQuery", &tested_statements);
}

#[test]
fn follows_the_keys_of_a_written_hash_into_a_block() {
    assert_unsafe_statements(
        "shellCommand",
        &[
            "{ value => \"a\" }.each { |key, _| system(\"ls #{key}\") }",
            "{ value => \"a\" }.each_key { |key| system(\"ls #{key}\") }",
            "{ value => \"a\" }.map { |key, _| system(\"ls #{key}\") }",
            "names = { value => \"a\" }; names.each { |key, _| system(\"ls #{key}\") }",
        ],
    );
}

#[test]
fn binds_the_items_behind_the_text_of_a_statement() {
    let tested_statements = [
        "parts = [\"number = ?\"]; parts.push(value); Rental.where(parts).limit(5)",
        "parts = [value]; parts.unshift(\"number = ?\"); Rental.where(parts).limit(5)",
        "parts = []; parts.push(\"number = ?\"); parts.push(value); Rental.where(parts).limit(5)",
        "Rental.where([\"number = ?\"].push(value)).limit(5)",
        "Rental.where([\"number = ?\"].concat([value])).limit(5)",
    ];
    assert_safe_statements("rawQuery", &tested_statements);
    assert_unsafe_statements(
        "rawQuery",
        &["parts = [\"open\"]; parts.unshift(\"number = '#{value}'\"); Rental.where(parts).limit(5)"],
    );
}

#[test]
fn follows_the_items_of_a_list_that_a_caller_gave() {
    let controller_text = "\
class RentalsController < ApplicationController
  def index
    Rental.order(Arel.sql(sorted(params[:names], params[:order]))).limit(5)
    Rental.order(Arel.sql(sorted(params[:names], \"ASC\"))).limit(5)
  end

  private

  def sorted(names, order)
    parts = []
    names.each_with_index { |name, index| parts.push(\"#{Rental.connection.quote_column_name(name)} #{order}\") }
    add_last(parts).join(\", \")
  end

  def add_last(parts)
    parts.push(\"id\") if parts.empty?
    parts
  end
end
";
    assert_eq!(list_security_lines(CONTROLLER_PATH, controller_text, "rawQuery"), [3]);
}

#[test]
fn takes_a_list_that_grows_as_the_words_of_a_command() {
    let service_text = "\
class RentalReport
  def write_words(name)
    words = [\"convert\", \"small.png\"]
    words << \"--title=#{name}\"
    IO.popen(words)
    system(*words)
    system(words.join(\" \"))
  end

  def write_pushed(name)
    words = []
    words.push(\"convert\", \"--title=#{name}\")
    IO.popen(words)
    Open3.capture2e(*words)
    system(words.join(\" \"))
  end

  def write_shell(name)
    words = [\"sh\", \"-c\"]
    words << \"convert #{name}\"
    system(*words)
  end
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "shellCommand"),
        [7, 15, 21]
    );
}

#[test]
fn leaves_the_push_of_a_queue_alone() {
    let service_text = "\
class RentalReport
  def initialize
    @queue = Queue.new
    @names = []
  end

  def write(name)
    @queue.push(\"convert #{name}\")
    @names.push(\"convert #{name}\")
    system(@names.join(\" && \"))
    system(\"convert #{@queue.size}\")
  end
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "shellCommand"), [10]);
}
