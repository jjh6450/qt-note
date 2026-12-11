/* 소그룹 화면 */
(function (root) {
  const G = root.QTGroups;
  let ctx = null;
  let svc = null;
  let account = null;
  let ui = { screen: 'list', gid: null, date: null, error: '' };
  let pushTimer = null;
  const PENDING_KEY = 'qtnote.pendingJoin';

  /* 사용자가 쓴 글은 textContent로만 넣는다. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (k === 'class') el.className = v;
      else if (k === 'on') Object.entries(v).forEach(([ev, fn]) => el.addEventListener(ev, fn));
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    });
    kids.flat().forEach((k) => { if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k))); });
    return el;
  }

  const ERRORS = {
    'qt/no-invite': '이 번호로 초대된 기록이 없어요. 그룹장에게 번호를 확인해 달라고 해보세요.',
    'permission-denied': '권한이 없어요.',
    unavailable: '인터넷 연결을 확인해 주세요.'
  };
  const errText = (err) => ERRORS[err && err.code] || '처리하지 못했어요. 잠시 후 다시 해주세요.';

  function pending() { return localStorage.getItem(PENDING_KEY); }

  function readInviteLink() {
    const params = new URLSearchParams(location.search);
    const gid = params.get('join');
    if (gid && /^[A-Za-z0-9]{10,40}$/.test(gid)) {
      localStorage.setItem(PENDING_KEY, gid);
      params.delete('join');
      const q = params.toString();
      history.replaceState(null, '', location.pathname + (q ? `?${q}` : '') + location.hash);
    }
  }

  /* 개인 도장과 같다: 다 채우면 보통 도장, 연속 7일째마다 금색 도장 */
  function gstamp(percent, cls, gold) {
    const full = percent >= 100;
    const word = document.documentElement.dataset.stampText || '아멘';
    const el = h('span', { class: `stamp ${cls || ''} ${gold ? 'gold' : full ? '' : 'partial'}`.trim() }, gold ? `★\n${word}` : word);
    el.style.setProperty('--p', String(percent));
    return el;
  }

  /* 화면에 올라와 있는 기간 안에서 연속 완료를 센다. */
  function goldOn(g, date) {
    const first = root.QT.addDays(ctx.today(), -(G.WINDOW_DAYS - 1));
    return G.isGoldDay(G.fullRun(g.members, g.days, date, (d) => d >= first));
  }

  function lastDates(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(root.QT.addDays(ctx.today(), -i));
    return out;
  }

  function bookChapter(prefix, preset) {
    const { BOOKS } = root.QT;
    const book = h('select', { name: `${prefix}book`, 'aria-label': '책' }, BOOKS.map((b, i) => h('option', { value: i }, b[0])));
    const chapter = h('select', { name: `${prefix}chapter`, 'aria-label': '장' });
    const fill = () => {
      const count = BOOKS[Number(book.value)][1];
      const keep = Number(chapter.value) || 1;
      chapter.replaceChildren(...Array.from({ length: count }, (_, i) => h('option', { value: i + 1 }, i + 1)));
      chapter.value = String(Math.min(keep, count));
    };
    book.addEventListener('change', fill);
    book.value = String(preset ? preset.book : root.QT.OLD_TESTAMENT_COUNT);
    fill();
    if (preset) chapter.value = String(preset.chapter);
    return [book, chapter];
  }

  function passageOf(group, date) {
    if (!group || !group.plan) return null;
    return root.QT.passageFor([group.plan], date);
  }

  /* ---------- 화면 ---------- */
  function render(force) {
    const host = document.querySelector('#groups-root');
    if (!host) return;
    // 입력 중이거나 입력 화면에서는 서버 소식으로 화면을 다시 그리지 않는다. (글자가 지워진다)
    const typing = host.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (!force && (typing || ui.screen === 'create' || ui.screen === 'join') && host.firstChild) return;
    if (!svc) { host.replaceChildren(h('p', { class: 'hint center' }, '로그인하면 소그룹을 쓸 수 있어요.')); return; }
    let body;
    if (ui.screen === 'create') body = renderCreate();
    else if (ui.screen === 'join') body = renderJoin();
    else if (ui.screen === 'detail' && svc.get(ui.gid) && svc.get(ui.gid).group) body = renderDetail(svc.get(ui.gid));
    else { ui.screen = 'list'; body = renderList(); }
    host.replaceChildren(body);
  }

  function go(screen, gid) {
    ui = { screen, gid: gid || null, date: null, error: '' };
    render(true);
    window.scrollTo(0, 0);
  }

  function errorLine() { return h('p', { class: 'hint error', role: 'alert', 'data-err': true }, ui.error || ''); }
  function setError(message) {
    ui.error = message;
    document.querySelectorAll('#groups-root [data-err]').forEach((el) => { el.textContent = message; });
  }
  function fail(err) { setError(errText(err)); }

  function renderList() {
    const today = ctx.today();
    const cards = svc.all().filter((g) => g.group).map((g) => {
      const p = G.progress(g.members, g.days, today);
      return h('button', { class: 'group-row', on: { click: () => go('detail', g.gid) } },
        gstamp(p.percent, 'mini-g', goldOn(g, today)),
        h('span', { class: 'group-row-text' },
          h('b', null, g.group.name),
          h('small', null, `${p.total}명 · 오늘 ${p.done}/${p.total}명 완료`)));
    });
    const kids = [];
    if (pending()) {
      kids.push(h('div', { class: 'card' }, h('h2', null, '소그룹 초대가 있어요'),
        h('p', { class: 'hint' }, '초대받은 전화번호를 확인하면 들어갈 수 있어요.'),
        h('button', { class: 'btn primary', on: { click: () => go('join') } }, '초대 확인하기')));
    }
    kids.push(h('div', { class: 'card' },
      h('h2', null, '내 소그룹'),
      cards.length ? h('div', { class: 'group-list' }, cards) : h('p', { class: 'hint' }, '아직 소그룹이 없어요. 새로 만들거나, 그룹장에게 초대 링크를 받아 보세요.'),
      h('button', { class: 'btn outline', on: { click: () => go('create') } }, '＋ 새 소그룹 만들기')));
    return h('div', null, kids);
  }

  function renderCreate() {
    const [book, chapter] = bookChapter('');
    const name = h('input', { name: 'name', maxlength: 30, required: true, placeholder: '예: 청년부 새벽 큐티' });
    const nick = h('input', { name: 'nick', maxlength: 12, required: true, placeholder: '그룹에서 보일 이름' });
    const start = h('input', { type: 'date', name: 'start', value: ctx.today(), required: true });
    const scope = h('input', { type: 'checkbox', name: 'scope' });
    const form = h('form', { class: 'form-stack', on: { submit: async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const gid = await svc.createGroup({
          name: name.value.trim(), nickname: nick.value.trim(), scope: scope.checked ? 'content' : 'status',
          plan: { start: start.value, book: Number(book.value), chapter: Number(chapter.value) }
        });
        ctx.toast('소그룹을 만들었어요.');
        go('detail', gid);
      } catch (err) { btn.disabled = false; fail(err); }
    } } },
      h('label', null, '소그룹 이름', name),
      h('label', null, '내 이름(별명)', nick),
      h('label', null, '시작 날짜', start),
      h('label', null, '시작 본문', h('span', { class: 'pick' }, book, chapter)),
      h('label', { class: 'check' }, scope, h('span', null, '[선택] QT 내용(요절·묵상)을 팀원들에게 공개할 수 있게 하기')),
      h('p', { class: 'hint' }, '체크하지 않으면 ‘했는지’만 보여요. 체크해도 각 멤버가 자기 내용을 직접 켠 경우에만 공개돼요. 나중에 바꿀 수 있어요.'),
      errorLine(),
      h('button', { type: 'submit', class: 'btn primary' }, '만들기'));
    return h('div', { class: 'card' }, h('button', { class: 'btn link', on: { click: () => go('list') } }, '← 목록'), h('h2', null, '새 소그룹'), form);
  }

  function renderJoin() {
    const gid = pending();
    const holder = h('p', { class: 'hint' }, '확인하는 중…');
    if (gid && svc) {
      ctx.getFirebase().fs.get(`groups/${gid}`).then((g) => { holder.textContent = g ? `‘${g.name}’ 소그룹에 초대받았어요.` : '이 초대 링크의 소그룹을 찾을 수 없어요.'; }, () => { holder.textContent = '소그룹 정보를 불러오지 못했어요.'; });
    }
    const phone = h('input', { type: 'tel', name: 'phone', inputmode: 'tel', autocomplete: 'tel', required: true, placeholder: '010-1234-5678' });
    const nick = h('input', { name: 'nick', maxlength: 12, required: true, placeholder: '그룹에서 보일 이름' });
    const form = h('form', { class: 'form-stack', on: { submit: async (e) => {
      e.preventDefault();
      setError('');
      if (!G.isValidPhone(phone.value)) { setError('휴대폰 번호 형식을 확인해 주세요.'); return; }
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        await svc.join(gid, phone.value, nick.value.trim());
        localStorage.removeItem(PENDING_KEY);
        ctx.toast('소그룹에 들어왔어요.');
        go('detail', gid);
      } catch (err) { btn.disabled = false; fail(err); }
    } } },
      h('label', null, '초대받은 전화번호', phone),
      h('label', null, '내 이름(별명)', nick),
      h('p', { class: 'hint' }, '번호는 초대와 대조할 때만 쓰고, 서버에는 번호 대신 암호화된 값만 남아요.'),
      errorLine(),
      h('button', { type: 'submit', class: 'btn primary' }, '참여하기'));
    return h('div', { class: 'card' }, h('button', { class: 'btn link', on: { click: () => go('list') } }, '← 목록'),
      h('h2', null, '소그룹 참여'), holder, gid ? form : h('p', { class: 'hint' }, '초대 링크가 없어요.'),
      gid ? h('button', { class: 'btn link', on: { click: () => { localStorage.removeItem(PENDING_KEY); go('list'); } } }, '초대 무시하기') : null);
  }

  function renderDetail(g) {
    const today = ctx.today();
    const date = ui.date || today;
    const leader = svc.isLeader(g);
    const me = g.members[account.uid] || {};
    const p = G.progress(g.members, g.days, date);
    const passage = passageOf(g.group, date);
    const kids = [];

    kids.push(h('div', { class: 'card' },
      h('button', { class: 'btn link', on: { click: () => go('list') } }, '← 목록'),
      h('h2', null, g.group.name),
      h('div', { class: 'group-stamp' }, gstamp(p.percent, 'big', goldOn(g, date)),
        h('p', { class: 'hint center' }, `${ctx.prettyDate(date)} · ${p.done}/${p.total}명 완료 (${p.percent}%)`)),
      h('div', { class: 'week' }, lastDates(7).map((d) => {
        const q = G.progress(g.members, g.days, d);
        const b = h('button', { class: `week-day${d === date ? ' sel' : ''}`, 'aria-label': `${ctx.prettyDate(d)} ${q.percent}%`, on: { click: () => { ui.date = d; render(true); } } },
          gstamp(q.percent, 'tiny', goldOn(g, d)), h('small', null, d.slice(8)));
        return b;
      })),
      passage ? h('p', { class: 'center' }, `이 날의 본문: `, h('b', null, ctx.label(passage))) : h('p', { class: 'hint center' }, '아직 시작 전이에요.'),
      passage ? h('div', { class: 'btn-row' },
        h('a', { class: 'btn outline', href: ctx.readUrl(passage), target: '_blank', rel: 'noopener' }, '말씀 읽기'),
        h('button', { class: 'btn outline', on: { click: () => {
          if (!confirm(`내 QT도 ${ctx.prettyDate(date)}부터 ${ctx.label(passage)}(으)로 맞출까요?`)) return;
          ctx.applyPlan({ start: date, book: passage.book, chapter: passage.chapter });
        } } }, '내 본문을 이 본문으로')) : null));

    // 멤버 현황
    const rows = Object.entries(g.members).sort((a, b) => (a[1].role === 'leader' ? -1 : b[1].role === 'leader' ? 1 : (a[1].joinedAt || 0) - (b[1].joinedAt || 0))).map(([uid, m]) => {
      const day = g.days[G.dayId(date, uid)];
      const showText = day && day.done && G.canShowContent(g.group, m) && (day.verse || day.memo);
      return h('li', { class: 'member' },
        h('div', { class: 'member-head' },
          h('b', null, m.nickname || '이름 없음'), m.role === 'leader' ? h('span', { class: 'badge' }, '그룹장') : null,
          uid === account.uid ? h('span', { class: 'badge soft' }, '나') : null,
          h('span', { class: day && day.done ? 'ok' : 'wait' }, day && day.done ? '✔ 완료' : '아직'),
          leader && uid !== account.uid ? h('button', { class: 'btn link small', on: { click: async () => {
            if (!confirm(`${m.nickname}님을 내보낼까요?`)) return;
            try { await svc.removeMember(g.gid, uid); } catch (err) { fail(err); }
          } } }, '내보내기') : null),
        showText ? h('div', { class: 'shared' },
          day.passage ? h('small', null, day.passage) : null,
          day.verse ? h('blockquote', null, day.verse) : null,
          day.memo ? h('p', null, day.memo) : null) : null);
    });
    kids.push(h('div', { class: 'card' }, h('h2', null, `멤버 ${p.total}명`), h('ul', { class: 'members' }, rows)));

    // 내 공유 설정
    const contentOk = g.group.scope === 'content';
    const share = h('input', { type: 'checkbox', 'aria-label': '내 묵상을 소그룹에 공유하기', disabled: !contentOk,
      checked: contentOk && me.share === 'content', on: { change: async (e) => {
        try { await svc.updateMe(g.gid, { share: e.target.checked ? 'content' : 'status' }); schedulePush(); } catch (err) { fail(err); }
      } } });
    kids.push(h('div', { class: 'card' }, h('h2', null, '내 공유 설정'),
      h('label', { class: 'check' }, share, h('span', null, '[선택] 내 묵상(요절·묵상)을 소그룹에 공유하기')),
      h('p', { class: 'hint' }, contentOk
        ? '했는지는 항상 보여요. 체크한 경우에만 내 요절과 묵상이 그룹에 보여요. 언제든 끌 수 있고, 끄면 올라간 내용이 지워져요.'
        : '이 그룹은 묵상 내용 공유를 받지 않아요. 했는지만 보여요.')));

    if (leader) kids.push(renderLeader(g));

    kids.push(h('div', { class: 'card' }, errorLine(),
      leader
        ? h('button', { class: 'btn link danger', on: { click: async () => {
          if (!confirm('소그룹을 삭제할까요?\n모든 멤버의 그룹 기록이 지워지고 되돌릴 수 없어요. (각자의 개인 기록은 그대로예요.)')) return;
          try { await svc.deleteGroup(g.gid); go('list'); } catch (err) { fail(err); }
        } } }, '소그룹 삭제')
        : h('button', { class: 'btn link danger', on: { click: async () => {
          if (!confirm('이 소그룹에서 나갈까요?\n내가 올린 그룹 기록이 지워져요.')) return;
          try { await svc.leave(g.gid); go('list'); } catch (err) { fail(err); }
        } } }, '소그룹 나가기')));
    return h('div', null, kids);
  }

  function renderLeader(g) {
    svc.watchInvites(g);
    const scope = h('input', { type: 'checkbox', name: 'scope', checked: g.group.scope === 'content', on: { change: async (e) => {
      try { await svc.updateGroup(g.gid, { scope: e.target.checked ? 'content' : 'status' }); } catch (err) { fail(err); }
    } } });

    const [book, chapter] = bookChapter('g', g.group.plan);
    const start = h('input', { type: 'date', value: g.group.plan ? g.group.plan.start : ctx.today() });
    const planForm = h('form', { class: 'form-stack', on: { submit: async (e) => {
      e.preventDefault();
      try {
        await svc.updateGroup(g.gid, { plan: { start: start.value, book: Number(book.value), chapter: Number(chapter.value) } });
        ctx.toast('그룹 본문을 바꿨어요.');
      } catch (err) { fail(err); }
    } } }, h('label', null, '시작 날짜', start), h('label', null, '시작 본문', h('span', { class: 'pick' }, book, chapter)),
    h('button', { type: 'submit', class: 'btn outline' }, '그룹 본문 저장'));

    const phone = h('input', { type: 'tel', inputmode: 'tel', placeholder: '초대할 사람의 전화번호', required: true });
    const link = `${location.origin}${location.pathname}?join=${g.gid}`;
    const inviteForm = h('form', { class: 'form-stack', on: { submit: async (e) => {
      e.preventDefault();
      if (!G.isValidPhone(phone.value)) { setError('휴대폰 번호 형식을 확인해 주세요.'); return; }
      try {
        await svc.invite(g.gid, phone.value);
        phone.value = '';
        setError('');
        ctx.toast('초대를 등록했어요. 아래 링크를 보내 주세요.');
      } catch (err) { fail(err); }
    } } }, phone, h('button', { type: 'submit', class: 'btn outline' }, '초대 등록'));

    const invites = (g.invites || []).map((i) => h('li', null, i.label, ' ',
      h('button', { class: 'btn link small', on: { click: () => svc.cancelInvite(g.gid, i.key).catch(fail) } }, '취소')));

    const copy = h('button', { class: 'btn primary', on: { click: async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'QT노트 소그룹 초대', text: `${g.group.name} 소그룹에 초대해요.`, url: link });
        else { await navigator.clipboard.writeText(link); ctx.toast('링크를 복사했어요.'); }
      } catch (err) { /* 취소 */ }
    } } }, '초대 링크 보내기');

    return h('div', { class: 'card' }, h('h2', null, '그룹장 설정'),
      h('label', { class: 'check' }, scope, h('span', null, '[선택] QT 내용을 팀원들에게 공개할 수 있게 하기')),
      h('p', { class: 'hint' }, '끄면 ‘했는지’만 보여요. 켜도 멤버가 직접 켜야만 내용이 보여요.'),
      planForm, h('hr'), h('h3', null, '멤버 초대'),
      h('p', { class: 'hint' }, '초대할 사람의 전화번호를 등록하고 링크를 보내세요. 그 사람이 링크로 가입한 뒤 같은 번호를 입력하면 들어와요. (문자는 보내지 않아요.)'),
      inviteForm, invites.length ? h('ul', { class: 'invites' }, invites) : null, copy);
  }

  /* ---------- 앱과의 연결 ---------- */
  function schedulePush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { if (svc) svc.push(ctx.getEntries()).catch(() => {}); }, 1500);
  }

  function setUser(next) {
    if (svc) { svc.stop(); svc = null; }
    account = next;
    ui = { screen: 'list', gid: null, date: null, error: '' };
    if (next && ctx.getFirebase() && ctx.getFirebase().fs) {
      svc = G.create({
        fs: ctx.getFirebase().fs, uid: next.uid, today: ctx.today,
        onChange: () => { render(); schedulePush(); if (ctx.onGroupsChange) ctx.onGroupsChange(); }
      });
      svc.start();
      if (pending()) {
        ctx.toast('소그룹 초대가 있어요. ‘소그룹’ 탭에서 확인해 주세요.');
      }
    }
    render(true);
  }

  /* 달력에서 쓰는 도우미 */
  function listGroups() {
    return svc ? svc.all().filter((g) => g.group).map((g) => ({ gid: g.gid, name: g.group.name })) : [];
  }
  async function monthProgress(gid, month) {
    const g = svc && svc.get(gid);
    if (!g || !g.group) return null;
    const prev = root.QT.dateKey(new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).slice(0, 7);
    const [cur, before] = await Promise.all([svc.monthDays(gid, month), svc.monthDays(gid, prev)]);
    const days = Object.assign({}, before, cur);
    const firstKnown = `${prev}-01`;
    const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
    const percent = {};
    const mine = {};
    const gold = {};
    for (let d = 1; d <= last; d++) {
      const key = `${month}-${String(d).padStart(2, '0')}`;
      const p = G.progress(g.members, days, key);
      if (p.done) percent[key] = p.percent;
      if (p.percent >= 100 && G.isGoldDay(G.fullRun(g.members, days, key, (x) => x >= firstKnown))) gold[key] = true;
      if (days[G.dayId(key, account.uid)] && days[G.dayId(key, account.uid)].done) mine[key] = true;
    }
    return { percent, mine, gold, total: Object.keys(g.members).length };
  }
  function openGroup(gid, date) {
    ui = { screen: 'detail', gid, date, error: '' };
    ctx.show('groups');
  }

  function init(context) {
    ctx = context;
    readInviteLink();
    render(true);
    const host = document.querySelector('#groups-root');
    if (host) host.addEventListener('focusout', () => setTimeout(() => render(false), 150));
  }

  root.QTGroupsUI = { init, setUser, list: listGroups, monthProgress, openGroup, stamp: gstamp, render: () => render(true), notify: schedulePush, openPending: () => { if (pending()) go('join'); } };
})(window);
