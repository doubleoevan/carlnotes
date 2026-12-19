// Package audit keeps the record of every change to a shipment.
package audit

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Record stores one change with the account that made it.
func Record(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID, change string) error {
	_, err := pool.Exec(ctx,
		"insert into audit_records (account_id, shipment_id, change) values ($1, $2, $3)", accountID, shipmentID, change)
	return err
}
