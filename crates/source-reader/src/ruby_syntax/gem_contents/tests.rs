//! Checks the list of the public gems and which gems it finds for a name.

use super::*;

/// Finds the gems of a constant in the modules around the code, each with the constant's full name.
fn find_constant(module_names: &[&str], constant_name: &str) -> Option<(String, &'static str)> {
    let module_names: Vec<String> = module_names
        .iter()
        .map(|module_name| (*module_name).to_owned())
        .collect();
    GEM_CONTENTS.find_constant(&module_names, constant_name)
}

#[test]
fn reads_the_whole_list() {
    let listed_names = read_listed_names();
    assert!(listed_names.len() > 3_000);
    assert_eq!(listed_names["rack-cors"].constants, ["Rack::Cors"]);
}

#[test]
fn finds_the_gem_with_the_longest_name() {
    for (constant_name, gem_name) in [
        ("Rack::Cors", "rack-cors"),
        ("Rack::Utils", "rack"),
        ("Aws::S3::Client", "aws-sdk-s3"),
        ("Aws", "aws-sdk-core"),
        ("ActiveRecord::Base", "activerecord"),
        ("Google::Cloud::Storage", "google-cloud-storage"),
        ("Paperclip::Attachment", "kt-paperclip paperclip"),
    ] {
        let expected_gem = Some((constant_name.to_owned(), gem_name));
        assert_eq!(find_constant(&[], constant_name), expected_gem, "{constant_name}");
    }

    // find nothing for a module that many gems share and for a name with the same start
    assert_eq!(find_constant(&[], "Google"), None);
    assert_eq!(find_constant(&[], "Racks::Cors"), None);
}

#[test]
fn looks_in_the_modules_around_the_code_first() {
    let storage_gem = Some(("Google::Cloud::Storage".to_owned(), "google-cloud-storage"));
    assert_eq!(
        find_constant(&["Google::Cloud", "Google::Cloud::Uploader"], "Storage"),
        storage_gem
    );
    assert_eq!(find_constant(&["Shop"], "::Google::Cloud::Storage"), storage_gem);

    // look at the top level for a name that the module does not have
    let money_gem = Some(("Money".to_owned(), "money"));
    assert_eq!(find_constant(&["Google::Cloud"], "Money"), money_gem);
    assert_eq!(find_constant(&["Rack"], "Shop"), None);
}

#[test]
fn finds_the_gem_of_a_path() {
    assert_eq!(GEM_CONTENTS.find_required_path("rack/cors"), Some("rack-cors"));
    assert_eq!(GEM_CONTENTS.find_required_path("rake/testtask"), Some("rake"));
    assert_eq!(GEM_CONTENTS.find_required_path("shop/rates"), None);
}

#[test]
fn finds_the_gem_of_a_method() {
    assert_eq!(GEM_CONTENTS.find_method("has_paper_trail"), Some("paper_trail"));
    assert_eq!(GEM_CONTENTS.find_method("turbo_frame_tag"), None);
    assert_eq!(
        GEM_CONTENTS.find_template_method("turbo_frame_tag"),
        Some("turbo-rails")
    );
    assert_eq!(
        GEM_CONTENTS.find_template_method("has_paper_trail"),
        Some("paper_trail")
    );
}
