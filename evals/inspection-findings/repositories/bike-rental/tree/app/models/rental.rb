class Rental < ApplicationRecord
  REPORT_RENTALS = 200

  belongs_to :bike
  belongs_to :customer
  belongs_to :station

  enum :status, { riding: 0, returned: 1, cancelled: 2 }

  scope :latest, -> { order(id: :desc).limit(REPORT_RENTALS) }

  # Ends the ride and sets its price.
  def finish!
    minutes = (Time.current - started_at).to_i / 60
    minute_cents = PriceCalculator.new.to_minute_cents(minutes, customer.member?, free_ride?)

    update!(status: :returned, returned_at: Time.current, total_cents: minutes * minute_cents)
  end
end
