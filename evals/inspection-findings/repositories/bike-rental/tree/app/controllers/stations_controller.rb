class StationsController < ApplicationController
  before_action :require_staff

  def board
    board = StationBoard.new(params[:city])

    render json: { bikes: board.build_bike_rows, docks: board.build_dock_rows, repairs: board.build_repair_rows }
  end

  def report
    station = Station.find(params[:id])
    report = RentalReport.new(station)

    render json: { rentals: report.build_rental_rows, returns: report.build_return_rows }
  end

  def bikes
    station = Station.find(params[:id])
    search = BikeSearch.new(station)

    render json: params[:sort] ? search.list_sorted(params[:sort]) : search.list_newest
  end
end
