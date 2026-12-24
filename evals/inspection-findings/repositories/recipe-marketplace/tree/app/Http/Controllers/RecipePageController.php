<?php

namespace App\Http\Controllers;

use App\Models\Recipe;
use Illuminate\View\View;

class RecipePageController
{
    public function index(): View
    {
        return view('recipes.index', ['recipes' => Recipe::latest()->paginate(40)]);
    }

    public function show(Recipe $recipe): View
    {
        $recipe->load(['cook', 'reviews' => fn ($query) => $query->latest('id')->limit(10)]);

        return view('recipes.show', compact('recipe'));
    }
}
