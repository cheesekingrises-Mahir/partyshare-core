// Small UI helpers shared by home + party pages
(function () {
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function formatTime(iso) {
    try {
      return new Date(iso).toLocaleString('en-GB', {
        hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short',
      });
    } catch (e) { return iso || ''; }
  }
  function bnNum(n) {
    return String(n); // UI numerals are English; Bangla-digit input is still accepted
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
      toast(successMessage || 'Copied!');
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
      toast(ok ? (successMessage || 'Copied!') : 'Could not copy — please type it manually: ' + text, !ok);
      return ok;
    }
  }
  function showError(id, message) {
    var el = document.getElementById(id);
    if (!el) { toast(message, true); return; }
    el.textContent = message || '';
    el.className = 'error-box' + (message ? ' on' : '');
  }

  // ---- Text motion: scroll reveal + stat count-up (progressive) ----
  // Content is visible by default. Only when JS + IntersectionObserver
  // are available (and motion is allowed) do we hide-then-reveal, so a
  // failed script can never leave blank sections behind.
  function initTextMotion() {
    var reduce = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var revealEls = Array.prototype.slice.call(
      document.querySelectorAll('[data-reveal]'));
    var countEls = Array.prototype.slice.call(
      document.querySelectorAll('[data-count]'));

    function countUp(el) {
      var initial = el.textContent || '';
      var match = initial.match(/([\d,.]+)(.*)/);
      if (!match) return;
      var suffix = el.dataset.countSuffix || match[2] || '';
      var start = null;
      function frame(ts) {
        if (!start) start = ts;
        var t = Math.min(1, (ts - start) / 1100);
        var eased = 1 - Math.pow(1 - t, 3);
        // Re-read the target each frame: /api/config may refine it.
        var target = parseFloat(el.dataset.countValue || match[1].replace(/,/g, ''));
        if (!isFinite(target)) target = 0;
        el.textContent = Math.round(target * eased) + suffix;
        if (t < 1) requestAnimationFrame(frame);
        else el.textContent = target + suffix;
      }
      requestAnimationFrame(frame);
    }

    if (reduce || !('IntersectionObserver' in window)) return; // stay visible
    document.documentElement.classList.add('js-motion');
    revealEls.forEach(function (el, i) {
      el.classList.add('reveal-pending');
      el.style.setProperty('--reveal-delay', ((i % 4) * 70) + 'ms');
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        entry.target.classList.remove('reveal-pending');
        io.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    revealEls.forEach(function (el) { io.observe(el); });

    if (countEls.length) {
      var cio = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          countUp(entry.target);
          cio.unobserve(entry.target);
        });
      }, { threshold: 0.4 });
      countEls.forEach(function (el) { cio.observe(el); });
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTextMotion);
  } else {
    initTextMotion();
  }

  window.PartyUI = {
    esc: esc, bnNum: bnNum, formatTime: formatTime, formatSize: formatSize,
    toast: toast, copyText: copyText, showError: showError, setLoading: setLoading,
  };
})();
