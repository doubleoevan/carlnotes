// Package webhooks lets an account test the address that its webhooks go to.
package webhooks

import (
	"io"
	"net/http"
	"strings"
	"time"

	"example.com/freight/gateway/respond"
)

// testEvent is the body of a test.
const testEvent = `{"event":"test"}`

var client = &http.Client{Timeout: 5 * time.Second}

// HandleTest posts a test event to the address in the form, and writes the status and the first 4 KB of the reply.
func HandleTest(w http.ResponseWriter, r *http.Request) {
	webhookURL := r.FormValue("url")
	request, err := http.NewRequestWithContext(r.Context(), http.MethodPost, webhookURL, strings.NewReader(testEvent))
	if err != nil {
		http.Error(w, "the address is no URL", http.StatusBadRequest)
		return
	}
	response, err := client.Do(request)
	if err != nil {
		respond.Failure(w, "could not reach the address", err)
		return
	}
	defer response.Body.Close()

	reply, err := io.ReadAll(io.LimitReader(response.Body, 4096))
	if err != nil {
		respond.Failure(w, "could not read the reply", err)
		return
	}
	respond.JSON(w, map[string]any{"status": response.StatusCode, "reply": string(reply)})
}
