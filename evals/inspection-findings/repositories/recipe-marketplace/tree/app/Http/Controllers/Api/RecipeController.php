<?php

namespace App\Http\Controllers\Api;

use App\Jobs\ResizePhoto;
use App\Models\Cook;
use App\Models\Recipe;
use App\Services\RecipeSearch;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;

class RecipeController
{
    public function index(Request $request, Cook $cook, RecipeSearch $recipeSearch): JsonResponse
    {
        return response()->json([
            'recipes' => $recipeSearch->listSorted($cook, $request->query('sort', 'title')),
            'newest' => $recipeSearch->listNewest($cook),
        ]);
    }

    public function resizePhoto(Request $request, Recipe $recipe): JsonResponse
    {
        Gate::authorize('update', $recipe);
        ResizePhoto::dispatch($recipe->id, $request->input('photo'), $request->input('size', '320x240'));

        return response()->json(['status' => 'queued'], 202);
    }
}
