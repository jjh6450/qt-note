(function () {
  'use strict';
  const { BOOKS, OLD_TESTAMENT_COUNT, dateKey, parseKey, addDays, passageFor, addPlan, label, readUrl } = window.QT;
  const STORE_KEY = 'qtnote.v1';
  const SYNC_KEY = 'qtnote.sync'; // 연결 키는 기록·백업 파일과 분리해서 보관한다.
  const CLOUD_KEY = 'qtnote.cloud'; // 로그인 계정의 동기화 상태
  const OWNER_KEY = 'qtnote.owner'; // 이 기기의 기록 주인 (다른 계정에 섞여 올라가지 않게)
  const TERMS_VERSION = '2026-12-10';
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  /* ---------- 저장소 ---------- */
  const emptyState = () => ({ plans: [], plansAt: 0, entries: {}, deleted: {}, lastBackup: null });
  const isKey = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const isPassage = (p) => p && Number.isInteger(p.book) && BOOKS[p.book] &&
    Number.isInteger(p.chapter) && p.chapter >= 1 && p.chapter <= BOOKS[p.book][1];

  /* 저장된 데이터나 백업 파일에서 올바른 항목만 골라낸다. */
  function sanitize(raw) {
    if (!raw || !Array.isArray(raw.plans) || !raw.entries || typeof raw.entries !== 'object') {
      throw new Error('QT노트 데이터 형식이 아닙니다');
    }
    const clean = emptyState();
    clean.plans = raw.plans.filter((p) => isPassage(p) && isKey(p.start))
      .map((p) => ({ start: p.start, book: p.book, chapter: p.chapter }));
    for (const [key, e] of Object.entries(raw.entries)) {
      if (!isKey(key) || !isPassage(e)) continue;
      clean.entries[key] = {
        book: e.book, chapter: e.chapter,
        verse: String(e.verse || ''), memo: String(e.memo || ''),
        updatedAt: Number(e.updatedAt) || 0,
        done: e.done === true
      };
    }
    clean.plansAt = Number(raw.plansAt) || 0;
    for (const [key, at] of Object.entries(raw.deleted || {})) {
      if (isKey(key) && !clean.entries[key] && Number(at) > 0) clean.deleted[key] = Number(at);
    }
    clean.lastBackup = isKey(raw.lastBackup) ? raw.lastBackup : null;
    return clean;
  }

  let storageBroken = false;
  function load() {
    let text = null;
    try {
      text = localStorage.getItem(STORE_KEY);
      return text ? sanitize(JSON.parse(text)) : emptyState();
    } catch (err) {
      // 읽지 못한 원본은 덮어쓰기 전에 따로 보관한다.
      try { if (text) localStorage.setItem(STORE_KEY + '.broken', text); } catch (_) { /* 무시 */ }
      storageBroken = true;
      return emptyState();
    }
  }

  let state = load();

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      if (window.QTGroupsUI) window.QTGroupsUI.notify();
      return true;
    } catch (err) {
      toast('저장하지 못했어요. 저장 공간이나 비공개 모드를 확인해 주세요.');
      return false;
    }
  }

  /* ---------- 화면 상태 ---------- */
  let today = dateKey(new Date());
  let selected = today;
  let calMonth = today.slice(0, 7);

  const hasText = (e) => Boolean(e && (e.verse.trim() || e.memo.trim()));
  const isComplete = (e) => Boolean(e && e.verse.trim() && e.memo.trim());
  const isDone = (key) => Boolean(state.entries[key] && state.entries[key].done);

  /* 놓친 날의 본문을 오늘부터 이어서 한다. 마지막으로 완료한 다음 날의 본문이 오늘의 본문이 된다. */
  let cloudReady = false; // 이번에 켠 뒤 서버와 한 번이라도 맞춘 적이 있는지
  function rollOver() {
    if (!state.plans.length) return false;
    if (usesCloud() && !cloudReady && navigator.onLine) return false; // 다른 기기의 기록을 받은 뒤에 판단한다.
    if (hasText(state.entries[today])) return false;
    const first = state.plans.reduce((m, p) => (p.start < m ? p.start : m), state.plans[0].start);
    let lastDone = '';
    for (const [key, e] of Object.entries(state.entries)) if (e.done && key < today && key > lastDone) lastDone = key;
    let from = lastDone ? addDays(lastDone, 1) : first;
    if (from < first) from = first;
    let missed = null;
    for (let i = 0; from < today && i < 1500; i++, from = addDays(from, 1)) {
      missed = passageFor(state.plans, from);
      if (missed) break;
    }
    if (!missed) return false;
    const current = passageFor(state.plans, today);
    if (current && current.book === missed.book && current.chapter === missed.chapter) return false;
    state.plans = addPlan(state.plans, { start: today, book: missed.book, chapter: missed.chapter });
    state.plansAt = Date.now();
    if (!persist()) return false;
    scheduleSync();
    if (!$('#view-day').hidden && selected === today) renderDay();
    toast(`놓친 말씀을 이어서 해요. 오늘은 ${label(missed)}이에요.`);
    return true;
  }

  /* 해당 날짜까지 며칠 연속으로 완료했는지 센다. */
  function runLength(key) {
    let count = 0;
    while (isDone(addDays(key, -count))) count++;
    return count;
  }
  // 연속 7일째가 될 때마다 금색 도장
  const isGold = (key) => isDone(key) && runLength(key) % 7 === 0;

  function stampElement(key, extraClass) {
    const gold = isGold(key);
    const el = document.createElement('span');
    el.className = `stamp ${extraClass}${gold ? ' gold' : ''}`;
    const word = document.documentElement.dataset.stampText || '아멘';
    el.textContent = gold ? `★\n${word}` : word;
    return el;
  }

  const prettyDate = (key) => {
    const d = parseKey(key);
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
  };

  let toastTimer;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  function show(view) {
    $$('.view').forEach((el) => { el.hidden = el.id !== `view-${view}`; });
    $('#tabs').hidden = view === 'setup' || view === 'login';
    $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === view));
    if (view === 'day') renderDay();
    if (view === 'calendar') renderCalendar();
    if (view === 'list') renderList();
    if (view === 'settings') renderSettings();
    $('#quick-style').hidden = true;
    if (view === 'style') renderStyle();
    if (view === 'groups') window.QTGroupsUI.render();
    window.scrollTo(0, 0);
  }

  /* ---------- 하루 페이지 ---------- */
  function autoGrow(el) {
    const y = window.scrollY;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    window.scrollTo(0, y);
  }

  function renderDay() {
    const d = parseKey(selected);
    $('#day-year').textContent = d.getFullYear();
    $('#day-date').textContent = prettyDate(selected);
    $('#go-today').hidden = selected === today;

    const entry = state.entries[selected];
    const planned = passageFor(state.plans, selected);
    const passage = entry || planned;
    const closed = selected < today; // 지난 날은 닫혀서 볼 수만 있다.
    const empty = !hasText(entry);

    $('.passage').hidden = !passage;
    $('#editor').hidden = !passage || (closed && empty);
    $('#closed-note').hidden = !(passage && closed && empty);
    $('#no-plan').hidden = Boolean(passage);
    $('#verse').readOnly = closed;
    $('#memo').readOnly = closed;
    $('[data-action=paste]').hidden = closed;

    const differs = Boolean(!closed && entry && planned &&
      (entry.book !== planned.book || entry.chapter !== planned.chapter));
    $('#mismatch').hidden = !differs;
    if (differs) $('#mismatch-text').textContent = `지금 계획에서 이 날의 본문은 ${label(planned)}이에요.`;

    if (!passage) return;
    $('#passage-title').textContent = label(passage);
    $('#passage-link').href = readUrl(passage);
    $('#verse').value = entry ? entry.verse : '';
    $('#memo').value = entry ? entry.memo : '';
    $('#save-status').textContent = '';
    renderDone();
    autoGrow($('#verse'));
    autoGrow($('#memo'));
  }

  /* 도장과 완료 버튼 상태 */
  function renderDone() {
    const entry = state.entries[selected];
    const done = isDone(selected);
    const slot = $('#page-stamp');
    slot.textContent = '';
    if (done) slot.appendChild(stampElement(selected, 'big'));

    const button = $('#complete');
    const future = selected > today;
    const closed = selected < today;
    button.hidden = done || future || closed;
    button.disabled = !isComplete(entry);
    $('#complete-hint').textContent = done ? '이 날의 QT를 완료했어요 🎉'
      : future || closed ? '' : isComplete(entry) ? '' : '요절과 깨달은 바를 모두 쓰면 도장을 찍을 수 있어요.';
  }

  function complete() {
    const entry = state.entries[selected];
    if (!isComplete(entry) || selected !== today) return;
    entry.done = true;
    entry.updatedAt = Date.now();
    if (!persist()) { entry.done = false; return; }
    document.activeElement.blur();
    renderDone();
    celebrate();
    scheduleSync();
  }

  function celebrate() {
    const run = runLength(selected);
    const stamp = $('#celebrate-stamp');
    stamp.textContent = '';
    stamp.appendChild(stampElement(selected, 'huge'));
    $('#celebrate-title').textContent =
      run % 7 === 0 ? `${run}일 연속! 금색 도장 획득` : selected === today ? '오늘의 QT 성공!' : 'QT 성공!';
    $('#celebrate-text').textContent = run % 7 === 0
      ? '꾸준히 말씀 앞에 나온 걸음이 정말 귀해요.'
      : `${run > 1 ? `${run}일 연속이에요. ` : ''}금색 도장까지 ${7 - (run % 7)}일 남았어요.`;
    $('#celebrate').hidden = false;
    $('#celebrate button').focus();
  }

  /* 입력할 때마다 바로 저장해서 앱을 닫아도 글이 남게 한다. */
  function saveEntry() {
    if (selected < today) return;
    const old = state.entries[selected];
    const passage = old || passageFor(state.plans, selected);
    if (!passage) return;
    const entry = {
      book: passage.book, chapter: passage.chapter,
      verse: $('#verse').value, memo: $('#memo').value,
      updatedAt: Date.now()
    };
    // 완료한 뒤 고쳐 써도 도장은 유지하고, 한 칸을 모두 지우면 해제한다.
    entry.done = Boolean(old && old.done) && isComplete(entry);
    if (hasText(entry)) {
      state.entries[selected] = entry;
      delete state.deleted[selected];
    } else if (old) {
      delete state.entries[selected];
      state.deleted[selected] = entry.updatedAt; // 지운 사실도 다른 기기에 전달한다.
    }
    const ok = persist();
    const status = $('#save-status');
    status.classList.toggle('error', !ok);
    status.textContent = ok ? '저장됨 ✓' : '저장 실패';
    if (!hasText(entry) && old) renderDay();
    else renderDone();
    scheduleSync();
  }

  async function paste() {
    const box = $('#verse');
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) { toast('복사한 내용이 없어요.'); return; }
      box.value = box.value.trim() ? `${box.value.trimEnd()}\n${text}` : text;
      saveEntry();
      autoGrow(box);
    } catch (err) {
      box.focus();
      toast('입력칸을 길게 눌러 ‘붙여넣기’를 선택해 주세요.');
    }
  }

  /* ---------- 달력 ---------- */
  function streak() {
    // 오늘 아직 안 썼다면 어제까지의 연속 기록을 보여준다.
    return runLength(isDone(today) ? today : addDays(today, -1));
  }

  let calMode = 'me'; // 'me' 또는 소그룹 id

  function renderCalMode() {
    const host = $('#cal-mode');
    const groups = window.QTGroupsUI.list();
    if (calMode !== 'me' && !groups.some((g) => g.gid === calMode)) calMode = 'me';
    host.hidden = groups.length === 0;
    host.textContent = '';
    for (const [id, name] of [['me', '내 묵상']].concat(groups.map((g) => [g.gid, g.name]))) {
      const b = element('button', '', name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(calMode === id));
      b.addEventListener('click', () => { calMode = id; renderCalendar(); });
      host.appendChild(b);
    }
  }

  async function renderGroupCalendar() {
    const month = calMonth;
    const mode = calMode;
    const [y, m] = month.split('-').map(Number);
    const info = await window.QTGroupsUI.monthProgress(mode, month);
    if (!info || calMode !== mode || calMonth !== month || $('#view-calendar').hidden) return;
    const grid = $('#cal-grid');
    grid.textContent = '';
    const lead = new Date(y, m - 1, 1).getDay();
    for (let i = 0; i < lead; i++) grid.appendChild(document.createElement('span'));
    const days = new Date(y, m, 0).getDate();
    let full = 0;
    let mine = 0;
    for (let day = 1; day <= days; day++) {
      const key = `${month}-${String(day).padStart(2, '0')}`;
      const percent = info.percent[key] || 0;
      if (percent >= 100) full++;
      if (info.mine[key]) mine++;
      const cell = element('button', 'cell');
      cell.classList.toggle('done', percent >= 100);
      cell.classList.toggle('today', key === today);
      cell.setAttribute('aria-label', `${prettyDate(key)} 소그룹 ${percent}% 완료`);
      cell.innerHTML = `<b>${day}</b><i></i>`;
      if (percent > 0) cell.appendChild(window.QTGroupsUI.stamp(percent, 'mini', Boolean(info.gold[key])));
      cell.addEventListener('click', () => window.QTGroupsUI.openGroup(mode, key));
      grid.appendChild(cell);
    }
    $('#progress-text').textContent = `${m}월 전원 완료 ${full}일 · 내가 한 날 ${mine}일 (그룹 ${info.total}명)`;
  }

  function renderCalendar() {
    const [y, m] = calMonth.split('-').map(Number);
    $('#cal-title').textContent = `${y}년 ${m}월`;
    renderCalMode();
    $('.stats').hidden = calMode !== 'me';
    if (calMode !== 'me') {
      renderGroupCalendar().catch(() => { $('#progress-text').textContent = '그룹 도장을 불러오지 못했어요.'; });
      return;
    }
    const grid = $('#cal-grid');
    grid.textContent = '';
    const lead = new Date(y, m - 1, 1).getDay();
    for (let i = 0; i < lead; i++) grid.appendChild(document.createElement('span'));

    let monthCount = 0;
    const days = new Date(y, m, 0).getDate();
    for (let day = 1; day <= days; day++) {
      const key = `${calMonth}-${String(day).padStart(2, '0')}`;
      const done = isDone(key);
      const draft = !done && hasText(state.entries[key]);
      if (done) monthCount++;
      const cell = document.createElement('button');
      cell.className = 'cell';
      cell.classList.toggle('done', done);
      cell.classList.toggle('draft', draft);
      cell.classList.toggle('today', key === today);
      cell.classList.toggle('missed', !done && !draft && key < today && Boolean(passageFor(state.plans, key)));
      cell.setAttribute('aria-label', `${prettyDate(key)}${done ? ' QT 완료' : draft ? ' 작성 중' : ''}`);
      cell.innerHTML = `<b>${day}</b><i></i>`;
      if (done) cell.appendChild(stampElement(key, 'mini'));
      cell.addEventListener('click', () => { selected = key; show('day'); });
      grid.appendChild(cell);
    }
    $('#stat-streak').textContent = streak();
    $('#stat-month').textContent = monthCount;
    $('#stat-total').textContent = Object.values(state.entries).filter((e) => e.done).length;
    $('#progress-text').textContent = monthCount === days
      ? `🏆 ${m}월 개근! ${days}일 모두 성공했어요`
      : `${m}월 도장 ${monthCount} / ${days}`;
  }

  function moveMonth(n) {
    const [y, m] = calMonth.split('-').map(Number);
    calMonth = dateKey(new Date(y, m - 1 + n, 1)).slice(0, 7);
    renderCalendar();
  }

  /* ---------- 기록 목록 ---------- */
  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function renderList() {
    const query = $('#search').value.trim().toLowerCase();
    const list = $('#list');
    list.textContent = '';
    const keys = Object.keys(state.entries).sort().reverse().filter((key) => {
      const e = state.entries[key];
      return hasText(e) && `${label(e)}\n${e.verse}\n${e.memo}`.toLowerCase().includes(query);
    });
    if (!keys.length) {
      list.appendChild(element('p', 'empty', query ? '검색 결과가 없어요.' : '아직 기록이 없어요. 첫 묵상을 남겨보세요.'));
      return;
    }
    let month = '';
    for (const key of keys) {
      const e = state.entries[key];
      if (key.slice(0, 7) !== month) {
        month = key.slice(0, 7);
        list.appendChild(element('h2', 'month-label', `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`));
      }
      const card = element('button', 'entry');
      const meta = element('span', 'meta');
      meta.append(element('b', '', label(e)), element('span', '', prettyDate(key)));
      card.appendChild(meta);
      if (e.verse.trim()) card.appendChild(element('span', 'q', e.verse.trim()));
      if (e.memo.trim()) card.appendChild(element('span', 'm', e.memo.trim()));
      card.addEventListener('click', () => { selected = key; show('day'); });
      list.appendChild(card);
    }
  }

  /* ---------- 묵상 계획 ---------- */
  function fillBookSelect(select) {
    [['구약', 0, OLD_TESTAMENT_COUNT], ['신약', OLD_TESTAMENT_COUNT, BOOKS.length]].forEach(([name, from, to]) => {
      const group = document.createElement('optgroup');
      group.label = name;
      for (let i = from; i < to; i++) group.appendChild(new Option(BOOKS[i][0], i));
      select.appendChild(group);
    });
  }

  function fillChapters(form) {
    const select = form.elements.chapter;
    select.textContent = '';
    for (let c = 1; c <= BOOKS[form.elements.book.value][1]; c++) select.appendChild(new Option(c, c));
  }

  const formPlan = (form) => ({
    start: form.elements.start.value,
    book: Number(form.elements.book.value),
    chapter: Number(form.elements.chapter.value)
  });

  function updatePreview(form) {
    const plan = formPlan(form);
    const box = form.querySelector('.plan-preview');
    if (!plan.start) { box.textContent = '시작 날짜를 골라 주세요.'; return; }
    box.textContent = [0, 1, 2].map((n) => {
      const key = addDays(plan.start, n);
      return `${prettyDate(key)}  ${label(passageFor([plan], key))}`;
    }).join('\n');
  }

  function resetForm(form, plan) {
    form.elements.book.value = plan.book;
    fillChapters(form);
    form.elements.chapter.value = plan.chapter;
    form.elements.start.value = today;
    updatePreview(form);
  }

  function setupForm(form) {
    fillBookSelect(form.elements.book);
    resetForm(form, { book: OLD_TESTAMENT_COUNT, chapter: 1 }); // 기본값: 마태복음 1장
    form.elements.book.addEventListener('change', () => { fillChapters(form); updatePreview(form); });
    form.elements.chapter.addEventListener('change', () => updatePreview(form));
    form.elements.start.addEventListener('input', () => updatePreview(form));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const plan = formPlan(form);
      if (!plan.start) return;
      const replacing = state.plans.length > 0;
      if (replacing && !confirm(`${prettyDate(plan.start)}부터 ${label(plan)}(으)로 새로 배정할까요?`)) return;
      state.plans = addPlan(state.plans, plan);
      state.plansAt = Date.now();
      if (!persist()) return;
      scheduleSync();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      selected = plan.start;
      show('day');
    });
  }

  function renderSettings() {
    const form = $('#view-settings .plan-form');
    resetForm(form, passageFor(state.plans, today) || state.plans[state.plans.length - 1] ||
      { book: OLD_TESTAMENT_COUNT, chapter: 1 });
    renderSync();
    $('#last-backup').textContent = state.lastBackup
      ? `마지막 백업: ${state.lastBackup}`
      : '아직 백업한 적이 없어요.';
  }

  /* ---------- 백업 / 복원 ---------- */
  async function exportBackup() {
    const name = `QT노트-백업-${today}.json`;
    const text = JSON.stringify({ ...state, lastBackup: today }, null, 2);
    const file = new File([text], name, { type: 'application/json' });
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (err) {
        if (err.name !== 'AbortError') toast('백업 파일을 저장하지 못했어요.');
        return;
      }
    } else {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    state.lastBackup = today;
    persist();
    renderSettings();
  }

  /* 같은 날짜의 기록은 더 최근에 수정한 쪽을 남긴다. */
  async function importBackup(file) {
    let incoming;
    try {
      incoming = sanitize(JSON.parse(await file.text()));
    } catch (err) {
      toast('QT노트 백업 파일이 아니에요.');
      return;
    }
    const count = Object.keys(incoming.entries).length;
    if (!confirm(`백업에 있는 기록 ${count}개를 불러올까요?\n같은 날짜는 더 최근에 쓴 내용이 남아요.`)) return;
    for (const [key, e] of Object.entries(incoming.entries)) {
      const mine = state.entries[key];
      if (!mine || e.updatedAt > mine.updatedAt) {
        state.entries[key] = e;
        delete state.deleted[key];
      }
    }
    if (incoming.plans.length) {
      state.plans = incoming.plans;
      state.plansAt = Date.now();
    }
    if (!persist()) return;
    scheduleSync();
    selected = today;
    show(state.plans.length ? 'day' : 'setup');
    toast('불러왔어요.');
  }

  /* ---------- 동기화 ---------- */
  function loadSync() {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY)); } catch (err) { return null; }
  }
  let sync = loadSync();
  let syncing = false;
  let syncAgain = false;
  let syncTimer;
  let composing = false;
  let syncMessage = '';
  let syncFailed = false;

  const saveSync = () => localStorage.setItem(SYNC_KEY, JSON.stringify(sync));

  function setSyncMessage(message, failed) {
    syncMessage = message;
    syncFailed = Boolean(failed);
    renderSync();
  }

  function renderSync() {
    const signedIn = Boolean(account);
    $('#login-form').hidden = signedIn;
    $('#account').hidden = !signedIn;
    if (signedIn) $('#account-email').textContent = `${account.email} 계정으로 로그인했어요.`;
    $('#legacy-sync').hidden = !sync || usesCloud();
    if (sync) $('#sync-repo').textContent = `연결된 저장소: ${sync.repo}`;

    let message = syncMessage;
    let failed = syncFailed;
    if (usesCloud()) {
      message = cloudMessage || (cloudMeta && cloudMeta.lastSync ? `마지막 동기화: ${cloudMeta.lastSync}` : '');
      failed = cloudFailed;
    } else if (!message && sync && sync.lastSync) {
      message = `마지막 동기화: ${sync.lastSync}`;
    }
    $$('.sync-status').forEach((el) => {
      el.textContent = message;
      el.classList.toggle('error', failed);
    });
  }

  /* 한글을 조합하는 도중에는 입력창 내용을 바꾸지 않는다. */
  const waitUntilIdle = () => new Promise((resolve) => {
    (function check() { if (composing) setTimeout(check, 300); else resolve(); })();
  });

  /* 동기화로 받은 내용을 화면에 반영한다. 보고 있는 내용이 바뀐 경우에만 다시 그린다. */
  function refresh(before) {
    if (before === JSON.stringify([state.plans, state.entries])) return;
    if (!$('#view-login').hidden) { if (account && state.plans.length) show('day'); return; }
    if (!$('#view-setup').hidden) { if (state.plans.length) show('day'); return; }
    if (!$('#view-day').hidden) {
      const focused = document.activeElement;
      const entry = state.entries[selected];
      const sameText = entry && $('#verse').value === entry.verse && $('#memo').value === entry.memo;
      const caret = focused && focused.tagName === 'TEXTAREA' ? focused.selectionStart : null;
      if (sameText) renderDone();
      else {
        renderDay();
        if (caret !== null) focused.setSelectionRange(caret, caret);
      }
    }
    if (!$('#view-calendar').hidden) renderCalendar();
    if (!$('#view-list').hidden) renderList();
  }

  async function runSync(target) {
    await window.QTSync.run({
      config: target,
      fetcher: (url, options) => fetch(url, options),
      parse: sanitize,
      getLocal: () => state,
      getBase: () => target.base,
      waitUntilIdle,
      apply: (merged, agreed) => {
        const before = JSON.stringify([state.plans, state.entries]);
        state = { ...merged, lastBackup: state.lastBackup };
        if (!persist()) throw new Error('기기에 저장하지 못해 동기화를 멈췄어요.');
        Object.assign(target.base, agreed);
        refresh(before);
      }
    }).then((revs) => {
      target.base = revs;
      target.lastSync = new Date().toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
    });
  }

  async function syncNow() {
    clearTimeout(syncTimer);
    if (usesCloud()) { resumeCloud(); return; }
    if (!sync) return;
    if (syncing) { syncAgain = true; return; }
    syncing = true;
    const target = sync;
    setSyncMessage('동기화 중…');
    try {
      await runSync(target);
      if (sync === target) { saveSync(); setSyncMessage(''); }
    } catch (err) {
      if (sync === target) { saveSync(); setSyncMessage(`⚠️ ${err.message}`, true); }
    }
    syncing = false;
    if (syncAgain) { syncAgain = false; syncNow(); }
  }

  function scheduleSync() {
    if (!sync && !usesCloud()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, usesCloud() ? 1500 : 4000);
  }

  function disconnect() {
    if (!confirm('이 기기의 동기화 연결을 해제할까요?\n기록은 지워지지 않아요.')) return;
    sync = null;
    localStorage.removeItem(SYNC_KEY);
    setSyncMessage('');
  }

  /* ---------- 꾸미기 ---------- */
  const Theme = window.QTTheme;
  let prefs = Theme.load();

  /* 바꾼 설정을 저장하고 화면에 적용한다. fromServer가 true면 받은 시각을 그대로 유지한다. */
  function setPrefs(patch, fromServer) {
    prefs = Theme.cleanPrefs({ ...prefs, ...patch, at: fromServer ? patch.at : Date.now() });
    Theme.save(prefs);
    Theme.apply(prefs);
    Theme.applyIcon(prefs);
    if (!$('#view-style').hidden) renderStyle();
    if (!$('#quick-style').hidden) renderQuick();
    if (!$('#view-day').hidden) renderDone();
    if (!fromServer) scheduleSync();
  }

  function swatchButton(node, text, pressed, onClick) {
    const b = element('button', 'swatch');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(pressed));
    b.append(node, element('span', '', text));
    b.addEventListener('click', onClick);
    return b;
  }

  function fillThemes(host) {
    host.textContent = '';
    const chips = (colors) => {
      const row = element('div', 'chips');
      for (const color of colors) { const i = element('i'); i.style.background = color; row.appendChild(i); }
      return row;
    };
    const T = Theme.THEMES;
    const entries = [['auto', '자동', [T.paper.bg, T.paper.accent, T.night.bg, T.night.accent]]]
      .concat(Theme.THEME_IDS.map((id) => [id, T[id].name, [T[id].bg, T[id].paper, T[id].accent]]));
    for (const [id, name, colors] of entries) {
      host.appendChild(swatchButton(chips(colors), name, prefs.theme === id,
        () => setPrefs({ theme: id, accent: null, bg: null })));
    }
  }

  function fillColors(accentInput, bgInput) {
    const base = prefs.theme === 'auto' ? document.documentElement.dataset.theme : prefs.theme;
    const shown = Theme.palette(base, { accent: prefs.accent, bg: prefs.bg });
    accentInput.value = shown.accent;
    bgInput.value = shown.bg;
  }

  function fillFonts(serifSelect, sansSelect) {
    for (const [select, key] of [[serifSelect, 'serif'], [sansSelect, 'sans']]) {
      if (!select.options.length) for (const [fid, f] of Object.entries(Theme.FONTS)) select.appendChild(new Option(f.name, fid));
      select.value = prefs[key];
    }
  }

  function fillSizes(host) {
    host.textContent = '';
    for (const [value, name] of Object.entries(Theme.SIZES)) {
      const b = element('button', '', name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(prefs.size === Number(value)));
      b.addEventListener('click', () => setPrefs({ size: Number(value) }));
      host.appendChild(b);
    }
  }

  /* 다이어리 꾸미기: 종이, 마스킹테이프, 테두리, 모서리 장식, 도장 모양, 형광펜 */
  let decoCat = 'bg';

  function fillDeco(host, only) {
    host.textContent = '';
    const grid = () => element('div', 'swatches deco-grid');
    const pick = (key, id) => () => setPrefs({ [key]: id });
    /* 한 묶음: 항목마다 미리보기를 만들어 고르기 버튼으로 늘어놓는다. */
    const section = (cat, title, key, table, preview) => {
      if (only && only !== cat) return;
      const list = grid();
      list.dataset.key = key;
      for (const [id, value] of Object.entries(table)) {
        const name = Array.isArray(value) ? value[0] : value;
        const button = swatchButton(preview(id, value), name, prefs[key] === id, pick(key, id));
        button.dataset.id = id;
        list.appendChild(button);
      }
      host.appendChild(element('h3', 'deco-title', title));
      host.appendChild(list);
    };
    const box = (className, data) => {
      const el = element('i', className);
      Object.assign(el.dataset, data || {});
      return el;
    };
    const color = (hue, fallback) => { const el = element('i'); el.style.background = hue || fallback; return el; };
    const stamp = (shapeId, word, hue) => {
      const shape = Theme.stampShape(shapeId);
      const el = element('span', 'stamp tiny', word);
      el.style.setProperty('--stamp-clip', shape.clip);
      el.style.setProperty('--stamp-border', shape.clip === 'none' ? (hue || 'var(--stamp-color, var(--ribbon))') : 'transparent');
      el.style.setProperty('--stamp-radius', shape.radius);
      el.style.setProperty('--stamp-bg', shapeId === 'round' ? 'transparent' : 'var(--soft)');
      el.style.setProperty('--stamp-shadow', 'none');
      if (hue) el.style.setProperty('--stamp-color', hue);
      return el;
    };
    const word = Theme.STAMP_TEXTS[prefs.stampText];

    section('bg', '배경 무늬', 'bgp', Theme.BG_PATTERNS, (id) => box('bg-prev', { bgp: id }));
    section('page', '속지', 'paper', Theme.PAPERS, (id) => box('paper-prev', { paper: id }));
    section('page', '마스킹테이프', 'tape', Theme.TAPES, (id) => color(id === 'none' ? '' : `var(--tape-${id})`, 'transparent'));
    section('page', '테이프 위치', 'tapeSpot', Theme.TAPE_SPOTS, (id) => box('spot-prev', { spot: id }));
    section('page', '테두리', 'frame', Theme.FRAMES, (id) => box('frame-prev', { frame: id }));
    section('page', '책갈피 리본', 'ribbon', Theme.RIBBONS, (id, [, hue]) => color(id === 'none' ? 'transparent' : hue, 'var(--ribbon)'));
    section('page', '모서리 장식', 'corner', Theme.CORNERS, (id, [, emoji]) => element('span', 'emoji', emoji || '∅'));
    section('verse', '요절 메모지 모양', 'postit', Theme.POSTITS, (id) => box('postit-prev', { postit: id }));
    section('verse', '요절 메모지 색', 'hl', Theme.HIGHLIGHTS, (id, [, hue]) => color(hue, 'var(--soft)'));
    section('stamp', '도장 모양', 'stamp', Theme.STAMPS, (id) => stamp(id, word));
    section('stamp', '도장 글자', 'stampText', Theme.STAMP_TEXTS, (id, text) => stamp(prefs.stamp, text));
    section('stamp', '도장 색', 'stampColor', Theme.STAMP_COLORS, (id, [, hue]) => color(hue, 'var(--ribbon)'));
  }

  /* 오늘 화면의 꾸미기 시트는 종류별 탭으로 나눠 보여준다. */
  function renderQuick() {
    $$('#q-cats button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === decoCat)));
    $$('#quick-style [data-show]').forEach((el) => { el.hidden = el.dataset.show !== decoCat; });
    fillDeco($('#q-deco'), decoCat);
    fillThemes($('#q-themes'));
    fillColors($('#q-accent'), $('#q-bg'));
    fillFonts($('#q-serif'), $('#q-sans'));
    fillSizes($('#q-size'));
  }

  function renderStyle() {
    fillThemes($('#theme-list'));
    fillDeco($('#deco-list'));
    fillColors($('#pref-accent'), $('#pref-bg'));
    fillFonts($('#pref-serif'), $('#pref-sans'));
    fillSizes($('#pref-size'));

    const icons = $('#icon-list');
    icons.textContent = '';
    for (const id of Theme.ICON_IDS) {
      const img = element('img', 'icon-preview');
      img.alt = '';
      img.width = img.height = 56;
      Theme.iconPng({ icon: id, iconColors: null }, 112).then((url) => { img.src = url; });
      icons.appendChild(swatchButton(img, Theme.ICONS[id].name, prefs.icon === id,
        () => setPrefs({ icon: id, iconColors: null })));
    }
    const colors = prefs.iconColors || Theme.ICONS[prefs.icon].colors;
    ['#icon-c1', '#icon-c2', '#icon-c3'].forEach((id, i) => { $(id).value = colors[i]; });
    Theme.iconPng(prefs, 192).then((url) => { $('#icon-preview').src = url; });
  }

  $$('#q-cats button').forEach((b) => b.addEventListener('click', () => { decoCat = b.dataset.cat; renderQuick(); }));
  $('#q-accent').addEventListener('input', (e) => setPrefs({ accent: e.target.value }));
  $('#q-bg').addEventListener('input', (e) => setPrefs({ bg: e.target.value }));
  $('#q-serif').addEventListener('change', (e) => setPrefs({ serif: e.target.value }));
  $('#q-sans').addEventListener('change', (e) => setPrefs({ sans: e.target.value }));
  $('#pref-accent').addEventListener('input', (e) => setPrefs({ accent: e.target.value }));
  $('#pref-bg').addEventListener('input', (e) => setPrefs({ bg: e.target.value }));
  $('#pref-serif').addEventListener('change', (e) => setPrefs({ serif: e.target.value }));
  $('#pref-sans').addEventListener('change', (e) => setPrefs({ sans: e.target.value }));
  ['#icon-c1', '#icon-c2', '#icon-c3'].forEach((id) => $(id).addEventListener('input', () =>
    setPrefs({ iconColors: ['#icon-c1', '#icon-c2', '#icon-c3'].map((i) => $(i).value) })));

  /* ---------- 로그인과 실시간 동기화 ---------- */
  let firebase = null;
  let firebaseLoading = false;
  let account = null;
  let engine = null;
  let cloudMeta = loadCloudMeta();
  let cloudMessage = '';
  let cloudFailed = false;

  function loadCloudMeta() {
    try { return JSON.parse(localStorage.getItem(CLOUD_KEY)); } catch (err) { return null; }
  }
  /* 한 번 로그인한 기기는 로그인 기능을 불러오기 전에도 계정 동기화를 사용하는 것으로 본다. */
  function usesCloud() { return Boolean(cloudMeta); }
  const saveCloudMeta = (meta) => localStorage.setItem(CLOUD_KEY, JSON.stringify(meta));

  function setCloudMessage(message, failed) {
    cloudMessage = message;
    cloudFailed = Boolean(failed);
    renderSync();
  }

  function cloudStatus(status, err) {
    if (status === 'saving') setCloudMessage('동기화 중…');
    if (status === 'offline') setCloudMessage('오프라인이에요. 연결되면 자동으로 올릴게요.');
    if (status === 'synced') {
      cloudMeta.lastSync = new Date().toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
      saveCloudMeta(cloudMeta);
      setCloudMessage('');
      cloudReady = true;
      rollOver();
      if (!$('#view-login').hidden) enterApp();
    }
    if (status === 'error') {
      console.warn(err);
      const reason = err && err.code === 'permission-denied' ? '접근 권한이 없어요. Firestore 규칙을 확인해 주세요.'
        : err && err.code === 'unavailable' ? '서버에 연결하지 못했어요. 연결되면 다시 시도할게요.'
          : `동기화에 실패했어요. (${(err && (err.code || err.message)) || '알 수 없는 오류'})`;
      setCloudMessage(`⚠️ ${reason}`, true);
    }
  }

  function enterApp() {
    selected = today;
    show(state.plans.length ? 'day' : 'setup');
  }

  function startEngine() {
    if (engine) engine.stop();
    const meta = cloudMeta;
    engine = window.QTCloudSync.create({
      backend: firebase.backend(account.uid),
      sync: window.QTSync,
      meta,
      saveMeta: () => { if (cloudMeta === meta) saveCloudMeta(meta); },
      getLocal: () => state,
      parse: sanitize,
      getPrefs: () => prefs,
      setPrefs: (p) => setPrefs(p, true),
      parsePrefs: Theme.cleanPrefs,
      waitUntilIdle,
      onStatus: cloudStatus,
      apply: (merged) => {
        const before = JSON.stringify([state.plans, state.entries]);
        state = { ...merged, lastBackup: state.lastBackup };
        if (!persist()) throw new Error('기기에 저장하지 못했어요');
        refresh(before);
      }
    });
    setCloudMessage('기록을 불러오는 중…');
    engine.start();
  }

  function resumeCloud() {
    if (!firebase) { initCloud(); return; }
    if (!account) return;
    // 실시간 연결이 오류로 끊겼을 수 있으므로 실패 상태에서는 새로 연결한다.
    if (cloudFailed) startEngine();
    else engine.flush();
  }

  function handleUser(user) {
    account = user ? { uid: user.uid, email: user.email } : null;
    if (!account) {
      if (engine) engine.stop();
      engine = null;
      window.QTGroupsUI.setUser(null);
      setCloudMessage('');
      if ($('#view-login').hidden) show('login');
      return;
    }
    claimDevice(account.uid);
    if (!cloudMeta || cloudMeta.uid !== account.uid) {
      cloudMeta = { uid: account.uid, base: {}, planSynced: false, lastSync: null };
      saveCloudMeta(cloudMeta);
    }
    startEngine();
    window.QTGroupsUI.setUser(account);
    if (localStorage.getItem('qtnote.pendingJoin') && state.plans.length) {
      setTimeout(() => { show('groups'); window.QTGroupsUI.openPending(); }, 700);
    }
    // 이 기기에 이미 기록이 있으면 불러오기를 기다리지 않고 들어간다.
    if (!$('#view-login').hidden && state.plans.length) enterApp();
  }

  /* 이 기기의 기록이 다른 계정의 것이면 비우고, 새 계정에 섞여 올라가지 않게 한다. */
  function claimDevice(uid) {
    const owner = localStorage.getItem(OWNER_KEY) || (cloudMeta && cloudMeta.uid) || null;
    if (owner && owner !== uid) {
      state = emptyState();
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(`${STORE_KEY}.broken`);
      cloudMeta = null;
      localStorage.removeItem(CLOUD_KEY);
      prefs = Theme.cleanPrefs(null);
      Theme.save(prefs);
      Theme.apply(prefs);
      Theme.applyIcon(prefs);
      $('#verse').value = '';
      $('#memo').value = '';
      selected = today;
    }
    localStorage.setItem(OWNER_KEY, uid);
  }

  async function initCloud() {
    if (firebase || firebaseLoading) return;
    firebaseLoading = true;
    try {
      firebase = await window.QTFirebase.load();
      firebase.onUser(handleUser);
      if (cloudFailed) setCloudMessage('');
    } catch (err) {
      console.warn(err);
      setCloudMessage('⚠️ 로그인 기능을 불러오지 못했어요. 인터넷 연결을 확인하고 앱을 다시 열어 주세요.', true);
    }
    firebaseLoading = false;
  }

  const LOGIN_ERRORS = {
    'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요.',
    'auth/invalid-email': '이메일 형식을 확인해 주세요.',
    'auth/too-many-requests': '시도가 많았어요. 잠시 후 다시 해주세요.',
    'auth/network-request-failed': '인터넷 연결을 확인해 주세요.',
    'auth/operation-not-allowed': '지금은 새로 가입을 받지 않아요.',
    'auth/email-already-in-use': '이미 가입된 이메일이에요. 로그인해 주세요.',
    'auth/weak-password': '비밀번호는 8자 이상으로 정해 주세요.',
    'auth/missing-password': '비밀번호를 입력해 주세요.'
  };

  let authMode = 'login';

  function setAuthMode(mode) {
    authMode = mode;
    const signup = mode === 'signup';
    $$('#auth-mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('.signup-only').hidden = !signup;
    $('#auth-submit').textContent = signup ? '가입하기' : '로그인';
    $('#forgot').hidden = signup;
    $('#login-form').elements.password.autocomplete = signup ? 'new-password' : 'current-password';
    $('#login-error').textContent = '';
    $('#login-info').textContent = '';
  }

  async function ensureFirebase() {
    if (!firebase) await initCloud();
    if (!firebase) throw new Error('not loaded');
  }

  async function login(event) {
    event.preventDefault();
    const form = event.target;
    const button = $('#auth-submit');
    const error = $('#login-error');
    error.textContent = '';
    $('#login-info').textContent = '';
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    const signup = authMode === 'signup';
    if (signup) {
      const e = form.elements;
      if (password.length < 8) { error.textContent = LOGIN_ERRORS['auth/weak-password']; return; }
      if (password !== e.password2.value) { error.textContent = '비밀번호 확인이 달라요.'; return; }
      if (!e['agree-age'].checked || !e['agree-terms'].checked || !e['agree-sensitive'].checked) {
        error.textContent = '필수 항목에 모두 동의해 주세요.';
        return;
      }
    }
    button.disabled = true;
    try {
      await ensureFirebase();
      if (signup) {
        await firebase.signUp(email, password, { termsVersion: TERMS_VERSION, age14: true, sensitive: true, at: Date.now() });
      } else {
        await firebase.signIn(email, password);
      }
      form.elements.password.value = '';
      form.elements.password2.value = '';
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      toast(signup ? '가입했어요. 환영해요!' : '로그인했어요.');
    } catch (err) {
      error.textContent = LOGIN_ERRORS[err.code] ||
        (signup ? '가입하지 못했어요. 잠시 후 다시 해주세요.' : '로그인하지 못했어요. 잠시 후 다시 해주세요.');
    }
    button.disabled = false;
  }

  async function forgot() {
    const form = $('#login-form');
    const email = form.elements.email.value.trim();
    const error = $('#login-error');
    const info = $('#login-info');
    error.textContent = '';
    info.textContent = '';
    if (!email) { error.textContent = '위 칸에 이메일을 먼저 입력해 주세요.'; return; }
    try {
      await ensureFirebase();
      await firebase.resetPassword(email);
    } catch (err) {
      // 가입 여부를 알려 주지 않도록 형식·연결 문제만 알린다.
      if (err.code === 'auth/invalid-email' || err.code === 'auth/network-request-failed' || err.code === 'auth/too-many-requests') {
        error.textContent = LOGIN_ERRORS[err.code];
        return;
      }
    }
    info.textContent = '가입된 이메일이라면 비밀번호 재설정 메일을 보냈어요. 스팸함도 확인해 주세요.';
  }

  async function withdraw() {
    if (!account || !firebase) return;
    if (!confirm('정말 탈퇴할까요?\n계정과 서버에 저장된 모든 기록이 지워지고 되돌릴 수 없어요.\n(기록이 필요하면 먼저 설정에서 백업 파일을 저장해 주세요.)')) return;
    const password = prompt('확인을 위해 비밀번호를 입력해 주세요.');
    if (!password) return;
    if (engine) { engine.stop(); engine = null; }
    try {
      await firebase.deleteAccount(password);
    } catch (err) {
      startEngine();
      alert(err.code === 'qt/group-leader'
        ? '그룹장으로 있는 소그룹이 있어요. 먼저 소그룹을 삭제한 뒤 탈퇴해 주세요.'
        : err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password'
        ? '비밀번호가 맞지 않아요.'
        : '탈퇴하지 못했어요. 인터넷 연결을 확인하고 다시 해주세요.');
      return;
    }
    clearTimeout(syncTimer);
    cloudMeta = null;
    sync = null;
    [CLOUD_KEY, SYNC_KEY, OWNER_KEY, STORE_KEY, `${STORE_KEY}.broken`].forEach((k) => localStorage.removeItem(k));
    state = emptyState();
    $('#verse').value = '';
    $('#memo').value = '';
    $('#list').textContent = '';
    selected = today;
    account = null;
    prefs = Theme.cleanPrefs(null);
    Theme.save(prefs);
    Theme.apply(prefs);
    Theme.applyIcon(prefs);
    setCloudMessage('');
    setSyncMessage('');
    show('login');
    renderSync();
    toast('탈퇴했어요. 그동안 함께해 주셔서 고마워요.');
  }

  async function logout(erase) {
    if (erase) {
      if (engine) await Promise.race([engine.flush(), new Promise((r) => setTimeout(r, 8000))]);
      const unsent = !engine || cloudFailed || !navigator.onLine || engine.pending();
      const question = unsent
        ? '⚠️ 아직 서버에 올리지 못한 기록이 있을 수 있어요.\n지우면 되찾을 수 없어요. 그래도 지울까요?'
        : '로그아웃하고 이 기기의 기록을 지울까요?\n계정에 저장된 기록은 남아요.';
      if (!confirm(question)) return;
    } else if (!confirm('로그아웃할까요?\n이 기기의 기록은 남아 있어요.')) return;

    if (engine) engine.stop();
    engine = null;
    clearTimeout(syncTimer);
    cloudMeta = null;
    localStorage.removeItem(CLOUD_KEY);
    // 로그아웃한 뒤 예전 연결로 다시 올라가지 않게 한다.
    sync = null;
    localStorage.removeItem(SYNC_KEY);
    if (erase) {
      state = emptyState();
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(`${STORE_KEY}.broken`);
      localStorage.removeItem(OWNER_KEY);
      $('#verse').value = '';
      $('#memo').value = '';
      $('#list').textContent = '';
      selected = today;
    }
    account = null;
    // 로그아웃하면 이 기기의 모양은 기본으로 돌아가, 다음 사람에게 보이지 않는다.
    prefs = Theme.cleanPrefs(null);
    Theme.save(prefs);
    Theme.apply(prefs);
    Theme.applyIcon(prefs);
    setCloudMessage('');
    setSyncMessage('');
    show('login');
    if (firebase) await firebase.signOut();
  }

  /* ---------- 이벤트 ---------- */
  const actions = {
    prev: () => { selected = addDays(selected, -1); renderDay(); },
    next: () => { selected = addDays(selected, 1); renderDay(); },
    today: () => { selected = today; renderDay(); },
    'open-style': () => { renderQuick(); $('#quick-style').hidden = false; },
    'close-style': () => { $('#quick-style').hidden = true; },
    'more-style': () => { $('#quick-style').hidden = true; show('style'); },
    'close-style-page': () => { selected = today; show('day'); },
    'prev-month': () => moveMonth(-1),
    'next-month': () => moveMonth(1),
    paste,
    complete,
    'close-celebrate': () => { $('#celebrate').hidden = true; },
    'reset-colors': () => setPrefs({ accent: null, bg: null }),
    'reset-icon-colors': () => setPrefs({ iconColors: null }),
    'reset-style': () => { if (confirm('꾸민 모양을 모두 처음으로 되돌릴까요?')) setPrefs({ ...Theme.DEFAULT_PREFS }); },
    'use-plan': () => {
      const planned = passageFor(state.plans, selected);
      Object.assign(state.entries[selected], planned, { updatedAt: Date.now(), done: false });
      persist();
      renderDay();
      scheduleSync();
    },
    'sync-now': () => syncNow(),
    disconnect,
    forgot,
    withdraw,
    logout: () => logout(false),
    'logout-erase': () => logout(true),
    export: exportBackup,
    import: () => $('#import-file').click()
  };

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (button) actions[button.dataset.action]();
  });

  $$('#tabs button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tab === 'day') selected = today;
    if (b.dataset.tab === 'calendar') calMonth = selected.slice(0, 7);
    show(b.dataset.tab);
  }));

  ['#verse', '#memo'].forEach((id) => $(id).addEventListener('input', (event) => {
    autoGrow(event.target);
    saveEntry();
  }));
  // 누르는 순간 입력창의 포커스가 풀리면 하단 탭이 다시 나타나 터치를 가로챈다.
  $('#complete').addEventListener('mousedown', (event) => event.preventDefault());
  $('#search').addEventListener('input', renderList);
  let calTimer;
  window.QTGroupsUI.init({
    onGroupsChange() {
      clearTimeout(calTimer);
      calTimer = setTimeout(() => { if (!$('#view-calendar').hidden) renderCalendar(); }, 600);
    },
    show,
    today: () => today,
    toast,
    label,
    readUrl,
    prettyDate,
    getFirebase: () => firebase,
    getEntries: () => Object.fromEntries(Object.entries(state.entries).map(([key, e]) => [key, {
      done: Boolean(e.done), verse: e.verse, memo: e.memo, passage: label({ book: e.book, chapter: e.chapter })
    }])),
    applyPlan(plan) {
      state.plans = addPlan(state.plans, plan);
      state.plansAt = Date.now();
      if (!persist()) return;
      scheduleSync();
      selected = plan.start;
      show('day');
    }
  });
  $('#login-form').addEventListener('submit', login);
  $$('#auth-mode button').forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.mode)));
  $('#login-form').elements['agree-all'].addEventListener('change', (event) => {
    ['agree-age', 'agree-terms', 'agree-sensitive'].forEach((n) => { $('#login-form').elements[n].checked = event.target.checked; });
  });
  ['#verse', '#memo'].forEach((id) => {
    $(id).addEventListener('compositionstart', () => { composing = true; });
    $(id).addEventListener('compositionend', () => { composing = false; });
    $(id).addEventListener('blur', () => { composing = false; });
  });
  window.addEventListener('online', syncNow);
  window.addEventListener('focus', syncNow);
  // 같은 기기의 다른 탭에서 저장한 내용을 이어받아, 오래된 내용으로 덮어쓰지 않게 한다.
  window.addEventListener('storage', (event) => {
    if (event.key === SYNC_KEY) { sync = loadSync(); renderSync(); }
    if (event.key === CLOUD_KEY && !event.newValue) { cloudMeta = null; show('login'); renderSync(); }
    if (event.key === Theme.PREFS_KEY) {
      prefs = Theme.load();
      Theme.apply(prefs);
      Theme.applyIcon(prefs);
      if (!$('#view-style').hidden) renderStyle();
    }
    if (event.key !== STORE_KEY) return;
    const before = JSON.stringify([state.plans, state.entries]);
    state = load();
    refresh(before);
  });
  $('#import-file').addEventListener('change', (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) importBackup(file);
  });

  /* 앱을 켜둔 채 날짜가 바뀌면 새 날짜의 페이지로 넘어간다. */
  document.addEventListener('visibilitychange', () => {
    syncNow(); // 앱을 열 때는 받아오고, 벗어날 때는 바로 올린다.
    const now = dateKey(new Date());
    if (document.hidden || now === today) return;
    const wasToday = selected === today;
    today = now;
    cloudReady = false;
    if (!usesCloud() || !navigator.onLine) rollOver();
    if (wasToday) {
      selected = now;
      if (!$('#view-day').hidden) renderDay();
    }
  });

  // 단축어 연결은 아이폰·아이패드에서만 동작한다.
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  $$('.ios-only').forEach((el) => { el.hidden = !isIOS; });

  $$('.plan-form').forEach(setupForm);
  Theme.applyIcon(prefs);
  // 로그인한 적이 있는 기기는 인터넷이 없어도 바로 들어간다.
  if (!usesCloud()) rollOver();
  else if (!navigator.onLine) rollOver();
  if (usesCloud()) enterApp();
  else show('login');
  renderSync();
  if (!usesCloud()) syncNow();
  initCloud();
  if (storageBroken) toast('저장된 데이터를 읽지 못했어요. 백업 파일이 있다면 복원해 주세요.');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
