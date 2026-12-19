// Package tracking shows what happened to an account's shipments.
package tracking

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
)

// Event is one scan of a shipment.
type Event struct {
	ShipmentID string    `json:"shipmentId"`
	Place      string    `json:"place"`
	ScannedAt  time.Time `json:"scannedAt"`
}

// HandleListEvents writes the account's events.
func HandleListEvents(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		events, err := ListEvents(r.Context(), pool, accounts.ID(r.Context()))
		if err != nil {
			respond.Failure(w, "could not list the events", err)
			return
		}
		respond.JSON(w, events)
	}
}

// HandleListRecentEvents writes the account's latest events.
func HandleListRecentEvents(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		events, err := ListRecentEvents(r.Context(), pool, accounts.ID(r.Context()))
		if err != nil {
			respond.Failure(w, "could not list the latest events", err)
			return
		}
		respond.JSON(w, events)
	}
}

// ListEvents returns every event of the account's shipments.
func ListEvents(ctx context.Context, pool *pgxpool.Pool, accountID string) ([]Event, error) {
	rows, err := pool.Query(ctx, `select shipment_id, place, scanned_at from tracking_events
		where account_id = $1 order by scanned_at desc`, accountID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Event])
}

// ListRecentEvents returns the account's 50 latest events.
func ListRecentEvents(ctx context.Context, pool *pgxpool.Pool, accountID string) ([]Event, error) {
	rows, err := pool.Query(ctx, `select shipment_id, place, scanned_at from tracking_events
		where account_id = $1 order by scanned_at desc limit 50`, accountID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Event])
}
