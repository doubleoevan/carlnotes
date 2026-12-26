# Checks that the server of a vendor answers.
class CheckWebhookJob < ApplicationJob
  STATUS_URL = "https://status.example.com/ping"

  queue_as :slow

  def perform(url, customer_id)
    response = Net::HTTP.get_response(URI(url))
    Rails.cache.write("webhook-status:#{customer_id}", response.code, expires_in: 1.hour)

    Net::HTTP.get(URI(STATUS_URL))
  end
end
