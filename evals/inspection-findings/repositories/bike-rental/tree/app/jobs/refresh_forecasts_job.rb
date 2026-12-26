# Stores the forecasts that the weather page shows.
class RefreshForecastsJob < ApplicationJob
  FORECASTS_URL = URI("https://weather.example.com/cities.json")

  def perform
    Rails.cache.write("forecasts", JSON.parse(Net::HTTP.get(FORECASTS_URL)))
  end
end
