'use strict';
// Runs in <head> before first paint so there is no flash of the wrong theme.
// Stored choice: "light" | "dark"; nothing stored means follow the system.
(() => {
  const KEY = 'airwise.theme';
  const root = document.documentElement;
  const apply = (t) => {
    if (t === 'light' || t === 'dark') root.dataset.theme = t;
    else delete root.dataset.theme;
  };
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  apply(saved);

  document.addEventListener('DOMContentLoaded', () => {
    const current = saved === 'light' || saved === 'dark' ? saved : 'system';
    document.querySelectorAll('input[name="theme"]').forEach((r) => {
      r.checked = r.value === current;
      r.addEventListener('change', () => {
        if (!r.checked) return;
        apply(r.value);
        try {
          if (r.value === 'system') localStorage.removeItem(KEY);
          else localStorage.setItem(KEY, r.value);
        } catch { /* ignore */ }
      });
    });
  });
})();
