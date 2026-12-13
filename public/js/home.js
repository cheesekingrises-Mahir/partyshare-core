// Home page: create party / join party
(function () {
  // ---- Splash intro: timer-based, skippable, once per session ----
  (function splash() {
    var el = document.getElementById('splash');
    if (!document.documentElement.classList.contains('splash-on')) {
      if (el) el.remove();
      return;
    }
    var reduce = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var done = false;
    function dismiss() {
      if (done) return; done = true;
      document.documentElement.classList.remove('splash-on');
      if (el) {
        el.classList.add('splash-out');
        setTimeout(function () { el.remove(); }, reduce ? 60 : 480);
      }
      document.removeEventListener('keydown', dismiss);
    }
    if (el) el.addEventListener('click', dismiss);
    document.addEventListener('keydown', dismiss);
    setTimeout(dismiss, reduce ? 350 : 1600);
  })();
  var existing = PartyAPI.getSession();
  if (existing && existing.code && existing.token) {
    document.getElementById('resume-box').hidden = false;
    document.getElementById('resume-link').textContent =
      'Return to your party (code: ' + existing.code + ')';
  }
  // Real upload limit / party lifetime from the server (10 MB local, 3 MB
  // serverless) — labels must never promise more than the platform allows.
  PartyAPI.getConfig().then(function (cfg) {
    if (!cfg) return;
    document.querySelectorAll('[data-upload-limit]').forEach(function (el) {
      el.textContent = PartyAPI.formatMB(cfg.maxUploadBytes);
    });
    document.querySelectorAll('[data-party-quota]').forEach(function (el) {
      el.textContent = PartyAPI.formatMB(cfg.maxPartyUploadBytes); el.dataset.countValue = Math.round(cfg.maxPartyUploadBytes / (1024 * 1024)); el.dataset.countSuffix = ' MB';
    });
    document.querySelectorAll('[data-max-members]').forEach(function (el) {
      el.textContent = cfg.maxMembers; el.dataset.countValue = cfg.maxMembers;
    });
    var hours = Math.round(cfg.partyTtlMs / 3600000);
    document.querySelectorAll('[data-party-ttl]').forEach(function (el) {
      el.textContent = hours + ' hours'; el.dataset.countValue = hours; el.dataset.countSuffix = ' hours';
    });
  });

  var params = new URLSearchParams(location.search);
  var inviteCode = PartyAPI.normalizeCode(params.get('code') || '').replace(/\D/g, '').slice(0, 6);
  var joinCodeInput = document.getElementById('join-code');
  if (inviteCode) {
    joinCodeInput.value = inviteCode;
    document.getElementById('join-name').focus();
    PartyUI.toast('Invite code added — add your name and join.');
  }
  joinCodeInput.addEventListener('input', function () {
    // Accept Bangla digits (০-৯) as well as English digits.
    joinCodeInput.value = PartyAPI.normalizeCode(joinCodeInput.value).replace(/\D/g, '').slice(0, 6);
  });

  function goToParty(result) {
    PartyAPI.setSession({
      code: result.code, token: result.token, memberId: result.memberId,
      name: result.name, isHost: !!result.isHost,
    });
    location.href = '/party.html';
  }

  document.getElementById('create-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    PartyUI.showError('create-error', '');
    var name = document.getElementById('create-name').value.trim();
    var email = document.getElementById('create-email').value.trim();
    if (!name) return PartyUI.showError('create-error', 'Please enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return PartyUI.showError('create-error', 'Please enter a valid email.');
    }
    var btn = document.getElementById('create-btn');
    PartyUI.setLoading(btn, true);
    try {
      goToParty(await PartyAPI.create(name, email));
    } catch (err) {
      PartyUI.showError('create-error', err.message);
      PartyUI.setLoading(btn, false);
    }
  });

  document.getElementById('join-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    PartyUI.showError('join-error', '');
    var code = PartyAPI.normalizeCode(joinCodeInput.value);
    var name = document.getElementById('join-name').value.trim();
    if (!/^\d{6}$/.test(code)) return PartyUI.showError('join-error', 'Please enter a valid 6-digit party code.');
    if (!name) return PartyUI.showError('join-error', 'Please enter your name.');
    var btn = document.getElementById('join-btn');
    PartyUI.setLoading(btn, true);
    try {
      goToParty(await PartyAPI.join(code, name));
    } catch (err) {
      PartyUI.showError('join-error', err.message);
      PartyUI.setLoading(btn, false);
    }
  });
})();
