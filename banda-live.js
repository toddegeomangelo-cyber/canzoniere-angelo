"use strict";
/* Banda Live — accompagnamento del brano aperto nel Canzoniere.
   Solo campioni registrati veri, caricati lazy al primo tap su
   «Accompagna / Banda Live» (campioni-banda.json):
   - basso Growlybass (Squier Jazz), batteria Big Rusty Drums,
     elettrica Shinyguitar: Karoryfer, CC0
   - piano a coda Salamander (Yamaha C5, Alexander Holm, CC BY 3.0)
   - pad organo, archi sezioni, xilofono: VSCO 2 CE, CC0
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
  var VERSION = "20261229-1555";
  var LS_KEY = "canzoniere-banda-live-v3"; /* v3: basso/piano/elettrica nuovi, mix rifatto */

  var INSTRUMENTS = [
    { id: "batteria", label: "Batteria", on: true, vol: 0.85 },
    { id: "basso", label: "Basso", on: true, vol: 0.9 },
    { id: "piano", label: "Piano", on: true, vol: 0.62 },
    { id: "pad", label: "Pad", on: true, vol: 0.28 },
    { id: "archi", label: "Archi", on: false, vol: 0.5 },
    { id: "xilofono", label: "Xilofono", on: false, vol: 0.55 },
    { id: "cori", label: "Cori", on: false, vol: 0.34 },
    { id: "elettrica", label: "Elettrica (solo chiusura finale)", on: true, vol: 0.8 }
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
      if (["automatico","seguimi","base"].indexOf(saved.mode) >= 0) settings.mode = saved.mode;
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
    if (m) return { semi: ((IT_IDX[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0)) % 12 + 12) % 12, suffix: m[3] || "", italian: true, acc: m[2] || "" };
    m = part.match(/^([A-G])(#|b)?(.*)$/);
    if (m) return { semi: ((EN_IDX[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0)) % 12 + 12) % 12, suffix: m[3] || "", italian: false, acc: m[2] || "" };
    return null;
  }
  function parseChordB(token) {
    if (!token) return null;
    var slash = String(token).trim().split("/");
    if (slash.length > 2) return null;
    var main = parseRoot(slash[0]);
    if (!main) return null;
    if (!/^(m|maj|min|dim|aug|sus|add|dd)?\d{0,2}(sus\d|add\d{1,2})?\+?$/.test(main.suffix) &&
        !/^(7\+|maj7|m7\+|m7|m9|9|11|13|6|69|5|4|2|-|-7|ø7?|°7?|7\/4)$/.test(main.suffix)) return null;
    var bass = null;
    if (slash.length === 2) { bass = parseRoot(slash[1]); if (!bass || bass.suffix) return null; }
    return { semi: main.semi, suffix: main.suffix, italian: main.italian, acc: main.acc, bassSemi: bass ? bass.semi : null, bassAcc: bass ? bass.acc : "" };
  }
  function isMinor(suffix) {
    var s = suffix || "";
    return s === "-" || s === "-7" || /^m(?!aj)/.test(s) || /^min/.test(s);
  }
  function intervals(suffix) {
    var s = suffix || "";
    if (/dim|°|ø/.test(s)) return /7|ø/.test(s) ? [0, 3, 6, 9] : [0, 3, 6];
    /* «7+» italiano = settima maggiore (Fa7+, Mib7+), NON aumentato:
       prima cadeva in aug [0,4,8] e banda/riconoscimento erano in
       un'altra tonalita' in brani come Bouquet (918 occorrenze) */
    if (s === "7+") return [0, 4, 7, 11];
    if (s === "m7+") return [0, 3, 7, 11];
    if (/maj9/.test(s)) return [0, 4, 7, 11, 14];
    if (/maj7/.test(s)) return [0, 4, 7, 11];
    if (/aug/.test(s) || s === "5+" || s === "+") return [0, 4, 8];
    if (/sus2/.test(s) || s === "2") return [0, 2, 7];
    if (/7sus4|sus4.*7/.test(s)) return [0, 5, 7, 10];
    if (/sus/.test(s) || s === "4" || s === "m4") return [0, 5, 7];
    if (s === "5") return [0, 7];
    var base = isMinor(s) ? [0, 3, 7] : [0, 4, 7];
    if (/add9|dd9/.test(s)) { base.push(14); return base; }
    if (/7|9|11|13/.test(s)) base.push(10);
    if (/^9|m9/.test(s)) base.push(14);
    if (/(^|[^0-9])6/.test(s)) base.push(9);
    return base;
  }
  /* TONALITA' (29/12/2026, Lalo: «non rispettano tonalita' suonata»).
     Nel canzoniere: testo mostrato = accordo originale + trasposizione
     - capotasto (le FORME da suonare). Suono reale della chitarra col
     capotasto = forma + capo = originale + trasposizione.
     Quindi: pannello/highlight mostrano la FORMA (come il testo),
     banda e riconoscimento microfono seguono il SUONO REALE.
     Prima il pannello mostrava il suono reale mentre il testo mostrava
     la forma (e con capo>0 l'highlight non trovava l'accordo):
     sembrava un'altra tonalita'. */
  function appShift() { try { return typeof shift === "number" ? shift : 0; } catch (e) { return 0; } }
  function appCapo() { try { return typeof capoSel === "number" ? capoSel : 0; } catch (e) { return 0; } }
  function displayShift() { return appShift() - appCapo(); } /* forme nel testo */
  function soundingShift() { return appShift(); }             /* suono reale */
  function appNotation() { try { return typeof notation === "string" ? notation : "orig"; } catch (e) { return "orig"; } }
  var IT_FLAT = ["Do", "Reb", "Re", "Mib", "Mi", "Fa", "Solb", "Sol", "Lab", "La", "Sib", "Si"];
  var EN_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  function spellName(token, sh) {
    var p = parseChordB(token); if (!p) return token;
    var n = appNotation();
    if (sh === 0 && n === "orig") return token; /* Mib resta Mib, non Re# */
    var italian = n === "it" ? true : n === "en" ? false : p.italian;
    /* grafia bemolle se l'accordo originale e' bemolle o si scende */
    var flat = p.acc === "b" || sh < 0;
    var roots = italian ? (flat ? IT_FLAT : IT) : (flat ? EN_FLAT : EN);
    var out = roots[((p.semi + sh) % 12 + 12) % 12] + p.suffix;
    if (p.bassSemi !== null) {
      var broots = italian ? ((p.bassAcc === "b" || sh < 0) ? IT_FLAT : IT)
                           : ((p.bassAcc === "b" || sh < 0) ? EN_FLAT : EN);
      out += "/" + broots[((p.bassSemi + sh) % 12 + 12) % 12];
    }
    return out;
  }
  function chordName(token) { return spellName(token, displayShift()); }   /* forma, come il testo */
  function soundingName(token) { return spellName(token, soundingShift()); } /* suono reale */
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
  var instGain = {}, buffers = {}, readiness = {}, soloUntil = {}; /* id -> {state, ready, total} */
  var samplesLoading = false, samplesLoaded = false, samplesError = null;
  var seq = [], seqWords = [], songId = null, songTitle = "";
  function isHeroes() { return songId === 255 || /^heroes$/i.test((songTitle || "").trim()); }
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
  var voteKey = null, voteCount = 0, voteSince = 0, voteMisses = 0;
  var lastAdvanceAt = 0, lastTriggerAt = 0, lastOnsetAt = 0, blankUntil = 0;
  var prevMicLevel = 0, lastMargin = 0, lastCurScore = 0, lastNextScore = 0;
  var mismatchSince = 0, recoveryPos = null, recoveryCount = 0, recoverySince = 0, recoveryMisses = 0;
  function resetRecovery() { recoveryPos = null; recoveryCount = 0; recoverySince = 0; recoveryMisses = 0; }
  var testClockOffset = 0; /* solo hook di test: orologio virtuale */
  function nowMs() { return performance.now() + testClockOffset; }
  function resetVote() { voteKey = null; voteCount = 0; voteSince = 0; voteMisses = 0; }
  var advanceIntervals = [], occMap = [], occSeqKey = "", lastTonalityKey = "";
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

    /* Tasto BASE MIDI grande ed evidente, subito sotto la testata:
       Lalo su PC non lo trovava nascosto tra le modalità piccole. */
    els.baseBig = el("button", "banda-base-big", "▶ BASE MIDI\nsuona la base di questo brano");
    els.baseBig.setAttribute("aria-label", "Avvia la Base MIDI di questo brano, senza microfono");
    sheet.appendChild(els.baseBig);

    /* Base YouTube + Carica link (29/12/2026): stessi tasti grandi
       dello spazio Muse. Heroes parte con la base scelta da Lalo;
       ogni brano puo' avere la sua base salvata in questo browser. */
    els.ytBtn = el("button", "banda-base-big banda-yt-big", "▶ BASE YOUTUBE\nsuona la base da YouTube");
    els.ytBtn.setAttribute("aria-label", "Avvia o ferma la Base YouTube di questo brano");
    sheet.appendChild(els.ytBtn);
    els.caricaBtn = el("button", "banda-base-big banda-carica-big", "🔗 CARICA LINK\nincolla la tua base YouTube");
    els.caricaBtn.setAttribute("aria-label", "Carica un link YouTube e salvalo come tua base per questo brano");
    sheet.appendChild(els.caricaBtn);
    els.gkBtn = el("button", "banda-base-big banda-gk-big", "🎤 GUITARAOKE\ntesto grande, parole a tempo");
    els.gkBtn.setAttribute("aria-label", "Apri il Guitaraoke: testo grande con parole che si accendono a tempo");
    sheet.appendChild(els.gkBtn);
    els.ytInfo = el("p", "banda-yt-info", "");
    sheet.appendChild(els.ytInfo);
    els.ytForm = el("div", "banda-yt-form hidden");
    els.ytForm.appendChild(el("label", "banda-lab", "Link YouTube della tua base"));
    els.ytInput = document.createElement("input");
    els.ytInput.type = "url"; els.ytInput.className = "banda-yt-input";
    els.ytInput.placeholder = "Incolla qui il link YouTube…";
    els.ytInput.setAttribute("aria-label", "Link YouTube da salvare come tua base per questo brano");
    els.ytInput.autocomplete = "off"; els.ytInput.spellcheck = false;
    els.ytForm.appendChild(els.ytInput);
    els.ytSave = el("button", "banda-base-big banda-yt-save", "✓ Salva come mia base");
    els.ytForm.appendChild(els.ytSave);
    els.ytMsg = el("p", "banda-yt-msg", "Va bene qualsiasi link YouTube: watch, youtu.be, shorts, live. Resta salvato per questo brano in questo browser e parte subito qui, col testo davanti.");
    els.ytForm.appendChild(els.ytMsg);
    sheet.appendChild(els.ytForm);
    sheet.appendChild(el("p", "banda-note banda-yt-note",
      "Nota: la base YouTube suona nella tonalità del video, non segue trasposizione e capotasto. " +
      "Se il video non si lascia incorporare, usa «Apri su YouTube» nel lettore."));
    var modeRow = el("div", "banda-row");
    els.modeSeg = el("div", "segmented banda-modes");
    [["base", "Base MIDI (segue la base)"], ["seguimi", "Seguimi mentre suono"], ["automatico", "Automatico BPM"]].forEach(function (pair) {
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
      "Suona tu: col microfono riconosco in che punto del brano sei e la banda ti segue, " +
      "con chiusura elettrica solo sull'ultimo accordo. Avanzo di un accordo solo con una pennata nuova tua " +
      "e il prossimo accordo chiaro: la banda nelle casse non si comanda da sola (cancellazione " +
      "eco attiva, cuffie comunque meglio). Se la posizione è incerta te lo dichiaro e resto fermo: " +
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
    els.midiBtn = el("button", "chip banda-midi banda-midi-big", "⬇ Scarica Base MIDI (.mid)");
    els.loopBtn.setAttribute("aria-pressed", settings.loop ? "true" : "false");
    els.countBtn = el("button", "chip", "Count-in");
    els.countBtn.setAttribute("aria-pressed", settings.countIn ? "true" : "false");
    [els.playBtn, els.stopBtn, els.restartBtn, els.loopBtn, els.countBtn, els.midiBtn].forEach(function (b) { transport.appendChild(b); });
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
      "«Base MIDI»: base generata dagli accordi del brano selezionato (tempo e tonalità reali, " +
      "trasposizione inclusa, capo escluso dal suono): la banda segue la base, niente microfono. " +
      "«Automatico BPM»: playback a tempo fisso per provare senza microfono, 1 accordo = 1 battuta 4/4, " +
      "con la trasposizione corrente applicata (col capotasto suona la tonalità trasposta, " +
      "sul foglio restano le forme). A fine sequenza: chiusura finale, poi stop o loop. " +
      "L'elettrica è spenta sempre, tranne la chiusura sull'ultimo accordo del brano. " +
      "Spazio = Play/Pausa fuori dai campi. Campioni veri: basso Growlybass, batteria " +
      "Big Rusty Drums ed elettrica Shinyguitar Karoryfer (CC0); piano a coda Salamander " +
      "Yamaha C5 di Alexander Holm (CC BY 3.0); pad organo, " +
      "archi e xilofono VSCO 2 CE (CC0); cori FluidR3_GM (CC BY 3.0). Nessun oscillatore: " +
      "se un campione manca, qui sopra lo dichiaro e gli altri strumenti suonano.");
    sheet.appendChild(note);
    document.body.appendChild(sheet);

    mini = el("div", "banda-mini hidden");
    mini.id = "bandaMini";
    mini.setAttribute("role", "region");
    mini.setAttribute("aria-label", "Banda Live, mini-player laterale");
    els.miniTitle = el("span", "banda-mini-title", "Banda Live");
    /* Il tasto che Lalo cerca: grande, primo nel mini-player, un tocco
       e la Base MIDI del brano parte. Niente Impostazioni da aprire. */
    els.miniBase = el("button", "banda-base-big banda-mini-base", "▶ BASE MIDI\nsuona la base");
    els.miniBase.setAttribute("aria-label", "Avvia la Base MIDI di questo brano, senza microfono");
    els.miniYt = el("button", "banda-base-big banda-yt-big", "▶ BASE YOUTUBE\nsuona la base");
    els.miniYt.setAttribute("aria-label", "Avvia o ferma la Base YouTube di questo brano");
    els.miniCarica = el("button", "banda-base-big banda-carica-big", "🔗 CARICA LINK\nla tua base YouTube");
    els.miniCarica.setAttribute("aria-label", "Carica un link YouTube e salvalo come tua base per questo brano");
    els.miniGk = el("button", "banda-base-big banda-gk-big", "🎤 GUITARAOKE\ntesto a tempo");
    els.miniGk.setAttribute("aria-label", "Apri il Guitaraoke: testo grande con parole che si accendono a tempo");
    els.miniYtNote = el("span", "banda-mini-yt-note", "YouTube: tonalità del video");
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
    [els.miniTitle, els.miniBase, els.miniYt, els.miniCarica, els.miniGk, els.miniYtNote,
     els.miniCur, els.miniCd, els.miniInfo, els.miniStatus,
     els.miniPlay, els.miniStop, els.miniExpand, els.miniClose]
      .forEach(function (n) { mini.appendChild(n); });
    document.body.appendChild(mini);

    /* Lettore YouTube incorporato: riquadro in basso a sinistra,
       il testo del brano resta davanti e leggibile. */
    els.ytDock = el("div", "banda-yt-dock hidden");
    els.ytDock.id = "bandaYtDock";
    els.ytDock.setAttribute("role", "region");
    els.ytDock.setAttribute("aria-label", "Base YouTube in riproduzione");
    var ytHead = el("div", "banda-yt-head");
    ytHead.appendChild(el("strong", "", "▶ Base YouTube"));
    els.ytDockTitle = el("span", "banda-yt-dock-title", "");
    ytHead.appendChild(els.ytDockTitle);
    els.ytDock.appendChild(ytHead);
    els.ytFrame = document.createElement("iframe");
    els.ytFrame.className = "banda-yt-frame";
    els.ytFrame.title = "Lettore YouTube della base";
    els.ytFrame.setAttribute("allow", "accelerometer; autoplay; encrypted-media; picture-in-picture; web-share");
    els.ytFrame.setAttribute("allowfullscreen", "");
    els.ytFrame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    els.ytDock.appendChild(els.ytFrame);
    var ytRow = el("div", "banda-yt-row");
    els.ytStop = el("button", "chip banda-stop banda-yt-stop", "■ Ferma base");
    els.ytOpen = el("a", "chip banda-yt-open", "Apri su YouTube ↗");
    els.ytOpen.target = "_blank"; els.ytOpen.rel = "noopener";
    ytRow.appendChild(els.ytStop); ytRow.appendChild(els.ytOpen);
    els.ytDock.appendChild(ytRow);
    els.ytDock.appendChild(el("p", "banda-yt-dock-note",
      "Suona nella tonalità del video. Se qui non parte (video non incorporabile), tocca «Apri su YouTube»."));
    document.body.appendChild(els.ytDock);

    els.playBtn.addEventListener("click", function () { togglePlay(true); });
    els.baseBig.addEventListener("click", startBase);
    els.miniBase.addEventListener("click", startBase);
    els.ytBtn.addEventListener("click", toggleYouTube);
    els.miniYt.addEventListener("click", toggleYouTube);
    els.caricaBtn.addEventListener("click", toggleCarica);
    els.miniCarica.addEventListener("click", toggleCarica);
    els.gkBtn.addEventListener("click", openGuitaraoke);
    els.miniGk.addEventListener("click", openGuitaraoke);
    els.ytSave.addEventListener("click", saveYtLink);
    els.ytInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); saveYtLink(); }
    });
    els.ytStop.addEventListener("click", function () { stopYouTube(true); });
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
    els.midiBtn.addEventListener("click", function () { downloadMidi(); });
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
    if (playing || followActive || ytPlaying) miniTimer = setTimeout(function () {
      if ((playing || followActive || ytPlaying) && !mini.classList.contains("hidden")) mini.classList.add("autohide");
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
        basso: { hp: 30, pan: 0, verb: 0.01 },
        piano: { hp: 65, pan: -0.1, verb: 0.1 },
        pad: { hp: 140, pan: 0.12, verb: 0.2 },
        archi: { hp: 110, pan: -0.18, verb: 0.24 },
        xilofono: { hp: 500, pan: 0.24, verb: 0.15 },
        cori: { hp: 160, pan: 0.16, verb: 0.24 },
        elettrica: { hp: 85, pan: 0.06, verb: 0.09 }
      };
      INSTRUMENTS.forEach(function (inst) {
        var mix = MIX[inst.id] || {};
        var hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = mix.hp || 60;
        var head = hp;
        if (inst.id === "basso") { /* corpo senza fango: spinta sui bassi veri */
          var low = ctx.createBiquadFilter(); low.type = "lowshelf";
          low.frequency.value = 110; low.gain.value = 3.5;
          var pres = ctx.createBiquadFilter(); pres.type = "peaking";
          pres.frequency.value = 750; pres.Q.value = 0.9; pres.gain.value = 2;
          hp.connect(low); low.connect(pres); head = pres;
        }
        if (inst.id === "elettrica") { /* ampli vero: pre-EQ, crunch, cassa */
          var pre = ctx.createBiquadFilter(); pre.type = "peaking";
          pre.frequency.value = 900; pre.Q.value = 0.8; pre.gain.value = 4;
          var driveIn = ctx.createGain(); driveIn.gain.value = 1.9;
          var shaper = ctx.createWaveShaper();
          var curve = new Float32Array(1024);
          for (var k = 0; k < 1024; k++) { var x = k / 512 - 1; curve[k] = Math.tanh(3.1 * x) * 0.82; }
          shaper.curve = curve; shaper.oversample = "4x";
          var cab = ctx.createBiquadFilter(); cab.type = "lowpass"; cab.frequency.value = 4600;
          var cabPeak = ctx.createBiquadFilter(); cabPeak.type = "peaking";
          cabPeak.frequency.value = 2400; cabPeak.Q.value = 0.7; cabPeak.gain.value = 2.5;
          hp.connect(pre); pre.connect(driveIn); driveIn.connect(shaper);
          shaper.connect(cab); cab.connect(cabPeak); head = cabPeak;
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
    if (soloUntil[id] && soloUntil[id] > Date.now()) target = Math.max(target, 0.75);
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
    if (opts.vibrato && dur > 0.35) { /* vibrato da dito, solo note lunghe */
      var lfo = ctx.createOscillator(); lfo.frequency.value = 5.2;
      var lfoGain = ctx.createGain(); lfoGain.gain.value = 0;
      lfoGain.gain.setValueAtTime(0, when + 0.16);
      lfoGain.gain.linearRampToValueAtTime(7, when + 0.42);
      lfo.connect(lfoGain); lfoGain.connect(src.detune);
      lfo.start(when); lfo.stop(when + dur + 0.05);
    }
    var g = ctx.createGain();
    var peak = velocity == null ? 0.8 : velocity;
    var attack = opts.attack == null ? 0.005 : opts.attack;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
    var end = when + dur;
    /* decadimento naturale del campione: niente strozzatura esponenziale
       per tutta la nota (era questo a far suonare basso/piano finti);
       si tiene il livello e si rilascia solo in coda */
    var release = opts.sustain ? 0.18 : (id === "piano" ? 0.4 : id === "basso" ? 0.09 : 0.14);
    g.gain.setValueAtTime(Math.max(0.0002, peak), Math.max(when + attack, end - release));
    g.gain.exponentialRampToValueAtTime(0.0001, end);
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
    var root = baseMidi + (((p.semi + soundingShift()) % 12) + 12) % 12;
    if (root > baseMidi + 6) root -= 12;
    return intervals(p.suffix).map(function (iv) { return root + iv; });
  }
  function rootMidi(token, baseMidi) {
    var p = parseChordB(token);
    var semi = p.bassSemi !== null ? p.bassSemi : p.semi;
    return baseMidi + (((semi + soundingShift()) % 12) + 12) % 12;
  }
  /* Arrangiamento generato dagli accordi del brano (niente MIDI di
     terzi: per i brani italiani protetti non esistono basi MIDI gratis
     legali scaricabili; Mutopia/IMSLP coprono solo pubblico dominio).
     Un unico motore produce gli eventi di ogni battuta: la banda li
     suona coi campioni veri e il file .mid scaricabile contiene
     esattamente lo stesso arrangiamento.
     Musicalita': voice-leading (inversioni vicine all'accordo prima),
     basso con nota di approccio all'accordo dopo, anticipazione del
     piano sul 4-e, fill ogni 4 battute, cori che entrano dopo
     l'intro, dinamica ad arco, micro-variazioni umane deterministiche
     di tempo e velocita' (stesse a ogni ascolto e nel .mid). */
  var voiceState = {};
  function resetVoices() { voiceState = {}; }
  function seedRand(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  function voicing(id, token, base, color) {
    var tones = chordTones(token, base);
    var p = parseChordB(token);
    if (color && tones.length === 3 && !/dim|aug|sus|°|ø/.test(p.suffix))
      tones = tones.concat([tones[0] + 14]); /* nona: colore da arrangiamento */
    var prev = voiceState[id];
    var best = null, bestScore = 1e9;
    for (var rot = 0; rot < tones.length; rot++) {
      for (var oct = -12; oct <= 12; oct += 12) {
        var cand = tones.map(function (n, i) {
          return n + oct + (i < rot ? 12 : 0);
        }).sort(function (a, b) { return a - b; });
        if (cand[0] < base - 9 || cand[cand.length - 1] > base + 21) continue;
        var score = 0;
        cand.forEach(function (n, i) {
          score += prev && prev[i] !== undefined
            ? Math.abs(n - prev[i]) * (prev.indexOf(n) >= 0 ? 0.25 : 1)
            : Math.abs(n - (base + i * 4)) * 0.4;
        });
        if (score < bestScore) { bestScore = score; best = cand; }
      }
    }
    voiceState[id] = best || tones;
    return voiceState[id];
  }
  function arrangeBar(index, isFinal, opts) {
    opts = opts || {};
    var ev = [];
    var token = seq[Math.min(index, seq.length - 1)];
    var nextToken = index + 1 < seq.length ? seq[index + 1] : token;
    var style = settings.style;
    var cycle = index % 4;
    var sparse = !!opts.sparse && !isFinal;
    var swell = !!opts.swell && !isFinal;
    var fill = cycle === 3 && index >= 3 && !sparse && !isFinal;
    var dyn = (index < 2 ? 0.85 : 1) * (swell ? 1.06 : 1);
    var bassRoot = rootMidi(token, 36); if (bassRoot > 41) bassRoot -= 12;
    var nextRoot = rootMidi(nextToken, 36); if (nextRoot > 41) nextRoot -= 12;
    var fifth = bassRoot + 7, octave = bassRoot + 12;
    var p = parseChordB(token);
    function push(id, midi, at, dur, vel, extra) {
      var seed = index * 131 + Math.round(at * 4) * 17 + midi * 3 + id.length * 7;
      var human = at === 0 ? 0 : (seedRand(seed) - 0.5) * (id === "batteria" ? 0.012 : 0.03);
      var e = { id: id, midi: midi, at: Math.max(0, at + human), dur: dur,
                vel: Math.min(1, vel * dyn * (0.92 + seedRand(seed + 1) * 0.16)) };
      if (extra) for (var k in extra) e[k] = extra[k];
      ev.push(e);
    }
    function drum(midi, at, vel) { push("batteria", midi, at, 0.5, vel); }
    function bass(midi, at, dur, vel) { push("basso", midi, at, dur, vel); }
    function chord(id, base, at, dur, vel, sustain, attack, tok) {
      var notes = voicing(id, tok || token, base, id === "pad" || id === "archi");
      if (id === "piano" && notes.length >= 3)
        notes = [notes[0] - 12, notes[1], notes[2] + 12]
          .concat(notes.slice(3).map(function (n) { return n + 12; }));
      notes.forEach(function (midi, i) {
        push(id, midi, at + i * (sustain ? 0.05 : 0.02), dur,
             vel * (1 - i * 0.07), { sustain: sustain, attack: attack, loop: sustain });
      });
    }
    function approach(at, vel) {
      if (nextRoot === bassRoot) { bass(octave, at, 0.45, vel); return; }
      var cand = [nextRoot - 1, nextRoot + 1];
      bass(cand[index % 2], at, 0.45, vel);
    }
    function anticipation(vel) {
      if (nextToken !== token) chord("piano", 60, 3.5, 0.55, vel, false);
    }
    function pads(velPad, velArchi, velCori) {
      chord("pad", 57, 0, 4, velPad, true, 0.3);
      chord("archi", 60, 0, 2.1, velArchi, true, 0.35);
      chord("archi", 60, 2, 2.1, velArchi * 0.92, true, 0.3);
      if (index >= 8 || swell || isFinal)
        chord("cori", 62, 0, 4, velCori, true, 0.4);
    }
    function fillDrums() {
      [43, 45, 47, 50].forEach(function (midi, i) {
        drum(midi, 3 + i * 0.25, 0.55 + i * 0.12);
      });
      drum(38, 3.75, 0.5);
    }
    if (isHeroes() && !isFinal) {
      /* Base dedicata Heroes (Bowie): Re maggiore, 113 BPM, inno
         berlinese - basso pulsante in ottavi, batteria dritta,
         piano in levare, pad/archi lunghi che crescono, cori nel
         ritornello (accordi Do/Lam/Mim). Elettrica solo chiusura
         finale, come da regola di Lalo. Segue trasposizione/capo
         perche' usa gli accordi reali della sequenza. */
      var chorus = /^(C|Do|Am|Lam|Em|Mim)/.test(token) || index >= seq.length - 8;
      var lift = chorus ? 1.12 : (index < 4 ? 0.88 : 1);
      drum(36, 0, 0.95 * lift); drum(36, 2, 0.9 * lift);
      if (chorus) drum(36, 3.5, 0.6);
      drum(38, 1, 0.92); if (!fill) drum(38, 3, 0.95); else fillDrums();
      if (cycle === 0 && index >= 4) drum(49, 0, chorus ? 0.55 : 0.4);
      for (var sh = 0; sh < 8; sh++) {
        if (fill && sh >= 6) continue;
        drum(sh === 7 && cycle === 3 ? 46 : 42, sh / 2, (sh % 2 ? 0.26 : 0.4) * lift);
      }
      for (var sb = 0; sb < 8; sb++)
        bass(sb === 6 ? octave : bassRoot, sb / 2, 0.46,
             (sb % 2 === 0 ? 0.95 : 0.78) * lift);
      [0.5, 1.5, 2.5, 3.5].forEach(function (at) {
        chord("piano", 60, at, 0.42, (chorus ? 0.42 : 0.36) * lift, false);
      });
      chord("piano", 60, 0, 0.8, 0.4 * lift, false);
      chord("pad", 57, 0, 4, chorus ? 0.5 : 0.42, true, 0.5);
      chord("archi", 62, 0, 4, chorus ? 0.52 : 0.36, true, 0.6);
      if (chorus) chord("cori", 62, 0, 4, 0.44, true, 0.5);
      if (index >= 8) {
        var tonesH = chordTones(token, 74);
        push("xilofono", tonesH[tonesH.length - 1], 0, 3.6, chorus ? 0.34 : 0.26,
             { sustain: true, attack: 0.4, loop: true });
      }
    } else if (sparse) {
      bass(bassRoot, 0, 3.4, 0.85); approach(3.5, 0.5);
      chord("piano", 60, 0, 2.6, 0.45, false);
      chord("piano", 60, 2.5, 1.4, 0.34, false);
      pads(0.42, 0.34, 0.3);
    } else if (isFinal) {
      drum(49, 0, 0.75); drum(36, 0, 1);
      drum(43, 2, 0.6); drum(45, 2.5, 0.65); drum(47, 3, 0.75); drum(38, 3.5, 0.6);
      bass(bassRoot, 0, 3.8, 0.95);
      chord("piano", 60, 0, 4, 0.5, false);
      pads(0.4, 0.4, 0.4);
    } else if (style === "rock") {
      drum(36, 0, 0.95); drum(36, 2, 0.9); drum(36, 3.5, 0.75);
      if (cycle === 1) drum(36, 1.5, 0.6);
      drum(38, 1, 0.9); if (!fill) { drum(38, 3, 0.92); drum(38, 3.75, 0.3); }
      if (cycle === 0 && index > 0) drum(49, 0, 0.5);
      for (var s1 = 0; s1 < 8; s1++) {
        if (fill && s1 >= 6) continue;
        drum(s1 === 7 && cycle === 3 ? 46 : 42, s1 / 2, s1 % 2 ? 0.3 : 0.44);
      }
      if (fill) fillDrums();
      [0, 0.5, 1, 1.5, 2, 2.5, 3].forEach(function (at, i) {
        bass(at === 2.5 ? fifth : at === 1.5 ? octave : bassRoot, at, 0.42,
             at % 1 === 0 ? 0.95 : 0.78);
      });
      approach(3.5, 0.8);
      chord("piano", 60, 0, 1.1, 0.4, false);
      chord("piano", 60, 1.5, 0.9, 0.36, false);
      chord("piano", 60, 2, 1.1, 0.4, false);
      anticipation(0.34);
      pads(0.34, 0.36, 0.36);
      if (cycle === 1 || cycle === 2) {
        var tonesR = chordTones(token, 72);
        [0, 1, 2, 3].forEach(function (at, i) {
          push("xilofono", tonesR[(i + cycle) % tonesR.length], at, 0.9, 0.36);
        });
      }
    } else if (style === "ballata") {
      drum(36, 0, 0.8); drum(36, 2.5, 0.55); drum(38, 2, 0.6);
      [0, 1, 2, 3].forEach(function (at) { drum(51, at, at === 0 ? 0.4 : 0.32); });
      if (!fill) drum(42, 3.5, 0.24); else fillDrums();
      bass(bassRoot, 0, 1.9, 0.9); bass(fifth, 2, 0.95, 0.78);
      bass(octave, 3, 0.45, 0.62); approach(3.5, 0.55);
      var ct = voicing("piano", token, 60, true);
      var arp = [ct[0] - 12, ct[2] || ct[0], ct[1] + 12, (ct[3] || ct[2] || ct[0]) + 12,
                 ct[1] + 12, ct[2] || ct[0], ct[1] + 12, (ct[3] || ct[1]) + 12];
      for (var s3 = 0; s3 < 8; s3++)
        push("piano", arp[s3], s3 / 2, 1.6, s3 === 0 ? 0.5 : 0.38);
      pads(0.4, 0.42, 0.4);
      if (cycle === 2) {
        var tonesB = chordTones(token, 72);
        [1, 3].forEach(function (at, i) {
          push("xilofono", tonesB[(i + 1) % tonesB.length], at, 1.4, 0.4);
        });
      }
    } else { /* morbido */
      drum(36, 0, 0.85); drum(36, 2, 0.7);
      drum(38, 1, 0.58); if (!fill) { drum(38, 3, 0.6); drum(38, 3.75, 0.22); }
      if (cycle === 0 && index > 0) drum(49, 0, 0.38);
      for (var s4 = 0; s4 < 8; s4++) {
        if (fill && s4 >= 6) continue;
        drum(s4 === 7 && cycle === 3 ? 46 : 42, s4 / 2, s4 % 2 ? 0.2 : 0.33);
      }
      if (fill) fillDrums();
      bass(bassRoot, 0, 1.8, 0.9); bass(fifth, 2, 0.95, 0.76);
      bass(octave, 3, 0.45, 0.6); approach(3.5, 0.58);
      chord("piano", 60, 0, 1.9, 0.48, false);
      chord("piano", 60, 2, 1.4, 0.42, false);
      anticipation(0.32);
      pads(0.42, 0.4, 0.38);
      if (cycle === 1 || cycle === 3) {
        var tonesM = chordTones(token, 72);
        [0, 2].forEach(function (at, i) {
          push("xilofono", tonesM[(i + cycle) % tonesM.length], at, 1.6, 0.38);
        });
      }
    }
    if (swell) {
      chord("archi", 60, 0, 4, 0.48, true, 0.2);
      chord("cori", 62, 0, 4, 0.46, true, 0.25);
    }
    /* Elettrica SPENTA sempre, tranne la chiusura finale vera
       (29/12/2026, Lalo: «assolo parte a caso non c'entra: solo
       finali veri, altrimenti spenta»). Scala sulla tonalita' reale
       dell'accordo finale (trasposizione inclusa, capo escluso). */
    if (isFinal) {
      var scale = /dim|°|ø/.test(p.suffix) ? [0, 3, 6, 9, 12, 15]
        : isMinor(p.suffix) ? [0, 3, 5, 7, 10, 12, 15]
        : /7\+|maj7|maj9/.test(p.suffix) ? [0, 2, 4, 7, 11, 12, 16]
        : /7|9|11|13/.test(p.suffix) ? [0, 2, 4, 7, 9, 10, 12]
        : [0, 2, 4, 7, 9, 12, 16];
      var leadRoot = 64 + (((p.semi + soundingShift()) % 12) + 12) % 12;
      if (leadRoot > 70) leadRoot -= 12;
      [[4, 0, 1.5, 0.85, -2], [3, 1.5, 0.5, 0.7, 0],
       [2, 2, 0.5, 0.72, 0], [5, 2.5, 1.5, 0.9, 0]].forEach(function (n) {
        push("elettrica", leadRoot + scale[n[0]], n[1], n[2] * 1.08, n[3],
             { bendFrom: n[4], bendTime: 0.18, vibrato: n[2] >= 1 });
      });
    }
    return ev;
  }
  function scheduleBar(index, when, isFinal, opts) {
    opts = opts || {};
    var beat = opts.beat || 60 / settings.bpm;
    var barDur = beat * 4;
    var token = seq[Math.min(index, seq.length - 1)];
    if (isFinal) counters.electricBars.push("finale");
    arrangeBar(index, isFinal, opts).forEach(function (e) {
      playNote(e.id, e.midi, when + e.at * beat, e.dur * beat, e.vel,
        { sustain: e.sustain, attack: e.attack, loop: e.loop,
          bendFrom: e.bendFrom, bendTime: e.bendTime, vibrato: e.vibrato });
    });
    counters.bars.push({ index: index, chord: soundingName(token), forma: chordName(token), final: !!isFinal });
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
        scheduleBar(nextIndex, nextTime, false, {
          sparse: nextIndex < 2 && seq.length >= 6,
          swell: seq.length - 1 - nextIndex <= 4 && seq.length - 1 - nextIndex > 0
        });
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
    stopYouTube(false); /* mai due basi insieme */
    stopSources();
    queue = [];
    resetVoices();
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
    stopYouTube(false);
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

  /* ---------- base MIDI generata dal brano selezionato ----------
     Accordi della sequenza del brano, tempo BPM impostato, tonalita'
     REALE (trasposizione inclusa, capotasto escluso: col capo le forme
     suonano gia' in tonalita'). La banda in modalita' Base segue questa
     timeline deterministica, niente microfono. File .mid scaricabile:
     tracce separate batteria/basso/piano/pad/archi/xilofono/cori e
     elettrica SOLO sulla chiusura finale. */
  function midiKeySignature() {
    if (!seq.length) return { sf: 0, minor: 0 };
    var last = parseChordB(seq[seq.length - 1]);
    var pc = ((last.semi + soundingShift()) % 12 + 12) % 12;
    var minor = isMinor(last.suffix) ? 1 : 0;
    var majorPc = minor ? (pc + 3) % 12 : pc;
    var sfByPc = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 5: -1, 10: -2, 3: -3, 8: -4, 1: -5 };
    return { sf: sfByPc[majorPc] || 0, minor: minor };
  }
  function buildMidi() {
    if (!seq.length) return null;
    var PPQ = 480, BAR = PPQ * 4, STEP = PPQ / 2;
    var tracks = []; /* {name, ch, program, events:[{tick, bytes}]} */
    function track(name, ch, program) {
      var t = { name: name, ch: ch, program: program, events: [] };
      tracks.push(t); return t;
    }
    var trDrums = track("Batteria", 9, null);
    var trBass = track("Basso", 0, 33);
    var trPiano = track("Piano", 1, 0);
    var trPad = track("Pad", 2, 89);
    var trStrings = track("Archi", 3, 48);
    var trXylo = track("Xilofono", 4, 13);
    var trChoir = track("Cori", 5, 52);
    var trGtr = track("Elettrica (solo chiusura finale)", 6, 30);
    var byId = { batteria: trDrums, basso: trBass, piano: trPiano, pad: trPad,
                 archi: trStrings, xilofono: trXylo, cori: trChoir, elettrica: trGtr };
    function note(id, midi, tick, durTicks, vel) {
      if (!settings.inst[id].on) return;
      midi = Math.max(0, Math.min(127, Math.round(midi)));
      var t = byId[id], v = Math.max(1, Math.min(127,
        Math.round(vel * 127 * (0.35 + 0.65 * settings.inst[id].vol))));
      t.events.push({ tick: tick, bytes: [0x90 | t.ch, midi, v] });
      t.events.push({ tick: tick + Math.max(30, durTicks - 10), bytes: [0x80 | t.ch, midi, 0] });
    }
    var totalBars = seq.length + 1; /* + battuta di chiusura finale */
    /* Stesso motore della banda: il .mid contiene l'arrangiamento
       che si sente, battuta per battuta (intro rada, fill, cori,
       approccio del basso, anticipazioni, chiusura elettrica). */
    var savedVoices = voiceState;
    resetVoices();
    for (var bar = 0; bar < totalBars; bar++) {
      var isFinal = bar === totalBars - 1;
      var idx = Math.min(bar, seq.length - 1);
      arrangeBar(idx, isFinal, {
        sparse: bar < 2 && seq.length >= 6,
        swell: !isFinal && seq.length - 1 - bar <= 4 && seq.length - 1 - bar > 0
      }).forEach(function (e) {
        note(e.id, e.midi, bar * BAR + Math.round(e.at * PPQ),
             Math.round(e.dur * PPQ), e.vel);
      });
    }
    voiceState = savedVoices;
    /* serializzazione SMF formato 1 */
    function vlq(n) {
      var bytes = [n & 0x7f]; n >>= 7;
      while (n > 0) { bytes.unshift((n & 0x7f) | 0x80); n >>= 7; }
      return bytes;
    }
    function strBytes(str) {
      var out = [];
      for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0x7f);
      return out;
    }
    function trackBytes(t, isConductor) {
      var evs = [];
      if (isConductor) {
        var mpq = Math.round(60000000 / settings.bpm);
        var ks = midiKeySignature();
        var title = (songTitle || "Base") + " - base MIDI " + settings.bpm + " BPM";
        evs.push({ tick: 0, bytes: [0xff, 0x03].concat(vlq(title.length), strBytes(title)) });
        evs.push({ tick: 0, bytes: [0xff, 0x51, 0x03, (mpq >> 16) & 0xff, (mpq >> 8) & 0xff, mpq & 0xff] });
        evs.push({ tick: 0, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] });
        evs.push({ tick: 0, bytes: [0xff, 0x59, 0x02, ks.sf & 0xff, ks.minor] });
      } else {
        evs.push({ tick: 0, bytes: [0xff, 0x03].concat(vlq(t.name.length), strBytes(t.name)) });
        if (t.program !== null) evs.push({ tick: 0, bytes: [0xc0 | t.ch, t.program] });
        evs = evs.concat(t.events);
      }
      evs.sort(function (a, b) { return a.tick - b.tick; });
      var out = [], last = 0;
      evs.forEach(function (e) {
        out = out.concat(vlq(Math.max(0, e.tick - last)), e.bytes);
        last = e.tick;
      });
      out = out.concat(vlq(0), [0xff, 0x2f, 0x00]);
      var len = out.length;
      return [0x4d, 0x54, 0x72, 0x6b,
              (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff].concat(out);
    }
    var active = tracks.filter(function (t) { return t.events.length > 0; });
    var bytes = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1,
                 ((active.length + 1) >> 8) & 0xff, (active.length + 1) & 0xff,
                 (PPQ >> 8) & 0xff, PPQ & 0xff];
    bytes = bytes.concat(trackBytes(null, true));
    active.forEach(function (t) { bytes = bytes.concat(trackBytes(t, false)); });
    return { bytes: new Uint8Array(bytes), bars: totalBars,
             tracks: active.map(function (t) { return t.name; }),
             bpm: settings.bpm, key: midiKeySignature() };
  }
  function downloadMidi() {
    buildDom();
    if (!syncSong() || !seq.length) {
      setStatus("Apri un brano con accordi: la base MIDI si genera dai suoi accordi.");
      return null;
    }
    var midi = buildMidi();
    var blob = new Blob([midi.bytes], { type: "audio/midi" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (songTitle || "brano").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") +
      "-base-" + settings.bpm + "bpm.mid";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    setStatus("Base MIDI scaricata: " + midi.bars + " battute, " + midi.bpm +
      " BPM, tracce " + midi.tracks.join(", ") + ". Tonalità reale del brano selezionato.");
    return midi;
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
    /* la prova passa dalla catena vera dello strumento (EQ, ampli
       dell'elettrica, riverbero): prima saltava tutto e l'elettrica
       si sentiva diretta senza ampli */
    soloUntil[id] = Date.now() + 2800;
    applyGain(id);
    setTimeout(function () { applyGain(id); }, 2900);
    var dest = (INSTRUMENTS.filter(function (i) { return i.id === id; })[0] || {})._input;
    var opts = { dest: dest };
    if (id === "batteria") {
      playNote(id, 36, t, 0.5, 1, opts); playNote(id, 38, t + 0.28, 0.5, 0.95, opts);
      playNote(id, 42, t + 0.56, 0.4, 0.7, opts); playNote(id, 47, t + 0.84, 0.6, 0.85, opts);
    } else if (id === "basso") {
      var r = rootMidi(token, 36); if (r > 41) r -= 12;
      playNote(id, r, t, 0.7, 0.95, opts); playNote(id, r + 7, t + 0.45, 0.7, 0.85, opts);
      playNote(id, r + 12, t + 0.9, 0.9, 0.9, opts); playNote(id, r, t + 1.4, 1.1, 0.95, opts);
    } else if (id === "elettrica") {
      var p = parseChordB(token);
      var scale = isMinor(p.suffix) ? [0, 3, 5, 7, 10, 12] : [0, 2, 4, 7, 9, 12];
      var leadRoot = 64 + (((p.semi + soundingShift()) % 12) + 12) % 12; if (leadRoot > 70) leadRoot -= 12;
      [[2, 0, 0.35, 0], [4, 0.35, 0.8, -2], [5, 1.2, 0.9, 0]].forEach(function (n) {
        playNote(id, leadRoot + scale[n[0]], t + n[1], n[2], 0.85,
          { dest: dest, bendFrom: n[3], bendTime: 0.18, vibrato: n[2] >= 0.8 });
      });
    } else if (id === "xilofono") {
      chordTones(token, 72).forEach(function (midi, i) {
        playNote(id, midi, t + i * 0.24, 0.7, 0.75, opts);
      });
    } else if (id === "piano") {
      var ct2 = chordTones(token, 60);
      [ct2[0] - 12, ct2[1], (ct2[2] || ct2[0]) + 12].forEach(function (midi, i) {
        playNote(id, midi, t + i * 0.02, 2.2, 0.55, opts);
      });
      playNote(id, ct2[1] + 12, t + 0.9, 1.6, 0.45, opts);
    } else {
      var base = id === "pad" ? 57 : id === "cori" ? 62 : 60;
      chordTones(token, base).forEach(function (midi) {
        playNote(id, midi, t, 1.7, 0.5, { dest: dest, sustain: true, attack: 0.25, loop: true });
      });
    }
    setStatus("Prova da solo: " + id + " su " + chordName(token) + " (campione vero).");
  }


  /* ---------- score-following: seguimi mentre suono ---------- */
  function estBarDur() {
    /* ancorata al BPM impostato: intervalli sporchi (o auto-innescati
       dalla banda nelle casse) non possono farla collassare a ~1 s,
       altrimenti dwell e ripetizioni si accorciano e la posizione
       corre da sola (bug «le note saltano per i cavoli loro»). */
    var base = 240 / settings.bpm;
    if (!advanceIntervals.length) return base;
    var sorted = advanceIntervals.slice().sort(function (a, b) { return a - b; });
    var med = sorted[Math.floor(sorted.length / 2)];
    return Math.min(Math.min(6, base * 1.8), Math.max(Math.max(1.1, base * 0.55), med));
  }
  function minPosMs() { return Math.min(1100, Math.max(650, estBarDur() * 300)); }
  function remaining() { return seq.length - 1 - followPos; }
  function isSoloPos(pos) { return pos >= seq.length - 1; } /* solo finale vero */
  function triggerPosition() {
    if (!ctx || !seq.length) return;
    var dur = estBarDur();
    var rem = remaining();
    stopSources();
    queue = queue.filter(function (q) { return q.start > ctx.currentTime; });
    scheduleBar(followPos, ctx.currentTime + 0.03, rem === 0, {
      beat: dur / 4,
      sparse: followPos < 2 && rem >= 4,
      swell: rem > 0 && rem <= 4
    });
    lastTriggerAt = nowMs();
    /* blanking: l'attacco della banda stessa (basso/piano/batteria)
       non deve votare per il prossimo accordo */
    blankUntil = lastTriggerAt + 300;
    startUiLoop();
  }
  function setPosition(pos, source) {
    if (!seq.length) return;
    pos = Math.max(0, Math.min(seq.length - 1, pos));
    var nowT = nowMs();
    if (source === "microfono" && pos !== followPos && lastAdvanceAt) {
      var iv = (nowT - lastAdvanceAt) / 1000;
      if (iv > 0.9 && iv < 8) {
        advanceIntervals.push(iv);
        if (advanceIntervals.length > 4) advanceIntervals.shift();
      }
    }
    followPos = pos;
    lastAdvanceAt = nowT;
    resetVote(); resetRecovery(); mismatchSince = 0;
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
    return p ? (((p.semi + soundingShift()) % 12) + 12) % 12 + ":" + p.suffix.replace(/^min/, "m") : "?";
  }
  /* Nucleo di avanzamento STABILE v2 (29/12/2026, Lalo: «le note
     saltano per i cavoli loro» sul PC). Cause della v1, trovate nel
     codice: (1) la banda suona nelle casse del PC e il microfono la
     risente: con echoCancellation spenta e confidenza quasi sempre
     alta (dot senza penalita' per le note fuori accordo), bastavano
     3 frame = 390 ms in cui il prossimo accordo somigliava un po'
     piu' del corrente per avanzare, poi la banda suonava il nuovo
     accordo e il giro ricominciava da solo; (2) accordo ripetuto in
     sequenza avanzava a tempo sentendo la banda stessa; (3) i voti
     sopravvivevano al silenzio; (4) gli intervalli auto-innescati
     accorciavano la battuta stimata e quindi ogni attesa.
     Ora, per avanzare di UN accordo servono TUTTE queste cose:
     - cancellazione eco attiva sul microfono (la banda nelle casse
       viene sottratta dal browser; cuffie comunque meglio);
     - un ATTACCO nuovo tuo (pennata) dopo l'ingresso in posizione:
       senza pennata non si avanza MAI, qualunque cosa senta il
       microfono (e' la garanzia contro l'auto-innesco dalle casse);
     - il prossimo accordo deve battere il corrente con margine vero
       (coseno con penalita' per le note fuori accordo), non di un pelo;
     - 5 frame buoni consecutivi (max 1 mancato) su >=520 ms;
     - tempo minimo in posizione ~45% di battuta (min 1 s);
     - niente voti nei 450 ms dopo l'attacco della banda;
     - silenzio o frame sporchi azzerano i voti.
     Mai salti di piu' posizioni, mai indietro automatico. */
  function processDetection(token, confidence, level, ev) {
    var now = nowMs();
    if (ev && ev.onset) lastOnsetAt = now;
    if (ev) { lastMargin = ev.margin; lastCurScore = ev.cur; lastNextScore = ev.next; }
    detectedName = soundingName(token); detectedConf = confidence; micLevel = level;
    if (!seq.length) { resetVote(); updateDetectedUi(); return false; }
    var key = chordKey(token);
    var curKey = chordKey(seq[followPos]);
    var nextPos = followPos + 1;
    var nextKey = nextPos < seq.length ? chordKey(seq[nextPos]) : null;
    var freshOnset = !!(lastOnsetAt && lastOnsetAt > lastAdvanceAt && now - lastOnsetAt < 3500);
    function miss() {
      if (voteKey !== null) { voteMisses++;
        /* tolleranza proporzionale: frame cur/next alternati (banda
           nelle casse) non devono mai azzerare, sporchi isolati sì */
        if (voteMisses > voteCount + 2) resetVote(); }
    }
    function uncertain() {
      if (level > 0.02) {
        if (!uncertainSince) uncertainSince = now;
        else if (now - uncertainSince > 2500)
          setStatus("Posizione incerta: sento suonare ma non riconosco bene l'accordo, resto su " +
            chordName(seq[followPos]) + ". Correggimi con Avanti/Indietro o tocca l'accordo nel testo.");
      }
    }
    if (key === curKey) {
      /* accordo ripetuto in sequenza: MAI a tempo da solo (sentirebbe
         la banda stessa). Solo con una pennata nuova tua, dopo il
         tempo minimo, e corrente riconosciuto bene per 3 frame. */
      var strongCur = ev ? (ev.cur >= 0.50 && ev.margin >= -0.08) : confidence >= 0.55;
      if (nextKey === key && strongCur && freshOnset &&
          now - lastAdvanceAt >= minPosMs() && now >= blankUntil) {
        if (voteKey === "ripeti" + followPos) voteCount++;
        else { voteKey = "ripeti" + followPos; voteCount = 1; voteSince = now; voteMisses = 0; }
        updateDetectedUi();
        if (voteCount >= 3 && now - voteSince >= 260) {
          setPosition(nextPos, "microfono");
          return true;
        }
        return false;
      }
      /* frame sul corrente in mezzo ai voti per il prossimo: conta
         come mancato, non azzera tutto (era il blocco dopo il
         secondo accordo: cur/next alternati, voti mai a 5) */
      if (voteKey === nextPos) miss();
      uncertainSince = 0; updateDetectedUi(); return false;
    }
    if (key !== nextKey) { miss(); uncertain(); updateDetectedUi(); return false; }
    /* candidato = prossimo accordo atteso: servono le prove vere */
    var stuckLong = now - lastAdvanceAt > Math.max(3500, estBarDur() * 1400);
    var strong = ev ? (ev.margin >= 0.06 && ev.next >= 0.55) ||
                      (stuckLong && ev.margin >= 0.03 && ev.next >= 0.50)
                    : confidence >= 0.55;
    if (!strong) { miss(); uncertain(); updateDetectedUi(); return false; }
    uncertainSince = 0;
    if (now < blankUntil || now - lastAdvanceAt < minPosMs()) {
      updateDetectedUi(); return false;
    }
    /* Senza pennata rilevata (arpeggio morbido, microfono lontano,
       pennata coperta dalla banda) NON blocco per sempre: chiedo
       prove più lunghe e margine più netto. La banda suona il
       corrente, quindi il prossimo che la batte di >=0,08 per
       ~1,1 s non è la banda che si comanda da sola. */
    var noOnset = !freshOnset;
    if (noOnset && ev && ev.margin < 0.08) { miss(); updateDetectedUi(); return false; }
    if (voteKey === nextPos) voteCount++;
    else { voteKey = nextPos; voteCount = 1; voteSince = now; voteMisses = 0; }
    updateDetectedUi();
    var needVotes = noOnset ? 9 : (stuckLong && ev && ev.margin < 0.06 ? 6 : 4);
    var needMs = noOnset ? 1100 : (stuckLong && ev && ev.margin < 0.06 ? 650 : 390);
    if (voteCount < needVotes || now - voteSince < needMs) return false;
    setPosition(nextPos, "microfono");
    if (remaining() > 0)
      setStatus("Ti seguo: sei su " + chordName(seq[followPos]) + " (" + (followPos + 1) + " di " + seq.length + ")" +
        (seqWords[followPos] ? " su «" + seqWords[followPos] + "»" : "") + ".");
    return true;
  }
  function updateDetectedUi() {
    if (!els.detected) return;
    els.detected.textContent = "Accordo rilevato: " + detectedName +
      " · confidenza " + Math.round(detectedConf * 100) + "%" +
      (followActive ? " · prossimo " + Math.round(lastNextScore * 100) +
        "% (margine " + (lastMargin >= 0 ? "+" : "") + Math.round(lastMargin * 100) + ")" +
        " · pennata " + (lastOnsetAt && nowMs() - lastOnsetAt < 3500 ? "sì" : "no") +
        " · voti " + voteCount : "");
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
      if (freq < 80 || freq > 1800) continue;
      var mag = Math.pow(10, fft[b] / 20);
      if (!isFinite(mag)) continue;
      var midi = Math.round(69 + 12 * Math.log2(freq / 440));
      /* compressione: il basso della banda non deve schiacciare tutto */
      chroma[((midi % 12) + 12) % 12] += Math.sqrt(mag);
    }
    /* sottrai il fondo comune: batteria, riverbero e casse alzano
       tutte le 12 note insieme; senza questo ogni accordo sembra
       presente e la confidenza e' sempre alta (auto-innesco) */
    var sorted = chroma.slice().sort(function (a, b2) { return a - b2; });
    var floor = sorted[6] * 0.9; /* mediana */
    chroma = chroma.map(function (v) { return Math.max(0, v - floor); });
    var max = Math.max.apply(null, chroma.concat([0.000001]));
    return { chroma: chroma.map(function (v) { return v / max; }), level: level };
  }
  function templateScore(chroma, token) {
    /* coseno con penalita': le note fuori accordo abbassano il
       punteggio. Rumore largo = ~0.5 per tutti, margine ~0. */
    var p = parseChordB(token);
    var root = ((p.semi + soundingShift()) % 12 + 12) % 12;
    var ivs = intervals(p.suffix);
    var dot = 0, normT = 0, normC = 0;
    chroma.forEach(function (v) { normC += v * v; });
    ivs.forEach(function (iv, idx) {
      var w = idx === 0 ? 1 : 0.8;
      dot += w * chroma[(root + iv) % 12];
      normT += w * w;
    });
    if (normC <= 0) return 0;
    return dot / (Math.sqrt(normT) * Math.sqrt(normC));
  }
  function detectFrame() {
    if (!followActive || !micAnalyser) return;
    var data = chromaFromMic();
    micLevel = data.level;
    var now = nowMs();
    /* pennata tua: salto di energia, fuori dall'attacco della banda */
    var onset = data.level > 0.014 && (data.level > prevMicLevel * 1.35 + 0.004 || data.level - prevMicLevel > 0.014) && now >= blankUntil;
    prevMicLevel = data.level;
    if (data.level < 0.012) {
      /* silenzio: i voti NON sopravvivono (prima si accumulavano) */
      resetVote(); resetRecovery(); mismatchSince = 0; detectedConf = 0; updateDetectedUi(); return;
    }
    if (!seq.length) return;
    var curScore = templateScore(data.chroma, seq[followPos]);
    var hasNext = followPos + 1 < seq.length;
    var nextScore = hasNext ? templateScore(data.chroma, seq[followPos + 1]) : 0;
    var sameNext = hasNext && chordKey(seq[followPos + 1]) === chordKey(seq[followPos]);
    var margin = sameNext ? 0 : nextScore - curScore;
    var best = (hasNext && !sameNext && margin > 0) ? seq[followPos + 1] : seq[followPos];
    var conf = Math.max(0, Math.min(1, margin > 0 ? nextScore : curScore));
    var advanced = processDetection(best, conf, data.level,
      { margin: margin, cur: curScore, next: sameNext ? curScore : nextScore, onset: onset });
    if (advanced) return;
    /* RECUPERO POSIZIONE (29/12/2026, Lalo: «dopo seconda strofa
       piantato»). Se suoni un accordo che non e' ne' il corrente ne'
       il prossimo (avanzamento perso, strofa ripetuta, salto tuo),
       il confronto binario restava piantato per sempre. Ora: dopo
       ~1,2 s di mismatch (o >7 s senza avanzare con corrente debole)
       cerco l'accordo vero in una finestra avanti (pos+2..+28) e
       indietro (pos-24..pos-1, strofa ripetuta). Salto di recupero
       SOLO con pennata nuova, candidato forte (>=0,65) che batte
       corrente/prossimo di >=0,12, 5 frame su >=520 ms: la banda
       nelle casse (corrente forte) non puo' innescarlo. */
    var mismatch = curScore < 0.62 && nextScore < 0.62;
    if (mismatch) { if (!mismatchSince) mismatchSince = now; }
    else mismatchSince = 0;
    var stuck = now - lastAdvanceAt > 4500 && curScore < 0.68;
    if (!((mismatchSince && now - mismatchSince > 900) || stuck)) { resetRecovery(); return; }
    var seen = {}, cand = null, candScore = 0;
    function consider(i) {
      var k = chordKey(seq[i]);
      if (seen[k] || k === chordKey(seq[followPos])) return;
      if (followPos + 1 < seq.length && k === chordKey(seq[followPos + 1])) return;
      seen[k] = i;
      var sc = templateScore(data.chroma, seq[i]);
      if (sc > candScore) { candScore = sc; cand = i; }
    }
    for (var f = followPos + 2; f <= Math.min(seq.length - 1, followPos + 28); f++) consider(f);
    for (var b = followPos - 1; b >= Math.max(0, followPos - 24); b--) consider(b);
    if (cand !== null)
      recoveryStep(cand, candScore, curScore, nextScore, data.level, onset);
  }
  function recoveryStep(candPos, candScore, curScore, nextScore, level, onset) {
    var now = nowMs();
    if (onset) lastOnsetAt = now;
    var freshOnset = !!(lastOnsetAt && lastOnsetAt > lastAdvanceAt &&
                        now - lastOnsetAt < 3500);
    if (now < blankUntil || candScore < 0.58 ||
        candScore - Math.max(curScore, nextScore) < 0.07) {
      if (recoveryPos !== null) { recoveryMisses++; if (recoveryMisses > 2) resetRecovery(); }
      return false;
    }
    if (recoveryPos === candPos) recoveryCount++;
    else { recoveryPos = candPos; recoveryCount = 1; recoverySince = now; recoveryMisses = 0; }
    /* con pennata 4 frame/390 ms; senza pennata prove doppie */
    if (recoveryCount < (freshOnset ? 4 : 8) ||
        now - recoverySince < (freshOnset ? 390 : 900)) return false;
    var from = followPos;
    setPosition(candPos, "recupero");
    setStatus("Posizione recuperata: eri piantato su " + chordName(seq[from]) +
      ", ti ho ritrovato su " + chordName(seq[followPos]) +
      " (" + (followPos + 1) + " di " + seq.length + ")" +
      (seqWords[followPos] ? " su «" + seqWords[followPos] + "»" : "") + ".");
    return true;
  }
  function startListening() {
    buildDom();
    ensureCtx(); /* audio nel tap, prima di chiedere il microfono */
    if (!syncSong() || !seq.length) {
      setStatus("Apri un brano con accordi: la banda segue la sua sequenza.");
      return;
    }
    stopYouTube(false); /* mai due basi insieme */
    if (!samplesLoaded) loadSamples(false);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Questo browser non dà accesso al microfono qui. Su Firefox Windows serve https e il permesso microfono; intanto usa «Automatico BPM».");
      return;
    }
    setStatus("Chiedo il permesso microfono… Su Firefox Windows: lucchetto nella barra indirizzi → Permessi → Microfono → Consenti (e in Windows: Impostazioni → Privacy → Microfono).");
    /* cancellazione eco ACCESA: sul PC la banda esce dalle casse e
       rientra nel microfono; senza, si comandava da sola e le note
       saltavano. Il browser sottrae cio' che sta riproducendo. */
    var constraints = { audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } };
    navigator.mediaDevices.getUserMedia(constraints)
      .catch(function () { return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } }); })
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
        detectTimer = setInterval(detectFrame, 90);
        repeatTimer = setInterval(function () {
          if (followActive && remaining() > 0 && samplesLoaded &&
              nowMs() - lastTriggerAt > estBarDur() * 1000) triggerPosition();
        }, 300);
        setPosition(followPos, "inizio");
        if (samplesLoaded) triggerPosition();
        setStatus("Ti ascolto: suona, seguo gli accordi del brano. Sei su " + chordName(seq[followPos]) +
          " (" + (followPos + 1) + " di " + seq.length + "). Pennata nuova a ogni cambio: avanzo solo così, cuffie meglio.");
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
  /* ---------- Base YouTube (link scelto da Lalo, per brano) ----------
     Heroes (id 255) parte con la base scelta da Lalo il 29/12/2026.
     «CARICA LINK» salva la sua scelta per quel brano in localStorage
     (chiave stabile id/titolo): la scelta di Lalo vince sempre sulla
     predefinita e resta in questo browser. Lettore youtube-nocookie
     incorporato nella pagina, testo davanti. La base suona nella
     tonalita' del video: non segue trasposizione/capotasto. */
  var YT_LS_KEY = "canzoniere-basi-youtube-v1";
  var YT_HEROES_ID = "yfqh4M4dW1I"; /* scelta di Lalo: youtube.com/watch?v=yfqh4M4dW1I */
  var ytPlaying = false, ytVideoId = null;
  function ytSongKey() {
    if (songId !== null && songId !== undefined) return "id:" + songId;
    return "titolo:" + (songTitle || "").trim().toLowerCase();
  }
  function ytSavedMap() {
    try { return JSON.parse(localStorage.getItem(YT_LS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function ytSaved() {
    var v = ytSavedMap()[ytSongKey()];
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v.videoId || "")) return v;
    if (isHeroes()) return { videoId: YT_HEROES_ID,
      url: "https://youtube.com/watch?v=" + YT_HEROES_ID, predefinita: true };
    return null;
  }
  function ytStartSeconds(u) {
    var raw = u.searchParams.get("t") || u.searchParams.get("start") || "";
    if (/^\d+$/.test(raw)) return Number(raw);
    var m = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    if (m && (m[1] || m[2] || m[3]))
      return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
    return 0;
  }
  function parseYouTube(input) {
    var s = String(input || "").trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { videoId: s, start: 0 };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
    var u;
    try { u = new URL(s); } catch (e) { return null; }
    var host = u.hostname.toLowerCase().replace(/^www\./, "");
    var id = null;
    if (host === "youtu.be") id = u.pathname.split("/").filter(Boolean)[0] || null;
    else if (host === "youtube.com" || host === "m.youtube.com" ||
             host === "music.youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      else {
        var m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
        if (m) id = m[1];
      }
    }
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return { videoId: id, start: ytStartSeconds(u) };
  }
  function setTextIfChanged(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }
  function updateYtUi() {
    if (!els.ytBtn) return;
    var saved = ytSaved();
    var label = ytPlaying ? "■ BASE YOUTUBE\nin riproduzione — ferma"
      : saved ? "▶ BASE YOUTUBE\nsuona la base da YouTube"
      : "▶ BASE YOUTUBE\nnessuna base: carica un link";
    setTextIfChanged(els.ytBtn, label);
    setTextIfChanged(els.miniYt, ytPlaying ? "■ BASE YOUTUBE\nferma la base"
      : saved ? "▶ BASE YOUTUBE\nsuona la base"
      : "▶ BASE YOUTUBE\ncarica un link");
    els.ytBtn.classList.toggle("active", ytPlaying);
    if (els.miniYt) els.miniYt.classList.toggle("active", ytPlaying);
    setTextIfChanged(els.ytInfo, saved
      ? (saved.predefinita
          ? "Base YouTube di questo brano: quella scelta da te. Con CARICA LINK la cambi quando vuoi."
          : "La tua base YouTube salvata per questo brano: resta in questo browser.")
      : "Nessuna base YouTube salvata per questo brano: premi CARICA LINK e incolla il tuo link.");
    if (els.ytDockTitle)
      setTextIfChanged(els.ytDockTitle, songTitle ? "· " + songTitle : "");
  }
  function playYouTube(entry) {
    entry = entry || ytSaved();
    if (!entry) {
      openCarica();
      setStatus("Nessuna base YouTube per questo brano: incolla un link e premi «✓ Salva come mia base».");
      return;
    }
    if (playing || followActive) stopAll(); /* mai due basi insieme */
    buildDom();
    var start = Number(entry.start) || 0;
    els.ytFrame.src = "https://www.youtube-nocookie.com/embed/" + entry.videoId +
      "?autoplay=1&rel=0&playsinline=1" + (start ? "&start=" + start : "");
    els.ytOpen.href = "https://www.youtube.com/watch?v=" + entry.videoId +
      (start ? "&t=" + start + "s" : "");
    els.ytDock.classList.remove("hidden");
    ytPlaying = true; ytVideoId = entry.videoId;
    setStatus("Base YouTube in riproduzione" + (songTitle ? " per «" + songTitle + "»" : "") +
      ", nella tonalità del video. Testo davanti: suona pure. «Ferma base» nel lettore per fermarla; " +
      "se non parte qui, «Apri su YouTube».");
    updateYtUi(); miniActivity();
  }
  function stopYouTube(announce) {
    if (!ytPlaying && !(els.ytDock && !els.ytDock.classList.contains("hidden"))) return;
    ytPlaying = false; ytVideoId = null;
    if (els.ytFrame) els.ytFrame.removeAttribute("src");
    if (els.ytDock) els.ytDock.classList.add("hidden");
    if (announce) setStatus("Base YouTube fermata.");
    updateYtUi();
  }
  function toggleYouTube() {
    if (ytPlaying) { stopYouTube(true); return; }
    playYouTube(null);
  }
  function openCarica() {
    buildDom();
    showSheet();
    els.ytForm.classList.remove("hidden");
    var saved = ytSaved();
    els.ytInput.value = saved && !saved.predefinita ? (saved.url || "") : "";
    setTextIfChanged(els.ytMsg,
      "Va bene qualsiasi link YouTube: watch, youtu.be, shorts, live. Resta salvato per questo brano in questo browser e parte subito qui, col testo davanti.");
    els.ytInput.focus();
    els.ytInput.select();
  }
  function toggleCarica() {
    buildDom();
    if (sheet.classList.contains("hidden")) { openCarica(); return; }
    if (els.ytForm.classList.contains("hidden")) openCarica();
    else els.ytForm.classList.add("hidden");
  }
  function saveYtLink() {
    var parsed = parseYouTube(els.ytInput.value);
    if (!parsed) {
      setTextIfChanged(els.ytMsg,
        "Questo non sembra un link YouTube valido. Copia il link dal video (watch, youtu.be, shorts o live) e incollalo qui.");
      els.ytInput.focus(); els.ytInput.select();
      return;
    }
    var entry = { videoId: parsed.videoId, start: parsed.start,
      url: "https://www.youtube.com/watch?v=" + parsed.videoId +
        (parsed.start ? "&t=" + parsed.start + "s" : ""),
      savedAt: Date.now() };
    var map = ytSavedMap();
    map[ytSongKey()] = entry;
    try { localStorage.setItem(YT_LS_KEY, JSON.stringify(map)); }
    catch (e) {
      setTextIfChanged(els.ytMsg,
        "Non riesco a salvare in questo browser (spazio o permessi), ma la base parte lo stesso adesso.");
    }
    els.ytForm.classList.add("hidden");
    playYouTube(entry);
    setStatus("✓ Salvata come tua base" + (songTitle ? " per «" + songTitle + "»" : "") +
      ": resta in questo browser e parte subito, nella tonalità del video.");
    updateYtUi();
  }

  /* Un tocco sul tasto grande BASE MIDI (mini o impostazioni):
     modalità base + Play subito, microfono spento. Secondo tocco: pausa.
     Da un'altra modalità riparte dall'inizio del brano. */
  function startBase() {
    if (settings.mode === "base" && playing) { pause(); return; }
    if (settings.mode !== "base") {
      if (playing || followActive) stopAll();
      paused = false; pausedBar = 0;
      setMode("base");
    }
    togglePlay(true);
  }
  function setMode(mode) {
    settings.mode = mode; saveSettings();
    if (mode === "automatico" || mode === "base") {
      stopListening(false);
      if (mode === "base" && seq.length)
        setStatus("Base MIDI del brano: " + seq.length + " accordi, " + settings.bpm +
          " BPM, tonalità reale " + soundingName(seq[0]) + "… La banda segue la base, microfono spento. Play per partire, ⬇ Base MIDI per scaricare il file .mid.");
    }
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
    occSeqKey = songId + ":" + seq.length + ":" + displayShift() + ":" + appNotation();
  }
  /* Scorrimento fluido che segue la base (29/12/2026, Lalo: «il testo
     deve scorre meglio da solo seguendo la base»). Prima saltava con
     scrollIntoView solo quando l'accordo usciva dallo schermo, e la
     riga finiva sul bordo. Ora: animazione continua (rAF) con
     inseguimento esponenziale smorzato, riga corrente tenuta circa al
     40% dell'altezza visibile, e durante la battuta il testo avanza
     gia' verso l'accordo dopo in proporzione a barProgress, cosi' il
     movimento e' costante invece che a scatti a ogni cambio.
     Cambio colonna (testo a due colonne): niente interpolazione
     all'indietro, si scivola dolcemente alla nuova posizione.
     Se Lalo scorre a mano (rotella, dito, barra destra) lo
     scorrimento automatico si sospende 6 secondi e poi riprende. */
  var scrollRaf = null, scrollLastTs = 0, scrollSuspendUntil = 0,
      scrollTargetY = null, scrollListenersOn = false;
  function ensureScrollListeners() {
    if (scrollListenersOn) return;
    var scrollerEl = document.getElementById("scroller");
    if (!scrollerEl) return;
    scrollListenersOn = true;
    function suspend() { scrollSuspendUntil = performance.now() + 6000; }
    scrollerEl.addEventListener("wheel", suspend, { passive: true });
    scrollerEl.addEventListener("touchmove", suspend, { passive: true });
    var bar = document.getElementById("scrollbar");
    if (bar) bar.addEventListener("pointerdown", suspend);
  }
  function segScrollY(seg, scrollerEl) {
    var r = seg.getBoundingClientRect(), sr = scrollerEl.getBoundingClientRect();
    return scrollerEl.scrollTop + (r.top - sr.top);
  }
  function followScrollTick(ts) {
    scrollRaf = null;
    if (!panelOpen() || !(playing || followActive)) { scrollTargetY = null; return; }
    var scrollerEl = document.getElementById("scroller");
    var idx = displayIndex();
    var here = occMap[idx];
    if (scrollerEl && here && performance.now() >= scrollSuspendUntil) {
      var maxScroll = scrollerEl.scrollHeight - scrollerEl.clientHeight;
      if (maxScroll > 4) {
        var anchor = scrollerEl.clientHeight *
          (window.innerWidth <= 640 ? 0.34 : 0.4);
        var yHere = segScrollY(here, scrollerEl);
        var target = yHere - anchor;
        var next = occMap[idx + 1];
        if (next && next !== here) {
          var dy = segScrollY(next, scrollerEl) - yHere;
          /* stessa colonna e passo ragionevole: avanza durante la
             battuta; cambio colonna (dy negativo): resta fermo e
             scivola al cambio, senza tornare indietro a scatti */
          if (dy > 0 && dy < scrollerEl.clientHeight) {
            var pr = Math.min(1, Math.max(0, barProgress));
            target += dy * 0.85 * (pr * pr * (3 - 2 * pr));
          }
        }
        target = Math.max(0, Math.min(maxScroll, target));
        scrollTargetY = target;
        var dt = scrollLastTs ? Math.min(0.05, (ts - scrollLastTs) / 1000) : 0.016;
        var diff = target - scrollerEl.scrollTop;
        if (Math.abs(diff) > 0.4) {
          var k = window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? 1 : 1 - Math.exp(-dt / 0.3);
          scrollerEl.scrollTop += diff * k;
        }
      } else {
        scrollTargetY = scrollerEl.scrollTop;
      }
    }
    scrollLastTs = ts;
    scrollRaf = requestAnimationFrame(followScrollTick);
  }
  function startFollowScroll() {
    ensureScrollListeners();
    if (!scrollRaf) {
      scrollLastTs = 0;
      scrollRaf = requestAnimationFrame(followScrollTick);
    }
  }
  function highlightPosition() {
    var body = document.getElementById("songBody");
    if (!body) return;
    var idx = displayIndex();
    if (occSeqKey !== songId + ":" + seq.length + ":" + displayShift() + ":" + appNotation() ||
        (occMap[idx] && !document.contains(occMap[idx]))) mapOccurrences();
    if (idx === highlightedIndex && panelOpen()) return;
    highlightedIndex = idx;
    body.querySelectorAll(".banda-here,.banda-nextseg").forEach(function (seg) {
      seg.classList.remove("banda-here"); seg.classList.remove("banda-nextseg");
    });
    if (!panelOpen()) { highlightedIndex = -2; return; }
    var here = occMap[idx], next = occMap[idx + 1];
    if (here) here.classList.add("banda-here");
    if (playing || followActive) startFollowScroll();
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
        (appCapo() > 0 ? " · capo " + appCapo() + ", suona " + soundingName(seq[idx]) :
         appShift() ? " · trasposta " + (appShift() > 0 ? "+" : "") + appShift() : "");
      els.miniCur.textContent = chordName(seq[idx]);
      els.miniInfo.textContent = "→ " + nxt + " · " + (idx + 1) + "/" + seq.length;
    }
    if (els.followPanel) els.followPanel.classList.toggle("hidden", settings.mode !== "seguimi");
    if (els.transport) els.transport.classList.toggle("hidden", settings.mode === "seguimi");
    if (els.micBtn) els.micBtn.textContent = followActive ? "🎤 Ti sto ascoltando — ferma" : "🎤 Inizia ad ascoltarmi";
    if (settings.mode === "seguimi" && seq.length) {
      els.pos.textContent = "Sei qui: posizione " + (idx + 1) + " di " + seq.length +
        (seqWords[idx] ? " su «" + seqWords[idx] + "»" : "") +
        (appCapo() > 0 ? " · capo " + appCapo() + ": forma " + chordName(seq[idx]) +
          ", suona " + soundingName(seq[idx]) + " (banda sul suono reale)" :
          appShift() !== 0 ? " · trasposta " + (appShift() > 0 ? "+" : "") + appShift() +
          ": suona " + soundingName(seq[idx]) : "") +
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
    var nextIsSolo = seq.length && settings.inst.elettrica.on && idx + 1 === seq.length;
    els.warn.textContent = "Chiusura finale: elettrica sull'ultimo accordo";
    els.warn.classList.toggle("hidden", !(((playing || followActive) && nextIsSolo && !isFinalNow)));
    var label = playing ? "❚❚ Pausa" : (paused ? "▶ Riprendi" : "▶ Play");
    els.playBtn.textContent = label;
    els.miniPlay.textContent = settings.mode === "seguimi"
      ? (followActive ? "❚❚ Ferma ascolto" : "🎤 Ascoltami")
      : (playing ? "❚❚ Pausa" : (paused ? "▶ Riprendi" : "▶ Play"));
    els.playBtn.disabled = samplesLoading || !seq.length;
    var baseLabel = settings.mode === "base" && playing ? "❚❚ BASE MIDI\npausa"
      : settings.mode === "base" && paused ? "▶ BASE MIDI\nriprendi la base"
      : "▶ BASE MIDI\nsuona la base";
    [els.miniBase, els.baseBig].forEach(function (b) {
      if (!b) return;
      b.textContent = b === els.baseBig && baseLabel.indexOf("suona") >= 0
        ? "▶ BASE MIDI\nsuona la base di questo brano" : baseLabel;
      b.classList.toggle("active", settings.mode === "base");
      b.disabled = !seq.length;
    });
    INSTRUMENTS.forEach(function (inst) {
      if (!inst._dot) return;
      var r = readiness[inst.id];
      inst._dot.textContent = r.state === "pronto" ? "●" : r.state === "carico" ? "◐" : r.state === "manca" ? "✕" : "○";
      inst._dot.className = "banda-dot " + r.state;
      inst._dot.title = "Campioni " + inst.label + ": " + r.state + (r.total ? " (" + r.ready + "/" + r.total + ")" : "");
      inst._prova.disabled = samplesLoading;
    });
    updateYtUi();
    gkRender();
  }
  function startUiLoop() {
    startFollowScroll();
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
        var elapsed = (nowMs() - lastTriggerAt) / 1000;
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
      if (isHeroes()) { /* tempo e stile veri del brano */
        settings.bpm = 113; settings.style = "rock"; saveSettings();
        if (els.bpm) { els.bpm.value = "113"; els.bpmVal.textContent = "113 BPM"; }
        if (els.styleSeg) els.styleSeg.querySelectorAll("button").forEach(function (x) {
          x.classList.toggle("active", x.dataset.style === "rock"); });
      }
      currentBar = -1; followPos = 0; advanceIntervals = []; occMap = []; occSeqKey = "";
      detectedName = "—"; detectedConf = 0;
      if (panelOpen()) {
        setStatus(seq.length
          ? seq.length + " accordi in sequenza. Tocca Play: 1 accordo = 1 battuta."
          : "Nessun accordo tra parentesi quadre in questo brano.");
      }
      updateUi();
    }
    /* cambio trasposizione/capotasto/notazione a banda aperta:
       riaggancia subito forma mostrata, highlight e suono reale */
    var tKey = appShift() + ":" + appCapo() + ":" + appNotation();
    if (tKey !== lastTonalityKey) {
      var first = lastTonalityKey === "";
      lastTonalityKey = tKey;
      occMap = []; occSeqKey = ""; highlightedIndex = -2;
      if (!first && panelOpen() && seq.length) {
        setStatus("Tonalità aggiornata: forma " + chordName(seq[followPos]) +
          (appCapo() > 0 ? " col capo " + appCapo() : "") +
          ", suona " + soundingName(seq[followPos]) + ". Banda e ascolto sul suono reale.");
        resetVote();
        if (followActive && samplesLoaded) triggerPosition();
        highlightPosition();
        updateUi();
      }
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
    if ((e.code === "Space" || e.key === " ") && (panelOpen() || gk.open)) {
      var t = e.target;
      if (!(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)))
        e.preventDefault();
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && gk.open) { closeGuitaraoke(); return; }
    if (e.key === "Escape" && panelOpen()) {
      /* Esc una volta: impostazioni -> mini a lato; Esc ancora: chiuso. */
      if (sheet && !sheet.classList.contains("hidden")) showMini();
      else closePanel();
      return;
    }
    if (e.code !== "Space" && e.key !== " ") return;
    if (!panelOpen() && !gk.open) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    if (ytPlaying) { stopYouTube(true); return; }
    if (settings.mode === "seguimi") { followActive ? stopListening(true) : startListening(); }
    else togglePlay(false);
  });
  setInterval(function () { if (panelOpen() || playing) syncSong(); }, 600);


  /* ---------- Guitaraoke (29/12/2026) ----------
     Come nel video mandato da Lalo: schermo intero, testo grande,
     parola che si accende a tempo (cantate arancioni, prossime
     azzurre), accordo con diagramma delle dita, barra delle battute
     coi 4 tempi, sezioni cliccabili, riga successiva in anteprima,
     count-in grande. Sincronizzato con Base MIDI e Seguimi
     (trasposizione/capotasto compresi); con la base YouTube NON si
     aggancia, perche' non ha i tempi delle parole: e' scritto nel
     Guitaraoke stesso. Le parole dentro una battuta si accendono in
     proporzione tra un accordo e il prossimo: stima dal foglio
     accordi, non la registrazione originale. */
  var gk = { open: false, lines: [], sections: [], key: "", curLine: -1,
             curWordText: "", renderKey: "", els: {} };
  function gkBuildData() {
    var song = null;
    try { song = typeof current !== "undefined" ? current : null; } catch (e) { song = null; }
    var body = "";
    try { body = song && typeof bodyOf === "function" ? bodyOf(song) : (song ? (song.body || "") : ""); }
    catch (e) { body = song ? (song.body || "") : ""; }
    var key = songId + ":" + body.length + ":" + displayShift() + ":" + appNotation();
    if (gk.key === key && gk.lines.length) return;
    gk.key = key; gk.lines = []; gk.sections = []; gk.renderKey = ""; gk.curLine = -1;
    var chordCounter = 0, lastSeg = -1, order = 0;
    String(body).split("\n").forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      if (!line.includes("[") &&
          /^(intro|strofa|ritornello|pre-?ritornello|ponte|bridge|chorus|verse|finale|outro|interludio|stacco|assolo)\b/i.test(line) &&
          line.length < 40) {
        gk.sections.push({ label: line, chordIdx: chordCounter });
        return;
      }
      var words = [], pending = [], spaceBefore = false;
      var re = /\[([^\]]+)\]|([^\s\[\]]+)|(\s+)/g, m;
      while ((m = re.exec(raw)) !== null) {
        if (m[3] !== undefined) { spaceBefore = true; continue; }
        if (m[1] !== undefined) {
          if (parseChordB(m[1])) pending.push({ token: m[1].trim(), idx: chordCounter++ });
          continue;
        }
        /* piu' accordi prima di una parola: i primi sono battute
           strumentali (segnaposto), la parola cade sull'ultimo */
        for (var pi = 0; pi < pending.length - 1; pi++)
          words.push({ text: "♪", chord: pending[pi], seg: pending[pi].idx,
                       order: order++, spaceBefore: true });
        var ch = pending.length ? pending[pending.length - 1] : null;
        if (ch) lastSeg = ch.idx;
        words.push({ text: m[2], chord: ch, seg: lastSeg, order: order++,
                     spaceBefore: spaceBefore || words.length === 0 });
        pending = []; spaceBefore = false;
      }
      pending.forEach(function (c) {
        words.push({ text: "♪", chord: c, seg: c.idx, order: order++, spaceBefore: true });
        lastSeg = c.idx;
      });
      if (words.length) gk.lines.push({ words: words });
    });
    if (!gk.lines.length && seq.length)
      gk.lines.push({ words: seq.map(function (t, i) {
        return { text: "♪", chord: { token: t, idx: i }, seg: i, order: i, spaceBefore: true };
      }) });
    if (!gk.sections.length || gk.sections[0].chordIdx > 0)
      gk.sections.unshift({ label: "Inizio", chordIdx: 0 });
    if (gk.sections.length === 1 && seq.length > 32)
      for (var b = 16; b < seq.length; b += 16)
        gk.sections.push({ label: "Battuta " + (b + 1), chordIdx: b });
    var seen = {};
    gk.sections = gk.sections.filter(function (x) {
      if (seen[x.chordIdx]) return false; seen[x.chordIdx] = 1; return true;
    });
  }
  function gkShape(token) {
    var p = parseChordB(token); if (!p) return null;
    var semi = ((p.semi + displayShift()) % 12 + 12) % 12;
    var suf = p.suffix || "";
    var kind = isMinor(suf) ? (/7|9/.test(suf) ? "m7" : "m")
      : /maj7|7\+/.test(suf) ? "maj7" : /7|9|11|13/.test(suf) ? "7"
      : /sus/.test(suf) ? "sus4" : "maj";
    var open = {
      "0:maj": [[-1,3,2,0,1,0],[0,3,2,0,1,0]], "2:maj": [[-1,-1,0,2,3,2],[0,0,0,1,3,2]],
      "4:maj": [[0,2,2,1,0,0],[0,2,3,1,0,0]], "7:maj": [[3,2,0,0,0,3],[2,1,0,0,0,3]],
      "9:maj": [[-1,0,2,2,2,0],[0,0,1,2,3,0]], "5:maj": [[1,3,3,2,1,1],[1,3,4,2,1,1]],
      "2:m": [[-1,-1,0,2,3,1],[0,0,0,2,3,1]], "4:m": [[0,2,2,0,0,0],[0,2,3,0,0,0]],
      "9:m": [[-1,0,2,2,1,0],[0,0,2,3,1,0]],
      "0:7": [[-1,3,2,3,1,0],[0,3,2,4,1,0]], "2:7": [[-1,-1,0,2,1,2],[0,0,0,2,1,3]],
      "4:7": [[0,2,0,1,0,0],[0,2,0,1,0,0]], "7:7": [[3,2,0,0,0,1],[3,2,0,0,0,1]],
      "9:7": [[-1,0,2,0,2,0],[0,0,2,0,3,0]], "11:7": [[-1,2,1,2,0,2],[0,2,1,3,0,4]],
      "9:m7": [[-1,0,2,0,1,0],[0,0,2,0,1,0]], "4:m7": [[0,2,2,0,3,0],[0,1,2,0,3,0]],
      "2:m7": [[-1,-1,0,2,1,1],[0,0,0,2,1,1]],
      "0:maj7": [[-1,3,2,0,0,0],[0,3,2,0,0,0]], "5:maj7": [[-1,-1,3,2,1,0],[0,0,3,2,1,0]],
      "7:maj7": [[3,2,0,0,0,2],[2,1,0,0,0,3]],
      "2:sus4": [[-1,-1,0,2,3,3],[0,0,0,1,3,4]], "9:sus4": [[-1,0,2,2,3,0],[0,0,1,2,3,0]],
      "4:sus4": [[0,2,2,2,0,0],[0,2,3,4,0,0]]
    };
    var hit = open[semi + ":" + kind];
    if (hit) return { frets: hit[0], fingers: hit[1] };
    var fE = ((semi - 4) % 12 + 12) % 12, fA = ((semi - 9) % 12 + 12) % 12;
    var eShapes = { maj: [[0,2,2,1,0,0],[1,3,4,2,1,1]], m: [[0,2,2,0,0,0],[1,3,4,1,1,1]],
      "7": [[0,2,0,1,0,0],[1,3,1,2,1,1]], m7: [[0,2,0,0,0,0],[1,3,1,1,1,1]],
      maj7: [[0,2,1,1,0,0],[1,3,2,2,1,1]], sus4: [[0,2,2,2,0,0],[1,3,4,2,1,1]] };
    var aShapes = { maj: [[-1,0,2,2,2,0],[0,1,2,3,4,1]], m: [[-1,0,2,2,1,0],[0,1,3,4,2,1]],
      "7": [[-1,0,2,0,2,0],[0,1,3,1,4,1]], m7: [[-1,0,2,0,1,0],[0,1,3,1,2,1]],
      maj7: [[-1,0,2,1,2,0],[0,1,3,2,4,1]], sus4: [[-1,0,2,2,3,0],[0,1,2,3,4,1]] };
    var useE = fE > 0 && (fA === 0 || fE <= fA);
    var f = useE ? fE : (fA || 12), base = useE ? eShapes[kind] : aShapes[kind];
    return { frets: base[0].map(function (x) { return x < 0 ? -1 : x + f; }),
             fingers: base[1].slice() };
  }
  function gkDiagram(token, label) {
    var wrap = el("div", "gk-diagram");
    wrap.appendChild(el("div", "gk-diagram-name", label));
    var sh = gkShape(token);
    if (!sh) { wrap.appendChild(el("div", "gk-diagram-none", "—")); return wrap; }
    var pos = sh.frets.filter(function (x) { return x > 0; });
    var baseFret = !pos.length || Math.max.apply(null, pos) <= 4 ? 1
      : Math.min.apply(null, pos);
    if (baseFret > 1 && Math.max.apply(null, pos) - baseFret > 3) baseFret = Math.max.apply(null, pos) - 3;
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 72 96"); svg.setAttribute("class", "gk-svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Diagramma accordo " + label + ", tasti " +
      sh.frets.map(function (x) { return x < 0 ? "x" : x; }).join(" "));
    function node(tag, attrs, text) {
      var n = document.createElementNS(NS, tag);
      for (var k in attrs) n.setAttribute(k, attrs[k]);
      if (text) n.textContent = text;
      svg.appendChild(n); return n;
    }
    for (var si = 0; si < 6; si++) {
      var x = 8 + si * 11.2;
      node("line", { x1: x, y1: 18, x2: x, y2: 86, "class": "gk-string" });
      var fr = sh.frets[si];
      node("text", { x: x, y: 12, "class": "gk-xo", "text-anchor": "middle" },
           fr < 0 ? "×" : fr === 0 ? "○" : "");
      if (fr > 0) {
        var row = fr - baseFret;
        if (row >= 0 && row < 4) {
          node("circle", { cx: x, cy: 26.5 + row * 17, r: 7.5, "class": "gk-dot" });
          if (sh.fingers[si])
            node("text", { x: x, y: 30 + row * 17, "class": "gk-finger",
                           "text-anchor": "middle" }, String(sh.fingers[si]));
        }
      }
    }
    for (var fi = 0; fi < 5; fi++)
      node("line", { x1: 8, y1: 18 + fi * 17, x2: 64, y2: 18 + fi * 17,
                     "class": fi === 0 && baseFret === 1 ? "gk-nut" : "gk-fret" });
    if (baseFret > 1)
      node("text", { x: 69, y: 30, "class": "gk-basefret", "text-anchor": "end" },
           baseFret + "°");
    wrap.appendChild(svg);
    return wrap;
  }
  function gkJump(idx) {
    if (!seq.length) return;
    idx = Math.max(0, Math.min(seq.length - 1, idx));
    ensureCtx();
    if (settings.mode === "seguimi") setPosition(idx, "manuale");
    else if (playing) { if (samplesLoaded) startFrom(idx); }
    else { paused = true; pausedBar = idx; currentBar = -1; barProgress = 0; }
    gk.renderKey = "";
    updateUi();
  }
  function buildGkDom() {
    if (gk.els.root) return;
    var root = el("div", "guitaraoke hidden"); root.id = "guitaraoke";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Guitaraoke, testo grande a tempo");
    var head = el("div", "gk-head");
    head.appendChild(el("strong", "gk-brand", "🎤 Guitaraoke"));
    gk.els.title = el("span", "gk-title", ""); head.appendChild(gk.els.title);
    gk.els.pos = el("span", "gk-pos", ""); head.appendChild(gk.els.pos);
    gk.els.close = el("button", "chip banda-close-big", "× Chiudi");
    gk.els.close.setAttribute("aria-label", "Chiudi il Guitaraoke");
    head.appendChild(gk.els.close);
    root.appendChild(head);
    gk.els.sections = el("div", "gk-sections"); root.appendChild(gk.els.sections);
    var stage = el("div", "gk-stage");
    gk.els.diagrams = el("div", "gk-diagrams"); stage.appendChild(gk.els.diagrams);
    var lines = el("div", "gk-lines");
    gk.els.line = el("div", "gk-line"); lines.appendChild(gk.els.line);
    gk.els.nextLine = el("div", "gk-nextline"); lines.appendChild(gk.els.nextLine);
    stage.appendChild(lines);
    gk.els.count = el("div", "gk-count hidden", ""); stage.appendChild(gk.els.count);
    root.appendChild(stage);
    var bar = el("div", "gk-barwrap");
    gk.els.beats = [];
    for (var bi = 0; bi < 4; bi++) {
      var beat = el("span", "gk-beat", String(bi + 1)); gk.els.beats.push(beat);
      bar.appendChild(beat);
    }
    var track = el("div", "gk-track");
    gk.els.fill = el("div", "gk-fill"); track.appendChild(gk.els.fill);
    bar.appendChild(track);
    root.appendChild(bar);
    var controls = el("div", "gk-controls");
    gk.els.base = el("button", "banda-base-big gk-ctl", "▶ BASE MIDI");
    gk.els.follow = el("button", "banda-base-big banda-gk-big gk-ctl", "🎤 Seguimi");
    gk.els.prev = el("button", "chip gk-chip", "‹ Accordo");
    gk.els.next = el("button", "chip gk-chip", "Accordo ›");
    gk.els.bpmDown = el("button", "chip gk-chip", "BPM −");
    gk.els.bpmVal = el("span", "gk-bpm", "");
    gk.els.bpmUp = el("button", "chip gk-chip", "BPM +");
    gk.els.loop = el("button", "chip gk-chip", "Loop");
    gk.els.stop = el("button", "chip banda-stop gk-chip", "■ Stop");
    [gk.els.base, gk.els.follow, gk.els.prev, gk.els.next, gk.els.bpmDown,
     gk.els.bpmVal, gk.els.bpmUp, gk.els.loop, gk.els.stop]
      .forEach(function (n) { controls.appendChild(n); });
    root.appendChild(controls);
    root.appendChild(el("p", "gk-note",
      "Parole arancioni = già cantate, azzurre = in arrivo. Dentro una battuta " +
      "si accendono in proporzione tra un accordo e il prossimo: è una stima dal " +
      "foglio accordi. Segue Base MIDI e Seguimi (trasposizione e capotasto compresi); " +
      "con la base YouTube non si aggancia, perché non ha i tempi delle parole."));
    document.body.appendChild(root);
    gk.els.root = root;
    gk.els.close.addEventListener("click", closeGuitaraoke);
    gk.els.base.addEventListener("click", startBase);
    gk.els.follow.addEventListener("click", function () {
      if (followActive) { stopListening(true); return; }
      setMode("seguimi"); startListening();
    });
    gk.els.prev.addEventListener("click", function () { gkJump(displayIndex() - 1); });
    gk.els.next.addEventListener("click", function () { gkJump(displayIndex() + 1); });
    function bpmBy(d) {
      settings.bpm = Math.min(160, Math.max(50, settings.bpm + d)); saveSettings();
      if (els.bpm) { els.bpm.value = String(settings.bpm);
        els.bpmVal.textContent = settings.bpm + " BPM"; }
      updateUi();
    }
    gk.els.bpmDown.addEventListener("click", function () { bpmBy(-2); });
    gk.els.bpmUp.addEventListener("click", function () { bpmBy(2); });
    gk.els.loop.addEventListener("click", function () {
      settings.loop = !settings.loop; saveSettings();
      if (els.loopBtn) els.loopBtn.setAttribute("aria-pressed", settings.loop ? "true" : "false");
      updateUi();
    });
    gk.els.stop.addEventListener("click", function () { stopAll(); });
  }
  function openGuitaraoke() {
    buildDom(); buildGkDom(); ensureCtx();
    if (!syncSong()) return;
    showMini(); /* banda pronta dietro, Guitaraoke davanti a schermo intero */
    if (seq.length && !samplesLoaded && !samplesLoading) loadSamples(false);
    gkBuildData();
    gk.open = true; gk.renderKey = "";
    gk.els.root.classList.remove("hidden");
    document.body.classList.add("gk-open");
    gkRenderSections();
    gkRender();
    updateUi();
  }
  function closeGuitaraoke() {
    gk.open = false;
    if (gk.els.root) gk.els.root.classList.add("hidden");
    document.body.classList.remove("gk-open");
  }
  function gkRenderSections() {
    if (!gk.els.sections) return;
    gk.els.sections.innerHTML = "";
    gk.sections.forEach(function (sec) {
      var b = el("button", "chip gk-section", sec.label);
      b.addEventListener("click", function () { gkJump(sec.chordIdx); });
      gk.els.sections.appendChild(b);
    });
  }
  function gkRenderLine(container, line, curOrder, isCurrent) {
    container.innerHTML = "";
    if (!line) return;
    line.words.forEach(function (w) {
      if (w.spaceBefore && container.childNodes.length)
        container.appendChild(document.createTextNode(" "));
      var span = el("span", "gk-word");
      if (w.chord) span.appendChild(el("span", "gk-chord", chordName(w.chord.token)));
      var txt = el("span", "gk-wordtext", w.text);
      if (isCurrent) {
        txt.classList.add(w.order < curOrder ? "sung" :
                          w.order === curOrder ? "now" : "upcoming");
        if (w.order === curOrder) span.classList.add("now-wrap");
      }
      span.appendChild(txt);
      container.appendChild(span);
    });
  }
  function gkRender() {
    if (!gk.open || !gk.els.root) return;
    gkBuildData();
    var idx = seq.length ? displayIndex() : 0;
    var segWords = [];
    gk.lines.forEach(function (l) { l.words.forEach(function (w) {
      if (w.seg === idx) segWords.push(w); }); });
    var active = playing || followActive;
    var curOrder = -1;
    if (segWords.length && countInBeat === 0) {
      var pos = active ? Math.floor(Math.min(0.999, Math.max(0, barProgress)) * segWords.length) : 0;
      curOrder = segWords[Math.min(segWords.length - 1, pos)].order;
    }
    var curLine = 0;
    for (var li = 0; li < gk.lines.length; li++) {
      if (gk.lines[li].words.some(function (w) { return w.seg === idx; })) { curLine = li; break; }
      if (gk.lines[li].words.some(function (w) { return w.seg < idx; })) curLine = li;
    }
    gk.curLine = curLine;
    var curWord = null;
    gk.lines.forEach(function (l) { l.words.forEach(function (w) {
      if (w.order === curOrder) curWord = w; }); });
    gk.curWordText = curWord ? curWord.text : "";
    var rKey = [songId, idx, curLine, curOrder, countInBeat, settings.mode,
                playing, followActive, settings.bpm, settings.loop].join(":");
    /* barra e tempi si muovono a ogni tick, il resto solo ai cambi */
    gk.els.fill.style.width = Math.round((active ? barProgress : 0) * 100) + "%";
    gk.els.beats.forEach(function (beat, i) {
      beat.classList.toggle("on", active && i <= barBeat);
      beat.classList.toggle("now", active && i === barBeat);
    });
    if (rKey === gk.renderKey) return;
    gk.renderKey = rKey;
    gk.els.title.textContent = songTitle;
    gk.els.pos.textContent = seq.length
      ? "Battuta " + (idx + 1) + " di " + seq.length + " · " + settings.bpm + " BPM" : "";
    gkRenderLine(gk.els.line, gk.lines[curLine], curOrder, true);
    gkRenderLine(gk.els.nextLine, gk.lines[curLine + 1], -1, false);
    gk.els.diagrams.innerHTML = "";
    if (seq.length) {
      gk.els.diagrams.appendChild(gkDiagram(seq[idx], chordName(seq[idx])));
      if (idx + 1 < seq.length) {
        var nx = gkDiagram(seq[idx + 1], "→ " + chordName(seq[idx + 1]));
        nx.classList.add("gk-diagram-next");
        gk.els.diagrams.appendChild(nx);
      }
    }
    gk.els.count.textContent = countInBeat > 0 ? String(countInBeat) : "";
    gk.els.count.classList.toggle("hidden", !(countInBeat > 0 && playing));
    gk.els.base.textContent = settings.mode === "base" && playing ? "❚❚ BASE MIDI"
      : settings.mode === "base" && paused ? "▶ BASE MIDI · riprendi" : "▶ BASE MIDI";
    gk.els.follow.textContent = followActive ? "❚❚ Ferma ascolto" : "🎤 Seguimi";
    gk.els.bpmVal.textContent = settings.bpm + " BPM";
    gk.els.loop.setAttribute("aria-pressed", settings.loop ? "true" : "false");
    gk.els.loop.classList.toggle("active", settings.loop);
    gk.els.sections.querySelectorAll(".gk-section").forEach(function (b, i) {
      var sec = gk.sections[i], nextSec = gk.sections[i + 1];
      b.classList.toggle("active", !!sec && idx >= sec.chordIdx &&
        (!nextSec || idx < nextSec.chordIdx));
    });
  }

  var openBtn = document.getElementById("bandaBtn");
  if (openBtn) openBtn.addEventListener("click", openPanel);
  var gkOpenBtn = document.getElementById("guitaraokeBtn");
  if (gkOpenBtn) gkOpenBtn.addEventListener("click", openGuitaraoke);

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
    openGuitaraoke: openGuitaraoke,
    closeGuitaraoke: closeGuitaraoke,
    close: closePanel,
    togglePlay: function () { togglePlay(false); },
    stop: stopAll,
    restart: restart,
    prova: provaSolo,
    setMode: setMode,
    /* hook di test non visibile: simula il riconoscimento microfono */
    _test: {
      /* simulazione frame microfono con orologio virtuale:
         frames = [{token, margin, cur, next, level, onset, dt}] */
      simulate: function (frames) {
        ensureCtx();
        if (!followActive) followActive = true;
        var advances = 0;
        frames.forEach(function (f) {
          testClockOffset += (f.dt == null ? 130 : f.dt);
          if (f.level != null && f.level < 0.012) { resetVote(); prevMicLevel = f.level; return; }
          var ev = { margin: f.margin || 0, cur: f.cur || 0, next: f.next || 0, onset: !!f.onset };
          if (processDetection(f.token, f.conf == null ? 0.5 + ev.margin * 1.8 : f.conf,
              f.level == null ? 0.08 : f.level, ev)) advances++;
        });
        return { advances: advances, followPos: followPos };
      },
      advanceClock: function (ms) { testClockOffset += ms; return nowMs(); },
      simulateRecovery: function (frames) {
        ensureCtx(); if (!followActive) followActive = true;
        var jumps = 0;
        frames.forEach(function (f) {
          testClockOffset += (f.dt == null ? 130 : f.dt);
          if (recoveryStep(f.pos, f.score, f.cur, f.next, f.level == null ? 0.09 : f.level, !!f.onset)) jumps++;
        });
        return { jumps: jumps, followPos: followPos };
      },
      injectChord: function (token, conf) {
        ensureCtx();
        if (!followActive) followActive = true; /* ascolto simulato, senza microfono */
        testClockOffset += 1600; /* oltre tempo minimo e blanking */
        var frames = [];
        for (var i = 0; i < 8; i++)
          frames.push({ token: token, margin: 0.35, cur: 0.35, next: 0.75, level: 0.08, onset: i === 0, dt: 130 });
        var r = this.simulate(frames);
        return { advanced: r.advances > 0, followPos: followPos };
      },
      setPosition: function (pos) { ensureCtx(); setPosition(pos, "test"); },
      names: function (token) { return { forma: chordName(token), suona: soundingName(token) }; },
      intervals: function (token) { var p = parseChordB(token); return p ? intervals(p.suffix) : null; },
      arrange: function (index, isFinal) {
        var counts = {};
        arrangeBar(index, !!isFinal, { sparse: index < 2, swell: false })
          .forEach(function (e) { counts[e.id] = (counts[e.id] || 0) + 1; });
        return counts;
      },
      parseYouTube: function (s) { return parseYouTube(s); },
      buildMidi: function () { var m = buildMidi(); return m ? { size: m.bytes.length, bars: m.bars, tracks: m.tracks, bpm: m.bpm, key: m.key, head: Array.from(m.bytes.slice(0, 14)) } : null; }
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
        shift: appShift(), capo: appCapo(), displayShift: displayShift(),
        soundingShift: soundingShift(),
        displayChordAtPos: seq.length ? chordName(seq[followPos]) : null,
        soundingChordAtPos: seq.length ? soundingName(seq[followPos]) : null,
        sheetVisible: !!(sheet && !sheet.classList.contains("hidden")),
        miniVisible: !!(mini && !mini.classList.contains("hidden")),
        countInBeat: countInBeat, barBeat: barBeat, barProgress: barProgress,
        highlightedIndex: highlightedIndex,
        scroll: (function () {
          var sc = document.getElementById("scroller");
          return sc ? { top: Math.round(sc.scrollTop), target: scrollTargetY === null ? null : Math.round(scrollTargetY),
                        max: Math.round(sc.scrollHeight - sc.clientHeight),
                        suspended: performance.now() < scrollSuspendUntil } : null;
        })(),
        detectedName: detectedName, detectedConf: detectedConf, micLevel: micLevel,
        estBarDur: estBarDur(), remaining: seq.length ? remaining() : null,
        followDebug: { voteCount: voteCount, voteKey: voteKey, margin: lastMargin,
          curScore: lastCurScore, nextScore: lastNextScore,
          sinceAdvanceMs: lastAdvanceAt ? Math.round(nowMs() - lastAdvanceAt) : null,
          sinceOnsetMs: lastOnsetAt ? Math.round(nowMs() - lastOnsetAt) : null,
          minPosMs: Math.round(minPosMs()) },
        seqWords: seqWords.slice(),
        guitaraoke: { open: gk.open, line: gk.curLine, word: gk.curWordText,
          sections: gk.sections.map(function (x) { return x.label; }),
          lines: gk.lines.length },
        youtube: { playing: ytPlaying, videoId: ytVideoId,
          saved: ytSaved(), songKey: ytSongKey(),
          embedSrc: els.ytFrame ? (els.ytFrame.getAttribute("src") || null) : null,
          dockVisible: !!(els.ytDock && !els.ytDock.classList.contains("hidden")) }
      };
    }
  };
})();
