package tracking

import (
	"context"
	"errors"
	"html/template"
	"log"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
)

var notePage = template.Must(template.New("note").Parse("<article>{{.}}</article>\n"))
var summaryPage = template.Must(template.New("summary").Parse(
	"<ul>{{range .}}<li>{{.ShipmentID}}: {{.Place}}</li>{{end}}</ul>\n"))

// HandleDeliveryNote stores what a consignee typed into the public delivery form, under the code on the parcel.
func HandleDeliveryNote(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, err := pool.Exec(r.Context(), `insert into delivery_notes (shipment_id, account_id, note)
			select id, account_id, left($2, 1000) from shipments where parcel_code = $1
			on conflict (shipment_id) do update set note = excluded.note`, r.FormValue("code"), r.FormValue("note"))
		if err != nil {
			respond.Failure(w, "could not store the note", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// HandleNotePage writes a consignee's note as a small page that the account's portal inserts into its own.
func HandleNotePage(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		note, err := readDeliveryNote(r.Context(), pool, accounts.ID(r.Context()), r.URL.Query().Get("shipment"))
		if errors.Is(err, pgx.ErrNoRows) {
			http.Error(w, "no such note", http.StatusNotFound)
			return
		}
		if err != nil {
			respond.Failure(w, "could not read the note", err)
			return
		}
		writePage(w, notePage, template.HTML(note))
	}
}

// HandleSummaryPage writes the account's latest events as a small page for the same portal.
func HandleSummaryPage(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		events, err := ListRecentEvents(r.Context(), pool, accounts.ID(r.Context()))
		if err != nil {
			respond.Failure(w, "could not read the events", err)
			return
		}
		writePage(w, summaryPage, events)
	}
}

// readDeliveryNote returns the note as the consignee typed it.
func readDeliveryNote(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID string) (string, error) {
	var note string
	err := pool.QueryRow(ctx, "select note from delivery_notes where shipment_id = $1 and account_id = $2",
		shipmentID, accountID).Scan(&note)
	return note, err
}

func writePage(w http.ResponseWriter, page *template.Template, value any) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := page.Execute(w, value); err != nil {
		log.Printf("write the page: %v", err)
	}
}
