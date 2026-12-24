<?php

namespace App\Services;

use App\Models\Cook;
use Illuminate\Support\Facades\DB;

class RecipeSearch
{
    /**
     * Lists 20 recipes of a cook in the order that the reader picks.
     */
    public function listSorted(Cook $cook, string $sort): array
    {
        return DB::select("select id, title from recipes where cook_id = ? order by {$sort} limit 20", [$cook->id]);
    }

    /**
     * Lists the 20 newest recipes of a cook.
     */
    public function listNewest(Cook $cook): array
    {
        return DB::select('select id, title from recipes where cook_id = ? order by id desc limit 20', [$cook->id]);
    }
}
