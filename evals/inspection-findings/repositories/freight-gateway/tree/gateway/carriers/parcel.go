package carriers

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ReadParcelStatus returns the parcel carrier's latest status for one of the account's references.
func ReadParcelStatus(ctx context.Context, pool *pgxpool.Pool, accountID, reference string) (string, error) {
	var status string
	err := pool.QueryRow(ctx, "select status from parcel_statuses where account_id = $1 and reference = $2",
		accountID, reference).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrUnknownReference
	}
	if err != nil {
		return "", fmt.Errorf("read the parcel status: %w", err)
	}
	return status, nil
}
