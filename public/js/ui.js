// Small UI helpers shared by home + party pages
(function () {
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function formatTime(iso) {
    try {
      return new Date(iso).toLocaleString('bn-BD', {
        hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short',
      });
    } catch (e) { return iso || ''; }
  }
  function bnNum(n) {
    return String(n).replace(/\d/g, function (d) { return '০১২৩৪৫৬৭৮৯'[d]; });
  }
  function formatSize(bytes) {
    if (bytes == null) return '';
    if (bytes < 1024) return bnNum(bytes) + ' B';
    if (bytes < 1024 * 1024) return bnNum((bytes / 1024).toFixed(1)) + ' KB';
    if (bytes < 1024 * 1024 * 1024) {
      var mb = bytes / (1024 * 1024);
      return bnNum(mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + ' MB';
    }
    return bnNum((bytes / (1024 * 1024 * 1024)).toFixed(2)) + ' GB';
  }
  var toastTimer = null;
  function toast(message, isError) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.setAttribute('role', isError ? 'alert' : 'status');
    el.className = 'toast on' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 3400);
  }
  function markCopied(btn) {
    if (!btn || !btn.classList) return;
    btn.classList.add('copied');
    clearTimeout(btn._copiedTimer);
    btn._copiedTimer = setTimeout(function () { btn.classList.remove('copied'); }, 1500);
  }
  function setLoading(btn, on) {
    if (!btn || !btn.classList) return;
    btn.disabled = !!on;
    btn.classList.toggle('is-loading', !!on);
    if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
  }
  async function copyText(text, successMessage, btn) {
    try {
      await navigator.clipboard.writeText(text);
      markCopied(btn);
      toast(successMessage || 'কপি হয়েছে!');
      return true;
    } catch (e) {
      // Fallback for older browsers / non-secure contexts
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) {}
      ta.remove();
      if (ok) markCopied(btn);
      toast(ok ? (successMessage || 'কপি হয়েছে!') : 'কপি করা যায়নি, নিজে লিখে নিন: ' + text, !ok);
      return ok;
    }
  }
  function showError(id, message) {
    var el = document.getElementById(id);
    if (!el) { toast(message, true); return; }
    el.textContent = message || '';
    el.className = 'error-box' + (message ? ' on' : '');
  }

  window.PartyUI = {
    esc: esc, bnNum: bnNum, formatTime: formatTime, formatSize: formatSize,
    toast: toast, copyText: copyText, showError: showError, setLoading: setLoading,
  };
})();
