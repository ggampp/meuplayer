package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"meuplayer/internal/server"
)

var rdeChannelIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)

// isTrustedRdeEmbedURL accepts only the public embed domains advertised by
// Rei dos Embeds. This prevents an upstream payload from turning our iframe
// into an arbitrary external navigation.
func isTrustedRdeEmbedURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Scheme != "https" || parsed.User != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "rde.lat" || host == "rde.buzz" ||
		host == "rdse.lat" || host == "rdse.site" || host == "rdse.lol" ||
		host == "rdembed.online" ||
		strings.HasSuffix(host, ".rdse.lat") || strings.HasSuffix(host, ".rdse.site") ||
		strings.HasSuffix(host, ".rdse.lol") || strings.HasSuffix(host, ".rdembed.online")
}

func sanitizeRdeEmbedURL(raw interface{}) string {
	value, _ := raw.(string)
	if isTrustedRdeEmbedURL(value) {
		return strings.TrimSpace(value)
	}
	return ""
}

func filterRedeBuzzPayload(data []byte) []byte {
	var payload map[string]interface{}
	if err := json.Unmarshal(data, &payload); err != nil {
		return data
	}

	items, ok := payload["data"]
	if !ok {
		return data
	}

	// Se for uma lista (canais ou categorias)
	if arr, ok := items.([]interface{}); ok {
		var filtered []interface{}
		for _, item := range arr {
			if m, ok := item.(map[string]interface{}); ok {
				// Verifica se é categoria adulta
				if isRdeAdultCategory(m["id"]) || isRdeAdultCategory(m["name"]) || isRdeAdultCategory(m["category"]) || isRdeAdultCategory(m["category_id"]) || isRdeAdultCategory(m["categoryId"]) {
					continue
				}
				m["embed_url"] = sanitizeRdeEmbedURL(m["embed_url"])
				filtered = append(filtered, m)
			} else {
				filtered = append(filtered, item)
			}
		}
		payload["data"] = filtered
		if _, ok := payload["total"]; ok {
			payload["total"] = len(filtered)
		}
	} else if m, ok := items.(map[string]interface{}); ok {
		// Se for um único canal contendo um objeto
		if isRdeAdultCategory(m["category"]) || isRdeAdultCategory(m["category_id"]) || isRdeAdultCategory(m["categoryId"]) {
			payload["data"] = nil
		} else if channels, ok := m["channels"].([]interface{}); ok {
			var filtered []interface{}
			for _, ch := range channels {
				if cm, ok := ch.(map[string]interface{}); ok {
					if isRdeAdultCategory(cm["category"]) || isRdeAdultCategory(cm["category_id"]) || isRdeAdultCategory(cm["categoryId"]) {
						continue
					}
					cm["embed_url"] = sanitizeRdeEmbedURL(cm["embed_url"])
					filtered = append(filtered, cm)
				}
			}
			m["channels"] = filtered
			payload["data"] = m
		} else {
			m["embed_url"] = sanitizeRdeEmbedURL(m["embed_url"])
			payload["data"] = m
		}
	}

	res, err := json.Marshal(payload)
	if err != nil {
		return data
	}
	return res
}

// HandleRedeBuzzSource resolves the current embed address for one channel.
// The provider may rotate its public embed domain, so clients should use this
// endpoint immediately before starting playback.
func HandleRedeBuzzSource(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if !rdeChannelIDPattern.MatchString(id) {
		server.SendJSONError(w, http.StatusBadRequest, "Identificador de canal inválido", "")
		return
	}
	urlStr := fmt.Sprintf("%s/channels/%s", server.RdeApiBase, url.PathEscape(id))
	cacheKey := fmt.Sprintf("rde:source:v2:%s", strings.ToLower(id))
	server.FetchWithCache(w, cacheKey, urlStr, 2*60, filterRedeBuzzPayload)
}

func isRdeAdultCategory(val interface{}) bool {
	if val == nil {
		return false
	}
	s := strings.ToLower(strings.TrimSpace(fmt.Sprintf("%v", val)))
	return s == server.RdeAdultCategory
}

// HandleRedeBuzzChannels lista os canais da Rede Buzz.
func HandleRedeBuzzChannels(w http.ResponseWriter, r *http.Request) {
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	if isRdeAdultCategory(category) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write([]byte(`{"success":true,"data":[],"total":0}`))
		return
	}

	var urlStr, cacheKey string
	if category != "" {
		urlStr = fmt.Sprintf("%s/channels?category=%s", server.RdeApiBase, url.QueryEscape(category))
		cacheKey = fmt.Sprintf("rde:channels:cat:%s", strings.ToLower(category))
	} else {
		urlStr = fmt.Sprintf("%s/channels", server.RdeApiBase)
		cacheKey = "rde:channels:all"
	}

	server.FetchWithCache(w, cacheKey, urlStr, server.TtlRdeSeconds, filterRedeBuzzPayload)
}

// HandleRedeBuzzCategories lista as categorias da Rede Buzz.
func HandleRedeBuzzCategories(w http.ResponseWriter, r *http.Request) {
	urlStr := fmt.Sprintf("%s/channels/categories", server.RdeApiBase)
	server.FetchWithCache(w, "rde:categories", urlStr, server.TtlRdeSeconds, filterRedeBuzzPayload)
}

// HandleRedeBuzzSearch pesquisa na Rede Buzz.
func HandleRedeBuzzSearch(w http.ResponseWriter, r *http.Request) {
	term := strings.TrimSpace(r.URL.Query().Get("q"))
	if term == "" {
		server.SendJSONError(w, http.StatusBadRequest, "Parâmetro q é obrigatório", "")
		return
	}
	urlStr := fmt.Sprintf("%s/pesquisa?q=%s", server.RdeApiBase, url.QueryEscape(term))
	cacheKey := fmt.Sprintf("rde:search:%s", strings.ToLower(term))
	server.FetchWithCache(w, cacheKey, urlStr, server.TtlRdeSeconds, filterRedeBuzzPayload)
}
