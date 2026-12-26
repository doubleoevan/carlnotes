//! Checks the calls in a loop whose method runs a query.

use serde_json::json;

use crate::projects::{SERVICE_PATH, find_check_lines, read_beside_models};
use crate::support::{find_reading, list_checks};
use crate::timed_reads::repeat_text;

/// Names the model of a rental.
const RENTAL_PATH: &str = "app/models/rental.rb";

/// Declares a rental whose methods read its bikes.
const RENTAL_TEXT: &str = "class Rental < ApplicationRecord
  belongs_to :customer
  has_many :bikes

  def total
    bikes.sum(:cents)
  end

  def kept_total
    @kept_total ||= bikes.sum(:cents)
  end

  def bike_names
    bikes.map(&:name)
  end

  def customer_name
    customer.name
  end

  def far_total
    total + 1
  end

  def due?
    due_on < 5
  end
end
";

/// Lists the candidates of a service beside the rental.
fn list_rental_checks(service_text: &str) -> Vec<String> {
    let read_result = read_beside_models(&[(RENTAL_PATH, RENTAL_TEXT), (SERVICE_PATH, service_text)]);
    list_checks(&read_result, SERVICE_PATH)
}

#[test]
fn counts_a_query_in_a_method_of_the_row() {
    let service_text = "class RentalReport
  def write_all
    Rental.limit(20).each { |rental| puts rental.total }
    Rental.limit(20).each { |rental| puts rental.kept_total }
    Rental.limit(20).sum(&:total)
    Rental.limit(20).each { |rental| puts rental.far_total }
    Rental.limit(20).each { |rental| puts rental.due? }
    Rental.find(4).total
  end
end
";
    assert_eq!(
        list_rental_checks(service_text),
        [
            "loopQuery:3 Ruby Rental.total",
            "loopQuery:4 Ruby Rental.kept_total",
            "loopQuery:5 Ruby Rental.total"
        ]
    );
}

#[test]
fn names_the_location_of_the_query() {
    let service_text = "Rental.limit(20).each { |rental| puts rental.kept_total }\n";
    let read_result = read_beside_models(&[(RENTAL_PATH, RENTAL_TEXT), (SERVICE_PATH, service_text)]);
    let source_candidates = &find_reading(&read_result, SERVICE_PATH).candidates;
    assert_eq!(
        serde_json::to_value(source_candidates).unwrap(),
        json!([{
            "path": SERVICE_PATH,
            "line": 1,
            "checkName": "loopQuery",
            "checkObservation": "Ruby Rental.kept_total",
            "subject": "databaseQueries",
            "queryPath": RENTAL_PATH,
            "queryLine": 10,
        }])
    );
}

#[test]
fn names_the_first_of_several_queries() {
    let rental_text = "\
class Rental < ApplicationRecord
  def total
    Invoice.where(status: 1).limit(5).to_a

    Invoice.where(year: 2).limit(5).to_a
  end
end
";
    assert_eq!(list_query_lines(rental_text), [3]);

    // read a relation twice in a method with as many queries as the reader keeps. the facts hold the later read first
    let relation_lines = repeat_text(8, |relation_index| format!("  has_many :parts{relation_index}\n"));
    let relation_sizes: Vec<String> = (0..8)
        .map(|relation_index| format!("parts{relation_index}.size"))
        .collect();
    let rental_text = format!(
        "class Rental < ApplicationRecord\n{relation_lines}  def total\n    puts parts7.empty?\n\n    {}\n  end\nend\n",
        relation_sizes.join(" + ")
    );
    assert_eq!(list_query_lines(&rental_text), [11]);
}

/// Calls the `total` of one rental in a loop and lists the line of the query that each candidate names.
fn list_query_lines(rental_text: &str) -> Vec<usize> {
    let service_text = "rental = Rental.find(1)
Rental.limit(20).each { |row| puts row.number * rental.total }
";
    let read_result = read_beside_models(&[(RENTAL_PATH, rental_text), (SERVICE_PATH, service_text)]);

    // take the line of each candidate's query
    let source_candidates = &find_reading(&read_result, SERVICE_PATH).candidates;
    let query_locations = source_candidates
        .iter()
        .filter_map(|source_candidate| source_candidate.query_location.as_ref());
    query_locations
        .map(|query_location| query_location.query_line)
        .collect()
}

#[test]
fn asks_whether_the_caller_loaded_the_relation() {
    let service_text = "class RentalReport
  def write_all
    Rental.includes(:bikes).limit(20).each { |rental| puts rental.bike_names }
    Rental.limit(20).each { |rental| puts rental.bike_names }
    Rental.includes(:customer).limit(20).each { |rental| puts rental.customer_name }
    Rental.limit(20).each { |rental| puts rental.customer_name }
    Rental.includes(:bikes).limit(20).each { |rental| puts rental.total }
  end
end
";
    let found_checks = list_rental_checks(service_text);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [4, 6, 7]);
}

#[test]
fn knows_a_method_that_keeps_its_result() {
    let service_text = "class RentalReport
  def write_all(rows)
    rows.each { |row| puts row.number * current_rates.first.price }
    rows.each { |row| puts row.number * fresh_rates.first.price }
    rows.each { |row| puts row.number * cached_rate(row) }
  end

  def current_rates
    @current_rates ||= Invoice.limit(20).to_a
  end

  def fresh_rates
    Invoice.limit(20).to_a
  end

  def cached_rate(row)
    Rails.cache.fetch(row.id) { Invoice.find_by(number: row.id).price }
  end
end
";
    let found_checks = list_rental_checks(service_text);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [4]);
}

#[test]
fn counts_a_service_that_queries_for_each_row() {
    let service_text = "class RentalReport
  def write_all(rows)
    rows.each { |row| RentalTotals.new(row).net }
    rows.each { |row| RentalTotals.gross(row) }
    rows.each { |row| RentalTotals.new(row).label }
  end
end

class RentalTotals
  def self.gross(row)
    Invoice.where(rental_id: row.id).sum(:cents)
  end

  def initialize(row)
    @row = row
  end

  def net
    Invoice.where(rental_id: @row.id).sum(:net_cents)
  end

  def label
    \"R-#{@row.id}\"
  end
end
";
    let found_checks = list_rental_checks(service_text);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3, 4]);
}

#[test]
fn keeps_the_queries_of_a_method_that_adds_a_kept_value() {
    let customer_text = "class Customer < ApplicationRecord
  def tags
    Rails.cache.fetch(\"tags/#{id}\") { [] }
  end
end
";
    let cache_text = "module Rails
  def self.cache
    @cache ||= ActiveSupport::Cache::MemoryStore.new
  end
end
";
    let rental_text = "class Rental < ApplicationRecord
  belongs_to :customer

  def move_tags
    update!(tags: tags + customer.tags)
  end
end
";

    // the value comes out of a cache, but the method itself asks none
    let service_text = "class RentalReport
  def write_all(ids)
    Rental.where(id: ids).each(&:move_tags)
  end
end
";
    let read_result = read_beside_models(&[
        ("app/models/customer.rb", customer_text),
        (RENTAL_PATH, rental_text),
        (SERVICE_PATH, service_text),
        ("spec/support/cache.rb", cache_text),
    ]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3]);
}

#[test]
fn leaves_out_the_row_that_a_service_holds() {
    let label_text = "class RentalLabel
  attr_reader :rental

  def initialize(rental)
    @rental = rental
  end

  def call
    \"#{rental.number} #{rental.due_on}\"
  end

  def customer_name
    rental.customer.name
  end

  def bike_count
    rental.bikes.count
  end
end
";
    let service_text = "class RentalReport
  def write_all
    Rental.limit(20).each { |rental| puts RentalLabel.new(rental).call }
    Rental.limit(20).each { |rental| puts RentalLabel.new(rental).customer_name }
    Rental.limit(20).each { |rental| puts RentalLabel.new(rental).bike_count }
  end
end
";
    let read_result = read_beside_models(&[
        (RENTAL_PATH, RENTAL_TEXT),
        ("app/services/rental_label.rb", label_text),
        (SERVICE_PATH, service_text),
    ]);

    // the reader method of the service loads nothing, and each relation behind it runs a query
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [4, 5]);
}
