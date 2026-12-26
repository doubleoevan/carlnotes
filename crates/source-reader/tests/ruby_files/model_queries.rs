//! Checks which calls on a model of Rails start a query and what the query returns.

use crate::support::{list_checks, read_files};

/// Declares the loan of a member and the routes. Each test adds a member of its own.
const MODEL_FILES: [(&str, &str); 3] = [
    (
        "app/models/application_record.rb",
        "class ApplicationRecord < ActiveRecord::Base\nend\n",
    ),
    (
        "app/models/loan.rb",
        "class Loan < ApplicationRecord\n  belongs_to :member\nend\n",
    ),
    (
        "config/routes.rb",
        "Rails.application.routes.draw do\n  resources :members\nend\n",
    ),
];

/// Lists the checks of a controller beside a model of its own.
fn list_controller_checks(model_code: &str, controller_code: &str) -> Vec<String> {
    let mut source_files = MODEL_FILES.to_vec();
    source_files.push(("app/models/member.rb", model_code));
    source_files.push(("app/controllers/members_controller.rb", controller_code));
    let read_result = read_files("performance", &source_files);
    list_checks(&read_result, "app/controllers/members_controller.rb")
}

#[test]
fn reads_one_row_with_a_finder_of_a_column() {
    let model_code = "\
class Member < ApplicationRecord
  has_many :loans
  scope :alive, -> { where(deleted_at: nil) }
end
";
    let controller_code = "\
class MembersController < ApplicationController
  def index
    params[:emails].each do |email|
      Member.find_by_email(email)
      Member.alive.find_by_phone_and_city(email, 1)
      Member.find_signed(email)
    end
  end

  def show
    member = Member.find_by_id(params[:id])
    member.loans.order(:id).each { |loan| puts loan.title }
  end
end
";
    assert_eq!(
        list_controller_checks(model_code, controller_code),
        [
            "loopQuery:4 Ruby Member.find_by_email",
            "loopQuery:5 Ruby Member.alive.find_by_phone_and_city",
            "loopQuery:6 Ruby Member.find_signed",
        ]
    );
}

#[test]
fn starts_no_query_with_a_word_that_every_class_has() {
    let model_code = "\
class Member
  include Mongoid::Document
  index({ name: 1 })
  normalizes :email, with: ->(email) { email.strip.presence }
  normalizes :phone, with: -> { it.presence }

  def reload
    @label = nil
    super
  end
end
";
    let read_result = read_files("performance", &[("app/models/member.rb", model_code)]);
    assert!(list_checks(&read_result, "app/models/member.rb").is_empty());
}

#[test]
fn reads_no_row_behind_an_empty_query() {
    let model_code = "\
class Member < ApplicationRecord
  def self.visible_to(user)
    return none unless user

    where(branch: user.branch)
  end
end
";
    let controller_code = "\
class MembersController < ApplicationController
  def index
    render json: Member.none
  end

  def show
    Member.none.order(:name).each { |member| puts member.name }
  end

  def edit
    Member.visible_to(current_user).each { |member| puts member.name }
  end
end
";
    assert_eq!(
        list_controller_checks(model_code, controller_code),
        ["unboundedRead:11 Ruby Member.visible_to"]
    );
}

#[test]
fn keeps_the_query_in_the_block_of_an_unknown_method() {
    let controller_code = "\
class MembersController < ApplicationController
  def update
    Member.where(open: true).with_write_lock do |members|
      members.each { |member| member.update!(open: false) }
    end
  end
end
";
    let model_code = "class Member < ApplicationRecord\nend\n";
    assert_eq!(
        list_controller_checks(model_code, controller_code),
        [
            "loopQuery:4 Ruby update!",
            "unboundedRead:4 Ruby Member.where.with_write_lock.each"
        ]
    );
}

#[test]
fn follows_the_scope_of_a_gem_to_the_words_of_a_query() {
    let model_code = "\
class Member < ApplicationRecord
  has_many :loans

  def neighbours
    self.class.within_bounding_box([1, 2]).where.not(id: id)
  end
end
";
    let controller_code = "\
class MembersController < ApplicationController
  def show
    member = Member.find(params[:id])
    member.neighbours.each { |neighbour| puts neighbour.loans.count }
  end

  def index
    Member.search_by_name(params[:q]).includes(:loans).each { |member| puts member.name }
  end

  def edit
    Member.payment_methods.each { |payment_method| puts payment_method.name }
  end
end
";
    let controller_checks = list_controller_checks(model_code, controller_code);
    assert_eq!(
        controller_checks,
        [
            "unboundedRead:4 Ruby Member.neighbours",
            "loopQuery:4 Ruby Member.loans.count, which `includes` does not change",
            "unboundedRead:8 Ruby Member.search_by_name.includes",
        ]
    );
}

/// Calls the methods, the scope and the relation that the module `Archivable` adds to a model.
const ARCHIVE_CONTROLLER: &str = "\
class MembersController < ApplicationController
  def index
    Member.of_branch(params[:branch]).each { |member| puts member.name }
  end

  def show
    Member.archived.each { |member| puts member.name }
  end

  def edit
    Member.newest(10).each { |member| puts member.loans.count }
  end

  def update
    Member.find(params[:id]).loans.each { |loan| loan.update!(open: false) }
  end
end
";

/// Holds the methods that the module gives the class.
const ARCHIVE_METHODS: &str = "
  module ClassMethods
    def of_branch(branch)
      where(branch: branch)
    end

    def newest(count)
      of_branch(nil).order(id: :desc).limit(count)
    end
  end
end
";

/// Names what the checks see in the controller, no matter how the module adds its code.
const ARCHIVE_CHECKS: [&str; 4] = [
    "unboundedRead:3 Ruby Member.of_branch",
    "unboundedRead:7 Ruby Member.archived",
    "loopQuery:11 Ruby Member.loans.count, which `includes` does not change",
    "loopQuery:15 Ruby Loan.update!",
];

#[test]
fn reads_the_class_methods_and_the_relations_that_a_module_adds() {
    let model_code = "class Member < ApplicationRecord\n  include Archivable\nend\n";
    let module_starts = [
        // the way of Rails
        "\
module Archivable
  extend ActiveSupport::Concern

  included do
    has_many :loans
    scope :archived, -> { where(archived: true) }
  end
",
        // the hook of Ruby itself
        "\
module Archivable
  def self.included(base)
    base.extend(ClassMethods)
    base.class_eval do
      has_many :loans
      scope :archived, -> { where(archived: true) }
    end
  end
",
        // calls on the class that the hook gets
        "\
module Archivable
  def self.included(member_class)
    member_class.extend ClassMethods
    member_class.has_many :loans
    member_class.scope :archived, -> { where(archived: true) }
  end
",
    ];
    for module_start in module_starts {
        let module_code = format!("{module_start}{ARCHIVE_METHODS}");
        let mut source_files = MODEL_FILES.to_vec();
        source_files.extend([
            ("app/models/concerns/archivable.rb", module_code.as_str()),
            ("app/models/member.rb", model_code),
            ("app/controllers/members_controller.rb", ARCHIVE_CONTROLLER),
        ]);
        let read_result = read_files("performance", &source_files);
        assert_eq!(
            list_checks(&read_result, "app/controllers/members_controller.rb"),
            ARCHIVE_CHECKS,
            "{module_start}"
        );
    }
}

#[test]
fn runs_the_methods_of_an_extended_module_on_the_class() {
    let module_code = "\
module Searchable
  def matching(text)
    where('name LIKE ?', text)
  end

  def newest_matches(text)
    matching(text).order(:id)
  end
end
";
    let model_code = "class Member < ApplicationRecord\n  extend Searchable\n  has_many :loans\nend\n";
    let controller_code = "\
class MembersController < ApplicationController
  def index
    Member.newest_matches(params[:q]).each { |member| puts member.loans.count }
  end
end
";
    let mut source_files = MODEL_FILES.to_vec();
    source_files.extend([
        ("app/models/concerns/searchable.rb", module_code),
        ("app/models/member.rb", model_code),
        ("app/controllers/members_controller.rb", controller_code),
    ]);
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_checks(&read_result, "app/controllers/members_controller.rb"),
        [
            "unboundedRead:3 Ruby Member.newest_matches",
            "loopQuery:3 Ruby Member.loans.count, which `includes` does not change",
        ]
    );
}
