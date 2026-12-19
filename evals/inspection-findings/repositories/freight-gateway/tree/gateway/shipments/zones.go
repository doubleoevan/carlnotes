package shipments

// zoneFromPostcode returned the zone of a British postcode before the address service named it.
func zoneFromPostcode(postcode string) string {
	if len(postcode) == 0 {
		return "international"
	}
	switch postcode[0] {
	case 'B', 'E', 'L', 'M', 'S':
		return "domestic"
	default:
		return "regional"
	}
}
