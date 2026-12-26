# Builds the rows of the boards that show the stations of one city.
class StationBoard
  BOARD_STATIONS = 100

  def initialize(city)
    @city = city
  end

  # Builds one row for each station with the names and the number of its bikes.
  def build_bike_rows
    stations.includes(:bikes).map do |station|
      { station: station.name, bikes: station.bikes.map(&:name), count: station.bikes.count }
    end
  end

  # Builds one row for each station with its bikes and its free docks.
  def build_dock_rows
    stations.includes(:bikes).map do |station|
      { station: station.name, bikes: station.bikes.map(&:name), free: station.dock_count - station.bikes.size }
    end
  end

  # Builds one row for each station with the number of its open repairs.
  def build_repair_rows
    stations.map { |station| { station: station.name, repairs: station.count_open_repairs } }
  end

  private

  def stations
    Station.where(city: @city).order(:name).limit(BOARD_STATIONS)
  end
end
