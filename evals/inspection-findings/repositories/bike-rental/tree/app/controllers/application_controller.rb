class ApplicationController < ActionController::Base
  before_action :require_customer

  private

  def current_customer
    @current_customer ||= Customer.find_by(id: session[:customer_id])
  end

  def require_customer
    redirect_to new_session_path unless current_customer
  end

  def require_staff
    head :forbidden unless current_customer.staff?
  end
end
