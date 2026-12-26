class Tour < ApplicationRecord
  include Rateable

  belongs_to :station
end
