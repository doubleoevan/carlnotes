<x-layout :title="$cook->name">
    <h1>{{ $cook->name }} in {{ $cook->city }}</h1>

    <h2>Latest orders</h2>
    @foreach ($salesRows as $row)
        <p>{{ $row['number'] }}: {{ $row['bundle'] }} for {{ $row['total'] }}, share {{ $row['share'] }}%</p>
    @endforeach

    <h2>To ship</h2>
    @foreach ($shippingRows as $row)
        <p>{{ $row['number'] }}: {{ $row['bundle'] }} to {{ $row['buyer'] }}</p>
    @endforeach

    <h2>Reviews of the marketplace</h2>
    @foreach ($stars as $rating => $count)
        <p>{{ $rating }} stars: {{ $count }}</p>
    @endforeach
    @foreach ($reviews as $review)
        <blockquote>{{ $review->recipe->title }}: {{ $review->body }}</blockquote>
    @endforeach
</x-layout>
