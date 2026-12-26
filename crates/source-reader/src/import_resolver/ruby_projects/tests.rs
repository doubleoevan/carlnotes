//! Checks which folders are Ruby projects, what they require and which gems they declare.

use super::*;
use crate::import_resolver::linked_projects::NO_PROJECT;
use crate::import_resolver::to_selection;

/// Reads the projects of some files.
fn read_projects(example_files: &[(&str, &str)]) -> RubyProjects {
    let (selected_paths, manifest_texts) = to_selection(example_files, is_ruby_project_file);
    RubyProjects::read(&selected_paths, &manifest_texts)
}

/// Returns the paths of the example files whose projects a file's project sees, from the list of all example files.
fn list_seen_paths<'files>(
    ruby_projects: &RubyProjects,
    from_path: &str,
    file_paths: &[&'files str],
) -> Vec<&'files str> {
    let linked_projects = &ruby_projects.linked_projects;
    let from_project = linked_projects.find_project(from_path);
    let seen_projects = linked_projects.list_seen_projects(from_project);
    let is_seen = |file_path: &&&str| seen_projects.contains(&linked_projects.find_project(file_path));
    file_paths.iter().filter(is_seen).copied().collect()
}

#[test]
fn joins_an_app_with_its_engines_and_packs() {
    let ruby_projects = read_projects(&[
        (
            "shop/Gemfile",
            "gem \"billing\", path: \"engines/billing\"\npath \"engines\" do\n  gem \"stock\"\nend\n",
        ),
        ("shop/config/application.rb", ""),
        ("shop/app/models/rental.rb", ""),
        (
            "shop/engines/billing/billing.gemspec",
            "Gem::Specification.new { |spec| spec.name = \"billing\" }",
        ),
        ("shop/engines/billing/app/models/invoice.rb", ""),
        (
            "shop/engines/stock/stock.gemspec",
            "Gem::Specification.new { |spec| spec.name = \"stock\" }",
        ),
        ("shop/engines/stock/lib/stock.rb", ""),
        ("shop/packs/fleet/app/models/bike.rb", ""),
        ("shop/packs/fleet/app/services/fleet/count.rb", ""),
        ("tools/Gemfile", "gem \"stock\"\n"),
        ("tools/lib/tool.rb", ""),
    ]);
    let example_paths = [
        "shop/app/models/rental.rb",
        "shop/engines/billing/app/models/invoice.rb",
        "shop/engines/stock/lib/stock.rb",
        "shop/packs/fleet/app/models/bike.rb",
        "tools/lib/tool.rb",
    ];

    // let the app see its engines and its pack, the pack see the app, and a tool see the gem that it names
    let list_seen = |from_path| list_seen_paths(&ruby_projects, from_path, &example_paths);
    assert_eq!(list_seen("shop/app/models/rental.rb"), example_paths[1..4]);
    assert_eq!(list_seen("shop/packs/fleet/app/models/bike.rb"), example_paths[..3]);
    assert_eq!(list_seen("tools/lib/tool.rb"), ["shop/engines/stock/lib/stock.rb"]);

    // count the folder of the app as the root of its parts
    let linked_projects = &ruby_projects.linked_projects;
    let to_root = |file_path| linked_projects.root_folder(linked_projects.find_project(file_path));
    assert_eq!(to_root("shop/packs/fleet/app/models/bike.rb"), "shop");
    assert_eq!(to_root("shop/engines/billing/app/models/invoice.rb"), "shop");
    assert_eq!(to_root("tools/lib/tool.rb"), "tools");
}

#[test]
fn takes_the_gem_in_the_folder_that_a_path_names() {
    let gem_text = "Gem::Specification.new { |spec| spec.name = \"stock\" }";
    let example_paths = [
        "engines/new/stock/lib/stock.rb",
        "engines/old/stock/lib/stock.rb",
        "vendor/stock/lib/stock.rb",
    ];

    // write three gems with one name, and name the folder of one or a folder above it
    for (path_text, seen_paths) in [
        ("vendor/stock", &example_paths[2..]),
        ("engines/old", &example_paths[1..2]),
        ("engines/ol", &example_paths[..0]),
    ] {
        let ruby_projects = read_projects(&[
            ("Gemfile", &format!("gem \"stock\", path: \"{path_text}\"\n")),
            ("engines/new/stock/stock.gemspec", gem_text),
            ("engines/old/stock/stock.gemspec", gem_text),
            ("vendor/stock/stock.gemspec", gem_text),
        ]);
        assert_eq!(
            list_seen_paths(&ruby_projects, "lib/rental.rb", &example_paths),
            seen_paths,
            "{path_text}"
        );
    }
}

#[test]
fn finds_an_app_with_no_manifest_and_an_app_folder_named_app() {
    let ruby_projects = read_projects(&[("web/app/models/rental.rb", ""), ("jobs/run.rb", "")]);
    let linked_projects = &ruby_projects.linked_projects;
    assert_eq!(
        linked_projects.root_folder(linked_projects.find_project("web/lib/tool.rb")),
        "web"
    );
    assert_eq!(linked_projects.find_project("jobs/run.rb"), NO_PROJECT);

    // look for the folder below the project
    let ruby_projects = read_projects(&[("app/Gemfile", ""), ("app/app/models/rental.rb", "")]);
    let linked_projects = &ruby_projects.linked_projects;
    let rental_project = linked_projects.find_project("app/app/models/rental.rb");
    assert_eq!(linked_projects.root_folder(rental_project), "app");
}

#[test]
fn reads_the_versions_of_gems() {
    let ruby_projects = read_projects(&[
        (
            "shop/Gemfile",
            "ruby \"~> 3.0.0\"\ngem \"rails\", \"~> 6.0\"\ngem \"psych\", \">= 3\", \"< 4\"\ngem \"rack\"\n",
        ),
        (
            "shop/engine/engine.gemspec",
            "Gem::Specification.new { |spec| spec.add_dependency \"rails\", \"6.0.3\" }",
        ),
    ]);
    let is_below = |file_path: &str, gem_name: &str, version_numbers: &[u32]| {
        let project_id = ruby_projects.linked_projects.find_project(file_path);
        ruby_projects.is_gem_below(project_id, gem_name, version_numbers)
    };

    // take the limit of a requirement. `~> 6.0` allows 6.1
    assert!(!is_below("shop/a.rb", "rails", &[6, 1]));
    assert!(is_below("shop/a.rb", "rails", &[7]));
    assert!(is_below("shop/a.rb", "psych", &[4]));
    assert!(is_below("shop/a.rb", "ruby", &[3, 1]));
    assert!(is_below("shop/engine/a.rb", "rails", &[6, 1]));

    // take the lower one of two limits, and read the largest number that a version can have
    let ruby_projects = read_projects(&[(
        "Gemfile",
        "gem \"rails\", \"<= 7.1\", \"< 7.1\"\ngem \"psych\", \"~> 4294967295\"\n",
    )]);
    let project_id = ruby_projects.linked_projects.find_project("a.rb");
    assert!(ruby_projects.is_gem_below(project_id, "rails", &[7, 1]));
    assert!(!ruby_projects.is_gem_below(project_id, "psych", &[4]));

    // take the lower limit of two files in either order, and ask a file with no limit nothing
    let gem_lines = [
        "gem \"rails\", \"~> 6.0\"",
        "gem \"rails\", \"~> 7.1\"",
        "gem \"rails\"",
    ];
    for [app_gem_line, gem_line] in
        [[0, 1], [1, 0], [0, 2], [2, 0]].map(|line_pair| line_pair.map(|line_index| gem_lines[line_index]))
    {
        let gem_text = format!(
            "Gem::Specification.new {{ |spec| spec.add_dependency {} }}",
            &gem_line[4..]
        );
        let ruby_projects = read_projects(&[("Gemfile", app_gem_line), ("shop.gemspec", &gem_text)]);
        let project_id = ruby_projects.linked_projects.find_project("a.rb");
        assert!(
            ruby_projects.is_gem_below(project_id, "rails", &[7]),
            "{app_gem_line} {gem_line}"
        );
    }

    // count a version that no file names as the latest one
    assert!(!is_below("shop/a.rb", "rack", &[99]));
    assert!(!is_below("shop/a.rb", "puma", &[99]));
}

#[test]
fn tells_the_files_that_describe_a_project() {
    for file_path in [
        "Gemfile",
        "web/gems.rb",
        "fleet.gemspec",
        "config/application.rb",
        "web/config/application.rb",
        "config/initializers/zeitwerk.rb",
        "web/config/initializers/01_autoload_paths.rb",
    ] {
        assert!(is_ruby_project_file(file_path), "{file_path}");
    }
    for file_path in [
        "reconfig/application.rb",
        "config/initializers/mail.rb",
        "lib/zeitwerk.rb",
        "Rakefile",
        "Gemfile.lock",
    ] {
        assert!(!is_ruby_project_file(file_path), "{file_path}");
    }
}

#[test]
fn leaves_out_the_gems_past_the_limit_of_a_read() {
    // declare 4,000 gems with eight requirements in one line of each project
    let gem_names: String = (0..4000).map(|gem_index| format!("gem{gem_index} ")).collect();
    let gemfile_text = format!("gem 'rails'\n%w[{gem_names}].each {{ |name| gem name, %w[1 2 3 4 5 6 7 8] }}\n");
    let manifest_paths: Vec<String> = (10..50).map(|app_index| format!("app{app_index}/Gemfile")).collect();
    let project_files: Vec<(&str, &str)> = manifest_paths
        .iter()
        .map(|manifest_path| (manifest_path.as_str(), gemfile_text.as_str()))
        .collect();

    // the first projects know their gems, and the last one is a project with none
    let ruby_projects = read_projects(&project_files);
    let find_project = |file_path: &str| ruby_projects.linked_projects.find_project(file_path);
    let [first_project, last_project] = ["app10/app/models/a.rb", "app49/app/models/a.rb"].map(find_project);
    assert_ne!(last_project, NO_PROJECT);
    assert_eq!(
        [first_project, last_project].map(|project_id| ruby_projects.declares_gem(project_id, "rails")),
        [true, false]
    );
    assert_eq!(
        ["app10/Gemfile", "app49/Gemfile"].map(|manifest_path| ruby_projects.is_unread_manifest(manifest_path)),
        [false, true]
    );
}
