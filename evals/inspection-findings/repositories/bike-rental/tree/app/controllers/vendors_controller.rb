class VendorsController < ApplicationController
  before_action :require_staff

  def refresh_prices
    RefreshPartPricesJob.perform_later(params[:vendor_ids])

    head :accepted
  end

  def check_webhook
    CheckWebhookJob.perform_later(params[:url], current_customer.id)

    head :accepted
  end
end
