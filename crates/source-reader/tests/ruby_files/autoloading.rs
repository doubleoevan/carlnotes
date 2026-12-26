//! Checks which file a constant loads by the rules of Zeitwerk.

use crate::support::{list_calls, list_references, list_unresolved, read_files, read_selected};

#[test]
fn finds_a_file_by_the_constant_that_its_path_names() {
    let page_code = "class PagesController\n  def show\n    Billing::InvoiceTotals.new.sum\n  end\nend\n";
    let totals_code = "module Billing\n  class InvoiceTotals\n    def sum\n    end\n  end\nend\n";
    let page_file = ("app/controllers/pages_controller.rb", page_code);
    let totals_file = ("app/services/billing/invoice_totals.rb", totals_code);

    // resolve the constant in one read and with the other file in another batch
    let whole_result = read_files("performance", &[page_file, totals_file]);
    let split_result = read_selected("performance", &[page_file], &[page_file.0, totals_file.0]);
    for read_result in [&whole_result, &split_result] {
        assert_eq!(list_references(read_result, page_file.0), [totals_file.0]);
        assert!(list_unresolved(read_result, page_file.0).is_empty());
    }
    assert_eq!(
        list_calls(&whole_result, page_file.0),
        [
            "InvoiceTotals app/services/billing/invoice_totals.rb:3",
            "sum app/services/billing/invoice_totals.rb:3"
        ]
    );
    assert!(list_calls(&split_result, page_file.0).is_empty());
}

#[test]
fn leaves_out_a_file_that_declares_another_constant() {
    let page_file = (
        "app/controllers/pages_controller.rb",
        "class PagesController\n  def show\n    Regular::SendDigest\n  end\nend\n",
    );
    let digest_path = "app/jobs/regular/send_digest.rb";
    let digest_code = "module Jobs\n  class SendDigest\n  end\nend\n";
    let read_result = read_files("performance", &[page_file, (digest_path, digest_code)]);
    assert!(list_references(&read_result, page_file.0).is_empty());

    // a file with no constant at all, or one of another batch, can still be the one
    let empty_result = read_files(
        "performance",
        &[page_file, (digest_path, "# frozen_string_literal: true\n")],
    );
    let split_result = read_selected("performance", &[page_file], &[page_file.0, digest_path]);
    assert_eq!(list_references(&empty_result, page_file.0), [digest_path]);
    assert_eq!(list_references(&split_result, page_file.0), [digest_path]);
}

#[test]
fn finds_a_file_whose_constant_holds_an_acronym() {
    let inflections_code = "\
ActiveSupport::Inflector.inflections(:en) do |inflect|
  inflect.acronym \"API\"
  inflect.acronym \"HTML\"
end
";
    let page_path = "app/controllers/pages_controller.rb";
    let read_result = read_selected(
        "performance",
        &[
            ("config/initializers/inflections.rb", inflections_code),
            (
                page_path,
                "class PagesController\n  def show\n    API::HTMLReport.new\n  end\nend\n",
            ),
        ],
        &[
            "config/initializers/inflections.rb",
            page_path,
            "app/services/api/html_report.rb",
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["app/services/api/html_report.rb"]
    );
}

#[test]
fn gives_a_concerns_folder_and_a_collapsed_folder_no_name() {
    let loader_code = "Rails.autoloaders.main.collapse(\"app/services/rentals/actions\")\n";
    let rental_code = "class Rental\n  include Payable\n\n  def close\n    Rentals::Close.new\n  end\nend\n";
    let read_result = read_selected(
        "performance",
        &[
            ("config/initializers/loaders.rb", loader_code),
            ("app/models/rental.rb", rental_code),
        ],
        &[
            "config/initializers/loaders.rb",
            "app/models/rental.rb",
            "app/models/concerns/payable.rb",
            "app/services/rentals/actions/close.rb",
        ],
    );
    assert_eq!(
        list_references(&read_result, "app/models/rental.rb"),
        [
            "app/models/concerns/payable.rb",
            "app/services/rentals/actions/close.rb"
        ]
    );
}

#[test]
fn starts_a_folder_at_the_module_that_its_loader_names() {
    let loader_code = "loader = Zeitwerk::Loader.new\nloader.push_dir(\"app/api\", namespace: Api)\n";
    let page_path = "lib/pages.rb";
    let read_result = read_selected(
        "performance",
        &[("config/loader.rb", loader_code), (page_path, "Api::Rentals.new\n")],
        &["config/loader.rb", page_path, "app/api/rentals.rb"],
    );
    assert_eq!(list_references(&read_result, page_path), ["app/api/rentals.rb"]);
}

#[test]
fn reads_the_folders_that_the_configuration_adds() {
    let settings_code = "\
module Fleet
  class Application < Rails::Application
    config.autoload_paths += %W[#{config.root}/domain]
    config.eager_load_paths << Rails.root.join(\"packages\", \"pricing\")
  end
end
";
    let page_path = "app/controllers/pages_controller.rb";
    let page_code = "class PagesController\n  def show\n    [Rentals::Total, Prices::Daily]\n  end\nend\n";
    let read_result = read_selected(
        "performance",
        &[("config/application.rb", settings_code), (page_path, page_code)],
        &[
            "config/application.rb",
            page_path,
            "domain/rentals/total.rb",
            "packages/pricing/prices/daily.rb",
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["domain/rentals/total.rb", "packages/pricing/prices/daily.rb"]
    );
}

#[test]
fn takes_the_file_of_its_own_pack_first() {
    let read_result = read_files(
        "performance",
        &[
            ("Gemfile", "source \"https://rubygems.org\"\ngem \"rails\"\n"),
            (
                "config/application.rb",
                "module Fleet\n  class Application < Rails::Application\n  end\nend\n",
            ),
            (
                "engines/billing/billing.gemspec",
                "Gem::Specification.new do |spec|\n  spec.name = \"billing\"\nend\n",
            ),
            ("engines/billing/app/models/invoice.rb", "class Invoice\nend\n"),
            ("packs/fleet/package.yml", "enforce_dependencies: true\n"),
            ("packs/fleet/app/models/invoice.rb", "class Invoice\nend\n"),
            (
                "packs/fleet/app/services/close_rental.rb",
                "class CloseRental\n  def call\n    Invoice.new\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "packs/fleet/app/services/close_rental.rb"),
        ["packs/fleet/app/models/invoice.rb"]
    );
}

#[test]
fn takes_a_folder_without_a_file_for_a_module() {
    let page_path = "app/controllers/pages_controller.rb";
    let read_result = read_files(
        "performance",
        &[
            (
                page_path,
                "class PagesController\n  def show\n    Reports::Daily.new\n    Reports\n  end\nend\n",
            ),
            ("app/services/reports/daily.rb", "class Reports::Daily\nend\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, page_path),
        ["app/services/reports/daily.rb"]
    );
    assert!(list_unresolved(&read_result, page_path).is_empty());
}

#[test]
fn reports_a_constant_that_the_project_should_hold() {
    let page_path = "app/controllers/pages_controller.rb";
    let page_code = "\
class PagesController
  def show
    Billing::Refund.new
    Billing::VERSION
    Faraday::Missing
  end
end
";
    let invoice_file = (
        "app/models/billing/invoice.rb",
        "module Billing\n  class Invoice\n  end\nend\n",
    );
    let read_result = read_files("performance", &[(page_path, page_code), invoice_file]);
    assert_eq!(
        list_unresolved(&read_result, page_path),
        ["Billing::Refund (generated or missing type)"]
    );

    // another batch can hold the class
    let split_result = read_selected(
        "performance",
        &[(page_path, page_code), invoice_file],
        &[page_path, invoice_file.0, "app/models/billing/refund.rb"],
    );
    assert!(list_unresolved(&split_result, page_path).is_empty());
}
