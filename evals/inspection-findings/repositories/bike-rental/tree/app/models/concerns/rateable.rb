# Gives a model the ratings of its customers.
module Rateable
  extend ActiveSupport::Concern

  LATEST_RATINGS = 20

  included do
    has_many :ratings, as: :rateable, dependent: :delete_all
  end

  class_methods do
    # Counts the ratings of each number of stars.
    def count_stars
      counts = Hash.new(0)
      Rating.where(rateable_type: name).each { |rating| counts[rating.stars] += 1 }
      counts
    end

    # Lists the latest ratings with their customers.
    def list_latest_ratings
      Rating.where(rateable_type: name).includes(:customer).order(id: :desc).limit(LATEST_RATINGS)
    end
  end
end
