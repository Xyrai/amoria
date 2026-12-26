/* Amoria Pro Player - Center OSD HUD, J/L/0-9/</>/P Shortcuts, Auto-Resume Playback & Mouse History */
(() => {
  const RESUME_KEY = "amoria_resume_v1";
  let osdTimer = null;
  let lastResumeKey = "";
  const tabHist = ["browse"];
  let tabIdx = 0;

  function loadResumeMap() {
    try { return JSON.parse(localStorage.getItem(RESUME_KEY) || "{}"); } catch (_) { return {}; }
  }
  function saveResumePos(key, timeSec, durSec) {
    if (!key || !Number.isFinite(durSec) || durSec < 30) return;
    const map = loadResumeMap();
    if (timeSec < 8 || timeSec / durSec > 0.95) {
      delete map[key];
    } else {
      map[key] = { t: Math.floor(timeSec), d: Math.floor(durSec), at: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > 150) {
        keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
        keys.slice(0, keys.length - 120).forEach((k) => delete map[k]);
      }
    }
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(map)); } catch (_) {}
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
      : `${m}:${String(r).padStart(2, "0")}`;
  }

  function ensureOsd() {
    const stage = document.getElementById("player-stage");
    if (!stage) return null;
    let el = document.getElementById("am-pro-osd");
    if (!el) {
      el = document.createElement("div");
      el.id = "am-pro-osd";
      el.className = "am-pro-osd hidden";
      stage.appendChild(el);
    }
    return el;
  }

  function showOsd(text) {
    const el = ensureOsd();
    if (!el) return;
    el.textContent = text;
    el.classList.remove("hidden");
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => el.classList.add("hidden"), 950);
  }
  window.__AMORIA_OSD__ = showOsd;

  function syncSeek(nextSec) {
    const videoEl = document.getElementById("video-el");
    const audioEl = document.getElementById("audio-el");
    if (!videoEl || !Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
    const clamped = Math.max(0, Math.min(videoEl.duration, nextSec));
    videoEl.currentTime = clamped;
    if (audioEl && audioEl.getAttribute("src")) audioEl.currentTime = clamped;
  }

  function setRate(rate) {
    const videoEl = document.getElementById("video-el");
    const audioEl = document.getElementById("audio-el");
    const sel = document.getElementById("ctrl-speed");
    const clamped = Math.max(0.5, Math.min(2.5, Math.round(rate * 4) / 4));
    if (videoEl) videoEl.playbackRate = clamped;
    if (audioEl && audioEl.getAttribute("src")) audioEl.playbackRate = clamped;
    if (sel) {
      const opt = Array.from(sel.options).find((o) => Number(o.value) === clamped);
      if (opt) sel.value = opt.value;
    }
    showOsd(`Speed ${clamped}x`);
  }

  function currentVideoKey() {
    const title = (document.getElementById("watch-title")?.textContent || "").trim();
    if (!title || title === "Video Title") return "";
    return title.toLowerCase().slice(0, 120);
  }

  function navTabGo(delta) {
    const next = tabIdx + delta;
    if (next < 0 || next >= tabHist.length) return;
    tabIdx = next;
    const btn = document.querySelector(`.am-tab[data-view="${tabHist[tabIdx]}"]`);
    if (btn) btn.click();
  }

  window.addEventListener("DOMContentLoaded", () => {
    const videoEl = document.getElementById("video-el");
    const audioEl = document.getElementById("audio-el");

    // Track tab navigation for Mouse Back/Forward
    document.querySelectorAll(".am-tab[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.view;
        if (v && tabHist[tabIdx] !== v) {
          tabHist.splice(tabIdx + 1);
          tabHist.push(v);
          if (tabHist.length > 30) tabHist.shift();
          tabIdx = tabHist.length - 1;
        }
      });
    });

    // Add 0.5x & 2.5x speed options + PiP button right into player controls
    const speedSel = document.getElementById("ctrl-speed");
    if (speedSel && !Array.from(speedSel.options).some((o) => o.value === "2.5")) {
      const o05 = document.createElement("option");
      o05.value = "0.5"; o05.textContent = "0.5x";
      speedSel.prepend(o05);
      const o25 = document.createElement("option");
      o25.value = "2.5"; o25.textContent = "2.5x";
      speedSel.appendChild(o25);
    }
    const ctrlBar = document.getElementById("player-controls");
    const fsBtn = document.getElementById("ctrl-fs");
    if (ctrlBar && fsBtn && !document.getElementById("ctrl-pip")) {
      const pipBtn = document.createElement("button");
      pipBtn.id = "ctrl-pip";
      pipBtn.className = "am-ctrl-btn";
      pipBtn.title = "Picture-in-Picture (P)";
      pipBtn.textContent = "PIP";
      pipBtn.style.fontSize = "10px";
      pipBtn.style.fontWeight = "700";
      pipBtn.addEventListener("click", async () => {
        if (!videoEl || !document.pictureInPictureEnabled) return;
        try {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await videoEl.requestPictureInPicture();
          showOsd(document.pictureInPictureElement ? "PiP ON" : "PiP OFF");
        } catch (_) {}
      });
      ctrlBar.insertBefore(pipBtn, fsBtn);
    }

    // Auto-resume playback position & periodic timestamp save
    if (videoEl) {
      let lastSaveAt = 0;
      videoEl.addEventListener("timeupdate", () => {
        const now = Date.now();
        if (now - lastSaveAt < 3000) return;
        lastSaveAt = now;
        const k = currentVideoKey();
        if (k) saveResumePos(k, videoEl.currentTime, videoEl.duration);
      });
      videoEl.addEventListener("loadedmetadata", () => {
        const k = currentVideoKey();
        if (!k || k === lastResumeKey) return;
        lastResumeKey = k;
        const map = loadResumeMap();
        const entry = map[k];
        if (entry && entry.t >= 10 && Number.isFinite(videoEl.duration) && videoEl.duration > 30 && entry.t < videoEl.duration - 10 && videoEl.currentTime < 3) {
          videoEl.currentTime = entry.t;
          if (audioEl && audioEl.getAttribute("src")) audioEl.currentTime = entry.t;
          showOsd(`Resumed at ${fmtTime(entry.t)}`);
        }
      });
    }
  });

  // Mouse Back/Forward side buttons
  window.addEventListener("mouseup", (e) => {
    if (e.button === 3) { e.preventDefault(); navTabGo(-1); }
    else if (e.button === 4) { e.preventDefault(); navTabGo(1); }
  });

  // Global Pro Shortcuts
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      document.querySelector('.am-tab[data-view="browse"]')?.click();
      const si = document.getElementById("search-input");
      if (si) { si.focus(); si.select(); }
      return;
    }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      navTabGo(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }

    const tag = (e.target?.tagName || "").toUpperCase();
    const isRange = tag === "INPUT" && e.target.type === "range";
    if (tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !isRange)) return;

    if (e.key === "/") {
      e.preventDefault();
      document.querySelector('.am-tab[data-view="browse"]')?.click();
      const si = document.getElementById("search-input");
      if (si) { si.focus(); si.select(); }
      return;
    }

    const watchActive = document.getElementById("view-watch")?.classList.contains("active")
      && !document.getElementById("watch-active")?.classList.contains("hidden");
    const videoEl = document.getElementById("video-el");
    const hasMedia = Boolean(videoEl && (videoEl.getAttribute("src") || videoEl.src || videoEl.srcObject));
    if (!watchActive || !hasMedia) return;

    if (e.key === "j" || e.key === "J") {
      e.preventDefault();
      syncSeek((videoEl.currentTime || 0) - 10);
      showOsd("-10s");
    } else if (e.key === "l" || e.key === "L") {
      e.preventDefault();
      syncSeek((videoEl.currentTime || 0) + 10);
      showOsd("+10s");
    } else if (e.key === ">" || (e.shiftKey && e.key === ".")) {
      e.preventDefault();
      setRate((videoEl.playbackRate || 1) + 0.25);
    } else if (e.key === "<" || (e.shiftKey && e.key === ",")) {
      e.preventDefault();
      setRate((videoEl.playbackRate || 1) - 0.25);
    } else if (e.key === "p" || e.key === "P") {
      e.preventDefault();
      document.getElementById("ctrl-pip")?.click();
    } else if (e.key === "a" || e.key === "A") {
      e.preventDefault();
      document.getElementById("btn-anime-mode")?.click();
    } else if (e.shiftKey && (e.key === "N" || e.key === "n")) {
      e.preventDefault();
      const nextBtn = document.getElementById("ctrl-next");
      if (nextBtn && !nextBtn.classList.contains("hidden")) {
        nextBtn.click();
        showOsd("Up Next");
      }
    } else if (/^[0-9]$/.test(e.key) && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      e.preventDefault();
      const pct = Number(e.key) * 10;
      syncSeek((videoEl.duration * pct) / 100);
      showOsd(`${pct}% · ${fmtTime((videoEl.duration * pct) / 100)}`);
    } else if (e.key === "ArrowLeft") {
      showOsd("-5s");
    } else if (e.key === "ArrowRight") {
      showOsd("+5s");
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      setTimeout(() => {
        const vol = document.getElementById("ctrl-vol")?.value;
        if (vol !== undefined) showOsd(`Vol ${Math.round(Number(vol) * 100)}%`);
      }, 10);
    } else if (e.code === "Space" || e.key === "k" || e.key === "K") {
      setTimeout(() => showOsd(videoEl.paused ? "Paused" : "Playing"), 15);
    }
  });

  // Disable WebView2 / browser autofill popups on all static and dynamic inputs
  const scrubAutofill = (root) => {
    (root || document).querySelectorAll("input, textarea").forEach((el) => {
      if (["checkbox", "radio", "file", "range", "button", "submit"].includes(el.type)) return;
      el.setAttribute("autocomplete", "chrome-off");
      el.setAttribute("autocorrect", "off");
      el.setAttribute("autocapitalize", "off");
      el.setAttribute("spellcheck", "false");
      el.setAttribute("aria-autocomplete", "none");
      el.setAttribute("data-form-type", "other");
      el.removeAttribute("name");
      el.removeAttribute("list");
    });
    (root || document).querySelectorAll("form").forEach((f) => f.setAttribute("autocomplete", "off"));
  };
  if (document.readyState !== "loading") scrubAutofill(document);
  else window.addEventListener("DOMContentLoaded", () => scrubAutofill(document));
  const scrubTarget = (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) {
      scrubAutofill(e.target.parentElement || document);
    }
  };
  document.addEventListener("mousedown", scrubTarget, { capture: true });
  document.addEventListener("focusin", scrubTarget, { capture: true });
})();
