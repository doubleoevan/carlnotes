# Calculates what a rental costs.
class PriceCalculator
  # Returns the price of a minute in cents.
  def to_minute_cents(minutes, is_member, is_free_ride)
    if minutes.positive?
      unless is_free_ride
        if is_member
          if minutes > 30
            if minutes > 120
              return 6
            end

            return 8
          end

          return 10
        end

        return 20
      end
    end

    0
  end
end
