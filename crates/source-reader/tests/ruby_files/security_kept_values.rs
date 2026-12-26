//! Tests which values the instance variables of a controller keep, and which arguments of a method reach its result.

use crate::projects::{CONTROLLER_PATH, find_check_lines, read_kind_beside_models};
use crate::support::list_checks;

/// Lists the lines of a controller that yield a Security check. The other files stand beside it and the models.
fn list_controller_lines(check_name: &str, controller_text: &str, other_files: &[(&str, &str)]) -> Vec<usize> {
    let mut source_files = vec![(CONTROLLER_PATH, controller_text)];
    source_files.extend(other_files);
    let read_result = read_kind_beside_models("security", &source_files);
    find_check_lines(&list_checks(&read_result, CONTROLLER_PATH), check_name)
}

#[test]
fn follows_a_request_value_that_an_earlier_method_keeps() {
    let controller_text = "\
class RentalsController < ApplicationController
  before_action :set_type

  def show
    @type.constantize
    Rental.new.send(@type)
    type_name.constantize
    given_type.constantize
    @locale_name.constantize
    Rental.new.send(@rental.number)
    @export.kind.constantize
  end

  private

  attr_reader :given_type

  def set_type
    @type = params[:type]
    @given_type = params[:given]
    @rental = Rental.find(params[:id])
    @export = Export.new(params[:kind])
  end

  def type_name = @type
end
";
    let base_text = "\
class ApplicationController < ActionController::Base
  before_action :set_locale

  private

  def set_locale
    @locale_name = params[:locale]
  end
end
";
    let base_files = [("app/controllers/application_controller.rb", base_text)];
    let check_lines = list_controller_lines("dynamicCode", controller_text, &base_files);
    assert_eq!(check_lines, [5, 6, 7, 8, 9]);
}

#[test]
fn trusts_a_kept_value_that_an_earlier_method_checked() {
    let controller_text = "\
class RentalsController < ApplicationController
  before_action :set_types
  before_action :check_later_type

  def show
    @listed_type.constantize
    @guarded_type.constantize
    @rendered_type.constantize
    @default_type.constantize
    @later_type.constantize
    @logged_type.constantize
  end

  private

  def set_types
    @listed_type = params[:type].presence_in(%w[Rental Shop])
    @guarded_type = params[:type]
    head :not_found unless %w[Rental Shop].include?(@guarded_type)
    @rendered_type = params[:type]
    unless %w[Rental Shop].include?(@rendered_type)
      redirect_to root_path
    end
    @default_type = params[:type]
    @default_type = \"Rental\" unless %w[Rental Shop].include?(@default_type)
    @later_type = params[:type]
    @logged_type = params[:type]
    Rails.logger.warn(\"odd type\") unless %w[Rental Shop].include?(@logged_type)
  end

  def check_later_type
    not_found unless %w[Rental Shop].include?(@later_type)
  end
end
";
    assert_eq!(list_controller_lines("dynamicCode", controller_text, &[]), [11]);
}

#[test]
fn asks_which_arguments_reach_the_result_of_a_method() {
    let controller_text = "\
class RentalsController < ApplicationController
  def index
    Rental.where(Rental.like(\"number\", params[:query])).limit(5)
    Rental.where(Rental.like(params[:column], \"open\")).limit(5)
    Rental.where(Rental.between(\"number\", params[:from], nil)).limit(5)
    Rental.where(Rental.between(params[:column], nil, params[:to])).limit(5)
    Rental.where(Rental.wildcard(\"number\", \"note\", params[:query])).limit(5)
    Rental.where(Rental.tagged(\"open\", \"late\", params[:text])).limit(5)
    Rental.order(Arel.sql(Rental.sorted(\"number\", params[:order]))).limit(5)
    Rental.order(Arel.sql(Rental.sorted(params[:column], \"desc\"))).limit(5)
  end
end
";
    let rental_text = "class Rental < ApplicationRecord\n  extend QueryHelpers\nend\n";
    let helper_text = "\
module QueryHelpers
  # binds the value and writes the column into the text
  def like(column, value) = sanitize_sql_array([\"#{column} LIKE ?\", \"%#{value}%\"])

  # quotes the dates
  def between(column, from, to)
    parts = []
    parts << \"#{column} > '#{connection.quoted_date(from)}'\" if from
    parts << \"#{column} <= '#{connection.quoted_date(to)}'\" if to
    parts.join(\" AND \")
  end

  # takes any number of columns before the value
  def wildcard(*names)
    value = names.pop
    columns = names.map { |column| \"#{column} LIKE ?\" }
    sanitize_sql_array([\"(#{columns.join(\" OR \")})\", *([value] * columns.size)])
  end

  # the last argument stands at another index with each number of names
  def tagged(*names, text) = \"#{text} IN ('open', 'late')\"

  # chooses the direction by an argument that never reaches the text
  def sorted(column, order) = order == \"desc\" ? \"#{column} DESC\" : \"#{column} ASC\"
end
";
    let model_files = [
        ("app/models/rental.rb", rental_text),
        ("app/models/query_helpers.rb", helper_text),
    ];
    let check_lines = list_controller_lines("rawQuery", controller_text, &model_files);
    assert_eq!(check_lines, [4, 6, 8, 10]);
}
