// Update button, shown beside the "Support Drizzle" heart only when a newer release exists
(() => {
  const BUTTON_ID = "drizzle-gw-update-btn";
  // Upstream labels the heart button with this (copy-pasted) aria-label
  const ANCHOR_SELECTOR = 'button[aria-label="Download database schema"]';
  let update = null;

  // Mirrors upstream's tooltip (same classes as the "Support Drizzle" one) since a
  // native title tooltip looks out of place next to it
  const TOOLTIP_CLASS =
    "z-popover overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md animate-in fade-in-50 slide-in-from-bottom-1 px-2 py-1 text-[0.8125rem]";
  const TOOLTIP_OFFSET = 4;
  const TOOLTIP_PADDING = 12;

  const attachTooltip = (btn, label) => {
    let tip = null;
    let timer = null;

    const hide = () => {
      clearTimeout(timer);
      tip?.remove();
      tip = null;
    };

    const show = () => {
      if (tip || !btn.isConnected) {
        return;
      }
      const root = btn.getRootNode();
      tip = document.createElement("div");
      tip.className = TOOLTIP_CLASS;
      tip.setAttribute("role", "tooltip");
      tip.setAttribute("data-side", "top");
      tip.textContent = label;
      tip.style.position = "fixed";
      tip.style.whiteSpace = "nowrap";
      tip.style.pointerEvents = "none";
      (root === document ? document.body : root).appendChild(tip);

      const rect = btn.getBoundingClientRect();
      const left = rect.left + rect.width / 2 - tip.offsetWidth / 2;
      const maxLeft = window.innerWidth - tip.offsetWidth - TOOLTIP_PADDING;
      tip.style.left = `${Math.max(TOOLTIP_PADDING, Math.min(left, maxLeft))}px`;
      tip.style.top = `${rect.top - tip.offsetHeight - TOOLTIP_OFFSET}px`;
    };

    btn.addEventListener("mouseenter", () => {
      clearTimeout(timer);
      timer = setTimeout(show, 150);
    });
    btn.addEventListener("mouseleave", hide);
    btn.addEventListener("click", hide);
  };

  const buildButton = (anchor) => {
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    // Reuse the anchor's classes so it always matches the sibling buttons
    btn.className = anchor.className;
    btn.style.position = "relative";
    btn.style.marginLeft = "0.5rem";
    const label = update.rebuild
      ? `Update available: v${update.version} (new build)`
      : `Update available: v${update.version}`;
    btn.setAttribute("aria-label", label);
    attachTooltip(btn, label);
    btn.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>' +
      '<span style="position:absolute;top:-3px;right:-3px;width:8px;height:8px;border-radius:9999px;background:#34d399;"></span>';
    btn.addEventListener("click", () => {
      try {
        window.gwOpenUpdate();
      } catch {
        // Ignore missing native binding
      }
    });
    return btn;
  };

  // The studio UI renders inside the <drizzle-studio> open shadow root
  const getRoots = () => {
    const roots = [document];
    for (const host of document.querySelectorAll("drizzle-studio")) {
      if (host.shadowRoot) {
        roots.push(host.shadowRoot);
      }
    }
    return roots;
  };

  const mount = () => {
    if (!update?.available) {
      return;
    }
    for (const root of getRoots()) {
      const anchor = root.querySelector(ANCHOR_SELECTOR);
      if (!anchor || root.getElementById(BUTTON_ID)) {
        continue;
      }
      const gap = getComputedStyle(anchor.parentElement).columnGap;
      const btn = buildButton(anchor);
      // The row already spaces its children when it uses flex gap
      if (gap && gap !== "normal" && gap !== "0px") {
        btn.style.marginLeft = "0";
      }
      anchor.insertAdjacentElement("afterend", btn);
    }
  };

  // Called by the native side once the background release check finishes
  window.__gwOnUpdate = (info) => {
    update = info;
    mount();
  };

  const start = () => {
    try {
      window
        .gwGetUpdate()
        .then((info) => {
          update = info;
          mount();
        })
        .catch(() => {
          // Ignore native binding errors
        });
    } catch {
      // Ignore missing native binding
    }

    // The sidebar remounts on navigation, so keep the button attached
    const observed = new WeakSet();
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) {
        return;
      }
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        watchRoots();
        mount();
      }, 250);
    });
    // Mutations inside a shadow root are invisible to a document-level observer
    const watchRoots = () => {
      for (const root of getRoots()) {
        if (!observed.has(root)) {
          observed.add(root);
          observer.observe(root, { childList: true, subtree: true });
        }
      }
    };
    watchRoots();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
