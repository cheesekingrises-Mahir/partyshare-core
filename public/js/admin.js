// PartyShare admin panel. The password lives only in this variable for the
// open page — never localStorage/sessionStorage, never in code or repo.
(function () {
  'use strict';
  var password = '';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return isNaN(d) ? '—' : d.toLocaleString('en-GB');
  }
  function $(id) { return document.getElementById(id); }

  function showError(msg) {
    var box = $('admin-error');
    box.textContent = msg || '';
    box.style.display = msg ? 'block' : 'none';
  }

  function render(data) {
    $('login-card').hidden = true;
    $('panel').hidden = false;
    $('generated-at').textContent = 'Updated: ' + fmtTime(data.generatedAt);
    var t = data.totals || {};
    $('stats').innerHTML =
      '<div class="admin-stat"><b>' + esc(t.parties) + '</b>Active parties</div>' +
      '<div class="admin-stat"><b>' + esc(t.members) + '</b>Total members</div>' +
      '<div class="admin-stat"><b>' + esc(t.online) + '</b>Online now</div>' +
      '<div class="admin-stat"><b>' + esc(t.shares) + '</b>Total shares</div>';

    if (!data.parties.length) {
      $('parties').innerHTML =
        '<section class="card party-block"><p class="muted">No active parties right now. New parties will appear here.</p></section>';
    } else {
      $('parties').innerHTML = data.parties.map(function (p) {
        var rows = p.members.map(function (m) {
          return '<tr><td><span class="dot' + (m.online ? ' on' : '') + '"></span>' +
            esc(m.name) + (m.email ? '<br><span class="muted">' + esc(m.email) + '</span>' : '') +
            '</td><td>' + (m.role === 'host' ? 'Host' : 'Guest') + '</td>' +
            '<td>' + fmtTime(m.joinedAt) + '</td>' +
            '<td>' + (m.online ? 'Online' : 'Last seen: ' + fmtTime(m.lastSeen)) + '</td></tr>';
        }).join('');
        return '<section class="card party-block">' +
          '<h3>Party <span class="code">' + esc(p.code) + '</span> · ' +
          esc(p.memberCount) + '/' + esc(p.maxMembers) + ' people · ' +
          esc(p.shareCount) + ' shares · ' + esc(p.codeFileCount) + ' code files</h3>' +
          '<p class="muted">Opened: ' + fmtTime(p.createdAt) + ' · Expires: ' + fmtTime(p.expiresAt) + '</p>' +
          '<div class="table-scroll"><table class="admin-table">' +
          '<thead><tr><th>Name</th><th>Role</th><th>Joined</th><th>Status</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div></section>';
      }).join('');
    }

    $('activity-body').innerHTML = (data.recentActivity || []).map(function (a) {
      return '<tr><td>' + fmtTime(a.createdAt) + '</td><td>' + esc(a.partyCode) +
        '</td><td>' + esc(a.senderName) + '</td><td>' + esc(a.label) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="muted">No activity yet.</td></tr>';
  }

  function load() {
    showError('');
    return fetch('/api/admin/overview', {
      headers: { 'x-admin-password': password },
      cache: 'no-store',
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Could not open the panel. Please try again.');
        }
        render(data);
      });
    }).catch(function (err) {
      $('panel').hidden = true;
      $('login-card').hidden = false;
      showError(err.message);
    });
  }

  $('admin-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    password = $('admin-password').value;
    if (!password) { showError('Please enter the password.'); return; }
    load();
  });
  $('refresh-btn').addEventListener('click', load);
})();
