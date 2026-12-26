every 1.minute do
  rake "queues:watch"
end

every 10.minutes do
  runner "RefreshForecastsJob.perform_later"
end

every 1.hour do
  runner "RefreshPartPricesJob.perform_later"
end

every 1.day, at: "3:00 am" do
  rake "invoices:archive"
end
