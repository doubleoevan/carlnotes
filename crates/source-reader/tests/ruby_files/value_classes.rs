//! Checks which class a value of Ruby code gets.

use crate::support::{list_calls, read_files};

/// Declares the base class of the models.
const BASE_FILE: (&str, &str) = (
    "app/models/application_record.rb",
    "class ApplicationRecord < ActiveRecord::Base\nend\n",
);

/// Writes a model with one method, whose name says which class a call reached.
fn write_model(class_name: &str, class_code: &str) -> String {
    let method_name = class_name.rsplit("::").next().unwrap().to_lowercase();
    format!("class {class_name} < ApplicationRecord\n{class_code}  def {method_name}_label\n  end\nend\n")
}

/// Reads models beside one file that uses them and lists that file's calls. Each model is its class name and its code.
fn read_model_calls(model_classes: &[(&str, &str)], calling_code: &str) -> Vec<String> {
    let model_files: Vec<(String, String)> = model_classes
        .iter()
        .map(|(class_name, class_code)| {
            let file_name = class_name.replace("::", "/").to_lowercase();
            (
                format!("app/models/{file_name}.rb"),
                write_model(class_name, class_code),
            )
        })
        .collect();
    let mut source_files = vec![BASE_FILE, ("lib/run.rb", calling_code)];
    source_files.extend(
        model_files
            .iter()
            .map(|(file_path, source_text)| (file_path.as_str(), source_text.as_str())),
    );
    list_calls(&read_files("performance", &source_files), "lib/run.rb")
}

#[test]
fn reads_the_rows_of_a_query() {
    let run_code = "\
rentals = Rental.where(status: \"open\").order(:due_on)
rentals.each do |rental|
  rental.rental_label
end
Rental.find(5).rental_label
Rental.find_by(number: 5).rental_label
Rental.first.rental_label
Rental.create!(number: 5).rental_label
Rental.find_each { |rental| rental.rental_label }
Rental.where(late: true).to_a.first.rental_label
for rental in Rental.all do
  rental.rental_label
end
";
    let method_calls = read_model_calls(&[("Rental", "")], run_code);
    let called_lines: Vec<&str> = method_calls
        .iter()
        .map(|method_call| method_call.strip_prefix("rental_label app/models/rental.rb:").unwrap())
        .collect();
    assert_eq!(called_lines, ["3", "5", "6", "7", "8", "9", "10", "12"]);
}

#[test]
fn reads_the_class_of_a_relation() {
    let relations_code = "  belongs_to :customer
  has_many :items
  has_many :bikes, through: :items
  belongs_to :agent, class_name: \"User\"
  has_one :invoice
";
    let run_code = "\
rental = Rental.find(5)
rental.customer.customer_label
rental.agent.user_label
rental.invoice.invoice_label
rental.bikes.each { |bike| bike.bike_label }
rental.bikes.first.bike_label
rental.build_invoice.invoice_label
rental.customer.rentals.each { |other| other.rental_label }
";
    let model_classes = [
        ("Rental", relations_code),
        ("Customer", "  has_many :rentals\n"),
        ("Bike", ""),
        ("User", ""),
        ("Invoice", ""),
    ];
    assert_eq!(
        read_model_calls(&model_classes, run_code),
        [
            "customer_label app/models/customer.rb:2",
            "user_label app/models/user.rb:3",
            "invoice_label app/models/invoice.rb:4",
            "bike_label app/models/bike.rb:5",
            "bike_label app/models/bike.rb:6",
            "rental_label app/models/rental.rb:8"
        ]
    );
}

#[test]
fn looks_for_the_class_of_a_relation_from_the_inside_out() {
    let invoice_class = ("Billing::Invoice", "  has_many :lines\n");
    let line_classes = [("Billing::Invoice::Line", ""), ("Billing::Line", ""), ("Line", "")];
    let line_paths = [
        "app/models/billing/invoice/line.rb",
        "app/models/billing/line.rb",
        "app/models/line.rb",
    ];
    for first_index in 0..line_classes.len() {
        let mut model_classes = vec![invoice_class];
        model_classes.extend(&line_classes[first_index..]);
        let method_calls = read_model_calls(
            &model_classes,
            "Billing::Invoice.first.lines.each { |line| line.line_label }\n",
        );
        assert_eq!(method_calls, [format!("line_label {}:1", line_paths[first_index])]);
    }
}

#[test]
fn reads_the_word_for_one_row() {
    let relations_code = "\
  has_many :categories
  has_many :boxes
  has_many :statuses
  has_many :people
  has_many :news
";
    let run_code = "\
rental = Rental.first
rental.categories.first.category_label
rental.boxes.first.box_label
rental.statuses.first.status_label
rental.people.first.person_label
rental.news.first.news_label
";
    let model_classes = [
        ("Rental", relations_code),
        ("Category", ""),
        ("Box", ""),
        ("Status", ""),
        ("Person", ""),
        ("News", ""),
    ];
    assert_eq!(
        read_model_calls(&model_classes, run_code),
        [
            "category_label app/models/category.rb:2",
            "box_label app/models/box.rb:3",
            "status_label app/models/status.rb:4",
            "person_label app/models/person.rb:5",
            "news_label app/models/news.rb:6"
        ]
    );
}

#[test]
fn follows_the_methods_that_return_rows() {
    let rental_code = "\
  belongs_to :customer
  scope :open, -> { where(status: \"open\").includes(:customer) }
  scope :late, lambda { |days| where(\"days > ?\", days) }

  def self.recent
    where(\"created_at > ?\", 5).order(:created_at)
  end

  class << self
    def newest
      order(:created_at).last
    end
  end

  def previous
    Rental.where(customer: customer).first
  end
";
    let run_code = "\
Rental.open.each { |rental| rental.rental_label }
Rental.recent.late(5).open.first.rental_label
Rental.newest.rental_label
Rental.newest.previous.previous.rental_label
Rental.open.first.customer.customer_label
";
    let method_calls = read_model_calls(&[("Rental", rental_code), ("Customer", "")], run_code);
    let named_labels: Vec<&String> = method_calls
        .iter()
        .filter(|method_call| method_call.contains("_label "))
        .collect();
    assert_eq!(
        named_labels,
        [
            "rental_label app/models/rental.rb:1",
            "rental_label app/models/rental.rb:2",
            "rental_label app/models/rental.rb:3",
            "rental_label app/models/rental.rb:4",
            "customer_label app/models/customer.rb:5"
        ]
    );
}

#[test]
fn knows_the_signed_in_user() {
    let user_code = write_model("User", "");
    let admin_code = write_model("Admin", "  devise :database_authenticatable, :recoverable\n");
    let owner_code = write_model("Shops::Owner", "  devise :database_authenticatable\n");
    let controller_code = "\
class ApplicationController < ActionController::Base
  def current_user
    @current_user ||= User.find_by(id: session[:user_id])
  end
end
";
    let page_code = "\
class PagesController < ApplicationController
  def show
    current_user.user_label
    current_admin.admin_label
    current_shops_owner.owner_label
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            BASE_FILE,
            ("app/models/user.rb", user_code.as_str()),
            ("app/models/admin.rb", admin_code.as_str()),
            ("app/models/shops/owner.rb", owner_code.as_str()),
            ("app/controllers/application_controller.rb", controller_code),
            ("app/controllers/pages_controller.rb", page_code),
            ("app/views/pages/show.html.erb", "<%= current_admin.admin_label %>\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/controllers/pages_controller.rb"),
        [
            "current_user app/controllers/application_controller.rb:3",
            "user_label app/models/user.rb:3",
            "admin_label app/models/admin.rb:4",
            "owner_label app/models/shops/owner.rb:5"
        ]
    );
    assert_eq!(
        list_calls(&read_result, "app/views/pages/show.html.erb"),
        ["admin_label app/models/admin.rb:1"]
    );
}

#[test]
fn knows_the_user_of_the_current_request() {
    let user_code = write_model("User", "");
    let session_code = write_model("Session", "  belongs_to :user\n");
    let current_code = "\
class Current < ActiveSupport::CurrentAttributes
  attribute :session
  delegate :user, to: :session, allow_nil: true
end
";
    let concern_code = "\
module Authentication
  extend ActiveSupport::Concern

  private

  def resume_session
    Current.session = Session.find_by(id: cookies.signed[:session_id])
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            BASE_FILE,
            ("app/models/user.rb", user_code.as_str()),
            ("app/models/session.rb", session_code.as_str()),
            ("app/models/current.rb", current_code),
            ("app/controllers/concerns/authentication.rb", concern_code),
            ("lib/run.rb", "Current.user.user_label\nCurrent.session.session_label\n"),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "user app/models/current.rb:1",
            "user_label app/models/user.rb:1",
            "session_label app/models/session.rb:2"
        ]
    );
}

#[test]
fn knows_a_row_of_the_request_by_its_name() {
    let user_code = write_model("User", "");
    let account_code = write_model("Account", "");
    let team_code = write_model("Team", "");
    let club_code = write_model("Club", "");

    // no code shows the class of the user and of the account, and the team is a club
    let type_code = "\
class RentalType < GraphQL::Schema::Object
  def show
    current_user.user_label
    current_team.club_label
    current_page.page_label
  end

  def current_user = context[:current_user]

  def current_team = Club.new

  def current_page = context[:page]
end
";
    let controller_code = "\
class PagesController < ApplicationController
  before_action :find_account

  def show
    @current_account.account_label
    current_user.user_label
  end

  private

  def find_account
    @current_account = request.env[\"accounts.reader\"].read
  end
end
";
    let read_result = read_files(
        "performance",
        &[
            BASE_FILE,
            ("app/models/user.rb", user_code.as_str()),
            ("app/models/account.rb", account_code.as_str()),
            ("app/models/team.rb", team_code.as_str()),
            ("app/models/club.rb", club_code.as_str()),
            ("app/graphql/rental_type.rb", type_code),
            ("app/controllers/pages_controller.rb", controller_code),
        ],
    );
    assert_eq!(
        list_calls(&read_result, "app/graphql/rental_type.rb"),
        [
            "user_label app/models/user.rb:3",
            "club_label app/models/club.rb:4",
            "Club app/models/club.rb:10"
        ]
    );
    assert_eq!(
        list_calls(&read_result, "app/controllers/pages_controller.rb"),
        [
            "account_label app/models/account.rb:5",
            "user_label app/models/user.rb:6"
        ]
    );
}

#[test]
fn reads_the_types_of_comments_and_signatures() {
    let run_code = "\
class RentalTotals
  # @param rentals [Array<Rental>] the rentals of a day
  # @param customer [Customer]
  # @return [Rental]
  def add(rentals, customer)
    rentals.each { |rental| rental.rental_label }
    customer.customer_label
  end

  sig { params(rentals: T::Array[Rental], customer: T.nilable(Customer)).void }
  def remove(rentals, customer:)
    rentals.each { |rental| rental.rental_label }
    customer&.customer_label
  end

  def first
    add([], nil).rental_label
  end
end
";
    let method_calls = read_model_calls(&[("Rental", ""), ("Customer", "")], run_code);
    assert_eq!(
        method_calls,
        [
            "rental_label app/models/rental.rb:6",
            "customer_label app/models/customer.rb:7",
            "rental_label app/models/rental.rb:12",
            "customer_label app/models/customer.rb:13",
            "rental_label app/models/rental.rb:17"
        ]
    );
}

#[test]
fn reads_the_class_of_an_instance_variable() {
    let run_code = "\
class RentalTotals
  attr_reader :rental

  def initialize(id)
    @rental = Rental.find(id)
    @customer = @rental.customer
  end

  def print
    rental.rental_label
    @customer.customer_label
    self.rental.rental_label
  end
end
RentalTotals.new(5).rental.rental_label
";
    let method_calls = read_model_calls(&[("Rental", "  belongs_to :customer\n"), ("Customer", "")], run_code);
    assert_eq!(
        method_calls,
        [
            "rental_label app/models/rental.rb:10",
            "customer_label app/models/customer.rb:11",
            "rental_label app/models/rental.rb:12",
            "rental_label app/models/rental.rb:15"
        ]
    );
}

#[test]
fn takes_no_class_from_the_name_of_a_variable() {
    let run_code = "\
def customer_text(order)
  order.customer.customer_label
  rental.rental_label
  client.get(\"/rentals\").rental_label
end
";
    let model_classes = [("Rental", "  belongs_to :customer\n"), ("Customer", "")];
    assert!(read_model_calls(&model_classes, run_code).is_empty());
}
