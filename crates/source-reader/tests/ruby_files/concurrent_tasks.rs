//! Checks which loops of Ruby start one task for each element of a list with no limit.

use crate::projects::{SERVICE_PATH, find_checked_statements, list_service_checks, read_beside_models};
use crate::support::find_reading;

/// Lists statements that start as many tasks as the data has elements.
const UNLIMITED_TASKS: [&str; 18] = [
    "customer.urls.map { |url| Thread.new { fetch(url) } }.each(&:join)",
    "customer.urls.each { |url| Thread.new(url) { |address| fetch(address) } }",
    "customer.urls.each { |url| threads << Thread.start { fetch(url) } }",
    "for url in customer.urls do Thread.new { fetch(url) } end",
    "Rental.find_each { |rental| Thread.new { fetch(rental.url) } }",
    "customer.urls.map { |url| Concurrent::Promises.future(url) { |address| fetch(address) } }.map(&:value!)",
    "customer.urls.map { |url| Concurrent::Future.execute { fetch(url) } }",
    "customer.urls.map { |url| Concurrent::Promise.execute { fetch(url) } }",
    "Async { |task| customer.urls.each { |url| task.async { fetch(url) } } }",
    "Sync { |task| customer.urls.map { |url| task.async { fetch(url) } }.map(&:wait) }",
    "Async { customer.urls.each { |url| Async { fetch(url) } } }",
    "Async { |task| task.async { |inner| customer.urls.each { |url| inner.async { fetch(url) } } } }",
    "barrier = Async::Barrier.new; customer.urls.each { |url| barrier.async { fetch(url) } }",
    "customer.urls.each { |url| Fiber.schedule { fetch(url) } }",
    "customer.urls.map { |url| Ractor.new(url) { |address| fetch(address) } }",
    "customer.urls.each { |url| fork { fetch(url) } }",
    "pool = Concurrent::CachedThreadPool.new; customer.urls.each { |url| pool.post { fetch(url) } }",
    "customer.shops.each { |shop| [1, 2].each { |part| Thread.new { fetch(shop, part) } } }",
];

/// Lists statements that limit how many tasks run together.
const LIMITED_TASKS: [&str; 20] = [
    "Parallel.map(customer.urls, in_threads: 5) { |url| fetch(url) }",
    "Parallel.each(customer.urls) { |url| fetch(url) }",
    "pool = Concurrent::FixedThreadPool.new(5); customer.urls.each { |url| pool.post { fetch(url) } }",
    "customer.urls.map { |url| Concurrent::Promises.future_on(pool, url) { |address| fetch(address) } }",
    "customer.urls.map { |url| Concurrent::Future.execute(executor: pool) { fetch(url) } }",
    "customer.urls.each_slice(5) { |part| part.map { |url| Thread.new { fetch(url) } }.each(&:join) }",
    "customer.urls.each_slice(5).each { |part| part.map { |url| Thread.new { fetch(url) } }.each(&:join) }",
    "customer.urls.first(5).map { |url| Thread.new { fetch(url) } }",
    "Rental.limit(5).map { |rental| Thread.new { fetch(rental.url) } }",
    "Rental.recent.each { |rental| Thread.new { fetch(rental.url) } }",
    "[\"/rates\", \"/labels\"].map { |url| Thread.new { fetch(url) } }",
    "%w[/rates /labels].each { |url| Thread.new { fetch(url) } }",
    "RATE_URLS.each { |url| Thread.new { fetch(url) } }",
    "5.times.map { Thread.new { work } }",
    "customer.worker_count.times.map { Thread.new { work } }",
    "customer.worker_count.times { Thread.new { work } }",
    "(1..customer.worker_count).map { Thread.new { work } }",
    "loop { Thread.start(server.accept) { |client| serve(client) } }",
    "customer.urls.each { |url| Thread.new { fetch(url) }.join }",
    "Thread.new { customer.urls.each { |url| fetch(url) } }",
];

#[test]
fn finds_one_task_for_each_element() {
    let found_tasks = find_checked_statements(&UNLIMITED_TASKS, "unboundedRead", |tested_statement| {
        tested_statement.to_owned()
    });
    assert_eq!(found_tasks, UNLIMITED_TASKS);
}

#[test]
fn accepts_each_way_to_limit_the_tasks() {
    let found_tasks = find_checked_statements(&LIMITED_TASKS, "unboundedRead", |tested_statement| {
        tested_statement.to_owned()
    });
    assert_eq!(found_tasks, Vec::<&str>::new());
}

#[test]
fn reads_a_limit_in_the_method_that_starts_the_tasks() {
    let service_text = "class RentalReport
  def fetch_together(urls)
    Async do |task|
      semaphore = Async::Semaphore.new(5, parent: task)
      urls.each { |url| semaphore.async { fetch(url) } }
      urls.each { |url| task.async { semaphore.acquire { fetch(url) } } }
    end
  end

  def fetch_all(urls)
    urls.each { |url| Thread.new { fetch(url) } }
  end
end
";
    assert_eq!(list_service_checks(service_text), ["unboundedRead:11 Ruby Thread"]);
}

#[test]
fn names_the_subject_of_the_tasks() {
    let service_text = "class RentalReport
  def write(urls)
    urls.map { |url| Thread.new { fetch(url) } }
  end
end
";
    let read_result = read_beside_models(&[(SERVICE_PATH, service_text)]);

    // compare the subject of each candidate
    let found_candidates = &find_reading(&read_result, SERVICE_PATH).candidates;
    let found_subjects: Vec<&str> = found_candidates
        .iter()
        .map(|found_candidate| &*found_candidate.subject)
        .collect();
    assert_eq!(found_subjects, ["concurrencyAndJobs"]);
}
