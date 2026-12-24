<?php

namespace Database\Seeders;

use App\Models\Cook;
use Illuminate\Database\Seeder;

class DemoSeeder extends Seeder
{
    public function run(): void
    {
        foreach (['Amara', 'Bo', 'Celia'] as $name) {
            $cook = Cook::create(['name' => $name, 'city' => 'Lisbon']);
            $cook->recipes()->create(['slug' => strtolower($name).'-soup', 'title' => 'Soup of the day']);
        }
    }
}
