//! Checks the lazy relations that a template reads on the rows that the code around it passes.

use crate::projects::{CONTROLLER_PATH, find_check_lines, read_beside_models};
use crate::support::{list_calls, list_checks, list_references};

/// Names the page of the rentals.
const PAGE_PATH: &str = "app/views/rentals/index.html.erb";

/// Names the partial of one rental.
const PARTIAL_PATH: &str = "app/views/rentals/_rental.html.erb";

/// Prints the customer of a rental.
const PARTIAL_TEXT: &str = "<p>\n  <%= rental.customer.name %>\n</p>\n";

/// Writes a controller whose action `index` has one line of code.
fn write_controller(action_line: &str) -> String {
    format!("class RentalsController < ApplicationController\n  def index\n    {action_line}\n  end\nend\n")
}

/// Lists the candidates of one file among files beside the models.
fn list_file_checks(source_files: &[(&str, &str)], checked_path: &str) -> Vec<String> {
    list_checks(&read_beside_models(source_files), checked_path)
}

/// Lists the candidates of the rental's partial for an action's line and the text of its page.
fn list_partial_checks(action_line: &str, page_text: &str) -> Vec<String> {
    let controller_text = write_controller(action_line);
    let source_files = [
        (CONTROLLER_PATH, controller_text.as_str()),
        (PAGE_PATH, page_text),
        (PARTIAL_PATH, PARTIAL_TEXT),
    ];
    list_file_checks(&source_files, PARTIAL_PATH)
}

#[test]
fn reads_the_rows_of_an_action_in_its_page() {
    let page_texts = [
        (
            "app/views/rentals/index.html.erb",
            "<% @rentals.each do |rental| %>\n  <%= rental.customer.name %>\n<% end %>\n",
        ),
        (
            "app/views/rentals/index.html.haml",
            "- @rentals.each do |rental|\n  %p= rental.customer.name\n",
        ),
        (
            "app/views/rentals/index.html.slim",
            "- @rentals.each do |rental|\n  p = rental.customer.name\n",
        ),
    ];
    for (page_path, page_text) in page_texts {
        let lazy_text = write_controller("@rentals = Rental.limit(20)");
        assert_eq!(
            list_file_checks(&[(CONTROLLER_PATH, &lazy_text), (page_path, page_text)], page_path),
            ["loopQuery:2 Ruby Rental.customer, with rows from RentalsController.index"]
        );

        // load the customers early
        let loading_text = write_controller("@rentals = Rental.includes(:customer).limit(20)");
        assert!(list_file_checks(&[(CONTROLLER_PATH, &loading_text), (page_path, page_text)], page_path).is_empty());
    }
}

#[test]
fn leaves_out_the_comments_of_a_page() {
    // write the same code in a comment, in a tag that the page prints as it stands and after a comment sign
    let page_text = "<% @rentals.each do |rental| %>
  <%# rental.customer.name %>
  <%#= rental_price(rental) %>
  <%% rental.customer.name %>
  <%%= rental_price(rental) %>
  <% # rental.customer.name %>
  <% # rental_price(rental) %>
<% end %>
";
    let helper_file = (
        "app/helpers/rentals_helper.rb",
        "module RentalsHelper\n  def rental_price(rental)\n  end\nend\n",
    );
    let controller_text = write_controller("@rentals = Rental.limit(20)");
    let page_result = read_beside_models(&[(CONTROLLER_PATH, &controller_text), (PAGE_PATH, page_text), helper_file]);
    assert!(list_checks(&page_result, PAGE_PATH).is_empty());
    assert!(list_calls(&page_result, PAGE_PATH).is_empty());
    assert!(list_references(&page_result, PAGE_PATH).is_empty());
}

#[test]
fn leaves_out_the_part_of_a_page_that_a_cache_keeps() {
    let page_texts = [
        (
            "app/views/rentals/index.html.erb",
            "<% @rentals.each do |rental| %>
  <% cache rental do %>
    <%= rental.customer.name %>
  <% end %>
  <%= rental.customer.name %>
<% end %>
",
            5,
        ),
        (
            "app/views/rentals/index.html.haml",
            "- @rentals.each do |rental|
  - cache rental do
    %p= rental.customer.name
  %p= rental.customer.name
",
            4,
        ),
    ];
    for (page_path, page_text, checked_line) in page_texts {
        let controller_text = write_controller("@rentals = Rental.limit(20)");
        let page_checks = list_file_checks(
            &[(CONTROLLER_PATH, &controller_text), (page_path, page_text)],
            page_path,
        );
        assert_eq!(
            find_check_lines(&page_checks, "loopQuery"),
            [checked_line],
            "{page_path}"
        );
    }
}

#[test]
fn runs_a_partial_once_for_each_row() {
    let page_texts = [
        "<%= render @rentals %>",
        "<%= render partial: \"rental\", collection: @rentals %>",
        "<%= render partial: \"rentals/rental\", collection: @rentals, as: :rental %>",
        "<%= render(partial: @rentals) || \"none\" %>",
        "<% @rentals.each do |rental| %><%= render rental %><% end %>",
        "<% @rentals.each do |rental| %><%= render \"rental\", rental: rental %><% end %>",
        "<% @rentals.each do |rental| %><%= render partial: \"rental\", object: rental %><% end %>",
        "<% @rentals.each do |row| %><%= render partial: \"rental\", locals: { rental: row } %><% end %>",
    ];
    for page_text in page_texts {
        let lazy_checks = list_partial_checks("@rentals = Rental.limit(20)", page_text);
        assert_eq!(find_check_lines(&lazy_checks, "loopQuery"), [2], "{page_text}");

        // load the customers early
        let loaded_checks = list_partial_checks("@rentals = Rental.includes(:customer).limit(20)", page_text);
        assert!(loaded_checks.is_empty(), "{page_text}");
    }

    // render the partial for one row, and once with a list as its variable
    for (action_line, page_text) in [
        ("@rental = Rental.find(4)", "<%= render @rental %>"),
        (
            "@rentals = Rental.limit(20)",
            "<%= render \"rental\", collection: @rentals %>",
        ),
    ] {
        assert!(list_partial_checks(action_line, page_text).is_empty(), "{page_text}");
    }
}

#[test]
fn names_the_action_that_loads_no_relation() {
    let controller_text = "class RentalsController < ApplicationController
  def index
    @rentals = Rental.includes(:customer).limit(20)
  end

  def late
    @rentals = Rental.where(late: true).limit(20)
    render :index
  end
end
";
    let page_text = "<% @rentals.each do |rental| %>\n  <%= rental.customer.name %>\n<% end %>\n";
    assert_eq!(
        list_file_checks(&[(CONTROLLER_PATH, controller_text), (PAGE_PATH, page_text)], PAGE_PATH),
        ["loopQuery:2 Ruby Rental.customer, with rows from RentalsController.late"]
    );
}

#[test]
fn finds_the_template_of_a_parent_controller() {
    let source_files = [
        (
            "app/controllers/application_controller.rb",
            "class ApplicationController < ActionController::Base\nend\n",
        ),
        (
            "app/controllers/admin/rentals_controller.rb",
            "class Admin::RentalsController < ApplicationController
  def index
    @rentals = Rental.limit(20)
    render partial: \"flash\" if params[:late]
  end
end
",
        ),
        (
            "app/views/application/index.html.erb",
            "<% @rentals.each do |rental| %>\n  <%= rental.customer.name %>\n<% end %>\n",
        ),
        (
            "app/views/application/_flash.html.erb",
            "<p><%= flash[:notice] %></p>\n",
        ),
    ];
    let read_result = read_beside_models(&source_files);
    assert_eq!(
        list_references(&read_result, "app/controllers/admin/rentals_controller.rb"),
        [
            "app/controllers/application_controller.rb",
            "app/models/rental.rb",
            "app/views/application/_flash.html.erb",
            "app/views/application/index.html.erb",
        ]
    );
    assert_eq!(
        list_checks(&read_result, "app/views/application/index.html.erb"),
        ["loopQuery:2 Ruby Rental.customer, with rows from Admin::RentalsController.index"]
    );
}

#[test]
fn renders_the_partial_of_the_controllers_namespace() {
    let controller_text = "class Admin::RentalsController < ApplicationController
  def index
    @rentals = Rental.limit(20)
  end
end
";
    let source_files = [
        ("app/controllers/admin/rentals_controller.rb", controller_text),
        ("app/views/admin/rentals/index.html.erb", "<%= render @rentals %>\n"),
        ("app/views/admin/rentals/_rental.html.erb", PARTIAL_TEXT),
        (PARTIAL_PATH, PARTIAL_TEXT),
    ];
    let read_result = read_beside_models(&source_files);
    let admin_checks = list_checks(&read_result, "app/views/admin/rentals/_rental.html.erb");
    assert_eq!(find_check_lines(&admin_checks, "loopQuery"), [2]);
    assert!(list_checks(&read_result, PARTIAL_PATH).is_empty());

    // take the partial of the model if the namespace has none
    let read_result = read_beside_models(&[source_files[0], source_files[1], source_files[3]]);
    assert_eq!(
        find_check_lines(&list_checks(&read_result, PARTIAL_PATH), "loopQuery"),
        [2]
    );
}

#[test]
fn looks_for_the_layout_of_a_partial_beside_the_page() {
    let layout_files = [
        ("app/views/layouts/card.html.erb", "<%= yield %>\n"),
        ("app/views/rentals/_card.html.erb", "<%= yield %>\n"),
        (PARTIAL_PATH, PARTIAL_TEXT),
    ];
    let list_templates = |action_line: &str| {
        let controller_text = write_controller(action_line);
        let source_files = [&[(CONTROLLER_PATH, controller_text.as_str())], &layout_files[..]].concat();
        let read_result = read_beside_models(&source_files);

        // keep the template of the layout
        let mut template_paths = list_references(&read_result, CONTROLLER_PATH);
        template_paths.retain(|template_path| template_path.contains("card"));
        template_paths.join(" ")
    };
    assert_eq!(
        list_templates("render partial: \"rental\", layout: \"card\""),
        "app/views/rentals/_card.html.erb"
    );
    assert_eq!(
        list_templates("render :index, layout: \"card\""),
        "app/views/layouts/card.html.erb"
    );
}

#[test]
fn gives_the_variables_of_an_action_to_each_of_its_templates() {
    let controller_text = write_controller("@rentals = Rental.limit(20)");
    let page_text = "<% @rentals.each do |rental| %>\n  <%= rental.customer.name %>\n<% end %>\n";
    let json_text = "json.array! @rentals do |rental|\n  json.name rental.customer.name\nend\n";
    let source_files = [
        (CONTROLLER_PATH, controller_text.as_str()),
        (PAGE_PATH, page_text),
        ("app/views/rentals/index.html+phone.erb", page_text),
        ("app/views/rentals/index.turbo_stream.erb", page_text),
        ("app/views/rentals/index.json.jbuilder", json_text),
    ];
    let read_result = read_beside_models(&source_files);
    for (template_path, _) in &source_files[1..] {
        let template_checks = list_checks(&read_result, template_path);
        assert_eq!(find_check_lines(&template_checks, "loopQuery"), [2], "{template_path}");
    }
}

#[test]
fn takes_the_variables_that_the_filters_of_an_action_set() {
    let controller_text = "class RentalsController < ApplicationController
  before_action :load_rentals, only: %i[index late]
  before_action :load_people, only: :late

  def index
  end

  def late
  end

  def every
  end

  private

  def load_rentals
    @rentals = Rental.limit(20)
  end

  def load_people
    @rentals = @rentals.includes(:customer)
  end
end
";
    let page_text = "<% @rentals.each do |rental| %>\n  <%= rental.customer.name %>\n<% end %>\n";
    let source_files = [
        (CONTROLLER_PATH, controller_text),
        (PAGE_PATH, page_text),
        ("app/views/rentals/late.html.erb", page_text),
        ("app/views/rentals/every.html.erb", page_text),
    ];
    let read_result = read_beside_models(&source_files);
    assert_eq!(
        find_check_lines(&list_checks(&read_result, PAGE_PATH), "loopQuery"),
        [2]
    );
    assert!(list_checks(&read_result, "app/views/rentals/late.html.erb").is_empty());

    // leave out an action with no filter, because two methods of the class set the variable
    assert!(list_checks(&read_result, "app/views/rentals/every.html.erb").is_empty());
}

#[test]
fn passes_the_rows_of_a_page_on_to_its_partials() {
    let controller_text = write_controller("@rentals = Rental.limit(20)");
    let source_files = [
        (CONTROLLER_PATH, controller_text.as_str()),
        (
            PAGE_PATH,
            "<%= render \"list\" %>\n<%= render \"count\", rentals: @rentals %>\n",
        ),
        (
            "app/views/rentals/_list.html.erb",
            "<% @rentals.each do |rental| %>\n  <%= rental.note.text %>\n<% end %>\n",
        ),
        (
            "app/views/rentals/_count.html.erb",
            "<% rentals.each do |rental| %>\n  <%= rental.bikes.count %>\n<% end %>\n",
        ),
    ];
    let read_result = read_beside_models(&source_files);
    let list_loop_query_lines = |partial_path| find_check_lines(&list_checks(&read_result, partial_path), "loopQuery");
    assert_eq!(list_loop_query_lines("app/views/rentals/_list.html.erb"), [2]);
    assert_eq!(list_loop_query_lines("app/views/rentals/_count.html.erb"), [2]);
}

#[test]
fn leaves_out_a_partial_that_no_code_renders() {
    assert_eq!(list_file_checks(&[(PARTIAL_PATH, PARTIAL_TEXT)], PARTIAL_PATH), [""; 0]);
}
