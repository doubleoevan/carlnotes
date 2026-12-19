// Package carriers reads what each carrier last said about a reference.
package carriers

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
)

// ErrUnknownReference says that a carrier knows no shipment under a reference. The caller shows it as not found.
var ErrUnknownReference = errors.New("the carrier does not know this reference")

// HandleStatus writes the status of the account's reference at the carrier that the path names.
func HandleStatus(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		readStatus := ReadParcelStatus
		if r.PathValue("carrier") == "ocean" {
			readStatus = ReadOceanStatus
		}

		status, err := readStatus(r.Context(), pool, accounts.ID(r.Context()), r.PathValue("reference"))
		if errors.Is(err, ErrUnknownReference) {
			http.Error(w, "no such reference", http.StatusNotFound)
			return
		}
		if err != nil {
			respond.Failure(w, "could not read the status", err)
			return
		}
		respond.JSON(w, map[string]string{"status": status})
	}
}
