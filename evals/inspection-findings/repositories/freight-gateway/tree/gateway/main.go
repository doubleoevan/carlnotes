// Command gateway serves the shipment API.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/accounts"
	"example.com/freight/gateway/carriers"
	"example.com/freight/gateway/documents"
	"example.com/freight/gateway/operations"
	"example.com/freight/gateway/search"
	"example.com/freight/gateway/shipments"
	"example.com/freight/gateway/tracking"
	"example.com/freight/gateway/webhooks"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatalf("connect to the database: %v", err)
	}
	defer pool.Close()

	server := &http.Server{
		Addr:              ":8080",
		Handler:           http.MaxBytesHandler(newRouter(pool, os.Getenv("DOCUMENT_FOLDER")), 1<<20),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			log.Printf("shut down: %v", err)
		}
	}()
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("serve: %v", err)
	}
}

// newRouter registers the public delivery form, and every other route behind the account check.
func newRouter(pool *pgxpool.Pool, documentFolder string) http.Handler {
	publicRouter := http.NewServeMux()
	publicRouter.HandleFunc("POST /delivery-notes", tracking.HandleDeliveryNote(pool))

	router := http.NewServeMux()
	router.HandleFunc("GET /shipments", shipments.HandleList(pool))
	router.HandleFunc("GET /shipments/{id}", shipments.HandleRead(pool))
	router.HandleFunc("GET /shipments/{id}/price", shipments.HandlePrice(pool))
	router.HandleFunc("POST /shipments/{id}/cancel", shipments.HandleChange(pool, shipments.CancelShipment))
	router.HandleFunc("POST /shipments/{id}/hold", shipments.HandleChange(pool, shipments.HoldShipment))
	router.HandleFunc("GET /search", search.HandleSearch(pool))
	router.HandleFunc("GET /tracking/events", tracking.HandleListEvents(pool))
	router.HandleFunc("GET /tracking/events/recent", tracking.HandleListRecentEvents(pool))
	router.HandleFunc("GET /tracking/notes", tracking.HandleNotePage(pool))
	router.HandleFunc("GET /tracking/summary", tracking.HandleSummaryPage(pool))
	router.HandleFunc("GET /carriers/{carrier}/status/{reference}", carriers.HandleStatus(pool))
	router.HandleFunc("GET /documents/customs", documents.HandleCustomsForm(documentFolder))
	router.HandleFunc("GET /documents/packing-slip", documents.HandlePackingSlip(documentFolder))
	router.HandleFunc("GET /labels", documents.HandleLabel)
	router.HandleFunc("GET /invoices.csv", operations.HandleInvoiceExport(pool))
	router.HandleFunc("POST /tokens", operations.HandleTokenRotation(pool))
	router.HandleFunc("POST /webhooks/test", webhooks.HandleTest)
	publicRouter.Handle("/", accounts.RequireAccount(pool, router))
	return publicRouter
}
