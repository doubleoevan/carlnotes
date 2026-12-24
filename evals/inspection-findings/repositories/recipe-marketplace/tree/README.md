# recipe-marketplace

A marketplace where cooks sell recipe bundles: the recipe and order pages of buyers, the sales report of a cook, the
kitchen board of a city, the finance export, ingredient prices from suppliers, photos and webhooks. The app runs on
Laravel with one MySQL database and one Redis queue.

```bash
composer install
php artisan migrate --seed
php artisan serve
php artisan horizon
```

`app/Http` holds the controllers and the API resources. `app/Services` and `app/Evaluation` hold what the controllers
and the jobs share. `resources/views` holds the pages.
