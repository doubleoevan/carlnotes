class Bike < ApplicationRecord
  belongs_to :station
  has_many :rentals
  has_many :repairs

  enum :status, { free: 0, rented: 1, broken: 2 }
end
