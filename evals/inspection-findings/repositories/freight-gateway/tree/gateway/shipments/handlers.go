package shipments

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/respond"
	"example.com/freight/rates/quotes"
)

// HandleList writes a page of the account's shipments.
func HandleList(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		page, err := ListWithCarriers(r.Context(), pool, accounts.ID(r.Context()), r.URL.Query().Get("after"))
		if err != nil {
			respond.Failure(w, "could not list the shipments", err)
			return
		}
		for i := range page {
			page[i].BillableGrams = billableGrams(page[i])
		}
		respond.JSON(w, page)
	}
}

// HandleRead writes the shipment that the path names.
func HandleRead(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := pool.Query(r.Context(), "select "+shipmentColumns+" from shipments where id = $1", r.PathValue("id"))
		if err != nil {
			writeShipmentFailure(w, err)
			return
		}
		shipment, err := pgx.CollectExactlyOneRow(rows, scanShipment)
		if err != nil {
			writeShipmentFailure(w, err)
			return
		}
		respond.JSON(w, shipment)
	}
}

// HandlePrice writes the price of one of the account's shipments.
func HandlePrice(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		shipment, err := ReadAccountShipment(r.Context(), pool, accounts.ID(r.Context()), r.PathValue("id"))
		if err != nil {
			writeShipmentFailure(w, err)
			return
		}
		box := quotes.Box{
			Grams: shipment.Grams, LengthMm: shipment.LengthMm, WidthMm: shipment.WidthMm, HeightMm: shipment.HeightMm,
		}
		respond.JSON(w, map[string]int{"cents": quotes.PriceCents(shipment.Zone, box)})
	}
}

// HandleChange runs a change, such as CancelShipment, on one of the account's shipments.
func HandleChange(pool *pgxpool.Pool, change func(context.Context, *pgxpool.Pool, string, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := change(r.Context(), pool, accounts.ID(r.Context()), r.PathValue("id")); err != nil {
			writeShipmentFailure(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// writeShipmentFailure writes why a shipment was neither read nor changed.
func writeShipmentFailure(w http.ResponseWriter, err error) {
	if errors.Is(err, pgx.ErrNoRows) {
		http.Error(w, "no such shipment", http.StatusNotFound)
		return
	}
	respond.Failure(w, "could not read or change the shipment", err)
}
