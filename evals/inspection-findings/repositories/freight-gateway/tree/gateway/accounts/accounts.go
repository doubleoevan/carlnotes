// Package accounts checks the API token of a request and names the account it belongs to.
package accounts

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"example.com/freight/gateway/respond"
)

type contextKey struct{}

// HashToken returns the form of an API token that the database stores. A token is 32 random bytes, so a plain hash of
// it cannot be guessed.
func HashToken(token string) string {
	tokenHash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(tokenHash[:])
}

// RequireAccount refuses a request whose API token no account holds.
func RequireAccount(pool *pgxpool.Pool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, isBearer := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !isBearer {
			http.Error(w, "sign in with an API token", http.StatusUnauthorized)
			return
		}

		var accountID string
		err := pool.QueryRow(r.Context(), "select account_id from api_tokens where token_hash = $1", HashToken(token)).
			Scan(&accountID)
		if errors.Is(err, pgx.ErrNoRows) {
			http.Error(w, "unknown API token", http.StatusUnauthorized)
			return
		}
		if err != nil {
			respond.Failure(w, "could not read the account", err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), contextKey{}, accountID)))
	})
}

// ID returns the account of a request that RequireAccount let through.
func ID(ctx context.Context) string {
	accountID, _ := ctx.Value(contextKey{}).(string)
	return accountID
}
