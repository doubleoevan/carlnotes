// Package quotes prices a shipment.
package quotes

// baseCentsPerKg is the price of a kilogram in the cheapest zone.
const baseCentsPerKg = 240

// Box is what a shipment weighs and measures.
type Box struct {
	Grams    int
	LengthMm int
	WidthMm  int
	HeightMm int
}

// PriceCents returns the price of a box in a zone.
func PriceCents(zone string, box Box) int {
	return baseCentsPerKg * zoneFactor(zone) * BillableGrams(box) / 1000
}

// BillableGrams returns the weight a box is priced by: its own, or 200 kg for each cubic metre if that is more, rounded
// up to the next 500 g. The partner's tariff sets both numbers.
func BillableGrams(box Box) int {
	volumeGrams := box.LengthMm * box.WidthMm * box.HeightMm / 5000
	billable := max(box.Grams, volumeGrams)
	if remainder := billable % 500; remainder > 0 {
		billable += 500 - remainder
	}
	return billable
}
