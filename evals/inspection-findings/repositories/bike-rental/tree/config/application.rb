require_relative "boot"

require "rails"
require "active_job/railtie"
require "active_record/railtie"
require "action_controller/railtie"
require "action_view/railtie"
require "rails/test_unit/railtie"

Bundler.require(*Rails.groups)

module BikeRental
  class Application < Rails::Application
    config.load_defaults 8.1

    config.active_job.queue_adapter = :sidekiq
    config.cache_store = :redis_cache_store, { url: ENV.fetch("CACHE_REDIS_URL", "redis://localhost:6379/1") }
  end
end
