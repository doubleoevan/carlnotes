//! Tests what a condition says about a value for the Security checks: which patterns and which lists count, and how long
//! a check lasts.

use crate::projects::{CONTROLLER_PATH, list_security_lines};

#[test]
fn judges_the_pattern_that_a_constant_holds() {
    let controller_text = r##"class RentalsController < ApplicationController
  NAME_PATTERN = /\A[a-z]+\z/.freeze
  LINE_PATTERN = /^[a-z]+$/

  def update
    system("sort #{params[:name]}") if params[:name].match?(NAME_PATTERN)
    system("sort #{params[:name]}") if NAME_PATTERN =~ params[:name]
    system("sort #{params[:name]}") if params[:name] =~ LATE_PATTERN
    system("sort #{params[:name]}") if params[:name].match?(LINE_PATTERN)
    system("sort #{params[:name]}") if params[:name] =~ URI::MailTo::EMAIL_REGEXP
    system("sort #{params[:name]}") if params[:name].match?("rental")
    case params[:name]
    when NAME_PATTERN, Rental::OPEN_NAME then system("sort #{params[:name]}")
    when LINE_PATTERN then system("sort #{params[:name]}")
    end
  end

  LATE_PATTERN = %r{\A\d+\z}
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [9, 10, 11, 14]
    );
}

#[test]
fn distrusts_a_pattern_that_lets_a_sign_through() {
    let controller_text = r##"class RentalsController < ApplicationController
  def update
    system("sort #{params[:name]}") if params[:name].match?(/\A[\w.-]+\z/)
    system("sort #{params[:name]}") if params[:name].match?(/\A[\w\s]+\z/)
    system("sort #{params[:name]}") if params[:name].match?(/\A[a-z ]+\z/)
    system("sort #{params[:name]}") if params[:name].match?(/\A[A-z]+\z/)
    system("sort #{params[:name].gsub(/[^a-zA-Z0-9._-]/, "")}")
    system("sort #{params[:name].gsub(/[^a-zA-Z0-9.-_]/, "")}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [4, 5, 6, 8]
    );
}

#[test]
fn tells_what_a_check_leaves_open() {
    let controller_text = r##"class RentalsController < ApplicationController
  HOSTS = %w[example.com].freeze

  def show
    return unless params[:name].match?(/\A[a-z_]+\z/)

    params[:name].camelize.constantize.new
    system("sort #{params[:name]}")
    Rental.where("note = '#{params[:name]}'").limit(5)
    File.read(params[:name])
    Net::HTTP.get(URI("https://#{params[:name]}.example.com/bikes"))
  end

  def index
    return unless params[:name].match?(/\A[a-z.]+\z/)

    system("sort #{params[:name]}")
    Net::HTTP.get(URI("https://#{params[:name]}/bikes"))
  end

  def update
    return unless HOSTS.include?(URI(params[:url]).host)

    Net::HTTP.get(URI(params[:url]))
    system("curl #{params[:url]}")
  end

  def edit
    return unless %w[Rental Bike].include?(params[:name])

    params[:name].constantize.new
    params[:id][/\A\d+\z/].constantize.new
    params[:id][/\w+/].constantize.new
    params[:id].gsub(/\W/, "").constantize.new
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "dynamicCode"),
        [7, 33, 34]
    );
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [25]
    );
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "requestUrl"),
        [18]
    );
    assert!(list_security_lines(CONTROLLER_PATH, controller_text, "rawQuery").is_empty());
    assert!(list_security_lines(CONTROLLER_PATH, controller_text, "fileSystemPath").is_empty());
}

#[test]
fn distrusts_a_guard_that_can_go_on() {
    let controller_text = r##"class RentalsController < ApplicationController
  SORTS = %w[name note].freeze

  def show
    unless SORTS.include?(params[:sort])
      return if params[:late]
    end
    system("sort #{params[:sort]}")
  end

  def index
    return_url(params[:id]) unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def update
    raise_not_found unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def edit
    params[:late].present? && return unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def new
    find_rental or return unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def create
    redirect_to(root_path) and return unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def destroy
    (render(:show) && return) unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end

  def move
    not_found and return unless SORTS.include?(params[:sort])
    system("sort #{params[:sort]}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [8, 13, 23, 28]
    );
}

#[test]
fn asks_each_item_of_a_written_list() {
    let controller_text = r##"class RentalsController < ApplicationController
  def show
    system("sort #{params[:sort]}") if [params[:id]].include?(params[:sort])
    system("sort #{params[:sort]}") if ["#{params[:id]}"].include?(params[:sort])
    system("sort #{params[:sort]}") if %W[name #{params[:id]}].include?(params[:sort])
    system("sort #{params[:sort]}") if { params[:id] => 5 }.key?(params[:sort])
    system("sort #{params[:sort]}") if { "name" => params[:id] }.key?(params[:sort])
    system("sort #{params[:sort]}") if ["name", :note, nil, *Rental::SORTS].include?(params[:sort])
    system("sort #{params[:sort]}") if %w[name].push(params[:id]).include?(params[:sort])
    system("sort #{params[:sort]}") if ["name"].concat(params[:names]).include?(params[:sort])
    system("sort #{params[:sort]}") if (%w[name] + params[:names]).include?(params[:sort])
    system("sort #{params[:sort]}") if %w[name].push("note").union(Rental::SORTS).include?(params[:sort])
    system("sort #{params[:sort]}") if (Rental.column_names - %w[id]).include?(params[:sort])
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [3, 4, 5, 6, 9, 10, 11]
    );
}

#[test]
fn distrusts_a_filter_that_puts_the_sign_back() {
    let controller_text = r##"class RentalsController < ApplicationController
  def show
    system("sort #{params[:sort].gsub(/[^a-z]/, '\0')}")
    system("sort #{params[:sort].gsub(/[^a-z]/, '-')}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [3]
    );
}

#[test]
fn takes_no_pattern_for_a_name_that_two_classes_give() {
    let controller_text = r##"class RentalFilter
  NAME_PATTERN = /\A.*\z/
end

class RentalsController < ApplicationController
  NAME_PATTERN = /\A[a-z]+\z/

  def show
    system("sort #{params[:sort]}") if params[:sort].match?(RentalFilter::NAME_PATTERN)
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [9]
    );
}

#[test]
fn takes_the_weaker_one_of_two_checks() {
    let controller_text = r##"class RentalsController < ApplicationController
  def show
    params[:name].constantize if params[:name] == "Rental" || params[:name].match?(/\A\w+\z/)
    params[:name].constantize if params[:name] == "Rental" && params[:name].match?(/\A\w+\z/)
    params[:name].constantize if params[:name] == "Rental" || params[:name] == "Bike"
    case params[:name]
    when "Rental", /\A\w+\z/ then params[:name].constantize
    when "Rental", "Bike" then params[:name].constantize
    end
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "dynamicCode"),
        [3, 7]
    );
}

#[test]
fn distrusts_a_list_that_a_visitor_or_a_row_fills() {
    let controller_text = r##"class RentalsController < ApplicationController
  def update
    system("sort #{params[:name]}") if params[:names].include?(params[:name])
    system("sort #{params[:name]}") if rental_params[:names].include?(params[:name])
    system("sort #{params[:name]}") if Rental.pluck(:note).include?(params[:name])
    system("sort #{params[:name]}") if Rental.where(open: true).map(&:note).include?(params[:name])
    system("sort #{params[:name]}") if Rental.column_names.include?(params[:name])
    system("sort #{params[:name]}") if Rental.columns.map(&:name).include?(params[:name])
    system("sort #{params[:name]}") if NAMES.order.include?(params[:name])
    system("sort #{params[:name]}") if known_names.include?(params[:name])
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [3, 4, 5, 6]
    );
}

#[test]
fn trusts_the_value_behind_another_form_of_it() {
    let controller_text = r##"class RentalsController < ApplicationController
  HOSTS = %w[example.com].freeze

  def update
    Net::HTTP.get(URI(params[:url])) if HOSTS.include?(URI.parse(params[:url]).host)
    Net::HTTP.get(URI(params[:url])) if HOSTS.include?(URI(params[:url]).host.downcase)
    Net::HTTP.get(URI(params[:url])) if HOSTS.include?(params[:host])
    Net::HTTP.get(URI(params[:url])) if params[:order].upcase.in?(%w[ASC DESC])
    Net::HTTP.get(URI("https://#{params[:order]}/")) if params[:order].to_s.strip.in?(HOSTS)
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "requestUrl"),
        [7, 8]
    );
}

#[test]
fn goes_on_after_an_assignment_that_starts_like_a_return() {
    let controller_text = r##"class RentalsController < ApplicationController
  FIELDS = %w[number cents].freeze

  def update
    return_url = "/rentals" unless FIELDS.include?(params[:name])
    system("sort #{params[:name]}")
  end

  def show
    fail_count += 1 unless FIELDS.include?(params[:name])
    system("sort #{params[:name]}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [6, 11]
    );
}

#[test]
fn forgets_a_check_only_if_its_own_variable_changes() {
    let controller_text = r##"class RentalsController < ApplicationController
  FIELDS = %w[number cents].freeze

  def update
    return unless FIELDS.include?(params[:name])

    a = params[:note]
    name = params[:note]
    system("sort #{params[:name]}")
    system("sort #{name}")
  end

  def show
    field = params[:name]
    return unless FIELDS.include?(field) && FIELDS.include?(field[0])

    system("sort #{field}")
    field = params[:note]
    system("sort #{field[0]}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [10, 19]
    );
}

#[test]
fn follows_the_parts_that_a_checked_text_gets() {
    // each action checks a name, adds a part to it and runs a program with it
    let name_changes = [
        ("name << params[:note]", true),
        ("name.concat(params[:note])", true),
        ("name.insert(0, params[:note])", true),
        ("name.prepend(params[:note])", true),
        ("name.replace(params[:note])", true),
        ("name.gsub!(\"a\", params[:note])", true),
        ("name += params[:note]", true),
        ("name << \".png\"", false),
        ("name.concat(\".png\")", false),
        ("name.replace(\"other\")", false),
        ("name += \".png\"", false),
        ("name ||= \"other\"", false),
    ];

    // write one action for each change. its program stands on the fifth of its six lines
    let mut controller_text = String::from("class RentalsController < ApplicationController\n");
    let mut unsafe_lines = Vec::new();
    for (action_index, (name_change, is_unsafe)) in name_changes.into_iter().enumerate() {
        controller_text.extend([
            &format!("  def show{action_index}\n    name = params[:name]\n"),
            "    return unless name.match?(/\\A\\w+\\z/)\n",
            &format!("    {name_change}\n    system(\"sort #{{name}}\")\n  end\n"),
        ]);
        unsafe_lines.extend(is_unsafe.then_some(6 * action_index + 6));
    }
    controller_text.push_str("end\n");
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, &controller_text, "shellCommand"),
        unsafe_lines
    );
}

#[test]
fn checks_a_part_of_the_request_again_when_the_code_assigns_it() {
    let controller_text = r##"class RentalsController < ApplicationController
  FIELDS = %w[number cents].freeze

  def show
    params[:name] = "number" unless FIELDS.include?(params[:name])
    system("sort #{params[:name]}")
    params[:name] << ".txt"
    params[:note] = params[:text]
    system("sort #{params[:name]}")
    params[:name] = params[:note]
    system("sort #{params[:name]}")
    params[:name] = "cents"
    system("sort #{params[:name]}")
    params[:name].concat(params[:note])
    system("sort #{params[:name]}")
  end

  def edit
    params[:name] = "number" if params[:name].blank?
    system("sort #{params[:name]}")
    params[:name] ||= "number"
    system("sort #{params[:name]}")
    params[:name] = params[:note] unless FIELDS.include?(params[:name])
    system("sort #{params[:name]}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [11, 15, 20, 22, 24]
    );
}

#[test]
fn skips_the_environment_in_front_of_a_command() {
    let controller_text = r##"class RentalsController < ApplicationController
  def update
    settings = { "LANG" => "C" }
    system(env, "sort #{params[:name]}")
    Open3.capture3(build_environment, "sort #{params[:name]}")
    Process.spawn(ENV.to_h.merge(settings), "sort #{params[:name]}")
    IO.popen(settings, "sort #{params[:name]}")
    IO.popen({}, "sort #{params[:name]}")
    system(@sort_env, "sort", params[:name])
    system(sort_program, "sort #{params[:name]}")
    system(ENV.fetch("SORT_PROGRAM"), "sort #{params[:name]}")
  end
end
"##;
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [4, 5, 6, 7, 8]
    );
}
