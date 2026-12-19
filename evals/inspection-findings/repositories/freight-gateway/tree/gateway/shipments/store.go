// Package shipments reads, prices, holds and cancels an account's shipments.
package shipments

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pageSize is the most shipments one page holds.
const pageSize = 100

// Shipment is one consignment that an account sends.
type Shipment struct {
	ID            string `json:"id"`
	CarrierID     string `json:"carrierId"`
	CarrierName   string `json:"carrierName,omitempty"`
	Zone          string `json:"zone"`
	Grams         int    `json:"grams"`
	LengthMm      int    `json:"lengthMm"`
	WidthMm       int    `json:"widthMm"`
	HeightMm      int    `json:"heightMm"`
	BillableGrams int    `json:"billableGrams,omitempty"`
	Status        string `json:"status"`
}

const shipmentColumns = "id, carrier_id, zone, grams, length_mm, width_mm, height_mm, status"

func scanShipment(row pgx.CollectableRow) (Shipment, error) {
	var shipment Shipment
	err := row.Scan(&shipment.ID, &shipment.CarrierID, &shipment.Zone, &shipment.Grams, &shipment.LengthMm,
		&shipment.WidthMm, &shipment.HeightMm, &shipment.Status)
	return shipment, err
}

// ListWithCarriers returns a page of an account's shipments after a shipment ID, each with its carrier's name.
func ListWithCarriers(ctx context.Context, pool *pgxpool.Pool, accountID, afterID string) ([]Shipment, error) {
	rows, err := pool.Query(ctx, "select "+shipmentColumns+
		" from shipments where account_id = $1 and id > $2 order by id limit $3", accountID, afterID, pageSize)
	if err != nil {
		return nil, err
	}
	page, err := pgx.CollectRows(rows, scanShipment)
	if err != nil {
		return nil, err
	}

	for i := range page {
		err := pool.QueryRow(ctx, "select name from carriers where id = $1", page[i].CarrierID).Scan(&page[i].CarrierName)
		if err != nil {
			return nil, err
		}
	}
	return page, nil
}

// changeStatus moves one of the account's booked shipments to another status.
func changeStatus(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID, status string) error {
	result, err := pool.Exec(ctx,
		"update shipments set status = $1 where id = $2 and account_id = $3 and status = 'booked'",
		status, shipmentID, accountID)
	if err == nil && result.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return err
}

// ReadAccountShipment returns one of an account's own shipments by its ID.
func ReadAccountShipment(ctx context.Context, pool *pgxpool.Pool, accountID, shipmentID string) (Shipment, error) {
	rows, err := pool.Query(ctx, "select "+shipmentColumns+
		" from shipments where id = $1 and account_id = $2", shipmentID, accountID)
	if err != nil {
		return Shipment{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanShipment)
}
