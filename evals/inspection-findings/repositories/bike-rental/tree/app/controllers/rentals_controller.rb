class RentalsController < ApplicationController
  def index
    @rentals = current_customer.rentals.includes(:bike, :station).order(id: :desc).limit(25)
  end

  def finish
    rental = current_customer.rentals.riding.find(params[:id])
    rental.finish!

    workshop_chat = Faraday.new(request: { timeout: 20 })
    workshop_chat.post(NotifyWorkshopJob::CHAT_URL, "Check the bike of rental #{rental.id}.")

    redirect_to rentals_path
  end

  def cancel
    rental = current_customer.rentals.riding.find(params[:id])
    rental.update!(status: :cancelled)

    NotifyWorkshopJob.perform_later("Lock the bike of rental #{rental.id}.")

    redirect_to rentals_path
  end
end
