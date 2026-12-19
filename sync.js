// Gradient's Schoology reader.
//
// The Gradient bookmark loads this file into a Schoology tab you are already logged in
// to. It reads your own grades with the session that tab already has, then opens
// Gradient with them. Nothing is sent to any server: the grades travel in the part of
// the address after "#", which browsers keep on your device.
(function () {
  'use strict';

  // >>> reader
  // The same code is kept in sync.js (the bookmark) and extension/reader.js (auto-sync).
  // tests/tests.js fails if the two copies ever differ.
  var base = '';
  function problem(code) {
    var err = new Error(code);
    err.code = code;
    return err;
  }

  // ---- Reading ----
  function getJSON(path) {
    return fetch(base + path, { credentials: 'include', headers: { Accept: 'application/json' } }).then(function (r) {
      if (!r.ok) return { status: r.status, data: null };
      return r.text().then(function (t) {
        try {
          return { status: r.status, data: JSON.parse(t) };
        } catch (e) {
          return { status: r.status, data: null };
        }
      });
    });
  }
  function text(el) {
    if (!el) return '';
    var out = '';
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 1 && n.classList.contains('visually-hidden')) return;
      out += n.nodeType === 1 ? text(n) : n.textContent;
    });
    return out.replace(/\s+/g, ' ').trim();
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function firstNumber(s) {
    var m = String(s || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }
  // "2026-08-18 23:59:00" from the API, or "8/18/26 11:59pm" from the page.
  function parseDue(s) {
    if (!s) return null;
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)).getTime();
    m = String(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})\s*(am|pm))?/i);
    if (!m) return null;
    var year = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    var hour = m[4] ? (+m[4] % 12) + (/pm/i.test(m[6]) ? 12 : 0) : 12;
    return new Date(year, +m[1] - 1, +m[2], hour, +(m[5] || 0)).getTime();
  }

  function encode(obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj));
    function b64(buf) {
      var s = '';
      var arr = new Uint8Array(buf);
      for (var i = 0; i < arr.length; i += 0x8000) s += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    if (typeof CompressionStream === 'undefined') return Promise.resolve('j.' + b64(bytes));
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(stream).arrayBuffer().then(function (buf) {
      return 'g.' + b64(buf);
    });
  }

  // Reads everything and returns Gradient's data. where is '' on a Schoology page, or the
  // Schoology address when reading from somewhere else. Throws an error whose code is
  // 'login' (not logged in) or 'empty' (no grades came back).
  async function read(where, host, step) {
    base = where || '';
    step('Checking you are logged in…', 0.1);
    var me = await getJSON('/v1/users/me');
    var uid = me.data && (me.data.uid || me.data.id);
    if (!uid) throw problem('login');

    step('Reading your classes…', 0.25);
    var got = await Promise.all([
      getJSON('/v1/users/' + uid + '/grades'),
      getJSON('/v1/users/' + uid + '/sections'),
      fetch(base + '/grades/grades', { credentials: 'include' }).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; }),
    ]);
    var grades = got[0].data;
    var sectionList = (got[1].data && got[1].data.section) || [];
    var page = got[2] ? new DOMParser().parseFromString(got[2], 'text/html') : null;
    var pageHasRows = !!(page && page.querySelector('.gradebook-course'));
    if (!grades || !grades.section) throw problem('empty');

    var courses = [];
    var total = grades.section.length;
    for (var i = 0; i < total; i++) {
      var s = grades.section[i];
      var sid = String(s.section_id);
      step('Reading class ' + (i + 1) + ' of ' + total + '…', 0.3 + (0.6 * i) / total);

      var meta = sectionList.find(function (x) { return String(x.id) === sid; });
      var extra = await Promise.all([
        meta ? Promise.resolve({ data: meta }) : getJSON('/v1/sections/' + sid),
        getJSON('/v1/sections/' + sid + '/grade_items?start=0&limit=400'),
      ]);
      meta = extra[0].data || {};
      var info = {};
      ((extra[1].data && extra[1].data.assignment) || []).forEach(function (a) { info[String(a.id)] = a; });

      var container = pageHasRows ? page.querySelector('#s-js-gradebook-course-' + sid) : null;
      var rows = {};
      if (container) {
        container.querySelectorAll('tr.item-row').forEach(function (r) {
          rows[String(r.getAttribute('data-id') || '').replace(/^I-/, '')] = r;
        });
      }

      // The grading period that actually has work in it; the latest one if there are several.
      var period = null;
      var newest = -1;
      (s.period || []).forEach(function (p) {
        var list = p.assignment || [];
        if (!list.length) return;
        var latest = Math.max.apply(null, list.map(function (a) { return a.timestamp || 0; }));
        if (latest >= newest) {
          newest = latest;
          period = p;
        }
      });
      if (!period) continue;
      var final = (s.final_grade || []).find(function (f) { return f.period_id === period.period_id; }) || {};

      var pageTitle = container ? text(container.querySelector('.gradebook-course-title a')) : '';
      // FUHSD puts the course number after the name ("AP Biology - 3120"); leave it out.
      var title = (meta.course_title || pageTitle.split(': ')[0] || 'Class').replace(/\s+-\s+\d{3,6}[A-Z]?$/, '');
      var section = meta.section_title || pageTitle.split(': ').slice(1).join(': ') || '';

      var categories = (s.grading_category || []).map(function (c) {
        var rep = (final.grading_category || []).find(function (x) { return x.category_id === c.id; });
        return { id: String(c.id), title: c.title, weight: num(c.weight), reported: rep ? num(rep.grade) : null };
      });
      var weightedFlag = meta.options && meta.options.weighted_grading_categories;
      var weighted = weightedFlag !== undefined && weightedFlag !== null
        ? String(weightedFlag) === '1'
        : categories.some(function (c) { return c.weight > 0; });

      var assignments = [];
      var seen = {};
      period.assignment.forEach(function (a) {
        var id = String(a.assignment_id);
        var it = info[id];
        var row = rows[id];
        var graded = a.grade !== null && a.grade !== undefined && a.grade !== '';
        if (!graded && a.exception !== 3 && !it && !row) return; // nothing to show for it
        seen[id] = true;
        var rowTitle = row ? text(row.querySelector('.title')) : '';
        var hidden = (container && !row) || (it && (Number(it.count_in_grade) === 0 || Number(it.collected_only) === 1));
        assignments.push({
          id: id,
          title: (it && it.title) || rowTitle || 'Untitled assignment',
          categoryId: String(a.category_id),
          earned: graded ? num(a.grade) : null,
          max: num(a.max_points),
          exception: a.exception || 0,
          gradedAt: a.timestamp ? a.timestamp * 1000 : null,
          due: parseDue(it && it.due) || parseDue(row ? text(row.querySelector('.due-date')) : ''),
          factor: it && it.factor !== undefined && it.factor !== '' ? num(it.factor) : 1,
          hidden: !!hidden,
          dropped: !!(row && row.classList.contains('dropped')),
        });
      });
      // Rows the page lists that the grades feed left out: upcoming work with no score yet.
      Object.keys(rows).forEach(function (id) {
        if (seen[id]) return;
        var row = rows[id];
        var parent = String(row.getAttribute('data-parent-id') || '');
        if (parent.indexOf(String(period.period_id).replace(/^p/, '')) !== 0) return;
        assignments.push({
          id: id,
          title: text(row.querySelector('.title')) || 'Untitled assignment',
          categoryId: parent.split('-')[1] || '',
          earned: null,
          max: firstNumber(text(row.querySelector('.max-grade'))),
          exception: 0,
          gradedAt: null,
          due: parseDue(text(row.querySelector('.due-date'))),
          factor: 1,
          hidden: false,
          dropped: false,
        });
      });
      if (!assignments.length) continue;

      courses.push({
        id: sid,
        title: title,
        section: section,
        period: period.period_title || '',
        weighted: weighted,
        reported: num(final.grade),
        categories: categories,
        assignments: assignments,
      });
    }

    var graded = {};
    courses.forEach(function (c) { graded[c.id] = true; });
    var other = sectionList
      .filter(function (x) { return !graded[String(x.id)]; })
      .map(function (x) { return { id: String(x.id), title: x.course_title }; });

    return {
      v: 1,
      source: 'schoology',
      host: host,
      syncedAt: Date.now(),
      student: { name: me.data.name_first_preferred || me.data.name_first || '' },
      courses: courses,
      other: other,
    };
  }
  // <<< reader

  if (window.__gradientSyncRunning) return;
  window.__gradientSyncRunning = true;

  var script = document.currentScript;
  var APP = window.__gradientApp || (script && script.src ? new URL('./', script.src).href : null);

  // ---- A small overlay so there is something to look at while it works ----
  var box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;background:#0B0A14;color:#F5F4FB;display:flex;' +
    'flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;text-align:center;' +
    'font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  box.innerHTML =
    '<div style="font-size:34px;font-weight:700;letter-spacing:-.02em;background:linear-gradient(90deg,#FF6FB5,#2DE2FF);' +
    '-webkit-background-clip:text;background-clip:text;color:transparent">Gradient</div>' +
    '<div data-g="msg" style="color:#B4B1C8;max-width:320px">Reading your grades…</div>' +
    '<div style="width:220px;height:4px;border-radius:4px;background:rgba(255,255,255,.1);overflow:hidden">' +
    '<div data-g="bar" style="height:100%;width:8%;border-radius:4px;background:linear-gradient(90deg,#FF6FB5,#2DE2FF);transition:width .35s ease-out"></div></div>' +
    '<button data-g="close" style="display:none;margin-top:8px;padding:10px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.2);' +
    'background:transparent;color:#F5F4FB;font:inherit;cursor:pointer">Close</button>';
  document.body.appendChild(box);
  var msgEl = box.querySelector('[data-g=msg]');
  var barEl = box.querySelector('[data-g=bar]');
  var closeEl = box.querySelector('[data-g=close]');
  closeEl.onclick = function () {
    box.remove();
    window.__gradientSyncRunning = false;
  };
  function step(text, fraction) {
    msgEl.textContent = text;
    barEl.style.width = Math.round(fraction * 100) + '%';
  }
  function fail(text) {
    msgEl.textContent = text;
    msgEl.style.color = '#F5F4FB';
    barEl.parentNode.style.display = 'none';
    closeEl.style.display = '';
  }

  async function run() {
    if (!/(^|\.)schoology\.com$/.test(location.hostname)) {
      fail('Open Schoology first, then tap the Gradient bookmark again.');
      return;
    }
    if (!APP) {
      fail('Gradient could not work out where to send your grades. Save the bookmark again from the Gradient site.');
      return;
    }

    var payload;
    try {
      payload = await read('', location.hostname, step);
    } catch (err) {
      if (err.code === 'login') return fail('Log in to Schoology in this tab, then tap the Gradient bookmark again.');
      if (err.code === 'empty') return fail('Schoology did not hand over any grades. Try again in a minute.');
      throw err;
    }

    step('Opening Gradient…', 0.96);
    var packed = await encode(payload);
    location.href = APP + '#import=' + packed;
  }

  run().catch(function (err) {
    fail('Something went wrong reading your grades. Reload Schoology and try again. (' + (err && err.message ? err.message : err) + ')');
  });
})();
