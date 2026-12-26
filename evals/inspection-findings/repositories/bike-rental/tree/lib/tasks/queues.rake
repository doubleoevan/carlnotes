require "sidekiq/api"

# the seconds that a job of each queue may wait. an error in the log pages the team
WAITING_LIMITS = { "default" => 60, "slow" => 1800 }.freeze

namespace :queues do
  desc "Logs an error for each queue whose jobs wait too long"
  task watch: :environment do
    WAITING_LIMITS.each do |queue_name, waiting_limit|
      waiting_seconds = Sidekiq::Queue.new(queue_name).latency
      Rails.logger.error("The queue #{queue_name} waits #{waiting_seconds} s") if waiting_seconds > waiting_limit
    end
  end
end
