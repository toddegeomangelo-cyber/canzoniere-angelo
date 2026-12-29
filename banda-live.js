"use strict";
/* Banda Live — accompagnamento del brano aperto nel Canzoniere.
   Solo campioni registrati veri, caricati lazy al primo tap su
   «Accompagna / Banda Live» (campioni-banda.json):
   - basso Fashionbass, batteria Big Rusty Drums, elettrica Emilyguitar:
     Karoryfer, CC0
   - piano upright, pad organo, archi sezioni, xilofono: VSCO 2 CE, CC0
   - cori: FluidR3_GM, CC BY 3.0 (via gleitz midi-js-soundfonts)
   Mix: EQ e pan per strumento, riverbero a convoluzione con mandate
   diverse, drive morbido solo sull'elettrica, compressore sul master.
   L'accordo corrente si illumina nel testo a tempo in entrambe le
   modalità, con countdown di battuta (4 pallini + barra di avanzamento).
   Nessun oscillatore spacciato per strumento: se un campione non si
   carica, lo stato lo dichiara e gli altri strumenti suonano.
   API standard (AudioContext, decodeAudioData, fetch, localStorage):
   funziona su iPhone Safari, Chrome e Firefox su Windows. */
(function () {
  var VERSION = "20261229-1055";
  var LS_KEY = "canzoniere-banda-live-v2"; /* v2: nuovi volumi di mix */

  var INSTRUMENTS = [
    { id: "batteria", label: "Batteria", on: true, vol: 0.85 },
    { id: "basso", label: "Basso", on: true, vol: 0.85 },
    { id: "piano", label: "Piano", on: true, vol: 0.7 },
    { id: "pad", label: "Pad", on: true, vol: 0.38 },
    { id: "archi", label: "Archi", on: false, vol: 0.5 },
    { id: "xilofono", label: "Xilofono", on: false, vol: 0.55 },
    { id: "cori", label: "Cori", on: false, vol: 0.42 },
    { id: "elettrica", label: "Elettrica (solo assoli finali)", on: true, vol: 0.85 }
  ];

  var settings = { bpm: 90, style: "morbido", loop: false, countIn: true, mode: "seguimi", inst: {} };
  INSTRUMENTS.forEach(function (i) { settings.inst[i.id] = { on: i.on, vol: i.vol }; });
  try {
    var saved = JSON.parse(localStorage.getItem(LS_KEY) || "null");
    if (saved) {
      if (saved.bpm) settings.bpm = Math.min(160, Math.max(50, saved.bpm));
      if (saved.style) settings.style = saved.style;
      settings.loop = !!saved.loop;
      settings.countIn = saved.countIn !== false;
      if (saved.mode === "automatico" || saved.mode === "seguimi") settings.mode = saved.mode;
      if (saved.inst) INSTRUMENTS.forEach(function (i) {
        if (saved.inst[i.id]) settings.inst[i.id] = {
          on: !!saved.inst[i.id].on,
          vol: Math.min(1, Math.max(0, Number(saved.inst[i.id].vol) || 0))
        };
      });
    }
  } catch (e) { /* localStorage non disponibile: impostazioni di serie */ }
  function saveSettings() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  /* ---------- accordi ---------- */
  var IT = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"];
  var EN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  var IT_IDX = { Do: 0, Re: 2, Mi: 4, Fa: 5, Sol: 7, La: 9, Si: 11 };
  var EN_IDX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function parseRoot(part) {
    var m = part.match(/^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?(.*)$/);
    if (m) return { semi: ((IT_IDX[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0)) % 12 + 12) % 12, suffix: m[3] || "", italian: true };
    m = part.match(/^([A-G])(#|b)?(.*)$/);
    if (m) return { semi: ((EN_IDX[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0)) % 12 + 12) % 12, suffix: m[3] || "", italian: false };
    return null;
  }
  function parseChordB(token) {
    if (!token) return null;
    var slash = String(token).trim().split("/");
    if (slash.length > 2) return null;
    var main = parseRoot(slash[0]);
    if (!main) return null;
    if (!/^(m|maj|min|dim|aug|sus|add)?\d{0,2}(sus\d|add\d{1,2})?\+?$/.test(main.suffix) &&
        !/^(7\+|maj7|m7|m9|9|11|13|6|69|5|4|2|ø7?|°7?|7\/4)$/.test(main.suffix)) return null;
    var bass = null;
    if (slash.length === 2) { bass = parseRoot(slash[1]); if (!bass || bass.suffix) return null; }
    return { semi: main.semi, suffix: main.suffix, italian: main.italian, bassSemi: bass ? bass.semi : null };
  }
  function isMinor(suffix) { return /^m(?!aj)/.test(suffix) || /^min/.test(suffix); }
  function intervals(suffix) {
    var s = suffix || "";
    if (/dim|°/.test(s)) return /7/.test(s) ? [0, 3, 6, 9] : [0, 3, 6];
    if (/aug|\+/.test(s)) return [0, 4, 8];
    if (/sus2/.test(s)) return [0, 2, 7];
    if (/sus/.test(s)) return [0, 5, 7];
    if (s === "5") return [0, 7];
    var base = isMinor(s) ? [0, 3, 7] : [0, 4, 7];
    if (/maj7|maj9/.test(s)) base.push(11);
    else if (/7|9|11|13/.test(s)) base.push(10);
    if (/add9|^9|m9|maj9/.test(s)) base.push(14);
    if (/(^|[^0-9])6/.test(s)) base.push(9);
    return base;
  }
  function appShift() { try { return typeof shift === "number" ? shift : 0; } catch (e) { return 0; } }
  function appNotation() { try { return typeof notation === "string" ? notation : "orig"; } catch (e) { return "orig"; } }
  function chordName(token) {
    var p = parseChordB(token); if (!p) return token;
    var n = appNotation();
    var italian = n === "it" ? true : n === "en" ? false : p.italian;
    var roots = italian ? IT : EN;
    var sh = appShift();
    var out = roots[((p.semi + sh) % 12 + 12) % 12] + p.suffix;
    if (p.bassSemi !== null) out += "/" + roots[((p.bassSemi + sh) % 12 + 12) % 12];
    return out;
  }
  function extractSequence(song) {
    var body = "";
    try { body = typeof bodyOf === "function" ? bodyOf(song) : (song.body || ""); }
    catch (e) { body = song.body || ""; }
    var seq = []; seqWords = [];
    var re = /\[([^\]]+)\]\s*([^\s\[]*)/g, m;
    while ((m = re.exec(body)) !== null) if (parseChordB(m[1])) { seq.push(m[1].trim()); seqWords.push(m[2] || ""); }
    if (seq.length < 2) { /* ripiego dichiarato: righe di soli accordi */
      body.split("\n").forEach(function (line) {
        if (line.includes("[")) return;
        var toks = line.trim().split(/\s+/).filter(Boolean);
        if (toks.length && toks.every(function (t) { return parseChordB(t) || t === "|" || /^x\d+$/.test(t); }))
          toks.forEach(function (t) { if (parseChordB(t)) { seq.push(t); seqWords.push(""); } });
      });
    }
    return seq;
  }

  /* ---------- stato ---------- */
  var ctx = null, master = null, analyser = null;
  var instGain = {}, buffers = {}, readiness = {}; /* id -> {state, ready, total} */
  var samplesLoading = false, samplesLoaded = false, samplesError = null;
  var seq = [], seqWords = [], songId = null, songTitle = "";
  var playing = false, paused = false, finished = false;
  var nextIndex = 0, nextTime = 0, timer = null, uiTimer = null;
  var pausedBar = 0, currentBar = -1, countInBeat = 0, barBeat = 0, barProgress = 0, highlightedIndex = -2;
  var queue = []; /* {index, start, dur, final, countIn} */
  var activeSources = new Set();
  var counters = { notes: {}, electricBars: [], bars: [] };
  /* score-following: posizione dentro il brano selezionato */
  var followPos = 0, followActive = false, micStream = null, micAnalyser = null;
  var detectTimer = null, repeatTimer = null, finalTimer = null;
  var detectedName = "—", detectedConf = 0, micLevel = 0, uncertainSince = 0;
  var voteKey = null, voteCount = 0, lastAdvanceAt = 0, lastTriggerAt = 0;
  var advanceIntervals = [], occMap = [], occSeqKey = "";
  INSTRUMENTS.forEach(function (i) { counters.notes[i.id] = 0; readiness[i.id] = { state: "attesa", ready: 0, total: 0 }; });

  /* ---------- DOM ---------- */
  var sheet, mini, els = {};
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function buildDom() {
    if (sheet) return;
    sheet = el("div", "banda-sheet hidden");
    sheet.id = "bandaSheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "Banda Live, accompagnamento");
    var head = el("div", "banda-head");
    var titles = el("div", "banda-titles");
    titles.appendChild(el("strong", "", "Banda Live"));
    els.songTitle = el("span", "banda-song", "");
    titles.appendChild(els.songTitle);
    head.appendChild(titles);
    els.reduceBtn = el("button", "chip banda-reduce", "Riduci a lato ▸");
    els.closeBtn = el("button", "chip banda-close-big", "Chiudi ×");
    head.appendChild(els.reduceBtn); head.appendChild(els.closeBtn);
    sheet.appendChild(head);

    var modeRow = el("div", "banda-row");
    els.modeSeg = el("div", "segmented banda-modes");
    [["seguimi", "Seguimi mentre suono"], ["automatico", "Automatico BPM"]].forEach(function (pair) {
      var b = el("button", "", pair[1]);
      b.dataset.mode = pair[0];
      if (settings.mode === pair[0]) b.classList.add("active");
      b.addEventListener("click", function () { setMode(pair[0]); });
      els.modeSeg.appendChild(b);
    });
    modeRow.appendChild(els.modeSeg);
    sheet.appendChild(modeRow);

    els.followPanel = el("div", "banda-follow");
    els.micBtn = el("button", "banda-play banda-mic", "🎤 Inizia ad ascoltarmi");
    els.followStop = el("button", "chip banda-stop", "■ Stop totale");
    var micRow = el("div", "banda-row");
    micRow.appendChild(els.micBtn); micRow.appendChild(els.followStop);
    els.followPanel.appendChild(micRow);
    els.detected = el("p", "banda-detected", "Accordo rilevato: —");
    els.followPanel.appendChild(els.detected);
    var meterWrap = el("div", "banda-meterwrap");
    meterWrap.appendChild(el("span", "banda-lab", "Livello mic"));
    els.meter = el("div", "banda-meter");
    els.meterFill = el("div", "banda-meter-fill");
    els.meter.appendChild(els.meterFill);
    meterWrap.appendChild(els.meter);
    els.followPanel.appendChild(meterWrap);
    var navRow = el("div", "banda-row");
    els.prevBtn = el("button", "chip", "‹ Indietro");
    els.nextPosBtn = el("button", "chip", "Avanti ›");
    navRow.appendChild(els.prevBtn); navRow.appendChild(els.nextPosBtn);
    navRow.appendChild(el("span", "banda-note-inline", "o tocca un accordo nel testo: «riprendi da qui»"));
    els.followPanel.appendChild(navRow);
    els.followPanel.appendChild(el("p", "banda-note",
      "Suona tu: col microfono riconosco in che punto del brano sei (finestra di ~8 accordi avanti) " +
      "e la banda ti segue, con assolo e chiusura nel finale. Cuffie consigliate, così il microfono " +
      "sente la tua chitarra e non la banda. Se la posizione è incerta te lo dichiaro e resto fermo: " +
      "correggimi con Avanti/Indietro o toccando l'accordo nel testo."));
    sheet.appendChild(els.followPanel);

    var now = el("div", "banda-now");
    var curWrap = el("div", "banda-curwrap");
    curWrap.appendChild(el("span", "banda-lab", "Accordo"));
    els.cur = el("span", "banda-cur", "—");
    curWrap.appendChild(els.cur);
    var nextWrap = el("div", "banda-nextwrap");
    nextWrap.appendChild(el("span", "banda-lab", "Prossimo"));
    els.next = el("span", "banda-next", "—");
    nextWrap.appendChild(els.next);
    now.appendChild(curWrap); now.appendChild(nextWrap);
    els.pos = el("div", "banda-pos", "");
    now.appendChild(els.pos);
    sheet.appendChild(now);
    var cd = el("div", "banda-countdown");
    cd.setAttribute("aria-label", "Countdown di battuta");
    els.cdLabel = el("span", "banda-cd-label", "Battuta");
    els.cdDots = [];
    for (var di = 0; di < 4; di++) { var dot = el("span", "banda-cd-dot", String(4 - di)); els.cdDots.push(dot); cd.appendChild(dot); }
    els.cdBar = el("div", "banda-cd-bar"); els.cdFill = el("div", "banda-cd-fill");
    els.cdBar.appendChild(els.cdFill);
    cd.insertBefore(els.cdLabel, cd.firstChild); cd.appendChild(els.cdBar);
    sheet.appendChild(cd);
    els.warn = el("p", "banda-warn hidden", "Assolo finale tra 1 battuta");
    sheet.appendChild(els.warn);
    els.status = el("p", "banda-status", "");
    sheet.appendChild(els.status);

    var transport = el("div", "banda-row banda-transport"); els.transport = transport;
    els.playBtn = el("button", "banda-play", "▶ Play");
    els.stopBtn = el("button", "chip banda-stop", "■ Stop");
    els.restartBtn = el("button", "chip", "↺ Riparti");
    els.loopBtn = el("button", "chip", "Loop");
    els.loopBtn.setAttribute("aria-pressed", settings.loop ? "true" : "false");
    els.countBtn = el("button", "chip", "Count-in");
    els.countBtn.setAttribute("aria-pressed", settings.countIn ? "true" : "false");
    [els.playBtn, els.stopBtn, els.restartBtn, els.loopBtn, els.countBtn].forEach(function (b) { transport.appendChild(b); });
    sheet.appendChild(transport);

    var tempo = el("div", "banda-row");
    tempo.appendChild(el("label", "banda-lab", "BPM"));
    els.bpm = document.createElement("input");
    els.bpm.type = "range"; els.bpm.min = "50"; els.bpm.max = "160"; els.bpm.value = String(settings.bpm);
    els.bpm.setAttribute("aria-label", "Velocità in BPM");
    els.bpmVal = el("span", "banda-bpmval", settings.bpm + " BPM");
    els.tapBtn = el("button", "chip", "Tap");
    tempo.appendChild(els.bpm); tempo.appendChild(els.bpmVal); tempo.appendChild(els.tapBtn);
    sheet.appendChild(tempo);

    var styleRow = el("div", "banda-row");
    styleRow.appendChild(el("span", "banda-lab", "Stile"));
    els.styleSeg = el("div", "segmented banda-styles");
    [["morbido", "Morbido"], ["rock", "Rock"], ["ballata", "Ballata"]].forEach(function (pair) {
      var b = el("button", "", pair[1]);
      b.dataset.style = pair[0];
      if (settings.style === pair[0]) b.classList.add("active");
      b.addEventListener("click", function () {
        settings.style = pair[0]; saveSettings();
        els.styleSeg.querySelectorAll("button").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
      els.styleSeg.appendChild(b);
    });
    styleRow.appendChild(els.styleSeg);
    sheet.appendChild(styleRow);

    els.instList = el("div", "banda-instruments");
    INSTRUMENTS.forEach(function (inst) {
      var row = el("div", "banda-inst");
      var lab = el("label", "banda-inst-name");
      var tog = document.createElement("input");
      tog.type = "checkbox"; tog.checked = settings.inst[inst.id].on;
      tog.dataset.inst = inst.id; tog.className = "banda-toggle";
      tog.setAttribute("aria-label", "Accendi o spegni " + inst.label);
      lab.appendChild(tog);
      lab.appendChild(el("span", "", inst.label));
      var dot = el("span", "banda-dot", "○");
      dot.title = "Campioni non ancora caricati";
      lab.appendChild(dot);
      row.appendChild(lab);
      var vol = document.createElement("input");
      vol.type = "range"; vol.min = "0"; vol.max = "100";
      vol.value = String(Math.round(settings.inst[inst.id].vol * 100));
      vol.className = "banda-vol"; vol.dataset.inst = inst.id;
      vol.setAttribute("aria-label", "Volume " + inst.label);
      row.appendChild(vol);
      var prova = el("button", "chip banda-prova", "Prova da solo");
      prova.dataset.inst = inst.id;
      row.appendChild(prova);
      els.instList.appendChild(row);
      tog.addEventListener("change", function () {
        settings.inst[inst.id].on = tog.checked; saveSettings(); applyGain(inst.id);
      });
      vol.addEventListener("input", function () {
        settings.inst[inst.id].vol = Number(vol.value) / 100; saveSettings(); applyGain(inst.id);
      });
      prova.addEventListener("click", function () { provaSolo(inst.id); });
      inst._dot = dot; inst._tog = tog; inst._vol = vol; inst._prova = prova;
    });
    sheet.appendChild(els.instList);

    els.retryBtn = el("button", "chip hidden", "Riprova a caricare i campioni");
    sheet.appendChild(els.retryBtn);
    var note = el("p", "banda-note",
      "«Seguimi mentre suono»: il microfono riconosce la posizione degli accordi nel brano selezionato e la banda interviene da sola. " +
      "«Automatico BPM»: playback a tempo fisso per provare senza microfono, 1 accordo = 1 battuta 4/4, " +
      "con la trasposizione corrente applicata (col capotasto suona la tonalità trasposta, " +
      "sul foglio restano le forme). A fine sequenza: chiusura finale, poi stop o loop. " +
      "L'elettrica suona solo negli assoli finali (4ª battuta di ogni ciclo di 4 e chiusura). " +
      "Spazio = Play/Pausa fuori dai campi. Campioni veri: basso Fashionbass e batteria " +
      "Big Rusty Drums ed elettrica Emilyguitar Karoryfer (CC0); piano upright, pad organo, " +
      "archi e xilofono VSCO 2 CE (CC0); cori FluidR3_GM (CC BY 3.0). Nessun oscillatore: " +
      "se un campione manca, qui sopra lo dichiaro e gli altri strumenti suonano.");
    sheet.appendChild(note);
    document.body.appendChild(sheet);

    mini = el("div", "banda-mini hidden");
    mini.id = "bandaMini";
    mini.setAttribute("role", "region");
    mini.setAttribute("aria-label", "Banda Live, mini-player laterale");
    els.miniTitle = el("span", "banda-mini-title", "Banda Live");
    els.miniCur = el("span", "banda-mini-cur", "—");
    els.miniCd = el("span", "banda-mini-cd", "");
    els.miniInfo = el("span", "banda-mini-info", "");
    els.miniStatus = el("span", "banda-mini-status", "");
    els.miniPlay = el("button", "banda-play banda-mini-play", "🎤 Ascoltami");
    els.miniPlay.setAttribute("aria-label", "Avvia o ferma Banda Live");
    els.miniStop = el("button", "chip", "■ Stop");
    els.miniExpand = el("button", "chip", "Impostazioni");
    els.miniClose = el("button", "chip banda-close-big", "× Chiudi");
    els.miniClose.setAttribute("aria-label", "Chiudi Banda Live e libera il testo");
    [els.miniTitle, els.miniCur, els.miniCd, els.miniInfo, els.miniStatus,
     els.miniPlay, els.miniStop, els.miniExpand, els.miniClose]
      .forEach(function (n) { mini.appendChild(n); });
    document.body.appendChild(mini);

    els.playBtn.addEventListener("click", function () { togglePlay(true); });
    els.miniPlay.addEventListener("click", function () {
      if (settings.mode === "seguimi") { followActive ? stopListening(true) : startListening(); }
      else togglePlay(false);
    });
    els.stopBtn.addEventListener("click", stopAll);
    els.miniStop.addEventListener("click", stopAll);
    els.restartBtn.addEventListener("click", restart);
    els.loopBtn.addEventListener("click", function () {
      settings.loop = !settings.loop; saveSettings();
      els.loopBtn.setAttribute("aria-pressed", settings.loop ? "true" : "false");
    });
    els.countBtn.addEventListener("click", function () {
      settings.countIn = !settings.countIn; saveSettings();
      els.countBtn.setAttribute("aria-pressed", settings.countIn ? "true" : "false");
    });
    els.bpm.addEventListener("input", function () {
      settings.bpm = Number(els.bpm.value); saveSettings();
      els.bpmVal.textContent = settings.bpm + " BPM";
    });
    var taps = [];
    els.tapBtn.addEventListener("click", function () {
      var nowT = performance.now();
      taps = taps.filter(function (t) { return nowT - t < 2500; });
      taps.push(nowT);
      if (taps.length >= 2) {
        var iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
        settings.bpm = Math.min(160, Math.max(50, Math.round(60000 / iv)));
        els.bpm.value = String(settings.bpm);
        els.bpmVal.textContent = settings.bpm + " BPM";
        saveSettings();
      }
    });
    els.reduceBtn.addEventListener("click", showMini);
    els.closeBtn.addEventListener("click", closePanel);
    els.miniExpand.addEventListener("click", showSheet);
    els.miniClose.addEventListener("click", closePanel);
    els.retryBtn.addEventListener("click", function () { loadSamples(true); });
    els.micBtn.addEventListener("click", function () { followActive ? stopListening(true) : startListening(); });
    els.followStop.addEventListener("click", stopAll);
    els.prevBtn.addEventListener("click", function () { manualMove(-1); });
    els.nextPosBtn.addEventListener("click", function () { manualMove(1); });
    var songBodyEl = document.getElementById("songBody");
    if (songBodyEl) songBodyEl.addEventListener("click", function (e) {
      if (!panelOpen() || settings.mode !== "seguimi") return;
      var seg = e.target.closest ? e.target.closest(".seg") : null;
      if (seg && seg.dataset.bandaIdx !== undefined && seg.dataset.bandaIdx !== "") {
        setPosition(Number(seg.dataset.bandaIdx), "manuale");
        setStatus("Riprendo da qui: " + chordName(seq[followPos]) + " (posizione " + (followPos + 1) + " di " + seq.length + ").");
      }
    });
    ["mousemove", "touchstart", "pointerdown"].forEach(function (ev) {
      window.addEventListener(ev, miniActivity, { passive: true });
    });
  }

  var miniTimer = null;
  function miniActivity() {
    /* Il mini-player laterale non sparisce mai da solo: al massimo si
       attenua mentre suona, così «× Chiudi» resta sempre raggiungibile
       e il testo resta leggibile. Mouse/tocco lo riporta pieno. */
    if (!mini || mini.classList.contains("hidden")) return;
    mini.classList.remove("autohide");
    clearTimeout(miniTimer);
    if (playing || followActive) miniTimer = setTimeout(function () {
      if ((playing || followActive) && !mini.classList.contains("hidden")) mini.classList.add("autohide");
    }, 4000);
  }
  function showSheet() {
    buildDom();
    sheet.classList.remove("hidden"); mini.classList.add("hidden");
    updateUi();
  }
  function showMini() {
    buildDom();
    sheet.classList.add("hidden"); mini.classList.remove("hidden");
    mini.classList.remove("autohide");
    updateUi(); miniActivity();
  }
  function closePanel() {
    stopAll();
    if (sheet) sheet.classList.add("hidden");
    if (mini) mini.classList.add("hidden");
    highlightPosition();
  }
  function panelOpen() {
    return sheet && (!sheet.classList.contains("hidden") || !mini.classList.contains("hidden"));
  }

  /* ---------- audio ---------- */
  function ensureCtx() {
    if (!ctx) {
      var AC = window.AudioContext;
      if (!AC) { setStatus("Questo browser non ha AudioContext: Banda Live non può suonare qui."); return null; }
      ctx = new AC({ latencyHint: "interactive" });
      master = ctx.createGain(); master.gain.value = 0.92;
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 3;
      comp.attack.value = 0.003; comp.release.value = 0.18;
      analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      master.connect(comp); comp.connect(analyser); analyser.connect(ctx.destination);
      /* riverbero stanza: risposta all'impulso generata (effetto, non strumento) */
      var verb = ctx.createConvolver();
      var irLen = Math.floor(ctx.sampleRate * 1.7);
      var ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (var ch = 0; ch < 2; ch++) {
        var d = ir.getChannelData(ch);
        for (var i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.6);
      }
      verb.buffer = ir;
      var verbGain = ctx.createGain(); verbGain.gain.value = 0.55;
      verb.connect(verbGain); verbGain.connect(master);
      var MIX = {
        batteria: { hp: 35, pan: 0, verb: 0.07 },
        basso: { hp: 32, pan: 0, verb: 0.015 },
        piano: { hp: 90, pan: -0.14, verb: 0.16 },
        pad: { hp: 140, pan: 0.12, verb: 0.24 },
        archi: { hp: 110, pan: -0.18, verb: 0.28 },
        xilofono: { hp: 500, pan: 0.24, verb: 0.18 },
        cori: { hp: 160, pan: 0.16, verb: 0.3 },
        elettrica: { hp: 110, pan: 0.08, verb: 0.12 }
      };
      INSTRUMENTS.forEach(function (inst) {
        var mix = MIX[inst.id] || {};
        var hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = mix.hp || 60;
        var head = hp;
        if (inst.id === "elettrica") { /* drive morbido + cassa, come un ampli vero */
          var shaper = ctx.createWaveShaper();
          var curve = new Float32Array(512);
          for (var k = 0; k < 512; k++) { var x = k / 256 - 1; curve[k] = Math.tanh(2.4 * x); }
          shaper.curve = curve; shaper.oversample = "2x";
          var cab = ctx.createBiquadFilter(); cab.type = "lowpass"; cab.frequency.value = 5200;
          hp.connect(shaper); shaper.connect(cab); head = cab;
        }
        var g = ctx.createGain();
        head.connect(g);
        var out = g;
        if (ctx.createStereoPanner) {
          var pan = ctx.createStereoPanner(); pan.pan.value = mix.pan || 0;
          g.connect(pan); out = pan;
        }
        out.connect(master);
        var send = ctx.createGain(); send.gain.value = mix.verb || 0.1;
        out.connect(send); send.connect(verb);
        instGain[inst.id] = g;
        inst._input = hp;
        applyGain(inst.id);
      });
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  function applyGain(id) {
    if (!ctx || !instGain[id]) return;
    var s = settings.inst[id];
    var target = s.on ? s.vol : 0;
    /* effetto immediato anche sulle note già in suono */
    instGain[id].gain.setTargetAtTime(target, ctx.currentTime, 0.015);
  }
  function b64ToBuffer(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  function decode(buf) {
    return new Promise(function (resolve, reject) {
      var p;
      try { p = ctx.decodeAudioData(buf, resolve, reject); }
      catch (e) { reject(e); return; }
      if (p && p.catch) p.catch(function () {}); /* callback già gestisce */
    });
  }
  function loadSamples(force) {
    if (samplesLoading || (samplesLoaded && !force)) return;
    if (!ensureCtx()) return;
    samplesLoading = true; samplesError = null;
    if (els.retryBtn) els.retryBtn.classList.add("hidden");
    setStatus("Carico i campioni veri (solo ora, al primo tap)…");
    updateUi();
    fetch("campioni-banda.json?v=" + VERSION)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (data) {
        var jobs = [];
        INSTRUMENTS.forEach(function (inst) {
          var pack = (data.samples || {})[inst.id] || {};
          var anchors = Object.keys(pack);
          buffers[inst.id] = {};
          readiness[inst.id] = { state: "carico", ready: 0, total: anchors.length };
          anchors.forEach(function (anchor) {
            jobs.push(decode(b64ToBuffer(pack[anchor])).then(function (audioBuf) {
              buffers[inst.id][anchor] = audioBuf;
              readiness[inst.id].ready++;
            }).catch(function () { /* dichiarato sotto */ }));
          });
        });
        return Promise.all(jobs);
      })
      .then(function () {
        samplesLoading = false; samplesLoaded = true;
        var missing = [];
        INSTRUMENTS.forEach(function (inst) {
          var r = readiness[inst.id];
          r.state = r.ready === 0 ? "manca" : (r.ready < r.total ? "parziale" : "pronto");
          if (r.state !== "pronto") missing.push(inst.label + " (" + r.ready + "/" + r.total + ")");
        });
        if (missing.length === INSTRUMENTS.length) {
          samplesError = "Nessun campione caricato";
          setStatus("Campioni non caricati: controlla la connessione e tocca «Riprova a caricare i campioni». Niente suoni finti al loro posto.");
          els.retryBtn.classList.remove("hidden");
        } else if (missing.length) {
          setStatus("Pronta, ma questi campioni mancano in parte: " + missing.join(", ") + ". Gli altri strumenti suonano.");
        } else {
          setStatus(settings.mode === "seguimi"
            ? "Campioni veri pronti. Tocca «Ascoltami» e suona."
            : "Campioni veri pronti. Tocca Play: la banda segue gli accordi del brano.");
        }
        updateUi();
      })
      .catch(function (err) {
        samplesLoading = false; samplesLoaded = false;
        samplesError = String(err && err.message || err);
        INSTRUMENTS.forEach(function (inst) { readiness[inst.id].state = "manca"; });
        setStatus("Campioni non caricati (" + samplesError + "): controlla la connessione e tocca «Riprova a caricare i campioni». Niente suoni finti al loro posto.");
        if (els.retryBtn) els.retryBtn.classList.remove("hidden");
        updateUi();
      });
  }
  function nearestBuffer(id, midi) {
    var pack = buffers[id];
    if (!pack) return null;
    var anchors = Object.keys(pack).map(Number);
    if (!anchors.length) return null;
    var best = anchors[0];
    anchors.forEach(function (a) { if (Math.abs(a - midi) < Math.abs(best - midi)) best = a; });
    return { buffer: pack[best], anchor: best };
  }
  function playNote(id, midi, when, dur, velocity, opts) {
    opts = opts || {};
    var found = nearestBuffer(id, midi);
    if (!found || !ctx) return false;
    var src = ctx.createBufferSource();
    src.buffer = found.buffer;
    var rate = Math.pow(2, (midi - found.anchor) / 12);
    if (opts.bendFrom) { /* bending: parte sotto e sale alla nota */
      src.playbackRate.setValueAtTime(rate * Math.pow(2, opts.bendFrom / 12), when);
      src.playbackRate.exponentialRampToValueAtTime(rate, when + (opts.bendTime || 0.14));
    } else {
      src.playbackRate.value = rate;
    }
    if (opts.loop && found.buffer.duration / rate < dur) { src.loop = true; src.loopStart = Math.min(0.6, found.buffer.duration * 0.25); src.loopEnd = Math.max(src.loopStart + 0.2, found.buffer.duration - 0.5); }
    var g = ctx.createGain();
    var peak = velocity == null ? 0.8 : velocity;
    var attack = opts.attack == null ? 0.005 : opts.attack;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
    var end = when + dur;
    if (opts.sustain) {
      g.gain.setValueAtTime(Math.max(0.0002, peak), Math.max(when + attack, end - 0.18));
      g.gain.exponentialRampToValueAtTime(0.0001, end);
    } else {
      g.gain.exponentialRampToValueAtTime(0.0001, end);
    }
    src.connect(g);
    g.connect(opts.dest || (INSTRUMENTS.filter(function (i) { return i.id === id; })[0] || {})._input || instGain[id]);
    src.start(when);
    try { src.stop(end + 0.05); } catch (e) {}
    activeSources.add(src);
    src.onended = function () { activeSources.delete(src); };
    counters.notes[id]++;
    return true;
  }
  function stopSources() {
    activeSources.forEach(function (s) { try { s.stop(); } catch (e) {} });
    activeSources.clear();
  }

  /* ---------- arrangiamento ---------- */
  function chordTones(token, baseMidi) {
    var p = parseChordB(token);
    var root = baseMidi + ((p.semi + appShift()) % 12);
    if (root > baseMidi + 6) root -= 12;
    return intervals(p.suffix).map(function (iv) { return root + iv; });
  }
  function rootMidi(token, baseMidi) {
    var p = parseChordB(token);
    var semi = p.bassSemi !== null ? p.bassSemi : p.semi;
    return baseMidi + ((semi + appShift()) % 12);
  }
  function scheduleBar(index, when, isFinal, opts) {
    opts = opts || {};
    var beat = opts.beat || 60 / settings.bpm;
    var barDur = beat * 4;
    var token = seq[Math.min(index, seq.length - 1)];
    var style = settings.style;
    var tones = chordTones(token, 60);
    var bassRoot = rootMidi(token, 36);
    var p = parseChordB(token);
    var fifth = bassRoot + 7;
    function drum(midi, step, vel) { playNote("batteria", midi, when + step * beat / 2, 0.5, vel); }
    function bass(midi, step, durBeats, vel) { playNote("basso", midi, when + step * beat / 2, durBeats * beat, vel); }
    function chordNotes(id, base, at, dur, vel, sustain, attack) {
      chordTones(token, base).forEach(function (midi, i) {
        /* strum/arpeggio leggero: note non perfettamente insieme */
        playNote(id, midi, at + i * 0.012, dur, vel * (1 - i * 0.07),
          { sustain: sustain, attack: attack, loop: sustain });
      });
    }
    if (opts.sparse && !isFinal) {
      bass(bassRoot, 0, 3.8, 0.85);
      chordNotes("piano", 60, when, barDur * 0.9, 0.45, false);
      chordNotes("pad", 57, when, barDur, 0.42, true, 0.3);
      chordNotes("archi", 60, when, barDur, 0.34, true, 0.4);
    } else if (isFinal) {
      drum(49, 0, 0.75); drum(36, 0, 1); drum(43, 4, 0.7); drum(45, 5, 0.7); drum(47, 6, 0.8); drum(38, 7, 0.6);
      bass(bassRoot, 0, 3.8, 0.95);
      chordNotes("piano", 60, when, barDur, 0.5, false);
      chordNotes("pad", 57, when, barDur, 0.4, true, 0.25);
      chordNotes("archi", 60, when, barDur, 0.4, true, 0.3);
      chordNotes("cori", 62, when, barDur, 0.4, true, 0.35);
    } else if (style === "rock") {
      [0, 4, 6].forEach(function (s) { drum(36, s, 0.95); });
      [2, 6].forEach(function (s) { drum(38, s, 0.9); });
      if (index % 4 === 0) drum(49, 0, 0.5);
      for (var s1 = 0; s1 < 8; s1++) drum(s1 === 7 ? 46 : 42, s1, s1 % 2 ? 0.32 : 0.45);
      for (var s2 = 0; s2 < 8; s2++) bass(s2 % 4 === 2 ? bassRoot + 12 : bassRoot, s2, 0.45, 0.8);
      [0, 3, 4, 6].forEach(function (s) { chordNotes("piano", 60, when + s * beat / 2, beat * 0.9, 0.42, false); });
      chordNotes("pad", 57, when, barDur, 0.34, true, 0.2);
      chordNotes("archi", 60, when, barDur, 0.36, true, 0.25);
      chordNotes("cori", 62, when, barDur, 0.36, true, 0.3);
      [0, 2, 4, 6].forEach(function (s, i) {
        playNote("xilofono", chordTones(token, 72)[i % tones.length], when + s * beat / 2, beat, 0.4);
      });
    } else if (style === "ballata") {
      drum(36, 0, 0.8); drum(38, 4, 0.65);
      [0, 2, 4, 6].forEach(function (s) { drum(51, s, 0.34); });
      bass(bassRoot, 0, 1.9, 0.9); bass(fifth, 4, 1.9, 0.8);
      var arp = chordTones(token, 60).concat([chordTones(token, 60)[0] + 12]);
      for (var s3 = 0; s3 < 8; s3++)
        playNote("piano", arp[s3 % arp.length], when + s3 * beat / 2, beat * 1.1, 0.45);
      chordNotes("pad", 57, when, barDur, 0.4, true, 0.3);
      chordNotes("archi", 60, when, barDur, 0.42, true, 0.35);
      chordNotes("cori", 62, when, barDur, 0.4, true, 0.4);
      [2, 6].forEach(function (s, i) {
        playNote("xilofono", chordTones(token, 72)[(i + 1) % tones.length], when + s * beat / 2, beat * 1.4, 0.42);
      });
    } else { /* morbido */
      drum(36, 0, 0.85); drum(36, 4, 0.7);
      drum(38, 2, 0.6); drum(38, 6, 0.6);
      for (var s4 = 0; s4 < 8; s4++) drum(s4 === 7 ? 46 : 42, s4, s4 % 2 ? 0.22 : 0.34);
      bass(bassRoot, 0, 1.8, 0.9); bass(fifth, 4, 1.8, 0.78);
      chordNotes("piano", 60, when, beat * 1.9, 0.48, false);
      chordNotes("piano", 60, when + beat * 2, beat * 1.9, 0.42, false);
      chordNotes("pad", 57, when, barDur, 0.42, true, 0.3);
      chordNotes("archi", 60, when, barDur, 0.4, true, 0.35);
      chordNotes("cori", 62, when, barDur, 0.38, true, 0.4);
      [0, 4].forEach(function (s, i) {
        playNote("xilofono", chordTones(token, 72)[i % tones.length], when + s * beat / 2, beat * 1.6, 0.4);
      });
    }
    /* Elettrica: solo 4ª battuta di ogni ciclo di 4 e chiusura finale */
    if (opts.swell && !isFinal) {
      drum(43, 4, 0.65); drum(45, 5, 0.65); drum(47, 6, 0.75); drum(38, 7, 0.55);
      chordNotes("archi", 60, when, barDur, 0.5, true, 0.2);
      chordNotes("cori", 62, when, barDur, 0.48, true, 0.25);
    }
    var soloBar = isFinal || opts.forceSolo || index % 4 === 3;
    if (soloBar) {
      counters.electricBars.push(isFinal ? "finale" : index);
      var scale = isMinor(p.suffix) ? [0, 3, 5, 7, 10, 12] : [0, 2, 4, 7, 9, 12];
      var leadRoot = 64 + ((p.semi + appShift()) % 12);
      if (leadRoot > 70) leadRoot -= 12;
      var phrase = isFinal ? [4, 3, 2, 3, 4, 5] : [2, 3, 4, 3, 4, 5, 4, 3];
      phrase.forEach(function (deg, i) {
        var at = when + i * (barDur / phrase.length);
        var dur = barDur / phrase.length * (i === phrase.length - 1 ? 1.6 : 1.05);
        playNote("elettrica", leadRoot + scale[deg], at, dur, 0.75,
          { bendFrom: i % 3 === 1 ? -1 : 0, bendTime: 0.13 });
      });
    }
    counters.bars.push({ index: index, chord: chordName(token), final: !!isFinal });
    queue.push({ index: index, start: when, dur: barDur, final: !!isFinal, countIn: false });
  }
  function scheduleCountIn(when) {
    var beat = 60 / settings.bpm;
    for (var i = 0; i < 4; i++)
      playNote("batteria", i === 0 ? 36 : 42, when + i * beat, 0.4, i === 0 ? 0.9 : 0.55);
    queue.push({ index: -1, start: when, dur: beat * 4, final: false, countIn: true });
  }

  /* ---------- trasporto ---------- */
  function schedulerTick() {
    if (!playing) return;
    while (nextTime < ctx.currentTime + 0.16) {
      if (nextIndex < seq.length) {
        scheduleBar(nextIndex, nextTime, false);
        nextIndex++; nextTime += 240 / settings.bpm;
      } else if (nextIndex === seq.length) {
        scheduleBar(seq.length - 1, nextTime, true);
        nextIndex++; nextTime += 240 / settings.bpm;
      } else if (settings.loop) {
        nextIndex = 0;
      } else {
        break;
      }
    }
  }
  function startFrom(bar) {
    if (!ensureCtx() || !seq.length) return;
    stopSources();
    queue = [];
    finished = false; paused = false; playing = true;
    nextIndex = bar;
    nextTime = ctx.currentTime + 0.08;
    if (settings.countIn && bar === 0) {
      scheduleCountIn(nextTime);
      nextTime += 240 / settings.bpm;
    }
    clearInterval(timer);
    timer = setInterval(schedulerTick, 30);
    schedulerTick();
    startUiLoop();
    updateUi();
  }
  function togglePlay(fromSheet) {
    if (!ensureCtx()) return;
    if (playing) { pause(); return; }
    if (!seq.length) { setStatus("Nessun accordo tra parentesi quadre in questo brano: la banda non ha una sequenza da seguire."); return; }
    if (!samplesLoaded) { loadSamples(false); setStatus("Aspetta un attimo: sto caricando i campioni veri, poi tocca Play."); return; }
    startFrom(paused ? pausedBar : 0);
    if (fromSheet) showMini();
  }
  function pause() {
    if (!playing) return;
    var nowT = ctx.currentTime;
    var cur = queue.filter(function (q) { return !q.countIn && q.start <= nowT && nowT < q.start + q.dur; })[0];
    pausedBar = cur ? Math.min(cur.index, seq.length - 1) : Math.min(nextIndex, seq.length - 1);
    if (cur && cur.final) pausedBar = 0;
    playing = false; paused = true;
    clearInterval(timer); stopSources(); queue = [];
    updateUi();
  }
  function stopAll() {
    if (followActive || micStream) stopListening(false);
    clearTimeout(finalTimer);
    playing = false; paused = false; finished = false;
    pausedBar = 0; currentBar = -1; countInBeat = 0; barBeat = 0; barProgress = 0;
    clearInterval(timer);
    if (ctx) stopSources();
    queue = [];
    updateUi();
  }
  function restart() {
    if (!seq.length) return;
    if (!samplesLoaded) { loadSamples(false); return; }
    startFrom(0);
    showMini();
  }
  function finishNatural() {
    playing = false; paused = false; finished = true; pausedBar = 0;
    clearInterval(timer);
    setStatus(settings.loop ? "" : "Fine: chiusura suonata. Tocca Play per ripartire dall'inizio.");
    updateUi();
  }

  /* ---------- prova da solo ---------- */
  function provaSolo(id) {
    if (!ensureCtx()) return;
    if (!samplesLoaded) { loadSamples(false); setStatus("Carico i campioni veri: tra un attimo riprova «Prova da solo»."); return; }
    if (readiness[id].state === "manca") {
      setStatus("Campione " + id + " non caricato: niente suono finto al suo posto. Tocca «Riprova a caricare i campioni».");
      els.retryBtn.classList.remove("hidden");
      return;
    }
    var token = seq.length ? seq[Math.max(0, Math.min(currentBar < 0 ? 0 : currentBar, seq.length - 1))] : "Lam";
    var t = ctx.currentTime + 0.03;
    var dest = ctx.createGain();
    dest.gain.value = Math.max(0.25, settings.inst[id].vol);
    dest.connect(master);
    var opts = { dest: dest };
    if (id === "batteria") {
      playNote(id, 36, t, 0.5, 1, opts); playNote(id, 38, t + 0.28, 0.5, 0.95, opts);
      playNote(id, 42, t + 0.56, 0.4, 0.7, opts); playNote(id, 47, t + 0.84, 0.6, 0.85, opts);
    } else if (id === "basso") {
      var r = rootMidi(token, 36);
      playNote(id, r, t, 0.55, 0.95, opts); playNote(id, r + 7, t + 0.4, 0.55, 0.85, opts);
      playNote(id, r + 12, t + 0.8, 0.7, 0.9, opts);
    } else if (id === "elettrica") {
      var p = parseChordB(token);
      var scale = isMinor(p.suffix) ? [0, 3, 5, 7, 10, 12] : [0, 2, 4, 7, 9, 12];
      var leadRoot = 64 + ((p.semi + appShift()) % 12); if (leadRoot > 70) leadRoot -= 12;
      [2, 3, 4, 5].forEach(function (deg, i) {
        playNote(id, leadRoot + scale[deg], t + i * 0.3, 0.42, 0.8,
          { dest: dest, bendFrom: i === 1 ? -1 : 0, bendTime: 0.13 });
      });
    } else if (id === "xilofono") {
      chordTones(token, 72).forEach(function (midi, i) {
        playNote(id, midi, t + i * 0.24, 0.7, 0.75, opts);
      });
    } else {
      var base = id === "pad" ? 57 : id === "cori" ? 62 : 60;
      chordTones(token, base).forEach(function (midi) {
        playNote(id, midi, t, 1.7, 0.55, { dest: dest, sustain: true, attack: 0.25, loop: true });
      });
    }
    setStatus("Prova da solo: " + id + " su " + chordName(token) + " (campione vero).");
  }


  /* ---------- score-following: seguimi mentre suono ---------- */
  function estBarDur() {
    if (!advanceIntervals.length) return 240 / settings.bpm;
    var sorted = advanceIntervals.slice().sort(function (a, b) { return a - b; });
    var med = sorted[Math.floor(sorted.length / 2)];
    return Math.min(6, Math.max(1.2, med));
  }
  function remaining() { return seq.length - 1 - followPos; }
  function isSoloPos(pos) { return pos % 4 === 3 || (seq.length - 1 - pos) < 4; }
  function triggerPosition() {
    if (!ctx || !seq.length) return;
    var dur = estBarDur();
    var rem = remaining();
    stopSources();
    queue = queue.filter(function (q) { return q.start > ctx.currentTime; });
    scheduleBar(followPos, ctx.currentTime + 0.03, rem === 0, {
      beat: dur / 4,
      sparse: followPos < 2 && rem >= 4,
      swell: rem > 0 && rem <= 4,
      forceSolo: rem < 4
    });
    lastTriggerAt = performance.now();
    startUiLoop();
  }
  function setPosition(pos, source) {
    if (!seq.length) return;
    pos = Math.max(0, Math.min(seq.length - 1, pos));
    var nowT = performance.now();
    if (source !== "inizio" && pos !== followPos && lastAdvanceAt) {
      var iv = (nowT - lastAdvanceAt) / 1000;
      if (iv > 0.6 && iv < 8) {
        advanceIntervals.push(iv);
        if (advanceIntervals.length > 4) advanceIntervals.shift();
      }
    }
    followPos = pos;
    lastAdvanceAt = nowT;
    voteKey = null; voteCount = 0;
    clearTimeout(finalTimer);
    if (followActive || source === "manuale" || source === "test") {
      if (samplesLoaded) triggerPosition();
    }
    if (remaining() === 0 && (followActive || source === "test")) {
      setStatus("Ultimo accordo: assolo di risoluzione e chiusura…");
      finalTimer = setTimeout(function () {
        finished = true;
        stopListening(false);
        stopSources();
        setStatus("Fine del brano: chiusura suonata, banda ferma. Tocca «Inizia ad ascoltarmi» per ricominciare.");
        updateUi();
      }, Math.round(estBarDur() * 1000));
    }
    highlightPosition();
    updateUi();
  }
  function manualMove(delta) {
    ensureCtx();
    if (!samplesLoaded) { loadSamples(false); setStatus("Carico i campioni veri, poi ti seguo."); }
    setPosition(followPos + delta, "manuale");
    setStatus("Posizione corretta a mano: " + chordName(seq[followPos]) +
      " (" + (followPos + 1) + " di " + seq.length + ")" +
      (seqWords[followPos] ? " su «" + seqWords[followPos] + "»" : "") + ".");
  }
  function chordKey(token) {
    var p = parseChordB(token);
    /* estensione inclusa: Rem e Rem7 sono posizioni diverse nel brano */
    return p ? ((p.semi + appShift()) % 12) + ":" + p.suffix.replace(/^min/, "m") : "?";
  }
  /* Nucleo di avanzamento, usato sia dal microfono sia dal test iniettato.
     Finestra attesa ~8 posizioni avanti; salto indietro tollerato con
     più voti (ripetizioni); stesso accordo = resto qui. */
  function processDetection(token, confidence, level) {
    detectedName = chordName(token); detectedConf = confidence; micLevel = level;
    if (!seq.length || confidence < 0.45) {
      if (level > 0.02 && confidence < 0.45) {
        if (!uncertainSince) uncertainSince = performance.now();
        else if (performance.now() - uncertainSince > 2500)
          setStatus("Posizione incerta: sento suonare ma non riconosco bene l'accordo, resto su " +
            chordName(seq[followPos]) + ". Correggimi con Avanti/Indietro o tocca l'accordo nel testo.");
      }
      updateDetectedUi();
      return false;
    }
    uncertainSince = 0;
    var key = chordKey(token);
    if (key === chordKey(seq[followPos])) { voteKey = null; voteCount = 0; updateDetectedUi(); return false; }
    var target = -1, back = false;
    for (var i = followPos + 1; i <= Math.min(seq.length - 1, followPos + 8); i++)
      if (chordKey(seq[i]) === key) { target = i; break; }
    if (target < 0)
      for (var j = followPos - 1; j >= Math.max(0, followPos - 8); j--)
        if (chordKey(seq[j]) === key) { target = j; back = true; break; }
    if (target < 0) { updateDetectedUi(); return false; }
    if (voteKey === target) voteCount++; else { voteKey = target; voteCount = 1; }
    var needed = back ? 4 : 2;
    updateDetectedUi();
    if (voteCount < needed) return false;
    setPosition(target, "microfono");
    if (remaining() > 0)
      setStatus("Ti seguo: sei su " + chordName(seq[followPos]) + " (" + (followPos + 1) + " di " + seq.length + ")" +
        (seqWords[followPos] ? " su «" + seqWords[followPos] + "»" : "") +
        (back ? " — salto indietro riconosciuto." : "."));
    return true;
  }
  function updateDetectedUi() {
    if (!els.detected) return;
    els.detected.textContent = "Accordo rilevato: " + detectedName +
      " · confidenza " + Math.round(detectedConf * 100) + "%" +
      (followActive ? " · ascolto attivo" : "");
    if (els.meterFill) els.meterFill.style.width = Math.min(100, Math.round(micLevel * 400)) + "%";
  }
  function chromaFromMic() {
    var fft = new Float32Array(micAnalyser.frequencyBinCount);
    micAnalyser.getFloatFrequencyData(fft);
    var time = new Float32Array(micAnalyser.fftSize);
    micAnalyser.getFloatTimeDomainData(time);
    var sum = 0;
    for (var i = 0; i < time.length; i++) sum += time[i] * time[i];
    var level = Math.sqrt(sum / time.length);
    var chroma = new Array(12).fill(0);
    var binHz = ctx.sampleRate / micAnalyser.fftSize;
    for (var b = 1; b < fft.length; b++) {
      var freq = b * binHz;
      if (freq < 75 || freq > 2400) continue;
      var mag = Math.pow(10, fft[b] / 20);
      if (!isFinite(mag)) continue;
      var midi = Math.round(69 + 12 * Math.log2(freq / 440));
      chroma[((midi % 12) + 12) % 12] += mag;
    }
    var max = Math.max.apply(null, chroma.concat([0.000001]));
    return { chroma: chroma.map(function (v) { return v / max; }), level: level };
  }
  function templateScore(chroma, token) {
    var p = parseChordB(token);
    var root = ((p.semi + appShift()) % 12 + 12) % 12;
    var ivs = intervals(p.suffix);
    var dot = 0, norm = 0;
    ivs.forEach(function (iv, idx) {
      var w = idx === 0 ? 1 : 0.8;
      dot += w * chroma[(root + iv) % 12];
      norm += w * w;
    });
    return dot / Math.sqrt(norm);
  }
  function detectFrame() {
    if (!followActive || !micAnalyser) return;
    var data = chromaFromMic();
    micLevel = data.level;
    if (data.level < 0.012) { updateDetectedUi(); return; }
    var seen = {}, best = null, bestScore = 0, second = 0;
    var from = Math.max(0, followPos - 8), to = Math.min(seq.length - 1, followPos + 8);
    for (var i = from; i <= to; i++) {
      var k = chordKey(seq[i]);
      if (seen[k]) continue;
      seen[k] = true;
      var sc = templateScore(data.chroma, seq[i]);
      if (sc > bestScore) { second = bestScore; bestScore = sc; best = seq[i]; }
      else if (sc > second) second = sc;
    }
    if (!best) return;
    var conf = Math.max(0, Math.min(1, bestScore - Math.max(0, second - 0.25)));
    processDetection(best, conf, data.level);
  }
  function startListening() {
    buildDom();
    ensureCtx(); /* audio nel tap, prima di chiedere il microfono */
    if (!syncSong() || !seq.length) {
      setStatus("Apri un brano con accordi: la banda segue la sua sequenza.");
      return;
    }
    if (!samplesLoaded) loadSamples(false);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Questo browser non dà accesso al microfono qui. Su Firefox Windows serve https e il permesso microfono; intanto usa «Automatico BPM».");
      return;
    }
    setStatus("Chiedo il permesso microfono… Su Firefox Windows: lucchetto nella barra indirizzi → Permessi → Microfono → Consenti (e in Windows: Impostazioni → Privacy → Microfono).");
    var constraints = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
    navigator.mediaDevices.getUserMedia(constraints)
      .catch(function () { return navigator.mediaDevices.getUserMedia({ audio: true }); })
      .then(function (stream) {
        micStream = stream;
        var src = ctx.createMediaStreamSource(stream);
        micAnalyser = ctx.createAnalyser();
        micAnalyser.fftSize = 8192;
        micAnalyser.smoothingTimeConstant = 0.55;
        src.connect(micAnalyser); /* solo analisi, niente rientro in cassa */
        followActive = true; finished = false;
        clearInterval(detectTimer); clearInterval(repeatTimer);
        detectTimer = setInterval(detectFrame, 130);
        repeatTimer = setInterval(function () {
          if (followActive && remaining() > 0 && samplesLoaded &&
              performance.now() - lastTriggerAt > estBarDur() * 1000) triggerPosition();
        }, 300);
        setPosition(followPos, "inizio");
        if (samplesLoaded) triggerPosition();
        setStatus("Ti ascolto: suona, seguo gli accordi del brano. Sei su " + chordName(seq[followPos]) +
          " (" + (followPos + 1) + " di " + seq.length + "). Cuffie consigliate.");
        showMini();
        updateUi();
      })
      .catch(function (err) {
        followActive = false;
        setStatus("Microfono non concesso (" + (err && err.name || err) + "). Su Firefox Windows: lucchetto nella barra indirizzi → Permessi → Microfono → Consenti, poi ricarica; controlla anche Impostazioni Windows → Privacy → Microfono. Su iPhone: consenti il microfono quando Safari lo chiede. Senza microfono puoi usare «Automatico BPM».");
        updateUi();
      });
  }
  function stopListening(announce) {
    followActive = false;
    clearInterval(detectTimer); clearInterval(repeatTimer); clearTimeout(finalTimer);
    if (micStream) { micStream.getTracks().forEach(function (t) { t.stop(); }); micStream = null; }
    micAnalyser = null; micLevel = 0;
    if (announce) { stopSources(); setStatus("Ascolto fermato. Posizione tenuta: " + (seq.length ? chordName(seq[followPos]) : "—") + "."); }
    updateDetectedUi();
    updateUi();
  }
  function setMode(mode) {
    settings.mode = mode; saveSettings();
    if (mode === "automatico") stopListening(false);
    else if (playing) pause();
    if (els.modeSeg) els.modeSeg.querySelectorAll("button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.mode === mode);
    });
    highlightPosition();
    updateUi();
  }
  /* evidenzia «sei qui» + prossimo nel testo, tocco = riprendi da qui */
  function mapOccurrences() {
    var body = document.getElementById("songBody");
    if (!body || !seq.length) { occMap = []; return; }
    var flat = [];
    body.querySelectorAll(".seg").forEach(function (seg) {
      var ch = seg.querySelector(".ch");
      if (!ch || !ch.textContent.trim()) return;
      ch.textContent.trim().split(/\s+/).forEach(function (name) { flat.push({ seg: seg, name: name }); });
    });
    occMap = new Array(seq.length).fill(null);
    var cursor = 0;
    for (var i = 0; i < seq.length; i++) {
      var want = chordName(seq[i]);
      for (var j = cursor; j < flat.length; j++) {
        if (flat[j].name === want) { occMap[i] = flat[j].seg; cursor = j + 1; break; }
      }
    }
    body.querySelectorAll(".seg").forEach(function (seg) { delete seg.dataset.bandaIdx; });
    occMap.forEach(function (seg, idx) { if (seg && seg.dataset.bandaIdx === undefined) seg.dataset.bandaIdx = String(idx); });
    occSeqKey = songId + ":" + seq.length + ":" + appShift();
  }
  function highlightPosition() {
    var body = document.getElementById("songBody");
    if (!body) return;
    var idx = displayIndex();
    if (occSeqKey !== songId + ":" + seq.length + ":" + appShift() ||
        (occMap[idx] && !document.contains(occMap[idx]))) mapOccurrences();
    if (idx === highlightedIndex && panelOpen()) return;
    highlightedIndex = idx;
    body.querySelectorAll(".banda-here,.banda-nextseg").forEach(function (seg) {
      seg.classList.remove("banda-here"); seg.classList.remove("banda-nextseg");
    });
    if (!panelOpen()) { highlightedIndex = -2; return; }
    var here = occMap[idx], next = occMap[idx + 1];
    if (here) {
      here.classList.add("banda-here");
      var scrollerEl = document.getElementById("scroller");
      if (scrollerEl && (playing || followActive)) {
        var r = here.getBoundingClientRect(), sr = scrollerEl.getBoundingClientRect();
        if (r.top < sr.top + 70 || r.bottom > sr.bottom - 190)
          here.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
    if (next && next !== here) next.classList.add("banda-nextseg");
  }

  /* ---------- UI ---------- */
  function setStatus(text) {
    if (els.status) els.status.textContent = text;
    if (els.miniStatus) els.miniStatus.textContent = text;
  }
  function displayIndex() {
    if (settings.mode === "seguimi") return Math.min(followPos, Math.max(0, seq.length - 1));
    if (playing && currentBar >= 0) return Math.min(currentBar, seq.length - 1);
    if (paused) return pausedBar;
    return 0;
  }
  function updateUi() {
    if (!sheet) return;
    els.songTitle.textContent = songTitle ? "· " + songTitle : "";
    var idx = displayIndex();
    var isFinalNow = playing && queue.some(function (q) {
      return q.final && q.start <= ctx.currentTime && ctx.currentTime < q.start + q.dur;
    });
    if (!seq.length) {
      els.cur.textContent = "—"; els.next.textContent = "—";
      els.pos.textContent = "Nessun accordo [..] in questo brano";
      els.miniCur.textContent = "—"; els.miniInfo.textContent = "";
    } else if (countInBeat > 0 && playing) {
      els.cur.textContent = String(countInBeat);
      els.next.textContent = chordName(seq[0]);
      els.pos.textContent = "Count-in… poi " + chordName(seq[0]);
      els.miniCur.textContent = String(countInBeat);
      els.miniInfo.textContent = "count-in";
    } else {
      els.cur.textContent = chordName(seq[idx]) + (isFinalNow ? " (chiusura)" : "");
      var nxt = idx + 1 < seq.length ? chordName(seq[idx + 1]) : (settings.loop ? chordName(seq[0]) + " (loop)" : "chiusura finale");
      els.next.textContent = nxt;
      els.pos.textContent = "Battuta " + (idx + 1) + " di " + seq.length +
        " · ciclo " + ((idx % 4) + 1) + "/4 · " + settings.bpm + " BPM" +
        (appShift() ? " · trasposta " + (appShift() > 0 ? "+" : "") + appShift() : "");
      els.miniCur.textContent = chordName(seq[idx]);
      els.miniInfo.textContent = "→ " + nxt + " · " + (idx + 1) + "/" + seq.length;
    }
    if (els.followPanel) els.followPanel.classList.toggle("hidden", settings.mode !== "seguimi");
    if (els.transport) els.transport.classList.toggle("hidden", settings.mode !== "automatico");
    if (els.micBtn) els.micBtn.textContent = followActive ? "🎤 Ti sto ascoltando — ferma" : "🎤 Inizia ad ascoltarmi";
    if (settings.mode === "seguimi" && seq.length) {
      els.pos.textContent = "Sei qui: posizione " + (idx + 1) + " di " + seq.length +
        (seqWords[idx] ? " su «" + seqWords[idx] + "»" : "") +
        " · tempo stimato " + Math.round(240 / estBarDur()) + " BPM" +
        (remaining() <= 4 ? " · finale tra " + remaining() + " accordi" : "");
      els.miniInfo.textContent = "→ " + els.next.textContent + " · " + (idx + 1) + "/" + seq.length +
        (followActive ? " · 🎤" : "");
    }
    /* countdown battuta: pallini 4-3-2-1 + barra verso il prossimo accordo */
    if (els.cdDots) {
      var active = playing || followActive;
      var remainBeats = countInBeat > 0 ? countInBeat : Math.max(1, 4 - barBeat);
      els.cdLabel.textContent = countInBeat > 0 ? "Count-in" :
        (active ? "Prossimo tra" : "Battuta");
      els.cdDots.forEach(function (dot, i) {
        dot.classList.toggle("on", active && (4 - i) <= remainBeats);
        dot.classList.toggle("now", active && (4 - i) === remainBeats);
      });
      els.cdFill.style.width = Math.round((active ? barProgress : 0) * 100) + "%";
      els.miniCd.textContent = active ? "●".repeat(remainBeats) + "○".repeat(4 - remainBeats) : "";
    }
    var nextIsSolo = seq.length && settings.inst.elettrica.on &&
      ((idx + 1 < seq.length && (idx + 1) % 4 === 3) || idx + 1 === seq.length ||
       (settings.mode === "seguimi" && remaining() === 4));
    els.warn.textContent = settings.mode === "seguimi" ? "Assolo finale tra 1 accordo" : "Assolo finale tra 1 battuta";
    els.warn.classList.toggle("hidden", !(((playing || followActive) && nextIsSolo && !isFinalNow)));
    var label = playing ? "❚❚ Pausa" : (paused ? "▶ Riprendi" : "▶ Play");
    els.playBtn.textContent = label;
    els.miniPlay.textContent = settings.mode === "seguimi"
      ? (followActive ? "❚❚ Ferma ascolto" : "🎤 Ascoltami")
      : (playing ? "❚❚ Pausa" : (paused ? "▶ Riprendi" : "▶ Play"));
    els.playBtn.disabled = samplesLoading || !seq.length;
    INSTRUMENTS.forEach(function (inst) {
      if (!inst._dot) return;
      var r = readiness[inst.id];
      inst._dot.textContent = r.state === "pronto" ? "●" : r.state === "carico" ? "◐" : r.state === "manca" ? "✕" : "○";
      inst._dot.className = "banda-dot " + r.state;
      inst._dot.title = "Campioni " + inst.label + ": " + r.state + (r.total ? " (" + r.ready + "/" + r.total + ")" : "");
      inst._prova.disabled = samplesLoading;
    });
  }
  function startUiLoop() {
    if (uiTimer) return;
    uiTimer = setInterval(function () {
      if (!ctx) return;
      if (playing) {
        var nowT = ctx.currentTime;
        var cur = null;
        queue.forEach(function (q) { if (q.start <= nowT && nowT < q.start + q.dur) cur = q; });
        if (cur && cur.countIn) {
          barProgress = Math.min(1, Math.max(0, (nowT - cur.start) / cur.dur));
          barBeat = Math.min(3, Math.floor(barProgress * 4));
          countInBeat = 4 - barBeat;
          currentBar = -1;
        } else if (cur) {
          countInBeat = 0;
          barProgress = Math.min(1, Math.max(0, (nowT - cur.start) / cur.dur));
          barBeat = Math.min(3, Math.floor(barProgress * 4));
          currentBar = cur.final ? seq.length - 1 : cur.index;
        }
        highlightPosition();
        queue = queue.filter(function (q) { return q.start + q.dur > nowT - 1; });
        if (!settings.loop && nextIndex > seq.length && nowT >= nextTime) finishNatural();
        updateUi();
      } else if (followActive && lastTriggerAt) {
        /* seguimi: countdown stimato sul tempo rilevato */
        var elapsed = (performance.now() - lastTriggerAt) / 1000;
        barProgress = Math.min(1, elapsed / estBarDur());
        barBeat = Math.min(3, Math.floor(barProgress * 4));
        highlightPosition();
        updateUi();
      }
    }, 50);
  }

  /* ---------- apertura / cambio brano ---------- */
  function syncSong() {
    var song = null;
    try { song = typeof current !== "undefined" ? current : null; } catch (e) { song = null; }
    var view = document.getElementById("songView");
    if (!song || (view && view.classList.contains("hidden"))) {
      if (songId !== null) { stopAll(); songId = null; seq = []; seqWords = []; songTitle = ""; followPos = 0; }
      if (panelOpen()) closePanel();
      return false;
    }
    if (song.id !== songId) {
      stopAll();
      songId = song.id; songTitle = song.title || "";
      seq = extractSequence(song);
      currentBar = -1; followPos = 0; advanceIntervals = []; occMap = []; occSeqKey = "";
      detectedName = "—"; detectedConf = 0;
      if (panelOpen()) {
        setStatus(seq.length
          ? seq.length + " accordi in sequenza. Tocca Play: 1 accordo = 1 battuta."
          : "Nessun accordo tra parentesi quadre in questo brano.");
      }
      updateUi();
    }
    return true;
  }
  function openPanel() {
    buildDom();
    ensureCtx(); /* audio avviato dentro il tap, prima di ogni attesa */
    if (!syncSong()) return;
    /* Apertura diretta in mini-player laterale: il pannello grande
       copriva il testo (foto PC di Lalo). Le impostazioni complete
       si aprono solo da «Impostazioni» nel mini-player. */
    showMini();
    if (!seq.length) setStatus("Nessun accordo tra parentesi quadre in questo brano: la banda non ha una sequenza da seguire.");
    else if (!samplesLoaded && !samplesLoading) loadSamples(false);
    else if (samplesLoaded && !samplesError) setStatus(settings.mode === "seguimi"
      ? seq.length + " accordi nel brano. Tocca «Ascoltami» e suona: ti seguo io."
      : seq.length + " accordi in sequenza. Tocca Play: 1 accordo = 1 battuta.");
    highlightPosition();
    updateUi();
  }

  document.addEventListener("keyup", function (e) {
    /* evita che lo Spazio riattivi il pulsante a fuoco dopo il toggle */
    if ((e.code === "Space" || e.key === " ") && panelOpen()) {
      var t = e.target;
      if (!(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)))
        e.preventDefault();
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && panelOpen()) {
      /* Esc una volta: impostazioni -> mini a lato; Esc ancora: chiuso. */
      if (sheet && !sheet.classList.contains("hidden")) showMini();
      else closePanel();
      return;
    }
    if (e.code !== "Space" && e.key !== " ") return;
    if (!panelOpen()) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    if (settings.mode === "seguimi") { followActive ? stopListening(true) : startListening(); }
    else togglePlay(false);
  });
  setInterval(function () { if (panelOpen() || playing) syncSong(); }, 600);

  var openBtn = document.getElementById("bandaBtn");
  if (openBtn) openBtn.addEventListener("click", openPanel);

  function rms() {
    if (!analyser) return 0;
    var data = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(data);
    var sum = 0;
    for (var i = 0; i < data.length; i++) sum += data[i] * data[i];
    return Math.sqrt(sum / data.length);
  }

  window.BandaLive = {
    open: openPanel,
    close: closePanel,
    togglePlay: function () { togglePlay(false); },
    stop: stopAll,
    restart: restart,
    prova: provaSolo,
    setMode: setMode,
    /* hook di test non visibile: simula il riconoscimento microfono */
    _test: {
      injectChord: function (token, conf) {
        ensureCtx();
        if (!followActive) followActive = true; /* ascolto simulato, senza microfono */
        var advanced = false;
        for (var i = 0; i < 4; i++) advanced = processDetection(token, conf == null ? 0.92 : conf, 0.08) || advanced;
        return { advanced: advanced, followPos: followPos };
      },
      setPosition: function (pos) { ensureCtx(); setPosition(pos, "test"); }
    },
    onSongChange: function () { syncSong(); },
    getState: function () {
      return {
        version: VERSION, songId: songId, songTitle: songTitle,
        seqLength: seq.length, seq: seq.slice(),
        playing: playing, paused: paused, finished: finished,
        currentBar: currentBar, displayChord: seq.length ? chordName(seq[displayIndex()]) : null,
        bpm: settings.bpm, style: settings.style, loop: settings.loop, countIn: settings.countIn,
        samplesLoaded: samplesLoaded, samplesLoading: samplesLoading, samplesError: samplesError,
        readiness: JSON.parse(JSON.stringify(readiness)),
        ctxState: ctx ? ctx.state : "none",
        gains: Object.keys(instGain).reduce(function (o, k) { o[k] = instGain[k].gain.value; return o; }, {}),
        inst: JSON.parse(JSON.stringify(settings.inst)),
        counters: JSON.parse(JSON.stringify(counters)),
        rms: rms(),
        mode: settings.mode, followPos: followPos, followActive: followActive,
        sheetVisible: !!(sheet && !sheet.classList.contains("hidden")),
        miniVisible: !!(mini && !mini.classList.contains("hidden")),
        countInBeat: countInBeat, barBeat: barBeat, barProgress: barProgress,
        highlightedIndex: highlightedIndex,
        detectedName: detectedName, detectedConf: detectedConf, micLevel: micLevel,
        estBarDur: estBarDur(), remaining: seq.length ? remaining() : null,
        seqWords: seqWords.slice()
      };
    }
  };
})();
