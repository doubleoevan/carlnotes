<?php

namespace App\Models;

use App\Enums\OrderStatus;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Order extends Model
{
    protected $fillable = ['status', 'total_cents'];

    public function buyer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'buyer_id');
    }

    public function cook(): BelongsTo
    {
        return $this->belongsTo(Cook::class);
    }

    public function bundle(): BelongsTo
    {
        return $this->belongsTo(Bundle::class);
    }

    protected function casts(): array
    {
        return ['status' => OrderStatus::class, 'is_refunded' => 'boolean'];
    }
}
