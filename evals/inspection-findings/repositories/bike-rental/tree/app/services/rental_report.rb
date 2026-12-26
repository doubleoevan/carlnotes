# Builds the rows of a station's report.
class RentalReport
  def initialize(station)
    @station = station
  end

  # Builds one row for each of the station's latest rentals.
  def build_rental_rows
    @station.rentals.latest.map do |rental|
      {
        number: rental.id,
        bike: rental.bike.name,
        total: rental.total_cents
      }
    end
  end

  # Builds one row for each bike that is still on its way.
  def build_return_rows
    @station.rentals.riding.includes(:bike, :customer).latest.map do |rental|
      {
        number: rental.id,
        bike: rental.bike.name,
        customer: rental.customer.name
      }
    end
  end
end
