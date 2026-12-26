//! Tests which commands yield `shellCommand` and which code yields `dynamicCode`.

use crate::projects::{
    CONTROLLER_PATH, SERVICE_PATH, assert_safe_statements, assert_unsafe_statements, find_check_lines,
    find_unsafe_statements, read_kind_beside_models,
};
use crate::support::{list_checks, read_files};

#[test]
fn reports_a_text_that_a_shell_runs() {
    assert_unsafe_statements(
        "shellCommand",
        &[
            "system(\"convert #{value}\")",
            "exec(\"convert #{value}\")",
            "spawn(\"convert #{value}\")",
            "Process.spawn(\"convert #{value}\")",
            "`convert #{value}`",
            "%x(convert #{value})",
            "IO.popen(\"convert #{value}\")",
            "Open3.capture2(\"convert #{value}\")",
            "Open3.capture3(\"convert #{value}\", chdir: \"/tmp\")",
            "Open3.popen3(\"convert #{value}\") { |input, output| output.read }",
            "Open3.pipeline(\"convert #{value}\", \"wc -l\")",
            "PTY.spawn(\"convert #{value}\") { |output, input, id| output.read }",
            "Mixlib::ShellOut.new(\"convert #{value}\").run_command",
            "TTY::Command.new.run(\"convert #{value}\")",
            "system(\"sh\", \"-c\", \"convert #{value}\")",
            "system({ \"LANG\" => \"C\" }, \"convert #{value}\")",
            "Net::SSH.start(\"files.example.com\", \"rentals\") { |session| session.exec!(\"ls #{value}\") }",
            "IO.popen(\"sh\", \"w\") { |shell| shell.puts(\"convert #{value}\") }",
        ],
    );
}

#[test]
fn passes_over_a_program_that_starts_with_no_shell() {
    assert_safe_statements(
        "shellCommand",
        &[
            "system(\"convert\", value)",
            "exec(\"convert\", value)",
            "spawn(\"convert\", value, out: \"/dev/null\")",
            "IO.popen([\"convert\", value])",
            "Open3.capture2(\"convert\", value)",
            "Open3.capture3(\"convert\", *value.split)",
            "TTY::Command.new.run(\"convert\", value)",
            "system(\"convert #{Shellwords.escape(value)}\")",
            "system(\"convert #{value.shellescape}\")",
            "system(\"convert #{Shellwords.join([value, \"small\"])}\")",
            "system([\"convert\", value].shelljoin)",
            "system(\"convert #{value.to_i}\")",
            "system(\"convert small.png\")",
        ],
    );
}

#[test]
fn asks_an_opened_text_for_its_first_sign() {
    // `|` at the start runs a command. a value of the request can hold it
    let tested_statements = [
        "open(value)",
        "open(\"exports/#{value}\")",
        "open(\"| convert #{value}\")",
        "open(\"| convert \" + value + \" small.png\")",
        "open(\"exports/\" + value)",
    ];
    assert_eq!(
        find_unsafe_statements("shellCommand", "params[:value]", &tested_statements),
        [tested_statements[0], tested_statements[2], tested_statements[3]]
    );
}

#[test]
fn reports_a_text_that_runs_as_code() {
    assert_unsafe_statements(
        "dynamicCode",
        &[
            "eval(value)",
            "Kernel.eval(value)",
            "binding.eval(value)",
            "Rental.new.instance_eval(value)",
            "Rental.class_eval(\"def #{value}; end\")",
            "ERB.new(value).result(binding)",
            "render inline: value",
            "Marshal.load(value)",
            "YAML.unsafe_load(value)",
            "Psych.unsafe_load(value)",
            "YAML.load_stream(value)",
            "JSON.load(value)",
            "Oj.object_load(value)",
            "Oj.load(value)",
            "Oj.load(value, mode: :object)",
            "value.constantize",
            "Object.const_get(value)",
            "Rental.new.send(value)",
            "Rental.new.public_send(value)",
            "Rental.new.try(value)",
            "Rental.new.method(value).call",
            "Rental.new.public_send(\"#{value}=\", 5)",
            "Rental.new.public_send(:\"#{value}=\", 5)",
        ],
    );
}

#[test]
fn passes_over_data_and_blocks() {
    assert_safe_statements(
        "dynamicCode",
        &[
            "JSON.parse(value)",
            "YAML.safe_load(value)",
            "YAML.load(value)",
            "Oj.load(value, mode: :strict)",
            "Rental.new.instance_eval { number }",
            "Rental.class_eval { attr_accessor :number }",
            "Marshal.load(Marshal.dump(value))",
            "Rental.new.send(:number)",
            "render plain: value",
            "{ \"rental\" => Rental, \"bike\" => Bike }[value].new",
            "{ \"rental\" => \"Rental\" }.fetch(value).constantize",
        ],
    );
}

#[test]
fn asks_the_release_of_ruby_for_a_plain_load() {
    let service_text = "class RentalReport\n  def read(text)\n    YAML.load(text)\n    YAML.load(text, permitted_classes: [Date])\n  end\nend\n";
    let list_dynamic_code_lines = |gemfile_text: &str| {
        let read_result =
            read_kind_beside_models("security", &[(SERVICE_PATH, service_text), ("Gemfile", gemfile_text)]);
        find_check_lines(&list_checks(&read_result, SERVICE_PATH), "dynamicCode")
    };

    // expect a candidate in a release that builds any object
    assert_eq!(list_dynamic_code_lines("ruby \"2.7.8\"\ngem \"rails\"\n"), [3]);
    assert_eq!(list_dynamic_code_lines("ruby \"3.4.1\"\ngem \"rails\"\n"), [0; 0]);
    assert_eq!(list_dynamic_code_lines("gem \"rails\"\n"), [0; 0]);
}

#[test]
fn runs_a_name_only_if_the_request_gives_it() {
    let service_text = "\
class RentalReport
  FIELDS = %w[number cents]

  def write(rental, field_name)
    rental.public_send(field_name)
    FIELDS.each { |field| rental.public_send(field) }
    rental.class.name.constantize
    rental.kind.constantize
  end
end
";
    let controller_text = "\
class RentalsController < ApplicationController
  def update
    rental = Rental.find(params[:id])
    rental.public_send(event_name)
    rental.public_send(checked_name)
  end

  private

  def event_name
    params[:event]
  end

  def checked_name
    %w[open close].find { |name| name == params[:event] }
  end
end
";
    let read_result = read_kind_beside_models(
        "security",
        &[(SERVICE_PATH, service_text), (CONTROLLER_PATH, controller_text)],
    );
    assert_eq!(list_checks(&read_result, SERVICE_PATH), [""; 0]);
    let controller_checks = list_checks(&read_result, CONTROLLER_PATH);
    assert_eq!(find_check_lines(&controller_checks, "dynamicCode"), [4]);
}

#[test]
fn tells_a_method_of_the_project_from_the_one_of_ruby() {
    let runner_text = "\
class CommandRunner
  def run(name)
    exec(\"SELECT #{name}\")
    Kernel.exec(\"convert #{name}\")
  end

  def exec(statement)
    statement.size
  end
end
";
    let read_result = read_files("security", &[("lib/command_runner.rb", runner_text)]);
    let runner_checks = list_checks(&read_result, "lib/command_runner.rb");
    assert_eq!(find_check_lines(&runner_checks, "shellCommand"), [4]);
}
