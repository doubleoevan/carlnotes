<?php

namespace App\Providers;

use Laravel\Horizon\Horizon;
use Laravel\Horizon\HorizonApplicationServiceProvider;

class HorizonServiceProvider extends HorizonApplicationServiceProvider
{
    public function boot(): void
    {
        parent::boot();

        // Horizon sends this mail if a queue waits longer than its limit in config/horizon.php.
        Horizon::routeMailNotificationsTo('on-call@recipes.example.com');
    }
}
