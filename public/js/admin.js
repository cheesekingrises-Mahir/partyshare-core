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
    return isNaN(d) ? '—' : d.toLocaleString('bn-BD');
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
    $('generated-at').textContent = 'আপডেট: ' + fmtTime(data.generatedAt);
    var t = data.totals || {};
    $('stats').innerHTML =
      '<div class="admin-stat"><b>' + esc(t.parties) + '</b>চলমান পার্টি</div>' +
      '<div class="admin-stat"><b>' + esc(t.members) + '</b>মোট সদস্য</div>' +
      '<div class="admin-stat"><b>' + esc(t.online) + '</b>এখন অনলাইন</div>' +
      '<div class="admin-stat"><b>' + esc(t.shares) + '</b>মোট শেয়ার</div>';

    if (!data.parties.length) {
      $('parties').innerHTML =
        '<section class="card party-block"><p class="muted">এখন কোনো চলমান পার্টি নেই। কেউ পার্টি খুললেই এখানে দেখা যাবে।</p></section>';
    } else {
      $('parties').innerHTML = data.parties.map(function (p) {
        var rows = p.members.map(function (m) {
          return '<tr><td><span class="dot' + (m.online ? ' on' : '') + '"></span>' +
            esc(m.name) + (m.email ? '<br><span class="muted">' + esc(m.email) + '</span>' : '') +
            '</td><td>' + (m.role === 'host' ? 'হোস্ট' : 'গেস্ট') + '</td>' +
            '<td>' + fmtTime(m.joinedAt) + '</td>' +
            '<td>' + (m.online ? 'অনলাইন' : 'শেষ দেখা: ' + fmtTime(m.lastSeen)) + '</td></tr>';
        }).join('');
        return '<section class="card party-block">' +
          '<h3>পার্টি <span class="code">' + esc(p.code) + '</span> · ' +
          esc(p.memberCount) + '/' + esc(p.maxMembers) + ' জন · শেয়ার ' +
          esc(p.shareCount) + 'টি · কোড ফাইল ' + esc(p.codeFileCount) + 'টি</h3>' +
          '<p class="muted">খোলা: ' + fmtTime(p.createdAt) + ' · মেয়াদ শেষ: ' + fmtTime(p.expiresAt) + '</p>' +
          '<div class="table-scroll"><table class="admin-table">' +
          '<thead><tr><th>নাম</th><th>ভূমিকা</th><th>জয়েন</th><th>অবস্থা</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div></section>';
      }).join('');
    }

    $('activity-body').innerHTML = (data.recentActivity || []).map(function (a) {
      return '<tr><td>' + fmtTime(a.createdAt) + '</td><td>' + esc(a.partyCode) +
        '</td><td>' + esc(a.senderName) + '</td><td>' + esc(a.label) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="muted">এখনো কোনো কার্যকলাপ নেই।</td></tr>';
  }

  function load() {
    showError('');
    return fetch('/api/admin/overview', {
      headers: { 'x-admin-password': password },
      cache: 'no-store',
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'প্যানেল খোলা যায়নি। আবার চেষ্টা করুন।');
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
    if (!password) { showError('পাসওয়ার্ড লিখুন।'); return; }
    load();
  });
  $('refresh-btn').addEventListener('click', load);
})();
