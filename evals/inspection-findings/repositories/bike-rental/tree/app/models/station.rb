class Station < ApplicationRecord
  has_many :bikes
  has_many :rentals
  has_many :repairs, through: :bikes

  # Counts the repairs that the station's bikes wait for.
  def count_open_repairs
    repairs.where(closed_at: nil).count
  end
end
