require "test_helper"

class PriceCalculatorTest < ActiveSupport::TestCase
  test "a member pays less for a long rental" do
    assert_equal 6, PriceCalculator.new.to_minute_cents(150, true, false)
  end
end
