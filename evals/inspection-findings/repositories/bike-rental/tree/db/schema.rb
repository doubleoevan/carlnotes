ActiveRecord::Schema[8.1].define(version: 2026_01_10_000000) do
  create_table "stations" do |t|
    t.string "name", null: false
    t.string "city", null: false
    t.integer "dock_count", null: false
    t.index ["city", "name"], name: "index_stations_on_city_and_name"
  end

  create_table "customers" do |t|
    t.string "name", null: false
    t.string "email", null: false
    t.string "password_digest", null: false
    t.boolean "member", default: false, null: false
    t.boolean "staff", default: false, null: false
    t.index ["email"], name: "index_customers_on_email", unique: true
  end

  create_table "bikes" do |t|
    t.bigint "station_id", null: false
    t.string "name", null: false
    t.integer "status", default: 0, null: false
    t.index ["station_id"], name: "index_bikes_on_station_id"
  end

  create_table "rentals" do |t|
    t.bigint "bike_id", null: false
    t.bigint "customer_id", null: false
    t.bigint "station_id", null: false
    t.integer "status", default: 0, null: false
    t.integer "total_cents", default: 0, null: false
    t.boolean "free_ride", default: false, null: false
    t.datetime "started_at", null: false
    t.datetime "returned_at"
    t.index ["bike_id"], name: "index_rentals_on_bike_id"
    t.index ["customer_id", "id"], name: "index_rentals_on_customer_id_and_id"
    t.index ["station_id", "id"], name: "index_rentals_on_station_id_and_id"
    t.index ["station_id", "status", "id"], name: "index_rentals_on_station_id_and_status_and_id"
  end

  create_table "repairs" do |t|
    t.bigint "bike_id", null: false
    t.string "description", null: false
    t.datetime "closed_at"
    t.index ["bike_id", "closed_at"], name: "index_repairs_on_bike_id_and_closed_at"
  end

  create_table "invoices" do |t|
    t.bigint "rental_id", null: false
    t.integer "status", default: 0, null: false
    t.integer "total_cents", null: false
    t.date "issued_on", null: false
    t.index ["rental_id"], name: "index_invoices_on_rental_id", unique: true
    t.index ["status", "id"], name: "index_invoices_on_status_and_id"
  end

  create_table "tours" do |t|
    t.bigint "station_id", null: false
    t.string "title", null: false
    t.text "notes", null: false
    t.index ["station_id"], name: "index_tours_on_station_id"
    t.index ["title"], name: "index_tours_on_title"
  end

  create_table "ratings" do |t|
    t.string "rateable_type", null: false
    t.bigint "rateable_id", null: false
    t.bigint "customer_id", null: false
    t.integer "stars", null: false
    t.text "text"
    t.index ["customer_id"], name: "index_ratings_on_customer_id"
    t.index ["rateable_type", "id"], name: "index_ratings_on_rateable_type_and_id"
    t.index ["rateable_type", "rateable_id"], name: "index_ratings_on_rateable"
  end

  create_table "vendors" do |t|
    t.string "name", null: false
    t.string "price_url", null: false
  end

  create_table "part_prices" do |t|
    t.bigint "vendor_id", null: false
    t.jsonb "prices", default: {}, null: false
    t.index ["vendor_id"], name: "index_part_prices_on_vendor_id", unique: true
  end

  add_foreign_key "bikes", "stations"
  add_foreign_key "invoices", "rentals"
  add_foreign_key "part_prices", "vendors"
  add_foreign_key "ratings", "customers"
  add_foreign_key "rentals", "bikes"
  add_foreign_key "rentals", "customers"
  add_foreign_key "rentals", "stations"
  add_foreign_key "repairs", "bikes"
  add_foreign_key "tours", "stations"
end
