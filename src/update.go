package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	updateRepo     = "5h0ov/drizzle-windows-gateway"
	updateCacheTTL = 6 * time.Hour
)

// Stamped at build time via -ldflags "-X main.buildVersion=... -X main.buildID=...".
// buildVersion is the upstream Drizzle Gateway version, buildID is the GitHub Actions
// run id that produced this exe. Both are empty for plain local `go build`s.
var (
	buildVersion string
	buildID      string
)

var (
	releaseTagRegex   = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)$`)
	releaseBuildRegex = regexp.MustCompile(`<!--\s*build:(\d+)\s*-->`)
)

// UpdateInfo is what the injected UI script and the tray menu consume.
type UpdateInfo struct {
	Available bool   `json:"available"`
	Version   string `json:"version"`
	Rebuild   bool   `json:"rebuild"`
	URL       string `json:"url"`
}

type latestRelease struct {
	Tag       string `json:"tag"`
	BuildID   string `json:"buildId"`
	CheckedAt int64  `json:"checkedAt"`
}

var (
	updateMu    sync.Mutex
	updateState UpdateInfo
)

func getUpdateInfo() UpdateInfo {
	updateMu.Lock()
	defer updateMu.Unlock()
	return updateState
}

func updateCachePath(storeDir string) string {
	return filepath.Join(filepath.Dir(storeDir), "update.json")
}

func parseVersion(v string) ([3]int, bool) {
	var out [3]int
	m := releaseTagRegex.FindStringSubmatch(strings.TrimSpace(v))
	if m == nil {
		return out, false
	}
	for i := 0; i < 3; i++ {
		out[i], _ = strconv.Atoi(m[i+1])
	}
	return out, true
}

func compareVersions(a, b [3]int) int {
	for i := 0; i < 3; i++ {
		if a[i] != b[i] {
			if a[i] > b[i] {
				return 1
			}
			return -1
		}
	}
	return 0
}

// evaluateUpdate compares the latest published release against this exe's build stamp.
// A newer tag is always an update. The same tag is an update only when the release was
// rebuilt by a later workflow run (force rebuild without a version bump).
func evaluateUpdate(rel latestRelease) UpdateInfo {
	latest, okLatest := parseVersion(rel.Tag)
	current, okCurrent := parseVersion(buildVersion)
	if !okLatest || !okCurrent {
		return UpdateInfo{}
	}

	info := UpdateInfo{
		Version: fmt.Sprintf("%d.%d.%d", latest[0], latest[1], latest[2]),
		URL:     fmt.Sprintf("https://github.com/%s/releases/tag/v%d.%d.%d", updateRepo, latest[0], latest[1], latest[2]),
	}

	switch compareVersions(latest, current) {
	case 1:
		info.Available = true
	case 0:
		remote, errRemote := strconv.ParseInt(rel.BuildID, 10, 64)
		local, errLocal := strconv.ParseInt(buildID, 10, 64)
		if errRemote == nil && errLocal == nil && remote > local {
			info.Available = true
			info.Rebuild = true
		}
	}
	return info
}

func readUpdateCache(storeDir string) (latestRelease, bool) {
	var rel latestRelease
	data, err := os.ReadFile(updateCachePath(storeDir))
	if err != nil || json.Unmarshal(data, &rel) != nil {
		return rel, false
	}
	age := time.Since(time.Unix(rel.CheckedAt, 0))
	return rel, rel.Tag != "" && age >= 0 && age < updateCacheTTL
}

func fetchLatestRelease() (latestRelease, error) {
	var rel latestRelease
	req, err := http.NewRequest("GET", fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", updateRepo), nil)
	if err != nil {
		return rel, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "drizzle-windows-gateway")

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return rel, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return rel, fmt.Errorf("unexpected status %d", resp.StatusCode)
	}

	var payload struct {
		TagName string `json:"tag_name"`
		Body    string `json:"body"`
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return rel, err
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return rel, err
	}

	rel.Tag = payload.TagName
	if m := releaseBuildRegex.FindStringSubmatch(payload.Body); m != nil {
		rel.BuildID = m[1]
	}
	rel.CheckedAt = time.Now().Unix()
	return rel, nil
}

// checkForUpdate resolves the latest release (shared on-disk cache first, so several
// windows don't each hit the GitHub API) and reports the result through onResult.
func checkForUpdate(storeDir string, onResult func(UpdateInfo)) {
	// Unstamped local builds have nothing to compare against
	if _, ok := parseVersion(buildVersion); !ok {
		return
	}

	rel, fresh := readUpdateCache(storeDir)
	if !fresh {
		fetched, err := fetchLatestRelease()
		if err != nil {
			return
		}
		rel = fetched
		if data, err := json.Marshal(rel); err == nil {
			_ = os.WriteFile(updateCachePath(storeDir), data, 0o644)
		}
	}

	info := evaluateUpdate(rel)
	updateMu.Lock()
	updateState = info
	updateMu.Unlock()

	if info.Available && onResult != nil {
		onResult(info)
	}
}

func openUpdatePage() {
	info := getUpdateInfo()
	if !info.Available || info.URL == "" {
		return
	}
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", info.URL)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000}
	_ = cmd.Start()
}
