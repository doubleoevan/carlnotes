//! Tests which values the Security checks count as ones that can change: what a method returns, what a condition has
//! checked, what the code adds to a text and what a visitor sent.

use crate::projects::{
    CONTROLLER_PATH, SERVICE_PATH, find_check_lines, find_unsafe_statements, list_security_lines,
    read_kind_beside_models,
};
use crate::support::list_checks;

#[test]
fn follows_a_text_through_the_methods_of_a_class() {
    let service_text = "\
class RentalReport
  def write(rental)
    system(\"convert #{file_name(rental)}\")
    system(\"convert #{fixed_name}\")
    system(\"convert #{escaped_name(rental)}\")
    system(\"convert #{small_name(\"large\")}\")
    system(\"convert #{small_name(rental.number)}\")
    system(\"convert #{day_name}\")
  end

  def file_name(rental) = \"rental-#{rental.number}.png\"
  def fixed_name = \"rental.png\"
  def escaped_name(rental) = Shellwords.escape(file_name(rental))
  def small_name(name) = \"small-#{name}.png\"
  def day_name = \"rental-#{Date.today}.png\"
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "shellCommand"), [3, 7]);
}

#[test]
fn asks_every_subclass_for_the_result_of_a_method() {
    let base_text = "\
class Exporter
  def run
    system(\"convert #{file_name}\")
    system(\"convert #{folder_name}\")
  end

  def file_name = \"rental.png\"
  def folder_name = raise(NotImplementedError)
end
";
    let list_shell_command_lines = |subclass_text: &str| {
        let read_result = read_kind_beside_models(
            "security",
            &[
                ("app/services/exporter.rb", base_text),
                ("app/services/rental_exporter.rb", subclass_text),
            ],
        );
        let base_checks = list_checks(&read_result, "app/services/exporter.rb");
        find_check_lines(&base_checks, "shellCommand")
    };

    // a subclass can return a fixed name or one that can change
    let fixed_text =
        "class RentalExporter < Exporter\n  def file_name = \"small.png\"\n  def folder_name = \"exports\"\nend\n";
    let open_text = "class RentalExporter < Exporter\n  def file_name = \"#{@rental.number}.png\"\n  def folder_name = @folder\nend\n";
    assert_eq!(list_shell_command_lines(fixed_text), [0; 0]);
    assert_eq!(list_shell_command_lines(open_text), [3, 4]);
}

#[test]
fn trusts_a_value_that_a_condition_compared() {
    let service_text = "\
class RentalReport
  FIELDS = %w[number cents].freeze

  def write(field, name)
    system(\"sort #{field}\") if FIELDS.include?(field)
    system(\"sort #{field}\") unless FIELDS.include?(field)
    system(\"sort #{field}\") if field == \"number\"
    system(\"sort #{name}\") if name.match?(/\\A[a-z]+\\z/)
    system(\"sort #{name}\") if name.match?(/[a-z]+/)
    system(\"sort #{name}\") if FIELDS.include?(field)
    case field
    when \"number\", \"cents\" then system(\"sort #{field}\")
    else system(\"sort #{field}\")
    end
    field = \"number\" unless FIELDS.include?(field)
    system(\"sort #{field}\")
  end

  def guard(field)
    return unless FIELDS.include?(field)

    system(\"sort #{field}\")
  end

  def refuse(field)
    raise ArgumentError unless FIELDS.include?(field)
    system(\"sort #{field}\")
  end

  def pick(field)
    system(\"sort #{FIELDS.find { |name| name == field }}\")
    system(\"sort #{field.presence_in(FIELDS)}\")
  end
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "shellCommand"),
        [6, 9, 10, 13]
    );
}

#[test]
fn distrusts_a_value_that_a_condition_says_little_about() {
    let service_text = "\
class RentalReport
  FIELDS = %w[number cents].freeze

  def write(field)
    case field
    when String then system(\"sort #{field}\")
    when Symbol, \"late\" then system(\"sort #{field}\")
    when *FIELDS then system(\"sort #{field}\")
    when \"late\", 5 then system(\"sort #{field}\")
    end
  end

  def write_note(rental)
    system(\"sort #{rental.note}\") if open_rentals.include?(rental)
    system(\"sort #{rental.note.downcase}\") if known_notes.include?(rental.note)
  end
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "shellCommand"),
        [6, 7, 14]
    );
}

#[test]
fn follows_a_text_that_the_code_adds_to() {
    let service_text = "\
class RentalReport
  def write(name)
    command = +\"convert\"
    command << \" small.png\"
    system(command)
    command << \" #{name}\"
    system(command)
  end

  def write_other(name)
    command = \"convert NAME\"
    command.sub!(\"NAME\", name)
    system(command)
  end

  def write_fixed(name)
    command = \"convert\"
    command += \" small.png\"
    system(command)
    add_name(command, name)
    system(command)
  end

  def write_parts(name)
    parts = [\"convert\"]
    parts << name
    system(parts.join(\" \"))
    system(*parts)
  end

  def add_name(command, name)
    command << \" #{name}\"
  end
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "shellCommand"),
        [7, 13, 21, 27]
    );
}

#[test]
fn trusts_a_text_that_keeps_only_plain_characters() {
    let tested_statements = [
        "system(\"convert #{value}\")",
        "system(\"convert #{value.gsub(/[^a-z0-9]/i, \"\")}\")",
        "system(\"convert #{value.tr(\"^a-z\", \"\")}\")",
        "system(\"convert #{value.delete(\"^a-z\")}\")",
        "system(\"convert #{value[/\\d+/]}\")",
        "system(\"convert #{value.scan(/\\w+/).join(\"-\")}\")",
        "system(\"convert #{value.gsub(\"../\", \"\")}\")",
        "system(\"convert #{value.slice(0, 20)}\")",
        "system(\"convert #{value[/.+/]}\")",
        "system(\"convert #{value.squish}\")",
    ];
    assert_eq!(
        find_unsafe_statements("shellCommand", "params[:value]", &tested_statements),
        [
            tested_statements[0],
            tested_statements[6],
            tested_statements[7],
            tested_statements[8],
            tested_statements[9]
        ]
    );
}

#[test]
fn reads_the_request_of_other_classes() {
    let channel_text = "\
class RentalChannel < ApplicationCable::Channel
  def rename(data)
    Rental.first.public_send(data[\"event\"])
  end
end
";
    let mutation_text = "\
class RenameRental < GraphQL::Schema::Mutation
  def resolve(id:, event:)
    Rental.find(id).public_send(event)
  end
end
";
    let mailbox_text = "\
class RentalMailbox < ApplicationMailbox
  def process
    Rental.first.public_send(mail.subject)
  end
end
";
    let app_text = "\
class EventPage
  def call(env)
    Rental.first.public_send(env[\"QUERY_STRING\"])
    Rental.first.public_send(env[\"rack.session\"])
    [200, {}, []]
  end
end
";
    let job_text = "\
class RentalJob < ApplicationJob
  def perform(event)
    Rental.first.public_send(event)
  end
end
";
    let read_result = read_kind_beside_models(
        "security",
        &[
            ("app/channels/rental_channel.rb", channel_text),
            ("app/graphql/mutations/rename_rental.rb", mutation_text),
            ("app/mailboxes/rental_mailbox.rb", mailbox_text),
            ("lib/event_page.rb", app_text),
            ("app/jobs/rental_job.rb", job_text),
        ],
    );

    // the argument of a job alone says nothing about a visitor
    let list_dynamic_code_lines =
        |file_path: &str| find_check_lines(&list_checks(&read_result, file_path), "dynamicCode");
    assert_eq!(list_dynamic_code_lines("app/channels/rental_channel.rb"), [3]);
    assert_eq!(list_dynamic_code_lines("app/graphql/mutations/rename_rental.rb"), [3]);
    assert_eq!(list_dynamic_code_lines("app/mailboxes/rental_mailbox.rb"), [3]);
    assert_eq!(list_dynamic_code_lines("lib/event_page.rb"), [3]);
    assert_eq!(list_dynamic_code_lines("app/jobs/rental_job.rb"), [0; 0]);
}

#[test]
fn follows_a_text_through_a_long_chain_of_methods() {
    let controller_text = "\
class RentalsController < ApplicationController
  def index = Rental.where(sent_condition).limit(5)
  def show = Rental.where(written_condition).limit(5)

  def sent_condition = second_condition
  def second_condition = third_condition
  def third_condition = fourth_condition
  def fourth_condition = \"number = '#{params[:number]}'\"

  def written_condition = shop_condition
  def shop_condition = \"shop = '#{shop_name}'\"
  def shop_name = main_shop
  def main_shop = \"harbor\"
end
";
    assert_eq!(list_security_lines(CONTROLLER_PATH, controller_text, "rawQuery"), [2]);
}

#[test]
fn follows_what_a_visitor_sent_through_every_method_that_returns_it() {
    let controller_text = "\
class AccountsController < ApplicationController
  def show
    send(:\"current_#{account_name}\")
    send(:\"current_#{account_class}\")
    send(:\"list_#{label}\")
  end

  def account_name = mapping.name
  def account_class = mapping.to
  def mapping = @mapping ||= request.env[\"account.mapping\"]
  def label = \"#{visitor_name} #{Time.zone.now}\"
  def visitor_name = params[:name]
end
";
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "dynamicCode"),
        [3, 4, 5]
    );

    // the reader numbers each name where it first meets it, and the result must not depend on these numbers
    let swapped_text = controller_text
        .replace("account_name", "swapped")
        .replace("account_class", "account_name")
        .replace("swapped", "account_class");
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, &swapped_text, "dynamicCode"),
        [3, 4, 5]
    );
}

#[test]
fn reads_a_function_outside_every_type_beside_a_class() {
    let script_text = "\
def run(name)
  system(\"convert #{name}\")
end

class RentalReport
  def write(name)
    run(name)
  end
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, script_text, "shellCommand"), [2]);
}

#[test]
fn trusts_settings_keys_and_numbers() {
    let controller_text = "\
class RentalsController < ApplicationController
  def show
    rental = Rental.find(params[:id])
    system(\"convert #{rental.id}\")
    system(\"convert #{rental.shop_id}\")
    system(\"convert #{rental.created_at}\")
    system(\"convert #{Rails.configuration.folder}\")
    system(\"convert #{ENV[\"FOLDER\"]}\")
    system(\"convert #{params[:id].to_i}\")
    system(\"convert #{Rental.count}\")
    system(\"convert #{rental.number}\")
    system(\"convert #{params[:id]}\")
    system(\"convert #{rental.late?}\")
  end
end
";
    assert_eq!(
        list_security_lines(CONTROLLER_PATH, controller_text, "shellCommand"),
        [11, 12]
    );
}
