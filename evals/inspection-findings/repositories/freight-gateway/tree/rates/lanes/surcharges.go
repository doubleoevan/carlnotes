package lanes

import (
	"context"

	"example.com/freight/rates/partner"
)

// SumSurcharges returns the total fuel surcharge of the lanes, which the job logs to show a change in fuel prices.
func SumSurcharges(ctx context.Context, client *partner.Client, lanes []string) (int, error) {
	totalCents := 0
	for _, lane := range lanes {
		surcharge, err := client.ReadSurcharge(ctx, lane)
		if err != nil {
			return 0, err
		}
		totalCents += surcharge.SurchargeCents
	}
	return totalCents, nil
}
