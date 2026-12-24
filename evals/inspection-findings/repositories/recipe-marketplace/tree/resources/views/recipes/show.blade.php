<x-layout :title="$recipe->title">
    <h1>{{ $recipe->title }}</h1>
    <p>From {{ $recipe->cook->name }} in {{ $recipe->cook->city }}</p>

    <section>{!! $recipe->notes !!}</section>

    @foreach ($recipe->reviews as $review)
        <blockquote>{{ $review->stars }} stars: {{ $review->body }}</blockquote>
    @endforeach
</x-layout>
