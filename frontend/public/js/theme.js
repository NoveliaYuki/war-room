/**
 * Applies a saved theme before stylesheets paint, so the page never flashes the wrong theme.
 * @fileoverview Classic script, loaded by a `<script>` tag, so it must not use `import` or `export`.
 */
(() => {
  try {
    const savedTheme = window.localStorage.getItem("war-room.theme");
    if (savedTheme === "dark" || savedTheme === "light") {
      document.documentElement.dataset.theme = savedTheme;
    }
  } catch {
    // The CSS system preference remains available when browser storage is blocked.
  }
})();
