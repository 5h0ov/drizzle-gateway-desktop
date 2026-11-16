// Theme persistence. Drizzle saves the theme in localStorage, but quitting from the tray
// force-kills WebView2, which can lose unflushed localStorage writes. So the choice is mirrored
// to a file by the native side and restored here before Drizzle reads it.
(() => {
  const THEME_KEY = "drizzle-gateway-theme";

  try {
    if (savedTheme) {
      localStorage.setItem(THEME_KEY, savedTheme);
    }
  } catch {
    // Ignore storage errors
  }

  try {
    const origSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key, val) => {
      if (key === THEME_KEY && typeof window.gwSaveTheme === "function") {
        window.gwSaveTheme(String(val)).catch(() => {
          // Ignore native save errors
        });
      }
      return origSetItem(key, val);
    };
  } catch {
    // Ignore storage errors
  }
})();
