//! Checks which class a constant of Ruby stands for.

use crate::support::{list_calls, list_references, list_unresolved, read_files};

/// Declares two classes with one name in two modules.
const TWO_INVOICES: [(&str, &str); 2] = [
    (
        "lib/billing/invoice.rb",
        "module Billing\n  class Invoice\n  end\nend\n",
    ),
    ("lib/invoice.rb", "class Invoice\nend\n"),
];

#[test]
fn takes_the_constant_of_the_innermost_scope() {
    let report_code = "\
module Billing
  class Report
    def draft
      Invoice.new
    end

    def copy
      ::Invoice.new
    end
  end
end
";
    let mut source_files = TWO_INVOICES.to_vec();
    source_files.push(("lib/billing/report.rb", report_code));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "lib/billing/report.rb"),
        ["Invoice lib/billing/invoice.rb:4", "Invoice lib/invoice.rb:8"]
    );
}

#[test]
fn opens_one_scope_for_a_compact_name() {
    let report_code = "class Billing::Report\n  def draft\n    Invoice.new\n  end\nend\n";
    let read_result = read_files(
        "performance",
        &[TWO_INVOICES[0], ("lib/billing/report.rb", report_code)],
    );

    // `Billing` is no scope of the class, so Ruby would raise an error for the name
    assert!(list_calls(&read_result, "lib/billing/report.rb").is_empty());
}

#[test]
fn finds_a_constant_of_the_parent_class() {
    let read_result = read_files(
        "performance",
        &[
            (
                "app/jobs/application_job.rb",
                "class ApplicationJob < ActiveJob::Base\n  class Retry\n  end\nend\n",
            ),
            (
                "app/jobs/rental_job.rb",
                "class RentalJob < ApplicationJob\n  def perform\n    Retry.new\n  end\nend\n",
            ),
            ("app/models/retry.rb", "class Retry\nend\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/jobs/rental_job.rb"),
        ["Retry app/jobs/application_job.rb:3"]
    );
}

#[test]
fn leaves_the_class_of_a_gem_out_of_the_unresolved_imports() {
    let client_code = "\
class RatesClient
  def fetch
    Faraday.new(url: \"https://rates.example.com\").get(\"/today\")
    Time.now
    Net::HTTP.get(uri)
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            ("Gemfile", "source \"https://rubygems.org\"\ngem \"faraday\"\n"),
            ("app/services/rates_client.rb", client_code),
        ],
    );
    assert!(list_references(&read_result, "app/services/rates_client.rb").is_empty());
    assert!(list_unresolved(&read_result, "app/services/rates_client.rb").is_empty());
}

#[test]
fn compares_names_in_their_exact_letter_case() {
    let read_result = read_files(
        "performance",
        &[
            ("lib/html_page.rb", "class HTMLPage\nend\n"),
            ("lib/book.rb", "HTMLPage.new\nHtmlpage.new\n"),
        ],
    );
    assert_eq!(list_calls(&read_result, "lib/book.rb"), ["HTMLPage lib/html_page.rb:1"]);
}

#[test]
fn gives_no_call_for_a_constant_that_two_files_can_hold() {
    let read_result = read_files(
        "performance",
        &[
            ("scripts/daily.rb", "class Report\n  def run\n  end\nend\n"),
            ("scripts/weekly.rb", "class Report\n  def print\n  end\nend\n"),
            ("scripts/all.rb", "Report.new.print\n"),
        ],
    );

    // the class has two parts, and no rule says which file is the main one
    assert_eq!(
        list_calls(&read_result, "scripts/all.rb"),
        ["print scripts/weekly.rb:1"]
    );
    assert_eq!(list_references(&read_result, "scripts/all.rb"), ["scripts/weekly.rb"]);
}

#[test]
fn reads_the_full_name_of_a_class_inside_its_own_module() {
    let view_code = "\
module Shop
  class Shop::View
    class Shop::Error
    end

    def draw
      Panel.new
    end
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            ("lib/shop/panel.rb", "module Shop\n  class Panel\n  end\nend\n"),
            ("lib/shop/view.rb", view_code),
            ("lib/run.rb", "Shop::View.new.draw\nShop::Error.new\n"),
        ],
    );

    // Ruby finds `Shop` around the class, so the class is no `Shop::Shop::View`
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "View lib/shop/view.rb:1",
            "draw lib/shop/view.rb:1",
            "Error lib/shop/view.rb:2"
        ]
    );
    assert_eq!(
        list_calls(&read_result, "lib/shop/view.rb"),
        ["Panel lib/shop/panel.rb:7"]
    );
}

#[test]
fn finds_a_constant_that_another_file_adds_to_a_module() {
    let read_result = read_files(
        "performance",
        &[
            ("lib/shop.rb", "module Shop\n  def self.open\n  end\nend\n"),
            ("lib/settings.rb", "class Settings\nend\n"),
            (
                "lib/setup.rb",
                "Shop::Config = Settings.new\nShop::MAXIMUM_BIKES = 40\n",
            ),
            ("lib/names.rb", "Shop::Config\n"),
            ("lib/limits.rb", "Shop::MAXIMUM_BIKES\n"),
        ],
    );
    for file_path in ["lib/names.rb", "lib/limits.rb"] {
        assert_eq!(
            list_references(&read_result, file_path),
            ["lib/setup.rb"],
            "{file_path}"
        );
    }
}
