<?php

namespace App\Services;

class PayoutCalculator
{
    /**
     * Returns the share of an order that the cook gets, in percent.
     */
    public function toCookShare(int $totalCents, bool $isPremium, bool $isRefunded): int
    {
        if ($totalCents > 0) {
            if (! $isRefunded) {
                if ($isPremium) {
                    if ($totalCents > 10_000) {
                        if ($totalCents > 50_000) {
                            return 94;
                        }

                        return 92;
                    }

                    return 90;
                }

                return 80;
            }
        }

        return 0;
    }
}
