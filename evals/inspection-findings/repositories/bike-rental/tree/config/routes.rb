Rails.application.routes.draw do
  root "bikes#index"

  resource :session, only: %i[new create]
  resources :tours, only: %i[index show]
  resources :bikes, only: :index do
    post :resize_photo, on: :member
  end
  resources :rentals, only: :index do
    member do
      post :finish
      post :cancel
    end
  end

  get "weather/:city", to: "weather#show"
  get "weather/:city/preview", to: "weather#preview"

  get "boards/:city", to: "stations#board"
  resources :stations, only: [] do
    member do
      get :report
      get :bikes
    end
  end

  get "exports/invoices", to: "exports#invoices"
  get "exports/invoices/:after_id", to: "exports#invoice_page"
  post "vendors/prices", to: "vendors#refresh_prices"
  post "vendors/webhook", to: "vendors#check_webhook"

  namespace :api do
    resources :bikes, only: :index
    resources :rentals, only: %i[index show]
  end
end
