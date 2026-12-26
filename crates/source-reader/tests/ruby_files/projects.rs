//! Holds the files that several tests read and reads them.

use std::collections::BTreeSet;

use source_reader::read_result::ReadResult;

use crate::support::{list_checks, read_files};

/// Names a service of the application.
pub const SERVICE_PATH: &str = "app/services/rental_report.rb";

/// Names a controller of the application.
pub const CONTROLLER_PATH: &str = "app/controllers/rentals_controller.rb";

/// Reads a value that the visitor sent.
const REQUEST_VALUE: &str = "params[:value]";

/// Declares Rails, so that the folder is a Rails project.
const GEMFILE_TEXT: &str = "gem \"rails\", \"~> 8.0\"\n";

/// Declares the models of a shop that rents bikes.
const MODEL_FILES: [(&str, &str); 9] = [
    ("Gemfile", GEMFILE_TEXT),
    (
        "app/models/application_record.rb",
        "class ApplicationRecord < ActiveRecord::Base\n  primary_abstract_class\nend\n",
    ),
    (
        "app/models/shop.rb",
        "class Shop < ApplicationRecord
  has_many :rentals
  has_many :late_rentals, -> { includes(:customer).limit(5) }, class_name: \"Rental\"
end
",
    ),
    (
        "app/models/customer.rb",
        "class Customer < ApplicationRecord\n  has_many :rentals\nend\n",
    ),
    (
        "app/models/rental.rb",
        "class Rental < ApplicationRecord
  belongs_to :shop
  belongs_to :customer
  has_one :note
  has_many :bikes
  has_many :brands, through: :bikes
  has_many_attached :photos
  enum :status, { open: 0, late: 1 }
  scope :with_people, -> { includes(:customer) }
  scope :recent, -> { order(created_at: :desc).limit(10) }
end
",
    ),
    (
        "app/models/bike.rb",
        "class Bike < ApplicationRecord\n  belongs_to :rental\n  belongs_to :brand\n  belongs_to :category\nend\n",
    ),
    (
        "app/models/brand.rb",
        "class Brand < ApplicationRecord\n  has_many :bikes\nend\n",
    ),
    ("app/models/category.rb", "class Category < ApplicationRecord\nend\n"),
    (
        "app/models/invoice.rb",
        "class Invoice < ApplicationRecord\n  belongs_to :rental\nend\n",
    ),
];

/// Reads files beside the models.
pub fn read_beside_models(source_files: &[(&str, &str)]) -> ReadResult {
    read_kind_beside_models("performance", source_files)
}

/// Reads files beside the models for an inspection kind.
pub fn read_kind_beside_models(inspection_kind: &str, source_files: &[(&str, &str)]) -> ReadResult {
    read_files(inspection_kind, &add_model_files(source_files))
}

/// Lists files with the models. A given file takes the place of a model's file with its path.
pub fn add_model_files<'text>(source_files: &[(&'text str, &'text str)]) -> Vec<(&'text str, &'text str)> {
    let mut all_files = source_files.to_vec();
    all_files.extend(
        MODEL_FILES
            .iter()
            .filter(|(model_path, _)| source_files.iter().all(|(source_path, _)| source_path != model_path)),
    );
    all_files
}

/// Writes an action with each statement on a line of its own and lists the statements that yield a Security check. The
/// first line of the action gives `value` the result of some code.
pub fn find_unsafe_statements<'text>(
    check_name: &str,
    value_code: &str,
    tested_statements: &[&'text str],
) -> Vec<&'text str> {
    let action_lines = tested_statements.join("\n    ");
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  def update\n    value = {value_code}\n    {action_lines}\n  end\nend\n"
    );

    // the first statement stands on the fourth line
    let check_lines = list_security_lines(CONTROLLER_PATH, &controller_text, check_name);
    check_lines
        .into_iter()
        .map(|check_line| tested_statements[check_line - 4])
        .collect()
}

/// Asserts that each statement yields a Security check with a value of the request and none with a text of the code.
pub fn assert_unsafe_statements(check_name: &str, tested_statements: &[&str]) {
    assert_eq!(
        find_unsafe_statements(check_name, REQUEST_VALUE, tested_statements),
        tested_statements
    );
    assert_eq!(
        find_unsafe_statements(check_name, "\"open\"", tested_statements),
        [""; 0]
    );
}

/// Asserts that no statement yields a Security check with a value of the request.
pub fn assert_safe_statements(check_name: &str, tested_statements: &[&str]) {
    assert_eq!(
        find_unsafe_statements(check_name, REQUEST_VALUE, tested_statements),
        [""; 0]
    );
}

/// Lists the lines of a file beside the models that yield a Security check.
pub fn list_security_lines(file_path: &str, file_text: &str, check_name: &str) -> Vec<usize> {
    let read_result = read_kind_beside_models("security", &[(file_path, file_text)]);
    find_check_lines(&list_checks(&read_result, file_path), check_name)
}

/// Lists the candidates of a service that stands beside the models.
pub fn list_service_checks(service_text: &str) -> Vec<String> {
    list_checks(&read_beside_models(&[(SERVICE_PATH, service_text)]), SERVICE_PATH)
}

/// Lists the lines of a service that yield a check.
pub fn list_check_lines(service_text: &str, check_name: &str) -> Vec<usize> {
    find_check_lines(&list_service_checks(service_text), check_name)
}

/// Lists the lines of a check once each.
pub fn find_check_lines(found_checks: &[String], check_name: &str) -> Vec<usize> {
    let check_start = format!("{check_name}:");
    let check_lines = found_checks
        .iter()
        .filter_map(|found_check| found_check.strip_prefix(&check_start)?.split(' ').next()?.parse().ok());
    check_lines.collect::<BTreeSet<usize>>().into_iter().collect()
}

/// Writes a method with each statement on a line of its own and lists the statements that yield a check.
pub fn find_checked_statements<'text>(
    tested_statements: &[&'text str],
    check_name: &str,
    to_line_text: impl Fn(&str) -> String,
) -> Vec<&'text str> {
    let method_lines: Vec<String> = tested_statements
        .iter()
        .map(|tested_statement| to_line_text(tested_statement))
        .collect();
    let service_text = format!(
        "class RentalReport\n  def write_all(customer)\n{}\n  end\nend\n",
        method_lines.join("\n")
    );

    // the first statement stands on the third line
    let check_lines = list_check_lines(&service_text, check_name);
    check_lines
        .into_iter()
        .map(|check_line| tested_statements[check_line - 3])
        .collect()
}

/// Lists the statements that run a query for each row of a query. Each one stands in a loop of its own.
pub fn find_querying_statements<'text>(row_query: &str, tested_statements: &[&'text str]) -> Vec<&'text str> {
    find_checked_statements(tested_statements, "loopQuery", |tested_statement| {
        format!("{row_query}.each {{ |rental| {tested_statement} }}")
    })
}
