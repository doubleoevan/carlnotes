package documents

import (
	"bytes"
	_ "embed"
	"html/template"
	"log"
	"net/http"
	"os"

	"example.com/freight/gateway/respond"
)

// HandleLabel writes a shipping label for the recipient that the query names.
func HandleLabel(w http.ResponseWriter, r *http.Request) {
	label, err := RenderLabel(r.URL.Query().Get("recipient"))
	if err != nil {
		respond.Failure(w, "could not render the label", err)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if _, err := w.Write(append(label, returnNotice...)); err != nil {
		log.Printf("write the label: %v", err)
	}
}

// returnNotice is the text under every label, read into the binary by the build.
//
//go:embed templates/return-notice.html
var returnNotice []byte

// RenderLabel returns the label's HTML.
func RenderLabel(recipient string) ([]byte, error) {
	templateText, err := os.ReadFile("gateway/documents/templates/label.html")
	if err != nil {
		return nil, err
	}
	labelTemplate, err := template.New("label").Parse(string(templateText))
	if err != nil {
		return nil, err
	}

	var label bytes.Buffer
	err = labelTemplate.Execute(&label, recipient)
	return label.Bytes(), err
}
