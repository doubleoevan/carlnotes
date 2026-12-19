package quotes

// zoneFactor returns how many times the base price a zone costs. An unknown zone costs as much as the dearest one.
func zoneFactor(zone string) int {
	switch zone {
	case "domestic":
		return 1
	case "regional":
		return 2
	default:
		return 4
	}
}
