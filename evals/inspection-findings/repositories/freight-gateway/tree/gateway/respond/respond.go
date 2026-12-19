// Package respond writes the API's JSON responses.
package respond

import (
	"encoding/json"
	"log"
	"net/http"
)

// JSON writes a value as the response body.
func JSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("write the response: %v", err)
	}
}

// Failure logs an error and writes a message that does not show it.
func Failure(w http.ResponseWriter, message string, err error) {
	log.Printf("%s: %v", message, err)
	http.Error(w, message, http.StatusInternalServerError)
}
