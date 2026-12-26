//! Checks what the reader finds in a `Gemfile` and a gemspec.

use super::*;

/// Lists each gem with its requirements, its groups, its source and its line.
fn list_gems(gem_manifest: &GemManifest) -> Vec<String> {
    let gem_rows = gem_manifest.requires.iter().map(|gem_requirement| {
        let version_text = gem_requirement.version_requirements.join(", ");
        let group_names = gem_requirement.groups.join(" ");

        // describe the folder and the condition
        let folder_text = gem_requirement
            .folder
            .as_deref()
            .map_or(String::new(), |gem_folder| format!("({gem_folder})"));
        let condition_text = match gem_requirement.is_conditional {
            true => " if",
            false => "",
        };
        let gem_name = &gem_requirement.gem_name;
        let gem_line = gem_requirement.line;
        format!(
            "{gem_line} {gem_name} [{version_text}] [{group_names}] {:?}{folder_text}{condition_text}",
            gem_requirement.source
        )
    });
    gem_rows.collect()
}

#[test]
fn reads_the_gems_of_a_gemfile() {
    let source_text = r#"source "https://rubygems.org"
ruby "3.3.6"
gem "rails", "~> 8.0", ">= 8.0.2"
gem("pg", [">= 1.1", "< 2"], require: false)
group :development, :test do
  gem "debug", platforms: %i[mri windows]
end
gem "rspec-rails", group: :test
source "https://gems.acme.example" do
  gem "acme-billing"
end
gem "fleet", path: "engines/fleet"
path "engines" do
  gem "billing"
end
gem "rails-html", github: "rails/rails-html"
gemspec path: "tools"
%w[rspec-core rspec-mocks].each { |name| gem name, "3.13" }
["a", "b"].each do |ending|
  gem "acme-#{ending}"
end
gem "edge" if ENV["EDGE"]
eval_gemfile "gemfiles/tools.rb"
gem(*local_gem)
"#;
    let gem_manifest = read_gem_manifest("apps/shop/Gemfile", source_text);
    assert_eq!(
        list_gems(&gem_manifest),
        [
            "3 rails [~> 8.0, >= 8.0.2] [] RubyGems",
            "4 pg [>= 1.1, < 2] [] RubyGems",
            "6 debug [] [development test] RubyGems if",
            "8 rspec-rails [] [test] RubyGems",
            "10 acme-billing [] [] OtherServer",
            "12 fleet [] [] Folder(apps/shop/engines/fleet)",
            "14 billing [] [] Folder(apps/shop/engines)",
            "16 rails-html [] [] Git",
            "18 rspec-core [3.13] [] RubyGems",
            "18 rspec-mocks [3.13] [] RubyGems",
            "20 acme-a [] [] RubyGems",
            "20 acme-b [] [] RubyGems",
            "22 edge [] [] RubyGems if",
        ]
    );
    assert_eq!(gem_manifest.ruby_requirements, ["3.3.6"]);
    assert_eq!(gem_manifest.gemspec_folders, ["apps/shop/tools"]);
    assert_eq!(gem_manifest.evaluated_paths, ["apps/shop/gemfiles/tools.rb"]);
    assert!(gem_manifest.has_unread_gems);
}

#[test]
fn reads_a_gemspec() {
    let source_text = r#"Gem::Specification.new do |spec|
  spec.name = "acme-fleet".freeze
  spec.required_ruby_version = Gem::Requirement.new(">= 3.2".freeze, "< 5")
  spec.add_dependency "rails", Gem::Requirement.new([">= 7.1", "< 9"])
  spec.add_runtime_dependency("dry-types", ["~> 1.7"])
  spec.add_development_dependency "rake"
  if RUBY_VERSION > "3.4"
    spec.add_dependency "csv"
  end
  spec.author.name = other
end
"#;
    let gem_manifest = read_gem_manifest("fleet/acme-fleet.gemspec", source_text);
    assert_eq!(gem_manifest.gem_name.as_deref(), Some("acme-fleet"));
    assert_eq!(gem_manifest.ruby_requirements, [">= 3.2", "< 5"]);
    assert_eq!(
        list_gems(&gem_manifest),
        [
            "4 rails [>= 7.1, < 9] [] Unknown",
            "5 dry-types [~> 1.7] [] Unknown",
            "6 rake [] [development] Unknown",
            "8 csv [] [] Unknown if",
        ]
    );
}

#[test]
fn leaves_the_server_open_if_a_file_names_two() {
    let source_text = "source \"https://rubygems.org\"\nsource \"https://gems.acme.example\"\ngem \"rack\"\ngem \"puma\", source: \"https://rubygems.org\"\n";
    let gem_manifest = read_gem_manifest("Gemfile", source_text);
    assert_eq!(
        list_gems(&gem_manifest),
        ["3 rack [] [] Unknown", "4 puma [] [] RubyGems"]
    );

    // read gem.coop as RubyGems.org, because it copies every gem, but not the groups of gems below it
    let source_text = "source \"https://gem.coop\"\ngem \"rack\"\ngem \"puma\", source: \"https://gem.coop/@acme\"\n";
    let gem_manifest = read_gem_manifest("Gemfile", source_text);
    assert_eq!(
        list_gems(&gem_manifest),
        ["2 rack [] [] RubyGems", "3 puma [] [] OtherServer"]
    );

    // read an address that can change as another server
    let gem_manifest = read_gem_manifest("Gemfile", "source ENV.fetch(\"GEMS\")\ngem \"rack\"\n");
    assert_eq!(list_gems(&gem_manifest), ["2 rack [] [] OtherServer"]);
}

#[test]
fn finds_the_files_that_a_gemfile_reads() {
    let source_text = "ruby file: \".ruby-version\"\neval_gemfile File.expand_path(\"../Gemfile.local\", __FILE__)\neval_gemfile File.join(__dir__, \"shared\", \"Gemfile\")\neval_gemfile \"#{__dir__}/../Gemfile\"\neval_gemfile(local_path)\n";
    let gem_manifest = read_gem_manifest("apps/shop/Gemfile", source_text);
    assert_eq!(
        gem_manifest.ruby_version_path.as_deref(),
        Some("apps/shop/.ruby-version")
    );
    assert_eq!(
        gem_manifest.evaluated_paths,
        ["apps/shop/Gemfile.local", "apps/shop/shared/Gemfile", "apps/Gemfile"]
    );
    assert!(gem_manifest.has_unread_gems);
}

#[test]
fn stops_at_the_limits_of_a_hostile_file() {
    // declare many gems from a few loops, below many blocks
    let long_list = (0..3_000)
        .map(|gem_index| format!("gem{gem_index}"))
        .collect::<Vec<_>>()
        .join(" ");
    let open_blocks = "group :test do\n".repeat(3_000);
    let gem_loops = format!("%w[{long_list}].each {{ |name| gem name }}\n").repeat(20);
    let close_blocks = "end\n".repeat(3_000);
    let source_text = format!("{open_blocks}{gem_loops}{close_blocks}");

    // keep the first gems and say that others are missing
    let gem_manifest = read_gem_manifest("Gemfile", &source_text);
    assert_eq!(gem_manifest.requires.len(), MAXIMUM_GEMS);
    assert!(gem_manifest.has_unread_gems);
    assert_eq!(gem_manifest.requires[0].groups.len(), MAXIMUM_GROUPS);
}

#[test]
fn stops_once_a_loop_repeats_too_much_text() {
    // repeat three long texts for each name of a loop
    let gem_names = (0..3_000)
        .map(|gem_index| format!("gem{gem_index}"))
        .collect::<Vec<_>>()
        .join(" ");
    let long_text = "a".repeat(500);

    // declare one more gem after the loop
    let source_text = format!(
        "%w[{gem_names}].each {{ |name| gem name, \"{long_text}\", [\"{long_text}\"], group: :{long_text} }}\ngem \"rack\"\n"
    );

    // keep the gems up to the limit and say that others are missing
    let gem_manifest = read_gem_manifest("Gemfile", &source_text);
    assert_eq!(gem_manifest.requires.len(), MAXIMUM_ROW_BYTES.div_ceil(1_505));
    assert!(gem_manifest.has_unread_gems);

    // read no list that is too long for the versions of a gem
    let long_list = "\"< 9\", ".repeat(3_000);
    let gem_manifest = read_gem_manifest("Gemfile", &format!("gem \"rack\", [{long_list}]\n"));
    assert_eq!(list_gems(&gem_manifest), ["1 rack [] [] Unknown if"]);
}

#[test]
fn tells_a_manifest_from_a_class_named_gems() {
    for file_path in [
        "Gemfile",
        "gems.rb",
        "app/gems.rb",
        "engines/fleet/fleet.gemspec",
        ".gemspec",
    ] {
        assert!(is_gem_manifest(file_path), "{file_path}");
    }
    for file_path in [
        "lib/gems.rb",
        "app/models/gems.rb",
        "app/models/shop/gems.rb",
        "Gemfile.lock",
    ] {
        assert!(!is_gem_manifest(file_path), "{file_path}");
    }
}
