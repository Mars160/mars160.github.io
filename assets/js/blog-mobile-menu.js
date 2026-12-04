// The blog keeps its v2 mobile navigation markup; Blowfish v3 controls a different menu.
const blogMenuButton = document.getElementById("menu-button");
const blogMenuClose = document.getElementById("menu-close-button");
const blogMenu = document.getElementById("menu-wrapper");

if (blogMenuButton && blogMenuClose && blogMenu) {
  const mobile = window.matchMedia("(max-width: 767px)");
  let previousOverflow;
  const setMenuOpen = (open) => {
    if (open === (blogMenuButton.getAttribute("aria-expanded") === "true")) return;
    blogMenuButton.setAttribute("aria-expanded", String(open));
    blogMenu.style.visibility = open ? "visible" : "";
    blogMenu.style.opacity = open ? "1" : "";
    blogMenuButton.style.visibility = open ? "hidden" : "";
    if (open) {
      previousOverflow = document.body.style.overflowY;
      document.body.style.overflowY = "hidden";
      blogMenuClose.focus();
    } else {
      document.body.style.overflowY = previousOverflow;
      if (mobile.matches) blogMenuButton.focus();
    }
  };
  blogMenuButton.addEventListener("click", () => setMenuOpen(true));
  blogMenuClose.addEventListener("click", () => setMenuOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setMenuOpen(false);
  });
  mobile.addEventListener("change", () => setMenuOpen(false));
}
