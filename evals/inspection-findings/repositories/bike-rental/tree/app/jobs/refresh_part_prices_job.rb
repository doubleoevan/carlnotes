# Stores the current prices of the given vendors, or of the main vendors.
class RefreshPartPricesJob < ApplicationJob
  queue_as :slow

  def perform(vendor_ids = nil)
    part_prices = Vendor::PartPrices.new
    vendor_ids ? part_prices.refresh_vendors(vendor_ids) : part_prices.refresh_main_vendors
  end
end
