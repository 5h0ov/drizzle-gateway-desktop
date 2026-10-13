// Toast notification rendered with Sonner's own markup, so the stylesheet Drizzle
// Gateway already injects for its toasts styles ours too (theme, colors, animation)
const TOAST_ID = "drizzle-gw-copy-toast";
const TOAST_DURATION = 2000;
const TOAST_TRANSITION = 400;

const TOAST_SUCCESS_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" height="20" width="20"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clip-rule="evenodd"></path></svg>';
const TOAST_CLOSE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

function isDrizzleDarkTheme() {
  if (document.documentElement.classList.contains("dark")) {
    return true;
  }
  const studio = document.querySelector("drizzle-studio");
  return Boolean(studio?.classList.contains("dark"));
}

function dismissCopyToast(toaster) {
  clearTimeout(toaster._timer);
  const toast = toaster.querySelector("[data-sonner-toast]");
  if (toast) {
    toast.setAttribute("data-removed", "true");
  }
  toaster._timer = setTimeout(() => toaster.remove(), TOAST_TRANSITION);
}

function createCopyToast() {
  // Same configuration as Drizzle Gateway's <Toaster />: top-right, rich colors, close button
  const toaster = document.createElement("ol");
  toaster.id = TOAST_ID;
  toaster.dir = "ltr";
  toaster.tabIndex = -1;
  toaster.setAttribute("data-sonner-toaster", "true");
  toaster.setAttribute("data-y-position", "top");
  toaster.setAttribute("data-x-position", "right");
  toaster.style.cssText =
    "--front-toast-height:0px;--width:356px;--gap:14px;--offset-top:24px;--offset-right:24px;--offset-bottom:24px;--offset-left:24px;--mobile-offset-top:16px;--mobile-offset-right:16px;--mobile-offset-bottom:16px;--mobile-offset-left:16px;display:flex;justify-content:flex-end;";

  const toast = document.createElement("li");
  const attrs = {
    "data-sonner-toast": "",
    "data-rich-colors": "true",
    "data-styled": "true",
    "data-mounted": "false",
    "data-promise": "false",
    "data-swiped": "false",
    "data-removed": "false",
    "data-visible": "true",
    "data-y-position": "top",
    "data-x-position": "right",
    "data-index": "0",
    "data-front": "true",
    "data-swiping": "false",
    "data-dismissible": "true",
    "data-type": "success",
    "data-swipe-out": "false",
    "data-expanded": "false",
  };
  for (const [name, value] of Object.entries(attrs)) {
    toast.setAttribute(name, value);
  }
  toast.style.cssText =
    "--index:0;--toasts-before:0;--z-index:1;--offset:0px;--initial-height:auto;align-items:flex-start;";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close toast");
  closeBtn.setAttribute("data-close-button", "true");
  closeBtn.style.cssText = "left:auto;right:0;transform:translate(35%,-35%);";
  closeBtn.innerHTML = TOAST_CLOSE_ICON;
  closeBtn.addEventListener("click", () => dismissCopyToast(toaster));

  const icon = document.createElement("div");
  icon.setAttribute("data-icon", "");
  icon.style.cssText =
    "top:0;width:fit-content;height:fit-content;margin:0;min-width:1rem;min-height:1rem;";
  icon.innerHTML = TOAST_SUCCESS_ICON;

  const content = document.createElement("div");
  content.setAttribute("data-content", "");
  content.style.cssText =
    "height:100%;justify-content:center;min-height:1.25rem;";
  const title = document.createElement("div");
  title.setAttribute("data-title", "");
  title.style.lineHeight = "1rem";
  content.appendChild(title);

  toast.appendChild(closeBtn);
  toast.appendChild(icon);
  toast.appendChild(content);
  toaster.appendChild(toast);
  return toaster;
}

function showCopyToast(msg) {
  try {
    let toaster = document.getElementById(TOAST_ID);
    if (!toaster) {
      toaster = createCopyToast();
      document.body.appendChild(toaster);
    }
    clearTimeout(toaster._timer);

    toaster.setAttribute(
      "data-sonner-theme",
      isDrizzleDarkTheme() ? "dark" : "light"
    );
    const toast = toaster.querySelector("[data-sonner-toast]");
    toast.querySelector("[data-title]").textContent = msg;
    toast.setAttribute("data-removed", "false");
    // Flip on the next frame so Sonner's slide-in transition runs
    requestAnimationFrame(() => toast.setAttribute("data-mounted", "true"));

    toaster._timer = setTimeout(
      () => dismissCopyToast(toaster),
      TOAST_DURATION
    );
  } catch {
    // Ignore toast display error
  }
}
