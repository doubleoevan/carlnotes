//! Checks the methods and the constants that one file passes on to another.

use crate::support::{list_calls, list_references, read_files};

/// Declares a customer and a shop.
const RELATED_FILES: [(&str, &str); 3] = [
    (
        "app/models/application_record.rb",
        "class ApplicationRecord < ActiveRecord::Base\nend\n",
    ),
    (
        "app/models/customer.rb",
        "class Customer < ApplicationRecord\n  def email\n  end\nend\n",
    ),
    ("app/models/shop.rb", "class Shop < ApplicationRecord\nend\n"),
];

#[test]
fn names_the_file_that_delegates_a_method() {
    let rental_code = "\
class Rental < ApplicationRecord
  belongs_to :customer
  belongs_to :shop
  delegate :email, to: :customer
  delegate :name, :city, to: :customer, prefix: true
  delegate :phone, to: :shop, prefix: :pickup
  delegate_missing_to :shop
end
";
    let mailer_code = "\
class RentalMailer < ApplicationMailer
  def receipt
    rental = Rental.find(params[:id])
    mail(to: rental.email)
    rental.customer_name
    rental.pickup_phone
    rental.phone
    rental.opening_hours
  end
end
";
    let mut source_files = RELATED_FILES.to_vec();
    source_files.push(("app/models/rental.rb", rental_code));
    source_files.push(("app/mailers/rental_mailer.rb", mailer_code));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "app/mailers/rental_mailer.rb"),
        [
            "email app/models/rental.rb:4",
            "customer_name app/models/rental.rb:5",
            "pickup_phone app/models/rental.rb:6"
        ]
    );
    assert_eq!(
        list_references(&read_result, "app/models/rental.rb"),
        [
            "app/models/application_record.rb",
            "app/models/customer.rb",
            "app/models/shop.rb"
        ]
    );
}

#[test]
fn names_the_file_that_forwards_a_method() {
    let summary_code = "\
class RentalSummary
  extend Forwardable
  def_delegators :@totals, :net, :gross
  def_delegator :@totals, :tax, :sales_tax
  alias_method :price, :gross
  alias cost gross

  def initialize(rental)
    @totals = RentalTotals.new(rental)
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            ("app/services/rental_summary.rb", summary_code),
            (
                "app/services/rental_totals.rb",
                "class RentalTotals\n  def net\n  end\n\n  def gross\n  end\nend\n",
            ),
            (
                "lib/run.rb",
                "summary = RentalSummary.new(rental)\nsummary.net\nsummary.sales_tax\nsummary.price\nsummary.cost\nsummary.tax\n",
            ),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "RentalSummary app/services/rental_summary.rb:1",
            "net app/services/rental_summary.rb:2",
            "sales_tax app/services/rental_summary.rb:3",
            "price app/services/rental_summary.rb:4",
            "cost app/services/rental_summary.rb:5"
        ]
    );
    assert_eq!(
        list_references(&read_result, "app/services/rental_summary.rb"),
        ["app/services/rental_totals.rb"]
    );
}

#[test]
fn names_the_concern_that_adds_a_class_method() {
    let concern_code = "\
module Searchable
  extend ActiveSupport::Concern

  class_methods do
    def search(text)
      where(\"name like ?\", text)
    end
  end
end
";
    let old_concern_code = "\
module Sortable
  def self.included(base)
    base.extend(ClassMethods)
  end

  module ClassMethods
    def sorted
    end
  end
end
";
    let mut source_files = RELATED_FILES.to_vec();
    source_files.push(("app/models/concerns/searchable.rb", concern_code));
    source_files.push(("app/models/concerns/sortable.rb", old_concern_code));
    source_files.push((
        "app/models/rental.rb",
        "class Rental < ApplicationRecord\n  include Searchable\n  include Sortable\nend\n",
    ));
    source_files.push(("lib/run.rb", "Rental.search(\"red\")\nRental.sorted\n"));
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "search app/models/concerns/searchable.rb:1",
            "sorted app/models/concerns/sortable.rb:2"
        ]
    );
}

#[test]
fn follows_a_constant_that_takes_a_class() {
    let read_result = read_files(
        "performance",
        &[
            ("lib/rental_totals.rb", "class RentalTotals\n  def total\n  end\nend\n"),
            ("lib/legacy_totals.rb", "LegacyTotals = RentalTotals\n"),
            ("lib/run.rb", "LegacyTotals.new(rental).total\n"),
        ],
    );

    // the call names the class itself with the file that gives it the other name
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        ["RentalTotals lib/legacy_totals.rb:1", "total lib/rental_totals.rb:1"]
    );
    assert_eq!(
        list_references(&read_result, "lib/legacy_totals.rb"),
        ["lib/rental_totals.rb"]
    );
}

#[test]
fn reads_the_functions_of_a_module() {
    let read_result = read_files(
        "performance",
        &[
            (
                "lib/prices.rb",
                "module Prices\n  extend self\n\n  def round_up(price)\n  end\nend\n",
            ),
            (
                "lib/rates.rb",
                "module Rates\n  module_function\n\n  def today\n  end\nend\n",
            ),
            (
                "lib/fleet.rb",
                "module Fleet\n  class << self\n    def size\n    end\n  end\nend\n",
            ),
            ("lib/run.rb", "Prices.round_up(5)\nRates.today\nFleet.size\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "round_up lib/prices.rb:1",
            "today lib/rates.rb:2",
            "size lib/fleet.rb:3"
        ]
    );
}
