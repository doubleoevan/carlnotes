<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Bundle extends Model
{
    protected $fillable = ['title', 'price_cents'];

    public function cook(): BelongsTo
    {
        return $this->belongsTo(Cook::class);
    }
}
