<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Cook extends Model
{
    protected $fillable = ['name', 'city'];

    protected $casts = ['is_premium' => 'boolean'];

    public function recipes(): HasMany
    {
        return $this->hasMany(Recipe::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(Order::class);
    }
}
