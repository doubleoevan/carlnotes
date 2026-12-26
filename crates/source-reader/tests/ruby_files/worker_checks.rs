//! Checks the classes, the methods and the calls of Ruby that run code on a queue or on a schedule. Checks the commands
//! that release an app too.

use crate::support::{list_checks, read_files};

/// Reads one file and lists its candidates.
fn list_file_checks(file_path: &str, source_text: &str) -> Vec<String> {
    list_checks(&read_files("performance", &[(file_path, source_text)]), file_path)
}

#[test]
fn finds_the_jobs_of_each_library() {
    let job_text = "class ImportJob < ActiveJob::Base
end
class LabelJob < ApplicationJob
end
class RateWorker
  include Sidekiq::Job
end
class PhotoWorker
  include Sidekiq::Worker
end
class ArchiveJob
  include Sidekiq::IterableJob
end
class InboxWorker
  include Shoryuken::Worker
end
class QuickJob
  include SuckerPunch::Job
end
class ChargeJob < Que::Job
end
class RentalsConsumer < Karafka::BaseConsumer
end
class NoteWorker
  include Sneakers::Worker
end
class ImportReport
end
";
    assert_eq!(
        list_file_checks("app/services/jobs.rb", job_text),
        [
            "workerQueue:1 Ruby ImportJob < ActiveJob::Base",
            "workerQueue:3 Ruby LabelJob < ApplicationJob",
            "workerQueue:5 Ruby RateWorker < Sidekiq::Job",
            "workerQueue:8 Ruby PhotoWorker < Sidekiq::Worker",
            "workerQueue:11 Ruby ArchiveJob < Sidekiq::IterableJob",
            "workerQueue:14 Ruby InboxWorker < Shoryuken::Worker",
            "workerQueue:17 Ruby QuickJob < SuckerPunch::Job",
            "workerQueue:20 Ruby ChargeJob < Que::Job",
            "workerQueue:22 Ruby RentalsConsumer < Karafka::BaseConsumer",
            "workerQueue:24 Ruby NoteWorker < Sneakers::Worker",
        ]
    );
}

#[test]
fn leaves_out_the_class_that_only_jobs_extend() {
    let job_text = "class ApplicationJob < ActiveJob::Base
  retry_on Faraday::Error
end
module Fleet
  class ApplicationJob < ActiveJob::Base
  end
  class ImportJob < ApplicationJob
  end
end
";
    assert_eq!(
        list_file_checks("app/jobs/application_job.rb", job_text),
        ["workerQueue:7 Ruby ImportJob < ActiveJob::Base"]
    );
}

#[test]
fn finds_a_job_that_no_parent_class_marks() {
    let job_text = "class Archive
  @queue = :archive

  def self.perform(rental_id)
    Faraday.get(\"https://rates.example.com\")
  end
end
class RentalQueue
  @queue = []

  def self.push(rental)
    @queue << rental
  end
end
class Receipt
  def deliver
    Faraday.post(\"https://mail.example.com\")
  end
  handle_asynchronously :deliver, priority: 20

  def print
    Faraday.post(\"https://print.example.com\")
  end

  def rename(queue)
    @queue = queue
  end
end
";
    assert_eq!(
        list_file_checks("app/services/archive.rb", job_text),
        [
            "workerQueue:1 Ruby @queue with self.perform",
            "workerQueue:19 Ruby handle_asynchronously",
            "blockingRequest:22 Ruby Faraday.post",
        ]
    );
}

#[test]
fn finds_the_schedules_of_each_library() {
    let schedule_texts = [
        (
            "config/schedule.rb",
            "every 1.day, at: \"4:30 am\" do\n  runner \"Rental.close_all\"\nend\n",
        ),
        (
            "clock.rb",
            "module Clockwork\n  every(1.hour, \"rates\") { RateJob.perform_later }\nend\n",
        ),
        (
            "config/initializers/scheduler.rb",
            "scheduler = Rufus::Scheduler.new\nscheduler.cron(\"5 0 * * *\") { Rental.close_all }\n",
        ),
        (
            "config/initializers/pool.rb",
            "Rufus::Scheduler.singleton.every(\"3h\") { Rental.close_all }\n",
        ),
        (
            "config/initializers/cron.rb",
            "Sidekiq::Cron::Job.create(name: \"rates\", cron: \"0 * * * *\", class: \"RateJob\")\n",
        ),
        (
            "config/initializers/tasks.rb",
            "SolidQueue.schedule_recurring_task(\"rates\", class: \"RateJob\", schedule: \"every hour\")\n",
        ),
    ];
    let found_schedules: Vec<Vec<String>> = schedule_texts
        .iter()
        .map(|(file_path, source_text)| list_file_checks(file_path, source_text))
        .collect();
    assert_eq!(
        found_schedules,
        [
            ["workerQueue:1 Ruby every"],
            ["workerQueue:2 Ruby Clockwork.every"],
            ["workerQueue:2 Ruby Rufus::Scheduler.cron"],
            ["workerQueue:1 Ruby Rufus::Scheduler.singleton.every"],
            ["workerQueue:1 Ruby Sidekiq::Cron::Job.create"],
            ["workerQueue:1 Ruby SolidQueue.schedule_recurring_task"],
        ]
    );
}

#[test]
fn finds_a_release_in_the_code_that_deploys() {
    let source_files = [
        (
            "app/models/deployment.rb",
            "class Deployment < ApplicationRecord\n  has_many :deployments\nend\n",
        ),
        (
            "app/views/deployments/show.html.erb",
            "<h1>The deployment <%= @deployment.name %></h1>\n",
        ),
        ("lib/release/worker.rb", "def release_worker = Deployment.last\n"),
        (
            "lib/tasks/deploy.rake",
            "task(:ship) { sh 'kubectl rollout restart deployment/web' }\n",
        ),
        (
            "config/deploy.rb",
            "set :application, 'shop'\nbefore 'deploy', 'deploy:check'\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // expect no release in the classes and pages about deployments
    for (file_path, _) in &source_files[..3] {
        assert_eq!(
            list_checks(&read_result, file_path),
            Vec::<String>::new(),
            "{file_path}"
        );
    }
    assert_eq!(list_checks(&read_result, "lib/tasks/deploy.rake"), ["release:1"]);
    assert_eq!(list_checks(&read_result, "config/deploy.rb"), ["release:2"]);
}

#[test]
fn keeps_only_the_release_text_matches_of_a_parsed_file() {
    // write two calls that the text rules take for a queue and for a question to an AI model
    let script_text = "sh 'kubectl apply -f app.yml'\ncreateQueue('orders')\nshop.messages.create('hello')\n";
    assert_eq!(list_file_checks("deploy/production.rb", script_text), ["release:1"]);

    // expect both in a language that is read as lines
    assert_eq!(
        list_file_checks("deploy/production.lua", script_text),
        ["release:1", "workerQueue:2", "modelCall:3"]
    );
}
