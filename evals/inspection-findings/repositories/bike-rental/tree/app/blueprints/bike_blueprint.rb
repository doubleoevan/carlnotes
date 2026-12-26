class BikeBlueprint < Blueprinter::Base
  identifier :id

  fields :name, :status
  field(:station) { |bike| bike.station.name }
end
