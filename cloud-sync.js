/*
 * 로그인 계정과의 실시간 동기화.
 * 서버에는 날짜마다 문서 하나(entries/날짜)와 시작 본문 문서 하나(meta/plan)를 둔다.
 * 서버 연결(backend)은 밖에서 받아서, 이 파일은 언제 무엇을 합치고 올릴지만 결정한다.
 */
(function (root) {
  const emptyData = () => ({ plans: [], plansAt: 0, entries: {}, deleted: {} });

  function create({ backend, sync, meta, saveMeta, getLocal, apply, parse, getPrefs, setPrefs, parsePrefs, waitUntilIdle, onStatus, now = Date.now }) {
    const latest = {};          // 서버에서 마지막으로 확인한 날짜별 문서
    let latestPlan = null;
    let entriesReady = false;
    let planReady = false;
    let latestPrefs = null;
    let prefsReady = !getPrefs; // 설정 동기화를 쓰지 않으면 기다리지 않는다.
    let stopped = false;
    let unsubscribe = null;
    let chain = Promise.resolve();

    /* 받기와 올리기가 겹치지 않도록 한 줄로 처리한다. */
    function enqueue(job) {
      chain = chain.then(() => (stopped ? null : job())).catch((err) => {
        if (!stopped) onStatus('error', err);
      });
      return chain;
    }

    /* 서버 문서들을 앱의 데이터 형식으로 바꾼다. 형식이 틀린 문서는 덮어쓰지 않도록 오류로 처리한다. */
    function toData(docs) {
      const raw = emptyData();
      for (const [key, doc] of Object.entries(docs)) {
        if (!doc) continue;
        if (doc.deletedAt) raw.deleted[key] = doc.deletedAt;
        else raw.entries[key] = doc;
      }
      const data = parse(raw);
      for (const key of Object.keys(docs)) {
        if (docs[key] && !data.entries[key] && !data.deleted[key]) throw new Error(`${key} 기록의 형식이 올바르지 않아요.`);
      }
      return data;
    }

    const only = (data, key) => ({
      ...emptyData(),
      entries: data.entries[key] ? { [key]: data.entries[key] } : {},
      deleted: data.deleted[key] ? { [key]: data.deleted[key] } : {}
    });
    const toDoc = (data, key) =>
      data.entries[key] ? { ...data.entries[key] } : data.deleted[key] ? { deletedAt: data.deleted[key] } : null;
    const revOf = (doc) => (doc ? doc.deletedAt || doc.updatedAt : undefined);

    async function receive(keys) {
      const docs = Object.fromEntries(keys.map((k) => [k, latest[k]]));
      const remote = toData(docs);
      if (waitUntilIdle) await waitUntilIdle();
      if (stopped) return;
      apply(sync.merge(getLocal(), remote, meta.base, now()));
      // 받은 내용은 이미 합쳤으므로 다음 비교의 기준이 된다.
      Object.assign(meta.base, sync.revisions(remote));
      saveMeta();
    }

    async function receivePlan() {
      const server = latestPlan;
      if (!server || !server.plans.length) return;
      const local = getLocal();
      // 이 기기에서 처음 로그인했다면 계정에 저장된 설정을 따른다.
      if (!meta.planSynced || !local.plans.length || server.plansAt >= local.plansAt) {
        const { plans, plansAt } = parse({ ...emptyData(), plans: server.plans, plansAt: server.plansAt });
        apply({ ...local, plans, plansAt });
      }
    }

    /* 꾸민 모양은 나중에 바꾼 쪽을 따른다. 이 기기에서 처음 로그인하면 계정에 저장된 모양이 우선이다. */
    async function receivePrefs() {
      if (!getPrefs || !latestPrefs) return;
      const server = parsePrefs(latestPrefs);
      if (server.at > getPrefs().at) setPrefs(server);
    }

    async function pushPrefs() {
      if (!getPrefs) return;
      const mine = getPrefs();
      if (!(mine.at > 0) || (latestPrefs && parsePrefs(latestPrefs).at >= mine.at)) return;
      latestPrefs = await backend.transact('meta/prefs', (server) => {
        const current = getPrefs();
        if (server && parsePrefs(server).at >= current.at) return undefined;
        return { ...current };
      });
    }

    const dirtyKeys = () => Object.entries(sync.revisions(getLocal()))
      .filter(([key, rev]) => meta.base[key] !== rev).map(([key]) => key);

    async function pushEntry(key) {
      let sentRev;
      const committed = await backend.transact(`entries/${key}`, (serverDoc) => {
        const mine = only(getLocal(), key);
        sentRev = sync.revisions(mine)[key];
        const merged = sync.merge(mine, toData({ [key]: serverDoc }), meta.base, now());
        const next = toDoc(merged, key);
        return revOf(next) === revOf(serverDoc) ? undefined : next;
      });
      if (stopped) return;
      latest[key] = committed;
      // 올리는 동안 더 입력했을 수 있으므로, 방금 보낸 내용을 기준으로 다시 합친다.
      meta.base[key] = sentRev;
      await receive([key]);
    }

    async function pushPlan() {
      const local = getLocal();
      if (!local.plans.length) return;
      const same = (a) => a && a.plansAt === local.plansAt && JSON.stringify(a.plans.map((p) => [p.start, p.book, p.chapter])) ===
        JSON.stringify(local.plans.map((p) => [p.start, p.book, p.chapter]));
      if (same(latestPlan)) return;
      latestPlan = await backend.transact('meta/plan', (server) => {
        const mine = getLocal();
        if (server && server.plans.length && (!meta.planSynced || server.plansAt >= mine.plansAt)) return undefined;
        return { plans: mine.plans.map((p) => ({ start: p.start, book: p.book, chapter: p.chapter })), plansAt: mine.plansAt };
      });
      await receivePlan();
    }

    /* 이 기기에서 아직 올리지 않은 내용을 올린다. */
    function flush() {
      return enqueue(async () => {
        if (!entriesReady || !planReady || !prefsReady) return;
        if (!backend.isOnline()) { onStatus('offline'); return; }
        const keys = dirtyKeys();
        if (keys.length) onStatus('saving');
        for (const key of keys) {
          await pushEntry(key);
          if (stopped) return;
        }
        // 동기화 완료를 알리기 전에 계정의 시작 본문부터 적용한다.
        await receivePlan();
        await pushPlan();
        await receivePrefs();
        await pushPrefs();
        meta.planSynced = true;
        saveMeta();
        onStatus('synced');
      });
    }

    function start() {
      unsubscribe = backend.listen({
        entries(docs) {
          const changed = Object.keys(docs).filter((k) => !entriesReady || revOf(docs[k]) !== revOf(latest[k]));
          Object.assign(latest, docs);
          const first = !entriesReady;
          entriesReady = true;
          if (changed.length) enqueue(() => receive(changed));
          if (first || changed.length) flush();
        },
        plan(doc) {
          latestPlan = doc;
          planReady = true;
          enqueue(receivePlan);
          flush();
        },
        prefs(doc) {
          latestPrefs = doc;
          prefsReady = true;
          enqueue(receivePrefs);
          flush();
        },
        offline() { onStatus('offline'); },
        error(err) { onStatus('error', err); }
      });
    }

    function stop() {
      stopped = true;
      if (unsubscribe) unsubscribe();
    }

    const pending = () => !entriesReady || !planReady || !prefsReady || dirtyKeys().length > 0;

    return { start, stop, flush, pending };
  }

  const api = { create };
  if (typeof module !== 'undefined') module.exports = api;
  else root.QTCloudSync = api;
})(this);
