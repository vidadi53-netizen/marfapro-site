// Бронь без сервера Beget: свободные столы считаются здесь, заявка уходит в ресторан сообщением.
(function () {
  const KEY = 'marfa-bookings';
  const DURATION = 120;
  const TABLES = [
    { id: '1', name: '1', x: 48, y: 46, w: 104, h: 90, seats_min: 1, seats_max: 2, shape: 'round' },
    { id: '2', name: '2', x: 188, y: 46, w: 104, h: 90, seats_min: 1, seats_max: 2, shape: 'round' },
    { id: '3', name: '3', x: 332, y: 40, w: 156, h: 102, seats_min: 1, seats_max: 4, shape: 'rect' },
    { id: '4', name: '4', x: 524, y: 40, w: 156, h: 102, seats_min: 1, seats_max: 4, shape: 'rect' },
    { id: '5', name: '5', x: 48, y: 210, w: 168, h: 112, seats_min: 1, seats_max: 4, shape: 'rect' },
    { id: '6', name: '6', x: 252, y: 200, w: 210, h: 124, seats_min: 1, seats_max: 6, shape: 'rect' },
    { id: '7', name: '7', x: 498, y: 210, w: 182, h: 112, seats_min: 1, seats_max: 4, shape: 'rect' },
    { id: '8', name: '8', x: 48, y: 392, w: 230, h: 124, seats_min: 1, seats_max: 6, shape: 'rect' },
    { id: '9', name: '9', x: 314, y: 382, w: 250, h: 134, seats_min: 1, seats_max: 8, shape: 'rect' },
    { id: '10', name: '10', x: 600, y: 404, w: 104, h: 96, seats_min: 1, seats_max: 2, shape: 'round' },
  ];
  const form = document.getElementById('bk-form');
  if (!form) return;
  const $ = (id) => document.getElementById(id);
  const change = form.dataset.change || '';
  const maxGuests = +$('guests').dataset.max;
  const NS = 'http://www.w3.org/2000/svg';
  const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

  function moscowToday() {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const g = (t) => +p.find((x) => x.type === t).value;
    return new Date(g('year'), g('month') - 1, g('day'));
  }
  function isoOf(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function moscowMinutes() {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const g = (t) => +p.find((x) => x.type === t).value;
    return g('hour') * 60 + g('minute');
  }
  const today = moscowToday();
  const daysBox = document.getElementById('days');
  if (daysBox && !daysBox.children.length) {
    for (let i = 0; i < 14; i++) {
      const d = new Date(today); d.setDate(d.getDate() + i);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'bk-day'; b.dataset.date = isoOf(d);
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(i === 0));
      b.innerHTML = '<small>' + WD[d.getDay()] + '</small><b>' + d.getDate() + '</b>';
      daysBox.appendChild(b);
    }
  }

  const st = { date: form.querySelector('.bk-day').dataset.date, guests: +$('guests').value, time: null, table: null, data: null };
  let req = 0;
  let autoNext = false;

  const plural = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? ' гость' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? ' гостя' : ' гостей');
  const dateLabel = (iso) => new Date(iso + 'T12:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
  const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const overlap = (a, b) => mins(a) < mins(b) + DURATION && mins(b) < mins(a) + DURATION;
  function readStore() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
  function writeStore(rows) { localStorage.setItem(KEY, JSON.stringify(rows)); }
  window.marfaBookings = { KEY, read: readStore, write: writeStore, TABLES };

  function localSlots(date, guests) {
    const rows = readStore().filter((b) => b.date === date && !['cancelled', 'declined'].includes(b.status));
    const nowMin = moscowMinutes();
    const isToday = date === isoOf(today);
    const slots = [];
    for (let m = 11 * 60; m <= 22 * 60; m += 30) {
      const time = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      const past = isToday && m <= nowMin + 30;
      const free = past ? [] : TABLES.filter((t) => guests >= t.seats_min && guests <= t.seats_max && !rows.some((b) => b.table_id === t.id && overlap(b.time, time))).map((t) => t.id);
      slots.push({ time, free });
    }
    return { duration: DURATION, tables: TABLES, slots };
  }

  function platformName() {
    const q = new URLSearchParams(location.search);
    let utm = null;
    try { utm = JSON.parse(sessionStorage.getItem('marfa-utm') || 'null'); } catch (e) {}
    const src = q.get('src') || '';
    return ((q.get('utm_source') || (utm && utm.utm_source) || (src && src !== 'direct' ? src : '') || 'direct') + '').toLowerCase();
  }
  function bumpBooking(platform) {
    try {
      const stats = JSON.parse(localStorage.getItem('marfa-stats') || '{}');
      const bucket = stats[st.date] || (stats[st.date] = {});
      const cell = bucket[platform] || (bucket[platform] = { visits: 0, bookings: 0 });
      cell.bookings += 1;
      localStorage.setItem('marfa-stats', JSON.stringify(stats));
    } catch (e) {}
  }
  function messageText(body, tableName) {
    const when = new Date(body.date + 'T12:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
    return [
      'Бронь «Марфа»',
      'Дата: ' + body.date,
      'Когда: ' + when + ', ' + body.time,
      'Гости: ' + body.guests,
      'Стол: ' + (tableName ? '№' + tableName : 'любой свободный'),
      'Имя: ' + body.name,
      'Телефон: ' + body.phone,
      'Источник: ' + (body.source || 'direct'),
      body.comment ? 'Комментарий: ' + body.comment : '',
    ].filter(Boolean).join('\n');
  }

  async function load() {
    const my = ++req;
    $('slots').innerHTML = '<p class="muted">Загружаем свободное время…</p>';
    try {
      const data = localSlots(st.date, st.guests);
      if (my !== req) return;
      st.data = data;
      if (!autoNext && !data.slots.some((s) => s.free.length)) {
        autoNext = true;
        const days = [...form.querySelectorAll('.bk-day')];
        const i = days.findIndex((x) => x.dataset.date === st.date);
        if (i === 0 && days[1]) { days[1].click(); return; }
      }
      autoNext = true;
      const slot = data.slots.find((s) => s.time === st.time && s.free.length);
      if (!slot) { st.time = null; st.table = null; }
      else if (st.table && !slot.free.includes(st.table)) st.table = null;
      draw();
    } catch (e) {
      if (my === req) $('slots').innerHTML = '<p class="bk-error">Не получилось загрузить время. Обновите страницу или позвоните нам.</p>';
    }
  }

  function draw() {
    const d = st.data;
    $('g-out').textContent = plural(st.guests);
    $('g-minus').disabled = st.guests <= 1;
    $('g-plus').disabled = st.guests >= maxGuests;
    $('dur').textContent = d ? '· бронь на ' + (d.duration % 60 ? (d.duration / 60).toFixed(1).replace('.', ',') : d.duration / 60) + ' ч' : '';
    const box = $('slots');
    box.replaceChildren();
    if (d && !d.slots.length) box.innerHTML = '<p class="muted">На этот день онлайн-бронь уже закрыта. Выберите другой день или позвоните.</p>';
    if (d && d.slots.length && !d.slots.some((s) => s.free.length)) box.insertAdjacentHTML('beforeend', '<p class="muted">На этот день всё занято для компании такого размера. Попробуйте другой день или позвоните — постараемся помочь.</p>');
    (d ? d.slots : []).forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'bk-slot'; b.textContent = s.time;
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(s.time === st.time));
      b.disabled = !s.free.length;
      if (b.disabled) b.title = 'Нет свободных столов';
      b.addEventListener('click', () => { st.time = s.time; if (st.table && !s.free.includes(st.table)) st.table = null; draw(); });
      box.appendChild(b);
    });
    drawFloor();
    $('s-date').textContent = dateLabel(st.date);
    $('s-time').textContent = st.time || '—';
    $('s-guests').textContent = plural(st.guests);
    const t = d && st.table ? d.tables.find((x) => x.id === st.table) : null;
    $('s-table').textContent = t ? '№' + t.name : 'подберём';
    $('submit').disabled = !st.time;
  }

  function drawFloor() {
    const svg = $('floor');
    svg.replaceChildren();
    const d = st.data;
    if (!d) return;
    const slot = st.time ? d.slots.find((s) => s.time === st.time) : null;
    d.tables.forEach((t0) => {
      const P = 9;
      const t = { ...t0, x: t0.x - P, y: t0.y - P, w: t0.w + 2 * P, h: t0.h + 2 * P };
      const fits = t.seats_min <= st.guests && st.guests <= t.seats_max;
      const free = slot ? slot.free.includes(t.id) : fits;
      const cls = !fits ? 'small' : !free ? 'busy' : st.table === t.id ? 'sel' : 'free';
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'tb ' + cls);
      const label = 'Стол ' + t.name + ', до ' + t.seats_max + ' мест, ' + (cls === 'small' ? 'не подходит по размеру' : cls === 'busy' ? 'занят' : 'свободен');
      g.setAttribute('aria-label', label);
      const chair = (x, y, w, h) => { const r = document.createElementNS(NS, 'rect'); Object.entries({ x, y, width: w, height: h, rx: 4, class: 'chair' }).forEach(([k, v]) => r.setAttribute(k, v)); g.appendChild(r); };
      const cw = 22, ch = 9, gap = 5;
      const perSide = Math.max(1, Math.round(t.h / 75));
      chair(t.x + t.w / 2 - cw / 2, t.y - ch - gap, cw, ch);
      chair(t.x + t.w / 2 - cw / 2, t.y + t.h + gap, cw, ch);
      for (let i = 0; i < perSide; i++) {
        const cy = t.y + (t.h / perSide) * (i + 0.5) - cw / 2;
        chair(t.x - ch - gap, cy, ch, cw);
        chair(t.x + t.w + gap, cy, ch, cw);
      }
      const r = document.createElementNS(NS, 'rect');
      Object.entries({ x: t.x, y: t.y, width: t.w, height: t.h, rx: t.shape === 'round' ? Math.min(t.w, t.h) / 2 : 10, class: 'top' }).forEach(([k, v]) => r.setAttribute(k, v));
      g.appendChild(r);
      const tx = document.createElementNS(NS, 'text');
      tx.setAttribute('x', t.x + t.w / 2); tx.setAttribute('y', t.y + t.h / 2 + 1);
      tx.setAttribute('text-anchor', 'middle'); tx.setAttribute('dominant-baseline', 'middle');
      tx.textContent = t.name;
      g.appendChild(tx);
      const sub = document.createElementNS(NS, 'text');
      sub.setAttribute('x', t.x + t.w / 2); sub.setAttribute('y', t.y + t.h / 2 + 19);
      sub.setAttribute('text-anchor', 'middle'); sub.setAttribute('class', 'seats');
      sub.textContent = 'до ' + t.seats_max;
      g.appendChild(sub);
      if (cls === 'free' || cls === 'sel') {
        g.setAttribute('role', 'button'); g.setAttribute('tabindex', '0');
        g.setAttribute('aria-pressed', String(cls === 'sel'));
        const pick = () => {
          if (!st.time) { $('table-hint').textContent = 'Сначала выберите время — покажем, какие столы свободны.'; return; }
          st.table = st.table === t.id ? null : t.id; draw();
        };
        g.addEventListener('click', pick);
        g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      }
      svg.appendChild(g);
    });
  }

  form.querySelectorAll('.bk-day').forEach((b) => b.addEventListener('click', () => {
    form.querySelectorAll('.bk-day').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    st.date = b.dataset.date; load();
  }));
  $('g-minus').addEventListener('click', () => { if (st.guests > 1) { st.guests--; load(); } });
  $('g-plus').addEventListener('click', () => { if (st.guests < maxGuests) { st.guests++; load(); } });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = $('error');
    err.hidden = true;
    const body = { date: st.date, time: st.time, guests: st.guests, table_id: st.table, change, consent: true };
    if (!change) {
      Object.assign(body, { name: $('name').value.trim(), phone: $('phone').value.trim(), comment: $('comment').value.trim(),
        website: $('website').value, consent: $('consent').checked });
      const miss = !body.name ? 'Укажите имя.' : !body.phone ? 'Укажите телефон.' : !body.consent ? 'Отметьте согласие на обработку данных.' : '';
      if (miss) { err.textContent = miss; err.hidden = false; return; }
    }
    if (body.website) { form.hidden = true; $('done').hidden = false; return; }
    const source = platformName();
    body.source = source;
    const table = st.data.tables.find((x) => x.id === st.table);
    const text = messageText(body, table && table.name);
    const row = { id: Date.now().toString(36), date: body.date, time: body.time, guests: body.guests, table_id: body.table_id, table: table ? table.name : '', name: body.name, phone: body.phone, comment: body.comment || '', source, status: 'pending', created: new Date().toISOString() };
    const rows = readStore(); rows.push(row); writeStore(rows);
    bumpBooking(source);
    const when = new Date(body.date + 'T12:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) + ', ' + body.time;
    form.hidden = true;
    $('done').hidden = false;
    $('done-title').textContent = 'Заявка готова';
    $('done-text').textContent = when[0].toUpperCase() + when.slice(1) + ', ' + plural(body.guests) + (table ? ', стол №' + table.name : '') + '. Отправьте сообщение в ресторан — стол удерживается после подтверждения.';
    $('done-tg').href = 'https://t.me/share/url?url=' + encodeURIComponent('https://marfapro.ru/booking/') + '&text=' + encodeURIComponent(text);
    $('done-manage').href = 'sms:+79806593939?body=' + encodeURIComponent(text);
    $('done').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  load();
})();
