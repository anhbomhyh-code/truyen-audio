// Truyện Audio bản web: nhập file zip do app trên PC đóng gói, lưu ngay trong trình duyệt
// (IndexedDB) để nghe không cần mạng, nhớ chỗ đang nghe và lịch sử nghe.
import { readZip } from './zip.js';

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ARROW = 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z';
const ICONS = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>',
  prev: '<path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/>',
  next: '<path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/>',
  back10: `<path d="${ARROW}"/><text x="12" y="16.6" text-anchor="middle">10</text>`,
  fwd30: `<path transform="matrix(-1 0 0 1 24 0)" d="${ARROW}"/><text x="12" y="16.6" text-anchor="middle">30</text>`,
  back: '<path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/>',
  history:
    '<path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/>',
  list: '<path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/>',
  add: '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>',
  del: '<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>',
  check: '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>',
  eq: '<path d="M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const SPEEDS = [0.8, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
const SLEEP_MINUTES = [10, 15, 30, 45, 60];

function formatDuration(seconds) {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const two = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** "3 giờ 12 phút" / "45 phút". */
function formatLong(seconds) {
  let m = Math.round(seconds / 60);
  if (m === 0 && seconds > 0) m = 1;
  if (m < 60) return `${m} phút`;
  return m % 60 === 0 ? `${m / 60} giờ` : `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}

const speedLabel = (v) => `${Math.round(v * 100) % 10 === 0 ? v.toFixed(1) : v.toFixed(2)}×`;

function dayLabel(at, now) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86400000);
  if (days <= 0) return 'Hôm nay';
  if (days === 1) return 'Hôm qua';
  return `${at.getDate()}/${at.getMonth() + 1}/${at.getFullYear()}`;
}

// ---------- Lưu trữ ----------
// IndexedDB: 'books' (mã truyện -> thông tin + ảnh bìa), 'files' ("mã truyện/001.mp3" -> Blob).
// localStorage: chỗ đang nghe, lịch sử, tốc độ (nhỏ, ghi được ngay cả lúc trang sắp đóng).

let dbPromise;
function openDb() {
  return (dbPromise ??= new Promise((ok, err) => {
    const r = indexedDB.open('truyen-audio', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('books');
      r.result.createObjectStore('files');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error);
  }));
}

async function read(store, fn) {
  const os = (await openDb()).transaction(store).objectStore(store);
  return new Promise((ok, err) => {
    const r = fn(os);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error);
  });
}

async function write(store, fn) {
  const t = (await openDb()).transaction(store, 'readwrite');
  return new Promise((ok, err) => {
    fn(t.objectStore(store));
    t.oncomplete = () => ok();
    t.onerror = t.onabort = () => err(t.error ?? new Error('abort'));
  });
}

const STATE_KEY = 'truyen-audio-state';
const state = { speed: 1, books: {} };
try {
  Object.assign(state, JSON.parse(localStorage.getItem(STATE_KEY)) ?? {});
} catch {
  // trạng thái hỏng: bắt đầu lại từ đầu
}
if (!state.books || typeof state.books !== 'object') state.books = {};
if (!SPEEDS.includes(state.speed)) state.speed = 1;

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // hết chỗ: lần ghi sau sẽ thử lại
  }
}

// ---------- Thư viện ----------

let books = [];

function makeBook(rec, have) {
  const s = state.books[rec.id] ?? {};
  const chapters = rec.chapters.map((c) => ({
    n: c.n,
    title: c.title ?? `Chương ${c.n}`,
    file: c.file,
    duration: typeof c.duration === 'number' ? c.duration : null,
    ready: have.has(`${rec.id}/${c.file}`),
  }));
  const b = {
    id: rec.id,
    title: rec.title ?? 'Truyện',
    author: rec.author ?? '',
    voice: rec.voice ?? '',
    chapters,
    ready: chapters.filter((c) => c.ready),
    coverUrl: rec.cover ? URL.createObjectURL(rec.cover) : null,
    chapter: s.chapter ?? 1,
    position: s.position ?? 0,
    lastPlayed: s.lastPlayed ?? null,
    listens: { ...(s.listens ?? {}) },
  };
  if (b.ready.length && !b.ready.some((c) => c.n === b.chapter)) {
    b.chapter = b.ready[0].n;
    b.position = 0;
  }
  return b;
}

const totalSeconds = (b) => b.ready.reduce((s, c) => s + (c.duration ?? 0), 0);
const listenedSeconds = (b) => b.ready.reduce((s, c) => s + (c.n < b.chapter ? (c.duration ?? 0) : 0), b.position);
const resumeAt = (b, n) => b.listens[n]?.p ?? 0;

/** Phần đã nghe của chương c, từ 0 đến 1. */
function fraction(b, c) {
  const l = b.listens[c.n];
  if (!l) return 0;
  if (l.d) return 1;
  return c.duration > 0 ? Math.min(1, Math.max(0, l.p / c.duration)) : 0;
}

async function loadBooks() {
  const [recs, keys] = await Promise.all([read('books', (o) => o.getAll()), read('files', (o) => o.getAllKeys())]);
  const have = new Set(keys);
  for (const b of books) if (b.coverUrl) URL.revokeObjectURL(b.coverUrl);
  books = recs.map((r) => makeBook(r, have));
  books.sort((a, b) => {
    if (a.lastPlayed && b.lastPlayed) return b.lastPlayed.localeCompare(a.lastPlayed);
    if (a.lastPlayed) return -1;
    if (b.lastPlayed) return 1;
    return a.title.toLowerCase().localeCompare(b.title.toLowerCase(), 'vi');
  });
  loaded = true;
  relink();
  render();
}

const fail = (message) => new Error(message);

/**
 * Nhập file zip do app trên PC đóng gói (book.json + cover.jpg + các file MP3).
 * Trùng mã truyện thì gộp vào truyện đã có. Trả về tên truyện.
 */
async function importZip(file, onProgress) {
  let entries;
  try {
    entries = await readZip(file);
  } catch (e) {
    if (e.message === 'zip64') throw fail('File zip lớn hơn 4 GB, app chưa đọc được.');
    const mb = (file.size / 1e6).toFixed(1);
    // Lỗi của readZip: nội dung không phải zip. Lỗi khác: trình duyệt không đọc được file (hay gặp khi chọn thẳng từ Drive).
    throw fail(['not a zip', 'bad zip'].includes(e.message)
      ? `File này không phải file zip đọc được (máy này thấy file nặng ${mb} MB). Có thể file chưa tải xong về máy.`
      : `Máy này không đọc được file (${e.name}). Lưu file vào máy trước rồi chọn lại.`);
  }
  // Chỉ lấy tên file, bỏ thư mục bên trong zip.
  const byName = new Map(entries.map((e) => [e.name.split('/').pop(), e]));
  const meta = byName.get('book.json');
  if (!meta) throw fail('File zip này không phải truyện của app (thiếu book.json).');
  let j;
  try {
    j = JSON.parse(await (await meta.blob()).text());
  } catch {
    throw fail('book.json trong file zip bị hỏng.');
  }
  if (typeof j?.id !== 'string' || !/^[0-9a-zA-Z_-]{4,40}$/.test(j.id)) throw fail('book.json thiếu mã truyện.');
  const mp3 = /^\d{1,5}\.mp3$/;
  const chapters = (Array.isArray(j.chapters) ? j.chapters : []).filter(
    (c) => Number.isInteger(c?.n) && typeof c.file === 'string' && mp3.test(c.file),
  );
  if (!chapters.length) throw fail('book.json không có chương nào.');

  // Chép từng file ra bộ nhớ rồi mới lưu, phòng khi trình duyệt (Safari trên iPhone) không lưu được mẩu cắt thẳng từ file đang chọn.
  const copy = async (entry, type) => new Blob([await (await entry.blob()).arrayBuffer()], { type });
  let done = 0;
  try {
    const audio = [...byName].filter(([name]) => mp3.test(name));
    for (const [name, entry] of audio) {
      const blob = await copy(entry, 'audio/mpeg');
      await write('files', (o) => o.put(blob, `${j.id}/${name}`));
      onProgress?.(++done, audio.length);
    }
    const old = await read('books', (o) => o.get(j.id));
    const oldDuration = new Map((old?.chapters ?? []).map((c) => [c.n, c.duration]));
    const cover = byName.has('cover.jpg') ? await copy(byName.get('cover.jpg'), 'image/jpeg') : (old?.cover ?? null);
    const rec = {
      id: j.id,
      title: j.title,
      author: j.author,
      voice: j.voice,
      cover,
      // Gói cũ hơn nhập sau không làm mất thời lượng đã biết.
      chapters: chapters.map((c) => ({ n: c.n, title: c.title, file: c.file, duration: c.duration ?? oldDuration.get(c.n) ?? null })),
    };
    await write('books', (o) => o.put(rec, j.id));
  } catch (e) {
    if (e?.name === 'QuotaExceededError') throw fail('Máy không còn đủ chỗ trống để lưu truyện này.');
    throw fail(`Không lưu được truyện vào máy (${e?.name ?? 'lỗi'}, đã lưu ${done} file tiếng). Thử lại, hoặc đóng gói lại file zip trên máy tính.`);
  }
  navigator.storage?.persist?.().catch(() => {});
  return j.title ?? 'Truyện';
}

async function deleteBook(b) {
  if (P.book?.id === b.id) closePlayer();
  await write('files', (o) => o.delete(IDBKeyRange.bound(`${b.id}/`, `${b.id}/\uffff`)));
  await write('books', (o) => o.delete(b.id));
  delete state.books[b.id];
  saveState();
  await loadBooks();
}

// ---------- Trình phát ----------

const audio = new Audio();
audio.preload = 'auto';

/** Trạng thái phát: truyện đang mở, các chương có audio của nó, đang ở chương thứ mấy trong danh sách. */
const P = {
  book: null,
  list: [],
  index: 0,
  url: null,
  next: null, // { key, url } của chương kế, nạp sẵn để hết chương là phát tiếp ngay (kể cả khi đang khoá màn hình)
  seekTo: null, // chỗ sẽ nhảy tới khi file vừa mở nạp xong
  saved: '',
  lastSave: 0,
  sleepAt: null,
  sleepEnd: false,
  dragging: false,
};

const chapter = () => P.list[P.index];
const position = () => P.seekTo ?? audio.currentTime;
const duration = () =>
  Number.isFinite(audio.duration) && audio.duration > 0 && P.seekTo == null ? audio.duration : (chapter()?.duration ?? 0);

function mark(b, n, p, done = false) {
  b.listens[n] = { p: done ? 0 : p, d: done, t: new Date().toISOString() };
}

/** Ghi chỗ đang nghe của truyện; done khi vừa nghe hết chương đang nghe. */
function saveProgress(b, done = false) {
  b.lastPlayed = new Date().toISOString();
  // Chương đã nghe hết mà chưa nghe lại (vị trí 0) thì vẫn tính là đã nghe hết.
  if (done || !(b.listens[b.chapter]?.d && b.position === 0)) mark(b, b.chapter, b.position, done);
  state.books[b.id] = { chapter: b.chapter, position: b.position, lastPlayed: b.lastPlayed, listens: b.listens };
  P.saved = `${b.id}:${b.chapter}:${b.position}`;
  P.lastSave = Date.now();
  saveState();
}

/** Ghi ngay chỗ đang nghe (lúc đổi truyện, lúc trang bị ẩn hoặc đóng). */
function persist() {
  const b = P.book;
  if (b && P.saved !== `${b.id}:${b.chapter}:${b.position}`) saveProgress(b);
}

function dropNext() {
  if (P.next) URL.revokeObjectURL(P.next.url);
  P.next = null;
}

function prepareNext() {
  const b = P.book, ch = P.list[P.index + 1];
  if (!b || !ch) return;
  const key = `${b.id}/${ch.file}`;
  read('files', (o) => o.get(key)).then((blob) => {
    if (blob && P.book === b && P.list[P.index + 1] === ch && !P.next) P.next = { key, url: URL.createObjectURL(blob) };
  });
}

/** Mở chương thứ i trong danh sách ở giây start. */
function load(i, start, autoplay) {
  const b = P.book, ch = P.list[i], key = `${b.id}/${ch.file}`;
  P.index = i;
  P.seekTo = start;
  b.chapter = ch.n;
  b.position = start;
  P.saved = `${b.id}:${b.chapter}:${b.position}`;
  P.lastSave = 0;
  const begin = (url) => {
    if (P.book !== b || chapter() !== ch) {
      if (url) URL.revokeObjectURL(url); // người dùng đã chuyển sang chỗ khác trong lúc chờ
      return;
    }
    if (!url) {
      toast('Không mở được file audio của chương này.');
      return;
    }
    if (P.url) URL.revokeObjectURL(P.url);
    P.url = url;
    audio.src = url;
    audio.defaultPlaybackRate = audio.playbackRate = state.speed;
    if (autoplay) audio.play().catch(() => {});
    setMeta();
    prepareNext();
  };
  if (P.next?.key === key) {
    const url = P.next.url;
    P.next = null;
    begin(url);
  } else {
    dropNext();
    read('files', (o) => o.get(key)).then((blob) => begin(blob ? URL.createObjectURL(blob) : null));
  }
  render();
}

/** Mở truyện; n để nhảy tới một chương, bỏ trống thì nghe tiếp chỗ cũ. */
function openBook(b, n) {
  if (!b.ready.length) return;
  persist();
  let i = b.ready.findIndex((c) => c.n === (n ?? b.chapter));
  if (i < 0) i = 0;
  // Chương đang nghe dở thì nghe tiếp đúng chỗ; chương khác thì theo lịch sử của chương đó.
  const start = b.ready[i].n === b.chapter ? b.position : resumeAt(b, b.ready[i].n);
  P.book = b;
  P.list = b.ready;
  load(i, start, true);
}

/** Người dùng chuyển sang chương thứ i: ghi lại chỗ dở của chương đang nghe rồi mới chuyển. */
function jump(i, start, autoplay = !audio.paused) {
  const b = P.book, old = chapter();
  // Chương đã nghe hết mà chưa nghe lại (đang ở đầu, hoặc vừa phát xong chương cuối) thì giữ "đã nghe hết".
  if (i !== P.index && !(b.listens[old.n]?.d && (position() === 0 || audio.ended))) mark(b, old.n, position());
  load(i, start, autoplay);
  saveProgress(b);
}

function seek(t) {
  if (!P.book) return;
  t = Math.max(0, Math.min(t, duration() || t));
  if (P.seekTo != null) P.seekTo = t;
  else audio.currentTime = t;
  P.book.position = t;
  renderTick();
}

const actions = {
  toggle: () => (audio.paused ? audio.play().catch(() => {}) : audio.pause()),
  back10: () => seek(position() - 10),
  fwd30: () => seek(position() + 30),
  next: () => P.index + 1 < P.list.length && jump(P.index + 1, 0),
  // Đang nghe quá 5 giây thì về đầu chương, không thì lùi một chương.
  prev: () => (position() > 5 || P.index === 0 ? seek(0) : jump(P.index - 1, 0)),
};

function goToChapter(n) {
  const i = P.list.findIndex((c) => c.n === n);
  // Chương khác đang nghe dở thì nghe tiếp chỗ dở; bấm vào chính chương đang nghe là nghe lại từ đầu.
  if (i >= 0) jump(i, i === P.index ? 0 : resumeAt(P.book, n), true);
}

function setSpeed(v) {
  state.speed = v;
  saveState();
  audio.defaultPlaybackRate = audio.playbackRate = v;
  renderTick();
}

function closePlayer() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  dropNext();
  if (P.url) URL.revokeObjectURL(P.url);
  Object.assign(P, { book: null, list: [], index: 0, url: null, seekTo: null, sleepAt: null, sleepEnd: false });
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
}

/** Thư viện vừa nạp lại (nhập thêm chương, xoá truyện): trỏ sang bản ghi mới của truyện đang nghe. */
function relink() {
  const old = P.book;
  if (!old) return;
  const fresh = books.find((x) => x.id === old.id);
  const i = fresh ? fresh.ready.findIndex((c) => c.n === old.chapter) : -1;
  if (i < 0) return closePlayer();
  Object.assign(fresh, { chapter: old.chapter, position: old.position, lastPlayed: old.lastPlayed, listens: old.listens });
  P.book = fresh;
  P.list = fresh.ready;
  P.index = i;
  dropNext();
  prepareNext();
  setMeta();
}

audio.addEventListener('loadedmetadata', () => {
  if (P.seekTo > 0) audio.currentTime = Math.min(P.seekTo, audio.duration || P.seekTo);
  P.seekTo = null;
  audio.playbackRate = state.speed;
  positionState();
  renderTick();
});

audio.addEventListener('timeupdate', () => {
  const b = P.book;
  if (!b || P.seekTo != null) return;
  b.position = audio.currentTime;
  if (P.sleepAt && Date.now() >= P.sleepAt) {
    P.sleepAt = null;
    audio.pause();
  }
  if (!audio.paused && Date.now() - P.lastSave >= 5000) saveProgress(b);
  renderTick();
});

audio.addEventListener('play', () => {
  if (P.sleepAt && Date.now() >= P.sleepAt) P.sleepAt = null; // giờ hẹn đã qua trong lúc đang dừng
  positionState();
  render();
});
audio.addEventListener('pause', () => {
  if (P.book && P.seekTo == null) {
    P.book.position = audio.currentTime;
    persist();
  }
  positionState();
  render();
});
audio.addEventListener('seeked', positionState);
audio.addEventListener('ratechange', positionState);
audio.addEventListener('error', () => P.book && toast('Không phát được chương này.'));

audio.addEventListener('ended', () => {
  const b = P.book;
  if (!b) return;
  mark(b, chapter().n, 0, true);
  const stop = P.sleepEnd;
  P.sleepEnd = false;
  if (P.index + 1 < P.list.length) {
    load(P.index + 1, 0, !stop); // hẹn tắt khi hết chương: dừng ở đầu chương kế
    saveProgress(b);
  } else {
    b.position = 0;
    saveProgress(b, true);
    render();
  }
});

document.addEventListener('visibilitychange', () => document.hidden && persist());
window.addEventListener('pagehide', persist);

// Nút trên màn hình khoá / tai nghe.
function setMeta() {
  if (!('mediaSession' in navigator) || !P.book) return;
  const b = P.book;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: chapter().title,
    artist: b.author || 'Truyện Audio',
    album: b.title,
    artwork: b.coverUrl
      ? [{ src: b.coverUrl, type: 'image/jpeg' }]
      : [{ src: new URL('icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }],
  });
}

function positionState() {
  try {
    const d = audio.duration;
    if (Number.isFinite(d) && d > 0) {
      navigator.mediaSession?.setPositionState({ duration: d, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, d) });
    }
  } catch {
    // trình duyệt không hỗ trợ: bỏ qua
  }
}

if ('mediaSession' in navigator) {
  const handlers = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    seekbackward: (e) => seek(position() - (e.seekOffset || 10)),
    seekforward: (e) => seek(position() + (e.seekOffset || 30)),
    seekto: (e) => seek(e.seekTime),
  };
  for (const [name, fn] of Object.entries(handlers)) {
    try {
      navigator.mediaSession.setActionHandler(name, fn);
    } catch {
      // nút này trình duyệt không hỗ trợ
    }
  }
}

// ---------- Giao diện ----------

let view = 'lib';
let loaded = false;

function go(v) {
  history.pushState({ app: true }, '', `#${v}`);
  route();
}

/** Màn này do app mở thì lùi lại một bước; mở thẳng bằng đường dẫn thì về thư viện. */
function back() {
  if (history.state?.app) history.back();
  else location.replace('#');
}

function route() {
  view = { '#player': 'player', '#history': 'history' }[location.hash] ?? 'lib';
  if (view === 'player' && !P.book) {
    view = 'lib';
    history.replaceState(null, '', location.pathname + location.search);
  }
  render();
}

const coverHtml = (b) =>
  b.coverUrl ? `<img class="cover" src="${b.coverUrl}" alt="">` : `<span class="cover">${esc(b.title.trim()[0] ?? '?')}</span>`;

const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function renderLib() {
  const hint =
    isIos && !installed
      ? `<div class="hint">Trước khi thêm truyện, hãy đưa app ra màn hình chính: bấm nút <b>Chia sẻ</b> của Safari, chọn
         <b>Thêm vào MH chính</b>, rồi mở Truyện Audio từ biểu tượng mới. Truyện thêm ở đây (trong Safari) không sang được
         bên đó, và Safari có thể tự xoá nếu lâu không mở.</div>`
      : '';
  if (!loaded) return;
  if (!books.length) {
    $('v-lib').innerHTML = `${hint}<div class="empty"><h2>Chưa có truyện nào</h2>
      Trên máy tính, mở Truyện Audio, tạo audio rồi bấm “Đóng gói cho điện thoại”.
      Tải file zip về máy này (ví dụ qua Google Drive), rồi bấm “Thêm truyện”.
      <p>Muốn nghe thử trước? Có sẵn một truyện mẫu 5 chương ngắn (0,6 MB).</p>
      <button class="btn fill" data-act="sample">Tải truyện thử</button></div>`;
    return;
  }
  $('v-lib').innerHTML = hint + books.map(cardHtml).join('');
}

function cardHtml(b) {
  const ready = b.ready.length, all = b.chapters.length, total = totalSeconds(b);
  const info =
    ready === 0
      ? 'Chưa có chương nào có audio'
      : [ready === all ? `${all} chương` : `Có audio ${ready}/${all} chương`, ...(total > 0 ? [formatLong(total)] : [])].join(' · ');
  let progress = '';
  if (b.lastPlayed && ready > 0) {
    const now = b.chapters.find((c) => c.n === b.chapter) ?? b.chapters[0];
    const at = now.duration == null ? formatDuration(b.position) : `${formatDuration(b.position)} / ${formatDuration(now.duration)}`;
    const part = total > 0 ? Math.min(1, listenedSeconds(b) / total) : 0;
    progress = `<div class="bar"><i style="width:${(part * 100).toFixed(1)}%"></i></div>
      <div class="now">Đang nghe: ${esc(now.title)} · ${at}</div>`;
  }
  const open = ready > 0 ? `data-act="open" data-id="${b.id}" role="button" tabindex="0"` : '';
  return `<div class="card${ready ? '' : ' off'}" ${open}>
    ${coverHtml(b)}
    <div class="body">
      <div class="t">${esc(b.title)}</div>
      ${b.author ? `<div class="s">${esc(b.author)}</div>` : ''}
      <div class="s">${info}</div>
      ${progress}
    </div>
    <button class="icon" data-act="del" data-id="${b.id}" aria-label="Xoá truyện ${esc(b.title)}">${icon('del')}</button>
  </div>`;
}

function historyEntries() {
  const out = [];
  for (const b of books) for (const c of b.ready) if (b.listens[c.n]) out.push({ b, c, l: b.listens[c.n] });
  return out.sort((x, y) => y.l.t.localeCompare(x.l.t));
}

function renderHistory() {
  const entries = historyEntries();
  if (!entries.length) {
    $('v-history').innerHTML =
      '<div class="empty">Chưa nghe chương nào.<br>Các chương bạn nghe sẽ hiện ở đây để nghe tiếp chỗ dở.</div>';
    return;
  }
  const now = new Date();
  let day = '', html = '';
  for (const { b, c, l } of entries) {
    const at = new Date(l.t), label = dayLabel(at, now);
    if (label !== day) html += `<div class="day">${(day = label)}</div>`;
    const status = l.d
      ? 'Đã nghe hết'
      : c.duration == null
        ? `Đã nghe ${formatDuration(l.p)}`
        : `Đã nghe ${formatDuration(l.p)} / ${formatDuration(c.duration)}`;
    const end = l.d ? icon('check') : `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
    html += `<button class="row" data-act="resume" data-id="${b.id}" data-n="${c.n}">
      ${coverHtml(b)}
      <span class="body"><div class="t">${esc(c.title)}</div><div class="s">${esc(b.title)}</div><div class="s">${status}</div></span>
      <span class="end">${end}</span>
    </button>`;
  }
  $('v-history').innerHTML = html;
}

function sleepLabel() {
  if (P.sleepEnd) return 'Tắt khi hết chương';
  if (!P.sleepAt) return 'Hẹn giờ tắt';
  return `Tắt sau ${Math.max(1, Math.ceil((P.sleepAt - Date.now()) / 60000))} phút`;
}

/** Phần thay đổi theo từng giây: thanh tua, thời gian, nút phát. */
function renderTick() {
  if (!P.book) return;
  const pos = position(), total = duration();
  const toggle = icon(audio.paused ? 'play' : 'pause'), label = audio.paused ? 'Phát' : 'Tạm dừng';
  for (const id of ['p-toggle', 'mini-toggle']) {
    if ($(id).dataset.state !== label) {
      $(id).dataset.state = label;
      $(id).innerHTML = toggle;
      $(id).setAttribute('aria-label', label);
    }
  }
  if (!P.dragging) {
    $('seek').value = total > 0 ? Math.round((pos / total) * 1000) : 0;
    $('p-pos').textContent = formatDuration(pos);
    $('p-left').textContent = total > 0 ? `-${formatDuration(Math.max(0, total - pos))}` : '';
  }
  $('p-speed').textContent = `Tốc độ ${speedLabel(state.speed)}`;
  $('p-sleep').textContent = sleepLabel();
  $('mini-line').style.width = total > 0 ? `${Math.min(100, (pos / total) * 100)}%` : '0';
}

function renderPlayer() {
  const b = P.book, ch = chapter();
  $('p-art').innerHTML = coverHtml(b);
  $('p-chapter').textContent = ch.title;
  $('p-sub').textContent = `Chương ${ch.n}/${b.chapters.length}${b.voice ? ` · giọng ${b.voice}` : ''}`;
  document.querySelector('[data-act=next]').disabled = P.index + 1 >= P.list.length;
}

function render() {
  for (const v of ['lib', 'player', 'history']) $(`v-${v}`).hidden = v !== view;
  $('back').hidden = view === 'lib';
  $('btn-history').hidden = view !== 'lib';
  $('btn-chapters').hidden = view !== 'player';
  $('add').hidden = view !== 'lib';
  $('title').textContent = view === 'player' ? P.book.title : view === 'history' ? 'Lịch sử nghe' : 'Truyện Audio';
  if (view === 'lib') renderLib();
  if (view === 'history') renderHistory();
  if (view === 'player') renderPlayer();
  const mini = P.book && view !== 'player';
  $('mini').hidden = !mini;
  document.body.classList.toggle('has-mini', Boolean(mini));
  if (P.book) {
    $('mini-art').innerHTML = coverHtml(P.book);
    $('mini-title').textContent = chapter().title;
    $('mini-book').textContent = P.book.title;
    renderTick();
  }
}

let toastTimer;
/** Hiện một dòng thông báo; ms = 0 thì giữ tới thông báo kế. */
function toast(message, ms = 4000) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  if (ms) toastTimer = setTimeout(() => ($('toast').hidden = true), ms);
}

function sheet(html) {
  $('sheet-body').innerHTML = html;
  if (!$('sheet').open) $('sheet').showModal();
}

function chaptersSheet() {
  const b = P.book;
  const rows = b.chapters.map((c) => {
    const current = c.n === b.chapter, part = fraction(b, c);
    const length = c.duration == null ? '' : formatDuration(c.duration);
    const sub = !c.ready ? 'chưa có audio' : part >= 1 ? `${length} · đã nghe hết` : length;
    const bar = c.ready && part > 0 && part < 1 ? `<div class="bar"><i style="width:${(part * 100).toFixed(1)}%"></i></div>` : '';
    return `<button class="row${current ? ' cur' : ''}" data-act="chapter" data-n="${c.n}" ${c.ready ? '' : 'disabled'}>
      <span class="num">${current ? icon('eq') : c.n}</span>
      <span class="body"><div class="t">${esc(c.title)}</div><div class="s">${sub}</div>${bar}</span>
    </button>`;
  });
  sheet(`<h3>${esc(b.title)}</h3>${rows.join('')}`);
  $('sheet-body').querySelector('.cur')?.scrollIntoView({ block: 'center' });
}

const pickRow = (act, value, label, on) =>
  `<button class="row" data-act="${act}" data-v="${value}"><span class="num">${on ? icon('check') : ''}</span>${label}</button>`;

const ui = {
  ...actions,
  back,
  history: () => go('history'),
  player: () => go('player'),
  chapters: chaptersSheet,
  open(el) {
    const b = books.find((x) => x.id === el.dataset.id);
    if (!b) return;
    if (P.book?.id !== b.id) openBook(b);
    go('player');
  },
  resume(el) {
    const b = books.find((x) => x.id === el.dataset.id), n = Number(el.dataset.n);
    if (!b) return;
    if (P.book?.id === b.id && chapter().n === n) audio.play().catch(() => {});
    else openBook(b, n);
    go('player');
  },
  chapter(el) {
    $('sheet').close();
    goToChapter(Number(el.dataset.n));
  },
  speed: () =>
    sheet(
      `<h3>Tốc độ đọc</h3>${SPEEDS.map((v) => pickRow('set-speed', v, v === 1 ? '1.0× (bình thường)' : speedLabel(v), v === state.speed)).join('')}`,
    ),
  'set-speed'(el) {
    $('sheet').close();
    setSpeed(Number(el.dataset.v));
  },
  sleep: () =>
    sheet(
      `<h3>Hẹn giờ tắt</h3>${SLEEP_MINUTES.map((m) => pickRow('set-sleep', m, `Sau ${m} phút`, false)).join('')}
       ${pickRow('set-sleep', 'end', 'Khi hết chương này', P.sleepEnd)}
       ${P.sleepAt || P.sleepEnd ? pickRow('set-sleep', 'off', 'Không hẹn giờ', false) : ''}`,
    ),
  'set-sleep'(el) {
    $('sheet').close();
    const v = el.dataset.v;
    P.sleepEnd = v === 'end';
    P.sleepAt = Number(v) ? Date.now() + Number(v) * 60000 : null;
    renderTick();
  },
  del(el) {
    const b = books.find((x) => x.id === el.dataset.id);
    if (!b) return;
    sheet(`<h3>Xoá truyện?</h3>
      <p>Xoá “${esc(b.title)}” và toàn bộ file audio của truyện khỏi máy này. Không lấy lại được.</p>
      <div class="actions"><button class="btn" data-act="close">Huỷ</button>
      <button class="btn fill" data-act="del-yes" data-id="${b.id}">Xoá</button></div>`);
  },
  async 'del-yes'(el) {
    $('sheet').close();
    const b = books.find((x) => x.id === el.dataset.id);
    if (b) await deleteBook(b);
  },
  close: () => $('sheet').close(),
  async sample() {
    toast('Đang tải truyện thử…', 0);
    let blob;
    try {
      const r = await fetch('truyen-thu.zip');
      if (!r.ok) throw new Error(r.status);
      blob = await r.blob();
    } catch {
      return toast('Không tải được truyện thử. Kiểm tra mạng rồi thử lại.', 8000);
    }
    await addZips([new File([blob], 'truyen-thu.zip')]);
  },
};

document.addEventListener('click', (e) => {
  if (e.target === $('sheet')) return $('sheet').close(); // bấm ra ngoài bảng chọn
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled) ui[el.dataset.act]?.(el);
});

document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role=button]')) {
    e.preventDefault();
    e.target.click();
  }
});

$('seek').addEventListener('input', () => {
  P.dragging = true;
  const t = (Number($('seek').value) / 1000) * duration();
  $('p-pos').textContent = formatDuration(t);
  $('p-left').textContent = `-${formatDuration(Math.max(0, duration() - t))}`;
});
$('seek').addEventListener('change', () => {
  P.dragging = false;
  seek((Number($('seek').value) / 1000) * duration());
});

async function addZips(files) {
  for (const file of files) {
    toast('Đang thêm truyện…', 0);
    try {
      const title = await importZip(file, (i, n) => toast(`Đang thêm truyện… ${i}/${n} chương`, 0));
      await loadBooks();
      toast(`Đã thêm “${title}”.`);
    } catch (err) {
      toast(`Không thêm được truyện: ${err.message}`, 8000);
    }
  }
}

$('pick').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  addZips(files);
});

for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
loadBooks().catch(() => toast('Trình duyệt này không cho lưu truyện (thử tắt chế độ duyệt riêng tư).', 0));
