module Api
  class BikesController < ApplicationController
    def index
      render json: BikeBlueprint.render(Bike.includes(:station).order(id: :desc).limit(50))
    end
  end
end
