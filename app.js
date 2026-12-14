'use strict';
// Azur Lane Gallery: searches data/index.json (written by build_site.py) and shows the
// thumbnails from this site; full-size images come through jsDelivr from the images branch.
//
// Index entries: id, p (path under images/), c (category), n (ship or title), k (skin),
// v (variant; absent for a skin's main painting), z (the skin's Chinese name), a (the
// skin's filter keys), g (story or folder), x (caption), l (caption links), f (wiki file
// name), w, h (pixels), s (bytes), u: 0 (not uploaded).
// index.ships: {ship: {z: Chinese name, a: filter keys}}. index.filters: rows of options
// with English and Chinese labels; keys are "<row>.<option>". Within a row any selected
// option matches, and every row with a selection has to match.
// index.live2d: {repo, tag, commit, models: [{m: model, n: ship, k: skin, i: painting id,
// z: Chinese skin name, h: 1 (censored version), c: 1 (has data/l2d/<m>.json)}]}. live2d.js
// and its libraries are loaded the first time a model is opened.
(() => {
  // the page's version, to load the Live2D scripts of the same build
  const VERSION = document.currentScript ? new URL(document.currentScript.src).search : '';
  const CHUNK = 180;
  const $ = (id) => document.getElementById(id);
  const ui = {
    q: $('q'), names: $('names'), variants: $('variants'), variantsRow: $('variants-row'), chips: $('chips'), status: $('status'),
    statusClear: $('status-clear'), grid: $('grid'), more: $('more'), lang: $('lang'),
    foot1: $('foot-1'), foot2: $('foot-2'), results: $('results'), ships: $('ships'),
    viewImages: $('view-images'), viewShips: $('view-ships'), sortBox: $('sort-box'), sort: $('sort'),
    filterToggle: $('filter-toggle'), filterBadge: $('filter-badge'), filterPanel: $('filters'),
    filterRows: $('filter-rows'), filterClear: $('filter-clear'), filterNote: $('filter-note'),
    head: $('ship-head'), headAmbient: $('s-ambient'), headPortrait: $('s-portrait'), headTitle: $('s-title'),
    headAlt: $('s-alt'), headTags: $('s-tags'), headStats: $('s-stats'), back: $('s-back'),
    prevShip: $('s-prev'), nextShip: $('s-next'), toShip: $('v-ship'), toL2d: $('v-l2d'), viewL2d: $('view-l2d'),
    stageBox: $('stage'), stAmbient: $('st-ambient'), stCanvas: $('st-canvas'), stLoading: $('st-loading'), stTitle: $('st-title'),
    stAlt: $('st-alt'), stCount: $('st-count'), stClose: $('st-close'), stPrev: $('st-prev'), stNext: $('st-next'),
    stMotions: $('st-motions'), stVersions: $('st-versions'), stReset: $('st-reset'), stUnzoom: $('st-unzoom'),
    stPainting: $('st-painting'), stShip: $('st-ship'),
    viewer: $('viewer'), ambient: $('v-ambient'), stage: $('v-stage'), thumb: $('v-thumb'), full: $('v-full'), loading: $('v-loading'),
    prev: $('v-prev'), next: $('v-next'), close: $('v-close'), count: $('v-count'), title: $('v-title'),
    alt: $('v-alt'), sub: $('v-sub'), tags: $('v-tags'), variantsBox: $('v-variants'), meta: $('v-meta'), caption: $('v-caption'),
    open: $('v-open'), source: $('v-source'),
  };

  const fmt = (n) => n.toLocaleString('en');

  // ---------- language ----------
  const TEXT = {
    en: {
      langName: 'English',
      switchTo: 'Switch to English',
      title: 'Azur Lane Gallery',
      brand: 'Azur Lane',
      brand2: 'Gallery',
      search: 'Search ships, skins, stories…',
      searchLabel: 'Search the gallery',
      filters: 'Filters',
      filterNote: 'Filters apply to ship paintings. In a row, any selected option matches.',
      clearFilters: 'Clear filters',
      variants: 'Show variants',
      variantsTitle: 'Also show the Without BG, Censored and other versions of each skin',
      collections: 'Collections',
      loading: 'Loading the gallery…',
      loadError: (m) => `Could not load the gallery index (${m}). Try reloading the page.`,
      all: 'All',
      summary: (n, q) => `${fmt(n)} ${n === 1 ? 'image' : 'images'}${q ? ` matching “${q}”` : ''}`,
      filtersOn: (n) => `${n} ${n === 1 ? 'filter' : 'filters'} on`,
      variantsHidden: 'painting variants hidden',
      noMatch: (q) => `No images match “${q}”.`,
      noFilterMatch: 'No images match the selected filters.',
      empty: 'No images in this collection.',
      foot1: 'Azur Lane and its artwork © Manjuu, Yongshi and Yostar. This is a non-commercial fan gallery, ' +
        'not affiliated with them. Images were collected from the <a href="https://azurlane.koumakan.jp">Azur ' +
        'Lane Wiki</a> and the <a href="https://wiki.biligame.com/blhx/影画相关">BWIKI</a>.',
      foot2: (repo) => 'Full-size images are served by <a href="https://www.jsdelivr.com">jsDelivr</a> from the ' +
        `<a href="https://github.com/${repo}">scraper’s repository</a>.`,
      updated: (d) => `Updated ${d}.`,
      prev: 'Previous image',
      next: 'Next image',
      close: 'Close',
      variantsGroup: 'Variants',
      open: 'Open full size',
      source: 'View on the wiki',
      hintBrowse: 'to browse',
      hintZoom: 'Click the image to zoom',
      hintClose: 'to close',
      sep: ', ',
      notUploaded: 'The full-size image is not uploaded yet.',
      loadingFull: (s) => `Loading full size · ${s}`,
      fullError: 'Could not load the full-size image. Try “Open full size”.',
      collection: 'Collection',
      folder: 'Folder',
      faction: 'Faction',
      type: 'Type',
      rarity: 'Rarity',
      size: 'Size',
      file: 'File',
      defaultVariant: 'Default',
      views: 'Pages',
      viewImages: 'Images',
      viewShips: 'Ships',
      searchShips: 'Search ships and skins…',
      filterNoteShips: 'Filters pick ships; a skin option picks the ships that have such a skin. ' +
        'In a row, any selected option matches.',
      shipSummary: (n, q) => `${fmt(n)} ${n === 1 ? 'ship' : 'ships'}${q ? ` matching “${q}”` : ''}`,
      noShipMatch: (q) => `No ships match “${q}”.`,
      noShipFilterMatch: 'No ships match the selected filters.',
      collab: 'Collab',
      skins: (n) => `${fmt(n)} ${n === 1 ? 'skin' : 'skins'}`,
      statSkins: 'Skins',
      statImages: 'Images',
      backToShips: 'All ships',
      prevShip: 'Previous ship',
      nextShip: 'Next ship',
      shipPaintings: (name) => `All paintings of ${name}`,
      shipTitle: (name) => `${name} – Azur Lane Gallery`,
      sortBy: 'Sort by',
      sortName: 'Name',
      sortRarity: 'Rarity',
      sortSkins: 'Most skins',
      viewL2d: 'Live2D',
      searchL2d: 'Search Live2D skins…',
      filterNoteL2d: 'Filters pick the ship and the skin. In a row, any selected option matches.',
      l2dSummary: (n, q) => `${fmt(n)} Live2D ${n === 1 ? 'skin' : 'skins'}${q ? ` matching “${q}”` : ''}`,
      noL2dMatch: (q) => `No Live2D skins match “${q}”.`,
      noL2dFilterMatch: 'No Live2D skins match the selected filters.',
      l2dOpen: 'Live2D',
      l2dTitle: (name) => `${name} Live2D – Azur Lane Gallery`,
      l2dLibs: 'Loading the Live2D player…',
      l2dLoading: (p) => `Loading the model · ${p}%`,
      l2dError: (m) => `Could not load this Live2D (${m}).`,
      l2dHint: 'Tap or drag the ship to interact; scroll or pinch to zoom.',
      l2dCanvas: 'Live2D model',
      motions: 'Motions',
      reset: 'Reset',
      resetTitle: 'Back to how the skin starts. Like the game, the page remembers what you changed.',
      unzoom: 'Fit',
      toPainting: 'Painting',
      prevModel: 'Previous Live2D',
      nextModel: 'Next Live2D',
      versions: 'Version',
      versionNormal: 'Original',
      versionHx: 'Censored',
      motionNames: {
        login: 'Login', home: 'Return', mail: 'Mail', mission: 'Missions', mission_complete: 'Mission done',
        complete: 'Commission done', touch_head: 'Head pat', touch_body: 'Touch', touch_special: 'Special touch', wedding: 'Oath',
      },
      motionMain: (n) => `Main screen ${n}`,
    },
    zh: {
      langName: '中文',
      switchTo: '切换到中文',
      title: '碧蓝航线图库',
      brand: '碧蓝航线',
      brand2: '图库',
      search: '搜索舰船、皮肤、剧情…',
      searchLabel: '搜索图库',
      filters: '筛选',
      filterNote: '筛选只作用于舰船立绘。同一行中选中的条件满足任意一个即可。',
      clearFilters: '清除筛选',
      variants: '显示差分',
      variantsTitle: '同时显示每个皮肤的无背景、和谐版等版本',
      collections: '分类',
      loading: '正在加载图库…',
      loadError: (m) => `无法加载图库索引（${m}），请刷新页面重试。`,
      all: '全部',
      summary: (n, q) => `${q ? `“${q}”的搜索结果：` : ''}${fmt(n)} 张图片`,
      filtersOn: (n) => `已选 ${n} 个筛选条件`,
      variantsHidden: '已隐藏立绘差分',
      noMatch: (q) => `没有与“${q}”匹配的图片。`,
      noFilterMatch: '没有符合筛选条件的图片。',
      empty: '此分类中没有图片。',
      foot1: '《碧蓝航线》及其美术作品版权归蛮啾（Manjuu）、勇仕（Yongshi）和悠星（Yostar）所有。本站是非商业性质的' +
        '粉丝图库，与上述公司无关。图片收集自 <a href="https://azurlane.koumakan.jp">Azur Lane Wiki</a> 和 ' +
        '<a href="https://wiki.biligame.com/blhx/影画相关">BWIKI</a>。',
      foot2: (repo) => '原图由 <a href="https://www.jsdelivr.com">jsDelivr</a> 从' +
        `<a href="https://github.com/${repo}">爬虫的代码仓库</a>提供。`,
      updated: (d) => `更新于 ${d}。`,
      prev: '上一张',
      next: '下一张',
      close: '关闭',
      variantsGroup: '差分',
      open: '查看原图',
      source: '在 Wiki 上查看',
      hintBrowse: '切换',
      hintZoom: '点击图片放大',
      hintClose: '关闭',
      sep: '，',
      notUploaded: '原图尚未上传。',
      loadingFull: (s) => `正在加载原图 · ${s}`,
      fullError: '无法加载原图，请尝试“查看原图”。',
      collection: '分类',
      folder: '文件夹',
      faction: '阵营',
      type: '类型',
      rarity: '稀有度',
      size: '尺寸',
      file: '文件',
      defaultVariant: '默认',
      views: '页面',
      viewImages: '图片',
      viewShips: '舰船图鉴',
      searchShips: '搜索舰船、皮肤…',
      filterNoteShips: '筛选舰船；皮肤一行选出拥有该类皮肤的舰船。同一行中选中的条件满足任意一个即可。',
      shipSummary: (n, q) => `${q ? `“${q}”的搜索结果：` : ''}${fmt(n)} 艘舰船`,
      noShipMatch: (q) => `没有与“${q}”匹配的舰船。`,
      noShipFilterMatch: '没有符合筛选条件的舰船。',
      collab: '联动',
      skins: (n) => `${fmt(n)} 套皮肤`,
      statSkins: '皮肤',
      statImages: '图片',
      backToShips: '全部舰船',
      prevShip: '上一艘',
      nextShip: '下一艘',
      shipPaintings: (name) => `${name}的全部立绘`,
      shipTitle: (name) => `${name} - 碧蓝航线图库`,
      sortBy: '排序',
      sortName: '名称',
      sortRarity: '稀有度',
      sortSkins: '皮肤数量',
      viewL2d: '动态立绘',
      searchL2d: '搜索动态立绘…',
      filterNoteL2d: '筛选舰船与皮肤。同一行中选中的条件满足任意一个即可。',
      l2dSummary: (n, q) => `${q ? `“${q}”的搜索结果：` : ''}${fmt(n)} 套动态立绘`,
      noL2dMatch: (q) => `没有与“${q}”匹配的动态立绘。`,
      noL2dFilterMatch: '没有符合筛选条件的动态立绘。',
      l2dOpen: '动态立绘',
      l2dTitle: (name) => `${name}动态立绘 - 碧蓝航线图库`,
      l2dLibs: '正在加载 Live2D 播放器…',
      l2dLoading: (p) => `正在加载模型 · ${p}%`,
      l2dError: (m) => `无法加载此动态立绘（${m}）。`,
      l2dHint: '点击或拖动角色互动，滚轮或双指缩放。',
      l2dCanvas: 'Live2D 模型',
      motions: '动作',
      reset: '重置',
      resetTitle: '恢复皮肤的初始状态。和游戏一样，本页会记住互动后的状态。',
      unzoom: '还原大小',
      toPainting: '查看立绘',
      prevModel: '上一个',
      nextModel: '下一个',
      versions: '版本',
      versionNormal: '原版',
      versionHx: '和谐版',
      motionNames: {
        login: '登录', home: '返回主界面', mail: '邮件', mission: '任务', mission_complete: '任务完成',
        complete: '委托完成', touch_head: '摸头', touch_body: '触摸', touch_special: '特殊触摸', wedding: '誓约',
      },
      motionMain: (n) => `主界面 ${n}`,
    },
  };
  const LANGS = Object.keys(TEXT);
  // the painting variants the wiki names most often; others keep their English name
  const VARIANT_ZH = [[/\s*\(?Without ?BG\)?/gi, ' 无背景'], [/Censored/g, '和谐版'], [/Form 2/g, '形态二'],
    [/Old Version/g, '旧版'], [/EN Version/g, 'EN版'], [/WithoutRig/g, '无舰装']];
  const zhVariant = (v) => VARIANT_ZH.reduce((s, [re, to]) => s.replace(re, to), v).replace(/\s+/g, ' ').trim();

  function remember(value) {
    try { localStorage.setItem('lang', value); } catch (error) { /* private mode */ }
  }

  function pickLang() {
    const asked = new URLSearchParams(location.search).get('lang');
    if (LANGS.includes(asked)) {
      remember(asked);
      return asked;
    }
    try {
      const saved = localStorage.getItem('lang');
      if (LANGS.includes(saved)) return saved;
    } catch (error) { /* private mode */ }
    return 'zh';   // Chinese unless the visitor chose English
  }

  let lang = pickLang();
  const t = (key, ...args) => {
    const value = TEXT[lang][key];
    return typeof value === 'function' ? value(...args) : value;
  };

  // ---------- data ----------
  let data = null;
  let items = [];
  let ships = {};
  const byId = new Map();
  let cats = new Map();          // category id -> {id, en, zh}
  const options = new Map();     // filter key -> {id, en, zh, row, x}
  const filterRows = new Map();  // row id -> {id, en, zh, options}
  const optionButtons = new Map();
  const rowLabels = new Map();
  const groups = new Map();      // "ship|skin" -> indexes of its paintings
  const leaders = new Map();     // "ship|skin" -> index of the painting shown when variants are hidden
  const fleet = new Map();       // ship -> {n, z, ship, keys, items, skins, cover, rank, hay}: the ship index
  const models = [];             // one record per Live2D skin: {key, n, k, z, item, ship, keys, rank, hay, versions}
  const modelOf = new Map();     // "ship|skin" -> its Live2D record
  const modelByName = new Map(); // model name -> [record, version]
  // view: '' (the images), 'ships' (the ship index) or 'ship' (one ship's paintings); o: how ships are sorted
  const state = { q: '', c: '', v: false, f: new Set(), view: '', ship: '', o: '' };
  const SORTS = ['', 'rarity', 'skins'];
  const RARITY_RANK = ['r.ur', 'r.dr', 'r.pr', 'r.ssr', 'r.sr', 'r.r', 'r.n'];
  let last = { list: [], counts: new Map(), total: 0, facets: new Map() };
  let results = [];
  let rendered = 0;
  let shown = null;              // item in the viewer
  let loadState = '';            // of the full-size image: missing, loading, error or ready
  let pushedHistory = false;

  const norm = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const bare = (s) => s.replace(/[^\p{L}\p{N}\s]+/gu, '');
  const thumbUrl = (it) => `t/${it.id.slice(0, 2)}/${it.id}.webp`;
  const fullUrl = (it) => `https://cdn.jsdelivr.net/gh/${data.repo}@${data.commit}/images/` +
    it.p.split('/').map(encodeURIComponent).join('/');
  const size = (bytes) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  const rowOf = (key) => key.slice(0, key.indexOf('.'));
  const shipOf = (it) => (it.c === 'paintings' && ships[it.n]) || null;
  const catLabel = (id) => (cats.has(id) ? cats.get(id)[lang] || cats.get(id).en : id);
  const nameOf = (it) => (lang === 'zh' && shipOf(it) && shipOf(it).z) || it.n;
  const skinOf = (it) => (lang === 'zh' && it.z) || it.k;
  const variantOf = (v) => (lang === 'zh' ? zhVariant(v) : v);
  const shipName = (rec) => (lang === 'zh' && rec.z) || rec.n;
  // "Default (Without BG)", "Story CGs (Chapter 3)": the second part in brackets, not after a dot
  const bracket = (a, b) => (!b ? a : !a ? b : lang === 'zh' ? `${a}（${b}）` : `${a} (${b})`);
  const subtitle = (it) => it.c === 'paintings'
    ? bracket(skinOf(it), it.v && variantOf(it.v))
    : bracket(catLabel(it.c), it.g);
  // under All a caption names the collection; inside one, the index beside the wall already does
  const caption = (it) => (it.c === 'paintings' || !state.c ? subtitle(it) : it.g || '');

  function sourceUrl(it) {
    if (!it.f) return '';
    const title = it.f.replace(/ /g, '_');
    return it.c.startsWith('bwiki/')
      ? 'https://wiki.biligame.com/blhx/' + encodeURIComponent('文件:' + title)
      : 'https://azurlane.koumakan.jp/wiki/File:' + encodeURIComponent(title);
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
    return node;
  }

  // ---------- state in the URL ----------
  // images: #q=akagi&c=paintings&v=1&f=r.ssr,t.cv&i=<id>
  // ship index: #view=ships&q=akagi&f=r.ssr&o=rarity    one ship: #ship=Akagi&v=1&i=<id>
  // Live2D skins: #view=l2d&q=akagi&f=f.sakura-empire, and l2d=<model> on any page opens one
  // A ship's page leaves out the search and filters, and keeps them for the way back.
  let hashModel = '';
  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    const ship = params.get('ship') || '';
    state.ship = fleet.has(ship) ? ship : '';
    const view = params.get('view');
    state.view = state.ship ? 'ship' : view === 'ships' || (view === 'l2d' && models.length) ? view : '';
    hashModel = modelByName.has(params.get('l2d')) ? params.get('l2d') : '';
    state.v = params.get('v') === '1';
    if (state.view !== 'ship') {
      state.q = params.get('q') || '';
      state.c = cats.has(params.get('c')) ? params.get('c') : '';
      state.f = new Set((params.get('f') || '').split(',').filter((key) => options.has(key)));
      state.o = SORTS.includes(params.get('o')) ? params.get('o') : '';
    }
    return params.get('i') || '';
  }

  function hashFor(id, view = state.view, ship = state.ship, model = '') {
    const params = new URLSearchParams();
    if (view === 'ship') {
      params.set('ship', ship);
    } else {
      if (view) params.set('view', view);
      if (state.q) params.set('q', state.q);
      if (state.c && !view) params.set('c', state.c);
      if (state.f.size) params.set('f', [...options.keys()].filter((key) => state.f.has(key)).join(','));
      if (state.o && view === 'ships') params.set('o', state.o);
    }
    if (state.v && (!view || view === 'ship')) params.set('v', '1');
    if (id) params.set('i', id);
    if (model) params.set('l2d', model);
    const text = params.toString().replace(/%2C/g, ',');
    return text ? '#' + text : location.pathname + location.search;
  }

  const stateKey = () => [state.view, state.ship, state.q, state.c, state.v, state.o, [...state.f].sort().join(',')].join('|');

  // ---------- page text ----------
  function translatePage() {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('title');
    for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
    for (const node of document.querySelectorAll('[data-t-attr]')) {
      for (const pair of node.dataset.tAttr.split(',')) {
        const [attr, key] = pair.split(':');
        node.setAttribute(attr, t(key));
      }
    }
    const other = LANGS.find((l) => l !== lang);
    ui.lang.textContent = TEXT[other].langName;
    ui.lang.lang = other === 'zh' ? 'zh-CN' : 'en';
    ui.lang.title = TEXT[other].switchTo;
    ui.lang.dataset.next = other;
  }

  function renderFooter() {
    ui.foot1.innerHTML = t('foot1');
    // the repository and date come from the index; check them before they go into HTML
    const repo = /^[\w.-]+\/[\w.-]+$/.test(data.repo) ? data.repo : 'hhdqirui/AzurLane_painting_scraper';
    ui.foot2.innerHTML = t('foot2', repo);
    ui.foot2.append(' ', t('updated', String(data.generated)));
  }

  function renderNames() {
    const seen = new Map();
    for (const it of items) if (it.c === 'paintings' && !seen.has(it.n)) seen.set(it.n, (shipOf(it) || {}).z || '');
    const zh = lang === 'zh';
    const list = [...seen].map(([en, cn]) => (zh && cn ? [cn, en] : [en, '']));
    const collator = new Intl.Collator(zh ? 'zh' : 'en');
    list.sort((a, b) => collator.compare(a[0], b[0]));
    ui.names.replaceChildren(...list.map(([value, label]) => el('option', label ? { value, label } : { value })));
  }

  function setLang(next) {
    lang = next;
    remember(next);
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {      // keep a ?lang= link from undoing the choice on reload
      url.searchParams.set('lang', next);
      history.replaceState(history.state, '', url);
    }
    translatePage();
    if (!data) {
      ui.status.textContent = loadError ? t('loadError', loadError) : t('loading');
      return;
    }
    renderFooter();
    renderNames();
    labelFilters();
    if (state.view === 'ships' || state.view === 'l2d') {
      apply();                     // the ships are sorted by their names in the language
    } else {
      renderView();
      renderChips();
      renderStatus();
      for (const link of ui.grid.children) fillCard(link, results[Number(link.dataset.pos)]);
    }
    if (ui.viewer.open && shown) showInfo(shown);
    if (ui.stageBox.open && stageRec) renderStage();
  }

  ui.lang.addEventListener('click', () => setLang(ui.lang.dataset.next));
  // the page puts the scroll back itself when Back returns to the ship index
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  translatePage();
  ui.status.textContent = t('loading');

  // ---------- loading ----------
  let loadError = '';
  fetch(document.body.dataset.index)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(start)
    .catch((error) => {
      loadError = error.message;
      ui.status.textContent = t('loadError', loadError);
    });

  function start(index) {
    data = index;
    items = index.items;
    ships = index.ships || {};
    cats = new Map(index.categories.map((c) => [c.id, c]));
    for (const row of index.filters || []) {
      filterRows.set(row.id, row);
      for (const option of row.options) options.set(option.id, Object.assign({ row: row.id }, option));
    }
    items.forEach((it, i) => {
      byId.set(it.id, it);
      const ship = shipOf(it);
      it.keys = new Set([...(ship ? ship.a : []), ...(it.a || [])]);
      const cat = cats.get(it.c) || {};
      const words = [it.n, ship && ship.z, it.k, it.z, it.v, it.v && zhVariant(it.v), it.g, it.x, it.f, cat.en, cat.zh];
      it.hay = norm(words.filter(Boolean).join(' '));
      it.hay += ' ' + bare(it.hay);
      if (it.c === 'paintings') {
        it.grp = `${it.n}|${it.k || ''}`;
        if (!groups.has(it.grp)) groups.set(it.grp, []);
        groups.get(it.grp).push(i);
        if (!it.v && !leaders.has(it.grp)) leaders.set(it.grp, i);
      }
    });
    for (const [key, members] of groups) if (!leaders.has(key)) leaders.set(key, members[0]);
    buildFleet();
    buildModels();
    buildFilters();

    const id = readHash();
    syncControls();
    renderFooter();
    renderNames();
    labelFilters();
    apply();
    if (byId.has(id)) openViewer(byId.get(id), false);
    else if (hashModel) openStage(...modelByName.get(hashModel), false);
  }

  // One record per ship. Its filter keys are the ship's and those of all its skins, so the
  // skin row picks ships that have such a skin.
  function buildFleet() {
    for (const it of items) {
      if (it.c !== 'paintings') continue;
      let rec = fleet.get(it.n);
      if (!rec) {
        const ship = shipOf(it);
        rec = { n: it.n, z: (ship && ship.z) || '', ship, keys: new Set(ship ? ship.a : []), items: [], skins: new Set(), cover: null };
        fleet.set(it.n, rec);
      }
      rec.items.push(it);
      rec.skins.add(it.grp);
      for (const key of it.a || []) rec.keys.add(key);
      if (!rec.cover && it.k === 'Default' && !it.v) rec.cover = it;
    }
    for (const rec of fleet.values()) {
      rec.cover = rec.cover || items[leaders.get(rec.items[0].grp)];
      const rank = RARITY_RANK.findIndex((key) => rec.keys.has(key));
      rec.rank = rank < 0 ? RARITY_RANK.length : rank;
      const words = [rec.n, rec.z, ...rec.items.flatMap((it) => [it.k, it.z])];
      rec.hay = norm([...new Set(words.filter(Boolean))].join(' '));
      rec.hay += ' ' + bare(rec.hay);
    }
  }

  // One record per Live2D skin, with its censored version beside it. Its filter keys are the
  // ship's and the skin's.
  function buildModels() {
    if (!data.live2d) return;
    const byKey = new Map();
    for (const m of data.live2d.models) {
      const key = m.k ? `${m.n}|${m.k}` : m.m.replace(/_hx$/i, '');
      let rec = byKey.get(key);
      if (!rec) {
        const item = (m.i && byId.get(m.i)) || null;
        const ship = fleet.get(m.n) || null;
        rec = { key, n: m.n || '', k: m.k || '', z: (item && item.z) || m.z || '', item, ship, versions: [] };
        rec.keys = new Set([...((ship && ship.ship && ship.ship.a) || []), ...((item && item.a) || [])]);
        rec.rank = ship ? ship.rank : RARITY_RANK.length;
        rec.hay = norm([rec.n, ship && ship.z, rec.k, rec.z, m.m].filter(Boolean).join(' '));
        rec.hay += ' ' + bare(rec.hay);
        byKey.set(key, rec);
        models.push(rec);
        if (item) modelOf.set(item.grp, rec);
      }
      rec.versions.push(m);
    }
    for (const rec of models) {
      rec.versions.sort((a, b) => (a.h ? 1 : 0) - (b.h ? 1 : 0));
      for (const m of rec.versions) modelByName.set(m.m, [rec, m]);
    }
  }

  const modelShip = (rec) => (rec.ship ? shipName(rec.ship) : rec.n);
  const modelSkin = (rec) => (lang === 'zh' ? rec.z || rec.k : rec.k || rec.z) || rec.versions[0].m;

  // ---------- searching and filtering ----------
  function activeRows() {          // row -> selected keys
    const active = new Map();
    for (const key of state.f) {
      if (!active.has(rowOf(key))) active.set(rowOf(key), []);
      active.get(rowOf(key)).push(key);
    }
    return active;
  }

  // '' if the keys pass every row, the row's id if they fail only that row, null otherwise
  function failing(active, keys) {
    let miss = '';
    for (const [row, selected] of active) {
      if (selected.some((key) => keys.has(key))) continue;
      if (miss) return null;
      miss = row;
    }
    return miss;
  }

  function score(it, query) {
    const names = [norm(it.n)];
    const ship = shipOf(it);
    if (ship && ship.z) names.push(norm(ship.z));
    if (names.includes(query)) return 0;
    if (names.some((n) => n.startsWith(query)) || [it.k, it.z].some((s) => s && norm(s) === query)) return 1;
    if (names.some((n) => n.includes(query))) return 2;
    return 3;
  }

  function compute() {
    if (state.view === 'ships') return computeShips();
    if (state.view === 'l2d') return computeModels();
    if (state.view === 'ship') {
      // every painting of the ship, whatever the search and filters
      const list = fleet.get(state.ship).items.filter((it) => state.v || items[leaders.get(it.grp)] === it);
      return { list, counts: new Map(), total: list.length, facets: new Map() };
    }
    const query = norm(state.q).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    const matches = (it) => terms.every((term) => it.hay.includes(term));
    const active = activeRows();
    const counts = new Map();
    const facets = new Map();      // filter key -> cards it would show with the other rows as they are
    const list = [];
    const seen = new Set();
    let total = 0;
    for (const it of items) {
      let pick = it;
      let ok;
      if (it.grp && !state.v) {
        if (seen.has(it.grp)) continue;
        seen.add(it.grp);
        ok = !terms.length || groups.get(it.grp).some((i) => matches(items[i]));
        pick = items[leaders.get(it.grp)];
      } else {
        ok = !terms.length || matches(it);
      }
      if (!ok) continue;
      const miss = active.size ? failing(active, pick.keys) : '';
      if (miss === null) continue;
      const inCategory = !state.c || pick.c === state.c;
      if (inCategory) {
        for (const key of pick.keys) if (!miss || rowOf(key) === miss) facets.set(key, (facets.get(key) || 0) + 1);
      }
      if (miss) continue;
      total++;
      counts.set(pick.c, (counts.get(pick.c) || 0) + 1);
      if (inCategory) list.push(pick);
    }
    if (terms.length) {
      const ranked = list.map((it, i) => [score(it, query), i, it]);
      ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return { list: ranked.map((r) => r[2]), counts, total, facets };
    }
    return { list, counts, total, facets };
  }

  // The ship index, filtered and sorted. anyFaction counts the ships the faction row lets
  // through when none of its options is selected.
  function computeShips() {
    const query = norm(state.q).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    const active = activeRows();
    const facets = new Map();
    const list = [];
    let anyFaction = 0;
    for (const rec of fleet.values()) {
      if (terms.length && !terms.every((term) => rec.hay.includes(term))) continue;
      const miss = active.size ? failing(active, rec.keys) : '';
      if (miss === null) continue;
      for (const key of rec.keys) if (!miss || rowOf(key) === miss) facets.set(key, (facets.get(key) || 0) + 1);
      if (!miss || miss === 'f') anyFaction++;
      if (!miss) list.push(rec);
    }
    const collator = new Intl.Collator(lang === 'zh' ? 'zh' : 'en', { numeric: true });
    const byName = (a, b) => collator.compare(shipName(a), shipName(b));
    const order = state.o === 'rarity' ? (a, b) => a.rank - b.rank || byName(a, b)
      : state.o === 'skins' ? (a, b) => b.skins.size - a.skins.size || byName(a, b) : byName;
    // a search puts the ships it names first
    const named = (rec) => {
      if (!terms.length) return 0;
      const names = [norm(rec.n), norm(rec.z)].filter(Boolean);
      return names.includes(query) ? 0 : names.some((n) => n.startsWith(query)) ? 1 : names.some((n) => n.includes(query)) ? 2 : 3;
    };
    const ranked = list.map((rec) => [named(rec), rec]);
    ranked.sort((a, b) => a[0] - b[0] || order(a[1], b[1]));
    return { list: ranked.map((r) => r[1]), counts: new Map(), total: list.length, facets, anyFaction };
  }

  // The Live2D skins, filtered and sorted by ship; a search puts the ships it names first.
  function computeModels() {
    const query = norm(state.q).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    const active = activeRows();
    const facets = new Map();
    const list = [];
    let anyFaction = 0;
    for (const rec of models) {
      if (terms.length && !terms.every((term) => rec.hay.includes(term))) continue;
      const miss = active.size ? failing(active, rec.keys) : '';
      if (miss === null) continue;
      for (const key of rec.keys) if (!miss || rowOf(key) === miss) facets.set(key, (facets.get(key) || 0) + 1);
      if (!miss || miss === 'f') anyFaction++;
      if (!miss) list.push(rec);
    }
    const collator = new Intl.Collator(lang === 'zh' ? 'zh' : 'en', { numeric: true });
    const named = (rec) => {
      if (!terms.length) return 0;
      const names = [norm(rec.n), rec.ship ? norm(rec.ship.z) : ''].filter(Boolean);
      return names.includes(query) ? 0 : names.some((n) => n.startsWith(query)) ? 1 : names.some((n) => n.includes(query)) ? 2 : 3;
    };
    const ranked = list.map((rec) => [named(rec), rec]);
    ranked.sort((a, b) => a[0] - b[0] || collator.compare(modelShip(a[1]), modelShip(b[1]))
      || collator.compare(modelSkin(a[1]), modelSkin(b[1])));
    return { list: ranked.map((r) => r[1]), counts: new Map(), total: list.length, facets, anyFaction };
  }

  function apply() {
    last = compute();
    results = last.list;
    renderView();
    renderChips();
    renderStatus();
    renderFilters();
    ui.grid.replaceChildren();
    rendered = 0;
    if (state.view === 'ships' || state.view === 'l2d') {
      observer.unobserve(ui.more);
      ui.more.hidden = true;
      if (state.view === 'ships') renderShips();
      else renderModels();
    } else {
      ui.ships.replaceChildren();
      renderMore();
    }
    ui.results.classList.toggle('blank', !results.length);
  }

  function renderStatus() {
    const n = last.list.length;
    const ships = state.view === 'ships';
    const l2d = state.view === 'l2d';
    if (!n) {
      ui.status.textContent = state.q ? t(ships ? 'noShipMatch' : l2d ? 'noL2dMatch' : 'noMatch', state.q)
        : state.f.size ? t(ships ? 'noShipFilterMatch' : l2d ? 'noL2dFilterMatch' : 'noFilterMatch') : t('empty');
    } else if (ships || l2d) {
      ui.status.textContent = [t(ships ? 'shipSummary' : 'l2dSummary', n, state.q), state.f.size ? t('filtersOn', state.f.size) : '']
        .filter(Boolean).join(t('sep'));
    } else {
      const filtered = state.f.size && !state.view;
      const hidden = !state.v && (state.view === 'ship' || !state.c || state.c === 'paintings');
      ui.status.textContent = [t('summary', n, state.view ? '' : state.q), filtered ? t('filtersOn', state.f.size) : '',
        hidden ? t('variantsHidden') : ''].filter(Boolean).join(t('sep'));
    }
    ui.statusClear.hidden = !state.f.size || state.view === 'ship';
  }

  // ---------- views ----------
  // what changes with the view: the tabs, the controls that apply, the ship's header
  function renderView() {
    const view = state.view;
    const l2d = view === 'l2d';
    const list = view === 'ships' || l2d;          // a page of cards instead of the wall of images
    ui.viewImages.href = hashFor('', '');
    ui.viewShips.href = hashFor('', 'ships');
    ui.viewL2d.href = hashFor('', 'l2d');
    ui.viewL2d.hidden = !models.length;
    for (const [tab, on] of [[ui.viewImages, !view], [ui.viewShips, view === 'ships' || view === 'ship'], [ui.viewL2d, l2d]]) {
      if (on) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    ui.chips.hidden = view === 'ship';
    ui.chips.setAttribute('aria-label', t(view ? 'faction' : 'collections'));
    ui.filterToggle.hidden = !filterRows.size || view === 'ship';
    if (view === 'ship') setPanel(false);
    ui.filterNote.textContent = t(l2d ? 'filterNoteL2d' : view ? 'filterNoteShips' : 'filterNote');
    ui.sortBox.hidden = view !== 'ships';
    ui.sort.value = state.o;
    for (const box of [ui.variants, ui.variantsRow]) box.parentElement.hidden = list;
    ui.q.placeholder = t(l2d ? 'searchL2d' : view ? 'searchShips' : 'search');
    ui.grid.classList.toggle('named', view === 'ship');
    ui.grid.hidden = list;
    ui.ships.hidden = !list;
    ui.ships.classList.toggle('skins', l2d);
    ui.head.hidden = view !== 'ship';
    document.title = view === 'ship' ? t('shipTitle', shipName(fleet.get(state.ship))) : t('title');
    if (view === 'ship') renderHead(fleet.get(state.ship));
  }

  // rarity, type, faction and group as tags; rarity in the game's colours
  function tags(keys) {
    const rowName = { r: t('rarity'), t: t('type'), f: t('faction') };
    const shown = ['r', 't', 'f', 'g'].flatMap((row) => [...keys]
      .filter((key) => rowOf(key) === row && key !== 't.vanguard' && key !== 't.main' && options.has(key)));
    return shown.map((key) => el('span', {
      className: rowOf(key) === 'r' ? `tag rarity-${key.slice(2)}` : 'tag',
      title: rowName[rowOf(key)] || '',
      textContent: options.get(key)[lang],
    }));
  }

  function typeOf(rec) {
    const key = [...rec.keys].find((k) => rowOf(k) === 't' && k !== 't.vanguard' && k !== 't.main' && options.has(k));
    return key ? options.get(key)[lang] : '';
  }

  // the ships around this one in the ship index as it is filtered and sorted
  function neighbours(rec) {
    let order = computeShips().list;
    if (!order.includes(rec)) order = [...fleet.values()];
    const at = order.indexOf(rec);
    return [order[at - 1], order[at + 1]];
  }

  function renderHead(rec) {
    const cover = thumbUrl(rec.cover);
    ui.headAmbient.style.backgroundImage = `url("${cover}")`;
    ui.headPortrait.src = cover;
    ui.headTitle.textContent = shipName(rec);
    const other = lang === 'zh' ? rec.n : rec.z;
    ui.headAlt.textContent = other && other !== shipName(rec) ? other : '';
    // the ship's own keys: its skins' themes are on the paintings below
    ui.headTags.replaceChildren(...tags(new Set(rec.ship ? rec.ship.a : [])));
    ui.headStats.replaceChildren(
      el('div', {}, el('dt', { textContent: t('statSkins') }), el('dd', { textContent: fmt(rec.skins.size) })),
      el('div', {}, el('dt', { textContent: t('statImages') }), el('dd', { textContent: fmt(rec.items.length) })));
    const [before, after] = neighbours(rec);
    for (const [link, near, label] of [[ui.prevShip, before, 'prevShip'], [ui.nextShip, after, 'nextShip']]) {
      link.hidden = !near;
      if (!near) continue;
      link.href = hashFor('', 'ship', near.n);
      link.dataset.ship = near.n;
      link.title = t(label);
      link.setAttribute('aria-label', `${t(label)}: ${shipName(near)}`);
      link.querySelector('span').textContent = shipName(near);
    }
  }

  function shipCard(rec) {
    const rank = RARITY_RANK[rec.rank];
    const link = el('a', { className: 'ship' + (rank ? ` rarity-${rank.slice(2)}` : ''), href: hashFor('', 'ship', rec.n) });
    link.dataset.ship = rec.n;
    link.append(
      el('span', { className: 'ship-pic' },
        el('img', { src: thumbUrl(rec.cover), alt: '', loading: 'lazy', decoding: 'async' })),
      el('span', { className: 'ship-text' },
        el('b', { textContent: shipName(rec) }),
        el('span', { className: 'ship-sub' },
          el('span', { textContent: typeOf(rec) }), el('span', { textContent: t('skins', rec.skins.size) }))));
    return link;
  }

  function renderShips() {
    const fragment = document.createDocumentFragment();
    for (const rec of results) fragment.append(shipCard(rec));
    ui.ships.replaceChildren(fragment);
  }

  // a Live2D skin: its painting, the skin's name over the ship's
  function modelCard(rec) {
    const rank = RARITY_RANK[rec.rank];
    const name = rec.versions[0].m;
    const link = el('a', { className: 'ship model' + (rank ? ` rarity-${rank.slice(2)}` : ''), href: hashFor('', 'l2d', '', name) });
    link.dataset.model = name;
    link.append(
      el('span', { className: 'ship-pic' },
        rec.item ? el('img', { src: thumbUrl(rec.item), alt: '', loading: 'lazy', decoding: 'async' }) : null),
      el('span', { className: 'ship-text' },
        el('b', { textContent: modelSkin(rec) }),
        el('span', { className: 'ship-sub' }, el('span', { textContent: modelShip(rec) }))));
    return link;
  }

  function renderModels() {
    const fragment = document.createDocumentFragment();
    for (const rec of results) fragment.append(modelCard(rec));
    ui.ships.replaceChildren(fragment);
  }

  // a new page of the site: its own history entry, so Back returns to where the visitor was
  let listScroll = 0;              // where the ship index was scrolled to
  let backToList = false;          // the entry before this ship's page is the ship index
  function go(view, ship = '', replace = false) {
    if (state.view === 'ships') listScroll = window.scrollY;
    backToList = view === 'ship' && (state.view === 'ships' || (replace && backToList));
    state.view = view;
    state.ship = ship;
    history[replace ? 'replaceState' : 'pushState'](null, '', hashFor(''));
    syncControls();
    apply();
    window.scrollTo({ top: 0 });
  }

  const plainClick = (event) => !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0);
  ui.viewImages.addEventListener('click', (event) => {
    if (!plainClick(event) || !data) return;
    event.preventDefault();
    if (state.view) go('');
  });
  ui.viewShips.addEventListener('click', (event) => {
    if (!plainClick(event) || !data) return;
    event.preventDefault();
    if (state.view !== 'ships') go('ships');
  });
  ui.viewL2d.addEventListener('click', (event) => {
    if (!plainClick(event) || !data) return;
    event.preventDefault();
    if (state.view !== 'l2d') go('l2d');
  });
  ui.ships.addEventListener('click', (event) => {
    const link = event.target.closest('.ship');
    if (!link || !plainClick(event)) return;
    event.preventDefault();
    if (link.dataset.model) openStage(...modelByName.get(link.dataset.model), true);
    else go('ship', link.dataset.ship);
  });
  ui.back.addEventListener('click', (event) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (backToList) history.back();    // back to the index as it was, scrolled where it was
    else go('ships');
  });
  for (const link of [ui.prevShip, ui.nextShip]) {
    link.addEventListener('click', (event) => {
      if (!plainClick(event)) return;
      event.preventDefault();
      go('ship', link.dataset.ship, true);
    });
  }
  ui.sort.addEventListener('change', () => {
    state.o = ui.sort.value;
    update();
  });

  function renderChips() {
    if (state.view === 'ships' || state.view === 'l2d') {
      renderFactions();
      return;
    }
    const chip = (id, label, n) => {
      const button = el('button', { type: 'button', className: 'chip' + (n ? '' : ' empty') },
        label, el('span', { className: 'n', textContent: fmt(n) }));
      button.setAttribute('aria-pressed', String(state.c === id));
      button.addEventListener('click', () => {
        state.c = state.c === id || !id ? '' : id;
        update();
      });
      return button;
    };
    // BWIKI's collections are listed together under its name, which their labels then leave out
    const own = [];
    const bwiki = [];
    for (const c of data.categories) {
      const button = chip(c.id, catLabel(c.id).replace(/^BWIKI\s*·\s*/, ''), last.counts.get(c.id) || 0);
      (c.id.startsWith('bwiki/') ? bwiki : own).push(button);
    }
    const parts = [chip('', t('all'), last.total), ...own];
    if (bwiki.length) {
      const group = el('div', { className: 'chip-group' },
        el('span', { className: 'chip-group-name', id: 'chips-bwiki', textContent: 'BWIKI' }), ...bwiki);
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', 'chips-bwiki');
      parts.push(group);
    }
    ui.chips.replaceChildren(...parts);
  }

  // In the ship index the row holds the factions, as on BWIKI's 舰船图鉴: the same options as
  // the filter panel's faction row, with the collab nations together at the end.
  function renderFactions() {
    const faction = filterRows.get('f');
    const chip = (label, n, pressed, onClick) => {
      const button = el('button', { type: 'button', className: 'chip' + (n || pressed ? '' : ' empty') },
        label, el('span', { className: 'n', textContent: fmt(n) }));
      button.setAttribute('aria-pressed', String(pressed));
      button.addEventListener('click', onClick);
      return button;
    };
    const any = ![...state.f].some((key) => rowOf(key) === 'f');
    const parts = [chip(t('all'), last.anyFaction, any, () => {
      for (const key of [...state.f]) if (rowOf(key) === 'f') state.f.delete(key);
      update();
    })];
    const collab = [];
    for (const option of faction ? faction.options : []) {
      const button = chip(option[lang], last.facets.get(option.id) || 0, state.f.has(option.id), () => toggleFilter(option.id));
      (option.x ? collab : parts).push(button);
    }
    if (collab.length) {
      const group = el('div', { className: 'chip-group' },
        el('span', { className: 'chip-group-name', id: 'chips-collab', textContent: t('collab') }), ...collab);
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', 'chips-collab');
      parts.push(group);
    }
    ui.chips.replaceChildren(...parts);
  }

  // the collections are one scrolling row: let a mouse wheel scroll it sideways
  ui.chips.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || ui.chips.scrollWidth <= ui.chips.clientWidth) return;
    event.preventDefault();
    ui.chips.scrollLeft += event.deltaY;
  }, { passive: false });

  // ---------- filter panel ----------
  function buildFilters() {
    for (const row of filterRows.values()) {
      const label = el('span', { className: 'f-label', id: `f-${row.id}` });
      const box = el('div', { className: 'f-opts' });
      box.setAttribute('role', 'group');
      box.setAttribute('aria-labelledby', label.id);
      let collab = false;
      for (const option of row.options) {
        if (option.x && !collab) {
          collab = true;
          box.append(el('span', { className: 'f-sep' }));
        }
        const button = el('button', { type: 'button', className: 'chip f-opt' + (option.x ? ' collab' : '') },
          el('span'), el('span', { className: 'n' }));
        button.addEventListener('click', () => toggleFilter(option.id));
        optionButtons.set(option.id, button);
        box.append(button);
      }
      rowLabels.set(row.id, label);
      ui.filterRows.append(el('div', { className: 'f-row' }, label, box));
    }
    ui.filterToggle.hidden = !filterRows.size;
  }

  function labelFilters() {
    for (const [id, label] of rowLabels) label.textContent = filterRows.get(id)[lang];
    for (const [key, button] of optionButtons) button.firstChild.textContent = options.get(key)[lang];
  }

  function renderFilters() {
    for (const [key, button] of optionButtons) {
      const n = last.facets.get(key) || 0;
      const on = state.f.has(key);
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('empty', !n && !on);
      button.lastChild.textContent = fmt(n);
    }
    ui.filterBadge.textContent = state.f.size;
    ui.filterBadge.hidden = !state.f.size;
    ui.filterClear.disabled = !state.f.size;
  }

  function toggleFilter(key) {
    if (state.f.has(key)) state.f.delete(key);
    else state.f.add(key);
    // the filters only select paintings, so another collection would show nothing
    if (!state.view && state.f.size && state.c && state.c !== 'paintings') state.c = '';
    update();
    window.scrollTo({ top: 0 });
  }

  function clearFilters() {
    state.f.clear();
    update();
  }

  function setPanel(open) {
    ui.filterPanel.hidden = !open;
    ui.filterToggle.setAttribute('aria-expanded', String(open));
  }

  ui.filterToggle.addEventListener('click', () => setPanel(ui.filterPanel.hidden));
  ui.filterClear.addEventListener('click', clearFilters);
  ui.statusClear.addEventListener('click', clearFilters);
  ui.filterPanel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      setPanel(false);
      ui.filterToggle.focus();
    }
  });

  // ---------- grid ----------
  function card(it, position) {
    const link = el('a', { className: 'card', href: hashFor(it.id) });
    link.dataset.pos = position;
    link.style.setProperty('--ar', (it.w / it.h || 1).toFixed(4));
    link.append(el('img', { src: thumbUrl(it), loading: 'lazy', decoding: 'async', width: it.w, height: it.h }),
      el('span', { className: 'cap' }));
    fillCard(link, it);
    return link;
  }

  function fillCard(link, it) {
    link.firstChild.alt = [nameOf(it), subtitle(it)].filter(Boolean).join(' — ');
    // on a ship's page the cards are named by their skin, and the names stay in view
    if (state.view === 'ship') link.lastChild.replaceChildren(el('b', { textContent: skinOf(it) }), it.v ? variantOf(it.v) : '');
    else link.lastChild.replaceChildren(el('b', { textContent: nameOf(it) }), caption(it));
  }

  function renderMore() {
    const end = Math.min(rendered + CHUNK, results.length);
    const fragment = document.createDocumentFragment();
    for (; rendered < end; rendered++) fragment.append(card(results[rendered], rendered));
    ui.grid.append(fragment);
    ui.more.hidden = rendered >= results.length;
    // observe again: the observer only reports changes, and the sentinel may still be in view
    observer.unobserve(ui.more);
    if (!ui.more.hidden) observer.observe(ui.more);
  }

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) renderMore();
  }, { rootMargin: '1600px 0px' });

  ui.grid.addEventListener('click', (event) => {
    const link = event.target.closest('.card');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    openViewer(results[Number(link.dataset.pos)], true);
  });

  // ---------- controls ----------
  function syncControls() {
    ui.q.value = state.q;
    ui.variants.checked = state.v;
    ui.variantsRow.checked = state.v;
  }

  function update() {
    history.replaceState(null, '', hashFor(ui.viewer.open && shown ? shown.id : ''));
    apply();
  }

  let typing = 0;
  ui.q.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      state.q = ui.q.value.trim();
      if (state.view === 'ship') {    // a search from a ship's page looks through the ship index
        go('ships');
        return;
      }
      update();
      window.scrollTo({ top: 0 });
    }, 160);
  });
  // the same switch sits in the header on wide screens and above the wall on narrow ones
  for (const box of [ui.variants, ui.variantsRow]) {
    box.addEventListener('change', () => {
      state.v = box.checked;
      syncControls();
      update();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !ui.viewer.open && document.activeElement !== ui.q) {
      event.preventDefault();
      ui.q.focus();
      ui.q.select();
    }
  });

  window.addEventListener('popstate', () => {
    if (!data) return;
    const before = stateKey();
    const [view, ship] = [state.view, state.ship];
    const id = readHash();
    syncControls();
    if (stateKey() !== before) apply();
    if (state.view !== view || state.ship !== ship) {
      backToList = false;
      // back on the ship index, where it was scrolled to before a ship was opened
      window.scrollTo({ top: state.view === 'ships' && view === 'ship' ? listScroll : 0 });
    }
    if (byId.has(id)) {
      openViewer(byId.get(id), false);
    } else if (ui.viewer.open) {
      pushedHistory = false;
      ui.viewer.close();
    }
    if (hashModel) {
      stagePushed = false;         // the history moved: the entry the stage added may be gone
      openStage(...modelByName.get(hashModel), false);
    } else if (ui.stageBox.open) {
      stagePushed = false;
      stageRec = null;             // the history is where it should be already
      ui.stageBox.close();
    }
  });

  // ---------- viewer ----------
  // Where the item sits in the results: a variant counts as its group's card.
  function position(it) {
    const at = results.indexOf(it);
    if (at >= 0 || !it.grp) return at;
    return results.findIndex((r) => r.grp === it.grp);
  }

  function openViewer(it, addHistory) {
    if (!ui.viewer.open) {
      ui.viewer.showModal();
      if (addHistory) {
        history.pushState(null, '', hashFor(it.id));
        pushedHistory = true;
      }
    }
    show(it);
  }

  function setLoad(value) {
    loadState = value;
    ui.loading.textContent = value === 'missing' ? t('notUploaded')
      : value === 'loading' ? t('loadingFull', size(shown.s))
        : value === 'error' ? t('fullError') : '';
  }

  function show(it) {
    shown = it;
    history.replaceState(null, '', hashFor(it.id));
    ui.stage.classList.remove('zoomed');
    ui.stage.scrollTo(0, 0);
    ui.full.classList.remove('ready');
    ui.full.removeAttribute('src');
    ui.thumb.src = thumbUrl(it);
    ui.thumb.alt = '';
    ui.ambient.style.backgroundImage = `url("${thumbUrl(it)}")`;   // the painting's colours, blurred, fill the screen

    if (it.u === 0) {
      setLoad('missing');
      ui.open.hidden = true;
    } else {
      const url = fullUrl(it);
      setLoad('loading');
      ui.full.dataset.id = it.id;
      ui.full.onload = () => {
        if (ui.full.dataset.id !== it.id) return;
        ui.full.classList.add('ready');
        setLoad('ready');
      };
      ui.full.onerror = () => { if (ui.full.dataset.id === it.id) setLoad('error'); };
      ui.full.src = url;
      ui.open.href = url;
      ui.open.hidden = false;
    }
    const source = sourceUrl(it);
    ui.source.hidden = !source;
    if (source) ui.source.href = source;
    showInfo(it);
  }

  // the text of the info panel, again when the language changes
  function showInfo(it) {
    setLoad(loadState);
    ui.full.alt = [nameOf(it), subtitle(it)].filter(Boolean).join(' — ');
    const at = position(it);
    ui.count.textContent = at >= 0 ? `${fmt(at + 1)} / ${fmt(results.length)}` : '';
    ui.prev.disabled = at <= 0;
    ui.next.disabled = at < 0 || at >= results.length - 1;

    const ship = shipOf(it);
    ui.title.textContent = nameOf(it);
    // under the title, the ship and skin in the other language, where they differ
    const other = it.c !== 'paintings' ? [] : lang === 'zh' ? [it.n, it.k] : [ship && ship.z, ship && ship.z && it.z];
    ui.alt.textContent = [other[0] !== nameOf(it) && other[0], other[1] !== skinOf(it) && other[1]]
      .filter(Boolean).join(' · ');
    // other images show their collection and folder in the rows below instead
    ui.sub.textContent = it.c === 'paintings' ? subtitle(it) : '';

    ui.tags.replaceChildren(...(ship ? tags(it.keys) : []));
    // every painting of this ship, unless they are what the wall shows already
    ui.toShip.hidden = !fleet.has(it.n) || state.view === 'ship';
    if (!ui.toShip.hidden) {
      ui.toShip.textContent = t('shipPaintings', nameOf(it));
      ui.toShip.href = hashFor('', 'ship', it.n);
    }
    const model = it.grp && modelOf.get(it.grp);
    ui.toL2d.hidden = !model;
    if (model) ui.toL2d.href = hashFor('', state.view, state.ship, model.versions[0].m);

    ui.variantsBox.replaceChildren();
    if (it.grp && groups.get(it.grp).length > 1) {
      for (const i of groups.get(it.grp)) {
        const other = items[i];
        const button = el('button', { type: 'button', className: 'chip',
                                      textContent: other.v ? variantOf(other.v) : t('defaultVariant') });
        button.setAttribute('aria-pressed', String(other === it));
        button.addEventListener('click', () => show(other));
        ui.variantsBox.append(button);
      }
    }

    const rows = [
      [t('collection'), catLabel(it.c)],
      it.c === 'paintings' ? null : [t('folder'), it.g],
      [t('size'), it.w ? `${fmt(it.w)} × ${fmt(it.h)} px · ${size(it.s)}` : size(it.s)],
      [t('file'), it.p.split('/').pop()],
    ].filter((row) => row && row[1]);
    ui.meta.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));

    ui.caption.replaceChildren();
    if (it.x) ui.caption.append(el('p', { textContent: it.x }));
    if (it.l && it.l.length) {
      ui.caption.append(el('ul', {}, ...it.l.map((href) =>
        el('li', {}, el('a', { href, textContent: href.replace(/^https?:\/\//, ''), target: '_blank', rel: 'noopener' })))));
    }
  }

  function step(delta) {
    if (!shown) return;
    const at = position(shown);
    const next = results[at + delta];
    if (at >= 0 && next) show(next);
  }

  ui.prev.addEventListener('click', () => step(-1));
  ui.next.addEventListener('click', () => step(1));
  ui.close.addEventListener('click', () => ui.viewer.close());
  ui.viewer.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
  });
  // from the viewer to the ship's page, in place of the viewer's history entry if it has one
  ui.toShip.addEventListener('click', (event) => {
    if (!plainClick(event) || !shown) return;
    event.preventDefault();
    const name = shown.n;
    const replace = pushedHistory;
    pushedHistory = false;
    shown = null;
    ui.viewer.close();
    go('ship', name, replace);
  });
  // from the viewer to the skin's Live2D, in place of the viewer's history entry if it has one
  ui.toL2d.addEventListener('click', (event) => {
    if (!plainClick(event) || !shown) return;
    event.preventDefault();
    const rec = modelOf.get(shown.grp);
    const replace = pushedHistory;
    pushedHistory = false;
    shown = null;
    ui.viewer.close();
    openStage(rec, null, false);
    stagePushed = replace;
  });
  ui.viewer.addEventListener('close', () => {
    ui.full.removeAttribute('src');
    ui.full.dataset.id = '';
    if (!shown) return;            // left for a ship's page
    const tile = ui.grid.querySelector(`.card[data-pos="${position(shown)}"]`);
    shown = null;
    if (pushedHistory) {
      pushedHistory = false;
      history.back();
    } else {
      history.replaceState(null, '', hashFor(''));
    }
    if (tile) tile.focus();
  });
  // click the full-size image to see it at 100 %, keeping the clicked point in view
  ui.full.addEventListener('click', (event) => {
    if (!ui.full.classList.contains('ready')) return;
    if (ui.stage.classList.toggle('zoomed')) {
      const box = ui.stage.getBoundingClientRect();
      const fx = (event.clientX - box.left) / box.width;
      const fy = (event.clientY - box.top) / box.height;
      ui.stage.scrollTo(fx * ui.stage.scrollWidth - box.width / 2, fy * ui.stage.scrollHeight - box.height / 2);
    }
  });

  let touchX = null;
  ui.stage.addEventListener('touchstart', (event) => {
    touchX = event.touches.length === 1 ? event.touches[0].clientX : null;
  }, { passive: true });
  ui.stage.addEventListener('touchend', (event) => {
    if (touchX === null || ui.stage.classList.contains('zoomed')) return;
    const dx = event.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    touchX = null;
  });

  // ---------- Live2D stage ----------
  let stageRec = null;             // the Live2D skin on the stage
  let stageModel = null;           // the version of it that is loaded
  let stageApi = null;             // what live2d.js returned for it
  let stagePushed = false;         // opening the stage added a history entry
  let stageToken = 0;              // the newest load; older ones give up
  let libs = null;

  function loadLibs() {
    if (!libs) {
      const files = ['live2dcubismcore.min.js', 'pixi.min.js', 'pixi-live2d-display.min.js', 'live2d.js'];
      libs = files.reduce((chain, file) => chain.then(() => new Promise((resolve, reject) => {
        const script = el('script', { src: file + VERSION });
        script.onload = resolve;
        script.onerror = () => reject(new Error(file));
        document.head.append(script);
      })), Promise.resolve());
      libs.catch(() => { libs = null; });
    }
    return libs;
  }

  function openStage(rec, version, addHistory) {
    const model = version || rec.versions[0];
    const hash = hashFor('', state.view, state.ship, model.m);
    if (!ui.stageBox.open) {
      ui.stageBox.showModal();
      if (addHistory) {
        history.pushState(null, '', hash);
        stagePushed = true;
      } else {
        history.replaceState(null, '', hash);
      }
    } else {
      history.replaceState(null, '', hash);
    }
    const same = stageRec === rec && stageModel === model;
    stageRec = rec;
    stageModel = model;
    renderStage();                 // the list behind it may have changed
    if (!same) loadStage();
  }

  function setStageLoad(text) {
    ui.stLoading.textContent = text;
  }

  async function loadStage() {
    const token = ++stageToken;
    const model = stageModel;
    if (stageApi) {
      stageApi.close();
      stageApi = null;
    }
    ui.stMotions.replaceChildren();
    ui.stReset.disabled = true;
    ui.stUnzoom.hidden = true;
    setStageLoad(t('l2dLibs'));
    try {
      await loadLibs();
      if (token !== stageToken) return;
      setStageLoad(t('l2dLoading', 0));
      const config = model.c
        ? await fetch(`data/l2d/${encodeURIComponent(model.m)}.json${VERSION}`).then((r) => (r.ok ? r.json() : null), () => null)
        : null;
      if (token !== stageToken) return;
      const api = await window.Live2DStage.open({
        canvas: ui.stCanvas, info: data.live2d, name: model.m, hx: !!model.h, config,
        onProgress: (part) => { if (token === stageToken) setStageLoad(t('l2dLoading', Math.round(part * 100))); },
        onChange: () => { if (token === stageToken) renderMotionState(); },
      });
      if (token !== stageToken) {
        api.close();
        return;
      }
      stageApi = api;
      setStageLoad('');
      ui.stReset.disabled = false;
      renderMotions();
    } catch (error) {
      if (token !== stageToken || error.name === 'AbortError') return;
      setStageLoad(t('l2dError', error.message || String(error)));
    }
  }

  // the stage's text, again when the language changes
  function renderStage() {
    const rec = stageRec;
    ui.stTitle.textContent = modelSkin(rec);
    ui.stAlt.textContent = modelShip(rec);
    document.title = t('l2dTitle', [modelShip(rec), modelSkin(rec)].filter(Boolean).join(' · '));
    ui.stAmbient.style.backgroundImage = rec.item ? `url("${thumbUrl(rec.item)}")` : '';
    const order = stageOrder();
    const at = order.indexOf(rec);
    ui.stCount.textContent = at >= 0 ? `${fmt(at + 1)} / ${fmt(order.length)}` : '';
    for (const [button, near, label] of [[ui.stPrev, order[at - 1], 'prevModel'], [ui.stNext, order[at + 1], 'nextModel']]) {
      button.disabled = at < 0 || !near;
      button.setAttribute('aria-label', near ? `${t(label)}: ${modelSkin(near)}` : t(label));
    }
    ui.stVersions.replaceChildren(...(rec.versions.length < 2 ? [] : rec.versions.map((m) => {
      const button = el('button', { type: 'button', className: 'chip', textContent: t(m.h ? 'versionHx' : 'versionNormal') });
      button.setAttribute('aria-pressed', String(m === stageModel));
      button.addEventListener('click', () => openStage(rec, m, false));
      return button;
    })));
    ui.stPainting.hidden = !rec.item;
    if (rec.item) ui.stPainting.href = hashFor(rec.item.id);
    ui.stShip.hidden = !rec.ship;
    if (rec.ship) {
      ui.stShip.textContent = t('shipPaintings', shipName(rec.ship));
      ui.stShip.href = hashFor('', 'ship', rec.n);
    }
    if (stageApi) renderMotions();
  }

  // the Live2D skins in the order of the list behind the stage, or of the whole list
  function stageOrder() {
    return state.view === 'l2d' ? results : computeModels().list.includes(stageRec) ? computeModels().list : models;
  }

  function stageStep(delta) {
    const order = stageOrder();
    const next = order[order.indexOf(stageRec) + delta];
    if (next && order.indexOf(stageRec) >= 0) openStage(next, null, false);
  }

  const MOTIONS = ['login', 'home', 'mail', 'mission', 'mission_complete', 'complete'];
  const TOUCHES = ['touch_head', 'touch_body', 'touch_special', 'wedding'];
  function renderMotions() {
    const have = new Set(stageApi.motions);
    const mains = [...have].filter((name) => /^main_\d+$/.test(name)).sort((a, b) => a.slice(5) - b.slice(5));
    const names = [...MOTIONS.filter((name) => have.has(name)), ...mains, ...TOUCHES.filter((name) => have.has(name))];
    const labels = TEXT[lang].motionNames;
    ui.stMotions.replaceChildren(...names.map((name) => {
      const button = el('button', { type: 'button', className: 'chip',
                                    textContent: labels[name] || t('motionMain', name.slice(5)) });
      button.dataset.motion = name;
      return button;
    }));
    renderMotionState();
  }

  // the motions the skin allows in its current state; the one playing is marked
  function renderMotionState() {
    if (!stageApi) return;
    for (const button of ui.stMotions.children) {
      button.disabled = !stageApi.can(button.dataset.motion);
      button.setAttribute('aria-pressed', String(stageApi.playing === button.dataset.motion));
    }
    ui.stUnzoom.hidden = !stageApi.zoomed;
  }

  ui.stMotions.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || !stageApi) return;
    stageApi.play(button.dataset.motion);
    renderMotionState();
  });
  ui.stReset.addEventListener('click', () => {
    if (stageApi) stageApi.reset();
  });
  ui.stUnzoom.addEventListener('click', () => {
    if (stageApi) stageApi.unzoom();
    renderMotionState();
  });
  for (const type of ['wheel', 'pointerup']) {
    ui.stCanvas.addEventListener(type, () => requestAnimationFrame(renderMotionState), { passive: true });
  }
  ui.stPrev.addEventListener('click', () => stageStep(-1));
  ui.stNext.addEventListener('click', () => stageStep(1));
  ui.stClose.addEventListener('click', () => ui.stageBox.close());
  ui.stageBox.addEventListener('keydown', (event) => {
    if (event.target.closest('button, a')) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); stageStep(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); stageStep(1); }
  });
  // to the painting or the ship's page, in place of the stage's history entry if it has one
  function leaveStage() {
    const replace = stagePushed;
    stagePushed = false;
    stageRec = null;
    ui.stageBox.close();
    return replace;
  }
  ui.stPainting.addEventListener('click', (event) => {
    if (!plainClick(event) || !stageRec || !stageRec.item) return;
    event.preventDefault();
    const item = stageRec.item;
    const replace = leaveStage();
    openViewer(item, false);
    pushedHistory = replace;
  });
  ui.stShip.addEventListener('click', (event) => {
    if (!plainClick(event) || !stageRec || !stageRec.ship) return;
    event.preventDefault();
    const name = stageRec.n;
    go('ship', name, leaveStage());
  });
  ui.stageBox.addEventListener('close', () => {
    stageToken++;
    if (stageApi) stageApi.close();
    else if (window.Live2DStage) window.Live2DStage.cancel();
    stageApi = null;
    const rec = stageRec;
    stageRec = null;
    stageModel = null;
    document.title = state.view === 'ship' ? t('shipTitle', shipName(fleet.get(state.ship))) : t('title');
    if (!rec) return;              // left for another page, or the history moved already
    if (stagePushed) {
      stagePushed = false;
      history.back();
    } else {
      history.replaceState(null, '', hashFor(''));
    }
    const card = ui.ships.querySelector(`[data-model="${CSS.escape(rec.versions[0].m)}"]`);
    if (card) card.focus();
  });
})();
