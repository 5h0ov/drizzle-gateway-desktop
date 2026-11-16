package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed inject/ui/theme.js
var themeScript string

//go:embed inject/ui/toast.js
var toastScript string

//go:embed inject/ui/update.js
var updateScript string

//go:embed inject/ui/loading.html
var loadingHTMLTemplate string

//go:embed inject/ui/mobile_pair.html
var mobilePairHTMLTemplate string

//go:embed inject/copy/copy.js
var copyScript string

//go:embed inject/window/isolation.js
var isolationScript string

func getLoadingHTML(isDark bool, message string) string {
	themeClass := ""
	if isDark {
		themeClass = "dark"
	}
	html := strings.ReplaceAll(loadingHTMLTemplate, "{{THEME}}", themeClass)
	html = strings.ReplaceAll(html, "{{MESSAGE}}", message)
	return html
}

func buildInitScript(initConnJSON string, initEmpty bool, savedTheme string) string {
	emptyStr := fmt.Sprintf("%t", initEmpty)
	savedThemeJSON := "null"
	if savedTheme != "" {
		if b, err := json.Marshal(savedTheme); err == nil {
			savedThemeJSON = string(b)
		}
	}

	return fmt.Sprintf(`
(function() {
	if (!window.location.href.startsWith('http')) return;

	const initConn = %s;
	const initEmpty = %s;
	const savedTheme = %s;

	// 1. Theme persistence
	%s

	// 2. Toast notification system
	%s

	// 3. Full-row and multi-row copy handler
	%s

	// 4. Per-window isolation & routing
	%s

	// 5. Update available button
	%s
})();
`, initConnJSON, emptyStr, savedThemeJSON, themeScript, toastScript, copyScript, isolationScript, updateScript)
}
