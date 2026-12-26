//! Checks what the methods of a file find with the rows that other files pass to them.

use crate::projects::{CONTROLLER_PATH, SERVICE_PATH, find_check_lines, read_beside_models};
use crate::support::{list_checks, read_files};

/// Counts the methods that get a row, each from a class of its own. A read checks one file with rows fewer times than
/// that.
const METHOD_COUNT: usize = 20;

#[test]
fn checks_each_method_that_gets_a_row() {
    // write one job for each method of the report
    let job_files = (0..METHOD_COUNT).map(|method_number| {
        let job_code = format!(
            "\
class Job{method_number} < ApplicationJob
  def perform(member_id)
    LoanReport.settle_{method_number}(Member.find(member_id))
  end
end
"
        );
        (format!("app/jobs/job{method_number}.rb"), job_code)
    });
    assert_finds_every_query(job_files.collect());
}

#[test]
fn checks_each_method_that_gets_its_row_through_another_file() {
    // write one step for each method of the report. its file comes after the one of the report
    let step_class_files = (0..METHOD_COUNT).map(|method_number| {
        let step_code = format!(
            "\
class Step{method_number}
  def self.start(member)
    LoanReport.settle_{method_number}(member)
  end
end
"
        );
        (format!("app/models/step{method_number}.rb"), step_code)
    });

    // start every step with a row
    let started_steps = (0..METHOD_COUNT).map(|method_number| format!("    Step{method_number}.start(member)\n"));
    let controller_code = format!(
        "\
class MembersController < ApplicationController
  def update
    member = Member.find(params[:id])
{}  end
end
",
        started_steps.collect::<String>()
    );
    let mut source_files: Vec<(String, String)> = step_class_files.collect();
    source_files.push(("app/controllers/members_controller.rb".to_owned(), controller_code));
    assert_finds_every_query(source_files);
}

#[test]
fn asks_the_callers_which_relations_the_rows_of_a_documented_parameter_bring() {
    // write a method whose comment gives its rows a class, and a property that holds one of them
    let service_text = "\
class RentalReport
  # @param rental [Rental]
  def initialize(rental)
    @rental = rental
  end

  # @param rentals [Array<Rental>]
  def write_all(rentals)
    rentals.each { |rental| puts rental.customer.name }
    @rental.bikes.each { |bike| puts bike.brand.name }
  end
end
";

    // find the query of the parameter only if a caller passes rows without the relation, or if no rows are known
    let report_code = "RentalReport.new(Rental.find(params[:id]))";
    for (passed_code, expected_lines) in [
        ("Rental.includes(:customer).limit(20)", vec![10]),
        ("Rental.limit(20)", vec![9, 10]),
        ("params[:rentals]", vec![9, 10]),
    ] {
        let controller_text = format!(
            "class RentalsController < ApplicationController\n  def show\n    {report_code}.write_all({passed_code})\n  end\nend\n"
        );
        let read_result = read_beside_models(&[(CONTROLLER_PATH, &controller_text), (SERVICE_PATH, service_text)]);
        let found_checks = list_checks(&read_result, SERVICE_PATH);
        assert_eq!(
            find_check_lines(&found_checks, "loopQuery"),
            expected_lines,
            "{passed_code}"
        );
    }
}

/// Asserts that the read finds the query in the loop of each method of a report to which some files pass a row.
fn assert_finds_every_query(passing_files: Vec<(String, String)>) {
    // give each method of the report a loop with a query on its third line
    let report_methods = (0..METHOD_COUNT).map(|method_number| {
        format!(
            "\
  def self.settle_{method_number}(member)
    member.loans.limit(5).each do |loan|
      puts loan.book.title
    end
  end
"
        )
    });
    let report_code = format!("class LoanReport\n{}end\n", report_methods.collect::<String>());
    let mut source_files = vec![
        (
            "app/models/member.rb",
            "class Member < ActiveRecord::Base\n  has_many :loans\nend\n",
        ),
        (
            "app/models/loan.rb",
            "class Loan < ActiveRecord::Base\n  belongs_to :member\n  belongs_to :book\nend\n",
        ),
        ("app/models/book.rb", "class Book < ActiveRecord::Base\nend\n"),
        ("app/models/loan_report.rb", report_code.as_str()),
    ];
    source_files.extend(
        passing_files
            .iter()
            .map(|(source_path, source_code)| (source_path.as_str(), source_code.as_str())),
    );

    // find the query of every loop
    let read_result = read_files("performance", &source_files);
    let report_checks = list_checks(&read_result, "app/models/loan_report.rb");
    let query_lines: Vec<usize> = (0..METHOD_COUNT).map(|method_number| method_number * 5 + 4).collect();
    assert_eq!(find_check_lines(&report_checks, "loopQuery"), query_lines);
}
