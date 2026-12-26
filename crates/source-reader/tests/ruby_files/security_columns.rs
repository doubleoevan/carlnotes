//! Tests which columns and results hold a number or a key, and which only have the name or the comment of one.

use crate::projects::{CONTROLLER_PATH, find_check_lines, read_kind_beside_models};
use crate::support::list_checks;

/// Holds a model with the key of a relation and a key that a relation names. No relation has `tracking_id`, so that
/// column can hold a text.
const SITE_FILE: (&str, &str) = (
    "app/models/site.rb",
    "class Site < ApplicationRecord
  belongs_to :shop
  belongs_to :tracker, foreign_key: :tracker_ref_id
end
",
);

/// Names the template of the controller's action.
const PAGE_PATH: &str = "app/views/rentals/show.html.erb";

#[test]
fn asks_the_relations_of_a_model_for_its_keys() {
    let controller_text = "\
class RentalsController < ApplicationController
  def show
    @site = Site.find(params[:id])
    site = Site.find(params[:id])
    Site.where(\"code = '#{site.tracking_id}'\").limit(5)
    Site.where(\"code = '#{site.shop_id}'\").limit(5)
    Site.where(\"code = '#{site.tracker_ref_id}'\").limit(5)
    Site.where(\"code = '#{site.parent_id}'\").limit(5)
    Site.where(\"code = '#{site.id}'\").limit(5)
    Site.where(\"code = '#{site.created_at}'\").limit(5)
    Site.where(\"code IN (#{Site.pluck(:shop_id).join(\",\")})\").limit(5)
    Site.where(\"code IN (#{Site.pluck(:tracking_id).join(\",\")})\").limit(5)
  end
end
";
    let page_text = "\
<%= raw @site.tracking_id %>
<%= raw @site.shop_id %>
<%= raw @site.tracker_ref_id %>
<%= raw @site.created_at %>
<%= raw @site.title %>
";
    let source_files = [(CONTROLLER_PATH, controller_text), (PAGE_PATH, page_text), SITE_FILE];
    let read_result = read_kind_beside_models("security", &source_files);
    let controller_checks = list_checks(&read_result, CONTROLLER_PATH);
    assert_eq!(find_check_lines(&controller_checks, "rawQuery"), [5, 12]);

    // a template does not know the model of its rows
    let page_checks = list_checks(&read_result, PAGE_PATH);
    assert_eq!(find_check_lines(&page_checks, "rawHtml"), [1, 5]);
}

#[test]
fn trusts_no_number_that_only_a_comment_names() {
    let helper_text = "\
module RentalsHelper
  # @return [Integer]
  def typed_total
    params[:total]
  end

  # @param [Integer] total
  def shown_total(total)
    total.html_safe
  end

  def counted_total
    params[:total].to_i
  end

  # @return [Integer] the number of rentals
  def rental_count(shop)
    shop.rentals.count
  end
end
";
    let page_text = "\
<%= raw typed_total %>
<%= raw counted_total %>
<%= raw rental_count(@shop) %>
<%= shown_total(params[:total]) %>
";
    let helper_path = "app/helpers/rentals_helper.rb";
    let read_result = read_kind_beside_models("security", &[(helper_path, helper_text), (PAGE_PATH, page_text)]);
    let page_checks = list_checks(&read_result, PAGE_PATH);
    let helper_checks = list_checks(&read_result, helper_path);
    assert_eq!(find_check_lines(&page_checks, "rawHtml"), [1]);
    assert_eq!(find_check_lines(&helper_checks, "rawHtml"), [9]);
}
