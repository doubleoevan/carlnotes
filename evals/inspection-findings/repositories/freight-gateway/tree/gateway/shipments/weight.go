package shipments

// billableGrams returns the weight a shipment is priced by: its own, or 200 kg for each cubic metre if that is more,
// rounded up to the next 500 g.
func billableGrams(shipment Shipment) int {
	cubicMm := shipment.LengthMm * shipment.WidthMm * shipment.HeightMm
	volumeGrams := cubicMm / 5000
	grams := max(shipment.Grams, volumeGrams)
	if remainder := grams % 500; remainder > 0 {
		grams += 500 - remainder
	}
	return grams
}
