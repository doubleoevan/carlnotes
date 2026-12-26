//! Checks which method of the selection a call names.

use crate::support::{find_reading, list_calls, list_checks, list_references, read_files};

/// Declares a model with a concern.
const RENTAL_FILES: [(&str, &str); 3] = [
    (
        "app/models/application_record.rb",
        "class ApplicationRecord < ActiveRecord::Base\nend\n",
    ),
    (
        "app/models/rental.rb",
        "class Rental < ApplicationRecord\n  include Payable\nend\n",
    ),
    (
        "app/models/concerns/payable.rb",
        "module Payable\n  def mark_paid\n    update!(paid: true)\n  end\nend\n",
    ),
];

/// Reads one more file beside the model and lists its calls and its references.
fn list_calls_and_references(file_path: &str, source_text: &str) -> (Vec<String>, Vec<String>) {
    let mut source_files = RENTAL_FILES.to_vec();
    source_files.push((file_path, source_text));
    let read_result = read_files("performance", &source_files);
    let file_references = list_references(&read_result, file_path).into_iter().map(str::to_owned);
    (list_calls(&read_result, file_path), file_references.collect())
}

#[test]
fn names_a_service_and_its_method() {
    let page_path = "app/controllers/totals_controller.rb";
    let service_path = "app/services/rental_totals.rb";
    let service_code = "class RentalTotals\n  def initialize(rental)\n  end\n\n  def total\n  end\nend\n";
    let page_code = "class TotalsController\n  def show\n    RentalTotals.new(rental).total\n  end\nend\n";
    let read_result = read_files("performance", &[(page_path, page_code), (service_path, service_code)]);
    assert_eq!(list_references(&read_result, page_path), [service_path]);
    assert_eq!(
        list_calls(&read_result, page_path),
        [
            "RentalTotals app/services/rental_totals.rb:3",
            "total app/services/rental_totals.rb:3"
        ]
    );
}

#[test]
fn maps_ruby_files_beside_a_php_application_and_a_scala_script() {
    let source_files = [
        (
            "app/services/rental_totals.rb",
            "class RentalTotals\n  def self.total\n  end\nend\n",
        ),
        ("scripts/totals.rb", "def print_totals\n  RentalTotals.total\nend\n"),
        (
            "src/Totals.php",
            "<?php\nclass Totals\n{\n    public static function total()\n    {\n    }\n}\n",
        ),
        (
            "src/page.php",
            "<?php\nfunction printTotals()\n{\n    Totals::total();\n}\n",
        ),
        (
            "scripts/Report.scala",
            "class Report {\n  def print(): Unit = {\n  }\n}\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // expect the range of each symbol. a line pattern finds the ones in Scala
    let symbol_ranges = source_files.map(|(file_path, _)| {
        let source_symbols = &find_reading(&read_result, file_path).source_file.symbols;
        let symbol_ranges = source_symbols
            .iter()
            .map(|source_symbol| (source_symbol.line, source_symbol.end_line));
        symbol_ranges.collect::<Vec<_>>()
    });
    assert_eq!(
        symbol_ranges,
        [
            vec![(1, 4), (2, 3)],
            vec![(1, 3)],
            vec![(2, 7), (4, 6)],
            vec![(2, 5)],
            vec![(1, 1), (2, 5)]
        ]
    );

    // expect the call in the Ruby script and the one in the PHP page to name the file of the class
    for (file_path, class_path) in [
        ("scripts/totals.rb", "app/services/rental_totals.rb"),
        ("src/page.php", "src/Totals.php"),
    ] {
        assert_eq!(list_references(&read_result, file_path), [class_path], "{file_path}");
        assert!(!list_calls(&read_result, file_path).is_empty(), "{file_path}");
    }
}

#[test]
fn names_a_method_of_a_concern() {
    let (method_calls, _) = list_calls_and_references(
        "app/services/close_rental.rb",
        "class CloseRental\n  def call(id)\n    rental = Rental.find(id)\n    rental.mark_paid\n  end\nend\n",
    );
    assert_eq!(method_calls, ["mark_paid app/models/concerns/payable.rb:4"]);
}

#[test]
fn leaves_out_the_methods_that_rails_makes() {
    let (method_calls, file_references) = list_calls_and_references(
        "app/services/find_rental.rb",
        "class FindRental\n  def call\n    rental = Rental.find_by_number(\"R-1\")\n    Rental.first.customer_id\n  end\nend\n",
    );
    assert!(method_calls.is_empty(), "{method_calls:?}");
    assert_eq!(file_references, ["app/models/rental.rb"]);
}

#[test]
fn names_a_helper_in_a_template() {
    let read_result = read_files(
        "performance",
        &[
            (
                "app/views/rentals/show.html.erb",
                "<p>\n  <%= rental_price(rental) %>\n</p>\n",
            ),
            ("app/views/rentals/edit.html.haml", "%p\n  = rental_price(rental)\n"),
            (
                "app/views/rentals/index.json.jbuilder",
                "json.price rental_price(rental)\n",
            ),
            (
                "app/helpers/rentals_helper.rb",
                "module RentalsHelper\n  def rental_price(rental)\n    price_text(rental)\n  end\nend\n",
            ),
            (
                "app/helpers/prices_helper.rb",
                "module PricesHelper\n  def price_text(rental)\n  end\nend\n",
            ),
            (
                "lib/prices.rb",
                "module Prices\n  def rental_price(rental)\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/views/rentals/show.html.erb"),
        ["rental_price app/helpers/rentals_helper.rb:2"]
    );
    assert_eq!(
        list_calls(&read_result, "app/views/rentals/edit.html.haml"),
        ["rental_price app/helpers/rentals_helper.rb:2"]
    );
    assert_eq!(
        list_calls(&read_result, "app/views/rentals/index.json.jbuilder"),
        ["rental_price app/helpers/rentals_helper.rb:1"]
    );

    // a helper can call the ones of the other modules
    assert_eq!(
        list_calls(&read_result, "app/helpers/rentals_helper.rb"),
        ["price_text app/helpers/prices_helper.rb:3"]
    );
}

#[test]
fn names_a_method_that_a_controller_shares_with_its_templates() {
    let read_result = read_files(
        "performance",
        &[
            (
                "app/controllers/application_controller.rb",
                "class ApplicationController < ActionController::Base\n  helper_method :open_count\n\n  def open_count\n  end\n\n  def closed_count\n  end\nend\n",
            ),
            (
                "app/views/layouts/application.html.erb",
                "<%= open_count %>\n<%= closed_count %>\n<%= yield %>\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/views/layouts/application.html.erb"),
        ["open_count app/controllers/application_controller.rb:1"]
    );
}

#[test]
fn names_the_method_that_super_calls() {
    let read_result = read_files(
        "performance",
        &[
            (
                "lib/report.rb",
                "class Report\n  def print\n  end\n\n  def self.build\n  end\nend\n",
            ),
            (
                "lib/daily_report.rb",
                "class DailyReport < Report\n  def print\n    super\n  end\n\n  def self.build\n    super\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/daily_report.rb"),
        ["print lib/report.rb:3", "build lib/report.rb:7"]
    );
}

#[test]
fn finds_the_parent_class_behind_modules_that_thousands_of_ways_reach() {
    // include the two modules before it in each one, so that thousands of ways lead to the first
    let later_modules: String = (2..20)
        .map(|module_index| {
            let (last_index, earlier_index) = (module_index - 1, module_index - 2);
            format!("module Part{module_index}\n  include Part{last_index}\n  include Part{earlier_index}\nend\n")
        })
        .collect();
    let module_code = format!("module Part0\nend\nmodule Part1\nend\n{later_modules}");
    let controller_text = "\
class RentalsController < BaseController
  include Part19

  def show
    super
    rental_count
  end
end
";

    // call two methods of the parent class
    let read_result = read_files(
        "performance",
        &[
            ("app/controllers/concerns/parts.rb", &module_code),
            (
                "app/controllers/base_controller.rb",
                "class BaseController\n  def show\n  end\n\n  def rental_count\n  end\nend\n",
            ),
            ("app/controllers/rentals_controller.rb", controller_text),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/controllers/rentals_controller.rb"),
        [
            "show app/controllers/base_controller.rb:5",
            "rental_count app/controllers/base_controller.rb:6"
        ]
    );
}

#[test]
fn names_a_function_of_a_script() {
    let read_result = read_files(
        "performance",
        &[
            ("lib/prices.rb", "def round_price(price)\n  price.round(2)\nend\n"),
            ("scripts/run.rb", "require_relative \"../lib/prices\"\nround_price(5)\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "scripts/run.rb"),
        ["round_price lib/prices.rb:2"]
    );
}

#[test]
fn keeps_a_method_in_a_block_for_its_own_file() {
    let rental_test = "\
describe Rental do
  def open_rental
    Rental.new
  end

  it \"has a price\" do
    open_rental.price
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            ("app/models/rental.rb", "class Rental\n  def price\n    5\n  end\nend\n"),
            ("spec/models/rental_spec.rb", rental_test),
            (
                "spec/models/price_spec.rb",
                "describe Price do\n  it \"is low\" do\n    open_rental\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "spec/models/rental_spec.rb"),
        ["Rental app/models/rental.rb:3", "price app/models/rental.rb:7"]
    );
    assert!(list_calls(&read_result, "spec/models/price_spec.rb").is_empty());
    assert!(list_references(&read_result, "spec/models/price_spec.rb").is_empty());
}

#[test]
fn names_a_function_only_if_something_loads_its_file() {
    let function_code = "def sign_in(user)\n  user.token\nend\n";
    let read_result = read_files(
        "performance",
        &[
            (
                "config/initializers/prices.rb",
                "def round_price(price)\n  price.round(2)\nend\n",
            ),
            ("scripts/users.rb", function_code),
            ("spec/support/sign_in.rb", function_code),
            ("spec/models/user_spec.rb", "describe User do\n  sign_in(5)\nend\n"),
            ("lib/tasks/users.rake", "sign_in(5)\nround_price(5)\n"),
        ],
    );

    // a test loads the support files of the tests, and every file runs after the initializers
    assert_eq!(
        list_calls(&read_result, "spec/models/user_spec.rb"),
        ["sign_in spec/support/sign_in.rb:2"]
    );
    assert_eq!(
        list_calls(&read_result, "lib/tasks/users.rake"),
        ["round_price config/initializers/prices.rb:2"]
    );
}

#[test]
fn names_the_work_of_a_job_that_runs_at_once() {
    let job_path = "app/jobs/total_job.rb";
    let service_path = "app/services/close_day.rb";
    let service_text = "class CloseDay
  def call(ids)
    TotalJob.perform_later(ids.first)
    TotalJob.set(queue: :low).perform_later(ids.last)
    TotalJob.perform_now(ids.first)
    TotalJob.new(ids.last).perform_now
    ids.each { |id| TotalJob.perform_now(id) }
    ids.each { |id| TotalJob.perform_later(id) }
  end
end
";
    let job_text = "class TotalJob < ActiveJob::Base
  def perform(id)
    Rental.find(id).mark_paid
  end
end
";
    let mut source_files = RENTAL_FILES.to_vec();
    source_files.extend([(job_path, job_text), (service_path, service_text)]);
    let read_result = read_files("performance", &source_files);

    // expect a call for each run at once and only a reference for a job that waits in a queue
    assert_eq!(list_references(&read_result, service_path), [job_path]);
    assert_eq!(
        list_calls(&read_result, service_path),
        [
            "perform app/jobs/total_job.rb:5",
            "TotalJob app/jobs/total_job.rb:6",
            "perform app/jobs/total_job.rb:6",
            "perform app/jobs/total_job.rb:7"
        ]
    );
    assert_eq!(
        list_checks(&read_result, service_path),
        ["loopQuery:7 Ruby TotalJob.perform"]
    );
}
