//! Checks which reads of ActiveRecord return every row that a condition finds.

use crate::projects::{
    CONTROLLER_PATH, find_check_lines, find_checked_statements, list_check_lines, read_beside_models,
};
use crate::support::list_checks;

/// Lists the statements that read rows with no limit.
const UNLIMITED_READS: [&str; 17] = [
    "Rental.all.each { |rental| write(rental) }",
    "Rental.all.to_a",
    "Rental.all.map(&:number)",
    "Rental.where(late: true).order(:due_on).map(&:number)",
    "Rental.order(:id).each_with_index { |rental, index| write(rental, index) }",
    "Rental.where(shop_id: 4).to_json",
    "Rental.where(id: last_id..).to_a",
    "Rental.where(late: true).each_slice(100) { |part| write(part) }",
    "Rental.with_people.each { |rental| write(rental) }",
    "Rental.open.select { |rental| rental.due? }",
    "Rental.where(late: true).index_by(&:id)",
    "render json: Rental.where(late: true)",
    "render json: { rentals: Rental.order(:id) }",
    "respond_with Rental.all",
    "rentals = Rental.all; rentals.each { |rental| write(rental) }",
    "Rental.find_by_sql(\"select * from rentals\").each { |rental| write(rental) }",
    "ApplicationRecord.connection.select_all(\"select * from rentals\")",
];

/// Lists the statements that read a few rows, every row in batches, values alone or no row.
const LIMITED_READS: [&str; 28] = [
    "Rental.limit(20).each { |rental| write(rental) }",
    "Rental.recent.each { |rental| write(rental) }",
    "Rental.order(:id).first",
    "Rental.order(:id).first(5).each { |rental| write(rental) }",
    "Rental.take(5)",
    "Rental.order(:id).last(3)",
    "Rental.find(4)",
    "Rental.find_by(number: \"R-1\")",
    "Rental.find([1, 2]).each { |rental| write(rental) }",
    "Rental.where(id: ids).each { |rental| write(rental) }",
    "Rental.where(id: first_id..last_id).each { |rental| write(rental) }",
    "Rental.order(:id).page(2).per(20).each { |rental| write(rental) }",
    "Rental.order(:id).paginate(page: 2, per_page: 20).each { |rental| write(rental) }",
    "render json: Rental.order(:id).page(2)",
    "Rental.find_each { |rental| write(rental) }",
    "Rental.all.find_each { |rental| write(rental) }",
    "Rental.in_batches { |part| part.update_all(late: true) }",
    "Rental.find_in_batches { |part| write(part) }",
    "Rental.where(late: true).in_batches.each { |part| part.delete_all }",
    "Rental.count",
    "Rental.where(late: true).exists?",
    "Rental.pluck(:number)",
    "Rental.sum(:cents)",
    "Rental.where(late: true)",
    "Rental.where(late: true).update_all(late: false)",
    "Rental.where(late: true).delete_all",
    "Rental.find_by_sql(\"select * from rentals limit 5\")",
    "ApplicationRecord.connection.select_all(\"select * from rentals limit 5\")",
];

/// Lists the statements that yield `unboundedRead`.
fn find_unlimited_statements<'text>(tested_statements: &[&'text str]) -> Vec<&'text str> {
    find_checked_statements(tested_statements, "unboundedRead", str::to_owned)
}

#[test]
fn tells_a_read_of_every_row_from_a_limited_one() {
    assert_eq!(find_unlimited_statements(&UNLIMITED_READS), UNLIMITED_READS);
    assert_eq!(find_unlimited_statements(&LIMITED_READS), [""; 0]);
}

#[test]
fn stands_at_the_line_that_builds_the_query() {
    let service_text = "class RentalReport
  def write_all
    rentals = Rental.where(late: true)
    rentals = rentals.order(:due_on)
    rentals.each { |rental| puts rental.number }
  end

  def late_rentals
    Rental
      .where(late: true)
      .order(:due_on)
      .to_a
  end
end
";
    assert_eq!(list_check_lines(service_text, "unboundedRead"), [4, 11]);
}

#[test]
fn reads_the_pages_of_pagy_and_the_scopes_of_a_policy() {
    let controller_text = "class RentalsController < ActionController::Base
  def index
    @pagy, rentals = pagy(Rental.order(:id))
    render json: rentals
  end

  def late
    _page, rentals = pagy(:offset, policy_scope(Rental).where(late: true), limit: 20)
    render json: rentals
  end

  def all
    render json: policy_scope(Rental)
  end
end
";
    let read_result = read_beside_models(&[(CONTROLLER_PATH, controller_text)]);
    let found_checks = list_checks(&read_result, CONTROLLER_PATH);
    assert_eq!(find_check_lines(&found_checks, "unboundedRead"), [13]);
}

#[test]
fn leaves_out_the_code_that_sets_up_a_database() {
    let setup_text = "Rental.all.each { |rental| rental.update!(number: rental.customer.name) }\n";
    let migration_text =
        format!("class FillNumbers < ActiveRecord::Migration[8.0]\n  def up\n    {setup_text}  end\nend\n");
    let setup_paths = [
        "db/seeds.rb",
        "db/seeds/rentals.rb",
        "db/data/20260101000000_fill_numbers.rb",
        "engines/fleet/db/seeds.rb",
        "spec/factories/rentals.rb",
    ];
    let mut source_files = setup_paths.map(|setup_path| (setup_path, setup_text)).to_vec();

    // a migration is known by its folder and by its class
    source_files.push(("db/migrate/20260101000000_fill_numbers.rb", &migration_text));
    source_files.push(("lib/fill_numbers.rb", &migration_text));
    source_files.push(("lib/tasks/fill.rake", setup_text));
    let read_result = read_beside_models(&source_files);
    for (source_path, _) in &source_files {
        let found_checks = list_checks(&read_result, source_path);
        assert_eq!(
            found_checks.is_empty(),
            !source_path.ends_with(".rake"),
            "{source_path}: {found_checks:?}"
        );
    }
}
