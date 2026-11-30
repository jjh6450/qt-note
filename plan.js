/* 성경 66권 정보와 날짜별 본문 배정 계산 */
(function (root) {
  // [이름, 장 수, 대한성서공회 책 코드]
  const BOOKS = [
    ['창세기',50,'gen'],['출애굽기',40,'exo'],['레위기',27,'lev'],['민수기',36,'num'],['신명기',34,'deu'],
    ['여호수아',24,'jos'],['사사기',21,'jdg'],['룻기',4,'rut'],['사무엘상',31,'1sa'],['사무엘하',24,'2sa'],
    ['열왕기상',22,'1ki'],['열왕기하',25,'2ki'],['역대상',29,'1ch'],['역대하',36,'2ch'],['에스라',10,'ezr'],
    ['느헤미야',13,'neh'],['에스더',10,'est'],['욥기',42,'job'],['시편',150,'psa'],['잠언',31,'pro'],
    ['전도서',12,'ecc'],['아가',8,'sng'],['이사야',66,'isa'],['예레미야',52,'jer'],['예레미야애가',5,'lam'],
    ['에스겔',48,'ezk'],['다니엘',12,'dan'],['호세아',14,'hos'],['요엘',3,'jol'],['아모스',9,'amo'],
    ['오바댜',1,'oba'],['요나',4,'jnh'],['미가',7,'mic'],['나훔',3,'nam'],['하박국',3,'hab'],
    ['스바냐',3,'zep'],['학개',2,'hag'],['스가랴',14,'zec'],['말라기',4,'mal'],
    ['마태복음',28,'mat'],['마가복음',16,'mrk'],['누가복음',24,'luk'],['요한복음',21,'jhn'],['사도행전',28,'act'],
    ['로마서',16,'rom'],['고린도전서',16,'1co'],['고린도후서',13,'2co'],['갈라디아서',6,'gal'],['에베소서',6,'eph'],
    ['빌립보서',4,'php'],['골로새서',4,'col'],['데살로니가전서',5,'1th'],['데살로니가후서',3,'2th'],['디모데전서',6,'1ti'],
    ['디모데후서',4,'2ti'],['디도서',3,'tit'],['빌레몬서',1,'phm'],['히브리서',13,'heb'],['야고보서',5,'jas'],
    ['베드로전서',5,'1pe'],['베드로후서',3,'2pe'],['요한1서',5,'1jn'],['요한2서',1,'2jn'],['요한3서',1,'3jn'],
    ['유다서',1,'jud'],['요한계시록',22,'rev']
  ];
  const OLD_TESTAMENT_COUNT = 39;
  const TOTAL = BOOKS.reduce((sum, b) => sum + b[1], 0);

  const toIndex = (book, chapter) =>
    BOOKS.slice(0, book).reduce((sum, b) => sum + b[1], 0) + chapter - 1;

  function fromIndex(index) {
    let rest = ((index % TOTAL) + TOTAL) % TOTAL;
    let book = 0;
    while (rest >= BOOKS[book][1]) rest -= BOOKS[book++][1];
    return { book, chapter: rest + 1 };
  }

  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseKey = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const utcDay = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };
  const addDays = (key, n) => {
    const d = parseKey(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  };

  /* plans 중 해당 날짜 이전에 시작한 가장 최근 계획으로 본문을 계산한다. */
  function passageFor(plans, key) {
    let active = null;
    for (const p of plans) {
      if (p.start <= key && (!active || p.start > active.start)) active = p;
    }
    if (!active) return null;
    return fromIndex(toIndex(active.book, active.chapter) + utcDay(key) - utcDay(active.start));
  }

  /* 새 계획은 그 시작일 이후의 기존 계획을 대체하고, 이전 날짜의 배정은 그대로 둔다. */
  function addPlan(plans, next) {
    return plans.filter((p) => p.start < next.start).concat(next);
  }

  const label = ({ book, chapter }) =>
    `${BOOKS[book][0]} ${chapter}${BOOKS[book][0] === '시편' ? '편' : '장'}`;

  const readUrl = ({ book, chapter }) =>
    `https://www.bskorea.or.kr/bible/korbibReadpage.php?version=GAE&book=${BOOKS[book][2]}&chap=${chapter}&sec=1`;

  const api = {
    BOOKS, OLD_TESTAMENT_COUNT, TOTAL, toIndex, fromIndex, dateKey, parseKey,
    addDays, passageFor, addPlan, label, readUrl
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.QT = api;
})(this);
