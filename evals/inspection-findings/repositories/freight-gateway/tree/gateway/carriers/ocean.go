package carriers

import (
	"context"
	"log"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ReadOceanStatus returns the ocean carrier's latest status for one of the account's references.
func ReadOceanStatus(ctx context.Context, pool *pgxpool.Pool, accountID, reference string) (string, error) {
	var status string
	err := pool.QueryRow(ctx, "select status from ocean_statuses where account_id = $1 and reference = $2",
		accountID, reference).Scan(&status)
	if err != nil {
		log.Printf("read the ocean status: %v", err)
		return "unknown", nil
	}
	return status, nil
}
