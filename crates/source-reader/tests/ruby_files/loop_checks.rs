//! Checks which blocks and loops of Ruby repeat a query for the data of a repository.

use crate::projects::{find_checked_statements, list_check_lines};

/// Lists the loops whose queries grow with the data.
const DATA_LOOPS: [&str; 30] = [
    "customer.numbers.each { |number| Rental.find_by(number: number) }",
    "customer.numbers.map { Rental.find_by(number: _1) }",
    "customer.numbers.map { Rental.find_by(number: it) }",
    "customer.numbers.each_with_index { |number, index| Rental.find_by(number: number) }",
    "customer.numbers.each_with_object({}) { |number, rows| rows[number] = Rental.find_by(number: number) }",
    "customer.numbers.flat_map { |number| Rental.where(number: number).to_a }",
    "customer.numbers.select { |number| Rental.exists?(number: number) }",
    "customer.numbers.reject { |number| Rental.exists?(number: number) }",
    "customer.numbers.sum { |number| Rental.where(number: number).count }",
    "customer.numbers.to_h { |number| [number, Rental.find_by(number: number)] }",
    "customer.numbers.group_by { |number| Rental.find_by(number: number) }",
    "customer.numbers.each_slice(50) { |part| part.each { |number| Rental.find_by(number: number) } }",
    "customer.numbers.reduce(0) { |sum, number| sum + Rental.where(number: number).count }",
    "customer.numbers.zip(customer.names).each { |number, name| Rental.find_by(number: number) }",
    "for number in customer.numbers do Rental.find_by(number: number) end",
    "customer.count.times { |index| Rental.find_by(number: index) }",
    "1.upto(customer.count) { |index| Rental.find_by(number: index) }",
    "while (number = customer.shift) do Rental.find_by(number: number) end",
    "until customer.done? do Rental.find_by(number: customer.shift) end",
    "loop { Rental.find_by(number: customer.shift) || break }",
    "Rental.find_each { |rental| Rental.find_by(number: rental.number) }",
    "Rental.in_batches { |part| part.each { |rental| rental.update!(late: true) } }",
    "Rental.find_in_batches { |part| part.each { |rental| rental.update!(late: true) } }",
    "Rental.limit(20).each(&:save!)",
    // Rails runs the block at the end of the transaction, once for each item
    "customer.numbers.each { |number| Rental.after_commit { Rental.find_by(number: number) } }",
    // what the code asks about a value changes nothing about the number of runs
    "customer.name.scan(/\\d+/).each { |number| Rental.find_by(number: number) }",
    "Rental.find_each { |rental| rental.customer.name if late_rentals.include?(rental) }",
    "Rental.find_each { |rental| next if rental.note !~ NOTE; Rental.find_by(note: rental.note) }",
    "Rental.find_each { |rental| Rental.find_by(note: rental.note) if %w[open late].include?(rental.status) }",
    "case customer when Customer then customer.numbers.each { |number| Rental.find_by(number: number) } end",
];

/// Lists the loops that repeat a few times, and the blocks that run once or later.
const SHORT_LOOPS: [&str; 29] = [
    "%w[open late].each { |status| Rental.find_by(status: status) }",
    "[:open, :late].map { |status| Rental.where(status: status).count }",
    "{ open: 1, late: 2 }.each { |status, number| Rental.find_by(status: status) }",
    "STATUSES.each { |status| Rental.find_by(status: status) }",
    "Rental.statuses.each { |status, number| Rental.find_by(status: status) }",
    "Rental.statuses.keys.map { |status| Rental.where(status: status).count }",
    "5.times { |index| Rental.find_by(number: index) }",
    "(1..12).each { |month| Rental.find_by(month: month) }",
    "1.upto(12) { |month| Rental.find_by(month: month) }",
    "customer.numbers.each_with_index { |number, index| Rental.count if index % 100 == 0 }",
    "customer.numbers.each_with_index { |number, index| Rental.count unless (index % 100).positive? }",
    "for month in 1..12 do Rental.find_by(month: month) end",
    "customer.ids.each_slice(500) { |part| Rental.where(id: part).load }",
    "customer.ids.in_groups_of(500) { |part| Rental.where(id: part).load }",
    "Rental.in_batches { |part| part.update_all(late: true) }",
    "Rental.find_in_batches { |part| Invoice.insert_all(part) }",
    "Rental.transaction { Rental.find_by(number: 1) }",
    "ApplicationRecord.transaction { Rental.find_by(number: 1) }",
    "customer.tap { |same| Rental.find_by(number: same.id) }",
    "customer.then { |same| Rental.find_by(number: same.id) }",
    "Mutex.new.synchronize { Rental.find_by(number: 1) }",
    "File.open(\"report.txt\") { |file| Rental.find_by(number: 1) }",
    "customer.numbers.each { |number| Rails.cache.fetch(number) { Rental.find_by(number: number) } }",
    "customer.numbers.each { |number| Thread.new { Rental.find_by(number: number) } }",
    "finder = ->(number) { Rental.find_by(number: number) }",
    "customer.numbers.each { |number| finders << -> { Rental.find_by(number: number) } }",
    "customer.numbers.each { |number| cache.find(number) }",
    "customer.numbers.each { |number| [number].select { |value| value.positive? } }",
    "customer.numbers.each { |path| File.exist?(path) }",
];

/// Lists the statements that yield `loopQuery`.
fn find_repeated_statements<'text>(tested_statements: &[&'text str]) -> Vec<&'text str> {
    find_checked_statements(tested_statements, "loopQuery", str::to_owned)
}

#[test]
fn counts_a_loop_only_over_data() {
    assert_eq!(find_repeated_statements(&DATA_LOOPS), DATA_LOOPS);
    assert_eq!(find_repeated_statements(&SHORT_LOOPS), [""; 0]);
}

#[test]
fn counts_a_list_that_the_code_fills() {
    let service_text = "class RentalReport
  STATUSES = %w[open late].freeze

  def write_all(rows)
    numbers = []
    rows.each { |row| numbers << row.number }
    numbers.each { |number| Rental.find_by(number: number) }
  end

  def write_statuses
    statuses = []
    statuses << :open
    STATUSES.each { |status| Rental.find_by(status: status) }
    statuses.push(:late)
    statuses.each { |status| Rental.find_by(status: status) }
  end

  def write_pushed(rows)
    numbers = []
    rows.each { |row| numbers.push(row.number) }
    numbers.each { |number| Rental.find_by(number: number) }
  end

  def write_joined(rows)
    numbers = [1]
    numbers.concat(rows.map(&:number))
    numbers.each { |number| Rental.find_by(number: number) }
  end

  def write_groups(rows)
    groups = {}
    rows.each { |row| groups[row.number] ||= [] }
    groups.each { |number, _| Rental.find_by(number: number) }
  end

  def write_repeated(rows)
    types = %w[note phone]
    rows.each { types.push(\"email\") }
    types.each { |type| Rental.find_by(type: type) }
  end

  def write_types(rental)
    types = %w[note phone]
    types.push(\"email\") if rental.late?
    types << \"chat\" if rental.paid?
    types.each { |type| Rental.find_by(type: type) }
  end

  def write_channels(rental)
    channels = [{ sender: \"email\", icon: \"letter\" }]
    channels.push({ sender: \"chat\", icon: \"cloud\" }) if rental.late?
    channels.each { |channel| Rental.find_by(sender: channel[:sender]) }
  end
end
";
    assert_eq!(list_check_lines(service_text, "loopQuery"), [7, 21, 27, 33, 39]);
}

#[test]
fn counts_the_block_that_a_method_repeats() {
    let service_text = "class RentalReport
  def each_number(rows)
    rows.each { |row| yield row.number }
  end

  def each_row(rows, &block)
    rows.each(&block)
  end

  def with_lock
    Mutex.new.synchronize { yield }
  end

  def write_all(rows)
    each_number(rows) { |number| Rental.find_by(number: number) }
    each_row(rows) { |row| Rental.find_by(number: row.number) }
    with_lock { Rental.find_by(number: 1) }
  end
end
";
    assert_eq!(list_check_lines(service_text, "loopQuery"), [15, 16]);
}

#[test]
fn asks_a_text_whether_it_is_a_query() {
    let service_text = "class RentalReport
  def write_all(rows)
    rows.each { |row| connection.execute(\"SELECT * FROM rates WHERE id = 1\") }
    rows.each { |row| @db.query(\"select price from rates where id = #{row.id}\") }
    rows.each { |row| @search.query(\"red bikes\") }
    rows.each { |row| @runner.execute(row) }
  end
end
";
    assert_eq!(list_check_lines(service_text, "loopQuery"), [3, 4]);
}
