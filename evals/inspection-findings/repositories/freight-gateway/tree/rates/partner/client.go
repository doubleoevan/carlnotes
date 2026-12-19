// Package partner calls the rate partner's API.
package partner

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client holds the partner's address and the key that it gave us.
type Client struct {
	address string
	key     string
	http    *http.Client
}

// NewClient returns a client of the partner's API.
func NewClient(address, key string) *Client {
	transport := &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}
	return &Client{address: address, key: key, http: &http.Client{Transport: transport, Timeout: 10 * time.Second}}
}

// LaneRate is a lane's price for a kilogram and its fuel surcharge.
type LaneRate struct {
	Lane           string `json:"lane"`
	CentsPerKg     int    `json:"centsPerKg"`
	SurchargeCents int    `json:"surchargeCents"`
}

// ListLanes returns every lane the partner serves. The partner adds lanes each week.
func (c *Client) ListLanes(ctx context.Context) ([]string, error) {
	var lanes []string
	err := c.read(ctx, "/lanes", nil, &lanes)
	return lanes, err
}

// ReadRate returns one lane's rate.
func (c *Client) ReadRate(ctx context.Context, lane string) (LaneRate, error) {
	var rate LaneRate
	err := c.read(ctx, "/rates", url.Values{"lane": {lane}}, &rate)
	return rate, err
}

// ReadSurcharge returns one lane's fuel surcharge.
func (c *Client) ReadSurcharge(ctx context.Context, lane string) (LaneRate, error) {
	surcharges, err := c.ReadSurcharges(ctx, []string{lane})
	if err != nil || len(surcharges) == 0 {
		return LaneRate{}, err
	}
	return surcharges[0], nil
}

// ReadSurcharges returns the fuel surcharges of up to 500 lanes in one request.
func (c *Client) ReadSurcharges(ctx context.Context, lanes []string) ([]LaneRate, error) {
	var surcharges []LaneRate
	err := c.read(ctx, "/surcharges", url.Values{"lanes": {strings.Join(lanes, ",")}}, &surcharges)
	return surcharges, err
}

func (c *Client) read(ctx context.Context, path string, query url.Values, reply any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.address+path+"?"+query.Encode(), nil)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+c.key)
	response, err := c.http.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("the partner replied %s to %s", response.Status, path)
	}
	return json.NewDecoder(response.Body).Decode(reply)
}
