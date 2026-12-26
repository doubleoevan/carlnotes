//! Checks the rows that code passes to view components, to helpers and to the parameters of other methods.

use source_reader::read_result::ReadResult;

use crate::projects::{CONTROLLER_PATH, SERVICE_PATH, find_check_lines, read_beside_models};
use crate::support::{list_calls, list_checks};

/// Names the page of the rentals.
const PAGE_PATH: &str = "app/views/rentals/index.html.erb";

/// Names the class of the component for one rental.
const COMPONENT_PATH: &str = "app/components/rental_row_component.rb";

/// Names the template of the component.
const COMPONENT_PAGE_PATH: &str = "app/components/rental_row_component.html.erb";

/// Prints the customer of the component's rental.
const COMPONENT_PAGE_TEXT: &str = "<p>\n  <%= @rental.customer.name %>\n</p>\n";

/// Keeps the rental that a page passes.
const COMPONENT_TEXT: &str = "class RentalRowComponent < ViewComponent::Base
  with_collection_parameter :rental

  def initialize(rental:)
    @rental = rental
  end

  def note_text
    @rental.note.text
  end
end
";

/// Reads the page of an action beside a component and other files.
fn read_page(query_text: &str, page_text: &str, other_files: &[(&str, &str)]) -> ReadResult {
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  def index\n    @rentals = {query_text}\n  end\nend\n"
    );
    let mut source_files = vec![(CONTROLLER_PATH, controller_text.as_str()), (PAGE_PATH, page_text)];
    source_files.extend(other_files);
    read_beside_models(&source_files)
}

/// Lists the lines of a file with a query for each row.
fn list_query_lines(read_result: &ReadResult, file_path: &str) -> Vec<usize> {
    find_check_lines(&list_checks(read_result, file_path), "loopQuery")
}

#[test]
fn makes_a_component_for_each_row_of_a_list() {
    let page_texts = [
        "<%= render RentalRowComponent.with_collection(@rentals) %>",
        "<%= render(RentalRowComponent.with_collection(@rentals, wide: true)) %>",
        "<% @rentals.each do |row| %><%= render RentalRowComponent.new(rental: row) %><% end %>",
    ];
    let component_files = [
        (COMPONENT_PATH, COMPONENT_TEXT),
        (COMPONENT_PAGE_PATH, COMPONENT_PAGE_TEXT),
    ];
    for page_text in page_texts {
        let read_result = read_page("Rental.limit(20)", page_text, &component_files);
        assert_eq!(list_query_lines(&read_result, COMPONENT_PATH), [9], "{page_text}");
        assert_eq!(list_query_lines(&read_result, COMPONENT_PAGE_PATH), [2], "{page_text}");

        // load both relations early
        let read_result = read_page(
            "Rental.includes(:customer, :note).limit(20)",
            page_text,
            &component_files,
        );
        assert_eq!(
            list_query_lines(&read_result, COMPONENT_PATH),
            [0_usize; 0],
            "{page_text}"
        );
        assert_eq!(
            list_query_lines(&read_result, COMPONENT_PAGE_PATH),
            [0_usize; 0],
            "{page_text}"
        );
    }
}

#[test]
fn takes_the_parameter_of_the_components_name_for_its_rows() {
    let component_text = "class RentalRowComponent < ViewComponent::Base
  attr_reader :rental_row

  def initialize(rental_row:, rental: nil)
    @rental_row = rental_row
    @rental = rental
  end
end
";
    let component_page_text = "<p>\n  <%= rental_row.customer.name %>\n  <%= @rental.customer.name %>\n</p>\n";
    let component_files = [
        (COMPONENT_PATH, component_text),
        (COMPONENT_PAGE_PATH, component_page_text),
    ];
    let page_text = "<%= render RentalRowComponent.with_collection(@rentals) %>";
    let read_result = read_page("Rental.limit(20)", page_text, &component_files);
    assert_eq!(list_query_lines(&read_result, COMPONENT_PAGE_PATH), [2]);
}

#[test]
fn takes_the_class_with_the_name_of_the_components_file() {
    let component_text = format!("class RowBase < ViewComponent::Base\nend\n\n{COMPONENT_TEXT}");
    let component_text = component_text.replace(
        "RentalRowComponent < ViewComponent::Base",
        "RentalRowComponent < RowBase",
    );
    let component_page_text = "<p>\n  <%= note_text %>\n  <%= rental_customer.name %>\n</p>\n";
    let component_text = component_text.replace(
        "  def note_text",
        "  def rental_customer = @rental.customer\n\n  def note_text",
    );
    let component_files = [
        (COMPONENT_PATH, component_text.as_str()),
        (COMPONENT_PAGE_PATH, component_page_text),
    ];

    // expect the methods of the component in its template
    let page_text = "<%= render RentalRowComponent.with_collection(@rentals) %>";
    let read_result = read_page("Rental.limit(20)", page_text, &component_files);
    assert_eq!(
        list_calls(&read_result, COMPONENT_PAGE_PATH),
        [
            "note_text app/components/rental_row_component.rb:2",
            "rental_customer app/components/rental_row_component.rb:3"
        ]
    );
}

#[test]
fn makes_one_component_for_one_row() {
    let page_text = "<%= render RentalRowComponent.new(rental: @rentals.first) %>";
    let component_files = [
        (COMPONENT_PATH, COMPONENT_TEXT),
        (COMPONENT_PAGE_PATH, COMPONENT_PAGE_TEXT),
    ];
    let read_result = read_page("Rental.limit(20)", page_text, &component_files);
    assert_eq!(list_query_lines(&read_result, COMPONENT_PATH), [0_usize; 0]);
    assert_eq!(list_query_lines(&read_result, COMPONENT_PAGE_PATH), [0_usize; 0]);
}

#[test]
fn asks_whether_the_row_of_a_helper_brings_its_relations() {
    let helper_text = "module RentalsHelper
  def customer_link(rental)
    link_to rental.customer.name, rental
  end

  def bike_count(rental, unit: nil)
    pluralize(rental.bikes.count, unit)
  end

  def number_label(rental)
    \"R-#{rental.number}\"
  end
end
";
    let page_text = "<% @rentals.each do |row| %>
  <%= customer_link(row) %>
  <%= bike_count(row, unit: \"bike\") %>
  <%= number_label(row) %>
<% end %>
";
    let helper_files = [("app/helpers/rentals_helper.rb", helper_text)];
    let read_result = read_page("Rental.limit(20)", page_text, &helper_files);
    assert_eq!(list_query_lines(&read_result, PAGE_PATH), [2, 3]);

    // load both relations early, which does not help a count
    let read_result = read_page("Rental.includes(:customer, :bikes).limit(20)", page_text, &helper_files);
    assert_eq!(list_query_lines(&read_result, PAGE_PATH), [3]);
}

#[test]
fn gives_a_parameter_the_class_that_its_callers_pass() {
    let service_text = "class RentalReport
  def write_all
    write_bikes(Rental.find(4))
  end

  private

  def write_bikes(rental)
    rental.bikes.each { |bike| puts bike.brand.name }
  end

  def write_other(order)
    order.bikes.each { |bike| puts bike.brand.name }
  end
end
";
    let read_result = read_beside_models(&[(SERVICE_PATH, service_text)]);
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        ["loopQuery:9 Ruby Bike.brand, with rows from RentalReport.write_all"]
    );
}

#[test]
fn gives_a_property_the_rows_of_its_constructor() {
    let service_text = "class RentalReport
  def initialize(rentals, title:)
    @rentals = rentals
    @title = title
  end

  def write_all
    @rentals.each { |rental| puts rental.customer.name }
  end
end
";
    let job_text =
        "class ReportJob\n  def perform\n    RentalReport.new(Rental.limit(20), title: 1).write_all\n  end\nend\n";
    let read_result = read_beside_models(&[(SERVICE_PATH, service_text), ("app/jobs/report_job.rb", job_text)]);
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        ["loopQuery:8 Ruby Rental.customer, with rows from ReportJob.perform"]
    );
}
