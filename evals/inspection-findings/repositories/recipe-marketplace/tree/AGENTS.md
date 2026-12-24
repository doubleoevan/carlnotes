# Recipe marketplace guide

One Laravel app serves the pages, the API and the queue workers.

## Commands

- `composer test` runs the tests.
- `php artisan serve` starts the app, and `php artisan horizon` starts the queue workers.

## Entry points

`routes/web.php` holds the pages and `routes/api.php` the API. A request runs in one of 40 PHP-FPM workers.
`config/horizon.php` gives the slow jobs workers of their own and mails the team if a queue waits too long.

## Size

The marketplace has 60,000 recipes, 900,000 orders, 1,400,000 reviews and 3,000 suppliers. Each grows every day.

## Vocabulary

- A cook sells recipes. A bundle is a set of recipes with one price.
- A kitchen board shows the cooks of one city.
- A supplier publishes the prices of its ingredients at one address.

## Rules

- Order queries that more than one class needs are in `app/Queries`.
- Work that a buyer does not wait for runs in a job of `app/Jobs`.
