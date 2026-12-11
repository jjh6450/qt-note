/* 꾸미기: 테마, 색, 글꼴, 글씨 크기, 아이콘 */
(function (root) {
  const PREFS_KEY = 'qtnote.prefs';

  /* ---------- 색 계산 ---------- */
  const clamp = (n, lo = 0, hi = 255) => Math.min(hi, Math.max(lo, n));
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (rgb) => `#${rgb.map((n) => Math.round(clamp(n)).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, t) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
  const luminance = (hex) => {
    const [r, g, b] = toRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  /* 배경 대비가 충분해질 때까지 색을 어둡게(또는 밝게) 조정한다. */
  function ensureContrast(fg, bg, min, toward) {
    if (contrast(fg, bg) >= min) return fg;
    // 따로 정하지 않으면 배경에서 더 잘 보이는 쪽(검정 또는 흰색)으로 조정한다.
    const target = toward || (contrast('#000000', bg) >= contrast('#ffffff', bg) ? '#000000' : '#ffffff');
    for (let t = 0.05; t <= 1.0001; t += 0.05) {
      const c = mix(fg, target, t);
      if (contrast(c, bg) >= min) return c;
    }
    return target;
  }
  // 흰색과 검정 중 더 잘 보이는 쪽. 어떤 배경에서도 최소 4.5배 이상의 대비가 나온다.
  const readableOn = (bg) => (contrast('#ffffff', bg) >= contrast('#000000', bg) ? '#ffffff' : '#000000');

  /* ---------- 테마 ---------- */
  const THEMES = {
    paper:    { name: '종이',   bg: '#f4eee2', paper: '#fffdf7', ink: '#3d3128', accent: '#8c5a3c', ribbon: '#b5544a', sunday: '#b5544a', saturday: '#4a6d96', dark: false },
    lavender: { name: '라벤더', bg: '#f1edfb', paper: '#fffdff', ink: '#2e2744', accent: '#7656d6', ribbon: '#d9568a', sunday: '#c24a7a', saturday: '#4f6bd0', dark: false },
    sage:     { name: '세이지', bg: '#e9efe6', paper: '#fbfdf9', ink: '#26332a', accent: '#4f7457', ribbon: '#c0674f', sunday: '#b5544a', saturday: '#3f6f8f', dark: false },
    ocean:    { name: '바다',   bg: '#e8f0f6', paper: '#fcfeff', ink: '#1f3040', accent: '#2f6a93', ribbon: '#d2685a', sunday: '#c0504a', saturday: '#2f6a93', dark: false },
    blossom:  { name: '벚꽃',   bg: '#fcecf1', paper: '#fffafc', ink: '#42272f', accent: '#b8466c', ribbon: '#d65f86', sunday: '#c2466a', saturday: '#4f6bb0', dark: false },
    lemon:    { name: '레몬',   bg: '#fbf3cf', paper: '#fffdf0', ink: '#3d3420', accent: '#8a6a00', ribbon: '#d9822b', sunday: '#bf5a2a', saturday: '#47709a', dark: false },
    mint:     { name: '민트',   bg: '#dff3ec', paper: '#fbfffd', ink: '#1f3a33', accent: '#1f7a66', ribbon: '#e0715f', sunday: '#c25546', saturday: '#356f96', dark: false },
    peach:    { name: '피치',   bg: '#fde8dc', paper: '#fffaf6', ink: '#442c22', accent: '#b4572f', ribbon: '#d8664a', sunday: '#c04d38', saturday: '#486c98', dark: false },
    mocha:    { name: '모카',   bg: '#e6dace', paper: '#faf5ef', ink: '#33261d', accent: '#6f4a35', ribbon: '#9c4f3f', sunday: '#a34436', saturday: '#3f628a', dark: false },
    midnight: { name: '새벽',   bg: '#161c30', paper: '#212944', ink: '#e8ebf7', accent: '#a9b8ff', ribbon: '#f29ab2', sunday: '#f2a0a0', saturday: '#9cc3ff', dark: true },
    night:    { name: '밤',     bg: '#1d1a17', paper: '#2a2520', ink: '#ece3d5', accent: '#d3a47e', ribbon: '#d0766a', sunday: '#e08b80', saturday: '#8fb2dc', dark: true }
  };
  const THEME_IDS = Object.keys(THEMES);

  /* 테마와 사용자가 바꾼 색으로 화면 전체의 색을 정한다. 글자색은 항상 읽을 수 있게 맞춘다. */
  function palette(themeId, custom = {}) {
    const spec = { ...THEMES[THEMES[themeId] ? themeId : 'paper'] };
    if (isHex(custom.bg)) {
      spec.bg = custom.bg;
      // 밝기가 중간쯤인 배경은 검정 글자가 더 잘 보여서 어두운 화면으로 치지 않는다.
      spec.dark = luminance(custom.bg) < 0.179;
      spec.paper = spec.dark ? mix(custom.bg, '#ffffff', 0.07) : mix(custom.bg, '#ffffff', 0.72);
      spec.ink = ensureContrast(spec.dark ? mix('#ffffff', custom.bg, 0.1) : mix('#14110e', custom.bg, 0.1), custom.bg, 4.8);
      // 어두운 배경은 카드가 너무 밝아져 글자가 묻히지 않도록, 필요하면 카드를 더 어둡게 한다.
      for (let t = 0; spec.dark && t < 1 && contrast(spec.ink, spec.paper) < 9; t += 0.05) spec.paper = mix(spec.paper, '#000000', 0.08);
    }
    if (isHex(custom.accent)) { spec.accent = custom.accent; spec.ribbon = custom.accent; }

    const { bg, paper, dark, accent } = spec;
    // 카드 위 글자와 배경 위 제목이 모두 잘 보이도록 두 번 맞춘다.
    const side = contrast('#000000', paper) >= contrast('#ffffff', paper) ? '#000000' : '#ffffff';
    const ink = ensureContrast(ensureContrast(spec.ink, paper, 9, side), bg, 4.5, side);
    const muted = ensureContrast(mix(ink, paper, 0.42), paper, 4.6);
    const accentText = ensureContrast(accent, paper, 4.6);
    return {
      dark, bg, paper, ink, muted, accent, accentText,
      accentInk: readableOn(accent),
      line: mix(paper, ink, dark ? 0.2 : 0.12),
      soft: mix(paper, accent, dark ? 0.2 : 0.13),
      ribbon: spec.ribbon,
      ribbonText: ensureContrast(spec.ribbon, paper, 3.2),
      sunday: ensureContrast(spec.sunday, paper, 4),
      saturday: ensureContrast(spec.saturday, paper, 4),
      shadow: dark ? '0 8px 24px rgba(0,0,0,.35)' : `0 2px 4px ${mix(ink, bg, 0.5)}12, 0 10px 28px ${mix(ink, bg, 0.5)}18`
    };
  }

  /* ---------- 글꼴 ---------- */
  const FONTS = {
    'gowun-batang':   { name: '고운바탕',   css: "'Gowun Batang', 'AppleMyungjo', serif", gf: 'Gowun+Batang:wght@400;700' },
    'gowun-dodum':    { name: '고운돋움',   css: "'Gowun Dodum', -apple-system, 'Apple SD Gothic Neo', sans-serif", gf: 'Gowun+Dodum' },
    'nanum-myeongjo': { name: '나눔명조',   css: "'Nanum Myeongjo', 'AppleMyungjo', serif", gf: 'Nanum+Myeongjo:wght@400;700' },
    'noto-serif':     { name: '노토 세리프', css: "'Noto Serif KR', 'AppleMyungjo', serif", gf: 'Noto+Serif+KR:wght@400;700' },
    'noto-sans':      { name: '노토 산스',  css: "'Noto Sans KR', -apple-system, 'Apple SD Gothic Neo', sans-serif", gf: 'Noto+Sans+KR:wght@400;500;700' },
    'nanum-pen':      { name: '나눔 손글씨 펜', css: "'Nanum Pen Script', 'Apple SD Gothic Neo', cursive", gf: 'Nanum+Pen+Script' },
    'gaegu':          { name: '개구쟁이 손글씨', css: "'Gaegu', 'Apple SD Gothic Neo', cursive", gf: 'Gaegu:wght@400;700' },
    'hi-melody':      { name: '하이멜로디',  css: "'Hi Melody', 'Apple SD Gothic Neo', cursive", gf: 'Hi+Melody' },
    'single-day':     { name: '싱글데이',    css: "'Single Day', 'Apple SD Gothic Neo', cursive", gf: 'Single+Day' },
    'poor-story':     { name: '푸어스토리',  css: "'Poor Story', 'Apple SD Gothic Neo', cursive", gf: 'Poor+Story' },
    'yeon-sung':      { name: '연성체',      css: "'Yeon Sung', 'Apple SD Gothic Neo', cursive", gf: 'Yeon+Sung' },
    'east-sea':       { name: '동해 독도',   css: "'East Sea Dokdo', 'Apple SD Gothic Neo', cursive", gf: 'East+Sea+Dokdo' }
    ,
    'jua':            { name: '주아체',      css: "'Jua', 'Apple SD Gothic Neo', sans-serif", gf: 'Jua' },
    'gamja':          { name: '감자꽃',      css: "'Gamja Flower', 'Apple SD Gothic Neo', cursive", gf: 'Gamja+Flower' },
    'stylish':        { name: '스타일리시',  css: "'Stylish', 'Apple SD Gothic Neo', sans-serif", gf: 'Stylish' },
    'sunflower':      { name: '해바라기',    css: "'Sunflower', 'Apple SD Gothic Neo', sans-serif", gf: 'Sunflower:wght@300;500;700' },
    'diphylleia':     { name: '산하엽',      css: "'Diphylleia', 'AppleMyungjo', serif", gf: 'Diphylleia' }
  };
  const SIZES = { 1: '보통', 1.12: '크게', 1.25: '아주 크게' };

  /* ---------- 아이콘 ---------- */
  const ICONS = {
    glass:    { name: '글래스',   colors: ['#ab98fb', '#ffb5c4', '#ffffff'] },
    dawn:     { name: '새벽빛',   colors: ['#2b2f6b', '#f2a27e', '#ffffff'] },
    bookmark: { name: '책갈피',   colors: ['#232a3d', '#0c0f18', '#e9cf9a'] },
    arch:     { name: '아치',     colors: ['#a9bda6', '#5f7b66', '#fbf8f0'] },
    ring:     { name: '링',       colors: ['#f7f3ec', '#e4dac8', '#3d3128'] }
  };
  const ICON_IDS = Object.keys(ICONS);

  const CROSS = 'M236 106a20 20 0 0 1 40 0v74h66a20 20 0 0 1 0 40h-66v186a20 20 0 0 1-40 0V220h-66a20 20 0 0 1 0-40h66z';
  const shadowDef = (id, a = 0.28) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#2d1650" flood-opacity="${a}"/></filter>`;

  /* 512x512 아이콘 그림. 안드로이드 원형 마스크 안에 들어오도록 가운데 80% 안에서만 그린다. */
  function iconSvg(style, colors) {
    const [c1, c2, fg] = (colors && colors.length === 3 && colors.every(isHex)) ? colors : ICONS[ICONS[style] ? style : 'glass'].colors;
    const lg = (id, a, b, x2, y2) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
    let defs = '', art = '', bg = 'url(#bg)';
    if (style === 'dawn') {
      defs = lg('bg', c1, c2, 0, 1) + lg('sun', mix(fg, '#fff0c8', 0.5), mix(fg, c2, 0.35), 0, 1);
      art = `<path d="M156 322a100 100 0 0 1 200 0z" fill="url(#sun)"/>
        <rect x="248" y="112" width="16" height="104" rx="8" fill="${fg}"/><rect x="217" y="140" width="78" height="16" rx="8" fill="${fg}"/>
        <rect x="112" y="338" width="288" height="14" rx="7" fill="${fg}"/><rect x="164" y="372" width="184" height="14" rx="7" fill="${fg}" opacity=".6"/>`;
    } else if (style === 'bookmark') {
      defs = lg('bg', c1, c2, 1, 1) + lg('gold', mix(fg, '#ffffff', 0.35), mix(fg, '#000000', 0.25), 1, 1);
      art = `<path d="M172 108h168a12 12 0 0 1 12 12v284l-96-62-96 62V120a12 12 0 0 1 12-12z" fill="none" stroke="url(#gold)" stroke-width="14" stroke-linejoin="round"/>
        <path d="M256 160v128M216 200h80" stroke="url(#gold)" stroke-width="14" stroke-linecap="round" fill="none"/>`;
    } else if (style === 'arch') {
      defs = lg('bg', c1, c2, 1, 1);
      art = `<path d="M148 404V220a108 108 0 0 1 216 0v184" fill="none" stroke="${fg}" stroke-width="10" stroke-linecap="round" opacity=".55"/>
        <rect x="244" y="164" width="24" height="200" rx="4" fill="${fg}"/><rect x="192" y="216" width="128" height="24" rx="4" fill="${fg}"/>`;
    } else if (style === 'ring') {
      defs = lg('bg', c1, c2, 1, 1);
      art = `<circle cx="256" cy="256" r="150" fill="none" stroke="${fg}" stroke-width="12"/>
        <rect x="244" y="150" width="24" height="212" rx="12" fill="${fg}"/><rect x="170" y="206" width="172" height="24" rx="12" fill="${fg}"/>`;
    } else { // glass
      defs = lg('bg', c1, c2, 1, 1) + lg('page', fg, mix(fg, c2, 0.1), 0, 1) + shadowDef('sh');
      art = `<g filter="url(#sh)"><path fill="url(#page)" d="${CROSS}"/></g>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><defs>${defs}</defs><rect width="512" height="512" fill="${bg}"/>${art}</svg>`;
  }

  /* ---------- 다이어리 꾸미기 ---------- */
  const PAPERS = { lined: '줄', note: '노트', grid: '격자', mini: '모눈', dot: '점', stripe: '줄무늬', plain: '무지' };
  const TAPES = { none: '없음', pink: '핑크', mint: '민트', sky: '하늘', yellow: '노랑', kraft: '크라프트', purple: '보라 물방울', coral: '코랄', navy: '네이비', rainbow: '무지개', lace: '레이스', floral: '꽃무늬' };
  const TAPE_SPOTS = { left: '왼쪽', center: '가운데', wide: '길게' };
  const FRAMES = { none: '없음', dashed: '점선', dotted: '도트', double: '이중선', rounded: '둥근', thick: '굵은 선', stitch: '바느질', gold: '금박', stack: '겹종이' };
  const CORNERS = {
    none: ['없음', ''], flower: ['벚꽃', '🌸'], tulip: ['튤립', '🌷'], sunflower: ['해바라기', '🌻'], leaf: ['새잎', '🌿'], clover: ['클로버', '🍀'], maple: ['단풍', '🍂'],
    strawberry: ['딸기', '🍓'], cherry: ['체리', '🍒'], rabbit: ['토끼', '🐰'], bear: ['곰', '🐻'], butterfly: ['나비', '🦋'], paw: ['발자국', '🐾'],
    star: ['별', '⭐'], sparkle: ['반짝', '✨'], moon: ['달', '🌙'], cloud: ['구름', '☁️'], rainbow: ['무지개', '🌈'], snow: ['눈꽃', '❄️'], heart: ['하트', '❤️'],
    ribbon: ['리본', '🎀'], dove: ['비둘기', '🕊️'], cross: ['십자가', '✝️'], bible: ['말씀', '📖'], candle: ['촛불', '🕯️'], pray: ['기도', '🙏']
  };
  const BG_PATTERNS = { none: '없음', dots: '물방울', check: '체크', stripes: '줄무늬', grid: '격자', stars: '별빛', waves: '물결' };
  const RIBBONS = { theme: ['테마색', null], none: ['없음', null], gold: ['금색', '#c9a23f'], pink: ['분홍', '#e58aa8'], navy: ['남색', '#33497a'], green: ['초록', '#4d7d58'], purple: ['보라', '#7f5bb5'] };
  const POSTITS = { note: '접힌 메모', taped: '테이프', flat: '반듯하게', round: '둥글게', torn: '찢은 종이', lined: '줄 메모' };
  const STAMPS = { round: '동그라미', square: '둥근 네모', flower: '꽃', heart: '하트', star: '별', hexagon: '육각', shield: '방패' };
  const STAMP_TEXTS = { amen: '아멘', grace: '은혜', thanks: '감사', shalom: '샬롬', lord: '주님', cross: '✝' };
  const STAMP_COLORS = { theme: ['테마색', null], red: ['빨강', '#b23a3a'], pink: ['분홍', '#c2457a'], navy: ['남색', '#2c4a7c'], green: ['초록', '#3d6b46'], purple: ['보라', '#6d4aa8'], brown: ['갈색', '#7a4f33'] };
  const HIGHLIGHTS = { yellow: ['노랑', '#ffe066'], pink: ['분홍', '#ffb3c7'], mint: ['민트', '#a8e6cf'], sky: ['하늘', '#a9d6ff'], peach: ['살구', '#ffc9a3'], lavender: ['라벤더', '#d3c2ff'], white: ['하양', '#ffffff'], kraft: ['크라프트', '#d8b98a'], soft: ['테마색', null] };

  const pct = (n) => `${(Math.round(n * 10) / 10)}%`;
  const polygon = (points) => `polygon(${points.map(([x, y]) => `${pct(x)} ${pct(y)}`).join(',')})`;
  function stampShape(id) {
    if (id === 'star') {
      const pts = [];
      for (let i = 0; i < 10; i++) { const r = i % 2 ? 22 : 50; const a = -Math.PI / 2 + (i * Math.PI) / 5; pts.push([50 + r * Math.cos(a), 54 + r * Math.sin(a)]); }
      return { clip: polygon(pts), radius: '0' };
    }
    if (id === 'flower') {
      const pts = [];
      for (let i = 0; i < 80; i++) { const a = (i / 80) * Math.PI * 2; const r = 43 + 7 * Math.cos(a * 8); pts.push([50 + r * Math.cos(a), 50 + r * Math.sin(a)]); }
      return { clip: polygon(pts), radius: '50%' };
    }
    if (id === 'heart') {
      const pts = [];
      for (let i = 0; i < 60; i++) {
        const t = (i / 60) * Math.PI * 2;
        const x = 16 * Math.sin(t) ** 3;
        const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        pts.push([50 + (x / 16) * 49, 50 - ((y + 2.5) / 14.5) * 47]);
      }
      return { clip: polygon(pts), radius: '0' };
    }
    if (id === 'hexagon') return { clip: polygon([[25, 4], [75, 4], [100, 50], [75, 96], [25, 96], [0, 50]]), radius: '0' };
    if (id === 'shield') return { clip: polygon([[4, 6], [50, 0], [96, 6], [94, 55], [76, 82], [50, 100], [24, 82], [6, 55]]), radius: '0' };
    if (id === 'square') return { clip: 'none', radius: '22%' };
    return { clip: 'none', radius: '50%' };
  }

  /* ---------- 저장되는 설정 ---------- */
  const DEFAULT_PREFS = {
    theme: 'auto', accent: null, bg: null, // theme: 'auto'는 기기의 밝은/어두운 화면 설정을 따른다
    serif: 'gowun-batang', sans: 'gowun-dodum', size: 1,
    icon: 'glass', iconColors: null,
    paper: 'lined', tape: 'none', frame: 'none', corner: 'none', stamp: 'round', hl: 'yellow',
    bgp: 'none', tapeSpot: 'left', ribbon: 'theme', postit: 'note', stampText: 'amen', stampColor: 'theme',
    at: 0
  };

  /* 저장된 값이나 다른 기기에서 받은 값에서 올바른 항목만 골라낸다. */
  function cleanPrefs(raw) {
    const p = { ...DEFAULT_PREFS };
    if (!raw || typeof raw !== 'object') return p;
    if (THEMES[raw.theme] || raw.theme === 'auto') p.theme = raw.theme;
    if (isHex(raw.accent)) p.accent = raw.accent.toLowerCase();
    if (isHex(raw.bg)) p.bg = raw.bg.toLowerCase();
    if (FONTS[raw.serif]) p.serif = raw.serif;
    if (FONTS[raw.sans]) p.sans = raw.sans;
    if (SIZES[Number(raw.size)]) p.size = Number(raw.size);
    if (ICONS[raw.icon]) p.icon = raw.icon;
    if (Array.isArray(raw.iconColors) && raw.iconColors.length === 3 && raw.iconColors.every(isHex)) p.iconColors = raw.iconColors.map((c) => c.toLowerCase());
    if (PAPERS[raw.paper]) p.paper = raw.paper;
    if (TAPES[raw.tape]) p.tape = raw.tape;
    if (FRAMES[raw.frame]) p.frame = raw.frame;
    if (CORNERS[raw.corner]) p.corner = raw.corner;
    if (STAMPS[raw.stamp]) p.stamp = raw.stamp;
    if (HIGHLIGHTS[raw.hl]) p.hl = raw.hl;
    if (BG_PATTERNS[raw.bgp]) p.bgp = raw.bgp;
    if (TAPE_SPOTS[raw.tapeSpot]) p.tapeSpot = raw.tapeSpot;
    if (RIBBONS[raw.ribbon]) p.ribbon = raw.ribbon;
    if (POSTITS[raw.postit]) p.postit = raw.postit;
    if (STAMP_TEXTS[raw.stampText]) p.stampText = raw.stampText;
    if (STAMP_COLORS[raw.stampColor]) p.stampColor = raw.stampColor;
    p.at = Number(raw.at) > 0 ? Number(raw.at) : 0;
    return p;
  }

  /* 요절 형광펜 색: 글자가 잘 보이는 경우에만 쓴다. */
  function highlightBg(c, id) {
    const hue = HIGHLIGHTS[id] && HIGHLIGHTS[id][1];
    if (!hue) return c.soft;
    const tint = mix(c.paper, hue, c.dark ? 0.3 : 0.5);
    return contrast(c.ink, tint) >= 4.5 ? tint : c.soft;
  }

  const api = {
    PREFS_KEY, THEMES, THEME_IDS, FONTS, SIZES, ICONS, ICON_IDS, DEFAULT_PREFS,
    PAPERS, TAPES, TAPE_SPOTS, FRAMES, CORNERS, BG_PATTERNS, RIBBONS, POSTITS, STAMPS, STAMP_TEXTS, STAMP_COLORS, HIGHLIGHTS, stampShape, highlightBg,
    isHex, mix, luminance, contrast, ensureContrast, readableOn, palette, iconSvg, cleanPrefs
  };

  /* ---------- 화면에 적용 (브라우저에서만) ---------- */
  if (typeof document !== 'undefined') {
    const html = document.documentElement;
    const loaded = new Set(['gowun-batang', 'gowun-dodum']); // index.html에서 기본으로 불러온다.

    const load = () => { try { return cleanPrefs(JSON.parse(localStorage.getItem(PREFS_KEY))); } catch (err) { return cleanPrefs(null); } };

    function loadFont(id) {
      if (loaded.has(id) || !FONTS[id]) return;
      loaded.add(id);
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${FONTS[id].gf}&display=swap`;
      document.head.appendChild(link);
    }

    const systemDark = () => Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);

    /* 설정을 화면의 변수로 옮긴다. 자동 모드는 기기가 어두운 화면이면 밤 테마를 쓴다. */
    function apply(prefs) {
      const themeId = prefs.theme === 'auto' ? (systemDark() ? 'night' : 'paper') : prefs.theme;
      const c = palette(themeId, { accent: prefs.accent, bg: prefs.bg });
      const vars = {
        '--bg': c.bg, '--paper': c.paper, '--ink': c.ink, '--muted': c.muted, '--line': c.line,
        '--accent': c.accent, '--accent-text': c.accentText, '--accent-ink': c.accentInk, '--soft': c.soft,
        '--ribbon': c.ribbon, '--ribbon-text': c.ribbonText, '--sunday': c.sunday, '--saturday': c.saturday,
        '--shadow': c.shadow, '--fs': String(prefs.size),
        '--serif': FONTS[prefs.serif].css, '--sans': FONTS[prefs.sans].css
      };
      for (const [k, v] of Object.entries(vars)) html.style.setProperty(k, v);
      html.style.colorScheme = c.dark ? 'dark' : 'light';
      loadFont(prefs.serif);
      loadFont(prefs.sans);
      document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.setAttribute('content', c.bg); m.removeAttribute('media'); });
      html.dataset.theme = themeId;
      html.dataset.paper = prefs.paper;
      html.dataset.tape = prefs.tape;
      html.dataset.frame = prefs.frame;
      const shape = stampShape(prefs.stamp);
      const stampHue = STAMP_COLORS[prefs.stampColor][1] || c.ribbon;
      const stampInk = ensureContrast(stampHue, c.paper, 3.2);
      html.dataset.bgp = prefs.bgp;
      html.dataset.tapeSpot = prefs.tapeSpot;
      html.dataset.ribbon = prefs.ribbon;
      html.dataset.postit = prefs.postit;
      html.dataset.stampText = STAMP_TEXTS[prefs.stampText];
      html.style.setProperty('--ribbon-color', RIBBONS[prefs.ribbon][1] || c.ribbon);
      html.style.setProperty('--stamp-color', stampInk);
      html.style.setProperty('--corner', JSON.stringify(CORNERS[prefs.corner][1]));
      html.style.setProperty('--stamp-clip', shape.clip);
      html.style.setProperty('--stamp-border', shape.clip === 'none' ? stampInk : 'transparent'); // 모양을 오려내면 테두리 조각이 남는다
      html.style.setProperty('--stamp-radius', shape.radius);
      html.style.setProperty('--stamp-bg', prefs.stamp === 'round' ? 'transparent' : mix(c.paper, stampInk, 0.18));
      html.style.setProperty('--stamp-shadow', prefs.stamp === 'round' ? `inset 0 0 0 2px ${c.paper}, inset 0 0 0 3px ${stampInk}` : 'none');
      html.style.setProperty('--verse-bg', highlightBg(c, prefs.hl));
      return c;
    }

    /* 아이콘 그림을 PNG로 바꿔 탭 아이콘과 홈 화면 추가용 아이콘에 쓴다. */
    function iconPng(prefs, size) {
      const svg = iconSvg(prefs.icon, prefs.iconColors);
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          canvas.getContext('2d').drawImage(img, 0, 0, size, size);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = reject;
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      });
    }

    let iconRun = 0;
    async function applyIcon(prefs) {
      const run = ++iconRun;
      try {
        const [touch, tab] = await Promise.all([iconPng(prefs, 180), iconPng(prefs, 192)]);
        if (run !== iconRun) return;
        document.querySelectorAll('link[rel="apple-touch-icon"]').forEach((l) => { l.href = touch; });
        document.querySelectorAll('link[rel="icon"]').forEach((l) => { l.href = tab; });
        document.querySelectorAll('img[data-app-icon]').forEach((i) => { i.src = tab; });
      } catch (err) { /* 기본 아이콘을 그대로 쓴다. */ }
    }

    const save = (prefs) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); return true; } catch (err) { return false; } };

    api.load = load;
    api.save = save;
    api.apply = apply;
    api.applyIcon = applyIcon;
    api.iconPng = iconPng;

    // 화면이 그려지기 전에 먼저 적용해 색이 번쩍이지 않게 한다.
    apply(load());
    if (window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const rerun = () => apply(load());
      if (media.addEventListener) media.addEventListener('change', rerun);
    }
  }

  if (typeof module !== 'undefined') module.exports = api;
  else root.QTTheme = api;
})(this);
