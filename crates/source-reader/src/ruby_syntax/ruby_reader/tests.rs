//! Reads Ruby sources and compares their symbols.

mod class_bodies;
mod method_code;

use super::*;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};
use crate::untyped_languages::described_facts::DescribedFacts;

/// Reads a source as Security does.
fn read_ruby_source<'source>(source_text: &'source str, ruby_source: RubySource<'source>) -> RubyReading<'source> {
    let syntax_root = parse_source(source_text, SyntaxLanguage::Ruby, PARSE_TIME_LIMIT)
        .ok()
        .unwrap();
    let ruby_code = RubyCode {
        source_text,
        ruby_source,
        trusts_checks: true,
        keeps_macros: false,
        loads_arrays: false,
    };
    read_ruby(to_tree(&syntax_root).root_node(), ruby_code)
}

/// Lists a source's symbols as one line each, with the kind, the container, the name, the range and whether it is
/// private.
fn list_source_symbols(source_text: &str) -> Vec<String> {
    let source_symbols = read_ruby_source(source_text, RubySource::Program).symbols;
    source_symbols.iter().map(SourceSymbol::describe_symbol).collect()
}

#[test]
fn starts_a_method_at_its_first_comment() {
    let source_text = r#"# frozen_string_literal: true

class RentalsController < ApplicationController # :nodoc:
  before_action :find_shop

  layout "shop" # the pages of a shop

  LIMIT = 50

  # Lists the open rentals.
  #
  # The page shows 50 of them.
  def index
    @rentals = Rental.open.limit(LIMIT)
    # the last comment of the method
  end

  def show = @rental
end
"#;
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Class RentalsController 3-3-19",
            "Method RentalsController.index 10-13-16",
            "Method RentalsController.show 18-18-18",
        ]
    );
}

#[test]
fn names_the_container_of_a_nested_type() {
    let source_text = r"module Billing
  class Invoice
    def total; end
  end

  def self.currency; end
end

class Admin::ReportsController
  def index; end
end

class ::Shop; end

def print_totals
end
";
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Module Billing 1-1-7",
            "Class Billing.Invoice 2-2-4",
            "Method Invoice.total 3-3-3",
            "Method Billing.currency 6-6-6",
            "Class Admin::ReportsController 9-9-11",
            "Method Admin::ReportsController.index 10-10-10",
            "Class Shop 13-13-13",
            "Function print_totals 15-15-16",
        ]
    );
}

#[test]
fn lists_class_methods_as_methods_of_the_class() {
    let source_text = r"class Rental
  def self.open_rentals; end

  class << self
    def late_rentals; end

    private

    def late_query; end
  end

  def returned?; end

  def price=(cents); end

  def ==(other) = other.id == id
end
";
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Class Rental 1-1-17",
            "Method Rental.open_rentals 2-2-2",
            "Method Rental.late_rentals 5-5-5",
            "Method Rental.late_query 9-9-9 private",
            "Method Rental.returned? 12-12-12",
            "Method Rental.price= 14-14-14",
            "Method Rental.== 16-16-16",
        ]
    );
}

#[test]
fn hides_private_and_protected_methods() {
    let source_text = r"class Rental
  def total; end

  private

  attr_reader :rates

  def rate; end

  def self.build; end
  define_singleton_method(:reset) { nil }
  class Discount
    def percent; end
  end

  protected

  def weight; end

  public

  def days; end
end

class Invoice
  # Rounds the total.
  private def round; end

  def discount; end
  def fee; end
  def tax; end
  private :discount, *%i[fee]

  def self.number; end
  private_class_method :number

  private_class_method def self.prefix; end

  class Line; end
  private_constant :Line

  def print; end
end
";
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Class Rental 1-1-23",
            "Method Rental.total 2-2-2",
            "Method Rental.rate 8-8-8 private",
            "Method Rental.build 10-10-10",
            "Method Rental.reset 11-11-11",
            "Class Rental.Discount 12-12-14",
            "Method Discount.percent 13-13-13",
            "Method Rental.weight 18-18-18 private",
            "Method Rental.days 22-22-22",
            "Class Invoice 25-25-43",
            "Method Invoice.round 26-27-27 private",
            "Method Invoice.discount 29-29-29 private",
            "Method Invoice.fee 30-30-30 private",
            "Method Invoice.tax 31-31-31",
            "Method Invoice.number 34-34-34 private",
            "Method Invoice.prefix 37-37-37 private",
            "Class Invoice.Line 39-39-39 private",
            "Method Invoice.print 42-42-42",
        ]
    );
}

#[test]
fn lists_a_class_that_a_constant_takes_from_a_call() {
    let source_text = r"# Holds a price.
Price = Struct.new(:cents, :currency) do
  def to_s
    cents.to_s
  end
end

module Fleet
  Error = Class.new(StandardError)
  Fleet::Point = ::Data.define(:lat, :lng)
  Helpers = Module.new do
    def distance; end
  end
  LIMIT = Integer.new(5)

  def self.version; end
end
";
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Class Price 1-2-6",
            "Method Price.to_s 3-3-5",
            "Module Fleet 8-8-17",
            "Class Fleet.Error 9-9-9",
            "Class Fleet.Fleet::Point 10-10-10",
            "Module Fleet.Helpers 11-11-13",
            "Method Helpers.distance 12-12-12",
            "Method Fleet.version 16-16-16",
        ]
    );
}

#[test]
fn lists_a_method_that_the_class_body_defines_by_name() {
    let source_text = r##"class Rental
  # Says whether the rental is late.
  define_method(:late?) do
    due_at.past?
  end

  %w[open closed].each do |state|
    define_method("#{state}?") { status == state }
  end

  define_method("closed_at") { |zone| zone }

  private define_method(:rate) { 5 }

  included do
    def shop; end
  end

  memoize def total = 5
end
"##;
    assert_eq!(
        list_source_symbols(source_text),
        [
            "Class Rental 1-1-20",
            "Method Rental.late? 2-3-5",
            "Method Rental.closed_at 11-11-11",
            "Method Rental.rate 13-13-13 private",
            "Method Rental.shop 16-16-16",
            "Method Rental.total 19-19-19",
        ]
    );
}

/// Reads the facts of a source.
fn read_facts(source_text: &str, ruby_source: RubySource) -> DescribedFacts {
    let ruby_reading = read_ruby_source(source_text, ruby_source);
    DescribedFacts::new(ruby_reading.file_facts, ruby_reading.name_texts)
}
