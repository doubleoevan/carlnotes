class Rating < ApplicationRecord
  belongs_to :customer
  belongs_to :rateable, polymorphic: true
end
