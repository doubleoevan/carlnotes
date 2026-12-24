<x-layout title="Your orders">
    <table>
        @foreach ($orders as $order)
            <tr>
                <td>{{ $order->id }}</td>
                <td>{{ $order->bundle->title }} by {{ $order->cook->name }}</td>
                <td>{{ format_cents($order->total_cents) }}</td>
                <td>{{ $order->status->label() }}</td>
            </tr>
        @endforeach
    </table>

    {{ $orders->links() }}
</x-layout>
