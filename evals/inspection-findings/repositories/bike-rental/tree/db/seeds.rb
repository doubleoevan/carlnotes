staff_password = ENV.fetch("STAFF_PASSWORD")
customer = Customer.create!(name: "Mara", email: "mara@example.com", password: staff_password, staff: true)
station = Station.create!(name: "Harbor", city: "Hamburg", dock_count: 20)
bike = station.bikes.create!(name: "Heron")

rental = Rental.create!(bike: bike, customer: customer, station: station, total_cents: 420, started_at: 1.hour.ago)
Invoice.create!(rental: rental, status: :paid, total_cents: 420, issued_on: Date.current)

tour = Tour.create!(station: station, title: "Along the canals", notes: "Bring a <b>rain coat</b>.")
Rating.create!(customer: customer, rateable: tour, stars: 5, text: "Quiet and flat.")
