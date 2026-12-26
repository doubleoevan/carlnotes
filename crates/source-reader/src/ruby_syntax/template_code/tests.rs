//! Checks that the grammar reads the code of a template, and that a crafted template takes no long time.

use super::*;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

/// Holds the page of a rental shop in ERB.
const ERB_TEXT: &str = r#"<%# The open rentals. %>
<% content_for :title, "Rentals" %>
<%= form_with model: @rental, class: "form" do |form| -%>
  <%= form.text_field :name %>
  <% if @rental.errors.any? %><p><%= @rental.errors.full_messages.join(", ") %></p><% end %>
<%- end -%>
<% case @kind %>
<% when :bike %>
  <%= render "bike" %>
<% else %>
  <%= render partial: "rental", collection: @rentals %>
<% end %>
<table>
  <% @rentals.each_with_index do |rental, index| %>
    <tr class="<%= cycle("odd", "even") %>" id=<%= dom_id rental %>>
      <td><%== rental.note %></td>
      <% unless rental.late? %> open <% else %> late <% end %>
    </tr>
  <% end %>
</table>
<%
  total = @rentals.sum(&:total)
%>
<p>100 <%% <%= total %></p>
"#;

/// Holds the same page in Haml.
const HAML_TEXT: &str = r#"-# The open rentals.
- content_for :title, "Rentals"
= form_with model: @rental,
    class: "form" do |form|
  = form.text_field :name
  - if @rental.errors.any?
    %p= @rental.errors.full_messages.join(", ")
- case @kind
- when :bike
  = render "bike"
- else
  = render partial: "rental", collection: @rentals
%table{class: "rentals", data: { count: @rentals.size }}
  - @rentals.each_with_index do |rental, index|
    %tr{class: cycle("odd", "even"), id: dom_id(rental), **row_attributes(rental)}
      %td!= rental.note
      - unless rental.late?
        open
      - else
        late since #{rental.due_at.to_fs(:short)}
%p Total: #{@rentals.sum(&:total)}
"#;

/// Holds the same page in Slim.
const SLIM_TEXT: &str = r#"/ The open rentals.
- content_for :title, "Rentals"
= form_with model: @rental,
    class: "form" do |form|
  = form.text_field :name
  - if @rental.errors.any?
    p = @rental.errors.full_messages.join(", ")
- case @kind
- when :bike
  = render "bike"
- else
  = render partial: "rental", collection: @rentals
table.rentals data-count=@rentals.size
  - @rentals.each_with_index do |rental, index|
    tr class=cycle("odd", "even") id="row_#{dom_id(rental)}"
      td == rental.note
      - unless rental.late?
        | open
      - else
        | late since #{rental.due_at.to_fs(:short)}
p Total: #{@rentals.sum(&:total)}
"#;

#[test]
fn writes_code_that_the_grammar_reads() {
    for (language_name, source_text) in [("erb", ERB_TEXT), ("haml", HAML_TEXT), ("slim", SLIM_TEXT)] {
        let code_text = read_template_code(language_name, source_text).unwrap().code_text;
        let syntax_root = parse_source(&code_text, SyntaxLanguage::Ruby, PARSE_TIME_LIMIT)
            .ok()
            .unwrap();
        let root_node = to_tree(&syntax_root).root_node();
        assert!(!root_node.has_error(), "{language_name}: {code_text}");

        // expect as many lines as the template has
        assert_eq!(
            code_text.lines().count(),
            source_text.lines().count(),
            "{language_name}"
        );
    }
}

#[test]
fn reads_hostile_templates_in_bounded_time() {
    for (language_name, repeated_text) in [
        ("erb", "<%"),
        ("erb", "<%= a "),
        ("erb", "<%# %>"),
        ("erb", "<%#\n"),
        ("haml", "%p{\n"),
        ("haml", "%p{a: '"),
        ("haml", "#{#{"),
        ("haml", "- a do\n\n"),
        ("haml", "- a |"),
        ("haml", "- a |\n"),
        ("haml", " - if a\n"),
        ("slim", "a[\n"),
        ("slim", "a=(["),
        ("slim", "a b=\"#{"),
        ("slim", "a: "),
        ("slim", "- a\n\n\n"),
        ("slim", "= a,\n"),
    ] {
        // expect a quick read. one whose time grows with the square of the length would take minutes
        let source_text = repeated_text.repeat(100_000 / repeated_text.len());
        let started_at = std::time::Instant::now();
        read_template_code(language_name, &source_text);
        assert!(started_at.elapsed().as_secs() < 10, "{language_name} {repeated_text}");
    }
}
