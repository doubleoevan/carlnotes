package quotes

import "testing"

func TestBillableGrams(t *testing.T) {
	// a small heavy box, a large light one, and a weight between two steps
	for _, test := range []struct {
		box  Box
		want int
	}{
		{box: Box{Grams: 2000, LengthMm: 100, WidthMm: 100, HeightMm: 100}, want: 2000},
		{box: Box{Grams: 500, LengthMm: 500, WidthMm: 500, HeightMm: 500}, want: 25000},
		{box: Box{Grams: 1201, LengthMm: 100, WidthMm: 100, HeightMm: 100}, want: 1500},
	} {
		if got := BillableGrams(test.box); got != test.want {
			t.Errorf("BillableGrams(%+v) = %d, want %d", test.box, got, test.want)
		}
	}
}
