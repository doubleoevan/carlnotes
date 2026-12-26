//! Tests how a path goes on from a folder that other code names, and how an address goes on from a known host.

use crate::projects::{
    CONTROLLER_PATH, SERVICE_PATH, assert_safe_statements, assert_unsafe_statements, find_check_lines,
    list_security_lines, read_kind_beside_models,
};
use crate::support::list_checks;

#[test]
fn goes_on_from_a_folder_of_other_code() {
    let controller_text = "\
class RentalsController < ApplicationController
  def show
    send_file upload_folder.join(params[:name])
    send_file Storage::ROOT.join(params[:name])
    send_file Rails.configuration.x.exports.join(params[:name])
    send_file Pathname.new(\"/srv/exports\") / params[:name]
    send_file upload_folder / params[:name]
    render plain: Pathname.new(params[:path]).read
    send_file upload_folder.join(\"terms.pdf\")
    send_file upload_folder.join(File.basename(params[:name]))
    render plain: Pathname.new(\"/srv/terms.txt\").read
    render plain: params[:names].join(\", \")
    render plain: %w[open late].join(\"/\")
  end

  def upload_folder = Rails.root.join(\"storage\", \"uploads\")
end
";
    let storage_text = "module Storage\n  ROOT = Rails.root.join(\"storage\", \"exports\")\nend\n";
    let source_files = [
        (CONTROLLER_PATH, controller_text),
        ("app/models/storage.rb", storage_text),
    ];
    let read_result = read_kind_beside_models("security", &source_files);
    let found_checks = list_checks(&read_result, CONTROLLER_PATH);
    assert_eq!(find_check_lines(&found_checks, "fileSystemPath"), [3, 4, 5, 6, 7, 8]);
}

#[test]
fn wants_an_end_of_the_host_before_a_path() {
    assert_unsafe_statements(
        "requestUrl",
        &[
            "Net::HTTP.get(URI(\"https://api.example.com#{value}\"))",
            "Net::HTTP.get(URI(\"https://#{value}/admin\"))",
        ],
    );
    assert_safe_statements(
        "requestUrl",
        &[
            "Net::HTTP.get(URI(\"https://api.example.com/#{value}\"))",
            "Net::HTTP.get(URI(\"https://api.example.com?name=#{value}\"))",
        ],
    );

    // the callers of a method write the path that goes after the host
    let service_text = "\
class RentalReport
  BASE_ADDRESS = \"https://api.example.com\"

  def write(customer) = fetch(\"/customers/1\")
  def fetch(path) = Net::HTTP.get(URI(\"#{BASE_ADDRESS}#{path}\"))
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "requestUrl"), [0; 0]);
}

#[test]
fn asks_a_method_for_the_host_of_its_address() {
    let service_text = "\
class RentalReport
  def write(customer)
    Net::HTTP.get(URI(customer_address(customer)))
    Net::HTTP.get(URI(passed_address(customer)))
    Net::HTTP.get(URI(shop_address(customer)))
    Net::HTTP.get(URI(chosen_address(customer)))
    Net::HTTP.get(URI(first_address(customer)))
  end

  def chosen_address(customer) = customer.late? ? customer.address : \"https://api.example.com/rentals\"
  def shop_address(customer) = \"https://#{customer.name}/rentals\"
  def passed_address(customer) = customer_address(customer)
  def customer_address(customer) = \"https://api.example.com/#{customer.name}\"
  def first_address(customer) = customer.late? ? customer.address : second_address(customer)
  def second_address(customer) = first_address(customer)
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "requestUrl"), [5, 6, 7]);
}
