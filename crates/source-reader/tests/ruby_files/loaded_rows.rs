//! Checks which relations the rows of a query bring, so that reading one runs no further query.

use crate::projects::{SERVICE_PATH, find_check_lines, list_check_lines, read_beside_models};
use crate::support::list_checks;

/// Lists the lines of the queries that run for each row of a service's loops.
fn list_loop_queries(service_text: &str) -> Vec<usize> {
    list_check_lines(service_text, "loopQuery")
}

#[test]
fn follows_nested_relations() {
    let service_text = "class RentalReport
  def write_all
    Rental.includes(:customer, bikes: :brand).limit(20).each do |rental|
      puts rental.customer.name
      rental.bikes.each do |bike|
        puts bike.brand.name
        puts bike.category.name
      end
    end
  end
end
";
    assert_eq!(list_loop_queries(service_text), [7]);
}

#[test]
fn loads_relations_in_each_form() {
    for row_query in [
        "Rental.includes(:customer).limit(20)",
        "Rental.includes([:customer, :shop]).limit(20)",
        "Rental.includes(customer: {}).limit(20)",
        "Rental.preload(:customer).limit(20)",
        "Rental.eager_load(:customer).limit(20)",
        "Rental.limit(20).includes(:customer)",
        "Rental.with_people.limit(20)",
        "Rental.recent.with_people",
        "Rental.includes(*relation_names).limit(20)",
        "Rental.includes(relation_names).limit(20)",
        "Rental.strict_loading.limit(20)",
        "Rental.includes(:customer).find_each",
    ] {
        let service_text = format!(
            "class RentalReport\n  def write_all(relation_names)\n    {row_query}.each {{ |rental| puts rental.customer.name }}\n  end\nend\n"
        );
        assert!(list_loop_queries(&service_text).is_empty(), "{row_query}");
    }
}

#[test]
fn finds_the_query_of_a_relation_that_is_not_loaded() {
    for (row_query, relation_name) in [
        ("Rental.joins(:shop)", "shop"),
        ("Rental.left_joins(:shop)", "shop"),
        ("Rental.includes(:bikes)", "brands.first"),
        ("Rental.includes(:shop)", "customer"),
    ] {
        let service_text = format!(
            "class RentalReport\n  def write_all\n    {row_query}.limit(20).each {{ |rental| puts rental.{relation_name}.name }}\n  end\nend\n"
        );
        assert_eq!(list_loop_queries(&service_text), [3], "{row_query}");
    }
}

#[test]
fn reads_the_scope_of_a_relation() {
    let service_text = "class ShopReport
  def write_all(shop_id)
    shop = Shop.find(shop_id)
    shop.late_rentals.each { |rental| puts rental.customer.name }
    shop.late_rentals.each { |rental| puts rental.bikes.size }
    shop.rentals.each { |rental| puts rental.shop.name }
    shop.rentals.each { |rental| puts rental.customer.name }
  end
end
";
    assert_eq!(list_loop_queries(service_text), [5, 7]);
}

#[test]
fn knows_the_owner_of_a_relation_that_a_concern_declares() {
    let concern_text = "module Rentable
  extend ActiveSupport::Concern

  included do
    has_many :rentals
  end
end
";
    let service_text = "class ShopReport
  def write_all(shop_id)
    Shop.find(shop_id).rentals.each { |rental| puts rental.shop.name }
    Shop.find(shop_id).rentals.each { |rental| puts rental.customer.name }
  end
end
";
    let shop_text = "class Shop < ApplicationRecord\n  include Rentable\nend\n";
    let read_result = read_beside_models(&[
        ("app/models/concerns/rentable.rb", concern_text),
        ("app/models/shop.rb", shop_text),
        (SERVICE_PATH, service_text),
    ]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [4]);
}

#[test]
fn gives_a_relation_the_options_of_the_blocks_around_it() {
    let shop_text = "class Shop < ApplicationRecord
  with_options class_name: \"Rental\" do
    has_many :late_rentals, -> { where(late: true) }, inverse_of: :customer

    with_options inverse_of: :shop do
      has_many :open_rentals
    end
  end
  has_many :rentals

  with_options through: :rentals, source: :item, inverse_of: :shop do
    has_many :rented_items, source_type: \"Rental\"
  end
end
";
    let service_text = "class ShopReport
  def write_all(shop_id)
    Shop.find(shop_id).late_rentals.each { |rental| puts rental.shop.name }
    Shop.find(shop_id).late_rentals.each { |rental| puts rental.customer.name }
    Shop.find(shop_id).open_rentals.each { |rental| puts rental.shop.name }
    Shop.find(shop_id).open_rentals.each { |rental| puts rental.customer.name }
    Shop.find(shop_id).rentals.each { |rental| puts rental.shop.name }
    Shop.find(shop_id).rented_items.each { |rental| puts rental.shop.name }
  end
end
";
    let read_result = read_beside_models(&[("app/models/shop.rb", shop_text), (SERVICE_PATH, service_text)]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3, 6, 8]);
}

#[test]
fn loads_relations_onto_rows_that_the_code_already_has() {
    let service_text = "class RentalReport
  def write_all
    rentals = Rental.limit(20).to_a
    ActiveRecord::Associations::Preloader.new(records: rentals, associations: :customer).call
    rentals.each { |rental| puts rental.customer.name }
    rentals.each { |rental| puts rental.shop.name }
  end
end
";
    assert_eq!(list_loop_queries(service_text), [6]);
}

#[test]
fn loads_the_files_of_a_model_with_its_scope() {
    let service_text = "class RentalReport
  def write_all
    Rental.with_attached_photos.limit(20).each { |rental| rental.photos.each { |photo| puts photo } }
    Rental.limit(20).each { |rental| rental.photos.each { |photo| puts photo } }
  end
end
";
    assert_eq!(list_loop_queries(service_text), [4]);
}

#[test]
fn asks_whether_a_relation_is_loaded() {
    let service_text = "class RentalReport
  def write_all
    Rental.limit(20).each { |rental| puts rental.customer.name if rental.association(:customer).loaded? }
  end

  def write_bikes
    Rental.limit(20).each { |rental| puts rental.bikes.map(&:name) if rental.bikes.loaded? }
  end

  def write_shops
    Rental.limit(20).each { |rental| puts rental.shop.name }
  end
end
";
    assert_eq!(list_loop_queries(service_text), [11]);
}

#[test]
fn counts_the_rows_of_a_relation_in_a_column() {
    let bike_text = "class Bike < ApplicationRecord\n  belongs_to :rental, counter_cache: true\nend\n";
    let service_text = "class RentalReport
  def write_all
    Rental.limit(20).each { |rental| puts rental.bikes.size }
    Rental.limit(20).each { |rental| puts rental.bikes.any? }
    Rental.limit(20).each { |rental| puts rental.bikes.count }
    Rental.limit(20).each { |rental| puts rental.bikes.many? }
  end
end
";
    let read_result = read_beside_models(&[("app/models/bike.rb", bike_text), (SERVICE_PATH, service_text)]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [5, 6]);
}

#[test]
fn loads_every_relation_at_once_with_goldiloader() {
    let service_text = "class RentalReport
  def write_all
    Rental.limit(20).each { |rental| puts rental.customer.name }
    Rental.limit(20).each { |rental| rental.save! }
  end
end
";
    let gemfile_text = "gem \"rails\", \"~> 8.0\"\ngem \"goldiloader\"\n";
    let read_result = read_beside_models(&[("Gemfile", gemfile_text), (SERVICE_PATH, service_text)]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [4]);
}

#[test]
fn trusts_the_relations_that_a_file_loads_for_a_declared_row() {
    let service_text = "class RentalReport
  def find_all
    Rental.includes(:customer).limit(20)
  end

  # @param rentals [Array<Rental>]
  def write_all(rentals)
    rentals.each do |rental|
      puts rental.customer.name
      puts rental.shop.name
    end
  end
end
";
    assert_eq!(list_loop_queries(service_text), [10]);
}
