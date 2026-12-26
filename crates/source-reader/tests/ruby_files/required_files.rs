//! Checks which files a Ruby file loads by a path.

use crate::support::{list_references, list_unresolved, read_files};

#[test]
fn finds_the_files_of_relative_and_library_paths() {
    let gem_code = "\
require \"json\"
require_relative \"fleet/price\"
require \"fleet/totals\"
autoload :Setup, \"fleet/setup\"

module Fleet
  autoload :Report, \"fleet/report\"
  autoload :Missing, \"fleet/missing\"
end
";
    let read_result = read_files(
        "performance",
        &[
            ("lib/fleet.rb", gem_code),
            ("lib/fleet/price.rb", "FLEET_PRICE = 5\n"),
            ("lib/fleet/totals.rb", "FLEET_TOTALS = 5\n"),
            ("lib/fleet/setup.rb", "FLEET_SETUP = 5\n"),
            ("lib/fleet/report.rb", "FLEET_REPORT = 5\n"),
            ("json.rb", "JSON_FILE = 5\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "lib/fleet.rb"),
        [
            "lib/fleet/price.rb",
            "lib/fleet/report.rb",
            "lib/fleet/setup.rb",
            "lib/fleet/totals.rb"
        ]
    );
    assert!(list_unresolved(&read_result, "lib/fleet.rb").is_empty());
}

#[test]
fn builds_a_path_from_the_folder_of_the_file() {
    let script_code = "\
require File.expand_path(\"../config/environment\", __dir__)
require File.expand_path(\"../../lib/prices\", __FILE__)
load File.join(__dir__, \"tasks\", \"daily.rake\")
require Rails.root.join(\"lib/totals\")
require \"./lib/rates\"
";
    let read_result = read_files(
        "performance",
        &[
            ("bin/import.rb", script_code),
            ("config/environment.rb", "ENVIRONMENT = 5\n"),
            ("lib/prices.rb", "PRICES = 5\n"),
            ("bin/tasks/daily.rake", "DAILY = 5\n"),
            ("lib/totals.rb", "TOTALS = 5\n"),
            ("lib/rates.rb", "RATES = 5\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "bin/import.rb"),
        [
            "bin/tasks/daily.rake",
            "config/environment.rb",
            "lib/prices.rb",
            "lib/rates.rb",
            "lib/totals.rb"
        ]
    );
}

#[test]
fn finds_the_library_of_a_gem_in_the_repository() {
    let read_result = read_files(
        "performance",
        &[
            ("Gemfile", "gem \"billing\", path: \"engines/billing\"\n"),
            (
                "engines/billing/billing.gemspec",
                "Gem::Specification.new do |spec|\n  spec.name = \"billing\"\nend\n",
            ),
            ("engines/billing/lib/billing/totals.rb", "TOTALS = 5\n"),
            ("scripts/run.rb", "require \"billing/totals\"\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "scripts/run.rb"),
        ["engines/billing/lib/billing/totals.rb"]
    );
}

#[test]
fn finds_the_files_around_a_folder_that_counts_as_an_app() {
    // `lib/fleet` and the gem's `lib/billing` hold a folder `app`, so each one counts as a project of its own
    let read_result = read_files(
        "performance",
        &[
            (
                "Gemfile",
                "gem \"sinatra\"\ngem \"billing\", path: \"engines/billing\"\n",
            ),
            ("lib/fleet/base.rb", "FLEET_BASE = 5\n"),
            (
                "lib/fleet/app/bikes.rb",
                "require \"fleet/base\"\nrequire \"fleet/app/prices\"\n",
            ),
            ("lib/fleet/app/prices.rb", "FLEET_PRICES = 5\n"),
            (
                "engines/billing/billing.gemspec",
                "Gem::Specification.new do |spec|\n  spec.name = \"billing\"\nend\n",
            ),
            ("engines/billing/lib/billing/app/totals.rb", "TOTALS = 5\n"),
            ("scripts/run.rb", "require \"billing/app/totals\"\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "lib/fleet/app/bikes.rb"),
        ["lib/fleet/app/prices.rb", "lib/fleet/base.rb"]
    );
    assert_eq!(
        list_references(&read_result, "scripts/run.rb"),
        ["engines/billing/lib/billing/app/totals.rb"]
    );
}

#[test]
fn finds_every_file_that_a_loop_requires() {
    let read_result = read_files(
        "performance",
        &[
            (
                "bin/all.rb",
                "Dir[File.join(__dir__, \"tasks\", \"*.rb\")].each { |path| require path }\n",
            ),
            (
                "bin/deep.rb",
                "Dir.glob(\"#{__dir__}/tasks/**/*.rb\").sort.each do |path|\n  require path\nend\n",
            ),
            ("bin/tasks/daily.rb", "DAILY = 5\n"),
            ("bin/tasks/old/yearly.rb", "YEARLY = 5\n"),
            ("bin/tasks/weekly.rb", "WEEKLY = 5\n"),
            ("bin/tasks/weekly.txt", "weekly\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "bin/all.rb"),
        ["bin/tasks/daily.rb", "bin/tasks/weekly.rb"]
    );
    assert_eq!(
        list_references(&read_result, "bin/deep.rb"),
        ["bin/tasks/daily.rb", "bin/tasks/old/yearly.rb", "bin/tasks/weekly.rb"]
    );
}

#[test]
fn gives_a_changing_path_no_file() {
    let read_result = read_files(
        "performance",
        &[
            (
                "lib/plugins.rb",
                "def load_plugin(plugin_path)\n  require plugin_path\n  require \"plugins/#{plugin_path}\"\nend\n",
            ),
            ("lib/plugins/totals.rb", "TOTALS = 5\n"),
        ],
    );
    assert!(list_references(&read_result, "lib/plugins.rb").is_empty());
    assert!(list_unresolved(&read_result, "lib/plugins.rb").is_empty());
}
