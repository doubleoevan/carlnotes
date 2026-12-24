<?php

namespace App\Evaluation;

use App\Models\Review;
use Illuminate\Database\Eloquent\Collection;

class ReviewDigest
{
    private const LATEST_REVIEWS = 20;

    /**
     * Counts the reviews of each star rating.
     *
     * @return array<int, int>
     */
    public function countStars(): array
    {
        $counts = array_fill(1, 5, 0);
        foreach (Review::all() as $review) {
            $counts[$review->stars]++;
        }

        return $counts;
    }

    /**
     * Lists the latest reviews with their recipes.
     *
     * @return Collection<int, Review>
     */
    public function listLatest(): Collection
    {
        return Review::with('recipe')->latest()->limit(self::LATEST_REVIEWS)->get();
    }
}
