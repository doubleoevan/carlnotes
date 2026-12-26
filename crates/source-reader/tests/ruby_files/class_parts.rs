//! Checks a class or a module that several files open.

use source_reader::read_result::ReadResult;

use crate::support::{list_calls, list_checks, list_references, read_files};

#[test]
fn reads_the_methods_of_every_part() {
    let page_path = "app/controllers/rentals_controller.rb";
    let page_code = "\
class RentalsController < ApplicationController
  def show
    Rental.find(params[:id]).late?
    Rental.new.total
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            (page_path, page_code),
            (
                "app/models/rental.rb",
                "class Rental < ApplicationRecord\n  def total\n    5\n  end\nend\n",
            ),
            (
                "lib/extensions/rental.rb",
                "class Rental\n  def late?\n    due_on < Date.current\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, page_path),
        [
            "late? lib/extensions/rental.rb:3",
            "Rental app/models/rental.rb:4",
            "total app/models/rental.rb:4"
        ]
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["app/models/rental.rb", "lib/extensions/rental.rb"]
    );
}

#[test]
fn runs_the_subclass_method_in_place_of_one_that_a_later_part_declares() {
    let page_path = "app/controllers/rentals_controller.rb";
    let source_files = [
        (
            page_path,
            "class RentalsController < ApplicationController\n  def index\n    Rental.limit(20).each { |rental| rental.total }\n  end\nend\n",
        ),
        ("Gemfile", "gem \"rails\"\n"),
        ("app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"),
        (
            "lib/extensions/rental.rb",
            "class Rental\n  def total\n    5\n  end\nend\n",
        ),
        (
            "app/models/late_rental.rb",
            "class LateRental < Rental\n  def total\n    Invoice.where(open: true).count\n  end\nend\n",
        ),
        ("app/models/invoice.rb", "class Invoice < ApplicationRecord\nend\n"),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(list_checks(&read_result, page_path), ["loopQuery:3 Ruby Rental.total"]);
}

/// Reads a module that 40 files open, of which the listed ones give it a function of its own.
fn read_shared_module(function_parts: &[usize]) -> ReadResult {
    let part_files: Vec<(String, String)> = (0..40)
        .map(|part_index| {
            let setup_code = if function_parts.contains(&part_index) {
                "  def self.configure\n    yield self\n  end\n"
            } else {
                ""
            };

            // give each file a class of its own
            let part_code = format!("module Fleet\n{setup_code}  class Part{part_index}\n  end\nend\n");
            (format!("lib/fleet/part{part_index}.rb"), part_code)
        })
        .collect();

    // add a file that calls the function and one that only names the module
    let mut source_files: Vec<(&str, &str)> = part_files
        .iter()
        .map(|(file_path, source_text)| (file_path.as_str(), source_text.as_str()))
        .collect();
    source_files.push(("config/fleet.rb", "Fleet.configure do |config|\nend\n"));
    source_files.push(("config/names.rb", "Fleet.name\n"));
    read_files("performance", &source_files)
}

#[test]
fn names_the_one_file_with_something_of_the_modules_own() {
    let read_result = read_shared_module(&[7]);
    assert_eq!(
        list_calls(&read_result, "config/fleet.rb"),
        ["configure lib/fleet/part7.rb:1"]
    );
    for file_path in ["config/fleet.rb", "config/names.rb"] {
        assert_eq!(
            list_references(&read_result, file_path),
            ["lib/fleet/part7.rb"],
            "{file_path}"
        );
    }
}

#[test]
fn names_no_file_for_a_module_that_every_file_opens() {
    let read_result = read_shared_module(&[]);
    for file_path in ["config/fleet.rb", "config/names.rb"] {
        assert!(list_references(&read_result, file_path).is_empty(), "{file_path}");
    }

    // two files with a function leave no main one either
    let read_result = read_shared_module(&[7, 8]);
    assert!(list_references(&read_result, "config/names.rb").is_empty());
}

#[test]
fn names_no_file_for_a_class_of_ruby_or_a_gem_that_a_file_opens() {
    let read_result = read_files(
        "performance",
        &[
            ("Gemfile", "source \"https://rubygems.org\"\ngem \"rack-attack\"\n"),
            (
                "config/initializers/extensions.rb",
                "class String\n  def shout\n    upcase\n  end\nend\n\nmodule Rack\n  def self.limits\n  end\nend\n",
            ),
            ("lib/limits.rb", "String.new\nRack::Attack.throttle\nRack.name\n"),
        ],
    );
    assert!(list_references(&read_result, "lib/limits.rb").is_empty());
}

#[test]
fn reads_what_each_part_includes() {
    let read_result = read_files(
        "performance",
        &[
            (
                "app/models/rental.rb",
                "class Rental < ApplicationRecord\n  include Payable\n  prepend Audited\n  extend Searchable\nend\n",
            ),
            (
                "app/models/concerns/payable.rb",
                "module Payable\n  def pay\n  end\nend\n",
            ),
            (
                "app/models/concerns/audited.rb",
                "module Audited\n  def audit\n  end\nend\n",
            ),
            (
                "app/models/concerns/searchable.rb",
                "module Searchable\n  def search(text)\n  end\nend\n",
            ),
            (
                "config/initializers/rental.rb",
                "Rental.include Exportable\nclass Rental\n  include Priced\nend\n",
            ),
            ("lib/priced.rb", "module Priced\n  def price\n  end\nend\n"),
            (
                "lib/run.rb",
                "rental = Rental.new\nrental.pay\nrental.audit\nrental.price\nRental.search(\"red\")\nrental.search(\"red\")\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "Rental app/models/rental.rb:1",
            "pay app/models/concerns/payable.rb:2",
            "audit app/models/concerns/audited.rb:3",
            "price lib/priced.rb:4",
            "search app/models/concerns/searchable.rb:5"
        ]
    );
}
