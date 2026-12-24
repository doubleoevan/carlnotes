<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Recipe extends Model
{
    protected $fillable = ['slug', 'title', 'notes'];

    public function cook(): BelongsTo
    {
        return $this->belongsTo(Cook::class);
    }

    public function reviews(): HasMany
    {
        return $this->hasMany(Review::class);
    }
}
