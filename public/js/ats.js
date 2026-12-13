// CV ATS Checker — deterministic, rule-based scoring in the browser.
// No AI, no network: the CV text never leaves the device. Same file is
// unit-tested from Node (module.exports at the bottom).
(function (global) {
  'use strict';

  var STOPWORDS = {};
  ('the and for with you your are will our this that from have has been ' +
   'work working team ability able skills experience years year job role ' +
   'candidate should must including include includes required requirements need needs ' +
   'responsibilities qualifications preferred plus strong good excellent ' +
   'knowledge understanding using use used day days all any per etc who ' +
   'what when where which while about into over under more most other ' +
   'such than then them they their there these those within across also ' +
   'well high level levels ensure support help build building develop ' +
   'development design design.').split(/\s+/).forEach(function (w) {
    if (w) STOPWORDS[w.replace(/[^a-z]/g, '')] = true;
  });

  var SECTION_PATTERNS = [
    { id: 'summary', label: 'Summary / Profile', re: /\b(summary|profile|objective|about me)\b/i },
    { id: 'experience', label: 'Experience', re: /\b(experience|employment|work history|career)\b/i },
    { id: 'education', label: 'Education', re: /\b(education|academic|university|college|degree|bachelor|master)\b/i },
    { id: 'skills', label: 'Skills', re: /\b(skills|technologies|tech stack|competencies|expertise)\b/i },
    { id: 'projects', label: 'Projects', re: /\b(projects|portfolio)\b/i },
  ];

  function words(text) {
    return String(text || '').toLowerCase()
      .replace(/[^a-z0-9+#. ]+/g, ' ')
      .split(/\s+/)
      .map(function (w) { return w.replace(/^\.+|\.+$/g, ''); })
      .filter(function (w) { return w.length > 1; });
  }

  // Job keywords: meaningful words (len>=3, not stopword) ranked by how
  // often the job description repeats them, plus known tech-ish tokens
  // (containing + # . or digits, e.g. c++, node.js, html5).
  var SHORT_TECH = { go: 1, ai: 1, ml: 1, ui: 1, ux: 1, qa: 1, hr: 1, c: 1, r: 1 };
  function jobKeywords(jobText, limit) {
    var counts = {};
    words(jobText).forEach(function (w) {
      var techy = /[+#]/.test(w) || /\d/.test(w) ||
        (w.indexOf('.') > 0 && w.length > 2) || SHORT_TECH[w];
      if (!techy && (w.length < 3 || STOPWORDS[w])) return;
      if (STOPWORDS[w]) return;
      counts[w] = (counts[w] || 0) + 1;
    });
    return Object.keys(counts)
      .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); })
      .slice(0, limit || 40);
  }

  function analyze(cvText, jobText) {
    var cv = String(cvText || '');
    var job = String(jobText || '');
    var cvLower = ' ' + cv.toLowerCase() + ' ';
    var suggestions = [];
    var checks = [];

    function check(id, label, ok, points, max, hint) {
      checks.push({ id: id, label: label, ok: !!ok, points: points, max: max });
      if (!ok && hint) suggestions.push(hint);
      return points;
    }

    // --- Contact (10) ---
    var hasEmail = /[^\s@]+@[^\s@]+\.[^\s@]+/.test(cv);
    var hasPhone = /(\+?\d[\d\s-]{7,}\d)/.test(cv);
    var hasLink = /(linkedin\.com|github\.com|https?:\/\/)/i.test(cv);
    var contactPts = (hasEmail ? 4 : 0) + (hasPhone ? 3 : 0) + (hasLink ? 3 : 0);
    check('contact', 'Contact info (email, phone, LinkedIn/GitHub)',
      hasEmail && hasPhone, contactPts, 10,
      'Add your contact details: email' + (hasEmail ? '' : ' (missing)') +
      ', phone number' + (hasPhone ? '' : ' (missing)') +
      ', and a LinkedIn/GitHub link.');

    // --- Sections (20) ---
    var foundSections = SECTION_PATTERNS.filter(function (s) { return s.re.test(cv); });
    var missingSections = SECTION_PATTERNS.filter(function (s) { return !s.re.test(cv); });
    var sectionPts = Math.round((foundSections.length / SECTION_PATTERNS.length) * 20);
    check('sections', 'Standard sections (' + foundSections.length + '/' +
      SECTION_PATTERNS.length + ')', missingSections.length === 0, sectionPts, 20,
      'Add these sections: ' +
      missingSections.map(function (s) { return s.label; }).join(', ') +
      ' — ATS systems look for these headings.');

    // --- Keyword match vs job description (40) ---
    var keywords = jobKeywords(job, 40);
    var matched = [], missing = [];
    // Whole-token match: "java" must not match inside "javascript".
    // Token set from the CV keeps c++ / node.js style keywords intact.
    var cvTokens = {};
    words(cv).forEach(function (w) { cvTokens[w] = true; });
    keywords.forEach(function (k) {
      var hit = !!cvTokens[k] ||
        new RegExp('(^|[^a-z0-9+#.])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
          '([^a-z0-9+#.]|$)').test(cvLower);
      (hit ? matched : missing).push(k);
    });
    var keywordPts = keywords.length
      ? Math.round((matched.length / keywords.length) * 40) : 0;
    check('keywords', 'Job keyword match (' + matched.length + '/' + keywords.length + ')',
      keywords.length > 0 && matched.length / keywords.length >= 0.6,
      keywordPts, 40,
      keywords.length
        ? 'These job keywords are missing from your CV — add them to your experience/skills where they are true: ' +
          missing.slice(0, 12).join(', ')
        : 'Paste a job description to get a keyword-match score.');

    // --- Quantified achievements (10) ---
    var numbers = (cv.match(/\d+(\.\d+)?\s*(%|percent|users|clients|projects|members|people|tk|bdt|\$|x\b)/gi) || []).length;
    var bulletLines = (cv.match(/^\s*[-•*]/gm) || []).length;
    var achievePts = Math.min(6, numbers * 2) + (bulletLines >= 3 ? 4 : bulletLines);
    check('achievements', 'Quantified achievements + bullet points',
      numbers >= 2 && bulletLines >= 3, achievePts, 10,
      'Quantify your achievements (e.g. "30% faster", "500+ users") and use bullet points.');

    // --- Length / readability (10) ---
    var wordCount = cv.trim() ? cv.trim().split(/\s+/).length : 0;
    var lengthPts = wordCount >= 250 && wordCount <= 900 ? 6
      : (wordCount >= 120 && wordCount < 250) || (wordCount > 900 && wordCount <= 1300) ? 4
      : wordCount > 0 ? 2 : 0;
    var longLines = cv.split('\n').filter(function (l) { return l.length > 220; }).length;
    var readPts = longLines === 0 ? 4 : longLines <= 3 ? 2 : 0;
    check('length', 'Length & readability (' + wordCount + ' words)',
      lengthPts >= 6 && readPts >= 4, lengthPts + readPts, 10,
      wordCount < 250
        ? 'Your CV is quite short (' + wordCount + ' words). Expand your experience and skills (aim for 250–900 words).'
        : wordCount > 900
          ? 'Your CV is quite long (' + wordCount + ' words). Trim it to 1–2 pages.'
          : 'Break very long lines into shorter sentences.');

    // --- Formatting safety (10) ---
    var weirdChars = (cv.match(/[�\uFFFD]/g) || []).length;
    var hasDates = /\b(19|20)\d{2}\b/.test(cv);
    var formatPts = (weirdChars === 0 ? 4 : 0) + (hasDates ? 3 : 0) +
      (/\t{3,}|\s{8,}/.test(cv) ? 0 : 3);
    check('format', 'ATS-safe formatting (dates, no broken characters)',
      weirdChars === 0 && hasDates, formatPts, 10,
      'Add years to each role/education entry (e.g. 2022–2024); ATS cannot read text inside tables, columns or images.');

    var score = checks.reduce(function (sum, c) { return sum + c.points; }, 0);
    var grade = score >= 80 ? 'Excellent' : score >= 60 ? 'Good'
      : score >= 40 ? 'Fair — needs improvement' : 'Weak — plenty to fix';

    return {
      score: score, maxScore: 100, grade: grade,
      checks: checks, suggestions: suggestions,
      matchedKeywords: matched, missingKeywords: missing,
      foundSections: foundSections.map(function (s) { return s.label; }),
      missingSections: missingSections.map(function (s) { return s.label; }),
      wordCount: wordCount,
      contact: { email: hasEmail, phone: hasPhone, link: hasLink },
    };
  }

  var api = { analyze: analyze, jobKeywords: jobKeywords };
  global.PSATS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
