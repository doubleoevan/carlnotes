//! Reads small files that someone crafted to use up the time or the memory of a read. Each read has to end in the time
//! that a file of its length needs.

use source_reader::read_result::UnreadReason;

use crate::projects::{SERVICE_PATH, find_check_lines, read_beside_models};
use crate::support::{list_calls, list_checks, list_references};
use crate::timed_reads::{read_in_time, read_part_in_time, repeat_text};

#[test]
fn says_that_a_file_with_too_many_calls_or_values_is_unread() {
    let page_code = repeat_text(33_000, |_| "A.b 1\n".to_owned());
    let template_code = repeat_text(33_000, |_| "<% A.b 1 %>\n".to_owned());

    // give each of the relations the 61 options of the block around them
    let shared_options = repeat_text(60, |option_index| format!("option{option_index}: 1, "));
    let relation_code = repeat_text(5000, |relation_index| format!("  has_many :bikes{relation_index}\n"));
    let model_code =
        format!("class Shop\n  with_options {shared_options}class_name: \"Bike\" do\n{relation_code}  end\nend\n");
    let source_files = [
        ("app/models/shop.rb", &model_code[..]),
        ("app/page.rb", &page_code),
        ("app/short_page.rb", "A.b 1\n"),
        ("app/views/pages/show.html.erb", &template_code),
    ];

    // expect every path once, either with its results or with the reason
    let read_result = read_part_in_time("security", &source_files);
    let read_paths = read_result.file_readings.iter();
    let read_paths = read_paths.map(|file_reading| &*file_reading.source_file.path);
    assert_eq!(read_paths.collect::<Vec<_>>(), ["app/short_page.rb"]);

    // compare the reasons
    let unread_paths = read_result.unread_paths.iter();
    let unread_paths = unread_paths.map(|unread_path| (&*unread_path.path, unread_path.reason));
    assert_eq!(
        unread_paths.collect::<Vec<_>>(),
        [
            ("app/models/shop.rb", UnreadReason::ParseFailure),
            ("app/page.rb", UnreadReason::ParseFailure),
            ("app/views/pages/show.html.erb", UnreadReason::ParseFailure),
        ]
    );
}

#[test]
fn stops_at_modules_that_include_each_other() {
    let module_code = repeat_text(3000, |module_index| {
        let next_index = (module_index + 1) % 3000;
        format!("module Part{module_index}\n  include Part{next_index}\n  extend Part{next_index}\nend\n")
    });
    let page_code = "class Page\n  include Part0\n  def show\n    missing\n    Part0.missing\n  end\nend\n";

    // call a method that no module has
    let source_files = [("lib/parts.rb", &module_code[..]), ("app/page.rb", page_code)];
    let read_result = read_in_time("performance", &source_files);
    assert!(list_calls(&read_result, "app/page.rb").is_empty());
}

#[test]
fn joins_a_module_that_many_files_open() {
    let part_files: Vec<(String, String)> = (0..10_000)
        .map(|file_index| {
            let part_code = format!("module Fleet\n  def self.name{file_index}\n    Fleet.name7\n  end\nend\n");
            (format!("lib/fleet/part{file_index}.rb"), part_code)
        })
        .collect();

    // expect the last file to call the method of `part7.rb`
    let part_texts = part_files
        .iter()
        .map(|(file_path, part_code)| (file_path.as_str(), part_code.as_str()));
    let source_files: Vec<(&str, &str)> = part_texts.collect();
    let read_result = read_in_time("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "lib/fleet/part9999.rb"),
        ["name7 lib/fleet/part7.rb:3"]
    );
}

#[test]
fn ends_in_time_with_deep_blocks_and_a_long_hash() {
    let nested_blocks = format!(
        "{}Rental.first{}\n",
        "rows.each { |row| ".repeat(10_000),
        " }".repeat(10_000)
    );
    let hash_pairs = repeat_text(100_000, |pair_index| format!("  item{pair_index}: {pair_index},\n"));
    let long_hash = format!("PRICES = {{\n{hash_pairs}}}\n");

    // expect the results of the file beside them
    let page_code = "class Page\n  def show\n    Rental.new\n  end\nend\n";
    let source_files = [
        ("app/models/page.rb", page_code),
        ("app/models/rental.rb", "class Rental\nend\n"),
        ("lib/blocks.rb", &nested_blocks),
        ("lib/prices.rb", &long_hash),
    ];
    let read_result = read_part_in_time("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "app/models/page.rb"),
        ["Rental app/models/rental.rb:3"]
    );
}

#[test]
fn reads_names_and_texts_inside_each_other() {
    let nested_patterns = format!(
        "case row\nin {}total{}\n  total\nend\n",
        "{a: ".repeat(20_000),
        "}".repeat(20_000)
    );
    let nested_targets = format!("{}total{} = row\n", "(a, ".repeat(20_000), ")".repeat(20_000));
    let nested_parameters = format!(
        "rows.each {{ |{}total{}| total }}\n",
        "(a, ".repeat(20_000),
        ")".repeat(20_000)
    );
    let text_starts = repeat_text(5000, |text_index| format!("note = <<~TEXT{text_index}\n  #{{\n"));
    let text_ends = repeat_text(5000, |text_index| format!("  }}\nTEXT{}\n", 4999 - text_index));
    let nested_texts = format!("note = {}total{}\n", "\"#{".repeat(39_000), "}\"".repeat(39_000));

    // expect the results of the file beside them
    let page_code = "class Page\n  def show\n    Rental.new\n  end\nend\n";
    let source_files = [
        ("app/models/page.rb", page_code),
        ("app/models/rental.rb", "class Rental\nend\n"),
        ("lib/patterns.rb", &nested_patterns),
        ("lib/targets.rb", &nested_targets),
        ("lib/parameters.rb", &nested_parameters),
        ("lib/texts.rb", &format!("{text_starts}total\n{text_ends}")),
        ("lib/notes.rb", &nested_texts),
        ("app/views/page.html.erb", &"<%".repeat(50_000)),
    ];
    let read_result = read_in_time("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "app/models/page.rb"),
        ["Rental app/models/rental.rb:3"]
    );
}

#[test]
fn searches_a_limited_number_of_parents_for_each_part_of_a_constant() {
    let module_code = repeat_text(64, |module_index| format!("module Part{module_index}\nend\n"));
    let included_modules = repeat_text(64, |module_index| format!("  include Part{module_index}\n"));

    // go through a constant that names its own class again and again
    let constant_code = format!("Page{}", "::Next".repeat(20_000));
    let page_code = format!(
        "{module_code}class Page\n{included_modules}  Next = Page\n  def show\n    {constant_code}\n  end\nend\n"
    );
    read_in_time("performance", &[("lib/page.rb", &page_code)]);
}

#[test]
fn stops_at_aliases_and_delegates_that_lead_to_each_other() {
    let alias_code = repeat_text(5000, |alias_index| {
        let next_index = (alias_index + 1) % 5000;
        format!(
            "  alias_method :name{alias_index}, :name{next_index}\n  delegate :size{alias_index}, to: :name{next_index}\n"
        )
    });

    // call the first of them
    let page_code = format!("class Page\n{alias_code}  def show\n    name0.size0\n  end\nend\n");
    read_in_time("performance", &[("lib/page.rb", &page_code)]);

    // name one constant after the next
    let constant_code = repeat_text(5000, |constant_index| {
        format!("Name{constant_index} = Name{}\n", (constant_index + 1) % 5000)
    });
    let read_result = read_in_time(
        "performance",
        &[(
            "lib/names.rb",
            &format!("{constant_code}Name0.show\nName1::Name2.show\n"),
        )],
    );
    assert!(list_references(&read_result, "lib/names.rb").is_empty());
}

#[test]
fn gives_methods_to_a_limited_number_of_enum_values() {
    let value_names = repeat_text(100, |value_index| format!("kind{value_index} "));
    let model_comments = repeat_text(200, |_| "  # Lists the rentals of a shop.\n".to_owned());
    let model_code = format!(
        "class Rental < ApplicationRecord\n{model_comments}  kinds = %i[{value_names}]\n  belongs_to :customer\n  \
         enum first: kinds, last: kinds, later: kinds, _prefix: true\nend\n"
    );
    let service_code = "\
class RentalReport
  def show
    Rental.last_kind99.each { |rental| write(rental.customer.name) }
    Rental.later_kind99.each { |rental| write(rental.customer.name) }
  end
end
";

    // the values of the first two columns stay below the limit
    let read_result = read_beside_models(&[("app/models/rental.rb", &model_code), (SERVICE_PATH, service_code)]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3]);
}

#[test]
fn keeps_the_parent_of_a_small_model_with_long_enums() {
    let value_names = repeat_text(60, |value_index| format!("kind{value_index} "));
    let model_code = format!(
        "class Rental < ApplicationRecord\n  kinds = %i[{value_names}]\n  belongs_to :customer\n  \
         enum :insurance_grade, kinds, prefix: true\n  enum :return_station, kinds, prefix: true\nend\n"
    );
    let service_code = "\
class RentalReport
  def show
    Rental.all.each { |rental| write(rental.customer.name) }
    Rental.insurance_grade_kind0.each { |rental| write(rental.customer.name) }
    Rental.return_station_kind59.each { |rental| write(rental.customer.name) }
  end
end
";

    // the names of the methods take most of the room for the file's names, and the last value gets none
    let read_result = read_beside_models(&[("app/models/rental.rb", &model_code), (SERVICE_PATH, service_code)]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3, 4]);
}
