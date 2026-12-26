//! Checks what the files that different threads link find in each other.

use crate::projects::add_model_files;
use crate::support::{list_checks, read_on_threads};
use crate::thread_reads::assert_same_on_threads;

/// Holds an app whose files pass rows and calls to each other in both directions of the path order. The threads split
/// the files in that order.
const APP_FILES: [(&str, &str); 7] = [
    (
        "app/controllers/bikes_controller.rb",
        "class BikesController < ApplicationController
  def index
    @bikes = Bike.includes(:brand).limit(20)
  end
end
",
    ),
    (
        "app/controllers/rentals_controller.rb",
        "class RentalsController < ApplicationController
  def index
    @rentals = Rental.includes(:customer).limit(20)
  end

  def late
    @rentals = Rental.includes(:shop, bikes: :brand).limit(20)
    render :index
  end
end
",
    ),
    (
        "app/services/late_fees.rb",
        "class LateFees
  def add_all(rentals)
    rentals.each { |rental| add_one(rental) }
  end

  def add_one(rental)
    Invoice.where(rental: rental).count + rental.bikes.size
  end
end
",
    ),
    (
        "app/views/bikes/_bike.html.erb",
        "<p><%= bike.brand.name %></p>\n<p><%= bike.category.name %></p>\n",
    ),
    (
        "app/views/bikes/index.html.erb",
        "<% @bikes.each do |bike| %>\n  <%= render \"bikes/bike\", bike: bike %>\n<% end %>\n",
    ),
    (
        "app/views/rentals/index.html.erb",
        "<% @rentals.each do |rental| %>
  <%= rental.customer.name %>
  <%= rental.shop.name %>
  <% rental.bikes.each do |bike| %>
    <%= render \"bikes/bike\", bike: bike %>
  <% end %>
<% end %>
",
    ),
    (
        "lib/fee_import.rb",
        "class FeeImport
  def run
    fees = LateFees.new
    Rental.includes(:bikes).limit(50).each { |rental| fees.add_one(rental) }
    fees.add_all(Rental.includes(:note).limit(50))
  end
end
",
    ),
];

#[test]
fn finds_the_same_on_any_number_of_threads() {
    assert_same_on_threads(&add_model_files(&APP_FILES));
}

#[test]
fn passes_rows_between_the_files_of_two_threads() {
    let app_files = add_model_files(&APP_FILES);
    let app_paths: Vec<&str> = app_files.iter().map(|(file_path, _)| *file_path).collect();
    let read_result = read_on_threads(2, "performance", &app_files, &app_paths, &[]);

    // find each relation that an action does not load, and name that action
    assert_eq!(
        list_checks(&read_result, "app/views/rentals/index.html.erb"),
        [
            "loopQuery:2 Ruby Rental.customer, with rows from RentalsController.late",
            "loopQuery:3 Ruby Rental.shop, with rows from RentalsController.index",
            "loopQuery:4 Ruby Rental.bikes.each, with rows from RentalsController.index",
        ]
    );
    assert_eq!(
        list_checks(&read_result, "app/views/bikes/_bike.html.erb"),
        [
            "loopQuery:1 Ruby Bike.brand, with rows from RentalsController.index",
            "loopQuery:2 Ruby Bike.category, with rows from BikesController.index",
        ]
    );

    // find the calls of a method that runs a query for each row
    for (file_path, call_line) in [("app/services/late_fees.rb", 3), ("lib/fee_import.rb", 4)] {
        assert_eq!(
            list_checks(&read_result, file_path),
            [format!("loopQuery:{call_line} Ruby LateFees.add_one")],
            "{file_path}"
        );
    }
}
