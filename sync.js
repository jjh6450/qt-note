/* GitHub 비공개 저장소를 이용한 기기 간 동기화 */
(function (root) {
  const FILE = 'qt-data.json';
  const API = 'https://api.github.com';
  const DIVIDER = '— 다른 기기에서 쓴 내용 —';

  /* ---------- 합치기 ---------- */

  /* 한 날짜의 상태: 기록, 삭제 표시, 또는 없음 */
  const recordOf = (data, key) =>
    data.entries[key] ? { entry: data.entries[key], rev: data.entries[key].updatedAt }
      : data.deleted[key] ? { entry: null, rev: data.deleted[key] }
        : null;

  function combineText(newer, older) {
    if (newer.includes(older.trim())) return newer;
    if (older.includes(newer.trim())) return older;
    return `${newer.trimEnd()}\n\n${DIVIDER}\n${older.trim()}`;
  }

  function combine(a, b, now) {
    const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
    const verse = combineText(newer.verse, older.verse);
    const memo = combineText(newer.memo, older.memo);
    const mood = newer.mood || older.mood || '';
    if (verse === newer.verse && memo === newer.memo && mood === (newer.mood || '') && (newer.done || !older.done)) return newer;
    return {
      book: newer.book, chapter: newer.chapter, verse, memo, mood,
      done: Boolean((newer.done || older.done) && verse.trim() && memo.trim()),
      updatedAt: now
    };
  }

  /* base는 마지막으로 동기화했을 때의 날짜별 수정 시각이다. 이를 기준으로 어느 쪽이 바뀌었는지 판단한다. */
  function pick(mine, theirs, baseRev, now) {
    if (!mine) return theirs;
    if (!theirs || mine.rev === theirs.rev) return mine;
    if (theirs.rev === baseRev) return mine;
    if (mine.rev === baseRev) return theirs;
    // 양쪽 모두 바뀐 경우: 글이 남아 있는 쪽을 살리고, 둘 다 있으면 합친다.
    if (mine.entry && theirs.entry) {
      const entry = combine(mine.entry, theirs.entry, now);
      return { entry, rev: entry.updatedAt };
    }
    if (mine.entry) return mine;
    if (theirs.entry) return theirs;
    return mine.rev >= theirs.rev ? mine : theirs;
  }

  function merge(local, remote, base, now) {
    const out = { plans: local.plans, plansAt: local.plansAt, entries: {}, deleted: {} };
    // 시작 본문 설정은 나중에 정한 쪽을 따른다. 시각이 같으면 저장소의 설정을 따른다.
    if (remote.plans.length && (!local.plans.length || remote.plansAt >= local.plansAt)) {
      out.plans = remote.plans;
      out.plansAt = remote.plansAt;
    }
    const keys = new Set([local, remote].flatMap((d) => Object.keys(d.entries).concat(Object.keys(d.deleted))));
    for (const key of Array.from(keys).sort()) {
      const result = pick(recordOf(local, key), recordOf(remote, key), base[key], now);
      if (result.entry) out.entries[key] = result.entry;
      else out.deleted[key] = result.rev;
    }
    return out;
  }

  function revisions(data) {
    const revs = { ...data.deleted };
    for (const [key, e] of Object.entries(data.entries)) revs[key] = e.updatedAt;
    return revs;
  }

  /* 키 순서와 관계없이 내용이 같은지 비교하기 위한 문자열 */
  const stable = (v) => JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]]))
      : x);

  /* ---------- GitHub ---------- */
  const encode = (text) => {
    let binary = '';
    for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
    return btoa(binary);
  };
  const decode = (base64) =>
    new TextDecoder().decode(Uint8Array.from(atob(base64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  class SyncError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  function client({ repo, token }, fetcher) {
    async function request(path, options = {}) {
      let res;
      try {
        res = await fetcher(`${API}/repos/${repo}${path}`, {
          ...options,
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }
        });
      } catch (err) {
        throw new SyncError('offline', '인터넷에 연결되면 다시 동기화할게요.');
      }
      if (res.status === 401) throw new SyncError('auth', '연결 키가 틀렸거나 만료됐어요.');
      if (res.status === 403 || res.status === 429) {
        throw new SyncError('denied', '권한이 없거나 요청이 너무 많아요. 키의 Contents 권한(Read and write)을 확인해 주세요.');
      }
      return res;
    }
    const fail = (res) => new SyncError('http', `동기화에 실패했어요. (오류 ${res.status})`);

    return {
      /* 묵상 기록이 공개 저장소에 올라가지 않도록 비공개인지 확인한다. */
      async checkRepo() {
        const res = await request('');
        if (res.status === 404) throw new SyncError('repo', '저장소를 찾을 수 없어요. 저장소 이름과 키의 저장소 선택을 확인해 주세요.');
        if (!res.ok) throw fail(res);
        if ((await res.json()).private !== true) {
          throw new SyncError('public', '공개 저장소에는 기록을 올리지 않아요. 비공개 저장소를 사용해 주세요.');
        }
      },
      async read() {
        const res = await request(`/contents/${FILE}`);
        if (res.status === 404) return { text: null, sha: null };
        if (!res.ok) throw fail(res);
        const file = await res.json();
        let { content } = file;
        if (!content && file.size > 0) { // 1MB가 넘는 파일은 따로 받아야 한다.
          const blob = await request(`/git/blobs/${file.sha}`);
          if (!blob.ok) throw fail(blob);
          content = (await blob.json()).content;
        }
        return { text: decode(content), sha: file.sha };
      },
      async write(text, sha) {
        const res = await request(`/contents/${FILE}`, {
          method: 'PUT',
          body: JSON.stringify({ message: 'QT 기록 동기화', content: encode(text), ...(sha ? { sha } : {}) })
        });
        if (res.status === 409 || res.status === 422) throw new SyncError('conflict', '다른 기기와 동시에 저장했어요.');
        if (res.status === 404) throw new SyncError('denied', '저장할 권한이 없어요. 키의 Contents 권한(Read and write)을 확인해 주세요.');
        if (!res.ok) throw fail(res);
      }
    };
  }

  /*
   * 한 번의 동기화.
   * getLocal/apply는 저장소 응답을 받은 뒤 이어서 호출해, 그사이에 입력한 글도 합쳐지게 한다.
   */
  async function run({ config, fetcher, getLocal, getBase, apply, parse, waitUntilIdle, now = Date.now }) {
    const github = client(config, fetcher);
    await github.checkRepo();
    for (let attempt = 0; ; attempt++) {
      const { text, sha } = await github.read();
      let remote;
      try {
        remote = text === null ? { plans: [], plansAt: 0, entries: {}, deleted: {} } : parse(JSON.parse(text));
      } catch (err) {
        throw new SyncError('data', '저장소의 기록 파일을 읽지 못해 덮어쓰지 않았어요.');
      }
      if (waitUntilIdle) await waitUntilIdle();
      const merged = merge(getLocal(), remote, getBase(), now());
      // 올리기에 실패해도, 저장소에서 그대로 받아온 날짜는 이미 맞춰진 것으로 기억해야 중복 합치기가 없다.
      const theirs = revisions(remote);
      const agreed = Object.fromEntries(Object.entries(revisions(merged)).filter(([key, rev]) => theirs[key] === rev));
      apply(merged, agreed);
      const upload = stable(merged);
      const { plans, plansAt, entries, deleted } = remote; // 동기화하는 항목만 비교한다.
      if (text !== null && upload === stable({ plans, plansAt, entries, deleted })) return revisions(merged);
      try {
        await github.write(upload, sha);
        return revisions(merged);
      } catch (err) {
        if (err.code !== 'conflict' || attempt >= 3) throw err;
      }
    }
  }

  const api = { merge, revisions, run, DIVIDER };
  if (typeof module !== 'undefined') module.exports = api;
  else root.QTSync = api;
})(this);
