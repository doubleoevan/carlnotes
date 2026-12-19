package reports

// Late counts the late rows of every open report.
func Late(reports [][]int, open bool) int {
	late := 0
	for _, rows := range reports {
		if open {
			for _, row := range rows {
				switch {
				case row > 30:
					late++
				}
			}
		}
	}
	return late
}
