class ToursController < ApplicationController
  def index
    @tours = Tour.includes(:station).order(:title).limit(40)
    @stars = Tour.count_stars
    @ratings = Tour.list_latest_ratings
  end

  def show
    @tour = Tour.includes(:station).find(params[:id])
  end
end
