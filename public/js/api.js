// PartyShare API client (vanilla, no dependencies)
(function () {
  var SESSION_KEY = 'partyshare_session';
  var serverConfig = null; // from GET /api/config (real platform limits)
  var configPromise = null;

  function getSession() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function setSession(s) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); }
  function clearSession() { sessionStorage.removeItem(SESSION_KEY); }

  // Bangla digits ০-৯ -> 0-9, drop spaces/hyphens (server does this too).
  function normalizeCode(v) {
    return String(v == null ? '' : v)
      .replace(/[০-৯]/g, function (d) { return String('০১২৩৪৫৬৭৮৯'.indexOf(d)); })
      .replace(/[\s-]/g, '');
  }
  function formatMB(bytes) {
    var mb = bytes / (1024 * 1024);
    return (Number.isInteger(mb) ? String(mb) : mb.toFixed(1)) + ' MB';
  }
  function setConfig(cfg) {
    if (cfg && cfg.maxUploadBytes) serverConfig = Object.assign({}, serverConfig, cfg);
    return serverConfig;
  }
  function getConfig() {
    if (serverConfig) return Promise.resolve(serverConfig);
    if (!configPromise) {
      configPromise = request('GET', '/api/config')
        .then(function (data) { return setConfig(data.config); })
        .catch(function () { configPromise = null; return null; });
    }
    return configPromise;
  }

  async function request(method, path, body, token) {
    var headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers['x-token'] = token;
    var res;
    try {
      res = await fetch(path, {
        method: method, headers: headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error('Could not reach the server. Please check your connection and try again.');
    }
    var data = null;
    try { data = await res.json(); } catch (e) { /* non-json */ }
    if (!res.ok) {
      var err = new Error((data && data.error) || ('Something went wrong (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    if (data && data.config) setConfig(data.config);
    return data;
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || '');
        resolve(result.slice(result.indexOf(',') + 1));
      };
      reader.onerror = function () { reject(new Error('Could not read that file.')); };
      reader.readAsDataURL(file);
    });
  }

  window.PartyAPI = {
    getSession: getSession, setSession: setSession, clearSession: clearSession,
    normalizeCode: normalizeCode, formatMB: formatMB,
    getConfig: getConfig, setConfig: setConfig,
    create: function (name, email) {
      return request('POST', '/api/party/create', { name: name, email: email });
    },
    join: function (code, name) {
      return request('POST', '/api/party/join', { code: normalizeCode(code), name: name });
    },
    state: function (s) {
      return request('GET', '/api/party/state?code=' + encodeURIComponent(s.code), undefined, s.token);
    },
    message: function (s, text) {
      return request('POST', '/api/party/message', { code: s.code, text: text }, s.token);
    },
    uploadFile: async function (s, file, folderId) {
      var cfg = await getConfig();
      var limit = cfg && cfg.maxUploadBytes;
      if (limit && file.size > limit) {
        throw new Error('"' + file.name + '" is too large. The limit is ' + formatMB(limit) +
          ' per file.');
      }
      var dataBase64 = await fileToBase64(file);
      return request('POST', '/api/party/upload', {
        code: s.code, filename: file.name, folderId: folderId || null,
        mime: file.type || 'application/octet-stream', dataBase64: dataBase64,
      }, s.token);
    },
    downloadBlob: async function (s, shareId, inline) {
      var res = await fetch(
        '/api/party/download?code=' + encodeURIComponent(s.code) +
        '&shareId=' + encodeURIComponent(shareId) + (inline ? '&inline=1' : ''),
        { headers: { 'x-token': s.token } }
      );
      if (!res.ok) {
        var data = null;
        try { data = await res.json(); } catch (e) {}
        var err = new Error((data && data.error) || 'Download failed. Please try again.');
        err.status = res.status;
        throw err;
      }
      return res.blob();
    },
    createCode: function (s, filename, language, content, folderId) {
      return request('POST', '/api/party/code', {
        code: s.code, filename: filename, language: language, content: content,
        folderId: folderId || null,
      }, s.token);
    },
    createFolder: function (s, name) {
      return request('POST', '/api/party/folder', { code: s.code, name: name }, s.token);
    },
    renameFolder: function (s, folderId, name) {
      return request('POST', '/api/party/folder/rename',
        { code: s.code, folderId: folderId, name: name }, s.token);
    },
    deleteFolder: function (s, folderId) {
      return request('POST', '/api/party/folder/delete',
        { code: s.code, folderId: folderId }, s.token);
    },
    moveItem: function (s, kind, itemId, folderId) {
      return request('POST', '/api/party/move',
        { code: s.code, kind: kind, itemId: itemId, folderId: folderId || null }, s.token);
    },
    listCode: function (s) {
      return request('GET', '/api/party/code/list?code=' + encodeURIComponent(s.code),
        undefined, s.token);
    },
    getCode: function (s, codeId) {
      return request('GET', '/api/party/code/get?code=' + encodeURIComponent(s.code) +
        '&codeId=' + encodeURIComponent(codeId), undefined, s.token);
    },
    downloadCodeBlob: async function (s, codeId) {
      var res = await fetch(
        '/api/party/code/download?code=' + encodeURIComponent(s.code) +
        '&codeId=' + encodeURIComponent(codeId),
        { headers: { 'x-token': s.token } }
      );
      if (!res.ok) {
        var data = null;
        try { data = await res.json(); } catch (e) {}
        var err = new Error((data && data.error) || 'Download failed. Please try again.');
        err.status = res.status;
        throw err;
      }
      return res.blob();
    },
    addComment: function (s, codeId, text) {
      return request('POST', '/api/party/code/comment',
        { code: s.code, codeId: codeId, text: text }, s.token);
    },
    listComments: function (s, codeId) {
      return request('GET', '/api/party/code/comments?code=' + encodeURIComponent(s.code) +
        '&codeId=' + encodeURIComponent(codeId), undefined, s.token);
    },
    leave: function (s) {
      return request('POST', '/api/party/leave', { code: s.code }, s.token);
    },
    end: function (s) {
      return request('POST', '/api/party/end', { code: s.code }, s.token);
    },
  };
})();
