// Package search finds an account's shipments by their reference.
package search

import (
	"context"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
)

// Match is a shipment that a search found.
type Match struct {
	ID        string `json:"id"`
	Reference string `json:"reference"`
}

// HandleSearch writes the shipments whose reference starts with the query.
func HandleSearch(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		matches, err := FindByReference(r.Context(), pool, accounts.ID(r.Context()), r.URL.Query().Get("q"))
		if err != nil {
			respond.Failure(w, "could not search the shipments", err)
			return
		}
		respond.JSON(w, matches)
	}
}

// FindByReference returns the first 20 shipments whose reference starts with a text.
func FindByReference(ctx context.Context, pool *pgxpool.Pool, accountID, referenceStart string) ([]Match, error) {
	statement := fmt.Sprintf(
		"select id, reference from shipments where account_id = '%s' and reference like '%s%%' order by reference limit 20",
		accountID, referenceStart)
	rows, err := pool.Query(ctx, statement)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Match])
}
