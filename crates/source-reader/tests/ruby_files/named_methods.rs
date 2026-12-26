//! Checks the methods that Ruby code names by a symbol, and the calls whose method is known only while the code runs.

use crate::projects::list_check_lines;
use crate::support::{list_calls, list_checks, list_references, read_files};

/// Declares a parent controller and a concern with the methods that a symbol can name.
const PARENT_FILES: [(&str, &str); 2] = [
    (
        "app/controllers/application_controller.rb",
        "class ApplicationController < ActionController::Base\n  include Auditing\n\n  def require_staff\n  end\n\n  def show_error(error)\n  end\n\n  def open_count\n  end\nend\n",
    ),
    (
        "app/controllers/concerns/auditing.rb",
        "module Auditing\n  def write_audit\n  end\nend\n",
    ),
];

#[test]
fn names_the_methods_of_filters_and_handlers() {
    let page_path = "app/controllers/rentals_controller.rb";
    let page_code = "\
class RentalsController < ApplicationController
  before_action :require_staff, only: [:index]
  after_action :write_audit
  rescue_from ActiveRecord::RecordNotFound, with: :show_error
  helper_method :open_count
  before_action :load_rental

  private

  def load_rental
  end
end
";
    let mut source_files = PARENT_FILES.to_vec();
    source_files.push((page_path, page_code));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, page_path),
        [
            "require_staff app/controllers/application_controller.rb:2",
            "write_audit app/controllers/concerns/auditing.rb:3",
            "show_error app/controllers/application_controller.rb:4",
            "open_count app/controllers/application_controller.rb:5"
        ]
    );
}

#[test]
fn names_a_method_that_is_called_by_its_name() {
    let run_code = "\
rental = Rental.new
rental.send(:close)
rental.public_send(\"open\")
rental.try(:total)
rental.method(:total)
Rental.where(late: true).map(&:total)
rental.send(\"#{name}_total\")
rental.try(:missing)
";
    let read_result = read_files(
        "performance",
        &[
            (
                "app/models/rental.rb",
                "class Rental < ActiveRecord::Base\n  validate :check_dates\n\n  def close\n  end\n\n  def open\n  end\n\n  def total\n  end\n\n  def check_dates\n  end\nend\n",
            ),
            ("lib/run.rb", run_code),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "Rental app/models/rental.rb:1",
            "close app/models/rental.rb:2",
            "open app/models/rental.rb:3",
            "total app/models/rental.rb:4",
            "total app/models/rental.rb:5",
            "total app/models/rental.rb:6"
        ]
    );
}

#[test]
fn runs_a_method_for_each_item_only_if_the_code_names_it() {
    let service_text = "\
class RentalReport
  def write_all(customer)
    customer.numbers.each(&method(:find_number))
    customer.numbers.each(&public_method(:find_number))
    customer.numbers.each(&find_block)
  end

  def find_number(number)
    Rental.find_by(number: number)
  end

  # runs its query once and returns the block
  def find_block
    Rental.find_by(number: 1)
    ->(number) { number }
  end
end
";
    assert_eq!(list_check_lines(service_text, "loopQuery"), [3, 4]);
}

/// Reads a model whose methods come from `declaring_code` with a script that calls them.
fn read_hidden_call(declaring_code: &str, calling_code: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
    let rental_code = format!("class Rental\n{declaring_code}\n  def total\n  end\nend\n");
    let run_code = format!("rental = Rental.new\nrental.total\n{calling_code}\n");
    let read_result = read_files(
        "performance",
        &[
            ("lib/rental.rb", rental_code.as_str()),
            ("lib/run.rb", run_code.as_str()),
        ],
    );
    let to_texts = |listed_references: Vec<&str>| listed_references.into_iter().map(str::to_owned).collect();
    (
        list_calls(&read_result, "lib/run.rb"),
        to_texts(list_references(&read_result, "lib/run.rb")),
        list_checks(&read_result, "lib/run.rb"),
    )
}

#[test]
fn gives_a_call_with_a_hidden_target_no_edge() {
    // each pair holds the code of the class and the call that reaches it only at run time
    let hidden_calls = [
        (
            "  STATES.each { |state| define_method(\"#{state}?\") { status == state } }",
            "rental.open?",
        ),
        (
            "  def method_missing(name, *arguments)\n    arguments.first\n  end",
            "rental.open_total",
        ),
        ("", "rental.send(params[:name])"),
        ("", "Object.const_get(params[:name]).new.total"),
        ("", "params[:name].constantize.new.total"),
        ("", "eval(\"rental.missing\")"),
        ("  class_eval \"def daily; end\"", "rental.daily"),
        ("  instance_eval \"def weekly; end\"", "rental.weekly"),
    ];
    for (declaring_code, calling_code) in hidden_calls {
        let (method_calls, file_references, found_checks) = read_hidden_call(declaring_code, calling_code);
        assert_eq!(
            method_calls,
            ["Rental lib/rental.rb:1", "total lib/rental.rb:2"],
            "{calling_code}"
        );
        assert_eq!(file_references, ["lib/rental.rb"], "{calling_code}");
        assert!(found_checks.is_empty(), "{calling_code}: {found_checks:?}");
    }
}

#[test]
fn reads_the_blocks_that_run_in_a_class() {
    let declaring_code = "\
  included do
    def ready
    end
  end";
    let (method_calls, ..) = read_hidden_call(declaring_code, "rental.ready");
    assert_eq!(
        method_calls,
        [
            "Rental lib/rental.rb:1",
            "total lib/rental.rb:2",
            "ready lib/rental.rb:3"
        ]
    );

    // the class of `class_eval` with a block can stand in another file
    let read_result = read_files(
        "performance",
        &[
            ("lib/rental.rb", "class Rental\nend\n"),
            ("lib/late.rb", "Rental.class_eval do\n  def late?\n  end\nend\n"),
            ("lib/run.rb", "Rental.new.late?\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        ["Rental lib/rental.rb:1", "late? lib/late.rb:1"]
    );
}

#[test]
fn leaves_out_the_methods_of_a_refinement() {
    let read_result = read_files(
        "performance",
        &[
            (
                "lib/money_text.rb",
                "module MoneyText\n  refine Rental do\n    def to_money\n    end\n  end\nend\n",
            ),
            ("lib/rental.rb", "class Rental\nend\n"),
            ("lib/run.rb", "using MoneyText\nRental.new.to_money\n"),
        ],
    );
    assert_eq!(list_calls(&read_result, "lib/run.rb"), ["Rental lib/rental.rb:2"]);
}
