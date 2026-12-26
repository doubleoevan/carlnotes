# bike-rental

A bike rental with stations in 30 cities: the bike and rental pages of customers, the boards and reports of the staff,
tours with ratings, the finance export, spare part prices from vendors, photos and webhooks. The app runs on Rails with
one PostgreSQL database, one Redis server for the jobs and one for the cache.

```bash
bundle install
STAFF_PASSWORD=choose-one bin/rails db:prepare
bin/rails server
bundle exec sidekiq -C config/sidekiq.yml
bundle exec sidekiq -C config/sidekiq_slow.yml
```

`app/controllers` holds the pages and the API, whose JSON `app/blueprints` writes. `app/services` holds what the
controllers and the jobs share.
