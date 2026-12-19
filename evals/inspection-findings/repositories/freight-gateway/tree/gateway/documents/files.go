// Package documents serves the papers that travel with a shipment.
package documents

import (
	"net/http"
	"os"
	"path/filepath"

	"example.com/freight/gateway/respond"
)

// HandleCustomsForm sends the blank customs form that the query names.
func HandleCustomsForm(documentFolder string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		form, err := os.Open(filepath.Join(documentFolder, "customs", r.URL.Query().Get("form")))
		if err != nil {
			http.Error(w, "no such form", http.StatusNotFound)
			return
		}
		defer form.Close()
		sendFile(w, r, form)
	}
}

// HandlePackingSlip sends the blank packing slip that the query names. The folder's root refuses a path that leaves it.
func HandlePackingSlip(documentFolder string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		slipRoot, err := os.OpenRoot(filepath.Join(documentFolder, "packing-slips"))
		if err != nil {
			respond.Failure(w, "could not open the packing slips", err)
			return
		}
		defer slipRoot.Close()

		slip, err := slipRoot.Open(r.URL.Query().Get("slip"))
		if err != nil {
			http.Error(w, "no such packing slip", http.StatusNotFound)
			return
		}
		defer slip.Close()
		sendFile(w, r, slip)
	}
}

func sendFile(w http.ResponseWriter, r *http.Request, file *os.File) {
	details, err := file.Stat()
	if err != nil {
		respond.Failure(w, "could not read the file", err)
		return
	}
	http.ServeContent(w, r, details.Name(), details.ModTime(), file)
}
