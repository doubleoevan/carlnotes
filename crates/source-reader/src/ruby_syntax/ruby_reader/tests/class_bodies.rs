//! Reads the body of a class and compares what it declares.

use super::read_facts;
use crate::ruby_syntax::ruby_reader::RubySource;

#[test]
fn reads_each_relation_as_a_method() {
    let source_text = r#"module Billing
  class Invoice < ::ApplicationRecord
    belongs_to :customer
    belongs_to :owner, polymorphic: true
    has_many :lines, -> { order(:position) }, class_name: "Billing::Line"
    has_many :products, through: :lines
    has_many :payments, class_name: "::Payment"
    has_many :buyers, through: :lines, source: :people
    has_one_attached :document
    has_and_belongs_to_many :taxes
  end
end
"#;
    assert_eq!(
        read_facts(source_text, RubySource::Program).list_functions(),
        [
            "Billing::Invoice.customer:  = this(Billing::Invoice)->belongs_to(constant(Billing Invoice|Customer))",
            "Billing::Invoice.owner:  = this(Billing::Invoice)->belongs_to(?, polymorphic: '1')",
            "Billing::Invoice.lines:  = this(Billing::Invoice)->has_many(constant(Billing Invoice|Billing::Line), closure(constant(Billing Invoice|Billing::Line)->order('position')), class_name: 'Billing::Line')",
            "Billing::Invoice.products:  = this(Billing::Invoice)->has_many(constant(Billing Invoice|Product), through: 'lines')",
            "Billing::Invoice.payments:  = this(Billing::Invoice)->has_many(constant(|Payment), class_name: '::Payment')",
            "Billing::Invoice.buyers:  = this(Billing::Invoice)->has_many(constant(Billing Invoice|Person), through: 'lines', source: 'people')",
            "Billing::Invoice.document:  = this(Billing::Invoice)->has_one_attached(?)",
            "Billing::Invoice.taxes:  = this(Billing::Invoice)->has_and_belongs_to_many(constant(Billing Invoice|Tax))",
        ]
    );
}

#[test]
fn reads_the_methods_that_a_class_gets_from_its_calls() {
    let source_text = r#"class Invoice
  scope :late, ->(day = 1) { where("due_on < ?", day) }
  scope :open, OpenInvoices
  delegate :name, :email, to: :customer, prefix: true
  delegate :limit, to: "self.class"
  delegate :net, to: :sums, prefix: "sum"
  def_delegators :@totals, :gross, :size
  def_delegator :totals, :first, :lowest
  alias_method :sum, :total
  alias amount total

  class << self
    delegate :count, to: :all
    alias_method :newest, :last
  end
end
"#;
    assert_eq!(
        read_facts(source_text, RubySource::Program).list_functions(),
        [
            "Invoice.::late:  = self(Invoice)->where(constant, choice(argument 0, constant))",
            "Invoice.::open:  = constant(Invoice|OpenInvoices)->call()",
            "Invoice.customer_name:  = this(Invoice)->customer()->name()",
            "Invoice.customer_email:  = this(Invoice)->customer()->email()",
            "Invoice.limit:  = self(Invoice)->limit()",
            "Invoice.sum_net:  = this(Invoice)->sums()->net()",
            "Invoice.gross:  = this(Invoice)->@totals->gross()",
            "Invoice.size:  = this(Invoice)->@totals->size()",
            "Invoice.lowest:  = this(Invoice)->totals()->first()",
            "Invoice.sum:  = this(Invoice)->total()",
            "Invoice.amount:  = this(Invoice)->total()",
            "Invoice.::count:  = self(Invoice)->all()->count()",
            "Invoice.::newest:  = self(Invoice)->last()",
        ]
    );
}

#[test]
fn reads_what_a_class_extends_with_the_last_module_first() {
    let source_text = r"module Billing
  class Invoice < ::ApplicationRecord
    include Payable, Billing::Printable
    include Searchable
    prepend Audited
  end

  NotFound = Class.new(StandardError)
  Point = Struct.new(:x, :y) do
    def size = x
  end
  Report = Class.new(find_parent)
end
";
    assert_eq!(
        read_facts(source_text, RubySource::Program).list_types(),
        [
            "1 Trait Billing ",
            "2 Class Billing::Invoice Billing Invoice Audited Billing Invoice Searchable Billing Invoice Payable Billing Invoice Billing::Printable < ApplicationRecord",
            "8 Class Billing::NotFound < Billing StandardError",
            "9 Class Billing::Point < ?",
            "12 Class Billing::Report < ?",
        ]
    );
}

#[test]
fn keeps_the_calls_of_a_class_that_the_link_reads() {
    let source_text = r#"class RentalsController < ApplicationController
  before_action :find_shop, only: [:show], if: :open?
  helper_method :shop_name
  rescue_from NotFound, with: :show_missing
  layout "shop"
  validates :name, presence: true
  after_action { notify(shop) }
end
"#;
    let described_facts = read_facts(source_text, RubySource::Program);
    assert_eq!(
        described_facts.list_attributes(),
        [
            "2 before_action Type(0) ('find_shop', only: [?, 'show'], if: 'open?')",
            "3 helper_method Type(0) ('shop_name')",
            "7 after_action Type(0) (closure(this(RentalsController)->notify(this(RentalsController)->shop())))",
        ]
    );

    // expect a call of each method that a macro names
    assert_eq!(
        described_facts.list_operations(),
        [
            "1 constant(|ApplicationController)",
            "2 this(RentalsController)->find_shop()",
            "2 this(RentalsController)->open?()",
            "3 this(RentalsController)->shop_name()",
            "4 constant(RentalsController|NotFound)",
            "4 this(RentalsController)->show_missing()",
            "7 this(RentalsController)->shop() in closure",
            "7 this(RentalsController)->notify(this(RentalsController)->shop()) in closure",
        ]
    );
}

#[test]
fn reads_the_constants_and_the_variables_of_a_class() {
    let source_text = r#"class Client
  LIMIT = 50
  NAMES = %w[open closed].freeze
  API = Faraday.new(url: "https://pay.example.com")
  Other = LegacyClient

  def initialize(rate)
    @rate = rate
    @rows = []
  end

  def add(row)
    @rows << row
  end
end
"#;
    let described_facts = read_facts(source_text, RubySource::Program);
    assert_eq!(
        described_facts.list_constants(),
        [
            "Client::LIMIT = constant",
            "Client::NAMES = [?, 'open', ?, 'closed']",
            "Client::API = new constant(Client|Faraday)(url: address('https://pay.example.com'))",
            "Client::Other = constant(Client|LegacyClient)",
        ]
    );

    // expect a function for the constant that holds an object, and a property for each assigned variable
    assert_eq!(
        described_facts.list_functions()[0],
        "Client.API:  = new constant(Client|Faraday)(url: address('https://pay.example.com'))"
    );
    assert_eq!(
        described_facts.list_properties(),
        [
            "Client->@rate:  = ? then argument 0",
            "Client->@rows:  = ? then this(Client)->@rows+argument 0 and more",
        ]
    );
}

#[test]
fn reads_the_settings_of_the_loader() {
    let source_text = r#"module Shop
  class Application < Rails::Application
    config.autoload_paths << Rails.root.join("app/domain")
    config.eager_load_paths += %W[#{config.root}/extras]
  end
end

Rails.autoloaders.main.collapse("app/models/shared")
Rails.autoloaders.main.push_dir("app/api", namespace: Api)
"#;
    assert_eq!(
        read_facts(source_text, RubySource::Program).list_declaring_calls(),
        [
            "self(Shop::Application)->config()->autoload_paths()-><<(join(|Rails.root(), '/', 'app/domain'))",
            "self(Shop::Application)->config()->eager_load_paths=(choice(?, [?, join(|Rails.root(), '/extras')]))",
            "constant(|Rails)->autoloaders()->main()->collapse('app/models/shared')",
            "constant(|Rails)->autoloaders()->main()->push_dir('app/api', namespace: constant(|Api))",
        ]
    );
}

#[test]
fn calls_the_method_behind_each_member_of_a_serializer() {
    let source_text = r#"class RentalSerializer < ActiveModel::Serializer
  attributes :id, :due_on, key: :rental
  has_many :bikes, serializer: BikeSerializer
  has_many(:late_fines) { object.fines.late }
  field :late, Boolean, method: :late?
  field :pages, [Page], dataload: true
  expose :texts do
    expose :note
  end
  type [Types::PageType], null: false
end

class Resource < ApplicationRecord
  has_many :bookings
end
"#;
    let ruby_facts = read_facts(source_text, RubySource::Program);
    let mut file_operations = ruby_facts.list_operations();
    file_operations.retain(|operation_text| operation_text.contains("->"));
    assert_eq!(
        file_operations,
        [
            "2 self(RentalSerializer)->attributes(this(RentalSerializer)->id(), this(RentalSerializer)->due_on(), key: 'rental')",
            "3 self(RentalSerializer)->has_many(this(RentalSerializer)->bikes(), serializer: constant(RentalSerializer|BikeSerializer))",
            "4 this(RentalSerializer)->object() in closure",
            "4 this(RentalSerializer)->object()->fines() in closure",
            "4 this(RentalSerializer)->object()->fines()->late() in closure",
            "4 self(RentalSerializer)->has_many('late_fines', closure(this(RentalSerializer)->object()->fines()->late()))",
            "5 self(RentalSerializer)->field(this(RentalSerializer)->late?(), constant(RentalSerializer|Boolean), method: 'late?')",
            "6 self(RentalSerializer)->field('pages', [?, constant(RentalSerializer|Page)], dataload: '1')",
            "8 self(RentalSerializer)->expose(this(RentalSerializer)->note())",
            "7 self(RentalSerializer)->expose('texts', constant)",
            "10 self(RentalSerializer)->type(this(RentalSerializer)->resolve(), [?, constant(RentalSerializer|Types::PageType)], null: constant)",
        ]
    );

    // read the macros of a model as relations
    assert_eq!(
        ruby_facts.list_functions(),
        ["Resource.bookings:  = this(Resource)->has_many(constant(Resource|Booking))"]
    );
}
