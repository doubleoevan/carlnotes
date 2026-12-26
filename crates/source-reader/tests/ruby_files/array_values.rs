//! Checks the relations that run their query because Ruby makes an array of them by itself.

use crate::projects::{find_checked_statements, find_querying_statements, list_check_lines};

/// Lists the statements that ask a relation of a row for its array.
const ARRAY_READS: [&str; 9] = [
    "all += rental.bikes",
    "all |= rental.bikes",
    "all - rental.bikes",
    "all.concat(rental.bikes)",
    "all.push(*rental.bikes)",
    "write(*rental.bikes)",
    "write([*rental.bikes])",
    "write(Array(rental.bikes))",
    "write(rental.bikes + all)",
];

/// Lists the statements that pass a relation on as it is, or that ask a value with no rows for its array.
const LAZY_VALUES: [&str; 5] = [
    "all << rental.bikes",
    "write(rental.bikes)",
    "write(**rental.options)",
    "write(rental.price + rental.fee)",
    "write(Rental.price_limit + Rental.fee_limit)",
];

/// Lists the ways to join the arrays that a block returns.
const JOINED_ARRAYS: [&str; 6] = [
    "Rental.limit(20).flat_map(&:bikes)",
    "Rental.limit(20).flat_map { |rental| rental.bikes }",
    "Rental.limit(20).flat_map { |rental| rental.bikes.where(electric: true) }",
    "Rental.limit(20).map(&:bikes).flatten",
    "Rental.limit(20).collect { |rental| rental.bikes }.flatten.uniq",
    "Rental.limit(20).filter_map { |rental| rental.bikes }.flatten(1)",
];

/// Lists the ways that run no query for each row.
const LOADED_ARRAYS: [&str; 4] = [
    "Rental.limit(20).includes(:bikes).flat_map(&:bikes)",
    "Rental.limit(20).includes(:bikes).map(&:bikes).flatten",
    "Rental.limit(20).select { |rental| rental.bikes }.flatten",
    "Rental.limit(20).map(&:bikes)",
];

/// Finds the statements with a query in a loop.
fn find_looping_statements<'text>(tested_statements: &[&'text str]) -> Vec<&'text str> {
    find_checked_statements(tested_statements, "loopQuery", |tested_statement| {
        (*tested_statement).to_owned()
    })
}

#[test]
fn finds_the_relations_that_ruby_makes_arrays_of() {
    assert_eq!(find_querying_statements("Rental.limit(20)", &ARRAY_READS), ARRAY_READS);
    assert!(find_querying_statements("Rental.includes(:bikes).limit(20)", &ARRAY_READS).is_empty());
    assert!(find_querying_statements("Rental.limit(20)", &LAZY_VALUES).is_empty());
}

#[test]
fn finds_the_relations_whose_arrays_a_call_joins() {
    assert_eq!(find_looping_statements(&JOINED_ARRAYS), JOINED_ARRAYS);
    assert!(find_looping_statements(&LOADED_ARRAYS).is_empty());

    // name the last statement of a longer block
    let service_text = "class RentalReport
  def list_bikes
    Rental.limit(20).flat_map do |rental|
      write(rental)
      rental.bikes
    end
  end
end
";
    assert_eq!(list_check_lines(service_text, "loopQuery"), [5]);
}

#[test]
fn reads_the_relations_of_a_sum_once() {
    let service_text = "class RentalReport
  def write_all(numbers)
    found = Rental.where(late: true) + Rental.where(open: true)
    numbers.each { |number| write(found.count, found.include?(number)) }
    late = Rental.where(late: true)
    numbers.each { |number| write(late + [number]) }
    first = Rental.limit(5) | Rental.where(open: true).limit(5)
    first.each { |rental| write(rental.customer.name) }
  end
end
";
    // the sum is an array of rows, so only the relations of its rows run a query later
    assert_eq!(list_check_lines(service_text, "unboundedRead"), [3, 5]);
    assert_eq!(list_check_lines(service_text, "loopQuery"), [8]);
}
