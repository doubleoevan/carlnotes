# Stores the current prices of spare parts.
class Vendor::PartPrices
  # the lists of the vendors that most repairs need, by the vendor's number
  MAIN_PRICE_URLS = {
    1 => "https://axles.example.com/prices.json",
    2 => "https://chains.example.com/prices.json",
    3 => "https://tyres.example.com/prices.json"
  }.freeze

  # Reads the prices of every given vendor.
  def refresh_vendors(vendor_ids)
    vendors = Vendor.where(id: vendor_ids).to_a
    threads = vendors.map { |vendor| Thread.new { [vendor.id, read_prices(vendor.price_url)] } }

    save_prices(threads.map(&:value))
  end

  # Reads the prices of the three main vendors at once.
  def refresh_main_vendors
    threads = MAIN_PRICE_URLS.map { |vendor_id, price_url| Thread.new { [vendor_id, read_prices(price_url)] } }

    save_prices(threads.map(&:value))
  end

  private

  def read_prices(price_url)
    JSON.parse(Faraday.new(request: { timeout: 10 }).get(price_url).body)
  end

  def save_prices(vendor_prices)
    PartPrice.upsert_all(
      vendor_prices.map { |vendor_id, prices| { vendor_id: vendor_id, prices: prices } },
      unique_by: :vendor_id
    )
  end
end
