// Extra tools: CV ATS Checker works now (ats.js); the 31 tools below are
// Coming Soon placeholders — rendered as non-interactive cards, never as
// working buttons. Names come from the earlier PartyShare tool registry
// (first 31 of its 33 tools; Image Resize + Watermark Remover left out).
(function () {
  'use strict';
  var COMING_SOON = [
    ['Merge PDF', 'PDF জোড়া দিন', 'organize'], ['Split PDF', 'PDF ভাগ করুন', 'organize'],
    ['Compress PDF', 'PDF ছোট করুন', 'organize'], ['Rotate PDF', 'PDF ঘোরান', 'organize'],
    ['Organize PDF', 'পেজ সাজান', 'organize'], ['Crop PDF', 'PDF ক্রপ', 'organize'],
    ['Page Numbers', 'পেজ নম্বর', 'organize'], ['Unlock PDF', 'PDF আনলক', 'organize'],
    ['Protect PDF', 'PDF সুরক্ষা সিল', 'organize'], ['Repair PDF', 'PDF মেরামত', 'organize'],
    ['PDF to PDF/A', 'PDF/A কপি', 'organize'],
    ['PDF to Word', 'PDF থেকে Word', 'convert'],
    ['PDF to PowerPoint', 'PDF থেকে PowerPoint', 'convert'],
    ['PDF to Excel', 'PDF থেকে Excel', 'convert'],
    ['Word to PDF', 'Word থেকে PDF', 'convert'],
    ['PowerPoint to PDF', 'PowerPoint থেকে PDF', 'convert'],
    ['Excel to PDF', 'Excel থেকে PDF', 'convert'],
    ['PDF to JPG', 'PDF থেকে ছবি', 'convert'], ['JPG to PDF', 'ছবি থেকে PDF', 'convert'],
    ['Scan to PDF', 'স্ক্যান থেকে PDF', 'convert'], ['HTML to PDF', 'HTML থেকে PDF', 'convert'],
    ['PDF to Markdown', 'PDF থেকে Markdown', 'convert'],
    ['Edit PDF', 'PDF-এ লেখা যোগ', 'edit'], ['Sign PDF', 'PDF-এ সই', 'edit'],
    ['Watermark', 'ওয়াটারমার্ক', 'edit'], ['Redact PDF', 'কালো বাক্সে ঢাকুন', 'edit'],
    ['PDF Forms', 'PDF ফর্ম ফিল্ড', 'edit'],
    ['OCR PDF', 'OCR — ছবি থেকে লেখা', 'smart'], ['Compare PDF', 'দুই PDF তুলনা', 'smart'],
    ['AI Summarizer', 'সারসংক্ষেপ', 'smart'], ['Translate PDF', 'অনুবাদ', 'smart'],
  ];
  var CAT_LABEL = {
    organize: 'PDF সাজানো', convert: 'রূপান্তর', edit: 'সম্পাদনা', smart: 'স্মার্ট',
  };
  var CAT_ICON = {
    organize: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    convert: '<path d="M17 3l4 4-4 4"/><path d="M21 7H9"/><path d="m7 21-4-4 4-4"/><path d="M3 17h12"/>',
    edit: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>',
    smart: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/><circle cx="12" cy="12" r="3.2"/>',
  };

  function esc(v) { return window.PartyUI ? PartyUI.esc(v) : String(v); }

  function render() {
    var grid = document.getElementById('tools-grid');
    if (!grid) return;
    grid.innerHTML = COMING_SOON.map(function (t) {
      return '<div class="tool-card soon" aria-disabled="true">' +
        '<span class="tool-tile cat-' + t[2] + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        CAT_ICON[t[2]] + '</svg></span>' +
        '<span class="tool-name">' + esc(t[1]) + '</span>' +
        '<span class="tool-en">' + esc(t[0]) + ' · ' + esc(CAT_LABEL[t[2]]) + '</span>' +
        '<span class="soon-badge">শীঘ্রই আসছে · Coming Soon</span></div>';
    }).join('');
    var count = document.getElementById('tools-count');
    if (count) count.textContent = COMING_SOON.length + 'টি টুল শীঘ্রই আসছে';
  }

  // ---- ATS checker UI ----
  function $(id) { return document.getElementById(id); }
  function wireAts() {
    var btn = $('ats-check-btn');
    if (!btn || !window.PSATS) return;
    var fileInput = $('ats-cv-file');
    $('ats-cv-file-btn').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      if (f.size > 512 * 1024) {
        PartyUI.toast('ফাইল অনেক বড়। .txt ফাইল সর্বোচ্চ 512 KB।', true);
        return;
      }
      f.text().then(function (text) {
        $('ats-cv').value = text;
        PartyUI.toast('CV লোড হয়েছে: ' + f.name);
      }).catch(function () { PartyUI.toast('ফাইল পড়া যায়নি।', true); });
    });
    $('ats-sample-btn').addEventListener('click', function () {
      $('ats-cv').value = [
        'Rahim Uddin', 'rahim@example.com | +880 1712-345678 | github.com/rahim',
        '', 'Summary', 'Frontend developer with 3 years building web apps in JavaScript and React.',
        '', 'Experience', 'Frontend Developer, TechBD (2022-2025)',
        '- Built React dashboard used by 5000 users, improved load time by 40%',
        '- Led a team of 4 members, delivered 12 projects',
        '', 'Skills', 'JavaScript, React, HTML, CSS, Git, REST API',
        '', 'Education', 'BSc in Computer Science, University of Dhaka (2018-2022)',
        '', 'Projects', 'PartyShare - real-time file sharing app',
      ].join('\n');
      $('ats-job').value = 'We need a Frontend Developer skilled in JavaScript, React, ' +
        'TypeScript, HTML, CSS, Git and REST API. Experience with testing and ' +
        'responsive design preferred. You will build dashboards for our users.';
      PartyUI.toast('নমুনা CV ও জব বসানো হয়েছে — এখন স্কোর দেখুন।');
    });
    btn.addEventListener('click', function () {
      var cv = $('ats-cv').value;
      var job = $('ats-job').value;
      if (!cv.trim()) {
        PartyUI.showError('ats-error', 'আগে আপনার CV-র লেখা বসান (বা .txt ফাইল দিন)।');
        $('ats-cv').focus();
        return;
      }
      PartyUI.showError('ats-error', '');
      var r = PSATS.analyze(cv, job);
      var box = $('ats-result');
      box.hidden = false;
      var pct = r.score;
      $('ats-grade').textContent = r.grade;
      var ring = $('ats-ring-fill');
      var circumference = 2 * Math.PI * 52;
      ring.style.strokeDasharray = circumference;
      var reduceMotion = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var numEl = $('ats-score-num');
      if (reduceMotion) {
        numEl.textContent = pct;
        ring.style.strokeDashoffset = circumference * (1 - pct / 100);
      } else {
        ring.style.strokeDashoffset = circumference;
        var start = null;
        var step = function (ts) {
          if (!start) start = ts;
          var t = Math.min(1, (ts - start) / 900);
          numEl.textContent = Math.round(pct * (1 - Math.pow(1 - t, 3)));
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(function () {
          ring.style.strokeDashoffset = circumference * (1 - pct / 100);
          requestAnimationFrame(step);
        });
      }
      var top = box.querySelector('.ats-result-top');
      if (top) { top.classList.remove('pop'); void top.offsetWidth; top.classList.add('pop'); }
      var ringColor = pct >= 60 ? '#059669' : pct >= 40 ? '#d97706' : '#dc2626';
      ring.style.stroke = ringColor;
      ring.style.filter = 'drop-shadow(0 4px 10px ' + ringColor + '59)';
      var ringWrap = box.querySelector('.ats-ring-wrap');
      if (ringWrap) ringWrap.setAttribute('aria-label', 'ATS স্কোর ' + pct + ' / ১০০');
      $('ats-checks').innerHTML = r.checks.map(function (c) {
        return '<div class="ats-check' + (c.ok ? ' ok' : ' warn') + '">' +
          '<span class="ats-check-icon" aria-hidden="true">' + (c.ok ? '✓' : '!') + '</span>' +
          '<span class="ats-check-label">' + esc(c.label) + '</span>' +
          '<span class="ats-check-pts">' + c.points + '/' + c.max + '</span></div>';
      }).join('');
      function chips(list, cls) {
        return list.length
          ? list.map(function (k) {
            return '<span class="kw-chip ' + cls + '">' + esc(k) + '</span>';
          }).join('')
          : '<span class="muted">—</span>';
      }
      $('ats-matched').innerHTML = chips(r.matchedKeywords, 'hit');
      $('ats-missing').innerHTML = chips(r.missingKeywords, 'miss');
      $('ats-suggestions').innerHTML = r.suggestions.length
        ? r.suggestions.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('')
        : '<li>সব চেক পাস করেছে — দারুণ!</li>';
      box.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    });
  }

  render();
  wireAts();
  window.PSTools = { comingSoon: COMING_SOON };
})();
