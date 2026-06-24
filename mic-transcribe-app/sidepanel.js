const editor = document.getElementById("editor");
const backdrop = document.getElementById("backdrop");
const committedSpan = document.getElementById("committedSpan");
const interimSpan = document.getElementById("interimSpan");
const emptyRecord = document.getElementById("emptyRecord");
const recordBtn = document.getElementById("recordBtn");
const recLabel = document.getElementById("recLabel");
const statusEl = document.getElementById("status");
const wordCountEl = document.getElementById("wordCount");
const themeButtons = document.querySelectorAll(".theme-toggle");
const meterBars = Array.from(document.querySelectorAll("#meter span"));

const SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let wantRecording = false; // user intent — drives auto-restart
let restartTimer = null;
let committed = ""; // finalized text the user owns
let currentInterim = ""; // live, not-yet-final words
let syncing = false; // true while we programmatically drive the scroll

// Live VU meter (real mic level)
let micStream = null;
let audioCtx = null;
let analyser = null;
let rafId = null;

// Short synthesised "pop" played when recording starts.
let popCtx = null;
function playPop() {
  try {
    popCtx =
      popCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (popCtx.state === "suspended") popCtx.resume();
    const t = popCtx.currentTime;
    const osc = popCtx.createOscillator();
    const gain = popCtx.createGain();
    osc.connect(gain);
    gain.connect(popCtx.destination);
    // Quick downward pitch blip with a fast decay — a soft, rounded "pop".
    osc.type = "sine";
    osc.frequency.setValueAtTime(540, t);
    osc.frequency.exponentialRampToValueAtTime(190, t + 0.09);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.32, t + 0.007); // snappy attack
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13); // fast decay
    osc.start(t);
    osc.stop(t + 0.15);
  } catch (e) {
    /* audio is optional — ignore */
  }
}

// ---- Persistence -----------------------------------------------------------
const STORAGE_KEY = "uxNotesText";

chrome.storage.local.get(STORAGE_KEY, (data) => {
  committed = data[STORAGE_KEY] || "";
  editor.value = committed;
  render(false);
  updateWordCount();
});

// ---- Theme (Light ⇄ Dark, remembered) --------------------------------------
const THEME_KEY = "uxNotesTheme";
// First run with no saved choice: start from the OS appearance, then remember
// whatever the user picks from then on.
let themeMode = window.matchMedia("(prefers-color-scheme: light)").matches
  ? "light"
  : "dark";

function applyTheme(mode) {
  document.documentElement.setAttribute("data-theme", mode);
  const label = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
  themeButtons.forEach((btn) => {
    btn.dataset.mode = mode;
    btn.title = label;
    btn.setAttribute("aria-label", label);
  });
}

chrome.storage.local.get(THEME_KEY, (data) => {
  if (data[THEME_KEY] === "light" || data[THEME_KEY] === "dark") {
    themeMode = data[THEME_KEY];
  }
  applyTheme(themeMode);
});

function cycleTheme() {
  themeMode = themeMode === "light" ? "dark" : "light";
  applyTheme(themeMode);
  chrome.storage.local.set({ [THEME_KEY]: themeMode });
}

themeButtons.forEach((btn) => btn.addEventListener("click", cycleTheme));

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 300);
}

// Write to disk immediately — used for finalized speech and before the panel
// or browser goes away, so nothing can be lost in the debounce window.
function flushSave() {
  clearTimeout(saveTimer);
  chrome.storage.local.set({ [STORAGE_KEY]: committed });
}

// Belt-and-braces: flush whenever the panel is hidden or torn down.
window.addEventListener("pagehide", flushSave);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave();
});

editor.addEventListener("input", () => {
  // Manual edits become the new committed baseline.
  committed = editor.value;
  currentInterim = "";
  render(false);
  persist();
  updateWordCount();
});

// ---- UI helpers ------------------------------------------------------------
function updateWordCount() {
  const words = committed.trim().split(/\s+/).filter(Boolean).length;
  const formatted = words.toLocaleString("en-US"); // thousands separators, e.g. 2,056
  wordCountEl.textContent = `${formatted} word${words === 1 ? "" : "s"}`;
}

// The status the deck settles back to once a transient message clears.
function restingStatus() {
  return wantRecording ? "Listening…" : "Ready";
}

let statusTimer = null;
function setStatus(text) {
  clearTimeout(statusTimer);
  statusEl.textContent = text;
}

// A transient message (Copied, Saved…) that reverts to the resting status
// after a few seconds so it never lingers as if it were the live state.
function flashStatus(text, ms = 5000) {
  setStatus(text);
  statusTimer = setTimeout(() => {
    statusEl.textContent = restingStatus();
  }, ms);
}

// Show the big-record empty state only when there is genuinely nothing to act
// on: no notes, no live words, and not currently recording.
function updateEmptyState() {
  const empty = !committed && !currentInterim && !wantRecording;
  document.body.classList.toggle("is-empty", empty);
}

// Replace the textarea's text without throwing the caret to the end. If the
// user is mid-edit (e.g. fixing a misspelled word), their selection is kept
// where it was; only when the caret was already at the very end — the normal
// dictation case — does it follow the new text down.
function setEditorValue(next) {
  const focused = document.activeElement === editor;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const caretAtEnd = end === editor.value.length;
  editor.value = next;
  if (!focused) return;
  if (caretAtEnd) {
    const pos = next.length;
    editor.setSelectionRange(pos, pos);
  } else {
    editor.setSelectionRange(
      Math.min(start, next.length),
      Math.min(end, next.length),
    );
  }
}

// Paint committed text (solid) plus the live interim guess (dimmed) behind
// the transparent textarea. The textarea itself only ever holds committed
// text, so the caret and manual editing stay anchored to real content.
function render(autoScroll) {
  const sep = committed.length && !/\s$/.test(committed) ? " " : "";
  committedSpan.textContent = committed;
  interimSpan.textContent = currentInterim ? sep + currentInterim : "";

  // Don't yank the view to the bottom while the user is editing earlier text.
  const editingEarlier =
    document.activeElement === editor &&
    editor.selectionEnd !== editor.value.length;

  if (editor.value !== committed) setEditorValue(committed);
  updateEmptyState();

  if (autoScroll && !editingEarlier) {
    // Scroll the caret layer to its bottom AND the styled backdrop to ITS own
    // bottom. The backdrop is taller whenever there's live interim text, so
    // syncing it to the textarea (committed-only) would clip the newest words
    // off the bottom of the panel.
    syncing = true;
    editor.scrollTop = editor.scrollHeight;
    backdrop.scrollTop = backdrop.scrollHeight;
    requestAnimationFrame(() => {
      syncing = false;
    });
  } else {
    backdrop.scrollTop = editor.scrollTop;
  }
}

function appendFinal(text) {
  text = text.trim();
  if (!text) return;
  const sep = committed.length && !/\s$/.test(committed) ? " " : "";
  committed = committed + sep + text;
  currentInterim = "";
  render(true);
  flushSave(); // finalized words hit disk right away
  updateWordCount();
}

function showInterim(text) {
  currentInterim = text || "";
  render(true);
}

// Keep the styled backdrop scrolled in lockstep with the textarea — but not
// while we're driving an auto-scroll, which intentionally puts the backdrop
// at its own (taller) bottom to keep live interim text in view.
editor.addEventListener("scroll", () => {
  if (syncing) return;
  backdrop.scrollTop = editor.scrollTop;
});

// ---- Live VU meter ---------------------------------------------------------
// Drives the meter bars from the real microphone level. Purely cosmetic, and
// fully isolated — if anything here fails, recording carries on regardless.
function startMeter(stream) {
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.75;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const chunk = Math.floor(data.length / meterBars.length) || 1;

    const tick = () => {
      analyser.getByteFrequencyData(data);
      for (let i = 0; i < meterBars.length; i++) {
        let sum = 0;
        for (let j = 0; j < chunk; j++) sum += data[i * chunk + j] || 0;
        const level = sum / chunk / 255; // 0..1
        const scale = Math.max(0.08, Math.min(1, level * 1.8));
        meterBars[i].style.transform = `scaleY(${scale})`;
      }
      rafId = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {
    /* meter is optional — ignore */
  }
}

function stopMeter() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (audioCtx) audioCtx.close().catch(() => {});
  audioCtx = null;
  analyser = null;
  meterBars.forEach((b) => (b.style.transform = "scaleY(0.08)"));
}

// ---- Speech recognition ----------------------------------------------------
function buildRecognition() {
  const rec = new SpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = "en-GB";

  rec.onstart = () => {
    if (rec !== recognition) return; // ignore a superseded instance
    setStatus("Listening…");
  };

  rec.onresult = (event) => {
    if (rec !== recognition) return;
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) {
        appendFinal(result[0].transcript);
      } else {
        interim += result[0].transcript;
      }
    }
    showInterim(interim);
  };

  rec.onerror = (event) => {
    if (event.error === "no-speech" || event.error === "aborted") {
      // Benign — the auto-restart in onend will resume.
      return;
    }
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stopRecording();
      setStatus("Microphone blocked — allow mic access for this panel.");
      return;
    }
    setStatus(`Error: ${event.error}`);
  };

  rec.onend = () => {
    // A superseded instance ending late must not touch the live session —
    // otherwise it can resurrect itself and block the user from resuming.
    if (rec !== recognition) return;
    showInterim("");
    if (wantRecording) {
      // Recognition stops itself periodically; restart to keep it continuous.
      setStatus("Reconnecting…");
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (rec !== recognition || !wantRecording) return;
        try {
          rec.start();
        } catch (e) {
          /* already started — ignore */
        }
      }, 250);
    } else {
      setStatus("Stopped");
    }
  };

  return rec;
}

async function startRecording() {
  if (!SpeechRecognition) {
    setStatus("Speech recognition not supported in this browser.");
    return;
  }

  playPop(); // audible feedback on the press, before the async mic check

  // Chrome side panels can't show a mic permission prompt themselves, so a
  // bare getUserMedia here just rejects. Try it; if it fails, open a normal
  // extension tab that CAN prompt. The grant applies to the whole extension.
  setStatus("Checking microphone…");
  try {
    // Keep this stream alive to feed the VU meter (the speech recogniser opens
    // its own separate stream).
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    setStatus("Opening permission tab — click Allow there, then Record again.");
    setRecordingUI(false);
    chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
    return;
  }

  wantRecording = true;
  startMeter(micStream);
  recognition = buildRecognition();
  try {
    recognition.start();
  } catch (e) {
    /* ignore double-start */
  }
  setRecordingUI(true);
  render(false); // drop the empty-state hint immediately
}

function stopRecording() {
  wantRecording = false;
  clearTimeout(restartTimer);
  if (recognition) recognition.stop();
  stopMeter();
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
  setRecordingUI(false);
  showInterim("");
  setStatus("Stopped");
  flushSave();
}

function setRecordingUI(on) {
  recordBtn.classList.toggle("recording", on);
  document.body.classList.toggle("recording-on", on);
  recLabel.textContent = on ? "Stop" : "Record";
  recordBtn.setAttribute("aria-pressed", String(on));
  recordBtn.setAttribute("aria-label", on ? "Stop recording" : "Start recording");
}

recordBtn.addEventListener("click", () => {
  if (wantRecording) stopRecording();
  else startRecording();
});

// Tactile press feedback: replay the scale-punch on every pointer-down, even
// on rapid repeat taps (the reflow restarts the animation).
recordBtn.addEventListener("pointerdown", () => {
  recordBtn.classList.remove("is-pressed");
  void recordBtn.offsetWidth; // force reflow so the animation can retrigger
  recordBtn.classList.add("is-pressed");
});
recordBtn.addEventListener("animationend", (e) => {
  if (e.animationName === "rec-press") recordBtn.classList.remove("is-pressed");
});

// The empty-state button only ever starts recording — that's the whole point
// of the empty state. Starting drops body.is-empty and reveals the full view.
emptyRecord.addEventListener("click", startRecording);

// Once the permission tab reports success, start recording automatically.
chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === "mic-granted" && !wantRecording) {
    startRecording();
  }
});

// ---- Toolbar actions -------------------------------------------------------
document.getElementById("copyBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(committed);
    flashStatus("Copied to clipboard");
  } catch (e) {
    flashStatus("Couldn't copy");
  }
});

document.getElementById("saveBtn").addEventListener("click", () => {
  const blob = new Blob([committed], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  a.href = url;
  a.download = `ux-notes-${stamp}.txt`;
  a.click();
  URL.revokeObjectURL(url);
  flashStatus("Saved .txt");
});

document.getElementById("clearBtn").addEventListener("click", () => {
  if (editor.value && !confirm("Clear all notes?")) return;
  committed = "";
  currentInterim = "";
  editor.value = "";
  render(false);
  persist();
  updateWordCount();
  setStatus(wantRecording ? "Listening…" : "Ready");
});
