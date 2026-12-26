//! Reads Ruby files that the grammar can't read as they are.

use source_reader::read_result::ReadResult;

use crate::support::{find_reading, list_calls, read_files};

/// Names a file of the application.
const HELPER_PATH: &str = "app/helpers/forms_helper.rb";

/// Lists the names of a file's symbols.
fn list_symbol_names(read_result: &ReadResult, file_path: &str) -> Vec<String> {
    let source_symbols = &find_reading(read_result, file_path).source_file.symbols;
    source_symbols
        .iter()
        .map(|source_symbol| source_symbol.name.to_string())
        .collect()
}

#[test]
fn reads_a_long_heredoc_word() {
    let long_word = "W".repeat(300);
    let helper_text =
        format!("module FormsHelper\n  def terms\n    <<~{long_word}\n      Terms\n    {long_word}\n  end\nend\n");
    let read_result = read_files(
        "performance",
        &[
            (HELPER_PATH, &helper_text),
            ("app/models/rental.rb", "class Rental\nend\n"),
        ],
    );

    // the file and the other file of the read keep their symbols
    assert!(read_result.unread_paths.is_empty());
    assert_eq!(list_symbol_names(&read_result, HELPER_PATH), ["FormsHelper", "terms"]);
    assert_eq!(list_symbol_names(&read_result, "app/models/rental.rb"), ["Rental"]);
}

#[test]
fn reads_a_call_that_ends_with_the_block_of_its_method() {
    let helper_text = r"module FormsHelper
  def rental_form(rental, **options, &)
    form_with model: rental, **options, &
  end

  def shop_form(shop, &)
    form_with(model: shop, &)
  end
end
";
    let read_result = read_files("performance", &[(HELPER_PATH, helper_text)]);
    assert_eq!(
        list_symbol_names(&read_result, HELPER_PATH),
        ["FormsHelper", "rental_form", "shop_form"]
    );
}

#[test]
fn reads_the_template_of_a_generator_as_lines() {
    let template_text =
        "class <%= class_name %>Report\n  def rows\n    Rental.all.each { |rental| rental.customer }\n  end\nend\n";
    let template_path = "lib/generators/report/templates/report.rb";
    let read_result = read_files("performance", &[(template_path, template_text)]);

    // expect no symbol, no call and no failure
    let source_file = &find_reading(&read_result, template_path).source_file;
    assert!(read_result.unread_paths.is_empty());
    assert_eq!((source_file.symbols.iter().count(), source_file.calls.len()), (0, 0));
}

#[test]
fn maps_a_file_with_a_syntax_error() {
    let unclosed_text = r"class Rental
  def total
    rate * days

  def rate
    5
  end
end
";
    let short_value_text = r"class RentalsController
  def index
    json = Rental.limit(5)
    render json:
  end

  def show; end
end
";
    let read_result = read_files(
        "performance",
        &[
            ("app/models/rental.rb", unclosed_text),
            ("app/controllers/rentals_controller.rb", short_value_text),
        ],
    );

    // expect both methods of each file and no failure
    assert!(read_result.unread_paths.is_empty());
    for (file_path, method_names) in [
        ("app/models/rental.rb", ["total", "rate"]),
        ("app/controllers/rentals_controller.rb", ["index", "show"]),
    ] {
        let symbol_names = list_symbol_names(&read_result, file_path);
        for method_name in method_names {
            let has_method = symbol_names.iter().any(|symbol_name| symbol_name == method_name);
            assert!(has_method, "{file_path}: {method_name}");
        }
    }
}

#[test]
fn keeps_the_class_around_a_method_that_raises_in_one_line() {
    let report_text = r#"class Report
  def rows = raise NotImplementedError, "Every report lists its own rows"

  def self.open(path) = raise ArgumentError,
    "No report at #{path}" if path

  def title
    "Report"
  end
end
"#;
    let report_path = "app/models/report.rb";
    let read_result = read_files(
        "performance",
        &[
            (report_path, report_text),
            ("lib/run.rb", "Report.new.title\nReport.open(\"day\")\n"),
        ],
    );
    assert_eq!(
        list_symbol_names(&read_result, report_path),
        ["Report", "rows", "open", "title"]
    );
    assert_eq!(
        list_calls(&read_result, "lib/run.rb"),
        [
            "Report app/models/report.rb:1",
            "title app/models/report.rb:1",
            "open app/models/report.rb:2"
        ]
    );
}
