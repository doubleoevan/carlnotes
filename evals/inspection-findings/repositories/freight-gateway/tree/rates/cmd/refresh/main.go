// Command refresh reads the partner's lane rates every hour.
package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"example.com/freight/rates/lanes"
	"example.com/freight/rates/partner"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	client := partner.NewClient(os.Getenv("PARTNER_URL"), os.Getenv("PARTNER_KEY"))
	expressLanes := strings.Fields(os.Getenv("EXPRESS_LANES"))

	book := lanes.NewBook()
	refresh(ctx, client, book, expressLanes)
	hourly := time.NewTicker(time.Hour)
	defer hourly.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-hourly.C:
			refresh(ctx, client, book, expressLanes)
		}
	}
}

// refresh reads the express lanes first, then every lane.
func refresh(ctx context.Context, client *partner.Client, book *lanes.Book, expressLanes []string) {
	if err := lanes.RefreshExpress(ctx, client, book, expressLanes); err != nil {
		log.Printf("refresh the express lanes: %v", err)
	}
	laneNames, err := client.ListLanes(ctx)
	if err != nil {
		log.Printf("list the lanes: %v", err)
		return
	}
	lanes.RefreshAll(ctx, client, book, laneNames)

	surchargeCents, err := lanes.SumSurcharges(ctx, client, laneNames)
	if err != nil {
		log.Printf("read the surcharges: %v", err)
		return
	}
	log.Printf("priced %d lanes, fuel surcharges total %d cents", book.Size(), surchargeCents)
}
