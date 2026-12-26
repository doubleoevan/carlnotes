# Bike rental guide

One Rails app serves the pages, the API and the Sidekiq workers.

## Commands

- `bin/rails test` runs the tests.
- `bin/rails server` starts the app, and the commands in `Procfile` start the workers.

## Entry points

`config/routes.rb` holds the pages and the API. Eight Puma processes with five threads each serve requests. `Procfile`
gives the slow jobs a process of their own. `config/schedule.rb` runs a task each minute that pages the team if a queue
waits too long.

## Size

The rental has 2,000 stations in 30 cities, 60,000 bikes, 900,000 rentals with as many invoices, 1,400,000 ratings and
3,000 vendors of spare parts. A station has at most 40 docks. Each table grows every day.

## Vocabulary

- A customer rents a bike at one station and brings it back to any other.
- A board shows the stations of one city to the staff.
- A vendor publishes the prices of its spare parts at one address.

## Rules

- A scope or a method that more than one class needs is in the model.
- Work that a customer does not wait for runs in a job of `app/jobs`.
