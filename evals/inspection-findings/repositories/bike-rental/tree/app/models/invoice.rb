class Invoice < ApplicationRecord
  belongs_to :rental

  enum :status, { unpaid: 0, paid: 1 }
end
