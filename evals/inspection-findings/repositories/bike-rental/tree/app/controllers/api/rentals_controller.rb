module Api
  class RentalsController < ApplicationController
    def index
      rentals = current_customer.rentals.order(id: :desc).limit(50)

      render json: RentalBlueprint.render(rentals)
    end

    def show
      render json: RentalBlueprint.render(current_customer.rentals.find(params[:id]))
    end
  end
end
