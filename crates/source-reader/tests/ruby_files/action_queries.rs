//! Checks the queries with no limit that an action leaves to its template.

use crate::projects::{CONTROLLER_PATH, SERVICE_PATH, find_check_lines, read_beside_models};
use crate::support::list_checks;

/// Lists the lines of a file beside the models that read every row of a table.
fn list_unlimited_lines(file_path: &str, file_text: &str) -> Vec<usize> {
    let read_result = read_beside_models(&[(file_path, file_text)]);
    find_check_lines(&list_checks(&read_result, file_path), "unboundedRead")
}

/// Lists the lines of an action's code that read every row of a table. The code starts at line 3.
fn list_action_lines(action_lines: &str) -> Vec<usize> {
    let controller_text =
        format!("class RentalsController < ApplicationController\n  def index\n{action_lines}\n  end\nend\n");
    list_unlimited_lines(CONTROLLER_PATH, &controller_text)
}

#[test]
fn counts_a_query_that_an_action_leaves_to_its_template() {
    let action_lines = "@rentals = Rental.order(:due_on)
@late = Rental.where(late: true) if params[:late]
@some = params[:every] ? Rental.all : Rental.limit(5)
@allowed = policy_scope(Rental)
@found = Rental.ransack(params[:q]).result(distinct: true)";
    assert_eq!(list_action_lines(action_lines), [3, 4, 5, 6, 7]);
}

#[test]
fn leaves_out_values_that_read_few_rows() {
    let action_lines = "@rentals = Rental.limit(20)
@rental = Rental.find(params[:id])
@bikes = @rental.bikes
@count = Rental.count
@search = Rental.ransack(params[:q])
@pagy, @page = pagy(Rental.order(:id))
rentals = Rental.order(:id)
@form = RentalForm.new(rentals)";
    assert_eq!(list_action_lines(action_lines), [0_usize; 0]);
}

#[test]
fn takes_the_value_at_the_end_of_the_action() {
    let action_lines = "@rentals = Rental.order(:due_on)
@rentals = @rentals.page(params[:page])";
    assert_eq!(list_action_lines(action_lines), [0_usize; 0]);

    // limit the rows of a filter in the action
    let controller_text = "class RentalsController < ApplicationController
  before_action :load_rentals

  def index
    @rentals = @rentals.page(params[:page])
  end

  private

  def load_rentals
    @rentals = Rental.order(:due_on)
    @customers = Customer.order(:name)
  end
end
";
    assert_eq!(list_unlimited_lines(CONTROLLER_PATH, controller_text), [12]);
}

#[test]
fn counts_a_query_once_if_the_action_writes_its_rows_too() {
    let controller_text = "class RentalsController < ApplicationController
  before_action :load_rentals

  def index
    render json: @rentals
  end

  private

  def load_rentals
    @rentals = Rental.order(:due_on)
  end
end
";
    let read_result = read_beside_models(&[(CONTROLLER_PATH, controller_text)]);
    assert_eq!(
        list_checks(&read_result, CONTROLLER_PATH),
        ["unboundedRead:11 Ruby Rental.order"]
    );
}

#[test]
fn reads_routes_and_mailers_but_no_other_code() {
    let route_text = "require \"sinatra\"

get \"/rentals\" do
  @rentals = Rental.order(:due_on)
  erb :rentals
end
";
    assert_eq!(list_unlimited_lines("rentals.rb", route_text), [4]);

    // leave the rows of a mail to its template
    let mailer_text = "class RentalMailer < ApplicationMailer
  def late
    @rentals = Rental.where(late: true)
    mail to: \"shop@example.com\"
  end
end
";
    assert_eq!(list_unlimited_lines("app/mailers/rental_mailer.rb", mailer_text), [3]);

    // keep a query in a service, which can limit it later
    let service_text = "class RentalReport\n  def initialize\n    @rentals = Rental.order(:due_on)\n  end\nend\n";
    assert_eq!(list_unlimited_lines(SERVICE_PATH, service_text), [0_usize; 0]);
}

#[test]
fn leaves_out_a_query_that_no_template_of_the_action_names() {
    let controller_text = "class RentalsController < ApplicationController
  def index
    @rentals = Rental.order(:due_on)
    @count = @rentals.count
    @late = Rental.where(late: true)
  end
end
";
    let source_files = [
        (CONTROLLER_PATH, controller_text),
        (
            "app/views/rentals/index.html.erb",
            "<%= @count %>\n<%= render \"late\" %>\n",
        ),
        (
            "app/views/rentals/_late.html.erb",
            "<%= @late.map(&:number).join(\", \") %>\n",
        ),
    ];
    let found_checks = list_checks(&read_beside_models(&source_files), CONTROLLER_PATH);
    assert_eq!(found_checks, ["unboundedRead:5 Ruby Rental.where"]);
}
