/* 소그룹: 초대(전화번호 대조), 공유 범위, 그룹 도장 계산, 실시간 동기화 */
(function (root) {
  const WINDOW_DAYS = 28; // 그룹 도장을 보여주는 최근 날짜 수

  /* 전화번호는 숫자만 남기고 국가번호(+82)를 0으로 바꿔 비교한다. */
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.startsWith('0082')) d = '0' + d.slice(4);
    else if (d.startsWith('82')) d = '0' + d.slice(2);
    return d;
  }
  const isValidPhone = (raw) => /^01[016789]\d{7,8}$/.test(normalizePhone(raw));
  const maskPhone = (raw) => `***-****-${normalizePhone(raw).slice(-4)}`;

  /* 번호 자체는 서버에 두지 않고, 그룹마다 다른 해시만 저장한다. */
  async function inviteKey(gid, rawPhone) {
    const bytes = new TextEncoder().encode(`${gid}:${normalizePhone(rawPhone)}`);
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const dayId = (date, uid) => `${date}_${uid}`;
  const SCOPES = { status: '했는지만 보기', content: '내용도 나눌 수 있음' };

  /* 그룹원 중 그날 완료한 사람 수 */
  function progress(members, days, date) {
    const uids = Object.keys(members);
    const done = uids.filter((u) => days[dayId(date, u)] && days[dayId(date, u)].done).length;
    return { done, total: uids.length, percent: uids.length ? Math.round((done / uids.length) * 100) : 0 };
  }

  /* 그날까지 전원이 연속으로 완료한 날 수. 개인 도장처럼 7일째마다 금색 도장. */
  function fullRun(members, days, date, isKnown) {
    let run = 0;
    for (let d = date; ; d = root.QT.addDays(d, -1)) {
      if (isKnown && !isKnown(d)) return { run, unknown: true };
      if (progress(members, days, d).percent < 100) return { run, unknown: false };
      run++;
    }
  }
  const isGoldDay = (r) => !r.unknown && r.run > 0 && r.run % 7 === 0;

  /* 그룹이 허용하고 본인이 고른 경우에만 내용을 보여준다. */
  const canShowContent = (group, member) => Boolean(group && member && group.scope === 'content' && member.share === 'content');

  function sameDay(a, b) {
    const f = (x) => JSON.stringify([x.done, x.verse || '', x.memo || '', x.passage || '']);
    return f(a) === f(b);
  }

  /* 실시간 연결. fs는 firebase.js의 범용 저장소(또는 테스트용 가짜). */
  function create({ fs, uid, today, onChange, now }) {
    const groups = {}; // gid -> { group, members, days, invites, loaded:{} }
    let stops = {};
    let stopList = null;
    let stopped = false;
    const clock = now || (() => Date.now());
    const emit = () => { if (!stopped && onChange) onChange(); };
    const since = () => root.QT.addDays(today(), -(WINDOW_DAYS - 1));

    function watchGroup(gid) {
      const g = groups[gid] = { gid, group: null, members: {}, days: {}, invites: [], loaded: {} };
      const mark = (k) => { g.loaded[k] = true; emit(); };
      const fail = () => emit();
      const list = [];
      list.push(fs.watchDoc(`groups/${gid}`, (data) => { g.group = data; mark('group'); if (data === null) verifyGone(gid); }, fail));
      list.push(fs.watchDocs(`groups/${gid}/members`, [], (docs) => {
        g.members = Object.fromEntries(docs.map((d) => [d.id, d.data]));
        mark('members');
        if (!g.members[uid]) verifyGone(gid);
      }, fail));
      list.push(fs.watchDocs(`groups/${gid}/days`, [['date', '>=', since()]], (docs) => {
        g.days = Object.fromEntries(docs.map((d) => [d.id, d.data]));
        mark('days');
      }, fail));
      stops[gid] = { list, invites: null };
    }

    function watchInvites(g) {
      const s = stops[g.gid];
      if (!s || s.invites) return;
      s.invites = fs.watchDocs('invites', [['gid', '==', g.gid]], (docs) => { g.invites = docs.map((d) => d.data); emit(); }, () => {});
    }

    /* 그룹이 사라졌거나 내가 빠진 것이 서버에서 확인될 때만 내 목록에서 지운다. */
    async function verifyGone(gid) {
      try {
        const [group, me] = await Promise.all([fs.get(`groups/${gid}`), fs.get(`groups/${gid}/members/${uid}`)]);
        if (group === null || me === null) {
          unwatch(gid);
          await fs.del(`users/${uid}/groups/${gid}`);
          emit();
        }
      } catch (err) { /* 오프라인이면 그대로 둔다 */ }
    }

    function unwatch(gid) {
      const s = stops[gid];
      if (s) { s.list.forEach((stop) => stop()); if (s.invites) s.invites(); }
      delete stops[gid];
      delete groups[gid];
    }

    function start() {
      stopList = fs.watchDocs(`users/${uid}/groups`, [], (docs) => {
        const ids = new Set(docs.map((d) => d.id));
        ids.forEach((gid) => { if (!groups[gid]) watchGroup(gid); });
        Object.keys(groups).forEach((gid) => { if (!ids.has(gid)) unwatch(gid); });
        emit();
      }, () => emit());
    }

    function stop() {
      stopped = true;
      if (stopList) stopList();
      Object.keys(groups).forEach(unwatch);
    }

    const isLeader = (g) => Boolean(g.group && g.group.leaderUid === uid);

    /* 내 기록을 그룹에 반영한다. entries: { 날짜: {done, verse, memo, passage} } */
    async function push(entries) {
      const first = since();
      for (const g of Object.values(groups)) {
        const me = g.members[uid];
        if (!g.loaded.days || !g.loaded.members || !g.group || !me) continue;
        const showContent = canShowContent(g.group, me);
        const dates = new Set(Object.keys(entries).filter((d) => d >= first));
        Object.values(g.days).forEach((d) => { if (d.uid === uid) dates.add(d.date); });
        for (const date of dates) {
          const id = dayId(date, uid);
          const e = entries[date];
          const remote = g.days[id];
          if (e && e.done) {
            const doc = { uid, date, done: true };
            if (showContent) Object.assign(doc, { verse: e.verse || '', memo: e.memo || '', passage: e.passage || '' });
            if (!remote || !sameDay(remote, doc)) {
              g.days[id] = doc;
              await fs.set(`groups/${g.gid}/days/${id}`, doc);
            }
          } else if (remote) {
            delete g.days[id];
            await fs.del(`groups/${g.gid}/days/${id}`);
          }
        }
      }
      emit();
    }

    async function createGroup({ name, nickname, scope, plan }) {
      const gid = fs.newId('groups');
      await fs.set(`groups/${gid}`, { name, leaderUid: uid, scope: scope === 'content' ? 'content' : 'status', plan, createdAt: clock() });
      await fs.set(`groups/${gid}/members/${uid}`, { role: 'leader', nickname, share: 'status', joinedAt: clock() });
      await fs.set(`users/${uid}/groups/${gid}`, { name });
      return gid;
    }

    async function invite(gid, rawPhone) {
      const key = await inviteKey(gid, rawPhone);
      await fs.set(`invites/${gid}_${key}`, { gid, key, label: maskPhone(rawPhone), createdAt: clock() });
      return key;
    }

    const cancelInvite = (gid, key) => fs.del(`invites/${gid}_${key}`);

    /* 초대 링크로 들어온 사람: 번호가 초대된 번호와 맞아야 들어갈 수 있다. */
    async function join(gid, rawPhone, nickname) {
      const key = await inviteKey(gid, rawPhone);
      const found = await fs.get(`invites/${gid}_${key}`);
      if (!found) throw Object.assign(new Error('no invite'), { code: 'qt/no-invite' });
      await fs.set(`groups/${gid}/members/${uid}`, { role: 'member', nickname, share: 'status', inviteKey: key, joinedAt: clock() });
      await fs.set(`users/${uid}/groups/${gid}`, { name: (await fs.get(`groups/${gid}`) || {}).name || '' });
      try { await fs.del(`invites/${gid}_${key}`); } catch (err) { /* 남아도 한 번 쓰면 의미 없다 */ }
    }

    /* 달력용: 한 달치 그룹 기록 (최근 기록은 실시간 값을 우선) */
    async function monthDays(gid, month) {
      const [y, m] = month.split('-').map(Number);
      const last = String(new Date(y, m, 0).getDate()).padStart(2, '0');
      const docs = await fs.list(`groups/${gid}/days`, [['date', '>=', `${month}-01`], ['date', '<=', `${month}-${last}`]]);
      const out = Object.fromEntries(docs.map((d) => [d.id, d.data]));
      if (groups[gid]) Object.assign(out, groups[gid].days);
      return out;
    }

    const updateGroup = (gid, patch) => fs.update(`groups/${gid}`, patch);
    const updateMe = (gid, patch) => fs.update(`groups/${gid}/members/${uid}`, patch);

    async function removeDays(gid, memberUid) {
      const docs = await fs.list(`groups/${gid}/days`, [['uid', '==', memberUid]]);
      for (const d of docs) await fs.del(`groups/${gid}/days/${d.id}`);
    }

    async function leave(gid) {
      await removeDays(gid, uid);
      await fs.del(`groups/${gid}/members/${uid}`);
      await fs.del(`users/${uid}/groups/${gid}`);
      unwatch(gid);
      emit();
    }

    async function removeMember(gid, memberUid) {
      await removeDays(gid, memberUid);
      await fs.del(`groups/${gid}/members/${memberUid}`);
    }

    async function deleteGroup(gid) {
      const g = groups[gid];
      for (const m of Object.keys(g ? g.members : {})) if (m !== uid) await removeMember(gid, m);
      await removeDays(gid, uid);
      for (const i of await fs.list('invites', [['gid', '==', gid]])) await fs.del(`invites/${i.id}`);
      await fs.del(`groups/${gid}/members/${uid}`);
      await fs.del(`groups/${gid}`);
      await fs.del(`users/${uid}/groups/${gid}`);
      unwatch(gid);
      emit();
    }

    return {
      start, stop, push, createGroup, invite, cancelInvite, join, updateGroup, updateMe,
      leave, removeMember, deleteGroup, watchInvites, isLeader, monthDays,
      get: (gid) => groups[gid], all: () => Object.values(groups)
    };
  }

  root.QTGroups = { WINDOW_DAYS, SCOPES, normalizePhone, isValidPhone, maskPhone, inviteKey, dayId, progress, fullRun, isGoldDay, canShowContent, create };
  if (typeof module !== 'undefined') module.exports = root.QTGroups;
})(typeof window !== 'undefined' ? window : globalThis);
