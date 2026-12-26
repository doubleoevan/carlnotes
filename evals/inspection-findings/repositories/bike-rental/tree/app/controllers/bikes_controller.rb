class BikesController < ApplicationController
  PAGE_BIKES = 40

  before_action :require_staff, only: :resize_photo

  def index
    @bikes = Bike.where(id: params[:after_id].to_i.succ..).order(:id).limit(PAGE_BIKES)
  end

  def resize_photo
    bike = Bike.find(params[:id])
    ResizePhotoJob.perform_later(bike, params[:photo_name], params[:size])

    redirect_to bikes_path
  end
end
