package handlers

import (
	"net/http"
	"strings"
)

type RouteGroup struct {
	Prefix  string
	Handler http.Handler
}

func Assemble(rgs ...RouteGroup) *http.ServeMux {
	root := http.NewServeMux()
	for _, r := range rgs {
		mount(root, r.Prefix, r.Handler)
	}
	return root
}

func mount(root *http.ServeMux, prefix string, h http.Handler) {
	prefix = strings.TrimSuffix(prefix, "/")
	if prefix == "" {
		root.Handle("/", h)
		return
	}
	if !strings.HasPrefix(prefix, "/") {
		prefix = "/" + prefix
	}

	// Registering only prefix+"/" causes ServeMux to 301-redirect /threads -> /threads/
	// (which drops POST bodies), while StripPrefix("/threads") on "/threads" leaves "".
	// Cloning r avoids mutating r.URL.Path in place for outer logging/metrics middleware.
	// see thread for more detail: https://share.gemini.google/Idh8iuwJCiHF
	root.Handle(prefix, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/"
		if r2.URL.RawPath != "" {
			r2.URL.RawPath = "/"
		}
		h.ServeHTTP(w, r2)
	}))
	root.Handle(prefix+"/", http.StripPrefix(prefix, h))
}
