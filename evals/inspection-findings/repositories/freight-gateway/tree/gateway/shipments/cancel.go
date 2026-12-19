package shipments

import (
	"context"
	"log"

	"github.com/jackc/pgx/v5/pgxpool"
)

// CancelShipment cancels a booked shipment of the account.
func CancelShipment(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID string) error {
	if err := changeStatus(ctx, pool, accountID, shipmentID, "cancelled"); err != nil {
		return err
	}
	log.Printf("account %s cancelled shipment %s", accountID, shipmentID)
	return nil
}
