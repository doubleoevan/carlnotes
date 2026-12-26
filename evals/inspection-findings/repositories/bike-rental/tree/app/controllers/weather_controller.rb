class WeatherController < ApplicationController
  def show
    forecasts = JSON.parse(Net::HTTP.get(RefreshForecastsJob::FORECASTS_URL))

    render json: { city: params[:city], forecast: forecasts[params[:city]] }
  end

  def preview
    forecasts = Rails.cache.read("forecasts") || {}

    render json: { city: params[:city], forecast: forecasts[params[:city]] }
  end
end
