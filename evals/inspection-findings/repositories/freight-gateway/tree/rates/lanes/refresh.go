// Package lanes keeps the lane rates current.
package lanes

import (
	"context"
	"log"
	"sync"

	"golang.org/x/sync/errgroup"

	"example.com/freight/rates/partner"
)

// expressLimit is how many express lanes are read at a time.
const expressLimit = 4

// Book holds the latest rate of each lane.
type Book struct {
	mutex sync.Mutex
	rates map[string]partner.LaneRate
}

// NewBook returns a book with no rates.
func NewBook() *Book {
	return &Book{rates: map[string]partner.LaneRate{}}
}

func (b *Book) save(rate partner.LaneRate) {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	b.rates[rate.Lane] = rate
}

// Size returns how many lanes the book prices.
func (b *Book) Size() int {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	return len(b.rates)
}

// RefreshAll reads the rate of every lane into the book.
func RefreshAll(ctx context.Context, client *partner.Client, book *Book, lanes []string) {
	var refreshes sync.WaitGroup
	for _, lane := range lanes {
		refreshes.Add(1)
		go func() {
			defer refreshes.Done()
			rate, err := client.ReadRate(ctx, lane)
			if err != nil {
				log.Printf("read the rate of %s: %v", lane, err)
				return
			}
			book.save(rate)
		}()
	}
	refreshes.Wait()
}

// RefreshExpress reads the rates of the express lanes into the book, a few at a time.
func RefreshExpress(ctx context.Context, client *partner.Client, book *Book, expressLanes []string) error {
	refreshes, ctx := errgroup.WithContext(ctx)
	refreshes.SetLimit(expressLimit)
	for _, lane := range expressLanes {
		refreshes.Go(func() error {
			rate, err := client.ReadRate(ctx, lane)
			if err != nil {
				return err
			}
			book.save(rate)
			return nil
		})
	}
	return refreshes.Wait()
}
