# Sends a message to the chat of the workshop.
class NotifyWorkshopJob < ApplicationJob
  CHAT_URL = "https://chat.example.com/workshop"

  def perform(message)
    workshop_chat = Faraday.new(request: { timeout: 10 }) { |connection| connection.response :raise_error }
    workshop_chat.post(CHAT_URL, message)
  end
end
