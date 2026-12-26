class RentalBlueprint < Blueprinter::Base
  identifier :id

  fields :status, :started_at, :returned_at
  field(:station) { |rental| rental.station.name }
end
