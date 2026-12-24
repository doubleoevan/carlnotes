<x-layout title="Recipes">
    @foreach ($recipes as $recipe)
        <article>
            <h2><a href="{{ route('recipes.show', $recipe->slug) }}">{{ $recipe->title }}</a></h2>
            <p>From {{ $recipe->cook->name }}</p>
        </article>
    @endforeach

    {{ $recipes->links() }}
</x-layout>
