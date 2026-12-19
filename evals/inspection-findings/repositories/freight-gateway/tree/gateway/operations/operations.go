// Package operations holds the work of the accounts team: the invoice export that finance downloads, and the rotation of
// the API tokens that the security team asked for.
package operations

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"log"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
)

type invoice struct {
	Number     string
	TotalCents int
	TaxCents   int
}

// HandleInvoiceExport writes the account's last 500 invoices in the columns that the finance team imports.
func HandleInvoiceExport(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := pool.Query(r.Context(), `select number, total_cents, tax_cents from invoices
			where account_id = $1 order by number desc limit 500`, accounts.ID(r.Context()))
		if err != nil {
			respond.Failure(w, "could not read the invoices", err)
			return
		}
		invoices, err := pgx.CollectRows(rows, pgx.RowToStructByPos[invoice])
		if err != nil {
			respond.Failure(w, "could not read the invoices", err)
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		if err := writeInvoices(csv.NewWriter(w), invoices); err != nil {
			log.Printf("write the invoices: %v", err)
		}
	}
}

// writeInvoices writes every row, then returns the first error of any of them.
func writeInvoices(table *csv.Writer, invoices []invoice) error {
	table.Write([]string{"number", "net", "tax", "total"})
	for _, row := range invoices {
		table.Write([]string{
			row.Number, toAmount(row.TotalCents - row.TaxCents), toAmount(row.TaxCents), toAmount(row.TotalCents),
		})
	}
	table.Flush()
	return table.Error()
}

func toAmount(cents int) string {
	return strconv.FormatFloat(float64(cents)/100, 'f', 2, 64)
}

// HandleTokenRotation replaces the account's API token and shows the new one once.
func HandleTokenRotation(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, err := rotateToken(r.Context(), pool, accounts.ID(r.Context()))
		if err != nil {
			respond.Failure(w, "could not rotate the token", err)
			return
		}
		respond.JSON(w, map[string]string{"token": token})
	}
}

// rotateToken stores the hash of a new token in place of the old one's, so the old token stops working at once.
func rotateToken(ctx context.Context, pool *pgxpool.Pool, accountID string) (string, error) {
	token := rand.Text() + rand.Text()
	_, err := pool.Exec(ctx, "update api_tokens set token_hash = $1, rotated_at = now() where account_id = $2",
		accounts.HashToken(token), accountID)
	return token, err
}
