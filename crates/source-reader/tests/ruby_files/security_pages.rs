//! Tests which values yield `rawHtml` in the pages of Rails, Hanami, Phlex, ViewComponent, Sinatra, Roda and a Rack app.

use crate::projects::{
    CONTROLLER_PATH, assert_safe_statements, assert_unsafe_statements, find_check_lines, list_security_lines,
    read_kind_beside_models,
};
use crate::support::{list_checks, read_files};

/// Holds the lines of a file with no candidate.
const NO_CANDIDATE_LINES: Vec<usize> = Vec::new();

/// Names a page of the application.
const PAGE_PATH: &str = "app/views/rentals/show.html.erb";

/// Reads a page of the Rails application beside its models and helpers and lists the lines that yield `rawHtml`.
fn list_page_lines(page_path: &str, page_text: &str) -> Vec<usize> {
    let helper_text = "\
module RentalsHelper
  def icon = \"<i></i>\".html_safe
  def badge(rental) = tag.b(rental.number)
  def label_text = Rental.first.number
  def wrap(text) = \"<b>#{text}</b>\"
end
";
    let controller_text = "class RentalsController < ApplicationController\n  def show\n    @rental = Rental.find(params[:id])\n  end\nend\n";
    let read_result = read_kind_beside_models(
        "security",
        &[
            (page_path, page_text),
            (CONTROLLER_PATH, controller_text),
            ("app/helpers/rentals_helper.rb", helper_text),
        ],
    );
    find_check_lines(&list_checks(&read_result, page_path), "rawHtml")
}

#[test]
fn reports_what_a_page_of_rails_prints_as_it_is() {
    let page_text = "\
<%= raw @rental.number %>
<%= @rental.number.html_safe %>
<%== @rental.number %>
<%= \"<b>#{@rental.number}</b>\".html_safe %>
<%= [@rental.number, @rental.kind].join(\"<br>\").html_safe %>
<%= simple_format(@rental.number, {}, sanitize: false) %>
<%= truncate(@rental.number, escape: false) %>
<%= content_tag(:b, @rental.number, {}, false).html_safe if raw(@rental.number) %>
<%= t(\"rentals.title\", name: @rental.number).html_safe %>
<%= raw JSON.generate(@rental.attributes) %>
<%= javascript_tag \"show('#{@rental.number}')\" %>
<%= raw label_text %>
<%= raw wrap(@rental.number) %>
<%= raw(@rental.number + h(@rental.kind)) %>
<%= raw @rental.number.to_param %>
<%= raw([h(@rental.kind), @rental.number].join) %>
<%= helpers.raw(@rental.number) %>
<%= raw label %>
<%= raw Kramdown::Document.new(@rental.number).to_html %>
<%= raw Commonmarker.to_html(@rental.number, options: { render: { unsafe: true } }) %>
<%= raw Redcarpet::Markdown.new(Redcarpet::Render::HTML).render(@rental.number) %>
<%= highlight(@rental.number, \"open\", sanitize: false) %>
";
    assert_eq!(list_page_lines(PAGE_PATH, page_text), (1..=22).collect::<Vec<usize>>());
}

#[test]
fn passes_over_what_a_page_of_rails_escapes() {
    let page_text = "\
<%= @rental.number %>
<%= sanitize(@rental.number) %>
<%= strip_tags(@rental.number) %>
<%= raw h(@rental.number) %>
<%= raw sanitize(@rental.number) %>
<%= simple_format(@rental.number) %>
<%= highlight(@rental.number, \"open\") %>
<%= truncate(@rental.number) %>
<%= safe_join([@rental.number, @rental.kind], raw(\"<br>\")) %>
<%= content_tag(:b, @rental.number) %>
<%= tag.b(@rental.number) %>
<%= \"<b>\".html_safe + @rental.number %>
<%= raw(h(@rental.number) + @rental.kind) %>
<%= t(\"rentals.title_html\", name: @rental.number) %>
<%= raw @rental.to_json %>
<%= raw json_escape(JSON.generate(@rental.attributes)) %>
<script>var number = \"<%= raw j(@rental.number) %>\";</script>
<%= raw \"<b>open</b>\" %>
<%= raw icon %>
<%= raw badge(@rental) %>
<%= raw wrap(\"open\") %>
<%= raw rental_path(@rental) %>
<%= raw number_to_currency(@rental.cents) %>
<%= raw Commonmarker.to_html(@rental.number) %>
<%= raw Redcarpet::Markdown.new(Redcarpet::Render::Safe).render(@rental.number) %>
<%= raw Redcarpet::Markdown.new(Redcarpet::Render::HTML.new(filter_html: true)).render(@rental.number) %>
<%= raw @rental.number.gsub(/[^a-z0-9]/i, \"\") %>
<%== yield %>
";
    assert_eq!(list_page_lines(PAGE_PATH, page_text), [0; 0]);
}

#[test]
fn looks_up_the_markdown_options_of_a_name() {
    let list_raw_html_lines = |option_name: &str, render_option: &str| {
        let controller_text = format!(
            "class RentalsController < ApplicationController
  {option_name} = {{ render: {{ {render_option}: true }} }}.freeze

  def show
    rental = Rental.find(params[:id])
    render html: Commonmarker.to_html(rental.note, options: {option_name}).html_safe
  end
end
"
        );
        list_security_lines(CONTROLLER_PATH, &controller_text, "rawHtml")
    };

    // expect a line only for the option that lets html through
    for option_name in ["PAGE_OPTIONS", "page_options", "@page_options"] {
        assert_eq!(list_raw_html_lines(option_name, "unsafe"), [6], "{option_name}");
        assert_eq!(
            list_raw_html_lines(option_name, "hardbreaks"),
            NO_CANDIDATE_LINES,
            "{option_name}"
        );
    }
}

#[test]
fn asks_the_name_of_a_template_for_its_format() {
    let page_text = "<%= raw @rental.number %>\n";
    let page_lines = |page_path: &str| list_page_lines(page_path, page_text);
    assert_eq!(page_lines("app/views/rentals/show.html+phone.erb"), [1]);
    assert_eq!(page_lines("app/views/rentals/show.js.erb"), [1]);
    assert_eq!(page_lines("app/views/rentals/show.erb"), [1]);

    // expect nothing in a text and in data
    assert_eq!(page_lines("app/views/rentals/show.text.erb"), [0; 0]);
    assert_eq!(page_lines("app/views/rentals/show.json.erb"), [0; 0]);
}

#[test]
fn reads_the_signs_of_haml_and_slim() {
    let haml_text = "\
%b= @rental.number
%b!= @rental.number
%b= raw @rental.number
%b Number #{@rental.number}
%b! Number #{@rental.number}
!= sanitize @rental.number
:plain
  Number #{@rental.number}
:escaped
  Number #{@rental.number}
%b{ title: @rental.number } open
";
    assert_eq!(
        list_page_lines("app/views/rentals/show.html.haml", haml_text),
        [2, 3, 5, 8]
    );
    let slim_text = "\
b = @rental.number
b == @rental.number
b = raw @rental.number
b Number #{@rental.number}
b Number #{{@rental.number}}
== sanitize @rental.number
b title=@rental.number open
b title==@rental.number open
";
    assert_eq!(
        list_page_lines("app/views/rentals/show.html.slim", slim_text),
        [2, 3, 5, 8]
    );
}

#[test]
fn reads_the_pages_of_an_action() {
    assert_unsafe_statements(
        "rawHtml",
        &[
            "render html: \"<b>#{value}</b>\".html_safe",
            "render html: helpers.raw(value)",
            "render body: value, content_type: \"text/html\"",
        ],
    );
    assert_safe_statements(
        "rawHtml",
        &[
            "render html: \"<b>#{value}</b>\"",
            "render html: helpers.tag.b(value)",
            "render plain: value",
            "render body: value",
            "render body: value, content_type: \"text/csv\"",
            "render json: { number: value }",
            "\"<b>\".html_safe << value",
        ],
    );
}

#[test]
fn reads_a_page_of_hanami() {
    let page_path = "app/templates/rentals/show.html.erb";
    let page_text = "\
<b><%= rental.number %></b>
<b><%== rental.number %></b>
<b><%= raw rental.note %></b>
<b><%= rental.note.html_safe %></b>
<b><%= sanitize_html(rental.note) %></b>
<%= tag.b rental.note %>
";
    let read_result = read_files(
        "security",
        &[("Gemfile", "gem \"hanami\", \"~> 2.2\"\n"), (page_path, page_text)],
    );
    let page_checks = list_checks(&read_result, page_path);
    assert_eq!(find_check_lines(&page_checks, "rawHtml"), [2, 3, 4]);
}

#[test]
fn reads_the_components_of_a_page() {
    let card_path = "app/views/components/rental_card.rb";
    let card_text = "\
class Components::RentalCard < Phlex::HTML
  def initialize(rental:)
    @rental = rental
  end

  def view_template
    h1 { @rental.number }
    p { raw safe(@rental.note) }
    plain @rental.note
    div { unsafe_raw @rental.note }
    raw safe(\"<hr>\")
    script { raw safe(\"show('#{@rental.number}')\") }
    raw safe(helpers.sanitize(@rental.note))
  end
end
";
    let component_path = "app/components/rental_card_component.rb";
    let component_text = "\
class RentalCardComponent < ViewComponent::Base
  def initialize(rental:)
    @rental = rental
  end

  def title
    @rental.number.html_safe
  end

  def note
    helpers.raw(@rental.note)
  end

  def call
    content_tag(:b, @rental.number)
  end
end
";
    let page_path = "app/components/rental_card_component.html.erb";
    let page_text = "<b><%= @rental.number %></b>\n<b><%== @rental.number %></b>\n";
    let source_files = [
        (
            "Gemfile",
            "gem \"rails\"\ngem \"phlex-rails\"\ngem \"view_component\"\n",
        ),
        (card_path, card_text),
        (component_path, component_text),
        (page_path, page_text),
    ];

    // expect a candidate for each value that a component marks as safe
    let read_result = read_files("security", &source_files);
    let list_raw_html_lines = |file_path: &str| find_check_lines(&list_checks(&read_result, file_path), "rawHtml");
    assert_eq!(list_raw_html_lines(card_path), [8, 10, 12]);
    assert_eq!(list_raw_html_lines(component_path), [7, 11]);
    assert_eq!(list_raw_html_lines(page_path), [2]);
}

/// Reads an app of Sinatra or Roda with one page and lists the lines of both files that yield `rawHtml`.
fn list_app_lines(gemfile_text: &str, app_text: &str, page_text: &str) -> [Vec<usize>; 2] {
    let read_result = read_files(
        "security",
        &[
            ("Gemfile", gemfile_text),
            ("app.rb", app_text),
            ("views/rental.erb", page_text),
        ],
    );
    ["app.rb", "views/rental.erb"].map(|file_path| find_check_lines(&list_checks(&read_result, file_path), "rawHtml"))
}

#[test]
fn reads_a_page_of_sinatra_as_it_is() {
    let app_text = "\
require \"sinatra\"

get \"/rental\" do
  @note = params[:note]
  erb :rental
end
";
    let page_text = "\
<%= @note %>
<%== @note %>
<%= h @note %>
<%= Rack::Utils.escape_html(@note) %>
<%= params[:page].to_i %>
<%= csrf_tag %>
";
    let escaping_text = format!("{app_text}\nset :erb, escape_html: true\n");
    let sinatra_line = "gem \"sinatra\"\n";
    assert_eq!(
        list_app_lines(sinatra_line, app_text, page_text),
        [NO_CANDIDATE_LINES, vec![1]]
    );
    assert_eq!(
        list_app_lines(sinatra_line, &escaping_text, page_text),
        [NO_CANDIDATE_LINES, vec![2]]
    );

    // read the page by the Gemfile alone
    assert_eq!(
        list_app_lines(sinatra_line, "", page_text),
        [NO_CANDIDATE_LINES, vec![1]]
    );
    assert_eq!(
        list_app_lines("gem \"rails\"\n", "", page_text),
        [NO_CANDIDATE_LINES, vec![2]]
    );
}

#[test]
fn tells_the_pages_of_two_frameworks_apart_by_their_folders() {
    let read_result = read_files(
        "security",
        &[
            ("Gemfile", "gem \"rails\"\ngem \"sinatra\"\n"),
            ("views/rental.erb", "<%= @note %>\n"),
            (PAGE_PATH, "<%= @note %>\n"),
        ],
    );
    let page_lines = ["views/rental.erb", PAGE_PATH]
        .map(|file_path| find_check_lines(&list_checks(&read_result, file_path), "rawHtml"));
    assert_eq!(page_lines, [vec![1], NO_CANDIDATE_LINES]);
}

#[test]
fn reports_the_text_of_a_route() {
    let app_text = "\
require \"sinatra\"

before \"/api/*\" do
  @started_at = Time.now
end

get \"/text\" do
  \"<h1>#{params[:name]}</h1>\"
end

get \"/escaped\" do
  \"<h1>#{Rack::Utils.escape_html(params[:name])}</h1>\"
end

get \"/json\" do
  content_type :json
  \"{ \\\"name\\\": \\\"#{params[:name]}\\\" }\"
end

get \"/body\" do
  body \"<h1>#{params[:name]}</h1>\"
  halt 404, \"No page #{params[:name]}\"
end

post \"/rentals\" do
  Rental.create(name: params[:name])
end
";
    assert_eq!(
        list_app_lines("gem \"sinatra\"\n", app_text, ""),
        [vec![8, 21, 22], NO_CANDIDATE_LINES]
    );

    // take the type of a filter for every route after it
    let api_text = "\
require \"sinatra\"

before do
  content_type :json
end

get \"/text\" do
  \"<h1>#{params[:name]}</h1>\"
end
";
    assert_eq!(
        list_app_lines("gem \"sinatra\"\n", api_text, ""),
        [NO_CANDIDATE_LINES, NO_CANDIDATE_LINES]
    );
}

#[test]
fn reads_the_routes_of_roda() {
    let tree_text = "\
class RentalsApp < Roda
  route do |r|
    r.root { \"<h1>#{r.params[\"name\"]}</h1>\" }
    r.on \"rentals\" do
      r.get(Integer) { |id| \"Rental #{id} of #{r.params[\"name\"]}\" }
      r.get(\"escaped\") { \"Rental #{Rack::Utils.escape_html(r.params[\"name\"])}\" }
    end
  end
end
";
    let escaping_text = tree_text.replace("  route do", "  plugin :render, escape: true\n  route do");
    let page_text = "<%= @note.text %>\n<%== @note.text %>\n";
    let roda_line = "gem \"roda\"\n";
    assert_eq!(list_app_lines(roda_line, tree_text, page_text), [vec![3, 5], vec![1]]);
    assert_eq!(
        list_app_lines(roda_line, &escaping_text, page_text),
        [vec![4, 6], vec![2]]
    );
}

#[test]
fn reports_the_page_of_a_rack_app() {
    let app_text = "\
class HealthPage
  def call(env)
    request = Rack::Request.new(env)
    return [404, { \"content-type\" => \"text/plain\" }, [\"No page #{request.path}\"]] if request.post?

    [200, { \"content-type\" => \"text/html\" }, [\"<h1>#{request.params[\"name\"]}</h1>\"]]
  end
end
";
    let read_result = read_files("security", &[("Gemfile", "gem \"rack\"\n"), ("app.rb", app_text)]);
    let app_checks = list_checks(&read_result, "app.rb");
    assert_eq!(find_check_lines(&app_checks, "rawHtml"), [6]);
}
