//! Checks which links a Ruby file keeps if another batch has some of the linked files.

use crate::support::{list_calls, list_references, list_unresolved, read_files, read_selected};

/// Declares a controller, a model with a relation and a service.
const RENTAL_FILES: [(&str, &str); 5] = [
    (
        "app/controllers/rentals_controller.rb",
        "class RentalsController < ApplicationController\n  before_action :require_staff\n\n  def show\n    rental = Rental.find(params[:id])\n    RentalTotals.new(rental).total\n    rental.customer.email\n    rental.mark_paid\n  end\nend\n",
    ),
    (
        "app/models/customer.rb",
        "class Customer < ApplicationRecord\n  def email\n  end\nend\n",
    ),
    (
        "app/models/rental.rb",
        "class Rental < ApplicationRecord\n  include Payable\n  belongs_to :customer\nend\n",
    ),
    (
        "app/models/concerns/payable.rb",
        "module Payable\n  def mark_paid\n  end\nend\n",
    ),
    (
        "app/services/rental_totals.rb",
        "class RentalTotals\n  def total\n  end\nend\n",
    ),
];

#[test]
fn keeps_the_edges_to_the_files_of_another_batch() {
    let page_path = RENTAL_FILES[0].0;
    let selected_paths = RENTAL_FILES.map(|(file_path, _)| file_path);
    let whole_result = read_files("performance", &RENTAL_FILES);
    assert_eq!(
        list_references(&whole_result, page_path),
        [
            "app/models/concerns/payable.rb",
            "app/models/customer.rb",
            "app/models/rental.rb",
            "app/services/rental_totals.rb"
        ]
    );

    // the paths alone name the constants that the controller writes
    let page_result = read_selected("performance", &RENTAL_FILES[..1], &selected_paths);
    assert_eq!(
        list_references(&page_result, page_path),
        ["app/models/rental.rb", "app/services/rental_totals.rb"]
    );
    assert!(list_calls(&page_result, page_path).is_empty());
    assert!(list_unresolved(&page_result, page_path).is_empty());
}

#[test]
fn ends_the_links_of_a_value_at_the_batch() {
    let page_path = RENTAL_FILES[0].0;
    let selected_paths = RENTAL_FILES.map(|(file_path, _)| file_path);

    // leave out the class behind the relation and the concern
    let batch_files = [RENTAL_FILES[0], RENTAL_FILES[2], RENTAL_FILES[4]];
    let split_result = read_selected("performance", &batch_files, &selected_paths);
    assert_eq!(
        list_calls(&split_result, page_path),
        [
            "RentalTotals app/services/rental_totals.rb:6",
            "total app/services/rental_totals.rb:6"
        ]
    );

    // the model still names both files
    assert_eq!(
        list_references(&split_result, "app/models/rental.rb"),
        ["app/models/concerns/payable.rb", "app/models/customer.rb"]
    );
}
