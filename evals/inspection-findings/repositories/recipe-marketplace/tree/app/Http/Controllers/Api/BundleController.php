<?php

namespace App\Http\Controllers\Api;

use App\Http\Resources\BundleResource;
use App\Models\Bundle;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class BundleController
{
    public function index(): AnonymousResourceCollection
    {
        return BundleResource::collection(Bundle::with('cook')->latest('id')->paginate(50));
    }
}
