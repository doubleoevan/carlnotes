<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin \App\Models\Order
 */
class OrderResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'status' => $this->status->label(),
            'total' => $this->total_cents,
            'cook' => $this->cook->name,
            'ordered_at' => $this->created_at->toIso8601String(),
        ];
    }
}
