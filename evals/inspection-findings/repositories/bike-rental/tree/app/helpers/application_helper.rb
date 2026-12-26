module ApplicationHelper
  # Formats an amount of cents in euros.
  def format_cents(cents)
    number_to_currency(cents / 100.0, unit: "€")
  end
end
