"use strict";
const $ = (id) => document.getElementById(id);
const scroller = $("scroller");

/* ---------- tema: scuro palco predefinito ---------- */
const savedTheme = localStorage.getItem("canzoniere-theme");
document.documentElement.dataset.theme = savedTheme || "dark";
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("canzoniere-theme", t);
  for (const b of $("themeSeg").querySelectorAll("button"))
    b.classList.toggle("active", b.dataset.themeVal === t);
}
for (const b of $("themeSeg").querySelectorAll("button"))
  b.addEventListener("click", () => setTheme(b.dataset.themeVal));
setTheme(document.documentElement.dataset.theme);

/* ---------- accordi: trasposizione e notazione ---------- */
const IT_ROOTS = ["Do","Do#","Re","Re#","Mi","Fa","Fa#","Sol","Sol#","La","La#","Si"];
const EN_ROOTS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const IT_FLAT = ["Do","Reb","Re","Mib","Mi","Fa","Solb","Sol","Lab","La","Sib","Si"];
const EN_FLAT = ["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];
const IT_INDEX = { "Do":0,"Re":2,"Mi":4,"Fa":5,"Sol":7,"La":9,"Si":11 };
const EN_INDEX = { "C":0,"D":2,"E":4,"F":5,"G":7,"A":9,"B":11 };
function parseChord(token) {
  if (!token) return null;
  const slash = token.split("/");
  if (slash.length > 2) return null;
  const main = parseRoot(slash[0]);
  if (!main) return null;
  let bass = null;
  if (slash.length === 2) {
    bass = parseRoot(slash[1]);
    if (!bass || bass.suffix) return null;
  }
  return { semi: main.semi, suffix: main.suffix, italian: main.italian, acc: main.acc,
           bassSemi: bass ? bass.semi : null, bassAcc: bass ? bass.acc : "" };
}
function parseRoot(part) {
  let m = part.match(/^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?(.*)$/);
  if (m) {
    let semi = IT_INDEX[m[1]];
    if (m[2] === "#") semi += 1;
    if (m[2] === "b") semi -= 1;
    const suffix = m[3] || "";
    if (!validSuffix(suffix)) return null;
    return { semi: ((semi % 12) + 12) % 12, suffix, italian: true, acc: m[2] || "" };
  }
  m = part.match(/^([A-G])(#|b)?(.*)$/);
  if (m) {
    let semi = EN_INDEX[m[1]];
    if (m[2] === "#") semi += 1;
    if (m[2] === "b") semi -= 1;
    const suffix = m[3] || "";
    if (!validSuffix(suffix)) return null;
    return { semi: ((semi % 12) + 12) % 12, suffix, italian: false, acc: m[2] || "" };
  }
  return null;
}
function validSuffix(s) {
  return /^(m|maj|min|dim|aug|sus|add|dd)?\d{0,2}(\/\d)?(sus\d|add\d{1,2})?\+?$/.test(s)
      || /^(7\+|maj7|m7\+|m7|m9|9|11|13|6|69|5|4|2|-|-7|ø7?|°7?)$/.test(s)
      || s === "" || s === "m" || s === "7" || s === "7/4" || s === "sus4" || s === "sus2";
}
function renderChord(token, shift, notation) {
  const p = parseChord(token);
  if (!p) return token;
  /* grafia vera: Mib resta Mib (non Re#), Sib/Lab/Reb idem;
     trasponendo si resta in bemolle se l'originale e' bemolle o si scende */
  if (shift === 0 && notation === "orig") return token;
  const italian = notation === "it" ? true : notation === "en" ? false : p.italian;
  const roots = italian ? ((p.acc === "b" || shift < 0) ? IT_FLAT : IT_ROOTS)
                        : ((p.acc === "b" || shift < 0) ? EN_FLAT : EN_ROOTS);
  let out = roots[(((p.semi + shift) % 12) + 12) % 12] + p.suffix;
  if (p.bassSemi !== null) {
    const broots = italian ? ((p.bassAcc === "b" || shift < 0) ? IT_FLAT : IT_ROOTS)
                           : ((p.bassAcc === "b" || shift < 0) ? EN_FLAT : EN_ROOTS);
    out += "/" + broots[(((p.bassSemi + shift) % 12) + 12) % 12];
  }
  return out;
}
function isChordLine(line) {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((t) => parseChord(t.replace(/[:|,]$/,"")) || /^x\d+$/.test(t) || t === "|" || t === "||");
}

/* ---------- dati e stato (chiavi localStorage esistenti, non azzerate) ---------- */
const ASSET_VERSION = "20261230-2230-editor-righe-accordi";
let SONGS = [];
let dataReady = false;
let dataPopulated = false;
let loadPromise = null;
let pendingSongId = null;
let current = null;
let shift = 0;
let capoSel = 0;
let view = "brani";
let favOnly = false;
let recentOnly = false;
let shown = 120;
let fontScale = parseFloat(localStorage.getItem("canzoniere-fontscale") || "1");
const favorites = new Set(JSON.parse(localStorage.getItem("canzoniere-favorites") || "[]"));
let setlists = JSON.parse(localStorage.getItem("canzoniere-setlists") || "{}");
let edits = JSON.parse(localStorage.getItem("canzoniere-edits") || "{}");
let notation = localStorage.getItem("canzoniere-notation") || "orig";
let cols = localStorage.getItem("canzoniere-cols") || "2";

function saveFavorites() { localStorage.setItem("canzoniere-favorites", JSON.stringify([...favorites])); }
function saveSetlists() { localStorage.setItem("canzoniere-setlists", JSON.stringify(setlists)); }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function norm(s) {
  return String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function bodyOf(song) { return edits[song.id] ?? song.body ?? ""; }
function artistCounts() {
  const m = new Map();
  for (const s of SONGS) if (s.artist) m.set(s.artist, (m.get(s.artist) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchSongs() {
  // Retry automatico: un fetch interrotto (ricaricamento, rete lenta, cache
  // vecchia dopo un deploy) non deve mai diventare un errore per l'utente.
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const url = "songs.json?v=" + ASSET_VERSION + (attempt ? "&r=" + attempt : "");
      const res = await fetch(url, { cache: "no-cache", signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!Array.isArray(data) || !data.length) throw new Error("dati vuoti");
      return data;
    } catch (err) {
      lastErr = err; // anche AbortError: si riprova in silenzio
      if (attempt < 4) await sleep(400 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("caricamento fallito");
}
function showLoading() {
  $("loadError").classList.add("hidden");
  $("empty").classList.add("hidden");
  $("listTitle").innerHTML = "Caricamento <em>brani…</em>";
  $("count").textContent = "un attimo";
}
async function load() {
  if (dataReady) return;
  if (loadPromise) return loadPromise;
  showLoading();
  loadPromise = (async () => {
  SONGS = await fetchSongs();
  SONGS.sort((a, b) => norm(a.title).localeCompare(norm(b.title), "it"));
  dataReady = true;
  if (!dataPopulated) {
  dataPopulated = true;
  const counts = artistCounts();
  $("heroCount").textContent = SONGS.length;
  $("statSongs").textContent = SONGS.length;
  $("statArtists").textContent = counts.length;
  $("footCount").textContent = SONGS.length;
  updateFavStat();
  // marquee
  const names = ["Vasco Rossi","Renato Zero","Battisti","De André","Ligabue","Zucchero","Battiato","Guccini","De Gregori","Vecchioni"];
  const seq = names.map((n) => `<span>${esc(n)} ✦</span>`).join("");
  $("marqueeTrack").innerHTML = seq + seq;
  // filtri artisti: pillole prime 24 + select completo
  const byName = [...counts].sort((a, b) => a[0].localeCompare(b[0], "it"));
  for (const [a, n] of byName)
    $("artistFilter").insertAdjacentHTML("beforeend", `<option value="${esc(a)}">${esc(a)} (${n})</option>`);
  $("artistPills").innerHTML = counts.slice(0, 24).map(([a, n]) =>
    `<button class="pill" data-artist="${esc(a)}">${esc(a)} <span class="n">${n}</span></button>`).join("");
  // tonalità
  const keys = [...new Set(SONGS.map((s) => s.keyName).filter(Boolean))].sort();
  for (const k of keys) $("keyFilter").insertAdjacentHTML("beforeend", `<option value="${esc(k)}">${esc(k)}</option>`);
  $("keyPills").innerHTML = keys.map((k) => `<button class="pill" data-key="${esc(k)}">${esc(k)}</button>`).join("");
  // artisti in evidenza: 5 più presenti + Renato Zero
  const feat = counts.slice(0, 5);
  if (!feat.some(([a]) => a === "Renato Zero")) {
    const rz = counts.find(([a]) => a === "Renato Zero");
    if (rz) feat.push(rz);
  }
  $("featuredGrid").innerHTML = feat.map(([a, n], i) => `
    <button class="fcard" data-artist="${esc(a)}">
      <span class="initial" aria-hidden="true">${esc(a.replace(/^(il|la|le|i|gli|the)\s+/i, "").charAt(0))}</span>
      <span class="fnum">0${i + 1}</span>
      <span class="fname">${esc(a)}</span>
      <span class="fcount">${n} brani</span>
    </button>`).join("");
  refreshSetlistOptions();
  syncNotationUI(); syncColsUI(); syncFontUI(); renderDemo();
  }
  $("loadError").classList.add("hidden");
  renderList();
  const hash = location.hash.match(/^#\/song\/(\d+)$/);
  const target = pendingSongId ?? (hash ? Number(hash[1]) : null);
  pendingSongId = null;
  if (target !== null) openSong(target, false);
  })();
  try { await loadPromise; }
  catch (err) {
    loadPromise = null;
    // Solo dopo tutti i retry: messaggio in italiano con Riprova.
    $("listTitle").innerHTML = "Brani <em>non caricati</em>";
    $("count").textContent = "";
    $("empty").classList.add("hidden");
    $("loadError").classList.remove("hidden");
  }
}
$("retryLoad").addEventListener("click", () => load());
function updateFavStat() { $("statFavs").textContent = favorites.size; }
function refreshSetlistOptions() {
  const sel = $("setlistSelect");
  const cur = sel.value;
  sel.innerHTML = '<option value="">Tutte le canzoni</option>';
  for (const name of Object.keys(setlists).sort())
    sel.insertAdjacentHTML("beforeend", `<option value="${esc(name)}">Scaletta: ${esc(name)} (${setlists[name].length})</option>`);
  sel.value = cur;
}

/* ---------- viste ---------- */
function showView(v) {
  pendingSongId = null;
  view = v;
  favOnly = v === "preferiti";
  for (const b of document.querySelectorAll(".navlink")) {
    b.classList.toggle("active", b.dataset.view === v);
    b.setAttribute("aria-selected", b.dataset.view === v ? "true" : "false");
  }
  $("homeView").classList.toggle("hidden", !(v === "brani" || v === "preferiti"));
  $("setlistsView").classList.toggle("hidden", v !== "scalette");
  $("toolsView").classList.toggle("hidden", v !== "strumenti");
  $("triadiView").classList.toggle("hidden", v !== "triadi");
  $("songView").classList.add("hidden");
  $("scrollControls").classList.add("hidden");
  stopScroll();
  if (v === "scalette") renderSetlists();
  if (v === "brani" || v === "preferiti") renderList();
  scroller.scrollTop = 0;
  updateThumb();
}
for (const b of document.querySelectorAll(".navlink"))
  b.addEventListener("click", () => { history.pushState(null, "", location.pathname); showView(b.dataset.view); });
$("brandBtn").addEventListener("click", () => { history.pushState(null, "", location.pathname); showView("brani"); });

/* ---------- elenco ---------- */
function searchNorm(s) {
  // Apostrofi tolti e spazi normalizzati: «L'amore conta», «L' amore conta»
  // e «lamore conta» devono trovare lo stesso brano.
  return norm(s).replace(/['’‘`´]/g, "").replace(/\s+/g, " ").trim();
}
// Artisti salvati col solo cognome: la ricerca deve accettare anche il nome intero.
const ARTIST_ALIASES = {
  "tozzi": "umberto tozzi", "de gregori": "francesco de gregori",
  "vecchioni": "roberto vecchioni", "battiato": "franco battiato",
  "de andre": "fabrizio de andre", "guccini": "francesco guccini",
  "carboni": "luca carboni", "ligabue": "luciano ligabue",
  "zucchero": "zucchero fornaciari", "fossati": "ivano fossati",
  "ramazzotti": "eros ramazzotti", "venditti": "antonello venditti",
  "ruggeri": "enrico ruggeri", "battisti": "lucio battisti",
  "dalla": "lucio dalla", "bersani": "samuele bersani",
  "fortis": "alberto fortis", "jovanotti": "lorenzo jovanotti cherubini",
};
function filtered() {
  const q = searchNorm($("search").value);
  const qCompact = q.replace(/[^a-z0-9]/g, "");
  const artist = $("artistFilter").value;
  const key = $("keyFilter").value;
  const setlist = $("setlistSelect").value;
  let list = SONGS;
  if (setlist && setlists[setlist])
    list = setlists[setlist].map((id) => SONGS.find((s) => s.id === id)).filter(Boolean);
  list = list.filter((s) => {
    if (artist && s.artist !== artist) return false;
    if (key && s.keyName !== key) return false;
    if (favOnly && !favorites.has(s.id)) return false;
    if (!q) return true;
    const alias = ARTIST_ALIASES[searchNorm(s.artist)] || "";
    const songAliases = (s.aliases || []).map(searchNorm).join(" ");
    const hay = searchNorm(s.title) + " " + searchNorm(s.artist) + " " + alias + " " + songAliases + " " + searchNorm(bodyOf(s));
    if (hay.includes(q)) return true;
    // Ricerca a parole: «canzone per un vecchio bambino» trova
    // «Per un vecchio bambino» anche se la frase esatta non c'è.
    const qWords = q.split(" ").filter((w) => w.length > 1);
    if (qWords.length > 1 && qWords.every((w) => hay.includes(w))) return true;
    // Ricerca compatta senza spazi: trova il brano anche se gli spazi
    // nella query si perdono («Mimancalei») o cadono diversamente.
    return qCompact.length > 2 && hay.replace(/[^a-z0-9]/g, "").includes(qCompact);
  });
  if (recentOnly) list = [...list].sort((a, b) => (b.year || 0) - (a.year || 0) || norm(a.title).localeCompare(norm(b.title), "it"));
  if (q) {
    // Prima i titoli (e alias) che corrispondono alla ricerca, poi il resto.
    const score = (s) => {
      const t = searchNorm(s.title);
      const al = (s.aliases || []).map(searchNorm);
      if (t === q || al.includes(q)) return 0;
      if (t.includes(q) || al.some((a) => a.includes(q))) return 1;
      const qw = q.split(" ").filter((w) => w.length > 1);
      if (qw.length && qw.every((w) => (t + " " + al.join(" ")).includes(w))) return 2;
      return 3;
    };
    list = [...list].sort((a, b) => score(a) - score(b));
  }
  return list;
}
function syncFilterUI() {
  const artist = $("artistFilter").value, key = $("keyFilter").value;
  for (const p of $("artistPills").querySelectorAll(".pill"))
    p.classList.toggle("active", p.dataset.artist === artist);
  for (const p of $("keyPills").querySelectorAll(".pill"))
    p.classList.toggle("active", p.dataset.key === key);
  for (const c of $("featuredGrid").querySelectorAll(".fcard"))
    c.classList.toggle("selected", c.dataset.artist === artist);
}
function renderList() {
  if (!dataReady) { showLoading(); return; }
  const list = filtered();
  const q = $("search").value.trim();
  $("listTitle").innerHTML = favOnly ? "I tuoi <em>preferiti</em>"
    : (q || $("artistFilter").value || $("keyFilter").value || $("setlistSelect").value)
      ? `${list.length} <em>risultati</em>` : "Tutti i <em>brani</em>";
  $("count").textContent = list.length + (list.length === 1 ? " brano" : " brani");
  $("empty").classList.toggle("hidden", list.length > 0);
  $("clearSearch").classList.toggle("hidden", !q);
  const slice = list.slice(0, shown);
  $("songList").innerHTML = slice.map((s) => `
    <li><button class="songcard" data-id="${s.id}">
      <span class="note-c" aria-hidden="true">♪</span>
      <span class="mid">
        <span class="t">${esc(s.title)}${favorites.has(s.id) ? ' <span class="star">★</span>' : ""}${edits[s.id] !== undefined ? ' <span class="edited-mark">✏️ tua</span>' : ""}</span>
        <span class="a">${esc(s.artist)}</span>
      </span>
      ${s.keyName ? `<span class="k">${esc(s.keyName)}</span>` : ""}
      ${s.year ? `<span class="y">${esc(s.year)}</span>` : ""}
      <span class="arrow" aria-hidden="true">›</span>
    </button></li>`).join("");
  for (const btn of $("songList").querySelectorAll(".songcard"))
    btn.addEventListener("click", () => openSong(Number(btn.dataset.id), true));
  const rest = list.length - slice.length;
  $("moreBtn").classList.toggle("hidden", rest <= 0);
  if (rest > 0) $("moreBtn").textContent = `Mostra altri brani (${rest} rimasti)`;
  syncFilterUI();
  updateThumb();
}
$("moreBtn").addEventListener("click", () => { shown += 200; renderList(); });
function resetShownAndRender() { shown = 120; renderList(); }
$("search").addEventListener("input", resetShownAndRender);
// Lo spazio deve entrare sempre nel campo: lo inseriamo noi al posto del
// caret, così nessun altro gestore (o il pulsante Cerca a fuoco) lo ruba.
$("search").addEventListener("keydown", (e) => {
  if (e.key !== " " || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  e.stopPropagation();
  const input = e.target;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.setRangeText(" ", start, end, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
// Toccare la pillola fuori dal campo mette comunque il fuoco nella ricerca.
$("searchForm").addEventListener("click", (e) => {
  if (e.target === $("search") || e.target.closest("button")) return;
  $("search").focus();
});
$("searchForm").addEventListener("submit", (e) => {
  e.preventDefault(); resetShownAndRender();
  document.querySelector(".elenco").scrollIntoView({ behavior: "smooth" });
});
$("clearSearch").addEventListener("click", () => { $("search").value = ""; resetShownAndRender(); });
$("artistFilter").addEventListener("change", resetShownAndRender);
$("setlistSelect").addEventListener("change", resetShownAndRender);
$("artistPills").addEventListener("click", (e) => {
  const p = e.target.closest(".pill"); if (!p) return;
  $("artistFilter").value = $("artistFilter").value === p.dataset.artist ? "" : p.dataset.artist;
  resetShownAndRender();
});
$("keyPills").addEventListener("click", (e) => {
  const p = e.target.closest(".pill"); if (!p) return;
  $("keyFilter").value = $("keyFilter").value === p.dataset.key ? "" : p.dataset.key;
  resetShownAndRender();
});
$("featuredGrid").addEventListener("click", (e) => {
  const c = e.target.closest(".fcard"); if (!c) return;
  $("artistFilter").value = $("artistFilter").value === c.dataset.artist ? "" : c.dataset.artist;
  resetShownAndRender();
  document.querySelector(".elenco").scrollIntoView({ behavior: "smooth" });
});
$("recentBtn").addEventListener("click", () => {
  recentOnly = !recentOnly;
  $("recentBtn").setAttribute("aria-pressed", recentOnly ? "true" : "false");
  resetShownAndRender();
});
$("clearFilters").addEventListener("click", () => {
  $("search").value = ""; $("artistFilter").value = ""; $("keyFilter").value = "";
  $("setlistSelect").value = ""; recentOnly = false;
  $("recentBtn").setAttribute("aria-pressed", "false");
  resetShownAndRender();
});
function createSetlist() {
  const name = prompt("Nome della nuova scaletta:");
  if (!name || !name.trim()) return null;
  if (!setlists[name.trim()]) setlists[name.trim()] = [];
  saveSetlists(); refreshSetlistOptions();
  return name.trim();
}
$("newSetlist").addEventListener("click", () => {
  const n = createSetlist(); if (!n) return;
  $("setlistSelect").value = n; resetShownAndRender();
});
$("newSetlist2").addEventListener("click", () => { if (createSetlist()) renderSetlists(); });

/* ---------- scalette ---------- */
function renderSetlists() {
  const names = Object.keys(setlists).sort();
  $("setlistsBox").innerHTML = names.length ? names.map((name) => `
    <div class="setlist-card">
      <h3>${esc(name)}</h3>
      ${setlists[name].length ? `<ol>${setlists[name].map((id) => {
        const s = SONGS.find((x) => x.id === id);
        return s ? `<li><button data-id="${s.id}">${esc(s.title)}</button> · ${esc(s.artist)}</li>` : "";
      }).join("")}</ol>` : '<p class="toolnote">Ancora vuota: apri un brano e tocca «+ Scaletta».</p>'}
    </div>`).join("")
    : '<p class="toolnote">Nessuna scaletta ancora. Creane una e aggiungi i brani dalla loro pagina.</p>';
  for (const b of $("setlistsBox").querySelectorAll("button[data-id]"))
    b.addEventListener("click", () => openSong(Number(b.dataset.id), true));
  updateThumb();
}

/* ---------- demo capotasto hero ---------- */
let demoShift = 0;
const DEMO = ["Do", "Sol", "Lam", "Fa"];
function renderDemo() {
  $("demoChords").innerHTML = DEMO.map((c) => `<span>${esc(renderChord(c, demoShift, "orig"))}</span>`).join("");
  $("demoLabel").textContent = demoShift === 0 ? "Tonalità originale"
    : "Trasposta " + (demoShift > 0 ? "+" : "") + demoShift + (Math.abs(demoShift) === 1 ? " semitono" : " semitoni");
}
$("demoUp").addEventListener("click", () => { demoShift = Math.min(11, demoShift + 1); renderDemo(); });
$("demoDown").addEventListener("click", () => { demoShift = Math.max(-11, demoShift - 1); renderDemo(); });

/* ---------- pagina brano ---------- */
function capoRecommended(song) {
  const capo = song.settings && typeof song.settings.capo === "number" ? song.settings.capo : 0;
  if (capo > 0) return capo;
  const m = String(bodyOf(song)).match(/capotasto(?: consigliato)? al (\d+)° tasto/i);
  return m ? Number(m[1]) : 0;
}
function openSong(id, push) {
  if (!dataReady) { pendingSongId = id; showLoading(); load(); return; }
  const song = SONGS.find((s) => s.id === id);
  if (!song) return;
  current = song;
  shift = 0; capoSel = 0;
  $("homeView").classList.add("hidden");
  $("setlistsView").classList.add("hidden");
  $("toolsView").classList.add("hidden");
  $("triadiView").classList.add("hidden");
  $("songView").classList.remove("hidden");
  $("scrollControls").classList.remove("hidden");
  $("songArtist").textContent = song.artist || "";
  $("songTitle").textContent = song.title;
  $("barTitle").textContent = song.title;
  $("songMeta").textContent =
    [song.keyName ? "Tonalità originale " + song.keyName : "", song.year || ""].filter(Boolean).join(" · ");
  document.title = song.title + " · Canzoniere di Lalo";
  if (push) history.pushState(null, "", "#/song/" + id);
  stopScroll();
  renderCapoPills();
  renderBody();
  updateFavBtn();
  scroller.scrollTop = 0;
  updateThumb();
  if (window.BandaLive) window.BandaLive.onSongChange();
}
function closeSong(push) {
  current = null;
  if (window.BandaLive) window.BandaLive.onSongChange();
  stopScroll();
  document.title = "Canzoniere di Lalo";
  if (push) history.pushState(null, "", location.pathname);
  showView(view === "preferiti" ? "preferiti" : "brani");
}
$("backBtn").addEventListener("click", () => closeSong(true));
window.addEventListener("hashchange", () => {
  const hash = location.hash.match(/^#\/song\/(\d+)$/);
  if (hash) openSong(Number(hash[1]), false);
});
window.addEventListener("popstate", () => {
  const hash = location.hash.match(/^#\/song\/(\d+)$/);
  if (hash) openSong(Number(hash[1]), false);
  else closeSong(false);
});

function renderCapoPills() {
  const rec = capoRecommended(current);
  $("capoPills").innerHTML = [0,1,2,3,4,5,6,7].map((n) =>
    `<button class="pill${n === capoSel ? " active" : ""}" data-capo="${n}">${n === 0 ? "No" : n}${n === rec && n > 0 ? " ★" : ""}</button>`).join("");
  $("capoInfo").textContent = rec > 0
    ? `Consigliato: ${rec}° tasto. Con il capotasto gli accordi mostrati sono le forme da suonare.`
    : "Niente capotasto per questo brano. Se lo metti, gli accordi mostrati diventano le forme da suonare.";
  $("pillCapo").textContent = capoSel > 0 ? capoSel + "° tasto" : (rec > 0 ? "consigliato " + rec + "°" : "niente");
}
$("capoPills").addEventListener("click", (e) => {
  const p = e.target.closest(".pill"); if (!p) return;
  capoSel = Number(p.dataset.capo);
  renderCapoPills(); renderBody();
});

function buildBodyHTML(text) {
  const effShift = shift - capoSel;
  const used = [];
  const lines = String(text ?? "").split("\n");
  const html = lines.map((line) => {
    if (!line.trim()) return '<div class="blank"></div>';
    if (!line.includes("[") && isChordLine(line)) {
      const rendered = line.trim().split(/\s+/).map((t) => {
        const r = renderChord(t, effShift, notation);
        if (parseChord(t) && !used.includes(r)) used.push(r);
        return esc(r);
      }).join("  ");
      return `<p class="line chordline">${rendered}</p>`;
    }
    if (line.trim().startsWith("(") && line.trim().endsWith(")"))
      return `<p class="line note">${esc(line.trim())}</p>`;
    if (!line.includes("[")) {
      const t = line.trim();
      if (/^(intro|strofa|ritornello|ponte|bridge|chorus|verse|finale|outro|interludio|pre-?ritornello)\b/i.test(t) && t.length < 40)
        return `<p class="line section">${esc(t)}</p>`;
      return `<p class="line">${esc(line)}</p>`;
    }
    const parts = line.split(/\[([^\]]+)\]/);
    const units = [];
    let pending = [];
    let spaceBefore = false;
    const pushTail = () => {
      if (!pending.length) return;
      units.push({ tail: true, spaceBefore: false,
        html: `<span class="seg"><span class="ch">${esc(pending.join(" "))}</span>&nbsp;</span>` });
      pending = [];
    };
    const emitWords = (text2) => {
      for (const tok of text2.split(/(\s+)/)) {
        if (!tok) continue;
        if (/^\s+$/.test(tok)) { pushTail(); spaceBefore = true; }
        else {
          units.push({ tail: false, spaceBefore,
            html: `<span class="seg"><span class="ch">${esc(pending.join(" "))}</span>${esc(tok)}</span>` });
          pending = []; spaceBefore = false;
        }
      }
    };
    emitWords(parts[0] || "");
    for (let i = 1; i < parts.length; i += 2) {
      const chord = renderChord(parts[i], effShift, notation);
      if (!used.includes(chord)) used.push(chord);
      pending.push(chord);
      emitWords(parts[i + 1] ?? "");
    }
    pushTail();
    let out = "";
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.spaceBefore && out) out += " ";
      if (u.tail && !out && units[i + 1]) {
        let bind = u.html;
        const nx = units[++i];
        if (nx.spaceBefore) bind += " ";
        bind += nx.html;
        while (units[i + 1] && units[i + 1].tail) bind += units[++i].html;
        out += `<span class="bind">${bind}</span>`;
      } else if (u.tail) {
        out += u.html;
      } else if (units[i + 1] && units[i + 1].tail) {
        let bind = u.html;
        while (units[i + 1] && units[i + 1].tail) bind += units[++i].html;
        out += `<span class="bind">${bind}</span>`;
      } else out += u.html;
    }
    return `<p class="line">${out}</p>`;
  }).join("");
  return { html, used };
}
function renderBody() {
  if (!current) return;
  $("transLabel").textContent = shift === 0 ? "Tonalità originale"
    : "Trasposta " + (shift > 0 ? "+" : "") + shift + (Math.abs(shift) === 1 ? " semitono" : " semitoni");
  $("pillTrans").textContent = shift === 0 ? "originale" : (shift > 0 ? "+" : "") + shift + " semitoni";
  document.documentElement.style.setProperty("--fontscale", fontScale);
  const built = buildBodyHTML(bodyOf(current));
  $("songBody").innerHTML = built.html;
  $("chordPills").innerHTML = built.used.map((c) => `<span class="pill">${esc(c)}</span>`).join("");
  reserveChordSpace();
  updateEditedUI();
  updateThumb();
}
// L'accordo è in posizione assoluta sopra la sillaba: senza riservare spazio,
// un accordo lungo (Miadd9, Sol#m/Re#) sconfinerebbe sopra l'accordo vicino.
// Misuriamo la larghezza reale di ogni accordo e la imponiamo come larghezza
// minima del suo segmento: l'ancoraggio resta sulla parola giusta, il testo
// dopo si sposta quel tanto che basta a non far sovrapporre gli accordi.
const measureCanvas = document.createElement("canvas");
function reserveChordSpace() { reserveChordSpaceFor($("songBody")); }
function reserveChordSpaceFor(container) {
  if (!container) return;
  const ctx = measureCanvas.getContext("2d");
  for (const ch of container.querySelectorAll(".seg .ch")) {
    if (!ch.textContent) continue;
    ctx.font = getComputedStyle(ch).font;
    const w = Math.ceil(ctx.measureText(ch.textContent).width) + 4;
    ch.parentElement.style.minWidth = w + "px";
  }
}
function updateFavBtn() {
  const fav = current && favorites.has(current.id);
  $("favBtn").textContent = fav ? "★ Preferiti" : "☆ Preferiti";
  $("favBtn").setAttribute("aria-pressed", fav ? "true" : "false");
}
$("favBtn").addEventListener("click", () => {
  if (!current) return;
  if (favorites.has(current.id)) favorites.delete(current.id);
  else favorites.add(current.id);
  saveFavorites(); updateFavBtn(); updateFavStat();
});
$("addSetlistBtn").addEventListener("click", () => {
  if (!current) return;
  const names = Object.keys(setlists);
  let name = prompt(names.length
    ? "In quale scaletta? (" + names.join(", ") + ")\nScrivi un nome nuovo per crearla:"
    : "Nome della scaletta da creare:");
  if (!name || !name.trim()) return;
  name = name.trim();
  if (!setlists[name]) setlists[name] = [];
  if (!setlists[name].includes(current.id)) setlists[name].push(current.id);
  saveSetlists(); refreshSetlistOptions();
  alert("Aggiunta a «" + name + "».");
});
$("printBtn").addEventListener("click", () => window.print());
$("transUp").addEventListener("click", () => { shift = Math.min(11, shift + 1); renderBody(); });
$("transDown").addEventListener("click", () => { shift = Math.max(-11, shift - 1); renderBody(); });
$("transReset").addEventListener("click", () => { shift = 0; renderBody(); });

/* ---------- lettura: font, colonne, notazione ---------- */
function syncFontUI() {
  $("fontLabel").textContent = Math.round(fontScale * 100) + "%";
  $("fontLabelT").textContent = Math.round(fontScale * 100) + "%";
}
function setFont(delta) {
  fontScale = Math.min(1.8, Math.max(0.7, Math.round((fontScale + delta) * 10) / 10));
  localStorage.setItem("canzoniere-fontscale", fontScale);
  syncFontUI(); renderBody();
}
$("fontUp").addEventListener("click", () => setFont(0.1));
$("fontDown").addEventListener("click", () => setFont(-0.1));
$("fontUpT").addEventListener("click", () => setFont(0.1));
$("fontDownT").addEventListener("click", () => setFont(-0.1));
function syncColsUI() {
  $("songBody").classList.toggle("one-col", cols === "1");
  $("songBody").classList.toggle("two-col", cols === "2");
  for (const b of $("colSeg").querySelectorAll("button"))
    b.classList.toggle("active", b.dataset.cols === cols);
}
for (const b of $("colSeg").querySelectorAll("button"))
  b.addEventListener("click", () => {
    cols = b.dataset.cols;
    localStorage.setItem("canzoniere-cols", cols);
    syncColsUI(); renderBody();
  });
function syncNotationUI() {
  $("notation").value = notation;
  for (const seg of [$("notationSeg"), $("notationSeg2")])
    for (const b of seg.querySelectorAll("button"))
      b.classList.toggle("active", b.dataset.notation === notation);
}
function setNotation(n) {
  notation = n;
  localStorage.setItem("canzoniere-notation", n);
  syncNotationUI(); renderBody();
}
for (const seg of [$("notationSeg"), $("notationSeg2")])
  for (const b of seg.querySelectorAll("button"))
    b.addEventListener("click", () => setNotation(b.dataset.notation));
$("notation").addEventListener("change", () => setNotation($("notation").value));

/* ---------- correggi accordi (versione di Lalo, locale) ----------
   Editor a due righe: gli accordi stanno SOPRA le parole, senza
   parentesi. Lalo li trascina o li sposta con le frecce; al Salva
   vengono convertiti nel formato interno [Accordo]parola, che e'
   quello che capisce il motore (trasposizione, capotasto, Banda). */
function isEdited(song) { return !!(song && edits[song.id] !== undefined); }
function updateEditedUI() {
  const ed = isEdited(current);
  const pill = $("editedPill"); if (pill) pill.classList.toggle("hidden", !ed);
  const exp = $("exportEditBtn"); if (exp) exp.classList.toggle("hidden", !ed);
  const btn = $("editBtn");
  if (btn) {
    btn.classList.toggle("is-edited", ed);
    btn.textContent = ed ? "✏️ Correggi accordi · tua versione" : "✏️ Correggi accordi";
  }
}

/* ----- modello editor: righe {kind, text, chords:[{name, col}]} -----
   kind "chords": riga di SOLI accordi (intro/interludio/finale/strumentale),
   scritta senza parentesi quadre, anche in maiuscole italiane (LA7, SIb6,
   REm7/9). text e' una riga virtuale di spazi lunga quanto serve: le col
   degli accordi sono le posizioni vere nella riga, la spaziatura si
   conserva al Salva ricostruendo la riga dalle posizioni. */
let edLines = [];
let edSel = null; // {li, chord} riferimento all'oggetto accordo scelto
const ED_LABELS = /^(intro|interludio|finale|outro|strumentale|assolo|solo|ritornello|strofa|ponte|bridge)$/i;
function edLooseChord(tok) {
  const t = String(tok || "").replace(/[:|,]$/, "");
  if (!t) return false;
  if (parseChord(t) || /^x\d+$/i.test(t) || t === "|" || t === "||") return true;
  /* notazione italiana maiuscola, che parseChord non riconosce:
     DO RE MI FA SOL LA SI + eventuale #/b + suffisso (7, m7/9, 6, 4, 7+...) */
  return /^(DO|RE|MI|FA|SOL|LA|SI)(#|b)?[A-Za-z0-9+°ø]*(\/[A-Za-z0-9#b]+)?$/.test(t)
      || /^([A-G])(#|b)?[A-Za-z0-9+°ø]*(\/[A-Za-z0-9#b]+)?$/.test(t);
}
function edChordTokens(raw) {
  /* token con posizione; null se la riga non e' di soli accordi */
  const toks = [];
  for (const m of raw.matchAll(/\S+/g)) toks.push({ name: m[0], col: m.index });
  if (!toks.length) return null;
  let start = 0;
  let prefix = "";
  const first = toks[0].name.replace(/:$/, "");
  if (toks.length > 1 && ED_LABELS.test(first)) {
    prefix = raw.slice(0, toks[1].col);
    start = 1;
  }
  const rest = toks.slice(start);
  if (!rest.length) return null;
  if (rest.length === 1 && /^(DO|RE|MI|FA|SOL|LA|SI|[A-G])$/.test(rest[0].name.replace(/[:|,]$/, ""))) return null;
  if (!rest.every((t) => edLooseChord(t.name))) return null;
  return { prefix, chords: rest.map((t) => ({ name: t.name, col: t.col })) };
}
function edParseBody(text) {
  return String(text ?? "").split("\n").map((raw) => {
    if (!raw.trim()) return { kind: "blank", text: "", chords: [] };
    if (!raw.includes("[")) {
      const cl = edChordTokens(raw);
      if (cl) {
        const width = raw.length + 24; /* margine per spostare/aggiungere */
        return { kind: "chords", text: " ".repeat(width), prefix: cl.prefix, chords: cl.chords };
      }
      return { kind: "raw", text: raw, chords: [] };
    }
    const parts = raw.split(/\[([^\]]+)\]/);
    let txt = "";
    const chords = [];
    let pending = [];
    const flush = (seg) => {
      for (const name of pending) chords.push({ name, col: txt.length });
      pending = [];
      txt += seg;
    };
    flush(parts[0] || "");
    for (let i = 1; i < parts.length; i += 2) {
      pending.push(parts[i]);
      flush(parts[i + 1] ?? "");
    }
    /* accordi in coda alla riga (righe di soli accordi tra parentesi, o
       «Interludio: [La] [Re]»): nelle schede stanno schiacciati uno
       sull'altro; nell'editor li allarghiamo con la loro spaziatura,
       cosi' si possono trascinare uno per uno e al Salva la spaziatura
       resta. Gli accordi ancorati a una parola non si toccano. */
    const trail = txt.match(/\s+$/);
    if (trail) {
      const trailStart = txt.length - trail[0].length;
      const before = txt.slice(0, trailStart).trim();
      /* allarga solo le righe che sono SOLO accordi (testo vuoto) o
         etichetta + accordi: nelle righe cantate gli accordi di coda si
         spostano gia' lungo tutta la riga, e la scheda resta identica */
      const labelOnly = before === "" || (before.length <= 16 && /[:\-]$/.test(before)) || ED_LABELS.test(before.replace(/:$/, ""));
      const tail = chords.filter((c) => c.col >= trailStart).sort((a, b) => a.col - b.col);
      if (tail.length && labelOnly) {
        let col = trailStart;
        for (const c of tail) { c.col = col; col += c.name.length + 2; }
        if (txt.length < col) txt = txt.padEnd(col - 2, " ");
      }
    }
    return { kind: "lyric", text: txt, chords };
  });
}
function edSerializeLine(L) {
  if (L.kind === "chords") {
    let out = L.prefix || "";
    for (const c of [...L.chords].sort((a, b) => a.col - b.col)) {
      if (out.length < c.col) out = out.padEnd(c.col, " ");
      else if (out.length > c.col) out += " ";
      out += c.name;
    }
    return out;
  }
  if (L.kind !== "lyric") return L.text;
  const cs = [...L.chords].sort((a, b) => a.col - b.col);
  let out = "";
  let ci = 0;
  const emit = (upto) => {
    while (ci < cs.length && cs[ci].col <= upto) { out += "[" + cs[ci].name + "]"; ci++; }
  };
  for (let i = 0; i < L.text.length; i++) { emit(i); out += L.text[i]; }
  emit(L.text.length);
  return out;
}
function edSerialize() { return edLines.map(edSerializeLine).join("\n"); }

/* ----- misura carattere (font monospace dell'editor) ----- */
let edChW = 9;
function edMeasure() {
  const probe = document.createElement("span");
  probe.style.cssText = "font-family:'Geist Mono',monospace;font-size:15px;visibility:hidden;position:absolute;white-space:pre";
  probe.textContent = "0123456789";
  document.body.appendChild(probe);
  edChW = probe.getBoundingClientRect().width / 10 || 9;
  probe.remove();
}

/* ----- disegno dell'editor ----- */
function edDisplayCols(L) {
  /* colonne di visualizzazione: gli accordi vicini non si sovrappongono */
  const sorted = [...L.chords].sort((a, b) => a.col - b.col);
  let nextFree = 0;
  const map = new Map();
  for (const c of sorted) {
    const d = Math.max(c.col, nextFree);
    map.set(c, d);
    nextFree = d + c.name.length + 1;
  }
  return map;
}
function edRender() {
  const sheet = $("edSheet");
  sheet.innerHTML = "";
  edLines.forEach((L, li) => {
    const div = document.createElement("div");
    div.className = "ed-line";
    div.dataset.li = li;
    if (L.kind === "blank") {
      div.classList.add("ed-blank");
      div.innerHTML = "&nbsp;";
    } else if (L.kind === "raw") {
      div.classList.add("ed-raw");
      div.textContent = L.text;
      div.title = "Riga fissa (intestazione o accordi a parte): non si sposta da qui";
    } else if (L.kind === "chords") {
      div.classList.add("ed-chordsline");
      const disp = edDisplayCols(L);
      const row = document.createElement("div");
      row.className = "ed-chordrow";
      row.dataset.li = li;
      for (const c of L.chords) {
        const chip = document.createElement("span");
        chip.className = "ed-chip" + (edSel && edSel.chord === c ? " sel" : "");
        chip.textContent = c.name;
        chip.style.left = (disp.get(c) * edChW) + "px";
        chip.dataset.li = li;
        chip._chord = c;
        row.appendChild(chip);
      }
      const trow = document.createElement("div");
      trow.className = "ed-textrow ed-baseline";
      trow.textContent = (L.prefix || "") + "· · · riga di soli accordi: trascina gli accordi lungo la riga · · ·";
      trow.dataset.li = li;
      div.appendChild(row);
      div.appendChild(trow);
    } else {
      const disp = edDisplayCols(L);
      const row = document.createElement("div");
      row.className = "ed-chordrow";
      for (const c of L.chords) {
        const chip = document.createElement("span");
        chip.className = "ed-chip" + (edSel && edSel.chord === c ? " sel" : "");
        chip.textContent = c.name;
        chip.style.left = (disp.get(c) * edChW) + "px";
        chip.dataset.li = li;
        chip._chord = c;
        row.appendChild(chip);
      }
      const trow = document.createElement("div");
      trow.className = "ed-textrow";
      trow.textContent = L.text === "" ? " " : L.text;
      trow.dataset.li = li;
      div.appendChild(row);
      div.appendChild(trow);
    }
    sheet.appendChild(div);
  });
  edUpdateSelInfo();
  renderEditPreview();
}
function edUpdateSelInfo() {
  const info = $("edSelInfo");
  if (!info) return;
  if (edSel && edSel.chord) {
    const L = edLines[edSel.li];
    if (L.kind === "chords") {
      info.textContent = "Scelto: " + edSel.chord.name + " — riga di soli accordi (intro/strumentale), posizione " + (edSel.chord.col + 1);
    } else {
      const word = (L.text.slice(edSel.chord.col).match(/^\S+/) || [""])[0];
      info.textContent = "Scelto: " + edSel.chord.name + (word ? " — sta sopra «" + word + "»" : " — sta in fondo alla riga");
    }
  } else {
    info.textContent = "Nessun accordo scelto: tocca un accordo per sceglierlo.";
  }
}
function renderEditPreview() {
  if (!current) return;
  const pv = $("editPreview");
  pv.innerHTML = buildBodyHTML(edSerialize()).html;
  pv.classList.toggle("one-col", cols === "1");
  pv.classList.toggle("two-col", cols === "2");
  document.documentElement.style.setProperty("--fontscale", fontScale);
  reserveChordSpaceFor(pv);
}

/* ----- spostamenti ----- */
function edWordStarts(L) {
  const out = [];
  for (let i = 0; i < L.text.length; i++)
    if (L.text[i] !== " " && (i === 0 || L.text[i - 1] === " ")) out.push(i);
  return out;
}
function edMoveSelected(delta, byWord) {
  if (!edSel || !edSel.chord) return;
  const L = edLines[edSel.li];
  const c = edSel.chord;
  let col = c.col;
  if (byWord && L.kind === "chords") {
    /* sulle righe di soli accordi «Parola» salta all'accordo vicino */
    const cols = [...new Set(L.chords.map((x) => x.col))].sort((a, b) => a - b);
    if (delta < 0) {
      const prev = [...cols].reverse().find((s) => s < col);
      col = prev !== undefined ? prev : 0;
    } else {
      const next = cols.find((s) => s > col);
      col = next !== undefined ? next : Math.min(L.text.length, col + 8);
    }
  } else if (byWord) {
    const starts = edWordStarts(L);
    if (delta < 0) {
      const prev = [...starts].reverse().find((s) => s < col);
      col = prev !== undefined ? prev : 0;
    } else {
      const next = starts.find((s) => s > col);
      col = next !== undefined ? next : L.text.length;
    }
  } else {
    col = Math.max(0, Math.min(L.text.length, col + delta));
  }
  c.col = col;
  edRender();
}
function edColFromEvent(e, el) {
  const r = el.getBoundingClientRect();
  return Math.max(0, Math.round((e.clientX - r.left) / edChW));
}

/* ----- eventi editor ----- */
function edInitEvents() {
  const sheet = $("edSheet");
  let drag = null;
  sheet.addEventListener("pointerdown", (e) => {
    const chip = e.target.closest(".ed-chip");
    if (chip) {
      edSel = { li: Number(chip.dataset.li), chord: chip._chord };
      drag = { chip, chord: chip._chord, li: edSel.li, startX: e.clientX, startCol: chip._chord.col, moved: false };
      chip.setPointerCapture(e.pointerId);
      edRenderSoftSel();
      e.preventDefault();
      return;
    }
    const trow = e.target.closest(".ed-textrow");
    const crow = e.target.closest(".ed-chordrow");
    const rowEl = trow || crow;
    if (rowEl) {
      const li = Number(rowEl.dataset.li);
      const L = edLines[li];
      if (!L || (L.kind !== "lyric" && L.kind !== "chords")) return;
      const col = Math.min(edColFromEvent(e, rowEl), L.text.length);
      const newName = $("edNewChord").value.trim();
      if (newName) {
        const c = { name: newName, col };
        L.chords.push(c);
        edSel = { li, chord: c };
        $("edNewChord").value = "";
        edRender();
      } else if (edSel && edSel.chord && edSel.li === li) {
        edSel.chord.col = col;
        edRender();
      } else {
        /* tocco su una riga senza accordo scelto: scegli il piu' vicino */
        let best = null;
        for (const c of L.chords)
          if (!best || Math.abs(c.col - col) < Math.abs(best.col - col)) best = c;
        if (best) { edSel = { li, chord: best }; edRender(); }
      }
    }
  });
  sheet.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 2) drag.moved = true;
    const L = edLines[drag.li];
    const col = Math.max(0, Math.min(L.text.length, drag.startCol + Math.round(dx / edChW)));
    drag.chip.style.left = (col * edChW) + "px";
    drag.pendingCol = col;
  });
  sheet.addEventListener("pointerup", () => {
    if (!drag) return;
    if (drag.moved && drag.pendingCol !== undefined) {
      drag.chord.col = drag.pendingCol;
      edRender();
    }
    drag = null;
  });
  sheet.addEventListener("pointercancel", () => { drag = null; });
  sheet.addEventListener("dblclick", (e) => {
    const chip = e.target.closest(".ed-chip");
    if (chip) { edSel = { li: Number(chip.dataset.li), chord: chip._chord }; edRenameSelected(); return; }
    const trow = e.target.closest(".ed-textrow");
    if (trow) edEditLineText(Number(trow.dataset.li), trow);
  });
  sheet.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.key === "ArrowLeft") { edMoveSelected(-1, e.altKey); e.preventDefault(); }
    else if (e.key === "ArrowRight") { edMoveSelected(1, e.altKey); e.preventDefault(); }
    else if (e.key === "Delete" || e.key === "Backspace") { edDeleteSelected(); e.preventDefault(); }
  });
  $("edMoveL").addEventListener("click", () => edMoveSelected(-1, false));
  $("edMoveR").addEventListener("click", () => edMoveSelected(1, false));
  $("edMoveWL").addEventListener("click", () => edMoveSelected(-1, true));
  $("edMoveWR").addEventListener("click", () => edMoveSelected(1, true));
  $("edRename").addEventListener("click", edRenameSelected);
  $("edDelete").addEventListener("click", edDeleteSelected);
}
function edRenderSoftSel() {
  for (const chip of $("edSheet").querySelectorAll(".ed-chip"))
    chip.classList.toggle("sel", !!(edSel && chip._chord === edSel.chord));
  edUpdateSelInfo();
}
function edRenameSelected() {
  if (!edSel || !edSel.chord) return;
  const chip = [...$("edSheet").querySelectorAll(".ed-chip")].find((c) => c._chord === edSel.chord);
  if (!chip) return;
  const input = document.createElement("input");
  input.className = "ed-rename";
  input.value = edSel.chord.name;
  input.style.left = chip.style.left;
  chip.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const v = input.value.trim();
    if (v) edSel.chord.name = v;
    edRender();
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") input.blur();
    if (ev.key === "Escape") { input.value = edSel.chord.name; input.blur(); }
    ev.stopPropagation();
  });
}
function edDeleteSelected() {
  if (!edSel || !edSel.chord) return;
  const L = edLines[edSel.li];
  L.chords = L.chords.filter((c) => c !== edSel.chord);
  edSel = null;
  edRender();
}
function edEditLineText(li, trow) {
  const L = edLines[li];
  if (!L || L.kind !== "lyric") return;
  const input = document.createElement("input");
  input.className = "ed-textedit";
  input.value = L.text;
  trow.replaceWith(input);
  input.focus();
  const commit = () => {
    L.text = input.value;
    for (const c of L.chords) c.col = Math.min(c.col, L.text.length);
    edRender();
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") input.blur();
    if (ev.key === "Escape") { input.value = L.text; input.blur(); }
    ev.stopPropagation();
  });
}

/* ----- apertura, salvataggio, ripristino, export ----- */
$("editBtn").addEventListener("click", () => {
  if (!current) return;
  $("editSongName").textContent = "«" + current.title + "»" + (current.artist ? " di " + current.artist : "");
  edLines = edParseBody(bodyOf(current));
  edSel = null;
  $("edNewChord").value = "";
  $("editStatus").textContent = isEdited(current)
    ? "Questo brano ha già la tua versione: è quella che vedi e che stai correggendo." : "";
  $("editModal").classList.remove("hidden");
  edMeasure();
  edRender();
  $("edSheet").focus();
});
$("editCancel").addEventListener("click", () => $("editModal").classList.add("hidden"));
function saveEdits() { localStorage.setItem("canzoniere-edits", JSON.stringify(edits)); }
/* confronto «a senso»: sulle righe di soli accordi l'editor allarga la
   spaziatura per far trascinare gli accordi; se Lalo non ha toccato
   niente, Salva non deve creare una «tua versione» solo per gli spazi */
function edCanonical(body) {
  return String(body ?? "").split("\n").map((raw) => {
    const cl = raw.includes("[") ? null : edChordTokens(raw);
    /* righe di soli accordi senza parentesi: le posizioni SONO il
       contenuto (stanno sopra la riga cantata sotto), vanno confrontate */
    if (cl) return (cl.prefix || "") + cl.chords.map((c) => c.name + "@" + c.col).join(" ");
    if (raw.includes("[")) {
      const txt = raw.replace(/\[[^\]]+\]/g, "").trim();
      const names = [...raw.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
      const labelOnly = txt === "" || (txt.length <= 16 && /[:\-]$/.test(txt)) || ED_LABELS.test(txt.replace(/:$/, ""));
      if (labelOnly) return txt + " " + names.join(" ");
    }
    return raw.replace(/\s+$/, "");
  }).join("\n");
}
$("editSave").addEventListener("click", () => {
  if (!current) return;
  const val = edSerialize();
  if (edCanonical(val) === edCanonical(current.body || "")) delete edits[current.id];
  else edits[current.id] = val;
  saveEdits();
  $("editModal").classList.add("hidden");
  renderCapoPills(); renderBody(); renderList();
});
$("editReset").addEventListener("click", () => {
  if (!current) return;
  delete edits[current.id];
  saveEdits();
  edLines = edParseBody(current.body || "");
  edSel = null;
  $("editStatus").textContent = "Originale ripristinato: questa è di nuovo la versione di partenza.";
  edRender();
  renderCapoPills(); renderBody(); renderList();
});
function downloadFile(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const aEl = document.createElement("a");
  aEl.href = url; aEl.download = name;
  document.body.appendChild(aEl); aEl.click(); aEl.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function exportEdited(format) {
  if (!current) return;
  const modalOpen = !$("editModal").classList.contains("hidden");
  const body = modalOpen ? edSerialize() : bodyOf(current);
  const slug = norm(current.title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || String(current.id);
  if (format === "json") {
    const payload = {
      tipo: "correzione-canzoniere-lalo",
      id: current.id, title: current.title, artist: current.artist || "",
      year: current.year || null, keyName: current.keyName || null,
      body, modificataDa: "Lalo", esportataIl: new Date().toISOString(),
    };
    downloadFile("correzione-" + current.id + "-" + slug + ".json",
      JSON.stringify(payload, null, 2), "application/json");
  } else {
    const head = current.title + " — " + (current.artist || "") +
      (current.year ? " (" + current.year + ")" : "") +
      (current.keyName ? " · Tonalità " + current.keyName : "") +
      "\nScheda corretta da Lalo\n\n";
    downloadFile("correzione-" + current.id + "-" + slug + ".txt", head + body, "text/plain");
  }
}
$("editExport").addEventListener("click", () => exportEdited("json"));
$("editExportTxt").addEventListener("click", () => exportEdited("txt"));
$("exportEditBtn").addEventListener("click", () => exportEdited("json"));
edInitEvents();

/* ---------- scorrimento automatico ---------- */
let scrolling = false;
let lastTs = null;
function step(ts) {
  if (!scrolling) return;
  if (lastTs !== null) {
    const speed = Number($("scrollSpeed").value); // px al secondo
    scroller.scrollTop += (speed * (ts - lastTs)) / 1000;
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
      stopScroll(); return;
    }
  }
  lastTs = ts;
  requestAnimationFrame(step);
}
/* Il pannello Scorri sparisce da solo dopo circa 3 secondi di inattività,
   sempre: anche se Scorri non è mai stato premuto, da fermo e in pausa,
   così non copre le parole mentre Lalo suona. Ricompare solo quando muove
   il mouse (su telefono/tablet senza mouse, con un tocco sullo schermo);
   se il mouse resta fermo, risparisce dopo circa 3 secondi. Mentre il
   mouse è sopra il pannello o sta interagendo (cursore Velocità, click)
   non sparisce sotto le dita: il timer riparte a interazione finita. */
let scrollPanelTimer = null;
let scrollPanelHover = false;   // mouse sopra il pannello
let scrollPanelPressed = false; // pointer premuto sul pannello/slider
function showScrollPanel() {
  $("scrollControls").classList.remove("autohide");
}
function scheduleScrollPanelHide() {
  clearTimeout(scrollPanelTimer);
  if (scrollPanelHover || scrollPanelPressed) return;
  scrollPanelTimer = setTimeout(() => {
    if (!scrollPanelHover && !scrollPanelPressed)
      $("scrollControls").classList.add("autohide");
  }, 3000);
}
function scrollPanelActivity() {
  showScrollPanel();
  scheduleScrollPanelHide();
}
window.addEventListener("mousemove", scrollPanelActivity, { passive: true });
window.addEventListener("touchstart", scrollPanelActivity, { passive: true });
window.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch" || e.pointerType === "pen") scrollPanelActivity();
}, { passive: true });
$("scrollControls").addEventListener("mouseenter", () => {
  scrollPanelHover = true;
  showScrollPanel();
  clearTimeout(scrollPanelTimer);
});
$("scrollControls").addEventListener("mouseleave", () => {
  scrollPanelHover = false;
  scheduleScrollPanelHide();
});
$("scrollControls").addEventListener("pointerdown", () => {
  scrollPanelPressed = true;
  showScrollPanel();
  clearTimeout(scrollPanelTimer);
});
window.addEventListener("pointerup", () => {
  if (!scrollPanelPressed) return;
  scrollPanelPressed = false;
  scheduleScrollPanelHide();
}, { passive: true });
window.addEventListener("pointercancel", () => {
  if (!scrollPanelPressed) return;
  scrollPanelPressed = false;
  scheduleScrollPanelHide();
}, { passive: true });
function stopScroll() {
  scrolling = false; lastTs = null;
  showScrollPanel();
  scheduleScrollPanelHide();
  $("scrollBtn").textContent = "▶ Scorri";
}
$("scrollBtn").addEventListener("click", () => {
  if (scrolling) { stopScroll(); return; }
  scrolling = true; lastTs = null;
  $("scrollBtn").textContent = "❚❚ Pausa";
  showScrollPanel();
  scheduleScrollPanelHide();
  requestAnimationFrame(step);
});
$("scrollSpeed").addEventListener("input", () => {
  $("speedVal").textContent = $("scrollSpeed").value + " px/s";
  scrollPanelActivity();
});
$("topBtn").addEventListener("click", () => { stopScroll(); scroller.scrollTo({ top: 0, behavior: "smooth" }); });

/* ---------- barra laterale destra ---------- */
const bar = $("scrollbar"), thumb = $("scrollThumb");
function updateThumb() {
  const viewH = scroller.clientHeight, total = scroller.scrollHeight;
  if (total <= viewH) { thumb.style.display = "none"; return; }
  thumb.style.display = "block";
  const h = Math.max(44, (viewH / total) * innerHeight);
  const maxTop = innerHeight - h;
  const ratio = scroller.scrollTop / (total - viewH);
  thumb.style.height = h + "px";
  thumb.style.top = (ratio * maxTop) + "px";
}
scroller.addEventListener("scroll", updateThumb, { passive: true });
window.addEventListener("resize", () => { updateThumb(); if (current) reserveChordSpace(); });
let dragging = false;
function barTo(clientY) {
  const viewH = scroller.clientHeight, total = scroller.scrollHeight;
  if (total <= viewH) return;
  const h = thumb.offsetHeight;
  const ratio = Math.min(1, Math.max(0, (clientY - h / 2) / (innerHeight - h)));
  scroller.scrollTop = ratio * (total - viewH);
}
bar.addEventListener("pointerdown", (e) => {
  dragging = true; bar.setPointerCapture(e.pointerId); barTo(e.clientY); e.preventDefault();
});
bar.addEventListener("pointermove", (e) => { if (dragging) barTo(e.clientY); });
bar.addEventListener("pointerup", () => { dragging = false; });
bar.addEventListener("pointercancel", () => { dragging = false; });

load();
