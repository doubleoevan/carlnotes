//! Checks the modules that an application and its engines both open.

use crate::support::{list_calls, list_references, read_files};

/// Declares a gem of the repository.
const GEM_CODE: &str = "Gem::Specification.new do |spec|\nend\n";

/// Opens the modules of the application in an engine and names constants that the engine does not declare.
const INVOICES_CODE: &str = "\
module Fleet
  module Pricing
    class Invoices
      def total
        Rates.new
        Fleet::Pricing::CURRENCY
        Fleet::Report.new
      end
    end
  end
end
";

#[test]
fn finds_a_constant_of_the_application_in_a_module_that_an_engine_opens() {
    let invoices_path = "engines/billing/lib/fleet/pricing/invoices.rb";
    let read_result = read_files(
        "performance",
        &[
            ("Gemfile", "gem \"billing\", path: \"engines/billing\"\n"),
            (
                "lib/fleet/pricing.rb",
                "module Fleet\n  module Pricing\n    CURRENCY = \"EUR\"\n  end\nend\n",
            ),
            (
                "lib/fleet/pricing/rates.rb",
                "module Fleet\n  module Pricing\n    class Rates\n    end\n  end\nend\n",
            ),
            ("lib/fleet/report.rb", "module Fleet\n  class Report\n  end\nend\n"),
            ("engines/billing/billing.gemspec", GEM_CODE),
            (invoices_path, INVOICES_CODE),
        ],
    );
    assert_eq!(
        list_references(&read_result, invoices_path),
        [
            "lib/fleet/pricing.rb",
            "lib/fleet/pricing/rates.rb",
            "lib/fleet/report.rb"
        ]
    );
    assert_eq!(
        list_calls(&read_result, invoices_path),
        ["Rates lib/fleet/pricing/rates.rb:5", "Report lib/fleet/report.rb:7"]
    );
}

#[test]
fn leaves_out_a_constant_that_two_other_projects_declare() {
    let invoices_path = "engines/billing/lib/fleet/pricing/invoices.rb";
    let rates_code = "module Fleet\n  module Pricing\n    class Rates\n    end\n  end\nend\n";
    let read_result = read_files(
        "performance",
        &[
            ("engines/billing/billing.gemspec", GEM_CODE),
            ("engines/summer/summer.gemspec", GEM_CODE),
            ("engines/winter/winter.gemspec", GEM_CODE),
            ("engines/summer/lib/fleet/pricing/rates.rb", rates_code),
            ("engines/winter/lib/fleet/pricing/rates.rb", rates_code),
            (invoices_path, INVOICES_CODE),
        ],
    );
    assert!(list_references(&read_result, invoices_path).is_empty());
}
