pub const SYNC_SCRIPT: &str = "window.dispatchEvent(new Event('online'))";

pub const DIRTY_WATCH_SCRIPT: &str = r"(() => {
  if (window.uwDirtyWatch) return;
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || !internals.invoke) return;
  let last = false;
  const changed = (field) =>
    field.type === 'checkbox' || field.type === 'radio'
      ? field.checked !== field.defaultChecked
      : field.value !== field.defaultValue;
  const check = () => {
    const fields = document.querySelectorAll('input:not([type=hidden]), textarea');
    const dirty = Array.from(fields).some(changed);
    if (dirty === last) return;
    last = dirty;
    internals.invoke('surface_dirty', { dirty }).catch(() => undefined);
  };
  const seen = new MutationObserver(check);
  seen.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('input', check, true);
  window.uwDirtyWatch = {
    stop: () => {
      seen.disconnect();
      document.removeEventListener('input', check, true);
    },
  };
})()";

pub const DIRTY_UNWATCH_SCRIPT: &str = "window.uwDirtyWatch && window.uwDirtyWatch.stop()";

pub const COVER_SCRIPT: &str = "document.documentElement.setAttribute('inert', ''), document.documentElement.setAttribute('aria-hidden', 'true')";

pub const UNCOVER_SCRIPT: &str = "document.documentElement.removeAttribute('inert'), document.documentElement.removeAttribute('aria-hidden')";
