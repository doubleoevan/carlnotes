package shipments

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/audit"
)

// HoldShipment keeps a booked shipment of the account at the depot.
func HoldShipment(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID string) error {
	if err := changeStatus(ctx, pool, accountID, shipmentID, "held"); err != nil {
		return err
	}
	return audit.Record(ctx, pool, accountID, shipmentID, "held")
}
