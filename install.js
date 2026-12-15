// "Add to Home Screen" banner, shown once per device until installed or dismissed.
// Android/desktop Chrome: real Install button (beforeinstallprompt). iPhone/iPad Safari: Share → Add to Home Screen hint
// (Apple offers no install API). Other browsers: nothing.
(() => {
  const KEY = 'ehs-install-dismissed';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone || localStorage.getItem(KEY)) return;
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const iosSafari = ios && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  const css = 'position:fixed;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:9999;margin:0 auto;max-width:460px;'
    + 'display:flex;gap:12px;align-items:center;padding:12px 14px;border-radius:14px;background:#0f172a;color:#e5e7eb;'
    + 'border:1px solid rgba(226,183,74,.5);box-shadow:0 10px 30px rgba(0,0,0,.5);font:14px/1.35 system-ui,sans-serif';
  const btn = 'border:0;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer';
  function show(html, onInstall) {
    const d = document.createElement('div'); d.style.cssText = css; d.setAttribute('role', 'dialog');
    d.innerHTML = `<img src="assets/apple-touch-icon.png" alt="" style="width:40px;height:40px;border-radius:9px">
      <div style="flex:1">${html}</div>${onInstall ? `<button data-i style="${btn};background:linear-gradient(135deg,#f4d27a,#e2b74a 45%,#c99a33);color:#111">Install</button>` : ''}
      <button data-x aria-label="Dismiss" style="${btn};background:transparent;color:#94a3b8;font-size:18px">✕</button>`;
    const close = () => { localStorage.setItem(KEY, '1'); d.remove(); };
    d.querySelector('[data-x]').onclick = close;
    if (onInstall) d.querySelector('[data-i]').onclick = () => { onInstall(); close(); };
    document.body.append(d);
  }
  if (iosSafari) setTimeout(() => show('<b>Get EHS Stats on your home screen</b><br>Tap <b>Share</b> '
    + '<svg width="14" height="16" viewBox="0 0 14 18" fill="none" stroke="#e2b74a" stroke-width="1.8" style="vertical-align:-2px"><path d="M7 1v11M3 5l4-4 4 4M1 9v8h12V9"/></svg>'
    + ' then <b>Add to Home Screen</b>.'), 1500);
  else addEventListener('beforeinstallprompt', e => { e.preventDefault(); show('<b>Get EHS Stats on your home screen</b><br>One tap to open, like an app.', () => e.prompt()); });
})();
