// Party room: WhatsApp-like session. Polling every 2s renders members /
// chat bubbles / files-by-sharer / code files (+ live comments in viewer).
(function () {
  var session = PartyAPI.getSession();
  if (!session || !session.code || !session.token) {
    location.replace('/');
    return;
  }
  var esc = PartyUI.esc;
  var blobUrls = {};       // shareId -> object URL (image previews, cached)
  var codeCache = {};      // codeId -> full codeFile (with content)
  var lastShareCount = -1;
  var previewShare = null;
  var viewerCodeId = null; // currently open code file in viewer
  var folderFilter = 'all'; // 'all' | 'unfiled' | folderId (survives polls)
  var lastCommentSig = '';
  var stopped = false;
  var AVATAR_COLORS = [
    'linear-gradient(135deg,#4338ca,#0d9488)', 'linear-gradient(135deg,#2563eb,#06b6d4)',
    'linear-gradient(135deg,#059669,#65a30d)', 'linear-gradient(135deg,#b45309,#d97706)',
    'linear-gradient(135deg,#4f46e5,#2563eb)', 'linear-gradient(135deg,#0f766e,#14b8a6)',
  ];
  function avatarHtml(name, id, small) {
    var key = String(id || name || '?');
    var h = 0;
    for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    var initial = esc((name || '?').trim().charAt(0) || '?');
    return '<div class="avatar' + (small ? ' sm' : '') + '" aria-hidden="true" style="background:' +
      AVATAR_COLORS[h % AVATAR_COLORS.length] + '">' + initial + '</div>';
  }
  var bnNum = PartyUI.bnNum;
  function $(id) { return document.getElementById(id); }

  $('party-code').textContent = session.code;
  $('invite-code-text').textContent = session.code;

  function applyConfig(cfg) {
    if (!cfg) return;
    PartyAPI.setConfig(cfg);
    if (cfg.maxUploadBytes) {
      document.querySelectorAll('[data-upload-limit]').forEach(function (el) {
        el.textContent = PartyAPI.formatMB(cfg.maxUploadBytes);
      });
    }
    if (cfg.maxCodeBytes) {
      document.querySelectorAll('[data-code-limit]').forEach(function (el) {
        el.textContent = Math.round(cfg.maxCodeBytes / 1024) + ' KB';
      });
    }
    if (cfg.codeLanguages) fillLanguages(cfg.codeLanguages);
  }
  var languagesFilled = false;
  function fillLanguages(list) {
    if (languagesFilled || !list || !list.length) return;
    languagesFilled = true;
    var sel = $('code-language');
    list.forEach(function (lang) {
      var opt = document.createElement('option');
      opt.value = lang; opt.textContent = lang;
      sel.appendChild(opt);
    });
  }
  PartyAPI.getConfig().then(applyConfig);
  $(session.isHost ? 'end-btn' : 'leave-btn').hidden = false;

  document.querySelectorAll('.js-copy-code').forEach(function (b) {
    b.addEventListener('click', function () {
      PartyUI.copyText(session.code, 'Party code copied: ' + session.code, b);
    });
  });
  document.querySelectorAll('.js-copy-invite').forEach(function (b) {
    b.addEventListener('click', function () {
      PartyUI.copyText(location.origin + '/?code=' + encodeURIComponent(session.code),
        'Invite link copied!', b);
    });
  });

  // ---- Mobile tabs + side tabs (files | code) ----
  function showPanel(name) {
    ['chat', 'members', 'files'].forEach(function (n) {
      $('panel-' + n).classList.toggle('active', n === name);
    });
    document.querySelectorAll('.party-tabs button').forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (name === 'chat') scrollFeedBottom(false);
  }
  document.querySelectorAll('.party-tabs button').forEach(function (b) {
    b.addEventListener('click', function () { showPanel(b.getAttribute('data-tab')); });
  });
  function showSide(name) {
    $('side-files').hidden = name !== 'files';
    $('side-code').hidden = name !== 'code';
    document.querySelectorAll('.side-tabs button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-side') === name);
    });
  }
  document.querySelectorAll('.side-tabs button').forEach(function (b) {
    b.addEventListener('click', function () { showSide(b.getAttribute('data-side')); });
  });

  function scrollFeedBottom(smooth) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) smooth = false;
    var feed = $('feed');
    feed.scrollTo({ top: feed.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }

  // ---- Render ----
  var lastRenderSig = '';
  function render(party) {
    var sig = JSON.stringify([party.members, party.shares, party.codeFiles,
      party.folders, party.storage, folderFilter, viewerCodeId,
      Object.keys(blobUrls).filter(function (k) { return k.indexOf(':') === -1; }),
      Math.floor(Date.now() / 60000)]);
    if (sig === lastRenderSig) { window.__lastParty = party; return; }
    lastRenderSig = sig;
    $('seats').textContent = bnNum(party.memberCount) + '/' + bnNum(party.maxMembers)  + ' people';
    $('members-count').textContent = '(' + bnNum(party.memberCount) + '/' + bnNum(party.maxMembers) + ')';
    $('members-tab-count').textContent = '(' + bnNum(party.memberCount) + ')';
    if (party.maxUploadBytes) applyConfig({ maxUploadBytes: party.maxUploadBytes });
    if (party.expiresAt) {
      var leftMs = Date.parse(party.expiresAt) - Date.now();
      var leftH = Math.max(0, Math.floor(leftMs / 3600000));
      var leftM = Math.max(0, Math.floor((leftMs % 3600000) / 60000));
      var exp = bnNum(leftH) + 'h ' + bnNum(leftM) + 'm left · until ' +
        PartyUI.formatTime(party.expiresAt);
      $('party-expiry').textContent = exp;
      $('party-expiry-2').textContent = 'Party open for ' + exp;
    }
    document.querySelectorAll('[data-max-members]').forEach(function (el) {
      el.textContent = bnNum(party.maxMembers);
    });
    var shown = party.members.slice(0, 5);
    $('avatar-stack').innerHTML = shown.map(function (m) {
      return avatarHtml(m.name, m.id, true);
    }).join('') + (party.members.length > 5
      ? '<span class="badge badge-you" style="margin-left:4px">+' +
        bnNum(party.members.length - 5) + '</span>' : '');
    renderQuota(party);
    renderFolders(party);

    $('members').innerHTML = party.members.map(function (m) {
      return '<div class="member">' + avatarHtml(m.name, m.id, false) +
        '<div style="min-width:0"><div class="nm">' + esc(m.name) +
        (m.id === session.memberId ? ' <span class="badge badge-you">You</span>' : '') +
        (m.isHost ? ' <span class="badge badge-host">Host</span>' : '') +
        '</div><div class="sub">' + (m.isHost ? 'Host' : 'Member') +
        ' · Joined ' + esc(PartyUI.formatTime(m.joinedAt)) + '</div></div></div>';
    }).join('') || '<div class="empty">No one here yet</div>';

    renderFeed(party);
    renderFiles(party);
    renderCodeFiles(party);
    if (viewerCodeId) renderViewerChrome(party);
    window.__lastParty = party;
  }

  function renderQuota(party) {
    var st = party.storage;
    if (!st) return;
    var pct = st.quotaBytes ? Math.min(100, (st.usedBytes / st.quotaBytes) * 100) : 0;
    $('quota-nums').textContent = PartyUI.formatSize(st.usedBytes) + ' / ' +
      PartyUI.formatSize(st.quotaBytes);
    $('quota-sub').textContent = '' + PartyUI.formatSize(st.remainingBytes) +
      ' remaining · files + code + messages';
    var fill = $('quota-fill');
    fill.style.width = pct + '%';
    fill.className = 'quota-fill' + (pct >= 95 ? ' full' : pct >= 80 ? ' warn' : '');
    $('quota-bar').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('composer-quota').textContent = 'Space left: ' + PartyUI.formatSize(st.remainingBytes);
  }

  var FOLDER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
  function folderName(party, id) {
    var f = (party.folders || []).find(function (x) { return x.id === id; });
    return f ? f.name : '';
  }
  function renderFolders(party) {
    var folders = party.folders || [];
    if (folderFilter !== 'all' && folderFilter !== 'unfiled' &&
        !folders.some(function (f) { return f.id === folderFilter; })) {
      folderFilter = 'all'; // folder was deleted by someone else
    }
    var fileShares = party.shares.filter(function (x) {
      return x.type === 'file' || x.type === 'image';
    });
    var unfiledCount = fileShares.filter(function (x) { return !x.folderId; }).length +
      (party.codeFiles || []).filter(function (x) { return !x.folderId; }).length;
    var total = fileShares.length + (party.codeFiles || []).length;
    function chip(value, label, count, actions) {
      return '<span class="folder-chip' + (folderFilter === value ? ' active' : '') +
        '"><button type="button" class="folder-chip-main" data-folder-filter="' +
        esc(value) + '">' + FOLDER_SVG + esc(label) +
        ' <span class="cnt">' + bnNum(count) + '</span></button>' +
        (actions || '') + '</span>';
    }
    $('folder-chips').innerHTML =
      chip('all', 'All', total) + chip('unfiled', 'Unfiled', unfiledCount) +
      folders.map(function (f) {
        var mine = f.createdById === session.memberId || session.isHost;
        var actions = mine
          ? '<span class="folder-actions">' +
            '<button type="button" data-folder-rename="' + esc(f.id) +
            '" aria-label="Rename folder"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg></button>' +
            '<button type="button" data-folder-delete="' + esc(f.id) +
            '" aria-label="Delete folder"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></span>'
          : '';
        return chip(f.id, f.name, f.fileCount + f.codeCount, actions);
      }).join('');
    var label = folderFilter === 'all' ? '(All)'
      : folderFilter === 'unfiled' ? '(Unfiled)'
      : '(' + folderName(party, folderFilter) + ')';
    $('files-filter-label').textContent = label;
    $('code-filter-label').textContent = label;
    // Code-dialog folder select keeps its value across polls
    var sel = $('code-folder');
    var current = sel.value;
    sel.innerHTML = '<option value="">Unfiled</option>' +
      folders.map(function (f) {
        return '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>';
      }).join('');
    sel.value = folders.some(function (f) { return f.id === current; }) ? current : '';
  }
  function inFolder(item) {
    if (folderFilter === 'all') return true;
    if (folderFilter === 'unfiled') return !item.folderId;
    return item.folderId === folderFilter;
  }
  function moveSelect(kind, id, currentFolderId, party) {
    return '<select class="move-select" data-move-kind="' + kind +
      '" data-move-id="' + esc(id) + '" aria-label="Move to folder">' +
      '<option value="">Unfiled</option>' +
      (party.folders || []).map(function (f) {
        return '<option value="' + esc(f.id) + '"' +
          (f.id === currentFolderId ? ' selected' : '') + '>' + esc(f.name) + '</option>';
      }).join('') + '</select>';
  }

  function renderFeed(party) {
    var feed = $('feed');
    var prevScroll = feed.scrollTop;
    var nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 140;
    if (!party.shares.length) {
      feed.innerHTML = '<div class="empty">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
        '<div>Nothing shared yet. Send the first message, image, file or code!</div></div>';
    } else {
      feed.innerHTML = party.shares.map(function (s) {
        var own = s.senderId === session.memberId;
        var meta = '<div class="msg-meta">' + (own ? 'You' : esc(s.senderName)) +
          ' <span class="msg-time">· ' + esc(PartyUI.formatTime(s.createdAt)) + '</span></div>';
        var inner = meta;
        if (s.type === 'text') {
          inner += '<div class="txt">' + esc(s.text) + '</div>' +
            '<div class="bubble-actions"><button class="btn btn-ghost btn-small" data-copy="' +
            esc(s.id) + '">Copy</button></div>';
        } else if (s.type === 'image') {
          var src = blobUrls[s.id] || '';
          inner += (src
            ? '<img class="preview" data-preview="' + esc(s.id) + '" src="' + src + '" alt="' + esc(s.filename) + '">'
            : '<div class="muted">Loading image…</div>') +
            '<div class="file-name">' + esc(s.filename) + ' <span class="muted">(' +
            esc(PartyUI.formatSize(s.size)) + ')</span></div>' +
            '<div class="bubble-actions">' +
            '<button class="btn btn-small" data-preview="' + esc(s.id) + '">Preview</button>' +
            '<button class="btn btn-ghost btn-small" data-download="' + esc(s.id) + '">Download</button></div>';
        } else if (s.type === 'code') {
          var cf = (party.codeFiles || []).find(function (f) { return f.id === s.codeId; });
          inner += '<button type="button" class="file-card" data-open-code="' + esc(s.codeId) + '">' +
            '<span class="file-icon code"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg></span>' +
            '<span class="file-main"><span class="file-name" style="font-family:var(--mono)">' +
            esc(s.displayName || s.filename) + '</span>' +
            '<span class="file-sub" style="display:block">' +
            '<span class="badge lang-badge">' + esc(s.language || 'text') + '</span> ' +
            (cf ? esc(PartyUI.formatSize(cf.size)) + ' · ' + bnNum(cf.commentCount) + ' comments · ' : '') +
            'Click to open</span></span></button>';
        } else {
          inner += '<div class="file-card" style="cursor:default">' +
            '<span class="file-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span>' +
            '<span class="file-main"><span class="file-name">' + esc(s.filename) + '</span>' +
            '<span class="file-sub" style="display:block">' + esc(PartyUI.formatSize(s.size)) + '</span></span></div>' +
            '<div class="bubble-actions">' +
            '<button class="btn btn-small" data-preview="' + esc(s.id) + '">Preview</button>' +
            '<button class="btn btn-ghost btn-small" data-download="' + esc(s.id) + '">Download</button></div>';
        }
        return '<div class="msg' + (own ? ' own' : '') + '">' +
          (own ? '' : avatarHtml(s.senderName, s.senderId, true)) +
          '<div class="msg-bubble">' + inner + '</div></div>';
      }).join('');
    }
    party.shares.forEach(function (s) {
      if (s.type === 'image' && !blobUrls[s.id] && !blobUrls[s.id + ':loading']) {
        blobUrls[s.id + ':loading'] = true;
        PartyAPI.downloadBlob(session, s.id, true).then(function (blob) {
          blobUrls[s.id] = URL.createObjectURL(blob);
          delete blobUrls[s.id + ':loading'];
          if (!stopped && window.__lastParty) render(window.__lastParty);
        }).catch(function () { delete blobUrls[s.id + ':loading']; });
      }
    });
    if (party.shares.length !== lastShareCount) {
      var first = lastShareCount === -1;
      if (!first && party.shares.length > lastShareCount) {
        var lastMsg = feed.querySelector('.msg:last-child .msg-bubble');
        if (lastMsg) lastMsg.classList.add('msg-new');
      }
      lastShareCount = party.shares.length;
      // Jump on first load; afterwards only if user was near the bottom
      // (don't yank them away while reading older messages).
      if (first || nearBottom) scrollFeedBottom(!first);
      else feed.scrollTop = prevScroll;
    } else {
      feed.scrollTop = prevScroll;
    }
  }

  function renderFiles(party) {
    var allFileShares = party.shares.filter(function (s) { return s.type === 'file' || s.type === 'image'; });
    var fileShares = allFileShares.filter(inFolder);
    var codeCount = (party.codeFiles || []).length;
    $('code-count').textContent = codeCount ? '(' + bnNum(codeCount) + ')' : '';
    $('files-tab-count').textContent =
      (allFileShares.length + codeCount) ? '(' + bnNum(allFileShares.length + codeCount) + ')' : '';
    var filesEl = $('files');
    if (!fileShares.length) {
      filesEl.innerHTML = '<div class="empty">' +
        (folderFilter === 'all' ? 'No files yet'
          : 'No files in this folder yet. Upload while it is selected and files will land here.') +
        '</div>';
      return;
    }
    var groups = {};
    var order = [];
    fileShares.forEach(function (s) {
      var key = s.senderId || s.senderName; // group by id: same names stay separate
      if (!groups[key]) { groups[key] = { name: s.senderName, id: s.senderId, items: [] }; order.push(key); }
      groups[key].items.push(s);
    });
    filesEl.innerHTML = order.map(function (key) {
      return '<div class="group-title">' + avatarHtml(groups[key].name, groups[key].id, true) +
        esc(groups[key].name) + ' <span class="muted">(' + bnNum(groups[key].items.length) + ')</span></div>' +
        groups[key].items.map(function (s) {
          return '<div class="mini-file"><span class="file-main"><span class="file-name">' +
            esc(s.filename) + '</span> <span class="muted">(' +
            esc(PartyUI.formatSize(s.size)) + ')</span>' +
            (s.folderId ? ' <span class="folder-tag">' + esc(folderName(party, s.folderId)) + '</span>' : '') +
            '</span>' + moveSelect('file', s.id, s.folderId, party) +
            '<button class="btn btn-ghost btn-small" data-download="' + esc(s.id) + '">Download</button></div>';
        }).join('');
    }).join('');
  }

  function renderCodeFiles(party) {
    var list = (party.codeFiles || []).filter(inFolder);
    var el = $('code-files');
    if (!list.length) {
      el.innerHTML = '<div class="empty">' +
        (folderFilter === 'all'
          ? 'No code files yet. Share one with the &lt;/&gt; Code button.'
          : 'No code in this folder yet. Choose it when sharing code, or move items from the All view.') +
        '</div>';
      return;
    }
    el.innerHTML = list.map(function (f) {
      return '<div class="code-card' + (f.id === viewerCodeId ? ' active' : '') + '">' +
        '<button type="button" class="code-card-main" data-open-code="' + esc(f.id) + '">' +
        '<span class="file-icon code"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg></span>' +
        '<span class="file-main"><span class="file-name" style="font-family:var(--mono)">' +
        esc(f.displayName) + '</span>' +
        '<span class="file-sub" style="display:block">' +
        '<span class="badge lang-badge">' + esc(f.language) + '</span> ' +
        esc(f.senderName) + ' · ' + esc(PartyUI.formatTime(f.createdAt)) +
        ' · ' + bnNum(f.commentCount) + ' comments' +
        (f.folderId ? ' <span class="folder-tag">' + esc(folderName(party, f.folderId)) + '</span>' : '') +
        '</span></span></button>' +
        moveSelect('code', f.id, f.folderId, party) + '</div>';
    }).join('');
  }

  async function refresh() {
    if (stopped) return;
    try {
      var data = await PartyAPI.state(session);
      PartyUI.showError('party-error', '');
      if (data.config) applyConfig(data.config);
      render(data.party);
    } catch (err) {
      if (err.status === 401 || err.status === 404) {
        stopped = true;
        PartyUI.showError('party-error', err.message + ' Returning home…');
        PartyAPI.clearSession();
        setTimeout(function () { location.href = '/'; }, 2200);
      } else {
        PartyUI.showError('party-error', err.message + ' Retrying…');
      }
    }
  }
  refresh();
  var pollTimer = setInterval(refresh, 2000);

  // ---- Send text (Enter / button), auto-resize, paste files ----
  var input = $('message-input');
  function autoResize(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 140) + 'px';
  }
  input.addEventListener('input', function () { autoResize(input); });
  async function sendText() {
    var text = input.value.trim();
    if (!text) { PartyUI.toast('Write something first, then send.', true); input.focus(); return; }
    var btn = $('send-btn');
    PartyUI.setLoading(btn, true);
    try {
      await PartyAPI.message(session, text);
      input.value = '';
      autoResize(input);
      lastShareCount = -1; // force scroll to own new message
      await refresh();
    } catch (err) {
      PartyUI.toast(err.message, true);
    } finally { PartyUI.setLoading(btn, false); input.focus(); }
  }
  $('send-btn').addEventListener('click', sendText);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
  });
  document.addEventListener('paste', function (e) {
    var files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) { e.preventDefault(); uploadFiles(files); }
  });

  // ---- Upload image/file (buttons, drag-drop, paste) ----
  async function uploadFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    for (var i = 0; i < files.length; i++) {
      try {
        PartyUI.toast('Uploading: ' + files[i].name);
        var targetFolder = (folderFilter !== 'all' && folderFilter !== 'unfiled')
          ? folderFilter : null;
        await PartyAPI.uploadFile(session, files[i], targetFolder);
        PartyUI.toast('Shared: ' + files[i].name +
          (targetFolder && window.__lastParty
            ? ' (' + folderName(window.__lastParty, targetFolder)  + ' folder)' : ''));
      } catch (err) {
        PartyUI.toast(err.message, true);
      }
    }
    if (files.length) { lastShareCount = -1; refresh(); }
  }
  var imageInput = $('image-input');
  var fileInput = $('file-input');
  $('attach-image-btn').addEventListener('click', function () { imageInput.click(); });
  $('attach-file-btn').addEventListener('click', function () { fileInput.click(); });
  imageInput.addEventListener('change', function () { uploadFiles(imageInput.files); imageInput.value = ''; });
  fileInput.addEventListener('change', function () { uploadFiles(fileInput.files); fileInput.value = ''; });

  var overlay = $('drop-overlay');
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    e.preventDefault(); dragDepth++; overlay.className = 'drop-overlay on';
  });
  window.addEventListener('dragleave', function (e) {
    e.preventDefault(); dragDepth--;
    if (dragDepth <= 0) { dragDepth = 0; overlay.className = 'drop-overlay'; }
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault(); dragDepth = 0; overlay.className = 'drop-overlay';
    if (e.dataTransfer && e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
  });

  // ---- Code dialog ----
  var EXT_LANG = {
    py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript',
    html: 'html', htm: 'html', css: 'css', java: 'java', c: 'c', cpp: 'cpp',
    cs: 'csharp', php: 'php', rb: 'ruby', go: 'go', rs: 'rust', sql: 'sql',
    sh: 'bash', json: 'json', xml: 'xml', md: 'markdown', kt: 'kotlin',
    swift: 'swift', dart: 'dart', txt: 'text',
  };
  function openCodeDialog() {
    PartyUI.showError('code-error', '');
    if (folderFilter !== 'all' && folderFilter !== 'unfiled') {
      $('code-folder').value = folderFilter;
    }
    $('code-dialog').className = 'modal on';
    setTimeout(function () { $('code-filename').focus(); }, 50);
  }
  function closeCodeDialog() { $('code-dialog').className = 'modal'; }
  $('code-btn').addEventListener('click', openCodeDialog);
  $('code-btn-2').addEventListener('click', openCodeDialog);
  $('code-dialog-close').addEventListener('click', closeCodeDialog);
  $('code-cancel-btn').addEventListener('click', closeCodeDialog);
  $('code-dialog').addEventListener('click', function (e) { if (e.target === this) closeCodeDialog(); });
  $('code-filename').addEventListener('input', function () {
    var ext = ($('code-filename').value.split('.').pop() || '').toLowerCase();
    var sel = $('code-language');
    if (sel.value === 'auto' && EXT_LANG[ext]) {
      $('code-size-note').textContent = 'Auto language: ' + EXT_LANG[ext];
    }
  });
  $('code-content').addEventListener('input', function () {
    var bytes = new Blob([$('code-content').value]).size;
    $('code-size-note').textContent = bytes ? 'Size: ' + PartyUI.formatSize(bytes) : '';
  });
  $('code-content').addEventListener('keydown', function (e) {
    if (e.key === 'Tab') { // keep Tab inside the code editor
      e.preventDefault();
      var el = e.target;
      el.setRangeText('    ', el.selectionStart, el.selectionEnd, 'end');
    }
  });
  $('code-share-btn').addEventListener('click', async function () {
    var filename = $('code-filename').value.trim();
    var language = $('code-language').value;
    var content = $('code-content').value;
    if (!filename) return PartyUI.showError('code-error', 'Please enter a file name (e.g. main.py).');
    if (!content.trim()) return PartyUI.showError('code-error', 'Your code is empty — write or paste some code first.');
    var btn = $('code-share-btn');
    PartyUI.setLoading(btn, true);
    try {
      var res = await PartyAPI.createCode(session, filename, language, content,
        $('code-folder').value || null);
      codeCache[res.codeFile.id] = res.codeFile;
      closeCodeDialog();
      $('code-content').value = '';
      $('code-size-note').textContent = '';
      PartyUI.toast('Code shared: ' + res.codeFile.displayName);
      lastShareCount = -1;
      showSide('code');
      await refresh();
      openCodeViewer(res.codeFile.id);
    } catch (err) {
      PartyUI.showError('code-error', err.message);
    } finally { PartyUI.setLoading(btn, false); }
  });

  // ---- Code viewer + comments ----
  function findCodeFileMeta(party, id) {
    return ((party && party.codeFiles) || []).find(function (f) { return f.id === id; }) || null;
  }
  async function openCodeViewer(codeId) {
    viewerCodeId = codeId;
    lastCommentSig = '';
    $('code-viewer').className = 'modal on';
    $('viewer-code').textContent = 'Loading…';
    $('viewer-code').classList.add('skeleton');
    $('line-numbers').textContent = '1';
    if (window.__lastParty) renderViewerChrome(window.__lastParty);
    try {
      var res = await PartyAPI.getCode(session, codeId);
      codeCache[codeId] = res.codeFile;
      if (viewerCodeId !== codeId) return; // user already switched away
      paintCode(res.codeFile);
      if (window.__lastParty) renderViewerChrome(window.__lastParty);
    } catch (err) {
      PartyUI.toast(err.message, true);
      $('viewer-code').classList.remove('skeleton');
      $('viewer-code').textContent = '';
    }
  }
  function paintCode(f) {
    // XSS-safe: textContent only, never innerHTML for code.
    $('viewer-code').classList.remove('skeleton');
    $('viewer-code').textContent = f.content;
    var lines = f.content.split('\n').length;
    var nums = [];
    for (var i = 1; i <= lines; i++) nums.push(i);
    $('line-numbers').textContent = nums.join('\n');
    $('code-view').scrollTop = 0;
  }
  function renderViewerChrome(party) {
    var meta = findCodeFileMeta(party, viewerCodeId);
    var cached = codeCache[viewerCodeId];
    var f = meta || cached;
    if (!f) return;
    $('viewer-name').textContent = f.displayName;
    $('viewer-lang').textContent = f.language;
    $('viewer-meta').textContent =
      'Shared by ' + f.senderName + ' · ' + PartyUI.formatTime(f.createdAt) +
      ' · ' + PartyUI.formatSize(f.size);
    // File tabs: click another file to switch inside the viewer.
    $('viewer-tabs').innerHTML = (party.codeFiles || []).map(function (x) {
      return '<button type="button" data-open-code="' + esc(x.id) + '"' +
        (x.id === viewerCodeId ? ' class="active"' : '') + '>' +
        esc(x.displayName) + '</button>';
    }).join('');
    renderComments(meta ? meta.comments : (cached ? cached.comments : []));
    renderCodeFiles(party); // refresh active highlight in side panel
  }
  function renderComments(comments) {
    comments = comments || [];
    var sig = viewerCodeId + ':' + comments.length + ':' +
      (comments.length ? comments[comments.length - 1].id : '');
    if (sig === lastCommentSig) return; // don't clobber scroll/draft on every poll
    lastCommentSig = sig;
    $('comment-count').textContent = '(' + bnNum(comments.length) + ')';
    var list = $('comment-list');
    if (!comments.length) {
      list.innerHTML = '<div class="empty">No comments yet — leave the first debug note.</div>';
      return;
    }
    list.innerHTML = comments.map(function (c) {
      var own = c.senderId === session.memberId;
      return '<div class="comment' + (own ? ' own' : '') + '">' +
        avatarHtml(c.senderName, c.senderId, true) +
        '<div class="comment-body"><div class="comment-meta">' +
        (own ? 'You' : esc(c.senderName)) + ' · ' + esc(PartyUI.formatTime(c.createdAt)) +
        '</div>' + esc(c.text) + '</div></div>';
    }).join('');
    list.scrollTop = list.scrollHeight;
  }
  function closeCodeViewer() {
    $('code-viewer').className = 'modal';
    viewerCodeId = null;
    lastCommentSig = '';
    if (window.__lastParty) renderCodeFiles(window.__lastParty);
  }
  $('viewer-close-btn').addEventListener('click', closeCodeViewer);
  $('code-viewer').addEventListener('click', function (e) { if (e.target === this) closeCodeViewer(); });
  $('viewer-copy-btn').addEventListener('click', function () {
    var f = codeCache[viewerCodeId];
    if (f) PartyUI.copyText(f.content, 'Code copied: ' + f.displayName, this);
  });
  $('viewer-download-btn').addEventListener('click', async function () {
    var f = codeCache[viewerCodeId] || findCodeFileMeta(window.__lastParty, viewerCodeId);
    if (!f) return;
    try {
      var blob = await PartyAPI.downloadCodeBlob(session, f.id);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = f.displayName || f.filename || 'code.txt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (err) { PartyUI.toast(err.message, true); }
  });
  var commentInput = $('comment-input');
  commentInput.addEventListener('input', function () { autoResize(commentInput); });
  async function sendComment() {
    var text = commentInput.value.trim();
    if (!text || !viewerCodeId) return;
    var btn = $('comment-send-btn');
    PartyUI.setLoading(btn, true);
    try {
      await PartyAPI.addComment(session, viewerCodeId, text);
      commentInput.value = '';
      autoResize(commentInput);
      lastCommentSig = ''; // force comment repaint after refresh
      await refresh();
    } catch (err) {
      PartyUI.toast(err.message, true);
    } finally { PartyUI.setLoading(btn, false); commentInput.focus(); }
  }
  $('comment-send-btn').addEventListener('click', sendComment);
  commentInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendComment(); }
  });

  // ---- Preview / download / copy / open-code (delegation) ----
  function findShare(id) {
    var party = window.__lastParty;
    return party ? (party.shares.find(function (s) { return s.id === id; }) || null) : null;
  }
  async function downloadShare(share) {
    try {
      var blob = await PartyAPI.downloadBlob(session, share.id, false);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = share.filename || 'download';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (err) { PartyUI.toast(err.message, true); }
  }
  async function openPreview(share) {
    previewShare = share;
    $('preview-name').textContent = share.filename || '';
    var img = $('preview-img');
    var note = $('preview-note');
    if (share.type === 'image') {
      note.textContent = PartyUI.formatSize(share.size) + ' · ' + share.senderName;
      img.style.display = 'block';
      if (blobUrls[share.id]) img.src = blobUrls[share.id];
      else {
        img.removeAttribute('src');
        try {
          var blob = await PartyAPI.downloadBlob(session, share.id, true);
          blobUrls[share.id] = URL.createObjectURL(blob);
          img.src = blobUrls[share.id];
        } catch (err) { PartyUI.toast(err.message, true); }
      }
    } else {
      img.style.display = 'none';
      img.removeAttribute('src');
      note.textContent = 'No direct preview for this file. Download it to open. (' +
        PartyUI.formatSize(share.size) + ' · ' + share.senderName + ')';
    }
    $('preview-modal').className = 'modal on';
  }
  function closePreview() {
    $('preview-modal').className = 'modal';
    previewShare = null;
  }
  document.addEventListener('click', function (e) {
    var codeBtn = e.target.closest('[data-open-code]');
    if (codeBtn) { openCodeViewer(codeBtn.getAttribute('data-open-code')); return; }
    var t = e.target.closest('[data-download],[data-preview],[data-copy]');
    if (!t) return;
    var share = findShare(t.getAttribute('data-download') ||
      t.getAttribute('data-preview') || t.getAttribute('data-copy'));
    if (!share) return;
    if (t.hasAttribute('data-download')) downloadShare(share);
    else if (t.hasAttribute('data-preview')) openPreview(share);
    else if (t.hasAttribute('data-copy')) PartyUI.copyText(share.text || '', 'Message copied!', t);
  });
  $('preview-close-btn').addEventListener('click', closePreview);
  $('preview-modal').addEventListener('click', function (e) { if (e.target === this) closePreview(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    closePreview(); closeCodeDialog(); closeCodeViewer(); closeFolderDialog();
  });
  $('preview-download-btn').addEventListener('click', function () {
    if (previewShare) downloadShare(previewShare);
  });

  // ---- Folders: filter, create, rename, delete, move ----
  var editingFolderId = null;
  function openFolderDialog(folder) {
    editingFolderId = folder ? folder.id : null;
    $('folder-dialog-title').textContent = folder ? 'Rename folder' : 'New folder';
    $('folder-name').value = folder ? folder.name : '';
    PartyUI.showError('folder-error', '');
    $('folder-dialog').className = 'modal on';
    setTimeout(function () { $('folder-name').focus(); }, 50);
  }
  function closeFolderDialog() { $('folder-dialog').className = 'modal'; }
  $('folder-new-btn').addEventListener('click', function () { openFolderDialog(null); });
  $('folder-dialog-close').addEventListener('click', closeFolderDialog);
  $('folder-cancel-btn').addEventListener('click', closeFolderDialog);
  $('folder-dialog').addEventListener('click', function (e) {
    if (e.target === this) closeFolderDialog();
  });
  $('folder-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var name = $('folder-name').value.trim();
    if (!name) return PartyUI.showError('folder-error', 'Please enter a folder name.');
    var btn = $('folder-save-btn');
    PartyUI.setLoading(btn, true);
    try {
      if (editingFolderId) {
        await PartyAPI.renameFolder(session, editingFolderId, name);
        PartyUI.toast('Folder renamed: ' + name);
      } else {
        var res = await PartyAPI.createFolder(session, name);
        folderFilter = res.folder.id;
        PartyUI.toast('Folder created: ' + name);
      }
      closeFolderDialog();
      lastRenderSig = '';
      await refresh();
    } catch (err) {
      PartyUI.showError('folder-error', err.message);
    } finally { PartyUI.setLoading(btn, false); }
  });
  document.addEventListener('click', async function (e) {
    var filterBtn = e.target.closest('[data-folder-filter]');
    if (filterBtn) {
      folderFilter = filterBtn.getAttribute('data-folder-filter');
      lastRenderSig = '';
      if (window.__lastParty) render(window.__lastParty);
      return;
    }
    var renameBtn = e.target.closest('[data-folder-rename]');
    if (renameBtn) {
      var f = ((window.__lastParty || {}).folders || []).find(function (x) {
        return x.id === renameBtn.getAttribute('data-folder-rename');
      });
      if (f) openFolderDialog(f);
      return;
    }
    var deleteBtn = e.target.closest('[data-folder-delete]');
    if (deleteBtn) {
      var fid = deleteBtn.getAttribute('data-folder-delete');
      var fname = folderName(window.__lastParty || {}, fid);
      if (!confirm('Delete folder "' + fname + '"? Files and code inside will become unfiled, not deleted.')) return;
      try {
        await PartyAPI.deleteFolder(session, fid);
        if (folderFilter === fid) folderFilter = 'all';
        lastRenderSig = '';
        PartyUI.toast('Folder deleted: ' + fname);
        await refresh();
      } catch (err) { PartyUI.toast(err.message, true); }
    }
  });
  document.addEventListener('change', async function (e) {
    var sel = e.target.closest('[data-move-kind]');
    if (!sel) return;
    try {
      await PartyAPI.moveItem(session, sel.getAttribute('data-move-kind'),
        sel.getAttribute('data-move-id'), sel.value || null);
      lastRenderSig = '';
      PartyUI.toast(sel.value ? 'Moved to folder.' : 'Removed from folder.');
      await refresh();
    } catch (err) {
      PartyUI.toast(err.message, true);
      lastRenderSig = '';
      refresh();
    }
  });

  // ---- Leave / End ----
  function cleanupAndGoHome(message) {
    stopped = true;
    clearInterval(pollTimer);
    PartyAPI.clearSession();
    PartyUI.toast(message);
    setTimeout(function () { location.href = '/'; }, 600);
  }
  $('leave-btn').addEventListener('click', async function () {
    if (!confirm('Leave this party? You can rejoin with the code if a seat is free.')) return;
    try { await PartyAPI.leave(session); cleanupAndGoHome('You left the party.'); }
    catch (err) { PartyUI.toast(err.message, true); }
  });
  $('end-btn').addEventListener('click', async function () {
    if (!confirm('End this party? All members, shared files and code will be deleted.')) return;
    try { await PartyAPI.end(session); cleanupAndGoHome('Party ended.'); }
    catch (err) { PartyUI.toast(err.message, true); }
  });
})();
