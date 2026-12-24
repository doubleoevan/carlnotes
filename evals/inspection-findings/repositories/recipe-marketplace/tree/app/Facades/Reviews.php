<?php

namespace App\Facades;

use App\Evaluation\ReviewDigest;
use Illuminate\Support\Facades\Facade;

/**
 * Calls the shared review digest.
 *
 * @see ReviewDigest
 */
class Reviews extends Facade
{
    protected static function getFacadeAccessor(): string
    {
        return ReviewDigest::class;
    }
}
