//! Checks which calls on a row of ActiveRecord run a query for each row. The lists hold what Rails 8.1 does.

use crate::projects::{find_checked_statements, find_querying_statements, list_service_checks};

/// Lists the calls that use the rows of a loaded relation and run a query for a relation that nothing loaded.
const ROW_READS: [&str; 37] = [
    "rental.customer",
    "rental.note",
    "rental.customer.id",
    "rental.customer.name",
    "rental.bikes.each { |bike| write(bike) }",
    "rental.bikes.map(&:name)",
    "rental.bikes.to_a",
    "rental.bikes.length",
    "rental.bikes.size",
    "rental.bikes.any?",
    "rental.bikes.none?",
    "rental.bikes.empty?",
    "rental.bikes.present?",
    "rental.bikes.blank?",
    "rental.bikes.many?",
    "rental.bikes.first",
    "rental.bikes.last",
    "rental.bikes.take",
    "rental.bikes.second",
    "rental.bikes.include?(bike)",
    "rental.bikes.group_by(&:brand_id)",
    "rental.bikes.sort_by(&:name)",
    "rental.bikes.each_slice(2) { |part| write(part) }",
    "rental.bikes.find_each { |bike| write(bike) }",
    "rental.bikes.find { |bike| bike.electric? }",
    "rental.bikes.detect { |bike| bike.electric? }",
    "rental.bikes.select { |bike| bike.electric? }",
    "rental.bikes.select(&:electric?)",
    "rental.bikes.count { |bike| bike.electric? }",
    "rental.bikes.sum(&:cents)",
    "rental.bikes.sum { |bike| bike.cents }",
    "rental.bikes.any? { |bike| bike.electric? }",
    "rental.bikes.pluck(:name)",
    "rental.bikes.pick(:name)",
    "rental.bikes.ids",
    "rental.bike_ids",
    "write(rental.bikes.first&.name)",
];

/// Lists the calls that run a query even if the relation is loaded.
const FRESH_QUERIES: [&str; 21] = [
    "rental.bikes.count",
    "rental.dock_count - rental.bikes.count",
    "rental.bikes.sum(:cents)",
    "rental.bikes.maximum(:cents)",
    "rental.bikes.minimum(:cents)",
    "rental.bikes.average(:cents)",
    "rental.bikes.exists?",
    "rental.bikes.exists?(name: \"R1\")",
    "rental.bikes.find(4)",
    "rental.bikes.find_by(name: \"R1\")",
    "rental.bikes.find_by!(name: \"R1\")",
    "rental.bikes.reload",
    "rental.bikes.where(electric: true).to_a",
    "rental.bikes.where(electric: true).first",
    "rental.bikes.where(electric: true).size",
    "rental.bikes.order(:name).each { |bike| write(bike) }",
    "rental.bikes.limit(2).map(&:name)",
    "rental.bikes.select(:name).map(&:name)",
    "rental.bikes.where.not(name: nil).pluck(:name)",
    "rental.bikes.where(electric: true).exists?",
    "rental.reload",
];

/// Lists the calls that write a row.
const ROW_WRITES: [&str; 14] = [
    "rental.save",
    "rental.save!",
    "rental.update(late: true)",
    "rental.update!(late: true)",
    "rental.update_columns(late: true)",
    "rental.destroy",
    "rental.destroy!",
    "rental.touch",
    "rental.increment!(:days)",
    "rental.bikes.create(name: \"R1\")",
    "rental.bikes.create!(name: \"R1\")",
    "rental.bikes.destroy_all",
    "Invoice.create!(rental: rental)",
    "Invoice.new(rental: rental).save!",
];

/// Lists the calls that run no query.
const QUIET_CALLS: [&str; 15] = [
    "rental.bikes_count || rental.bikes.count",
    "rental.customer_id",
    "rental.attributes",
    "rental.id",
    "rental.number",
    "rental.bikes",
    "rental.bikes.where(electric: true)",
    "rental.bikes.order(:name)",
    "rental.bikes.where(electric: true).order(:name)",
    "rental.bikes.build",
    "rental.bikes.new(name: \"R1\")",
    "rental.bikes.loaded?",
    "rental.bikes.to_sql",
    "rental.assign_attributes(late: true)",
    "Invoice.new(rental: rental)",
];

#[test]
fn finds_each_read_of_a_relation_that_nothing_loaded() {
    assert_eq!(find_querying_statements("Rental.limit(20)", &ROW_READS), ROW_READS);
    let loaded_rows = "Rental.includes(:customer, :note, :bikes).limit(20)";
    assert!(find_querying_statements(loaded_rows, &ROW_READS).is_empty());
}

#[test]
fn reads_the_row_of_a_block_that_names_none() {
    let row_loops = [
        "map(&:customer)",
        "each { it.customer.name }",
        "each { _1.customer.name }",
        "each_with_index { _1.customer.name }",
    ];
    for (row_query, checked_loops) in [
        ("Rental.limit(20)", &row_loops[..]),
        ("Rental.includes(:customer).limit(20)", &[]),
    ] {
        let querying_loops =
            find_checked_statements(&row_loops, "loopQuery", |row_loop| format!("{row_query}.{row_loop}"));
        assert_eq!(querying_loops, checked_loops, "{row_query}");
    }
}

#[test]
fn finds_the_queries_that_loading_ahead_does_not_change() {
    for row_query in [
        "Rental.limit(20)",
        "Rental.includes(:customer, :note, :bikes).limit(20)",
    ] {
        assert_eq!(find_querying_statements(row_query, &FRESH_QUERIES), FRESH_QUERIES);
        assert_eq!(find_querying_statements(row_query, &ROW_WRITES), ROW_WRITES);
        assert!(
            find_querying_statements(row_query, &QUIET_CALLS).is_empty(),
            "{row_query}"
        );
    }
}

#[test]
fn says_that_loading_ahead_does_not_change_a_count() {
    let service_text = "class RentalReport
  def write_all
    Rental.includes(:bikes).limit(20).each do |rental|
      puts rental.bikes.count
      puts rental.bikes.where(electric: true).first
    end
    Rental.limit(20).each { |rental| puts rental.bikes.size }
  end
end
";
    let found_checks = list_service_checks(service_text);
    assert_eq!(found_checks.len(), 3, "{found_checks:?}");
    assert!(found_checks[0].starts_with("loopQuery:4 ") && found_checks[0].contains("includes"));
    assert!(found_checks[1].starts_with("loopQuery:5 ") && found_checks[1].contains("includes"));
    assert!(found_checks[2].starts_with("loopQuery:7 ") && !found_checks[2].contains("includes"));
}
