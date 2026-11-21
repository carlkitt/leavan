(function () {
'use strict';

/* ==========================================================================
   Lea & Van: the admin dashboard.
   Five screens (sign in, dashboard, families, one family, settings), plus the
   upload preview and the lists to print. Plain JavaScript, no libraries.
   ========================================================================== */

var root = document.getElementById('root');
var toastEl = document.getElementById('toast');
var me = null;              // the admin who is signed in
var sessionMinutes = 30;
var lastActive = Date.now();
var leaveScreen = null;     // tidies up the screen being left
var screenId = 0;

/* ---------- building the page ---------- */

// Makes an element. Everything is added as text, never as markup: names and replies are typed by guests.
function h(tag, props) {
  var el = document.createElement(tag), value;
  props = props || {};
  Object.keys(props).forEach(function (key) {
    var v = props[key];
    if (v === false || v == null) return;
    if (key === 'class') el.className = v;
    else if (key === 'value') value = v;
    else if (key.slice(0, 2) === 'on') el.addEventListener(key.slice(2), v);
    else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'open') el[key] = Boolean(v);
    else el.setAttribute(key, v === true ? '' : v);
  });
  add(el, [].slice.call(arguments, 2));
  if (value !== undefined) el.value = value;
  return el;
}
function add(el, kids) {
  kids.forEach(function (kid) {
    if (Array.isArray(kid)) add(el, kid);
    else if (kid instanceof Node) el.appendChild(kid);
    else if (kid !== false && kid != null && kid !== '') el.appendChild(document.createTextNode(String(kid)));
  });
}

var ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9"></rect><rect x="14" y="3" width="7" height="5"></rect><rect x="14" y="12" width="7" height="9"></rect><rect x="3" y="16" width="7" height="5"></rect>',
  families: '<circle cx="9" cy="8" r="3.5"></circle><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"></path><circle cx="17.5" cy="9" r="2.5"></circle><path d="M17 14.2c2.6.3 4.5 2.3 4.5 5.3"></path>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"></path><circle cx="16" cy="6" r="2"></circle><circle cx="10" cy="12" r="2"></circle><circle cx="18" cy="18" r="2"></circle>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V6a2 2 0 0 1 2-2h9"></path>',
  message: '<path d="M4 5h16v11H9l-5 4z"></path><path d="M8 9h8M8 12h5"></path>',
  cross: '<path d="M6 6l12 12M18 6L6 18"></path>'
};
function icon(name, size) {
  var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  var attrs = { 'aria-hidden': 'true', width: size || 18, height: size || 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  Object.keys(attrs).forEach(function (k) { svg.setAttribute(k, attrs[k]); });
  svg.innerHTML = ICONS[name];
  return svg;
}

function field(label, control, cls) {
  return h('label', { class: 'field' + (cls ? ' ' + cls : '') }, label, control);
}
function select(options, value, props) {
  return h('select', Object.assign({ class: 'input', value: value }, props || {}), options.map(function (o) { return h('option', { value: o[0] }, o[1]); }));
}
function button(label, onclick, cls) {
  return h('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: onclick }, label);
}
function link(label, href, cls) {
  return h('a', { href: href, class: cls || null }, label);
}

/* ---------- words ---------- */

function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
function formatPin(pin) { return pin.slice(0, 3) + ' ' + pin.slice(3); }
function clock(d) { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function daysAgo(d) {
  var a = new Date(); a.setHours(0, 0, 0, 0);
  var b = new Date(d); b.setHours(0, 0, 0, 0);
  return Math.round((a - b) / 864e5);
}
function day(d, month) {
  var opts = { day: 'numeric', month: month || 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-GB', opts);
}
// "Today 9:14", "Yesterday", "2 days ago", "12 Nov"
function when(value) {
  var d = new Date(value), n = daysAgo(d);
  if (n === 0) return 'Today ' + clock(d);
  if (n === 1) return 'Yesterday';
  if (n > 1 && n < 7) return n + ' days ago';
  return day(d);
}
// "today at 9:14", "yesterday at 9:14", "12 November"
function whenLong(value) {
  var d = new Date(value), n = daysAgo(d);
  if (n === 0) return 'today at ' + clock(d);
  if (n === 1) return 'yesterday at ' + clock(d);
  return day(d, 'long');
}
function calendarDay(text) {           // "2026-12-08" as a date on this device
  var p = text.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}
function statusPill(f) {
  if (f.status === 'attending') return h('span', { class: 'pill yes' }, f.reply.count + ' of ' + f.seats + ' attending');
  if (f.status === 'not_coming') return h('span', { class: 'pill no' }, 'Not coming');
  return h('span', { class: 'pill wait' }, f.status === 'opened' ? 'Opened, no reply' : 'Not opened');
}

/* ---------- talking to the server ---------- */

function api(method, path, body, background) {
  var headers = { 'X-LV-Admin': '1' };
  if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
  if (background) headers['X-Background'] = '1';      // refreshing by itself is not activity
  else lastActive = Date.now();
  return fetch('/api/admin' + path, { method: method, headers: headers, credentials: 'same-origin', body: body == null ? undefined : JSON.stringify(body) })
    .then(function (res) {
      if (res.status === 204) return null;
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.ok) return data;
        var err = new Error((data && data.message) || 'Something went wrong. Please try again.');
        err.status = res.status; err.code = data && data.error; err.data = data || {};
        throw err;
      });
    }, function () {
      var err = new Error('The dashboard could not reach the server. Check your connection and try again.');
      err.status = 0;
      throw err;
    });
}

function toast(text) {
  toastEl.textContent = text;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(function () { toastEl.textContent = ''; }, 2600);
}

function copyText(text, done) {
  function fallback() {
    var area = h('textarea', { class: 'sr', value: text });
    document.body.appendChild(area); area.select();
    try { document.execCommand('copy'); toast(done); } catch (e) { toast('Could not copy. Select the text and copy it by hand.'); }
    area.remove();
  }
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { toast(done); }, fallback);
  else fallback();
}

// A question before anything that cannot simply be undone. Resolves true or false.
function confirmBox(title, text, yes) {
  return new Promise(function (resolve) {
    var box = h('dialog', {},
      h('h2', {}, title),
      h('p', {}, text),
      h('div', { class: 'row' },
        button('Cancel', function () { box.close('no'); }),
        button(yes, function () { box.close('yes'); }, 'fill')));
    box.addEventListener('close', function () { box.remove(); resolve(box.returnValue === 'yes'); });
    document.body.appendChild(box);
    box.showModal();
  });
}

// Anything an action can fail with: back to sign-in if the session ended, otherwise say what happened.
function report(err, where) {
  if (err && err.status === 401) { signedOut(me ? 'expired' : ''); return; }
  var text = (err && err.message) || 'Something went wrong. Please try again.';
  if (where) { where.textContent = text; where.hidden = false; } else toast(text);
}

/* ---------- moving between screens ---------- */

var ROUTES = [
  [/^\/admin$/, function () { return dashboardScreen; }],
  [/^\/admin\/families$/, function () { return familiesScreen; }],
  [/^\/admin\/families\/new$/, function () { return familyScreen.bind(null, null); }],
  [/^\/admin\/families\/upload$/, function () { return uploadScreen; }],
  [/^\/admin\/families\/([0-9a-f]{24})$/, function (m) { return familyScreen.bind(null, m[1]); }],
  [/^\/admin\/lists\/([a-z-]+)$/, function (m) { return listScreen.bind(null, m[1]); }],
  [/^\/admin\/settings$/, function () { return settingsScreen; }]
];

function go(url) { history.pushState(null, '', url); route(); }

function route() {
  if (!me) return;
  if (leaveScreen) { leaveScreen(); leaveScreen = null; }
  var id = ++screenId, path = location.pathname.replace(/\/+$/, '') || '/admin', screen = null;
  ROUTES.some(function (r) { var m = path.match(r[0]); if (m) screen = r[1](m); return m; });
  function alive() { return id === screenId; }
  if (!screen) { frame('').append(h('div', { class: 'card' }, h('h2', {}, 'Nothing here'), h('p', { class: 'soft' }, 'That page does not exist. ', link('Go to the dashboard', '/admin')))); return; }
  window.scrollTo(0, 0);
  Promise.resolve().then(function () { return screen(alive); }).catch(function (err) {
    if (!alive()) return;
    if (err && err.status === 401) return signedOut(me ? 'expired' : '');
    frame('').append(h('div', { class: 'card stack' }, h('h2', {}, 'This could not be opened'), h('p', {}, (err && err.message) || 'Please try again.'), h('div', {}, link('Back to families', '/admin/families', 'btn'))));
  });
}

// Links inside the dashboard change the screen without loading the page again.
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a[href^="/admin"]');
  if (!a || a.hasAttribute('download') || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

// The frame every screen sits in: the menu, who is signed in, and the screen itself.
function frame(current) {
  function item(name, label, href) {
    return h('a', { href: href, 'aria-current': current === name ? 'page' : null }, icon(name), label);
  }
  var wrap = h('div', { class: 'wrap' });
  root.replaceChildren(h('div', { class: 'app' },
    h('nav', { class: 'side', 'aria-label': 'Admin' },
      h('div', { class: 'brand' }, 'Lea & Van'),
      h('div', { class: 'menu' },
        item('dashboard', 'Dashboard', '/admin'),
        item('families', 'Families', '/admin/families'),
        me.role === 'owner' && item('settings', 'Settings', '/admin/settings')),
      h('div', { class: 'who' },
        h('div', { class: 'strong' }, me.name),
        h('div', { class: 'tiny soft' }, me.role === 'owner' ? 'Owner' : 'Helper'),
        h('button', { type: 'button', class: 'linkbtn', onclick: function () { signOut(''); } }, 'Sign out'))),
    h('main', { class: 'main' }, wrap)));
  return wrap;
}

function header(title, sub, tools, above) {
  return h('div', { class: 'head' },
    h('div', {}, above, typeof title === 'string' ? h('h1', {}, title) : title, sub && h('div', { class: 'sub' }, sub)),
    tools && h('div', { class: 'tools' }, tools));
}

/* ---------- sign in ---------- */

var SIGNIN_NOTES = {
  denied: 'This account does not have access.',
  failed: 'Signing in did not finish. Please try again.',
  unavailable: 'Google sign-in is not set up on this server yet.',
  idle: 'You were signed out after 30 minutes without activity.',
  expired: 'You have been signed out. Please sign in again.'
};

function signedOut(reason) {
  if (leaveScreen) { leaveScreen(); leaveScreen = null; }
  screenId++;
  me = null;
  api('GET', '/auth', null, true).then(function (auth) { signInScreen(auth, reason); }, function () { signInScreen({}, reason); });
}

function signInScreen(auth, reason) {
  var note = h('p', { class: 'error', role: 'alert', hidden: !SIGNIN_NOTES[reason] }, SIGNIN_NOTES[reason] || '');
  var email = h('input', { class: 'input', type: 'email', autocomplete: 'username', placeholder: 'An approved email address' });
  var local = auth.devLogin && h('form', { onsubmit: function (e) {
      e.preventDefault();
      api('POST', '/session', { email: email.value }).then(function () { history.replaceState(null, '', location.pathname); start(); }, function (err) { report(err, note); });
    } },
    h('div', { class: 'hair', style: 'align-self:center' }),
    field('Local sign-in, for testing on this computer', email),
    h('button', { type: 'submit', class: 'btn' }, 'Sign in'));
  root.replaceChildren(h('div', { class: 'signin' },
    h('main', {},
      h('div', { class: 'monogram', 'aria-hidden': 'true' }, 'L', h('span', {}, '&'), 'V'),
      h('div', {}, h('h1', {}, 'Lea & Van'), h('div', { class: 'soft' }, 'Guest list and replies')),
      h('div', { class: 'hair' }),
      note,
      auth.google && h('a', { class: 'btn fill', href: '/api/admin/auth/google' }, 'Sign in with Google'),
      !auth.google && !auth.devLogin && h('p', { class: 'notice' }, 'Sign-in is not set up on this server yet. See README.md.'),
      h('div', { class: 'small soft' }, 'Only accounts approved by Lea and Van can sign in. You are signed out after 30 minutes without activity.'),
      local)));
}

function signOut(reason) {
  api('DELETE', '/session', null, true).catch(function () {}).then(function () { signedOut(reason); });
}

// Signed out after 30 minutes without activity, so a phone left on a table does not stay open.
['pointerdown', 'keydown', 'scroll'].forEach(function (name) {
  window.addEventListener(name, function () { lastActive = Date.now(); }, { passive: true, capture: true });
});
setInterval(function () {
  if (me && Date.now() - lastActive > sessionMinutes * 60000) signOut('idle');
}, 15000);

/* ---------- dashboard ---------- */

function dashboardScreen(alive) {
  return api('GET', '/dashboard').then(function (first) {
    if (!alive()) return;
    var wrap = frame('dashboard');
    paint(first);
    var timer = setInterval(function () { refresh(true); }, 60000);      // refreshes by itself every minute
    leaveScreen = function () { clearInterval(timer); };

    function refresh(background) {
      return api('GET', '/dashboard', null, background).then(function (d) { if (alive()) paint(d); }, function (err) { if (alive() && (err.status === 401 || !background)) report(err); });
    }

    function paint(d) {
      var pct = function (n) { return d.seats ? (n / d.seats * 100).toFixed(1) + '%' : '0%'; };
      var a = h('div', { class: 'a' }), b = h('div', { class: 'b' });
      a.style.width = pct(d.attending); b.style.width = pct(d.notComing);

      var close;
      if (!d.switchedOn) close = ['Closed', 'replies are switched off'];
      else if (d.daysLeft === null) close = ['No date', 'set for replies to close'];
      else if (d.daysLeft < 0) close = ['Closed', 'replies closed on ' + day(calendarDay(d.deadline), 'long')];
      else if (d.daysLeft === 0) close = ['Today', 'replies close tonight'];
      else close = [plural(d.daysLeft, 'day'), 'until replies close'];

      wrap.replaceChildren(
        header('Dashboard', 'Who is coming to the wedding, counted in seats.', [
          h('span', { class: 'tiny soft' }, 'Updated ' + clock(new Date(d.at))),
          button('Refresh', function () { refresh(false); })]),
        h('div', { class: 'stats' },
          stat('Seats reserved', d.seats, 'across ' + plural(d.families, 'family', 'families'), '/admin/families'),
          stat('Attending', d.attending, 'guests confirmed by name', '/admin/families?reply=attending', true),
          stat('Not coming', d.notComing, 'seats declined', '/admin/families?reply=declined'),
          stat('Awaiting reply', d.awaiting, 'seats, ' + plural(d.awaitingFamilies, 'family', 'families'), '/admin/families?reply=awaiting')),
        h('div', { class: 'card progress' },
          h('div', { class: 'bars' },
            h('div', { class: 'bar', role: 'img', 'aria-label': d.attending + ' attending, ' + d.notComing + ' not coming, ' + d.awaiting + ' awaiting reply, of ' + plural(d.seats, 'seat') }, a, b),
            h('div', { class: 'legend' },
              h('span', {}, h('span', { class: 'dot' }), 'Attending ' + d.attending),
              h('span', {}, h('span', { class: 'dot b' }), 'Not coming ' + d.notComing),
              h('span', {}, h('span', { class: 'dot c' }), 'Awaiting ' + d.awaiting))),
          h('div', { class: 'fact' }, h('div', { class: 'n' }, d.repliedFamilies + ' of ' + d.families), h('div', { class: 'sub' }, 'families have replied')),
          h('div', { class: 'fact' }, h('div', { class: 'n' }, close[0]), h('div', { class: 'sub' }, close[1]))),
        h('div', { class: 'grid2 even' },
          h('section', { class: 'card' },
            h('div', { class: 'between' }, h('h2', {}, 'Latest replies'), link('See all', '/admin/families?reply=replied', 'small')),
            d.latest.length
              ? h('ul', { class: 'lines' }, d.latest.map(function (r) {
                  return h('li', { class: 'reply-line' },
                    link(r.name, '/admin/families/' + r.id, 'fam'),
                    h('span', { class: 'count' }, r.count + ' of ' + r.seats),
                    h('span', { class: 'names' + (r.count ? '' : ' soft') }, r.count ? r.names.join(', ') : 'Not coming'),
                    h('span', { class: 'when' }, when(r.at)));
                }))
              : h('p', { class: 'soft lines' }, 'No replies yet. They appear here as guests answer.')),
          h('section', { class: 'card' },
            h('h2', {}, 'Needs attention'),
            d.attention.length
              ? h('ul', { class: 'lines' }, d.attention.map(attentionLine))
              : h('p', { class: 'soft lines' }, 'Nothing needs attention.'))));
    }

    function stat(label, n, sub, href, main) {
      return h('a', { class: 'stat' + (main ? ' main' : ''), href: href },
        h('div', { class: 'label' }, label), h('div', { class: 'n' }, n), h('div', { class: 'sub' }, sub));
    }

    function attentionLine(item) {
      var title, text, action, fam = item.family;
      if (item.type === 'not_sent') {
        title = 'Invitation not sent';
        text = item.families === 1 ? '1 family is on the list but has not been sent their PIN.' : item.families + ' families are on the list but have not been sent their PIN.';
        action = link('View', '/admin/families?invitation=not_sent', 'btn slim');
      } else if (item.type === 'no_reply') {
        title = 'No reply yet';
        text = plural(item.families, 'family has', 'families have') + ' not replied, and ' +
          (item.daysLeft < 0 ? 'the deadline has passed.' : item.daysLeft === 0 ? 'replies close today.' : 'replies close in ' + plural(item.daysLeft, 'day') + '.');
        action = link('View', '/admin/families?attention=no_reply', 'btn slim');
      } else if (item.type === 'locked') {
        title = 'PIN locked';
        text = fam.name + ': 15 wrong tries in an hour.';
        action = button('Unlock', function () {
          api('POST', '/families/' + fam.id + '/pin/unlock').then(function () { toast('PIN unlocked for ' + fam.name); return refresh(false); }, report);
        }, 'fill slim');
      } else if (item.type === 'seats_changed') {
        title = 'Seats changed after reply';
        text = fam.name + ': their seats were lowered below their reply, so they need to answer again.';
        action = link('Review', '/admin/families/' + fam.id, 'btn slim');
      } else {
        title = 'Unfamiliar name';
        text = fam.name + ' replied with a name that is not on their list: ' + item.names.join(', ') + '.';
        action = link('Review', '/admin/families/' + fam.id, 'btn slim');
      }
      return h('li', { class: 'attn' }, h('div', {}, h('div', { class: 'strong' }, title), h('div', { class: 'small soft' }, text)), action);
    }
  });
}

/* ---------- families: the guest list ---------- */

var LISTS = [['attending', 'Attending guests'], ['awaiting', 'Still to reply'], ['not-coming', 'Not coming'], ['full', 'Full guest list'], ['pins', 'PIN list']];
// The guest list's columns. "fit" columns are only as wide as what is in them; the others share the room that is left.
var FAMILY_COLUMNS = [['Family'], ['Names'], ['Seats', 'fit'], ['PIN', 'fit'], ['Invitation', 'fit'], ['Reply', 'fit'], ['Names attending']];

function familiesScreen(alive) {
  var q = new URLSearchParams(location.search);
  var wrap = frame('families');
  var sub = h('span', {}, ' ');
  var search = h('input', { class: 'input', type: 'search', placeholder: 'Type a name or PIN', value: q.get('q') || '' });
  var reply = select([['', 'All replies'], ['replied', 'Replied'], ['attending', 'Attending'], ['not_coming', 'Not coming'], ['declined', 'With seats declined'], ['awaiting', 'Awaiting reply'], ['opened', 'Opened, no reply'], ['not_opened', 'Not opened']], q.get('reply') || '');
  var invitation = select([['', 'Sent and not sent'], ['sent', 'Sent'], ['not_sent', 'Not sent']], q.get('invitation') || '');
  var attention = select([['', 'Everyone'], ['any', 'Needs attention'], ['locked', 'PIN locked'], ['no_reply', 'No reply, deadline near'], ['seats_changed', 'Seats changed after reply'], ['unfamiliar', 'Unfamiliar name']], q.get('attention') || '');
  var sort = select([['activity', 'Latest activity'], ['name', 'Family name'], ['seats', 'Seats']], q.get('sort') || 'activity');
  var page = parseInt(q.get('page'), 10) || 1;
  var table = h('div', { class: 'card tablecard' }, h('p', { class: 'empty' }, 'Loading…'));
  var timer = null;

  [reply, invitation, attention, sort].forEach(function (control) { control.addEventListener('change', function () { page = 1; load(); }); });
  search.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { page = 1; load(); }, 250); });
  leaveScreen = function () { clearTimeout(timer); };

  wrap.append(
    header('Families', sub, [
      link('Upload list', '/admin/families/upload', 'btn'),
      h('details', { class: 'dropdown' },
        h('summary', { class: 'btn' }, 'Download'),
        h('div', { class: 'list' }, LISTS.filter(function (l) { return l[0] !== 'pins' || me.role === 'owner'; }).map(function (l) { return link(l[1], '/admin/lists/' + l[0]); }))),
      link('Add family', '/admin/families/new', 'btn fill')]),
    h('div', { class: 'card filters' },
      field('Search by family, name or PIN', search, 'wide'),
      field('Reply', reply), field('Invitation', invitation), field('Attention', attention), field('Sort by', sort)),
    table);

  function load() {
    var p = new URLSearchParams();
    [['q', search.value.trim()], ['reply', reply.value], ['invitation', invitation.value], ['attention', attention.value], ['sort', sort.value === 'activity' ? '' : sort.value], ['page', page > 1 ? String(page) : '']]
      .forEach(function (pair) { if (pair[1]) p.set(pair[0], pair[1]); });
    var qs = p.toString();
    history.replaceState(null, '', '/admin/families' + (qs ? '?' + qs : ''));
    return api('GET', '/families' + (qs ? '?' + qs : '')).then(function (d) { if (alive()) paint(d); });
  }

  function paint(d) {
    page = d.page;
    sub.textContent = plural(d.total.families, 'family', 'families') + ', ' + plural(d.total.seats, 'seat') + '.';
    if (!d.families.length) {
      table.replaceChildren(h('p', { class: 'empty' }, d.total.families
        ? 'No family matches. Change the search or the filters.'
        : 'The list is empty. Add a family, or upload a whole list.'));
      return;
    }
    table.replaceChildren(
      h('div', { class: 'scroll' },
        h('table', { class: 'families fold' },
          h('thead', {}, h('tr', {}, FAMILY_COLUMNS.map(function (c) { return h('th', { scope: 'col', class: c[1] || null }, c[0]); }), h('th', { scope: 'col', class: 'fit' }, h('span', { class: 'sr' }, 'Actions')))),
          h('tbody', {}, d.families.map(row)))),
      h('div', { class: 'foot' },
        h('div', { class: 'small soft' }, 'Listed: ' + plural(d.listed.families, 'family', 'families') + ', ' + plural(d.listed.seats, 'seat') + '.' + (d.pages > 1 ? ' Showing ' + d.from + ' to ' + d.to + '.' : '')),
        d.pages > 1 && h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', disabled: d.page <= 1, onclick: function () { page = d.page - 1; load().catch(report); } }, 'Previous'),
          h('span', { class: 'small' }, 'Page ' + d.page + ' of ' + d.pages),
          h('button', { type: 'button', class: 'btn', disabled: d.page >= d.pages, onclick: function () { page = d.page + 1; load().catch(report); } }, 'Next'))));
  }

  function row(f) {
    var href = '/admin/families/' + f.id;
    var under = [];
    if (f.locked) under.push(h('div', { class: 'flag under' }, 'PIN locked'));
    if (f.needsReply) under.push(h('div', { class: 'flag under' }, 'Must answer again'));
    if (f.attention.indexOf('unfamiliar') > -1) under.push(h('div', { class: 'flag under' }, 'Unfamiliar name'));
    var last = f.reply ? f.reply.at : f.pinLastUsedAt;      // when they replied, or last opened their card
    if (last) under.push(h('div', { class: 'tiny soft under nowrap' }, when(last)));
    return h('tr', {},
      // A short name stays on one line. A longer one does too where the screen is wide enough ("roomy").
      h('td', { 'data-label': 'Family', class: 'title' + (f.name.length <= 14 ? ' nowrap' : f.name.length <= 26 ? ' roomy' : '') }, link(f.name, href, 'famname')),
      h('td', { 'data-label': 'Names' }, h('div', {}, f.people.join(', '), f.note && h('div', { class: 'note' }, f.note))),
      h('td', { 'data-label': 'Seats', class: 'num fit' }, f.seats),
      h('td', { 'data-label': 'PIN', class: 'fit' }, h('div', {},
        h('span', { class: 'pin' }, formatPin(f.pin)),
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Copy PIN for ' + f.name, title: 'Copy PIN', onclick: function () { copyText(formatPin(f.pin), 'PIN copied'); } }, icon('copy', 16)),
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Copy invitation message for ' + f.name, title: 'Copy invitation message', onclick: function () { copyText(f.message, 'Invitation message copied'); } }, icon('message', 16)))),
      h('td', { 'data-label': 'Invitation', class: 'fit' }, f.sentAt
        ? h('div', { class: 'nowrap' }, 'Sent ', h('span', { class: 'soft' }, day(new Date(f.sentAt))))
        : h('div', {}, h('div', { class: 'strong nowrap' }, 'Not sent'),
            h('button', { type: 'button', class: 'linkbtn', 'aria-label': 'Mark the invitation for ' + f.name + ' as sent', onclick: function () {
              api('POST', '/families/' + f.id + '/sent', { sent: true }).then(function () { toast(f.name + ' marked as sent'); return load(); }).catch(report);
            } }, 'Mark as sent'))),
      h('td', { 'data-label': 'Reply', class: 'fit' }, h('div', {}, statusPill(f), under)),
      h('td', { 'data-label': 'Names attending' }, f.reply && f.reply.count ? f.reply.names.join(', ') : null),
      h('td', { class: 'end fit' }, link('Open', href, 'btn slim')));
  }

  return load();
}

/* ---------- one family: details, PIN, reply, history ---------- */

function familyScreen(id, alive) {
  return (id ? api('GET', '/families/' + id) : Promise.resolve(null)).then(function (loaded) {
    if (!alive()) return;
    var wrap = frame('families');
    var data = loaded;                      // { family, history }, or null while adding a new family
    var head = h('div', {}), details = h('section', { class: 'card stack' }), side = h('div', { class: 'stack' });
    wrap.append(head, h('div', { class: 'grid2' }, details, id && side));
    paintHead(); paintDetails(); if (id) paintSide();

    function act(promise, done) {
      return promise.then(function (next) { if (!alive()) return; data = next; paintHead(); paintSide(); if (done) toast(done); }, report);
    }

    function paintHead() {
      var f = data && data.family;
      head.replaceChildren(header(
        h('div', { class: 'titleline' }, h('h1', {}, f ? f.name : 'Add family'), f && statusPill(f)),
        !f && 'The PIN is made automatically when you save.',
        f && me.role === 'owner' && button('Remove family', remove),
        link('Back to families', '/admin/families', 'back')));
    }

    function remove() {
      var f = data.family;
      var lost = f.reply ? (f.reply.count ? 'Their reply of ' + f.reply.count + ' attending will no longer be counted. ' : 'Their reply will no longer be counted. ') : '';
      confirmBox('Remove ' + f.name + '?', lost + 'Their PIN stops working at once. The family stays in the Removed list for 30 days and can be restored from Settings, with its PIN and reply.', 'Remove family')
        .then(function (yes) {
          if (!yes) return;
          return api('DELETE', '/families/' + f.id).then(function () { toast(f.name + ' removed'); go('/admin/families'); }, report);
        });
    }

    /* Details: family name, names, seats, personal line */
    function paintDetails() {
      var f = data ? data.family : { name: '', people: [''], seats: 1, note: '' };
      var name = h('input', { class: 'input', type: 'text', maxlength: 80, value: f.name });
      var seats = h('input', { class: 'input', type: 'number', min: 1, max: 50, inputmode: 'numeric', value: f.seats });
      var note = h('input', { class: 'input', type: 'text', maxlength: 120, placeholder: 'One sentence shown on this family’s card', value: f.note });
      var counter = h('span', { class: 'tiny' });
      var greeting = h('span', { class: 'greet' });
      var rows = h('div', { class: 'stack tight' });
      var error = h('p', { class: 'error', role: 'alert', hidden: true });
      var save = h('button', { type: 'submit', class: 'btn fill' }, id ? 'Save changes' : 'Add family');

      function names() { return [].map.call(rows.querySelectorAll('input'), function (input) { return input.value.replace(/\s+/g, ' ').trim(); }); }
      function preview() {
        var first = names().filter(Boolean).map(function (n) { return n.split(' ')[0]; });
        greeting.textContent = first.length ? 'Dear ' + (first.length < 2 ? first[0] : first.slice(0, -1).join(', ') + ' & ' + first[first.length - 1]) + ',' : '';
        counter.textContent = note.value.length + ' of 120 characters';
        [].forEach.call(rows.children, function (row, i) {
          row.firstChild.setAttribute('aria-label', 'Name of person ' + (i + 1));
          row.lastChild.setAttribute('aria-label', 'Remove ' + (row.firstChild.value.trim() || 'person ' + (i + 1)));
          row.lastChild.disabled = rows.children.length === 1;
        });
      }
      // A name added or removed moves the seats by one; the seats box can then be set to anything.
      function addRow(value, counts) {
        var input = h('input', { class: 'input', type: 'text', maxlength: 80, autocomplete: 'off', value: value, oninput: preview });
        var row = h('div', { class: 'namerow' }, input,
          h('button', { type: 'button', class: 'icon box', onclick: function () {
            row.remove(); seats.value = Math.max(1, (parseInt(seats.value, 10) || 1) - 1); preview();
          } }, icon('cross', 16)));
        rows.appendChild(row);
        if (counts) { seats.value = (parseInt(seats.value, 10) || 0) + 1; input.focus(); }
        preview();
      }
      f.people.forEach(function (person) { addRow(person, false); });
      note.addEventListener('input', preview);

      function submit(confirmLowerSeats) {
        error.hidden = true; save.disabled = true;
        var body = { name: name.value, people: names().filter(Boolean), seats: parseInt(seats.value, 10), note: note.value };
        if (confirmLowerSeats) body.confirmLowerSeats = true;
        return (id ? api('PATCH', '/families/' + id, body) : api('POST', '/families', body)).then(function (next) {
          if (!alive()) return;
          if (!id) { toast('Family added. Their PIN is ready.'); go('/admin/families/' + next.family.id); return; }
          data = next; paintHead(); paintDetails(); paintSide(); toast('Changes saved');
        }, function (err) {
          save.disabled = false;
          if (err.code === 'seats_below_reply') {
            return confirmBox('Lower their seats?', err.message, 'Lower seats and clear reply').then(function (yes) { if (yes) return submit(true); });
          }
          report(err, error);
        });
      }

      details.replaceChildren(
        h('form', { class: 'stack', novalidate: true, onsubmit: function (e) { e.preventDefault(); submit(false); } },
          h('h2', {}, 'Details'),
          field('Family name', name),
          h('fieldset', { class: 'stack tight' },
            h('legend', { class: 'small soft', style: 'margin-bottom:6px' }, 'Names, one person per line'),
            rows,
            h('div', {}, button('Add another name', function () { addRow('', true); }))),
          field('Seats', seats, 'narrow'),
          h('label', { class: 'field' }, 'Personal line, optional', note, counter),
          h('div', { class: 'small soft' }, 'Greeting on their card: ', greeting),
          error,
          h('div', { class: 'row rule' },
            save,
            button('Cancel', function () { if (id) paintDetails(); else go('/admin/families'); }),
            h('span', { class: 'tiny soft' }, id ? 'Editing never changes the PIN.' : 'Guests do not see the family name.'))));
      if (!id) name.focus();
    }

    /* PIN, reply and history */
    function paintSide() {
      var f = data.family, base = '/families/' + f.id;

      var used = f.pinFirstUsedAt
        ? 'PIN first used ' + whenLong(f.pinFirstUsedAt) + ', last used ' + whenLong(f.pinLastUsedAt) + '.'
        : 'PIN not used yet.';
      var pinCard = h('section', { class: 'card stack tight' },
        h('h2', {}, 'PIN'),
        h('div', { class: 'bigpin' }, formatPin(f.pin)),
        f.locked && h('div', { class: 'notice' }, h('span', { class: 'flag' }, 'PIN locked. '), 'It was guessed wrongly 15 times in an hour. Unlock it so the family can try again.'),
        h('div', { class: 'small soft' }, (f.sentAt ? 'Invitation sent ' + whenLong(f.sentAt) + '. ' : 'Invitation not sent yet. ') + used),
        h('div', { class: 'row' },
          button('Copy invitation message', function () { copyText(f.message, 'Invitation message copied'); }, 'fill'),
          button('Copy PIN', function () { copyText(formatPin(f.pin), 'PIN copied'); }),
          f.sentAt
            ? button('Mark as not sent', function () { act(api('POST', base + '/sent', { sent: false }), 'Marked as not sent'); })
            : button('Mark as sent', function () { act(api('POST', base + '/sent', { sent: true }), 'Marked as sent'); }),
          f.locked && button('Unlock', function () { act(api('POST', base + '/pin/unlock'), 'PIN unlocked'); }),
          button('Replace PIN', function () {
            confirmBox('Replace the PIN for ' + f.name + '?', 'A new PIN is made and the old one stops working at once. Their reply is kept. You will need to send them the new PIN.', 'Replace PIN')
              .then(function (yes) { if (yes) act(api('POST', base + '/pin/replace'), 'New PIN made'); });
          })));

      var entry = h('div', { class: 'stack tight', hidden: true });
      var r = f.reply;
      var replyCard = h('section', { class: 'card stack tight' },
        h('h2', {}, 'Reply'),
        r
          ? [h('div', { class: 'row' }, h('span', { class: 'mid' }, r.count ? r.count + ' of ' + f.seats : 'Not coming'), r.count ? h('span', { class: 'small soft' }, 'attending') : null),
             r.count ? h('div', {}, r.names.join(', ')) : null,
             h('div', { class: 'small soft' }, r.source === 'admin' ? 'Entered ' + whenLong(r.at) + ' by ' + r.by + '.' : 'Sent ' + whenLong(r.at) + ', from the invitation.')]
          : [h('div', { class: 'mid' }, 'No reply yet'),
             h('div', { class: 'small soft' }, f.status === 'opened' ? 'They opened their card but have not replied.' : 'Nobody has entered this family’s PIN yet.')],
        f.needsReply && h('div', { class: 'notice' }, 'Their seats were lowered below their earlier reply, so it was cleared. They need to answer again.'),
        r && r.unfamiliar.length && !r.reviewed
          ? h('div', { class: 'notice stack tight' },
              h('div', {}, h('span', { class: 'flag' }, 'Not on this family’s list: '), r.unfamiliar.join(', ') + '. Add the name under Details if they are invited, or say it is fine.'),
              h('div', {}, button('This is fine', function () { act(api('POST', base + '/reply/reviewed', {}), 'Marked as reviewed'); })))
          : null,
        h('div', { class: 'row' },
          button('Enter reply for them', function () { openEntry(); }),
          r && button('Clear reply', function () {
            confirmBox('Clear this reply?', 'The ' + f.name + ' family goes back to “no reply” and can answer again. The cleared reply stays in the history.', 'Clear reply')
              .then(function (yes) { if (yes) act(api('DELETE', base + '/reply'), 'Reply cleared'); });
          })),
        entry);

      // For a guest who answered by phone or in person.
      function openEntry() {
        var options = [];
        for (var k = f.seats; k >= 0; k--) options.push([String(k), k ? String(k) : 'None, not coming']);
        var start = r ? r.count : Math.min(f.seats, f.people.length);
        var count = select(options, String(start));
        var inputs = h('div', { class: 'stack tight' });
        var error = h('p', { class: 'error', role: 'alert', hidden: true });
        function fill() {
          var n = parseInt(count.value, 10), old = [].map.call(inputs.querySelectorAll('input'), function (i) { return i.value; });
          inputs.replaceChildren();
          for (var i = 0; i < n; i++) {
            var guess = old[i] !== undefined ? old[i] : (r && r.names[i]) || f.people[i] || '';
            inputs.appendChild(h('input', { class: 'input', type: 'text', maxlength: 80, autocomplete: 'off', 'aria-label': 'Full name of guest ' + (i + 1), placeholder: 'Guest ' + (i + 1) + ', full name', value: guess }));
          }
        }
        count.addEventListener('change', fill);
        fill();
        entry.replaceChildren(
          h('div', { class: 'rule' }),
          field('How many will attend', count, 'medium'),
          inputs, error,
          h('div', { class: 'row' },
            button('Save reply', function () {
              error.hidden = true;
              var names = [].map.call(inputs.querySelectorAll('input'), function (i) { return i.value; });
              api('POST', base + '/reply', { count: parseInt(count.value, 10), names: names })
                .then(function (next) { if (!alive()) return; data = next; paintHead(); paintSide(); toast('Reply saved, entered by ' + me.name); }, function (err) { report(err, error); });
            }, 'fill'),
            button('Cancel', function () { entry.hidden = true; })));
        entry.hidden = false;
        count.focus();
      }

      var historyCard = h('section', { class: 'card' },
        h('h2', {}, 'History'),
        h('ul', { class: 'lines history' }, data.history.map(function (line) {
          return h('li', {}, h('span', { class: 'at' }, when(line.at)), h('span', { class: 'what' }, line.text), h('span', { class: 'by' }, line.who));
        })));

      side.replaceChildren(pinCard, replyCard, historyCard);
    }
  });
}

/* ---------- upload a whole list ---------- */

function uploadScreen(alive) {
  var wrap = frame('families');
  var text = h('textarea', { class: 'input', rows: 8, spellcheck: 'false', placeholder: 'Family,Names,Seats\nReyes,"Maria Reyes, Jose Reyes",2\nCruz,Paolo Cruz,1' });
  var file = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', onchange: function () {
    var chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 900000) { report({ message: 'That file is too large. Upload the list in parts.' }, error); return; }
    chosen.text().then(function (content) { text.value = content; check(); });
  } });
  var error = h('p', { class: 'error', role: 'alert', hidden: true });
  var result = h('div', {});

  wrap.append(
    header('Upload list', 'Add many families at once. Nothing is saved until you have seen the preview.', null, link('Back to families', '/admin/families', 'back')),
    h('section', { class: 'card stack reading' },
      h('h2', {}, 'The list'),
      h('p', { class: 'small soft' }, 'A spreadsheet with the columns Family, Names and Seats, saved as CSV. Put everyone in a family in one Names cell, separated by commas. If Seats is empty, it is the number of names.'),
      field('Choose the CSV file', file),
      field('Or paste the rows here', text),
      error,
      h('div', {}, button('Check the list', check, 'fill'))),
    result);

  function check() {
    error.hidden = true;
    api('POST', '/families/import', { csv: text.value }).then(function (p) { if (alive()) paint(p); }, function (err) { result.replaceChildren(); report(err, error); });
  }

  function paint(p) {
    var summary = plural(p.ready, 'family is', 'families are') + ' ready to add.' + (p.flagged ? ' ' + plural(p.flagged, 'row has', 'rows have') + ' a problem and will be left out.' : '');
    result.replaceChildren(h('section', { class: 'card stack' },
      h('h2', {}, 'Preview'),
      h('p', {}, summary),
      h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Row', 'Family', 'Names', 'Seats', 'Check'].map(function (t) { return h('th', { scope: 'col' }, t); }))),
        h('tbody', {}, p.rows.map(function (r) {
          return h('tr', {},
            h('td', { class: 'soft' }, r.line), h('td', { class: 'strong' }, r.family), h('td', {}, r.names.join(', ')), h('td', { class: 'num' }, r.seats),
            h('td', {},
              r.problems.map(function (t) { return h('div', { class: 'flag' }, 'Left out: ' + t); }),
              r.warnings.map(function (t) { return h('div', { class: 'soft' }, 'Worth a look: ' + t); }),
              !r.problems.length && !r.warnings.length && 'Ready'));
        })))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn fill', disabled: !p.ready, onclick: function (e) {
          e.target.disabled = true;
          api('POST', '/families/import', { csv: text.value, commit: true }).then(function (done) {
            toast(plural(done.added, 'family', 'families') + ' added, each with a PIN');
            go('/admin/families');
          }, function (err) { e.target.disabled = false; report(err, error); });
        } }, 'Add ' + plural(p.ready, 'family', 'families')),
        button('Start again', function () { text.value = ''; file.value = ''; result.replaceChildren(); }))));
  }
}

/* ---------- lists to download or print ---------- */

function listScreen(name, alive) {
  return api('GET', '/lists/' + name).then(function (list) {
    if (!alive()) return;
    var wrap = frame('families');
    // Short columns stay on one line and take only the room they need; names and notes get the rest.
    var SHORT = { Seats: 1, PIN: 1, Attending: 1, 'Seats declined': 1, Invitation: 1, Status: 1, Replied: 1 };
    function cls(i) {
      var c = list.columns[i];
      return i === 0 ? 'strong' : c === 'PIN' ? 'pin fit' : SHORT[c] ? 'fit' : null;
    }
    // A column of names or sentences keeps a readable width; a list with many columns scrolls sideways instead of squeezing them.
    function headCls(c, i) { return i === 0 ? 'first' : SHORT[c] ? 'fit' : 'words'; }
    wrap.append(
      header(list.title, list.note + ' As of ' + day(new Date(list.at), 'long') + ', ' + clock(new Date(list.at)) + '.', [
        h('a', { class: 'btn fill', href: '/api/admin/lists/' + name + '?format=csv', download: '' }, 'Download spreadsheet'),
        button('Print', function () { window.print(); })],
        link('Back to families', '/admin/families', 'back')),
      h('section', { class: 'card tablecard' },
        list.rows.length
          ? h('div', { class: 'scroll' }, h('table', {},
              h('thead', {}, h('tr', {}, list.columns.map(function (c, i) { return h('th', { scope: 'col', class: headCls(c, i) }, c); }))),
              h('tbody', {},
                list.rows.map(function (r) { return h('tr', {}, r.map(function (c, i) { return h('td', { class: cls(i) }, c); })); }),
                list.total && h('tr', { class: 'total' }, list.total.map(function (c) { return h('td', {}, c); })))))
          : h('p', { class: 'empty' }, 'Nobody is on this list yet.')));
  });
}

/* ---------- settings: decided once, Owners only ---------- */

function settingsScreen(alive) {
  if (me.role !== 'owner') {
    frame('settings').append(header('Settings', 'Owners only.'), h('div', { class: 'card' }, 'Settings can be changed only by an Owner.'));
    return;
  }
  return Promise.all([api('GET', '/settings'), api('GET', '/admins'), api('GET', '/removed')]).then(function (got) {
    if (!alive()) return;
    var s = got[0].settings, wrap = frame('settings');
    var deadline = h('input', { class: 'input', type: 'date', value: s.deadline });
    var open = h('input', { type: 'checkbox', checked: s.repliesOpen });
    var contactName = h('input', { class: 'input', type: 'text', maxlength: 80, placeholder: 'Who guests should message', value: s.contactName });
    var contactNumber = h('input', { class: 'input', type: 'tel', maxlength: 40, placeholder: 'Their phone or messaging number', value: s.contactNumber });
    var template = h('textarea', { class: 'input', rows: 5, maxlength: 600, value: s.messageTemplate });
    var reminder = h('input', { class: 'input', type: 'date', value: s.reminderDate });
    var error = h('p', { class: 'error', role: 'alert', hidden: true });
    var state = h('div', { class: 'small soft' });
    var adminsCard = h('section', { class: 'card stack tight' });
    var removedCard = h('section', { class: 'card stack tight' });

    function radio(value, label) {
      return h('label', { class: 'check' }, h('input', { type: 'radio', name: 'notify', value: value, checked: me.notify === value }), label);
    }
    var notify = h('fieldset', {},
      h('legend', { class: 'small soft', style: 'margin-bottom:4px' }, 'Email me'),
      radio('every', 'Every time a guest replies'),
      radio('daily', 'One summary each evening'),
      radio('never', 'Never, I will check the dashboard'));

    function paintState(v) {
      state.textContent = (v.open ? 'Guests can reply now. ' : 'Guests cannot reply now. ') +
        'Replies close by themselves at the end of the deadline day (' + v.timezone + ' time). Admins can still enter replies after that.';
    }
    paintState(s);

    function save() {
      error.hidden = true;
      var chosen = notify.querySelector('input:checked');
      api('PUT', '/settings', {
        deadline: deadline.value, repliesOpen: open.checked, contactName: contactName.value, contactNumber: contactNumber.value,
        messageTemplate: template.value, reminderDate: reminder.value, notify: chosen ? chosen.value : me.notify
      }).then(function (saved) {
        if (!alive()) return;
        me = saved.admin; template.value = saved.settings.messageTemplate; paintState(saved.settings); toast('Settings saved');
      }, function (err) { report(err, error); error.scrollIntoView({ block: 'center' }); });
    }

    // Cards in rows of three, two or one, as the width allows. The message is the wide one: it holds the most words.
    wrap.append(
      header('Settings', 'Decided once. Owners only.', button('Save settings', save, 'fill')),
      error,
      h('div', { class: 'setgrid' },
        h('section', { class: 'card stack' },
          h('h2', {}, 'Replies'),
          field('Reply deadline', deadline, 'medium'),
          h('label', { class: 'check' }, open, 'Guests can reply and change their reply'),
          state),
        h('section', { class: 'card stack' },
          h('h2', {}, 'Contact person'),
          h('div', { class: 'small soft' }, 'Guests are told to message this person when they need help.'),
          field('Name', contactName),
          field('Phone or messaging number', contactNumber)),
        h('section', { class: 'card stack tight' },
          h('h2', {}, 'Your notifications'),
          notify),
        h('section', { class: 'card stack' },
          h('h2', {}, 'After the wedding'),
          field('Remind the Owners to download and delete the guest data on', reminder, 'medium'),
          h('div', { class: 'small soft' }, 'An email on that day. The plan suggests 90 days after the wedding. Nothing is deleted by itself.')),
        h('section', { class: 'card stack wide' },
          h('h2', {}, 'Invitation message'),
          field('Wording used by “Copy invitation message”', template),
          h('div', { class: 'small soft' }, '[first names], [PIN] and [link] are filled in for each family. The link is ' + s.link + '.'))),
      // The same button again, so nobody has to scroll back up after the last box.
      h('div', { class: 'row' },
        button('Save settings', save, 'fill'),
        h('span', { class: 'small soft' }, 'Admins and removed families, below, are saved as soon as you change them.')),
      adminsCard, removedCard,
      h('p', { class: 'tiny soft' }, 'For whoever looks after the site: the server sees this device at ' + s.seenFrom + '. If that is not this device’s own internet address, see “Wrong-try limits” in README.md.'));

    paintAdmins(got[1].admins);
    paintRemoved(got[2].families);

    function paintAdmins(admins) {
      var form = h('form', { class: 'row', hidden: true, onsubmit: function (e) {
        e.preventDefault();
        api('POST', '/admins', { name: newName.value, email: newEmail.value, role: newRole.value }).then(function (r) { toast('Admin added'); paintAdmins(r.admins); }, function (err) { report(err, formError); });
      } });
      var newName = h('input', { class: 'input', type: 'text', maxlength: 80, placeholder: 'Name', 'aria-label': 'Name of the new admin', style: 'flex:1 1 150px;width:auto' });
      var newEmail = h('input', { class: 'input', type: 'email', maxlength: 200, placeholder: 'Google email address', 'aria-label': 'Google email address of the new admin', style: 'flex:2 1 220px;width:auto' });
      var newRole = select([['helper', 'Helper'], ['owner', 'Owner']], 'helper', { 'aria-label': 'Role of the new admin', style: 'flex:0 0 auto;width:auto' });
      var formError = h('p', { class: 'error', role: 'alert', hidden: true });
      form.append(newName, newEmail, newRole, h('button', { type: 'submit', class: 'btn fill' }, 'Add'), button('Cancel', function () { form.hidden = true; }));

      adminsCard.replaceChildren(
        h('div', { class: 'between' }, h('h2', {}, 'Admins'), button('Add admin', function () { form.hidden = false; newName.focus(); })),
        form, formError,
        h('div', { class: 'scroll' }, h('table', { class: 'admins fold' },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col' }, 'Google account'), h('th', { scope: 'col', class: 'fit' }, 'Role'), h('th', { scope: 'col', class: 'fit' }, h('span', { class: 'sr' }, 'Actions')))),
          h('tbody', {}, admins.map(function (a) {
            var mine = a.id === me.id;
            var role = select([['owner', 'Owner'], ['helper', 'Helper']], a.role, { 'aria-label': 'Role for ' + a.name, disabled: mine, style: 'width:auto' });
            role.addEventListener('change', function () {
              api('PATCH', '/admins/' + a.id, { role: role.value }).then(function (r) { toast(a.name + ' is now ' + (role.value === 'owner' ? 'an Owner' : 'a Helper')); paintAdmins(r.admins); }, function (err) { role.value = a.role; report(err); });
            });
            return h('tr', {},
              h('td', { class: 'strong title' }, h('span', {}, a.name, mine && h('span', { class: 'soft', style: 'font-weight:400' }, ' (you)'))),
              h('td', { 'data-label': 'Google account', style: 'overflow-wrap:anywhere' }, a.email),
              h('td', { 'data-label': 'Role', class: 'fit' }, role),
              h('td', { class: 'end fit' }, !mine && button('Remove', function () {
                confirmBox('Remove ' + a.name + '?', a.email + ' will no longer be able to sign in, and is signed out at once.', 'Remove admin')
                  .then(function (yes) { if (yes) api('DELETE', '/admins/' + a.id).then(function (r) { toast(a.name + ' removed'); paintAdmins(r.admins); }, report); });
              })));
          })))),
        h('div', { class: 'small soft' }, 'Owners can remove families, change settings and manage admins. Helpers can do everything else. You cannot change your own account.'));
    }

    function paintRemoved(families) {
      removedCard.replaceChildren(
        h('h2', {}, 'Removed families'),
        h('div', { class: 'small soft' }, 'Kept for 30 days, then deleted. Restoring brings back the PIN and the reply.'),
        // Inside one element: replaceChildren does not open up a list of rows the way h() does.
        h('div', { class: 'stack tight' }, families.length
          ? families.map(function (f) {
              return h('div', { class: 'between rule', style: 'padding-top:10px' },
                h('div', {}, h('span', { class: 'strong' }, f.name), ' ',
                  h('span', { class: 'small soft' }, plural(f.seats, 'seat') + '. Removed ' + day(new Date(f.removedAt), 'long') + ' by ' + f.removedBy + '. ' + plural(f.daysLeft, 'day') + ' left.')),
                button('Restore', function () {
                  api('POST', '/removed/' + f.id + '/restore', {}).then(function () {
                    toast(f.name + ' restored');
                    return api('GET', '/removed').then(function (r) { paintRemoved(r.families); });
                  }, report);
                }));
            })
          : h('div', { class: 'rule soft', style: 'padding-top:10px' }, 'No removed families.')));
    }
  });
}

/* ---------- start ---------- */

function start() {
  api('GET', '/session').then(function (s) {
    me = s.admin; sessionMinutes = s.sessionMinutes || 30; lastActive = Date.now();
    route();
  }, function (err) {
    if (err.status === 401) {
      var reason = new URLSearchParams(location.search).get('signin') || '';
      if (reason) history.replaceState(null, '', location.pathname);
      signedOut(reason);
    } else {
      root.replaceChildren(h('p', { class: 'loading' }, err.message));
    }
  });
}
start();
})();
