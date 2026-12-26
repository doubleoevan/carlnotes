//! Checks the templates of Jbuilder and of RABL, which build JSON.

use crate::projects::{find_check_lines, read_beside_models};
use crate::support::list_checks;

/// Names the template of the rentals.
const TEMPLATE_PATH: &str = "app/views/rentals/index.json.jbuilder";

/// Names the partial of one rental.
const PARTIAL_PATH: &str = "app/views/rentals/_rental.json.jbuilder";

/// Lists the lines of a template and of its partial with a query for each row.
fn list_query_lines(query_text: &str, template_text: &str, partial_text: &str) -> [Vec<usize>; 2] {
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  def index\n    @rentals = {query_text}\n  end\nend\n"
    );
    let source_files = [
        ("app/controllers/rentals_controller.rb", controller_text.as_str()),
        (TEMPLATE_PATH, template_text),
        (PARTIAL_PATH, partial_text),
    ];
    let read_result = read_beside_models(&source_files);
    [TEMPLATE_PATH, PARTIAL_PATH]
        .map(|template_path| find_check_lines(&list_checks(&read_result, template_path), "loopQuery"))
}

#[test]
fn runs_a_block_once_for_each_row_of_the_list_before_it() {
    let template_text = "json.count @rentals.size
json.array! @rentals do |rental|
  json.name rental.customer.name
end
json.rentals @rentals do |rental|
  json.name rental.customer.name
end
json.set! :rentals, @rentals do |rental|
  json.name rental.customer.name
end
json.shop do
  json.name @rentals.first.customer.name
end
";
    assert_eq!(list_query_lines("Rental.limit(20)", template_text, "")[0], [3, 6, 9]);
    let loaded_lines = list_query_lines("Rental.includes(:customer).limit(20)", template_text, "");
    assert_eq!(loaded_lines[0], [0_usize; 0]);
}

#[test]
fn renders_a_partial_for_each_row_of_a_list() {
    let partial_text = "json.extract! rental, :id, :number\njson.name rental.customer.name\n";
    let template_texts = [
        "json.array! @rentals, partial: \"rentals/rental\", as: :rental\n",
        "json.rentals @rentals, partial: \"rentals/rental\", as: :rental\n",
        "json.partial! \"rentals/rental\", collection: @rentals, as: :rental\n",
        "json.array! @rentals do |row|\n  json.partial! \"rentals/rental\", rental: row\nend\n",
        "json.array! @rentals do |row|\n  json.partial! row\nend\n",
        "json.partial! partial: \"rentals/rental\", collection: @rentals, as: :rental\n",
    ];
    for template_text in template_texts {
        let lazy_lines = list_query_lines("Rental.limit(20)", template_text, partial_text);
        assert_eq!(lazy_lines[1], [2], "{template_text}");
        let loaded_lines = list_query_lines("Rental.includes(:customer).limit(20)", template_text, partial_text);
        assert_eq!(loaded_lines[1], [0_usize; 0], "{template_text}");
    }

    // render the partial for one row
    let single_text = "json.partial! \"rentals/rental\", rental: @rentals.first\n";
    assert_eq!(
        list_query_lines("Rental.limit(20)", single_text, partial_text)[1],
        [0_usize; 0]
    );
}

#[test]
fn reads_the_list_that_a_call_writes() {
    let template_text = "json.array! @rentals do |rental|
  json.bikes rental.bikes, :id, :name
  json.bikes rental.bikes do |bike|
    json.name bike.name
  end
  json.cache! rental do
    json.name rental.number
  end
end
";
    assert_eq!(list_query_lines("Rental.limit(20)", template_text, "")[0], [2, 3]);
    let loaded_lines = list_query_lines("Rental.includes(:bikes).limit(20)", template_text, "");
    assert_eq!(loaded_lines[0], [0_usize; 0]);
}

/// Lists the lines of RABL templates with a query for each row.
fn list_rabl_lines(query_text: &str, template_files: &[(&str, &str)]) -> Vec<Vec<usize>> {
    let controller_text = format!(
        "class RentalsController < ApplicationController\n  def index\n    @rentals = {query_text}\n  end\nend\n"
    );
    let mut source_files = vec![("app/controllers/rentals_controller.rb", controller_text.as_str())];
    source_files.extend(template_files);
    let read_result = read_beside_models(&source_files);

    // look at each template
    let query_lines = template_files
        .iter()
        .map(|(template_path, _)| find_check_lines(&list_checks(&read_result, template_path), "loopQuery"));
    query_lines.collect()
}

#[test]
fn shows_the_members_of_each_row_of_a_rabl_template() {
    let template_text = "collection @rentals, root: \"rentals\"
attributes :id, :number
attributes :note => :text
node(:customer) { |rental| rental.customer.name }
child(:bikes) do
  attributes :id
  node(:brand) { |bike| bike.brand.name }
  node(:tags) { |bike| bike.tags.map { |tag| tag.upcase } }
end
child :bikes => :names do
  extends \"bikes/show\"
end
glue(:shop) { attributes :name => :shop_name }
";
    let bike_text = "object @bike\nattribute :category\n";
    let template_files = [
        ("app/views/rentals/index.json.rabl", template_text),
        ("app/views/bikes/show.json.rabl", bike_text),
    ];
    assert_eq!(
        list_rabl_lines("Rental.limit(20)", &template_files),
        [vec![3, 4, 5, 7, 13], vec![2]]
    );

    // load every relation early
    let loaded_rows = "Rental.includes(:note, :customer, :shop, bikes: [:brand, :category]).limit(20)";
    assert_eq!(
        list_rabl_lines(loaded_rows, &template_files),
        [vec![0_usize; 0], vec![0_usize; 0]]
    );

    // show one row
    let single_text = "object @rentals.first\nattributes :note\nchild(:customer) { attributes :name }\n";
    let single_files = [("app/views/rentals/index.json.rabl", single_text)];
    assert_eq!(list_rabl_lines("Rental.limit(20)", &single_files), [vec![0_usize; 0]]);
}
