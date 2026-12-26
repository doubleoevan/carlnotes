//! Checks the uses of gems and the rows of a Gemfile, which a Tech Stack read returns.

use source_reader::read_result::gem_manifest::GemManifest;
use source_reader::read_result::{PackageManifest, ReadResult};

use crate::support::{find_reading, list_package_uses, read_files};

/// Names the model that uses the gems.
const MODEL_PATH: &str = "app/models/rental.rb";

/// Declares the gems of the application.
const GEMFILE_TEXT: &str = "source \"https://rubygems.org\"\ngem \"rails\", \"~> 8.0\"\ngem \"money\"\n";

/// Holds a model with a macro of a gem on line 3 and a value of a gem on line 9.
const MODEL_TEXT: &str = "class Rental < ApplicationRecord
  belongs_to :shop
  has_paper_trail

  validates :cents, presence: true

  # returns what the customer pays
  def total
    Money.new(cents)
  end
end
";

/// Lists the uses of one file beside other files of an application, each with no count of the calls on its line.
fn list_file_uses(file_path: &str, file_text: &str, other_files: &[(&str, &str)]) -> Vec<String> {
    let mut source_files = vec![("Gemfile", GEMFILE_TEXT), (file_path, file_text)];
    source_files.extend(other_files);
    let package_uses = list_package_uses(&read_files("upgrades", &source_files), file_path);
    let to_use_without_count = |package_use: &String| package_use.rsplit_once(" x").unwrap().0.to_owned();
    package_uses.iter().map(to_use_without_count).collect()
}

#[test]
fn returns_the_macros_and_the_constants_of_a_model() {
    let base_file = (
        "app/models/application_record.rb",
        "class ApplicationRecord < ActiveRecord::Base\nend\n",
    );
    assert_eq!(
        list_file_uses(MODEL_PATH, MODEL_TEXT, &[base_file]),
        [
            "activerecord belongs_to.belongs_to:2",
            "paper_trail has_paper_trail.has_paper_trail:3",
            "activemodel validates.validates:5",
            "money Money.Money.new:9"
        ]
    );
}

#[test]
fn leaves_out_a_constant_that_the_project_declares() {
    let money_file = (
        "app/models/money.rb",
        "class Money\n  def initialize(cents) = @cents = cents\nend\n",
    );
    let package_uses = list_file_uses(MODEL_PATH, MODEL_TEXT, &[money_file]);
    assert!(package_uses.iter().all(|package_use| !package_use.contains("Money")));
}

#[test]
fn names_the_gem_of_a_library_that_ruby_ships() {
    let report_text = "class RentalReport
  def call(path)
    rows = JSON.parse(File.read(path))
    page = Net::HTTP.get(URI(path))
    [Time.now, Struct.new(:page).new(page), Integer(\"1\"), ENV.fetch(\"SHOP\"), StandardError]
  end
end
";

    // leave it to Tech Stack whether the project declares the gem
    assert_eq!(
        list_file_uses("app/services/rental_report.rb", report_text, &[]),
        [
            "json JSON.JSON.parse:3",
            "net-http Net::HTTP.Net::HTTP.get:4",
            "time Time.Time.now:5",
        ]
    );
}

#[test]
fn looks_for_a_constant_in_the_modules_around_it() {
    let uploader_text = "module Google::Cloud
  class Uploader < Base::Client
    include Retriable

    def call(file, pool)
      client = Storage.new
      client.create_bucket(file)
      ::Storage.open(file)
      Nokogiri(file)
    end
  end
end
";
    assert_eq!(
        list_file_uses("app/services/google/cloud/uploader.rb", uploader_text, &[]),
        [
            "retriable Retriable.Retriable:3",
            "google-cloud-storage Storage.Google::Cloud::Storage.new:6",
            "nokogiri Nokogiri.Nokogiri:9",
        ]
    );
}

#[test]
fn returns_a_module_of_a_gem_that_the_project_opens_again() {
    let mailer_text = "module Devise
  class LateMailer
    def deliver = Devise.setup { |config| config.mailer = Mailers::Base }
  end
end
";

    // leave out the class that the project adds to the module
    assert_eq!(
        list_file_uses(
            "lib/devise/late_mailer.rb",
            mailer_text,
            &[(
                "config/initializers/mail.rb",
                "Devise::LateMailer.new.deliver\nDevise.mailer\n"
            )]
        ),
        ["devise Devise.Devise.setup:3",]
    );
    assert_eq!(
        list_file_uses(
            "config/initializers/mail.rb",
            "Devise::LateMailer.new.deliver\nDevise.mailer\n",
            &[("lib/devise/late_mailer.rb", mailer_text)]
        ),
        ["devise Devise.Devise.mailer:2"]
    );
}

#[test]
fn returns_the_required_paths_of_gems() {
    let task_text = "require \"rake/testtask\"
require \"rack/cors.rb\"
require \"shop/rates\"
require \"./lib/shop/taxes\"
%w[shop/fees].each { |path| require path }
require_relative \"lib/shop/rates\"
";
    assert_eq!(
        list_file_uses(
            "Rakefile",
            task_text,
            &[("lib/shop/rates.rb", "module Shop\n  RATES = {}\nend\n")]
        ),
        ["rake require.rake/testtask:1", "rack-cors require.rack/cors.rb:2"]
    );
}

#[test]
fn returns_the_methods_outside_every_method() {
    let routes_text = "Rails.application.routes.draw do
  devise_for :users
  resources :rentals
end
";
    assert_eq!(
        list_file_uses("config/routes.rb", routes_text, &[]),
        [
            "railties Rails.Rails.application:1",
            "devise devise_for.devise_for:2",
            "actionpack resources.resources:3",
        ]
    );

    // leave out a method that the project declares and one that a method calls
    let model_text = "class Rental < ActiveRecord::Base
  include Priced
  priced_in :cents
  monetize :cents

  def total
    track_event
  end
end
";
    let concern_text = "module Priced
  extend ActiveSupport::Concern
  class_methods do
    def priced_in(name) = name
  end
end
";
    assert_eq!(
        list_file_uses(
            MODEL_PATH,
            model_text,
            &[("app/models/concerns/priced.rb", concern_text)]
        ),
        [
            "activerecord ActiveRecord::Base.ActiveRecord::Base:1",
            "money-rails monetize.monetize:4",
        ]
    );
}

#[test]
fn leaves_out_the_methods_of_a_file_with_tasks() {
    let tasks_text = "namespace :rentals do
  task close: :environment do
    puts Money.new(0)
  end
end
";
    assert_eq!(
        list_file_uses("lib/tasks/rentals.rake", tasks_text, &[]),
        ["money Money.Money.new:3"]
    );
    let server_text = "server \"app.example.com\"\nset :branch, \"main\"\n";
    assert_eq!(list_file_uses("config/deploy/production.rb", server_text, &[]), [""; 0]);
}

#[test]
fn returns_the_helpers_of_a_template() {
    assert_eq!(
        list_file_uses(
            "app/views/rentals/index.html.erb",
            "<h1>Rentals</h1>\n<%= paginate @rentals %>\n",
            &[]
        ),
        ["kaminari-core paginate.paginate:2"]
    );
    assert_eq!(
        list_file_uses(
            "app/views/rentals/show.json.jbuilder",
            "json.extract! @rental, :id\n",
            &[]
        ),
        ["jbuilder json.json:1"]
    );
}

/// Finds what a file declares to Bundler.
fn find_gem_manifest<'read>(read_result: &'read ReadResult, file_path: &str) -> Option<&'read GemManifest> {
    match find_reading(read_result, file_path).package_manifest.as_deref() {
        Some(PackageManifest::Bundler(gem_manifest)) => Some(gem_manifest),
        _ => None,
    }
}

#[test]
fn returns_the_rows_of_a_gemfile_and_of_a_file_that_it_reads() {
    let gemfile_text = "gem \"rails\", \"~> 8.0\"\neval_gemfile \"gemfiles/tools.rb\"\n";
    let tools_text = "gem \"rubocop\"\neval_gemfile \"gemfiles/more_tools.rb\"\nFileUtils.touch(\"tmp/tools\")\n";
    let read_result = read_files(
        "upgrades",
        &[
            ("Gemfile", gemfile_text),
            ("gemfiles/tools.rb", tools_text),
            ("gemfiles/more_tools.rb", "gem \"erb_lint\"\n"),
        ],
    );

    // list the gems of both files and no use, because the files only name gems
    let gem_manifest = find_gem_manifest(&read_result, "Gemfile").unwrap();
    assert_eq!(gem_manifest.requires[0].gem_name, "rails");
    assert_eq!(gem_manifest.evaluated_paths, ["gemfiles/tools.rb"]);
    let tools_manifest = find_gem_manifest(&read_result, "gemfiles/tools.rb").unwrap();
    assert_eq!(tools_manifest.requires[0].gem_name, "rubocop");
    for file_path in ["Gemfile", "gemfiles/tools.rb"] {
        assert!(list_package_uses(&read_result, file_path).is_empty(), "{file_path}");
    }

    // read no gems from a file that only an evaluated file names
    assert!(find_gem_manifest(&read_result, "gemfiles/more_tools.rb").is_none());
}

#[test]
fn names_the_operator_that_a_call_with_a_dot_uses() {
    let query_text = "class PaidRentals
  def call(rows)
    rows.where(Sequel.~(paid: true)).where(Sequel.|({ late: true }, { lost: true }))
    Sequel.(rows)
  end
end
";
    assert_eq!(
        list_file_uses("app/queries/paid_rentals.rb", query_text, &[]),
        [
            "sequel Sequel.Sequel.~:3",
            "sequel Sequel.Sequel.|:3",
            "sequel Sequel.Sequel.call:4"
        ]
    );
}

#[test]
fn returns_neither_uses_nor_rows_for_the_other_kinds() {
    let source_files = [("Gemfile", GEMFILE_TEXT), (MODEL_PATH, MODEL_TEXT)];
    for inspection_kind in ["performance", "security", "quality"] {
        let read_result = read_files(inspection_kind, &source_files);
        assert!(
            list_package_uses(&read_result, MODEL_PATH).is_empty(),
            "{inspection_kind}"
        );
        assert!(
            find_reading(&read_result, "Gemfile").package_manifest.is_none(),
            "{inspection_kind}"
        );
    }
}
