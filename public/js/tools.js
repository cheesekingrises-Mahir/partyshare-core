// Extra tools: CV ATS Checker works now (ats.js); the 31 tools below are
// Coming Soon placeholders — rendered as non-interactive cards, never as
// working buttons. Names come from the earlier PartyShare tool registry
// (first 31 of its 33 tools; Image Resize + Watermark Remover left out).
(function () {
  'use strict';
  var COMING_SOON = [
    ['Merge PDF', 'Combine PDFs into one', 'organize'], ['Split PDF', 'Split pages into files', 'organize'],
    ['Compress PDF', 'Make PDFs smaller', 'organize'], ['Rotate PDF', 'Rotate PDF pages', 'organize'],
    ['Organize PDF', 'Reorder PDF pages', 'organize'], ['Crop PDF', 'Trim PDF margins', 'organize'],
    ['Page Numbers', 'Add page numbers', 'organize'], ['Unlock PDF', 'Remove PDF password', 'organize'],
    ['Protect PDF', 'Add PDF protection', 'organize'], ['Repair PDF', 'Fix damaged PDFs', 'organize'],
    ['PDF to PDF/A', 'Archive-ready PDF copy', 'organize'],
    ['PDF to Word', 'Convert PDF to Word', 'convert'],
    ['PDF to PowerPoint', 'Convert PDF to slides', 'convert'],
    ['PDF to Excel', 'Convert PDF to sheets', 'convert'],
    ['Word to PDF', 'Convert Word to PDF', 'convert'],
    ['PowerPoint to PDF', 'Convert slides to PDF', 'convert'],
    ['Excel to PDF', 'Convert sheets to PDF', 'convert'],
    ['PDF to JPG', 'Turn pages into images', 'convert'], ['JPG to PDF', 'Turn images into a PDF', 'convert'],
    ['Scan to PDF', 'Scan documents to PDF', 'convert'], ['HTML to PDF', 'Convert web pages to PDF', 'convert'],
    ['PDF to Markdown', 'Convert PDF to Markdown', 'convert'],
    ['Edit PDF', 'Add text to a PDF', 'edit'], ['Sign PDF', 'Sign PDF documents', 'edit'],
    ['Watermark', 'Add a watermark', 'edit'], ['Redact PDF', 'Hide sensitive content', 'edit'],
    ['PDF Forms', 'Fill PDF form fields', 'edit'],
    ['OCR PDF', 'Extract text from scans', 'smart'], ['Compare PDF', 'Compare two PDFs', 'smart'],
    ['AI Summarizer', 'Summarize long documents', 'smart'], ['Translate PDF', 'Translate PDF documents', 'smart'],
  ];
  var CAT_LABEL = {
    organize: 'Organize', convert: 'Convert', edit: 'Edit', smart: 'Smart',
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
        '<span class="tool-name">' + esc(t[0]) + '</span>' +
        '<span class="tool-en">' + esc(t[1]) + ' · ' + esc(CAT_LABEL[t[2]]) + '</span>' +
        '<span class="soon-badge">Coming Soon</span></div>';
    }).join('');
    var count = document.getElementById('tools-count');
    if (count) count.textContent = COMING_SOON.length + ' tools coming soon';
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
        PartyUI.toast('That file is too large. .txt files can be up to 512 KB.', true);
        return;
      }
      f.text().then(function (text) {
        $('ats-cv').value = text;
        PartyUI.toast('CV loaded: ' + f.name);
      }).catch(function () { PartyUI.toast('Could not read that file.', true); });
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
      PartyUI.toast('Sample CV and job added — now check the score.');
    });
    btn.addEventListener('click', function () {
      var cv = $('ats-cv').value;
      var job = $('ats-job').value;
      if (!cv.trim()) {
        PartyUI.showError('ats-error', 'Paste your CV text first (or load a .txt file).');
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
      if (ringWrap) ringWrap.setAttribute('aria-label', 'ATS score ' + pct + ' / 100');
      $('ats-checks').innerHTML = r.checks.map(function (c) {
        return '<div class="ats-check' + (c.ok ? ' ok' : ' warn') + '">' +
          '<span class="ats-check-icon" aria-hidden="true">' + (c.ok ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v9"/><circle cx="12" cy="18" r=".5" fill="currentColor"/></svg>') + '</span>' +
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
        : '<li>All checks passed — great work!</li>';
      box.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    });
  }

  render();
  wireAts();
  window.PSTools = { comingSoon: COMING_SOON };
})();
