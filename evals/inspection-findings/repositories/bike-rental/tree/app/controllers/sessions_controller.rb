class SessionsController < ApplicationController
  skip_before_action :require_customer

  def new
  end

  def create
    customer = Customer.authenticate_by(params.permit(:email, :password))
    return redirect_to(new_session_path) unless customer

    reset_session
    session[:customer_id] = customer.id
    redirect_to rentals_path
  end
end
