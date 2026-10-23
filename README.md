# Drizzle Gateway Desktop

[![Release](https://img.shields.io/github/v/release/5h0ov/drizzle-gateway-desktop?color=blue&label=Release)](https://github.com/5h0ov/drizzle-gateway-desktop/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?logo=windows)](https://github.com/5h0ov/drizzle-gateway-desktop/releases/latest)
[![RAM Usage](https://img.shields.io/badge/RAM-~150--250%20MB%20(vs%202%20GB%20WSL)-brightgreen)](#)

A native desktop app for [Drizzle Gateway](https://gateway.drizzle.team): a real app window with a system tray quick-launcher, multi-window workflows, mobile access and in-app update notifications, built with Bun and a native WebView.

**Runs natively on Windows, where the official release can't.** Drizzle Gateway is officially distributed as Linux binaries and Docker images, so on Windows it traditionally requires WSL2 or Docker Desktop, permanently consuming 1.5–2 GB of background RAM (`VmmemWSL`). This app runs it as native Windows processes instead: zero WSL, zero Docker, and zero background memory on close.

> **Platforms:** Windows x64 today. Support for more platforms (Linux, etc.) is planned.

---

## Download

Grab the standalone package from GitHub Releases:

**[Download Latest Release for Windows (`drizzle-gateway-desktop-v<version>-windows-x64.zip`)](https://github.com/5h0ov/drizzle-gateway-desktop/releases/latest)**

---

## Documentation

For a full step-by-step walkthrough covering database management, multi-window workflows, and mobile PWA installation:

👉 **[Read the Complete User Guide (USAGE.md)](./USAGE.md)**

---

## Highlights

* **100% Native (Zero WSL / Zero Docker on Windows):** Runs directly as native Windows processes. Drops to **0 MB RAM** immediately when closed.
* **Low Memory Footprint:** Consumes ~150–250 MB under active database usage (compared to 1.5–2 GB on WSL2 / Docker Desktop), dropping down to ~35 MB when idle in the background tray via Win32 working-set trimming.
* **System Tray Quick-Launcher:** Stays in your taskbar notification area. Right-click to launch any saved database connection (`PostgreSQL`, `MySQL`, `SQLite`, `LibSQL`) into a dedicated window.
* **Multi-Window Support:** Open multiple database windows concurrently. All instances share a single backend daemon to minimize memory.
* **Mobile Access & Standalone PWA:** Access your databases on your phone or tablet. Scan the pairing QR code from the tray menu to connect via **Tailscale** (with automatic zero-config HTTPS detection for a true, standalone installable PWA) or local **Wi-Fi LAN**, secured with automated token authentication.
* **Process Lifetime Management:** Windows Job Object integration and recursive process tree termination ensure all WebView2 renderers and background tasks terminate cleanly when exiting from the tray.
* **Update Notifications:** An update button appears beside "Support Drizzle" (and in the tray menu) whenever a newer release, or a rebuild of the current one, is published.
* **Session & State Persistence (Windows paths):**
  * Credentials & connections: `%APPDATA%\DrizzleGateway\data\store.json`
  * Tabs, queries & cache: `%APPDATA%\DrizzleGateway\webview2\`
  * Window size & monitor position: `%APPDATA%\DrizzleGateway\window.json`
* **Windows 11 Mica & Dark Mode (Windows):** Native dark titlebar with Fluent Design Mica backdrop.

---

## Building & Updating

### Prerequisites
* [Go 1.22+](https://go.dev/dl/)
* [Bun 1.1+](https://bun.sh)

### Commands
Builds currently target Windows.

```powershell
# Build the native application
bun run build

# Update & rebuild from latest upstream Drizzle Gateway release
bun run update

# Lint & code format checks (Biome)
bun run check
```

> **Automated Releases:** A weekly GitHub Actions workflow checks Drizzle's docs every Sunday at midnight UTC and automatically publishes new versions to Releases.
