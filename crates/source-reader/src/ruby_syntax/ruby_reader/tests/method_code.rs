//! Reads the code of methods and templates and compares what it does.

use super::read_facts;
use crate::ruby_syntax::ruby_reader::RubySource;
use crate::ruby_syntax::template_code::read_template_code;

/// Lists what the code of one method of a class does, without the class in front of each constant.
fn list_method_operations(method_code: &str) -> Vec<String> {
    let source_text = format!("class Page\n  def show\n{method_code}\n  end\nend\n");
    let listed_operations = read_facts(&source_text, RubySource::Program).list_operations();
    let short_operations = listed_operations.iter().map(|listed_operation| {
        listed_operation
            .replace("constant(Page|", "constant(")
            .replace(" @show", "")
    });

    // leave out the classes that the code only names
    let used_operations =
        short_operations.filter(|short_operation| short_operation.contains("->") || short_operation.contains('|'));
    used_operations.collect()
}

#[test]
fn reads_each_kind_of_loop_and_block() {
    let method_code = r#"rentals = Rental.late
for rental in rentals do rental.close end
while queue_is_full
  Rental.find(1)
end
rentals.each { |rental| rental.save }
rentals.each_with_index { |(rental, bike), index| bike.save }
rentals.each { _1.name; it.open }
rentals.each(&:lock!)
rentals.each(&method(:archive))
Rental.call { |rental| rental.save }"#;
    assert_eq!(
        list_method_operations(method_code),
        [
            "3 constant(Rental)->late()",
            "4 constant(Rental)->late()->each()",
            "4 item(constant(Rental)->late())->close() in foreach",
            "5 this(Page)->queue_is_full()",
            "6 constant(Rental)->find(constant) in loop",
            "8 parameter 0 of each->save() in closure",
            "8 constant(Rental)->late()->each(closure(parameter 0 of each->save()))",
            "9 parameter 0 of each_with_index[]->save() in closure",
            "9 constant(Rental)->late()->each_with_index(closure(parameter 0 of each_with_index[]->save()))",
            "10 parameter 0 of each->name() in closure",
            "10 parameter 0 of each->open() in closure",
            "10 constant(Rental)->late()->each(closure(parameter 0 of each->open()))",
            "11 parameter 0 of each->lock!() in closure",
            "11 constant(Rental)->late()->each(closure(parameter 0 of each->lock!()))",
            "12 this(Page)->archive()",
            "12 this(Page)->archive(parameter 0 of each) in closure",
            "12 constant(Rental)->late()->each(closure(this(Page)->archive(parameter 0 of each)))",
            "13 parameter 0 of call->save() in closure",
            "13 constant(Rental)->call(closure(parameter 0 of call->save()))",
        ]
    );
}

#[test]
fn follows_a_variable_through_branches_and_assignments() {
    let method_code = r#"rentals = all_rows ? Rental.all : Rental.none
rentals.save
rentals = Rental.first if all_rows
rentals.close
first, (second, *others) = Rental.pair
second.save
rows = []
rows << rentals
rows.last
@shop ||= Shop.first
names = { a: Shop.last, "b" => 2 }
names[:a].save
total = 5
total += Shop.count
total.abs"#;
    assert_eq!(
        list_method_operations(method_code),
        [
            "3 this(Page)->all_rows()",
            "3 constant(Rental)->all()",
            "3 constant(Rental)->none()",
            "4 choice(constant(Rental)->all(), constant(Rental)->none())->save()",
            "5 constant(Rental)->first()",
            "5 this(Page)->all_rows()",
            "6 choice(constant(Rental)->all(), constant(Rental)->none(), constant(Rental)->first())->close()",
            "7 constant(Rental)->pair()",
            "8 constant(Rental)->pair()[][]->save()",
            "11 []+choice(constant(Rental)->all(), constant(Rental)->none(), constant(Rental)->first())->last()",
            "12 constant(Shop)->first() in batch",
            "13 constant(Shop)->last()",
            "14 ['a', constant(Shop)->last(), 'b', constant][]->save()",
            "16 constant(Shop)->count()",
        ]
    );
}

#[test]
fn reads_the_calls_of_the_language() {
    let method_code = r#"super
super(1)
yield 5
`ls #{folder}`
render(*rows, **options)
self.name = "x"
page.total += 5
page&.close
page::open
PageCache.()
page.not_found? and return
Rental.find(1) rescue Rental.first
::Rental.last"#;
    assert_eq!(
        list_method_operations(method_code),
        [
            "3 parent(Page)->show()",
            "4 parent(Page)->show(constant)",
            "5 |yield(constant)",
            "6 this(Page)->folder()",
            "6 |`(join(constant, this(Page)->folder()))",
            "7 this(Page)->rows()",
            "7 this(Page)->options()",
            "7 this(Page)->render(...this(Page)->rows(), ...this(Page)->options())",
            "8 this(Page)->name=('x')",
            "9 this(Page)->page()",
            "9 this(Page)->page()->total=(constant)",
            "10 this(Page)->page()",
            "10 this(Page)->page()->close()",
            "11 this(Page)->page()",
            "11 this(Page)->page()->open()",
            "12 constant(PageCache)->call()",
            "13 this(Page)->page()",
            "13 this(Page)->page()->not_found?()",
            "14 constant(Rental)->find(constant)",
            "14 constant(Rental)->first()",
            "15 constant(|Rental)",
            "15 constant(|Rental)->last()",
        ]
    );
}

#[test]
fn joins_the_parts_of_a_text() {
    let method_code = r#"execute(<<~SQL, 5)
  select #{column} from rentals
SQL
execute("select 1 " \
  "from bikes")
execute("select " + column)
execute("select %s" % column)
execute(format("select %s", column))
execute(["select", column].join(" "))
File.read(Rails.root.join("tmp", file_name))
File.read(File.join(__dir__, "pages", file_name))
URI("https://api.example.com/#{column}")
File.read(%w[tmp page.txt].join("/"))"#;
    let method_operations = list_method_operations(method_code);

    // expect the same text for each way to build it
    let built_texts = method_operations.iter().filter(|method_operation| {
        !method_operation.ends_with("->column()") && !method_operation.ends_with("->file_name()")
    });
    assert_eq!(
        built_texts.collect::<Vec<_>>(),
        [
            "3 this(Page)->execute(unlimited query(join(constant, this(Page)->column(), constant)), constant)",
            "6 this(Page)->execute(unlimited query(constant))",
            "8 this(Page)->execute(query(join(constant, this(Page)->column())))",
            "9 this(Page)->execute(query(join(constant, this(Page)->column())))",
            "10 this(Page)->execute(query(join(constant, this(Page)->column())))",
            "11 this(Page)->execute(join('select', constant, this(Page)->column()))",
            "12 constant(File)->read(join(|Rails.root(), '/', 'tmp', '/', this(Page)->file_name()))",
            "13 constant(File)->read(join(folder, '/', 'pages', '/', this(Page)->file_name()))",
            "15 constant(File)->read(join('tmp', '/', 'page.txt'))",
        ]
    );
}

#[test]
fn gives_a_comment_to_the_outer_method_alone() {
    // both methods start in the line below the comment
    let source_text = r#"class RentalTotals
  # @param rental [Rental]
  # @return [Money]
  def total(rental); def customer(rental); rental.save; end; rental.save; end
end
"#;
    let described_facts = read_facts(source_text, RubySource::Program);
    assert_eq!(
        described_facts.list_functions(),
        [
            "RentalTotals.total: RentalTotals Money = choice((RentalTotals Rental), argument 0)->save()",
            "RentalTotals.customer:  = argument 0->save()",
        ]
    );
}

#[test]
fn takes_the_type_of_a_parameter_from_its_comment_and_its_signature() {
    let source_text = r#"class RentalTotals
  # @param rentals [Array<Rental>] the rentals of one shop
  # @return [Money]
  def total(rentals, rate = 1, *rest, tax:, day: Date.today, **options, &block)
    rentals.each { |rental| rental.total }
    rate.save
    tax.save
    day.save
    block.call
    rest.first
    options.fetch(:a)
  end

  sig { params(rental: Rental, bikes: T::Array[Bike]).returns(T.nilable(Customer)) }
  def customer(rental, bikes)
    rental.customer
  end
end
"#;
    let described_facts = read_facts(source_text, RubySource::Program);
    assert_eq!(
        described_facts.list_functions(),
        [
            "RentalTotals.total: RentalTotals Money = ?",
            "RentalTotals.customer: RentalTotals Customer = choice((RentalTotals Rental), argument 0)->customer()",
        ]
    );

    // expect the declared type before the value that a caller passes
    let listed_operations = described_facts.list_operations();
    let method_calls = listed_operations
        .iter()
        .filter(|listed_operation| listed_operation.contains("->"));
    assert_eq!(
        method_calls.collect::<Vec<_>>(),
        [
            "4 constant(RentalTotals|Date)->today() @total",
            "5 parameter 0 of each->total() in closure @total",
            "5 choice((<RentalTotals Rental>), argument 0)->each(closure(parameter 0 of each->total())) @total",
            "6 choice(argument 1, constant)->save() @total",
            "7 argument tax->save() @total",
            "8 choice(argument day, constant(RentalTotals|Date)->today())->save() @total",
            "10 ?->first() @total",
            "16 choice((RentalTotals Rental), argument 0)->customer() @customer",
        ]
    );
}

#[test]
fn keeps_what_the_instance_variables_hold_at_the_end() {
    let source_text = r#"class RentalsController
  def index
    @rentals = Rental.late
    @rentals = @rentals.limit(5) if admin?
    @title = "Late"
    shops.each { |shop| @shop = shop }
  end
end
before { @customer = Customer.first }
get("/songs") { @songs = Song.all }
get("/albums/:id") do
  @album = Album.first
  render :album
end
"#;
    let described_facts = read_facts(source_text, RubySource::Program);
    assert_eq!(
        described_facts.list_attributes(),
        [
            "6 @rentals Function(0) (choice(constant(RentalsController|Rental)->late(), constant(RentalsController|Rental)->late()->limit(constant)))",
            "6 @shop Function(0) (parameter 0 of each)",
            "6 @title Function(0) ('Late')",
            "9 @customer Function(1) (constant(|Customer)->first())",
            "10 @customer Function(2) (constant(|Customer)->first())",
            "10 @songs Function(2) (constant(|Song)->all())",
            "13 @album Function(3) (constant(|Album)->first())",
            "13 @customer Function(3) (constant(|Customer)->first())",
        ]
    );

    // name each route by its request
    let function_lines = described_facts.list_functions();
    let function_names = function_lines
        .iter()
        .filter_map(|function_line| Some(function_line.split_once(": ")?.0));
    assert_eq!(
        function_names.collect::<Vec<&str>>(),
        ["RentalsController.index", "before ", "get /songs", "get /albums/:id"]
    );
}

#[test]
fn reads_the_code_of_a_template() {
    let source_text = r#"<% @rentals.each do |rental| %>
  <p><%= rental.name %></p>
  <%= render "row", rental: rental %>
<% end %>
<%= shop_name %>
<% if admin? %><%= link_to "All", rentals_path %><% end %>
"#;
    let template_code = read_template_code("erb", source_text).unwrap();
    let described_facts = read_facts(&template_code.code_text, RubySource::Template { printed_values: &[] });
    assert_eq!(
        described_facts.list_operations(),
        [
            "2 parameter 0 of each->name() in closure",
            "3 |render('row', rental: parameter 0 of each) in closure",
            "1 passed(@rentals)->each(closure(|render('row', rental: parameter 0 of each)))",
            "5 |shop_name()",
            "6 |admin?()",
            "6 |rentals_path()",
            "6 |link_to('All', choice(passed(rentals_path), |rentals_path()))",
        ]
    );
}

#[test]
fn follows_the_row_of_a_rabl_template() {
    let source_text = r#"attributes :id
collection @rentals => :items
attributes :due_on, :note => :text
node(:customer) { |rental| rental.customer }
child(:bikes) do
  attribute :brand
  extends "bikes/show"
end
glue(:shop) { attributes :name }
"#;
    assert_eq!(
        read_facts(source_text, RubySource::RowTemplate).list_operations(),
        [
            "1 passed(object)->id()",
            "2 passed(@rentals)->each()",
            "3 item(passed(@rentals))->due_on() in foreach",
            "3 item(passed(@rentals))->note() in foreach",
            "4 item(passed(@rentals))->customer() in closure in foreach",
            "4 |node('customer', closure(item(passed(@rentals))->customer())) in foreach",
            "5 item(passed(@rentals))->bikes() in foreach",
            "5 item(passed(@rentals))->bikes()->each() in foreach",
            "6 item(item(passed(@rentals))->bikes())->brand() in closure in foreach in foreach",
            "7 |extends('bikes/show', object: item(item(passed(@rentals))->bikes())) in closure in foreach in foreach",
            "5 |child('bikes', closure(?)) in foreach",
            "9 item(passed(@rentals))->shop() in foreach",
            "9 item(passed(@rentals))->shop()->name() in closure in foreach",
            "9 |glue('shop', closure(?)) in foreach",
        ]
    );
}
