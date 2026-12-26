//! Reads repositories of many small files that someone crafted to use up the time or the memory of a read. Each read has
//! to end in the time that its files need.

use source_reader::read_result::ReadResult;

use crate::projects::{CONTROLLER_PATH, SERVICE_PATH, add_model_files, find_check_lines};
use crate::support::{list_calls, list_checks, list_references};
use crate::thread_reads::assert_same_on_threads;
use crate::timed_reads::{read_in_time, repeat_text};

/// Reads files beside the models of the shop. The read has to end in time.
fn read_project_in_time(source_files: &[(&str, &str)], other_files: &[(String, String)]) -> ReadResult {
    let other_files = other_files
        .iter()
        .map(|(file_path, file_text)| (file_path.as_str(), file_text.as_str()));
    let source_files: Vec<(&str, &str)> = source_files.iter().copied().chain(other_files).collect();
    read_in_time("performance", &add_model_files(&source_files))
}

/// Writes many files, each from its index.
fn write_files(file_count: usize, to_file: impl Fn(usize) -> (String, String)) -> Vec<(String, String)> {
    (0..file_count).map(to_file).collect()
}

/// Writes the gemspecs of many gems and the lines of a Gemfile that name them.
fn write_gems(gem_count: usize) -> (String, Vec<(String, String)>) {
    let gem_lines = repeat_text(gem_count, |gem_index| {
        format!("gem \"gem{gem_index}\", path: \"gems/gem{gem_index}\"\n")
    });

    // write the gemspec of each one into its folder
    let gem_files = write_files(gem_count, |gem_index| {
        let gem_text = format!("Gem::Specification.new do |spec|\n  spec.name = \"gem{gem_index}\"\nend\n");
        (format!("gems/gem{gem_index}/gem{gem_index}.gemspec"), gem_text)
    });
    (format!("gem \"rails\"\n{gem_lines}"), gem_files)
}

#[test]
fn loads_a_limited_number_of_files_in_the_loops_of_one_file() {
    let folder_globs = ["\"lib/**/*.rb\""; 60].join(", ");
    let loop_code = repeat_text(200, |_| format!("Dir[{folder_globs}].each {{ |path| require path }}\n"));
    let part_files = write_files(4200, |part_index| {
        (format!("lib/part{part_index}.rb"), format!("PART{part_index} = 5\n"))
    });

    // expect as many files as the limit allows. 4,200 files match each glob
    let read_result = read_project_in_time(&[("bin/all.rb", &loop_code)], &part_files);
    assert_eq!(list_references(&read_result, "bin/all.rb").len(), 4096);
}

#[test]
fn finds_a_file_among_many_gems() {
    let (gemfile_text, mut project_files) = write_gems(512);
    let require_lines = repeat_text(10_000, |line_index| format!("require \"part{line_index}\"\n"));
    let route_names = repeat_text(5000, |route_index| format!("  resources :part{route_index}\n"));
    project_files.push(("gems/gem500/lib/part9999.rb".to_owned(), "PART = 5\n".to_owned()));
    project_files.push((
        "gems/gem500/app/controllers/part4999_controller.rb".to_owned(),
        "class Part4999Controller < ApplicationController\nend\n".to_owned(),
    ));

    // name the files of the last gems
    let source_files = [
        ("Gemfile", &gemfile_text[..]),
        ("lib/parts.rb", &require_lines),
        (
            "config/routes.rb",
            &format!("Rails.application.routes.draw do\n{route_names}end\n"),
        ),
    ];
    let read_result = read_project_in_time(&source_files, &project_files);
    assert_eq!(
        list_references(&read_result, "lib/parts.rb"),
        ["gems/gem500/lib/part9999.rb"]
    );
    assert_eq!(
        list_references(&read_result, "config/routes.rb"),
        ["gems/gem500/app/controllers/part4999_controller.rb"]
    );
}

#[test]
fn compares_a_limited_number_of_paths_with_the_globs_of_a_repository() {
    let mut project_files = write_files(8000, |page_index| {
        (
            format!("app/views/page{page_index}.html.erb"),
            "<p>Open</p>\n".to_owned(),
        )
    });

    // write globs that start at the root of the repository
    project_files.extend(write_files(20, |file_index| {
        let loop_code = repeat_text(1200, |line_index| {
            format!("Dir[\"*/part{file_index}_{line_index}.rb\"].each {{ |path| require path }}\n")
        });
        (format!("bin/all{file_index}.rb"), loop_code)
    }));

    // expect the file of an early glob, and none after the last one
    let source_files = [("lib/part0_0.rb", "PART = 0\n"), ("lib/part19_1199.rb", "PART = 19\n")];
    let read_result = read_project_in_time(&source_files, &project_files);
    assert_eq!(list_references(&read_result, "bin/all0.rb"), ["lib/part0_0.rb"]);
    assert_eq!(list_references(&read_result, "bin/all19.rb"), [""; 0]);
}

#[test]
fn finds_a_class_that_many_gems_could_hold() {
    let (gemfile_text, mut project_files) = write_gems(300);
    for gem_index in 0..300 {
        let part_calls = repeat_text(40, |part_index| {
            format!("    Part{}.new.run\n", (gem_index * 7 + part_index) % 300)
        });
        project_files.push((
            format!("gems/gem{gem_index}/app/services/part{gem_index}.rb"),
            format!("class Part{gem_index}\n  def run\n{part_calls}  end\nend\n"),
        ));
    }

    // call a class of another gem
    let service_text = "class RentalReport\n  def run\n    Part299.new.run\n  end\nend\n";
    let source_files = [("Gemfile", &gemfile_text[..]), (SERVICE_PATH, service_text)];
    let read_result = read_project_in_time(&source_files, &project_files);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        [
            "Part299 gems/gem299/app/services/part299.rb:3",
            "run gems/gem299/app/services/part299.rb:3"
        ]
    );
}

#[test]
fn reads_a_class_with_thousands_of_parts_and_modules_in_time() {
    let module_code = repeat_text(3000, |module_index| format!("module Part{module_index}\nend\n"));
    let include_lines = repeat_text(3000, |module_index| format!("  include Part{module_index}\n"));
    let class_parts = repeat_text(3000, |_| "class Rental < ApplicationRecord\nend\n".to_owned());

    // read a relation of the class in a loop
    let service_text = "class RentalReport
  def write_all
    Rental.limit(5).each { |rental| rental.customer.name }
  end
end
";
    let source_files = [
        (SERVICE_PATH, service_text),
        ("lib/parts.rb", &module_code),
        ("lib/rental_parts.rb", &class_parts),
        ("lib/rental_modules.rb", &format!("class Rental\n{include_lines}end\n")),
    ];
    let read_result = read_project_in_time(&source_files, &[]);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3]);
}

#[test]
fn searches_a_limited_number_of_types_for_each_super() {
    // include a chain of modules in each of 2,000 others
    let chain_code = repeat_text(62, |module_index| {
        format!("module Chain{module_index}\n  include Chain{}\nend\n", module_index + 1)
    });
    let module_code = repeat_text(2000, |module_index| {
        format!("module Part{module_index}\n  include Chain0\nend\n")
    });

    // include them all in a class whose methods call `super`
    let include_lines = repeat_text(2000, |module_index| format!("  include Part{module_index}\n"));
    let method_code = repeat_text(3000, |method_index| {
        format!("  def name{method_index}\n    super\n  end\n")
    });

    // find the method of the module that the class includes last
    let page_code =
        format!("class Page\n{include_lines}  include Named\n{method_code}  def title\n    super\n  end\nend\n");
    let source_files = [
        ("lib/chains.rb", &format!("{chain_code}module Chain62\nend\n")[..]),
        ("lib/parts.rb", &module_code),
        ("lib/named.rb", "module Named\n  def title\n    1\n  end\nend\n"),
        ("lib/page.rb", &page_code),
    ];
    let read_result = read_project_in_time(&source_files, &[]);
    assert_eq!(list_calls(&read_result, "lib/page.rb"), ["title lib/named.rb:11004"]);
}

#[test]
fn asks_a_limited_number_of_subclasses_for_their_own_method() {
    // declare one method in the first class and thousands of others in each class of the chain
    let mut class_files = write_files(4, |class_index| {
        let parent_name = match class_index {
            0 => "Report".to_owned(),
            _ => format!("Wide{}", class_index - 1),
        };
        let method_code = repeat_text(14_000, |method_index| format!("def m{method_index};end\n"));
        let class_code = format!("class Wide{class_index} < {parent_name}\n{method_code}end\n");
        (format!("app/reports/wide{class_index}.rb"), class_code)
    });
    let subclass_code = repeat_text(5000, |class_index| format!("class Small{class_index} < Wide3;end\n"));
    class_files.push(("app/reports/small.rb".to_owned(), subclass_code));
    class_files.push((
        "app/reports/report.rb".to_owned(),
        "class Report\n  def write = Rental.find_by(number: 1)\nend\n".to_owned(),
    ));

    // the loop calls the method of the first class for each number
    let service_text =
        "class RentalReport\n  def show(numbers)\n    numbers.each { |number| Report.new.write }\n  end\nend\n";
    let read_result = read_project_in_time(&[(SERVICE_PATH, service_text)], &class_files);
    assert_eq!(
        find_check_lines(&list_checks(&read_result, SERVICE_PATH), "loopQuery"),
        [3]
    );
}

#[test]
fn keeps_a_limited_number_of_relations_that_a_method_reads() {
    // declare the relations in four files, because one file has less room for names
    let relation_files = write_files(4, |file_index| {
        let relation_lines = repeat_text(4000, |line_index| {
            format!("  has_many :a{}\n", file_index * 4000 + line_index)
        });
        (
            format!("app/models/rental/parts{file_index}.rb"),
            format!("class Rental\n{relation_lines}end\n"),
        )
    });

    // read them all in one method, which a loop calls
    let relation_reads = repeat_text(16_000, |relation_index| format!("a{relation_index}.to_a\n"));
    let method_text = format!("class Rental\n  def list_parts\n{relation_reads}  end\nend\n");
    let service_text = "class RentalReport
  def write_all
    Rental.limit(5).each { |rental| rental.list_parts }
  end
end
";
    let source_files = [
        (SERVICE_PATH, service_text),
        ("app/models/rental/list_parts.rb", &method_text),
    ];
    let read_result = read_project_in_time(&source_files, &relation_files);
    let found_checks = list_checks(&read_result, SERVICE_PATH);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [3]);
}

#[test]
fn gives_a_template_a_limited_number_of_variables() {
    let variable_lines = repeat_text(4000, |variable_index| {
        format!("    @rentals{variable_index:04} = Rental.limit(5)\n")
    });
    let render_lines = repeat_text(1000, |page_index| format!("    render \"page{page_index}\"\n"));
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  def index\n{variable_lines}{render_lines}  end\nend\n"
    );

    // read the last variable that the action keeps and the first one that no longer fits
    let page_text = "<% @rentals0063.each { |rental| rental.customer.name } %>
<% @rentals0064.each { |rental| rental.customer.name } %>
";
    let page_files = write_files(1000, |page_index| {
        (
            format!("app/views/rentals/page{page_index}.html.erb"),
            page_text.to_owned(),
        )
    });
    let read_result = read_project_in_time(&[(CONTROLLER_PATH, &controller_text)], &page_files);
    let found_checks = list_checks(&read_result, "app/views/rentals/page999.html.erb");
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [1]);
}

#[test]
fn chooses_the_same_variables_on_every_thread() {
    // set more variables than one template gets
    let variable_lines = repeat_text(300, |variable_index| {
        format!("    @rentals{variable_index} = Rental.limit(5)\n")
    });
    let controller_text =
        format!("class RentalsController < ApplicationController\n  def index\n{variable_lines}  end\nend\n");

    // read them in the reverse order
    let page_text = repeat_text(300, |variable_index| {
        let variable_index = 299 - variable_index;
        format!("<% @rentals{variable_index}.each {{ |rental| rental.customer.name }} %>\n")
    });
    assert_same_on_threads(&add_model_files(&[
        (CONTROLLER_PATH, &controller_text),
        ("app/views/rentals/index.html.erb", &page_text),
    ]));
}

#[test]
fn reads_the_filters_of_a_class_once_for_all_of_its_actions() {
    // write 1,500 actions that each set a variable
    let action_code = repeat_text(1500, |action_index| {
        format!("  def show{action_index}\n    @bikes{action_index} = Bike.limit(5)\n  end\n")
    });

    // run 200 filters before each of them
    let filter_names: Vec<String> = (0..200)
        .map(|filter_index| format!(":load_rentals{filter_index}"))
        .collect();
    let filter_code = repeat_text(200, |filter_index| {
        format!("  def load_rentals{filter_index}\n    @rentals{filter_index} = Rental.limit(5)\n  end\n")
    });
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  before_action {}\n{action_code}{filter_code}end\n",
        filter_names.join(", ")
    );

    // show in each page what the first filter and the page's own action set
    let page_files = write_files(1500, |page_index| {
        let page_text = format!(
            "<% @rentals0.each {{ |rental| rental.customer.name }} %>\n<% @bikes{page_index}.each {{ |bike| bike.brand.name }} %>\n"
        );
        (format!("app/views/rentals/show{page_index}.html.erb"), page_text)
    });

    // look at one of the last pages
    let read_result = read_project_in_time(&[(CONTROLLER_PATH, &controller_text)], &page_files);
    let found_checks = list_checks(&read_result, "app/views/rentals/show900.html.erb");
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [1, 2]);
}

#[test]
fn renders_only_the_inherited_actions_with_a_page() {
    // declare 5,000 actions in the parent of 2,000 controllers
    let action_code = repeat_text(5000, |action_index| format!("  def show{action_index}\n  end\n"));
    let parent_text = format!(
        "class BaseController < ApplicationController\n  before_action :load_rentals\n{action_code}  def load_rentals\n    \
         @rentals = Rental.limit(5)\n  end\nend\n"
    );
    let child_code = repeat_text(2000, |child_index| {
        format!("class Shop{child_index}Controller < BaseController\nend\n")
    });

    // show the rows of the parent's filter
    let page_text = "<% @rentals.each { |rental| rental.customer.name } %>\n";
    let source_files = [
        ("app/controllers/base_controller.rb", &parent_text[..]),
        ("app/controllers/shops_controller.rb", &child_code),
        ("app/views/shop1999/show4999.html.erb", page_text),
    ];
    let read_result = read_project_in_time(&source_files, &[]);
    let found_checks = list_checks(&read_result, "app/views/shop1999/show4999.html.erb");
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [1]);
}
