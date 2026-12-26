//! Checks which calls of Ruby a request waits for: the clients of other servers, mail that goes out at once and pauses.

use crate::projects::{SERVICE_PATH, find_checked_statements, list_service_checks, read_beside_models};
use crate::support::{list_calls, list_checks};

/// Lists calls that wait for another server or for a time to pass, one for each way to start one.
const WAITING_CALLS: [&str; 69] = [
    // Ruby itself
    "Net::HTTP.get(URI(\"https://rates.example.com\"))",
    "Net::HTTP.get_response(URI(\"https://rates.example.com\"))",
    "Net::HTTP.post(customer.address, \"a\")",
    "Net::HTTP.start(\"rates.example.com\", 443) { |http| http.request(customer.request) }",
    "Net::HTTP.new(\"rates.example.com\", 443).request(customer.request)",
    "URI.open(\"https://rates.example.com\").read",
    "URI(customer.address).open",
    "URI.parse(customer.address).read",
    "page_address = URI.parse(customer.address); page_address.open",
    "page_address = URI(customer.address); page_address.read",
    "OpenURI.open_uri(customer.address)",
    "open(\"https://rates.example.com\")",
    "Net::SSH.start(\"files.example.com\", \"carl\")",
    "Net::SMTP.start(\"mail.example.com\")",
    "sleep 2",
    "Kernel.sleep(2)",
    "Fiber.new { sleep(2) }.resume",
    // the web clients of gems
    "Faraday.get(\"https://rates.example.com\")",
    "Faraday.new(url: \"https://rates.example.com\").get(\"/today\")",
    "HTTParty.post(\"https://rates.example.com\", timeout: 5)",
    "RestClient.get(\"https://rates.example.com\")",
    "RestClient::Resource.new(\"https://rates.example.com\").get",
    "RestClient::Request.execute(method: :get, url: \"https://rates.example.com\")",
    "Typhoeus.get(\"https://rates.example.com\")",
    "Typhoeus::Request.new(\"https://rates.example.com\").run",
    "Typhoeus::Hydra.hydra.run",
    "Excon.get(\"https://rates.example.com\")",
    "Excon.new(\"https://rates.example.com\").request(method: :get)",
    "HTTP.get(\"https://rates.example.com\")",
    "HTTP.auth(\"Bearer a\").timeout(5).post(\"https://rates.example.com\")",
    "HTTPX.get(\"https://rates.example.com\")",
    "HTTPX.plugin(:retries).get(\"https://rates.example.com\")",
    "Curl.get(\"https://rates.example.com\")",
    "Curl::Easy.new(\"https://rates.example.com\").perform",
    "Patron::Session.new.get(\"/today\")",
    "Down.download(\"https://rates.example.com\")",
    "HTTPClient.get_content(\"https://rates.example.com\")",
    "HTTPClient.new.post(\"https://rates.example.com\", \"text\")",
    "Mechanize.new.get(\"https://rates.example.com\")",
    "Async::HTTP::Internet.new.get(\"https://rates.example.com\")",
    "Net::HTTP::Persistent.new.request(customer.address)",
    // AWS
    "Aws::S3::Client.new.get_object(bucket: \"rates\", key: \"today\")",
    "Aws::S3::Resource.new.bucket(\"rates\").object(\"today\").upload_file(\"today.json\")",
    "Aws::S3::Bucket.new(\"rates\").object(\"today\").exists?",
    "Aws::S3::Object.new(\"rates\", \"today\").download_file(\"today.json\")",
    "Aws::S3::TransferManager.new.upload_file(\"today.json\", bucket: \"rates\", key: \"today\")",
    "Aws::SQS::Client.new.send_message(message_body: \"a\")",
    "Aws::SQS::Queue.new(customer.address).send_message(message_body: \"a\")",
    "Aws::SNS::Client.new.publish(message: \"a\")",
    "Aws::SNS::Topic.new(customer.address).publish(message: \"a\")",
    "Aws::SES::Client.new.send_email(source: \"a\")",
    "Aws::SESV2::Client.new.send_email(content: \"a\")",
    "Aws::Lambda::Client.new.invoke(function_name: \"rates\")",
    "Aws::SecretsManager::Client.new.get_secret_value(secret_id: \"rates\")",
    "Aws::SSM::Client.new.get_parameter(name: \"rates\")",
    // Google Cloud
    "Google::Cloud::Storage.new.bucket(\"rates\").file(\"today\").download",
    "Google::Cloud::Storage.new.bucket(\"rates\").create_file(\"today.json\")",
    "Google::Cloud::PubSub.new.topic(\"rates\").publish(\"a\")",
    "Google::Cloud::Bigquery.new.query(\"SELECT 1\")",
    // a client in a variable, and one in a block
    "client = Faraday.new; client.post(\"/today\")",
    "client = Net::HTTP.new(\"rates.example.com\"); client.use_ssl = true; client.get(\"/today\")",
    "Net::HTTP.start(\"rates.example.com\") { |http| http.get(\"/today\") }",
    "client = customer.fast? ? Faraday.new : Faraday.new(proxy: customer.proxy); client.get(\"/today\")",
    "[1, 2].each { |index| Faraday.get(\"https://rates.example.com/#{index}\") }",
    "rate = Faraday.get(\"https://rates.example.com\").body",
    "Timeout.timeout(2) { Faraday.get(\"https://rates.example.com\") }",
    "customer.after_commit { Faraday.get(\"https://rates.example.com\") }",
    "Rails.cache.fetch(\"rates\") { Faraday.get(\"https://rates.example.com\") }",
    "::Faraday.get(\"https://rates.example.com\")",
];

/// Lists calls that wait for no server, or that wait beside the request.
const QUICK_CALLS: [&str; 17] = [
    "Faraday.new(url: \"https://rates.example.com\")",
    "Faraday.new.options.timeout = 5",
    "HTTP.timeout(5)",
    "HTTPX.plugin(:retries)",
    "Net::HTTP::Get.new(customer.address)",
    "URI(\"https://rates.example.com\").host",
    "open(\"rates.json\")",
    "File.open(\"rates.json\")",
    "File.read(\"rates.json\")",
    "customer.get(\"/today\")",
    "Rails.cache.get(\"rates\")",
    "Aws::S3::Object.new(\"rates\", \"today\").presigned_url(:get)",
    "Aws::S3::Client.new(region: \"eu-west-1\")",
    "Typhoeus::Request.new(\"https://rates.example.com\")",
    "Thread.new { Faraday.get(\"https://rates.example.com\") }",
    "Concurrent::Promises.future { Faraday.get(\"https://rates.example.com\") }",
    "customer.after_commit { true }",
];

#[test]
fn finds_each_call_that_waits_for_another_server() {
    let found_calls = find_checked_statements(&WAITING_CALLS, "blockingRequest", str::to_owned);
    assert_eq!(found_calls, WAITING_CALLS);
}

#[test]
fn leaves_out_calls_that_wait_for_nothing() {
    let found_calls = find_checked_statements(&QUICK_CALLS, "blockingRequest", str::to_owned);
    assert_eq!(found_calls, Vec::<&str>::new());
}

#[test]
fn tells_a_request_from_the_headers_of_its_response() {
    let service_text = "class RentalReport
  def write(client)
    HTTP.get(\"https://rates.example.com\").headers.get(\"Location\")
    response = HTTPX.get(\"https://rates.example.com\")
    response.headers.get(\"location\")
  end
end
";
    assert_eq!(
        list_service_checks(service_text),
        ["blockingRequest:3 Ruby HTTP.get", "blockingRequest:4 Ruby HTTPX.get"]
    );
}

#[test]
fn follows_a_client_that_an_object_keeps() {
    let service_text = "class RentalReport
  include HTTParty
  base_uri \"https://labels.example.com\"

  def initialize
    @connection = Faraday.new(url: \"https://rates.example.com\")
  end

  def write
    @connection.get(\"/today\")
    client.request(customer.request)
    self.class.post(\"/labels\")
  end

  def self.list_labels
    get(\"/labels\")
  end

  private

  def client
    @client ||= Net::HTTP.new(\"labels.example.com\", 443)
  end
end
";
    assert_eq!(
        list_service_checks(service_text),
        [
            "blockingRequest:10 Ruby Faraday.get",
            "blockingRequest:11 Ruby Net::HTTP.request",
            "blockingRequest:12 Ruby RentalReport.post",
            "blockingRequest:16 Ruby RentalReport.get",
        ]
    );
}

#[test]
fn leaves_out_code_that_no_request_runs() {
    let job_text = "class ImportJob < ApplicationJob
  def perform
    Faraday.get(\"https://rates.example.com\")
  end
end
";
    let worker_text = "class ImportWorker
  include Sidekiq::Job

  def perform
    Faraday.get(\"https://rates.example.com\")
  end
end
";
    let task_text = "task rates: :environment do
  Faraday.get(\"https://rates.example.com\")
  Rental.find_each { |rental| puts rental.customer.name }
end
";

    // look for the request in a job, a worker, a task, a setting of the app and a class that no parent marks
    let source_files = [
        (
            "app/jobs/application_job.rb",
            "class ApplicationJob < ActiveJob::Base\nend\n",
        ),
        ("lib/import_job.rb", job_text),
        ("lib/import_worker.rb", worker_text),
        ("lib/tasks/rates.rake", task_text),
        (
            "config/initializers/rates.rb",
            "RATES = Faraday.get(\"https://rates.example.com\").body\n",
        ),
        (
            "app/jobs/rates/reader.rb",
            "class Rates::Reader\n  def read = Faraday.get(\"https://rates.example.com\")\nend\n",
        ),
        (
            SERVICE_PATH,
            "class RentalReport\n  def write = Faraday.get(\"https://rates.example.com\")\nend\n",
        ),
    ];
    let read_result = read_beside_models(&source_files);
    let list_requests = |file_path: &str| {
        let mut found_checks = list_checks(&read_result, file_path);
        found_checks.retain(|found_check| !found_check.starts_with("workerQueue"));
        found_checks
    };

    // expect nothing in the jobs
    for (file_path, _) in &source_files[..3] {
        assert_eq!(list_requests(file_path), Vec::<String>::new(), "{file_path}");
    }

    // a task still reads a relation for each rental
    assert_eq!(
        list_requests("lib/tasks/rates.rake"),
        ["loopQuery:3 Ruby Rental.customer"]
    );
    assert_eq!(list_requests("config/initializers/rates.rb"), Vec::<String>::new());
    assert_eq!(list_requests("app/jobs/rates/reader.rb"), Vec::<String>::new());
    assert_eq!(list_requests(SERVICE_PATH), ["blockingRequest:2 Ruby Faraday.get"]);
}

#[test]
fn finds_mail_that_a_request_sends_itself() {
    let mailer_text = "class RentalMailer < ApplicationMailer
  def receipt(rental)
    @rental = rental
    mail(to: rental.customer.email) if rental.late?
    logger.info(\"a receipt\")
  end
end
";
    let service_text = "class RentalReport
  def write(rental)
    RentalMailer.receipt(rental).deliver_now
    RentalMailer.receipt(rental).deliver_later
    RentalMailer.with(rental: rental).receipt(rental).deliver_now!
    receipt = RentalMailer.receipt(rental)
    receipt.deliver_now if rental.late?
  end
end
";
    let read_result = read_beside_models(&[
        (
            "app/mailers/application_mailer.rb",
            "class ApplicationMailer < ActionMailer::Base\nend\n",
        ),
        ("app/mailers/rental_mailer.rb", mailer_text),
        (SERVICE_PATH, service_text),
    ]);
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        [
            "blockingRequest:3 Ruby RentalMailer.deliver_now",
            "blockingRequest:5 Ruby RentalMailer.deliver_now!",
            "blockingRequest:7 Ruby RentalMailer.deliver_now",
        ]
    );

    // each of the mails is written by the mailer's method
    let mailer_calls = [3, 4, 5, 6].map(|mail_line| format!("receipt app/mailers/rental_mailer.rb:{mail_line}"));
    assert_eq!(list_calls(&read_result, SERVICE_PATH), mailer_calls);
}
