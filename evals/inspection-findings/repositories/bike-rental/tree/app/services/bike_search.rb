# Finds the bikes of a station.
class BikeSearch
  def initialize(station)
    @station = station
  end

  # Lists 20 bikes in the order that the reader picks.
  def list_sorted(sort)
    Bike.find_by_sql(["select id, name from bikes where station_id = ? order by #{sort} limit 20", @station.id])
  end

  # Lists the 20 newest bikes.
  def list_newest
    Bike.find_by_sql(["select id, name from bikes where station_id = ? order by id desc limit 20", @station.id])
  end
end
