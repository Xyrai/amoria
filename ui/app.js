const savedVol = Number(localStorage.getItem("amoria_vol"));
const state = {
  config: {
    player_mode: "builtin",
    codec_pref: "auto",
    max_height: 0,
    cookies_browser: "none",
    cookies_file: "",
    auto_mpv_long: false,
    anime_mode: false,
    download_dir: "",
  },
  downloading: false,
  engines: {
    mpv_available: false,
  },
  signedIn: false,
  loginPollTimer: null,
  pendingFeedAfterLogin: null,
  channels: [],
  twitchLiveMap: {},
  twitchLiveChecking: false,
  twitchLiveLastCheck: 0,
  history: [],
  currentVideo: null,
  selectedVideoStream: null,
  selectedAudioStream: null,
  currentChannelView: null,
  browsePlatform: "youtube",
  hlsInstance: null,
  sidePanel: {
    open: localStorage.getItem("amoria_side_open") !== "0",
    tab: "upnext", // "upnext" | "chat"
  },
  recommendations: [],
  recsToken: 0,
  autoplayNext: localStorage.getItem("amoria_autoplay") !== "0",
  autoplayTimer: null,
  autoplayItem: null,
  twitchChat: {
    ws: null,
    channel: "",
    open: false,
    autoScroll: true,
    emotes: {},
    emotesChannel: "",
  },
  seeking: false,
  volume: Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1 ? savedVol : 1,
  muted: localStorage.getItem("amoria_muted") === "1",
  openVideoToken: 0,
  browseToken: 0,
  fallbackTried: new Set(),
  clickToggleTimer: null,
  slowBufferTimer: null,
  controlsHideTimer: null,
  controlsHover: false,
  lastMouseX: -1,
  lastMouseY: -1,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function invoke(cmd, args = {}) {
  try {
    return await window.__TAURI__.core.invoke(cmd, args);
  } catch (err) {
    throw new Error(typeof err === "string" ? err : err?.message || String(err));
  }
}

function toast(msg, isError = false) {
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  $("#toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function setStatus(badge, msg, cls = "", streamInfo = "") {
  const b = $("#status-badge");
  b.textContent = badge;
  b.className = "am-stage-badge" + (cls ? ` ${cls}` : "");
  $("#status-msg").textContent = msg;
  if (streamInfo !== null) {
    $("#status-stream").textContent = streamInfo;
  }
}

function formatDuration(sec) {
  const s = Math.floor(Number(sec) || 0);
  if (!s) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function formatViews(n, isLive = false) {
  const v = Number(n) || 0;
  if (!v) return "";
  const suffix = isLive ? " watching" : " views";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M${suffix}`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K${suffix}`;
  return `${v}${suffix}`;
}

function isTwitchInputUrl(q) {
  return /^(tw:|(https?:\/\/)?(www\.|m\.)?(twitch\.tv\/|clips\.twitch\.tv\/))/i.test(String(q || "").trim());
}

function isTwitchDirectMediaUrl(q) {
  return /^(https?:\/\/)?(www\.|m\.)?(clips\.twitch\.tv\/|twitch\.tv\/videos\/|twitch\.tv\/[^/?#]+\/clip\/)/i.test(String(q || "").trim());
}

function hasActiveVideo() {
  return Boolean(videoEl.getAttribute("src") || videoEl.src || videoEl.srcObject || state.hlsInstance);
}

function canPlayHlsInApp() {
  return Boolean(window.Hls && typeof window.Hls.isSupported === "function" && window.Hls.isSupported());
}

function switchView(name) {
  $$(".am-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".am-pane").forEach((p) => p.classList.toggle("active", p.id === `view-${name}`));
  if (name === "channels") {
    refreshTwitchLiveStatus(false);
  }
}

function setActiveGroup(sel, attr, val) {
  $$(sel + " .am-opt").forEach((b) => b.classList.toggle("active", String(b.dataset[attr]) === String(val)));
}

function updateModeHint() {
  const p = state.config.player_mode === "mpv" ? "mpv GPU" : "Built-in";
  const c = state.config.codec_pref === "auto" ? "Max Bitrate" : state.config.codec_pref.toUpperCase();
  const h = state.config.max_height ? `${state.config.max_height}p cap` : "Uncapped";
  const a = state.config.anime_mode ? " · Anime4K" : "";
  $("#browse-mode-hint").textContent = `${p} · ${c} · ${h}${a}`;
}

function updateAnimeModeUI() {
  const on = Boolean(state.config.anime_mode);
  const chk = $("#set-anime-mode");
  if (chk) chk.checked = on;
  const btn = $("#btn-anime-mode");
  if (btn) {
    btn.textContent = on ? "Anime Mode: ON" : "Anime Mode: OFF";
    btn.classList.toggle("orange", on);
    btn.classList.toggle("silver", !on);
  }
  const vid = $("#video-el");
  if (vid) vid.classList.toggle("anime-mode", on);
  updateModeHint();
}

/* ---------- Built-in Synced High-Bitrate Player (+ Native HLS.js) ---------- */
const videoEl = $("#video-el");
videoEl?.textTracks?.addEventListener("addtrack", (ev) => {
  if (ev?.track) ev.track.mode = "disabled";
});
const audioEl = $("#audio-el");

function destroyHls() {
  if (state.hlsInstance) {
    try {
      state.hlsInstance.destroy();
    } catch {
      // ignore teardown errors
    }
    state.hlsInstance = null;
  }
}

function stopBuiltInPlayer() {
  cancelAutoplayCountdown();
  destroyHls();
  videoEl.pause();
  audioEl.pause();
  videoEl.removeAttribute("src");
  audioEl.removeAttribute("src");
  videoEl.load();
  audioEl.load();
  showPlayerControls(false);
}

function showBufferingOverlay(msg = "Buffering high-bitrate stream...", showRetry = false) {
  showPlayerControls(false);
  const overlay = $("#player-loading");
  $("#player-loading-msg").textContent = msg;
  $("#btn-overlay-retry").classList.toggle("hidden", !showRetry);
  overlay.classList.remove("hidden");
  if (state.slowBufferTimer) clearTimeout(state.slowBufferTimer);
  if (state.engines.mpv_available) {
    if (showRetry) {
      $("#btn-overlay-mpv").classList.remove("hidden");
    } else {
      state.slowBufferTimer = setTimeout(() => {
        $("#btn-overlay-mpv").classList.remove("hidden");
      }, 2200);
    }
  }
}

function hideBufferingOverlay() {
  if (state.slowBufferTimer) {
    clearTimeout(state.slowBufferTimer);
    state.slowBufferTimer = null;
  }
  $("#player-loading").classList.add("hidden");
  $("#btn-overlay-mpv").classList.add("hidden");
  $("#btn-overlay-retry").classList.add("hidden");
}

const SVG_PLAY = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 5.5v13l11-6.5-11-6.5z"/></svg>`;
const SVG_PAUSE = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`;
const SVG_VOL_ON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const SVG_VOL_MUTE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

function setPlayIcon(isPlaying) {
  const btn = $("#ctrl-play");
  if (btn) btn.innerHTML = isPlaying ? SVG_PAUSE : SVG_PLAY;
}

function applyAudioOutputState() {
  const hasSeparateAudio = Boolean(audioEl.getAttribute("src"));
  const volInput = $("#ctrl-vol");
  if (volInput) volInput.value = String(state.volume);
  if (hasSeparateAudio) {
    videoEl.volume = 0;
    videoEl.muted = true;
    audioEl.volume = state.volume;
    audioEl.muted = state.muted;
  } else {
    videoEl.volume = state.volume;
    videoEl.muted = state.muted;
    audioEl.muted = true;
  }
  const muteBtn = $("#ctrl-mute");
  if (muteBtn) muteBtn.innerHTML = state.muted || state.volume === 0 ? SVG_VOL_MUTE : SVG_VOL_ON;
}

function loadStreamsIntoPlayer(vStream, aStream, resumeTime = 0) {
  if (!vStream || !vStream.url) return;

  const isLive = Boolean(state.currentVideo?.is_live);
  const useHlsJs = Boolean(vStream.is_hls) && canPlayHlsInApp();

  // Built-in WebView2 player cannot decode separate HLS audio tracks alongside HTTPS video
  if (!vStream.has_audio && aStream && aStream.is_hls && state.currentVideo) {
    const directAudio = (state.currentVideo.audio_streams || []).find((a) => !a.is_hls);
    if (directAudio) {
      aStream = directAudio;
      state.selectedAudioStream = directAudio;
      const aSel = $("#stream-audio-select");
      if (aSel) aSel.value = directAudio.format_id;
    }
  }

  showBufferingOverlay(isLive ? "Connecting to live stream..." : "Loading high-bitrate stream...");
  cancelAutoplayCountdown();
  $("#btn-overlay-mpv").classList.add("hidden");
  $("#btn-overlay-retry").classList.add("hidden");

  destroyHls();
  videoEl.pause();
  audioEl.pause();
  videoEl.removeAttribute("src");

  const needsSeparateAudio = !vStream.has_audio && aStream && aStream.url && !aStream.is_hls;
  const rate = isLive ? 1 : Number($("#ctrl-speed").value) || 1;
  if (isLive) {
    $("#ctrl-speed").value = "1";
  }

  if (needsSeparateAudio) {
    audioEl.preload = "metadata";
    audioEl.src = aStream.url;
    audioEl.playbackRate = rate;
    audioEl.load();
  } else {
    audioEl.removeAttribute("src");
    audioEl.load();
  }

  let started = false;
  const startPlayback = async () => {
    if (started) return;
    started = true;
    if (!isLive && resumeTime > 0.5 && Number.isFinite(videoEl.duration)) {
      videoEl.currentTime = resumeTime;
      if (needsSeparateAudio) audioEl.currentTime = resumeTime;
    }
    try {
      await videoEl.play();
      if (needsSeparateAudio) {
        audioEl.currentTime = videoEl.currentTime;
        await audioEl.play();
      }
      setPlayIcon(true);
    } catch {
      setPlayIcon(false);
    } finally {
      hideBufferingOverlay();
    }
  };

  const handleStreamError = () => {
    if (!hasActiveVideo()) return;
    const v = state.currentVideo;
    if (v) {
      state.fallbackTried.add(vStream.format_id);
      const fallback = (v.video_streams || []).find(
        (s) => (!s.is_hls || canPlayHlsInApp()) && !state.fallbackTried.has(s.format_id)
      );
      if (fallback) {
        state.selectedVideoStream = fallback;
        const vSel = $("#stream-video-select");
        if (vSel) vSel.value = fallback.format_id;
        toast(`Switched to compatible stream (${fallback.label})`);
        loadStreamsIntoPlayer(fallback, aStream, isLive ? 0 : (videoEl.currentTime || resumeTime));
        return;
      }
    }
    destroyHls();
    videoEl.pause();
    audioEl.pause();
    setPlayIcon(false);
    showBufferingOverlay("Stream failed to load or expired. Retry to refresh or open in mpv.", true);
    setStatus("STREAM ERROR", "Could not decode stream in built-in player.", "error");
  };

  videoEl.onerror = handleStreamError;
  audioEl.onerror = () => {
    if (!audioEl.getAttribute("src")) return;
    const v = state.currentVideo;
    const alt = (v?.audio_streams || []).find((a) => !a.is_hls && a.format_id !== aStream?.format_id);
    if (alt) {
      state.selectedAudioStream = alt;
      const aSel = $("#stream-audio-select");
      if (aSel) aSel.value = alt.format_id;
      audioEl.src = alt.url;
      audioEl.playbackRate = videoEl.playbackRate || 1;
      audioEl.load();
      applyAudioOutputState();
      if (!videoEl.paused) {
        audioEl.currentTime = videoEl.currentTime;
        audioEl.play().catch(() => {});
      }
    }
  };
  audioEl.oncanplay = () => {
    if (!audioEl.getAttribute("src") || videoEl.paused) return;
    if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
      audioEl.currentTime = videoEl.currentTime;
    }
    if (audioEl.paused) audioEl.play().catch(() => {});
  };

  videoEl.oncanplay = startPlayback;
  videoEl.onwaiting = () => {
    showBufferingOverlay(isLive ? "Buffering live stream..." : "Buffering high-bitrate stream...");
    if (audioEl.getAttribute("src")) audioEl.pause();
  };
  videoEl.onseeking = () => {
    showBufferingOverlay("Seeking stream...");
    if (audioEl.getAttribute("src")) audioEl.pause();
  };
  videoEl.onseeked = () => {
    hideBufferingOverlay();
    if (audioEl.getAttribute("src")) {
      audioEl.currentTime = videoEl.currentTime;
      if (!videoEl.paused) audioEl.play().catch(() => {});
    }
  };
  videoEl.onplay = () => {
    cancelAutoplayCountdown();
    setPlayIcon(true);
    if (audioEl.getAttribute("src")) {
      if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
        audioEl.currentTime = videoEl.currentTime;
      }
      audioEl.play().catch(() => {});
    }
  };
  videoEl.onplaying = () => {
    hideBufferingOverlay();
    setPlayIcon(true);
    if (audioEl.getAttribute("src")) {
      if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
        audioEl.currentTime = videoEl.currentTime;
      }
      audioEl.play().catch(() => {});
    }
    scheduleControlsAutoHide(2200);
  };
  videoEl.onpause = () => {
    if (audioEl.getAttribute("src")) audioEl.pause();
    setPlayIcon(false);
    showPlayerControls(false);
  };
  videoEl.ontimeupdate = () => {
    if (isLive) {
      $("#ctrl-seek").value = "1000";
      const elapsed = formatDuration(videoEl.currentTime);
      $("#ctrl-time").textContent = elapsed ? `LIVE · ${elapsed}` : "LIVE";
      return;
    }
    if (!state.seeking && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      $("#ctrl-seek").value = String(Math.round((videoEl.currentTime / videoEl.duration) * 1000));
    }
    if (!state.seeking) {
      $("#ctrl-time").textContent = `${formatDuration(videoEl.currentTime) || "0:00"} / ${formatDuration(videoEl.duration) || "0:00"}`;
    }
    if (audioEl.getAttribute("src") && !videoEl.paused && Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.28) {
      audioEl.currentTime = videoEl.currentTime;
    }
  };
  videoEl.onended = () => {
    if (audioEl.getAttribute("src")) audioEl.pause();
    setPlayIcon(false);
    showPlayerControls(false);
    if (!state.currentVideo?.is_live && state.autoplayNext && state.recommendations.length > 0) {
      startAutoplayCountdown(state.recommendations[0]);
    }
  };

  videoEl.playbackRate = rate;
  applyAudioOutputState();
  if (videoEl.textTracks) {
    for (let i = 0; i < videoEl.textTracks.length; i += 1) {
      videoEl.textTracks[i].mode = "disabled";
    }
  }

  if (useHlsJs) {
    const HlsCtor = window.Hls;
    const hls = new HlsCtor({
      enableWorker: true,
      lowLatencyMode: isLive,
      backBufferLength: isLive ? 30 : 90,
      liveSyncDurationCount: 3,
      maxLiveSyncPlaybackRate: 1.05,
      subtitleDisplay: false,
      enableCEA708Captions: false,
    });
    state.hlsInstance = hls;
    let mediaRecoveryAttempts = 0;
    let networkRecoveryAttempts = 0;

    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      if (state.hlsInstance !== hls) return;
      hls.subtitleTrack = -1;
      hls.subtitleDisplay = false;
      startPlayback();
    });
    hls.on(HlsCtor.Events.ERROR, (_ev, data) => {
      if (state.hlsInstance !== hls || !data || !data.fatal) return;
      if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && networkRecoveryAttempts < 2) {
        networkRecoveryAttempts += 1;
        hls.startLoad();
      } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts < 2) {
        mediaRecoveryAttempts += 1;
        hls.recoverMediaError();
      } else {
        handleStreamError();
      }
    });
    hls.attachMedia(videoEl);
    hls.on(HlsCtor.Events.MEDIA_ATTACHED, () => {
      if (state.hlsInstance !== hls) return;
      hls.loadSource(vStream.url);
    });
  } else {
    videoEl.preload = "metadata";
    videoEl.src = vStream.url;
    videoEl.load();
  }
}

function isStageFullscreen() {
  const stage = $("#player-stage");
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  return Boolean(fsEl && (fsEl === stage || stage?.contains(fsEl)));
}

function clearControlsHideTimer() {
  if (state.controlsHideTimer) {
    clearTimeout(state.controlsHideTimer);
    state.controlsHideTimer = null;
  }
}

function hidePlayerControls() {
  const stage = $("#player-stage");
  if (!stage) return;
  const loadingVisible = !$("#player-loading")?.classList.contains("hidden");
  const speedFocused = document.activeElement === $("#ctrl-speed");
  if (videoEl.paused || videoEl.ended || state.seeking || loadingVisible || speedFocused) {
    return;
  }
  // In windowed mode keep controls visible while hovering the bar;
  // in fullscreen always auto-hide after idle even if cursor stayed over the bar.
  if (!isStageFullscreen() && state.controlsHover) {
    return;
  }
  stage.classList.add("controls-hidden");
}

function scheduleControlsAutoHide(delayMs = 2200) {
  clearControlsHideTimer();
  if (!hasActiveVideo() || videoEl.paused || videoEl.ended || state.seeking) return;
  state.controlsHideTimer = setTimeout(() => {
    state.controlsHideTimer = null;
    hidePlayerControls();
  }, delayMs);
}

function showPlayerControls(autoHideAfter = true, delayMs = 2200) {
  const stage = $("#player-stage");
  if (stage) stage.classList.remove("controls-hidden");
  clearControlsHideTimer();
  if (autoHideAfter) {
    scheduleControlsAutoHide(delayMs);
  }
}

function togglePlayPause() {
  if (!hasActiveVideo()) return;
  if (videoEl.paused) {
    videoEl.play().catch(() => {});
    if (audioEl.getAttribute("src")) {
      audioEl.currentTime = videoEl.currentTime;
      audioEl.play().catch(() => {});
    }
    setPlayIcon(true);
    showPlayerControls(true, 1800);
  } else {
    videoEl.pause();
    if (audioEl.getAttribute("src")) audioEl.pause();
    setPlayIcon(false);
    showPlayerControls(false);
  }
}

/* ---------- Native Read-Only Live Twitch Chat (Anonymous IRC WS) ---------- */
const TWITCH_CHAT_COLORS = [
  "#ff6b6b", "#ffa94d", "#ffd43b", "#69db7c", "#38d9a9",
  "#4dabf7", "#9775fa", "#da77f2", "#f783ac", "#66d9e8",
];

function fallbackChatColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) {
    h = ((h << 5) - h + name.charCodeAt(i)) | 0;
  }
  return TWITCH_CHAT_COLORS[Math.abs(h) % TWITCH_CHAT_COLORS.length];
}

function appendChatMessage(html, isSys = false) {
  const box = $("#twitch-chat-messages");
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
  const line = document.createElement("div");
  line.className = "am-chat-line" + (isSys ? " sys" : "");
  line.innerHTML = html;
  box.appendChild(line);
  while (box.childElementCount > 160) {
    box.firstElementChild?.remove();
  }
  if (nearBottom || isSys) {
    box.scrollTop = box.scrollHeight;
  }
}

function parseTwitchEmoteTag(rawTag) {
  if (!rawTag) return [];
  const spans = [];
  for (const group of rawTag.split("/")) {
    const colon = group.indexOf(":");
    if (colon <= 0) continue;
    const id = group.slice(0, colon);
    const ranges = group.slice(colon + 1).split(",");
    for (const r of ranges) {
      const dash = r.indexOf("-");
      if (dash <= 0) continue;
      const start = Number(r.slice(0, dash));
      const end = Number(r.slice(dash + 1));
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start) {
        spans.push({ start, end, id });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function buildEmoteImgHtml(url, code) {
  const safeCode = escapeHtml(code);
  const safeUrl = escapeHtml(url);
  return `<img class="am-chat-emote" src="${safeUrl}" alt="${safeCode}" title="${safeCode}" loading="lazy" onerror="this.replaceWith(document.createTextNode(this.alt))" />`;
}

function renderThirdPartySegment(segment, emoteMap) {
  if (!segment) return "";
  if (!emoteMap || !Object.keys(emoteMap).length) {
    return escapeHtml(segment);
  }
  return segment
    .split(/(\s+)/)
    .map((tok) => {
      if (!tok || /^\s+$/.test(tok)) return tok;
      const url = Object.prototype.hasOwnProperty.call(emoteMap, tok) ? emoteMap[tok] : null;
      return url ? buildEmoteImgHtml(url, tok) : escapeHtml(tok);
    })
    .join("");
}

function renderChatMessageHtml(text, twitchEmotes, thirdPartyMap) {
  if (!text) return "";
  if (!twitchEmotes || !twitchEmotes.length) {
    return renderThirdPartySegment(text, thirdPartyMap);
  }
  const chars = Array.from(text);
  let cursor = 0;
  let out = "";
  for (const em of twitchEmotes) {
    if (em.start < cursor || em.start >= chars.length) continue;
    if (em.start > cursor) {
      const before = chars.slice(cursor, em.start).join("");
      out += renderThirdPartySegment(before, thirdPartyMap);
    }
    const endIdx = Math.min(em.end, chars.length - 1);
    const code = chars.slice(em.start, endIdx + 1).join("");
    const url = `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(em.id)}/default/dark/1.0`;
    out += buildEmoteImgHtml(url, code);
    cursor = endIdx + 1;
  }
  if (cursor < chars.length) {
    out += renderThirdPartySegment(chars.slice(cursor).join(""), thirdPartyMap);
  }
  return out;
}

function parseTwitchIrcLine(rawLine) {
  let rest = rawLine.trim();
  if (!rest) return null;
  const tags = {};
  if (rest.startsWith("@")) {
    const sp = rest.indexOf(" ");
    if (sp < 0) return null;
    const tagStr = rest.slice(1, sp);
    rest = rest.slice(sp + 1);
    for (const part of tagStr.split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        tags[part.slice(0, eq)] = part.slice(eq + 1);
      }
    }
  }
  const privIdx = rest.indexOf(" PRIVMSG ");
  if (privIdx < 0) return null;
  const msgStart = rest.indexOf(" :", privIdx);
  if (msgStart < 0) return null;
  let text = rest.slice(msgStart + 2);
  if (text.startsWith("\u0001ACTION ") && text.endsWith("\u0001")) {
    text = text.slice(8, -1);
  }
  const userPrefix = rest.slice(1, rest.indexOf("!"));
  const displayName = tags["display-name"] || userPrefix || "viewer";
  const color = /^#[0-9a-fA-F]{6}$/.test(tags.color || "")
    ? tags.color
    : fallbackChatColor(displayName);
  const badges = (tags.badges || "").split(",").filter(Boolean);
  const emotes = parseTwitchEmoteTag(tags.emotes || "");
  return { displayName, color, badges, emotes, text };
}

async function loadTwitchChatEmotes(login) {
  if (!login) return;
  if (state.twitchChat.emotesChannel === login && Object.keys(state.twitchChat.emotes || {}).length > 0) {
    return;
  }
  state.twitchChat.emotes = {};
  state.twitchChat.emotesChannel = login;
  const foot = $("#chat-foot-label");
  if (foot) foot.textContent = "Read-only live Twitch chat · Loading emotes...";
  try {
    const res = await invoke("get_twitch_emotes", { channelLogin: login });
    if (state.twitchChat.channel !== login) return;
    const map = res && res.emotes && typeof res.emotes === "object" ? res.emotes : {};
    state.twitchChat.emotes = map;
    state.twitchChat.emotesChannel = login;
    const count = Object.keys(map).length;
    if (foot) {
      foot.textContent = count > 0
        ? `Read-only live chat · Twitch + ${count} 7TV/BTTV emotes`
        : "Read-only live Twitch chat";
    }
  } catch {
    if (foot && state.twitchChat.channel === login) {
      foot.textContent = "Read-only live Twitch chat";
    }
  }
}

function disconnectTwitchChat(clearDom = false) {
  const tc = state.twitchChat;
  if (tc.ws) {
    try {
      tc.ws.onclose = null;
      tc.ws.onerror = null;
      tc.ws.onmessage = null;
      tc.ws.close();
    } catch {
      // ignore close errors
    }
    tc.ws = null;
  }
  tc.channel = "";
  const dot = $("#chat-status-dot");
  if (dot) dot.classList.remove("connected");
  const st = $("#chat-conn-state");
  if (st) st.textContent = "Offline";
  if (clearDom) {
    const box = $("#twitch-chat-messages");
    if (box) box.innerHTML = "";
  }
}

function connectTwitchChat(channelLogin) {
  const login = String(channelLogin || "").trim().toLowerCase();
  if (!login) return;
  if (state.twitchChat.ws && state.twitchChat.channel === login) return;
  disconnectTwitchChat(true);

  state.twitchChat.channel = login;
  $("#chat-channel-label").textContent = `#${login.toUpperCase()}`;
  $("#chat-conn-state").textContent = "Connecting...";
  appendChatMessage(`Connecting to #${escapeHtml(login)} live chat...`, true);
  loadTwitchChatEmotes(login);

  let ws;
  try {
    ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
  } catch {
    $("#chat-conn-state").textContent = "Error";
    appendChatMessage("Could not open Twitch chat connection.", true);
    return;
  }
  state.twitchChat.ws = ws;

  ws.onopen = () => {
    if (state.twitchChat.ws !== ws) return;
    const anonNick = `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
    ws.send("CAP REQ :twitch.tv/tags");
    ws.send("PASS SCHMOOPIIE");
    ws.send(`NICK ${anonNick}`);
    ws.send(`JOIN #${login}`);
    $("#chat-status-dot").classList.add("connected");
    $("#chat-conn-state").textContent = "Live";
    appendChatMessage(`Joined #${escapeHtml(login)} chat.`, true);
  };

  ws.onmessage = (ev) => {
    if (state.twitchChat.ws !== ws) return;
    const lines = String(ev.data || "").split("\r\n");
    for (const line of lines) {
      if (!line) continue;
      if (line.startsWith("PING")) {
        ws.send("PONG :tmi.twitch.tv");
        continue;
      }
      const parsed = parseTwitchIrcLine(line);
      if (!parsed) continue;
      let badgeHtml = "";
      for (const b of parsed.badges) {
        if (b.startsWith("broadcaster/")) badgeHtml += `<span class="am-chat-badge broadcaster">LIVE</span>`;
        else if (b.startsWith("moderator/")) badgeHtml += `<span class="am-chat-badge mod">MOD</span>`;
        else if (b.startsWith("vip/")) badgeHtml += `<span class="am-chat-badge vip">VIP</span>`;
        else if (b.startsWith("subscriber/")) badgeHtml += `<span class="am-chat-badge sub">SUB</span>`;
      }
      const bodyHtml = renderChatMessageHtml(parsed.text, parsed.emotes, state.twitchChat.emotes);
      appendChatMessage(
        `${badgeHtml}<span class="am-chat-user" style="color:${parsed.color}">${escapeHtml(parsed.displayName)}:</span><span>${bodyHtml}</span>`
      );
    }
  };

  ws.onerror = () => {
    if (state.twitchChat.ws !== ws) return;
    $("#chat-status-dot").classList.remove("connected");
    $("#chat-conn-state").textContent = "Error";
  };

  ws.onclose = () => {
    if (state.twitchChat.ws !== ws) return;
    state.twitchChat.ws = null;
    $("#chat-status-dot").classList.remove("connected");
    $("#chat-conn-state").textContent = "Disconnected";
  };
}

function updateSidePanelUI() {
  const panel = $("#watch-side-panel");
  const upPane = $("#side-pane-upnext");
  const chatPane = $("#side-pane-chat");
  const upTab = $("#btn-side-tab-upnext");
  const chatTab = $("#btn-side-tab-chat");
  const upBtn = $("#btn-toggle-upnext");
  const chatBtn = $("#btn-toggle-chat");

  const login = state.currentVideo?.twitch_channel;
  const canChat = Boolean(state.currentVideo?.platform === "twitch" && login);

  if (!canChat && state.sidePanel.tab === "chat") {
    state.sidePanel.tab = "upnext";
  }

  const isOpen = Boolean(state.sidePanel.open);
  const showingChat = isOpen && canChat && state.sidePanel.tab === "chat";
  const showingUpNext = isOpen && !showingChat;

  panel?.classList.toggle("hidden", !isOpen);
  upPane?.classList.toggle("hidden", !showingUpNext);
  chatPane?.classList.toggle("hidden", !showingChat);
  upTab?.classList.toggle("active", !showingChat);
  chatTab?.classList.toggle("hidden", !canChat);
  chatTab?.classList.toggle("active", showingChat);

  if (upBtn) {
    upBtn.textContent = showingUpNext ? "Hide Up Next" : "Up Next";
    upBtn.classList.toggle("blue", showingUpNext);
    upBtn.classList.toggle("silver", !showingUpNext);
  }
  if (chatBtn) {
    chatBtn.classList.toggle("hidden", !canChat);
    chatBtn.textContent = showingChat ? "Hide Chat" : "Chat";
  }

  state.twitchChat.open = showingChat;
  if (showingChat) {
    connectTwitchChat(login);
  } else {
    disconnectTwitchChat(false);
  }
}

function setSidePanelState(open, tab = null) {
  state.sidePanel.open = Boolean(open);
  if (tab === "upnext" || tab === "chat") {
    state.sidePanel.tab = tab;
  }
  localStorage.setItem("amoria_side_open", state.sidePanel.open ? "1" : "0");
  updateSidePanelUI();
}

function setTwitchChatVisible(show) {
  if (show) {
    setSidePanelState(true, "chat");
  } else if (state.sidePanel.tab === "chat") {
    setSidePanelState(false, "upnext");
  } else {
    updateSidePanelUI();
  }
}

/* ---------- Up Next Recommendations & Autoplay Countdown ---------- */
function cancelAutoplayCountdown() {
  if (state.autoplayTimer) {
    clearInterval(state.autoplayTimer);
    state.autoplayTimer = null;
  }
  state.autoplayItem = null;
  $("#upnext-countdown")?.classList.add("hidden");
}

function playNextRecommendation() {
  const next = state.autoplayItem || state.recommendations[0];
  cancelAutoplayCountdown();
  if (!next || !next.url) return;
  openVideo(next.url);
}

function startAutoplayCountdown(nextItem) {
  if (!nextItem || !nextItem.url) return;
  cancelAutoplayCountdown();
  state.autoplayItem = nextItem;
  let secs = 5;
  $("#upnext-cd-label").textContent = `UP NEXT IN ${secs}s`;
  $("#upnext-cd-thumb").src = nextItem.thumbnail || "";
  $("#upnext-cd-title").textContent = nextItem.title || "Next video";
  $("#upnext-cd-ch").textContent = nextItem.channel || "";
  $("#upnext-countdown").classList.remove("hidden");

  state.autoplayTimer = setInterval(() => {
    secs -= 1;
    if (secs <= 0) {
      playNextRecommendation();
      return;
    }
    $("#upnext-cd-label").textContent = `UP NEXT IN ${secs}s`;
  }, 1000);
}

function bindImgFallback(imgEl, fallbackUrl) {
  if (!imgEl) return;
  const fb = String(fallbackUrl || "").trim();
  imgEl.addEventListener("error", () => {
    if (fb && imgEl.dataset.fbTried !== "1") {
      imgEl.dataset.fbTried = "1";
      imgEl.src = fb;
    } else {
      imgEl.style.visibility = "hidden";
    }
  });
}

function renderRecommendations(items, heading = "UP NEXT") {
  state.recommendations = Array.isArray(items) ? items : [];
  const list = $("#upnext-list");
  const head = $("#upnext-heading");
  const nextBtn = $("#ctrl-next");
  if (head) head.textContent = heading || "UP NEXT";

  if (nextBtn) {
    const first = state.recommendations[0];
    nextBtn.classList.toggle("hidden", !first);
    if (first) {
      nextBtn.title = `Play Next: ${first.title} (Shift+N)`;
    }
  }

  if (!list) return;
  list.innerHTML = "";
  if (!state.recommendations.length) {
    list.innerHTML = `<div class="am-upnext-empty">No recommendations available for this stream.</div>`;
    return;
  }

  for (const item of state.recommendations) {
    const card = document.createElement("div");
    card.className = "upnext-card";
    const isTw = item.platform === "twitch" || isTwitchInputUrl(item.url);
    const isLive = Boolean(item.is_live);
    const kind = item.content_kind || (isLive ? "live" : "video");
    const dur = isLive ? "" : (item.duration_text || formatDuration(item.duration));
    const safeTitle = escapeHtml(item.title || "Untitled");
    const safeCh = escapeHtml(item.channel || (isTw ? "Twitch" : "YouTube"));
    const safeThumb = escapeHtml(item.thumbnail || "");
    const metaLine = item.meta_text
      ? item.meta_text
      : isTw && item.game
        ? [item.game, formatViews(item.view_count, isLive)].filter(Boolean).join(" · ")
        : formatViews(item.view_count, isLive);

    let badge = "";
    if (isLive) badge = `<span class="vid-badge live">LIVE</span>`;
    else if (isTw && kind === "vod") badge = `<span class="vid-badge vod">VOD</span>`;
    else if (isTw && kind === "clip") badge = `<span class="vid-badge clip">CLIP</span>`;

    card.innerHTML = `
      <div class="upnext-thumb">
        <img src="${safeThumb}" alt="" loading="lazy" />
        ${badge}
        ${dur ? `<span class="vid-dur">${escapeHtml(dur)}</span>` : ""}
      </div>
      <div class="upnext-info">
        <div class="upnext-title" title="${safeTitle}">${safeTitle}</div>
        <div class="upnext-ch" title="${safeCh}">${safeCh}</div>
        ${metaLine ? `<div class="upnext-meta ${isTw && item.game ? "game" : ""}">${escapeHtml(metaLine)}</div>` : ""}
      </div>
    `;
    bindImgFallback(card.querySelector(".upnext-thumb img"), item.fallback_thumb);
    const chEl = card.querySelector(".upnext-ch");
    if (item.channel_url && chEl) {
      chEl.addEventListener("click", (e) => {
        e.stopPropagation();
        browseChannel(item.channel_url, item.channel, isTw ? "vods" : "videos");
      });
    }
    card.addEventListener("click", () => openVideo(item.url));
    list.appendChild(card);
  }
}

async function loadRecommendations(video) {
  if (!video) return;
  const token = ++state.recsToken;
  state.recommendations = [];
  $("#ctrl-next")?.classList.add("hidden");
  const list = $("#upnext-list");
  if (list) {
    list.innerHTML = `<div class="am-upnext-empty">Finding next recommendations...</div>`;
  }
  const head = $("#upnext-heading");
  if (head) {
    head.textContent = video.platform === "twitch" ? "RECOMMENDED" : "UP NEXT";
  }

  try {
    const res = await invoke("get_recommendations", {
      platform: video.platform || "youtube",
      videoId: video.id || null,
      channelLogin: video.twitch_channel || null,
      contentKind: video.content_kind || null,
      currentUrl: video.url || null,
      limit: 16,
    });
    if (token !== state.recsToken) return;
    renderRecommendations(res.items || [], res.label || "UP NEXT");
  } catch {
    if (token !== state.recsToken) return;
    renderRecommendations([], "UP NEXT");
  }
}

/* ---------- Data Rendering ---------- */
function updateChannelBarUI() {
  const bar = $("#channel-bar-actions");
  const cv = state.currentChannelView;
  if (!cv) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  const isTwitch = cv.platform === "twitch" || isTwitchInputUrl(cv.url);
  const b1 = $("#btn-ch-tab-videos");
  const b2 = $("#btn-ch-tab-streams");
  const b3 = $("#btn-ch-tab-clips");
  if (isTwitch) {
    b1.textContent = "Live & VODs";
    b2.textContent = "Clips (7d)";
    b3.textContent = "Top Clips";
    b3.classList.remove("hidden");
    b1.classList.toggle("active", cv.tab !== "clips" && cv.tab !== "top_clips");
    b2.classList.toggle("active", cv.tab === "clips");
    b3.classList.toggle("active", cv.tab === "top_clips");
  } else {
    b1.textContent = "Videos";
    b2.textContent = "Streams";
    b3.classList.add("hidden");
    b1.classList.toggle("active", cv.tab !== "streams");
    b2.classList.toggle("active", cv.tab === "streams");
  }
  const saved = (state.channels || []).some((c) => c.url === cv.url);
  $("#btn-ch-bar-save").textContent = saved ? "Saved ✓" : "Save Channel";
}

function renderResults(items, heading = "RESULTS", channelContext = null) {
  state.currentChannelView = channelContext;
  updateChannelBarUI();
  $("#results-title").textContent = heading;
  $("#results-count").textContent = `${items.length} ${items.length === 1 ? "item" : "items"}`;
  const grid = $("#results-grid");
  grid.innerHTML = "";

  if (!items.length) {
    grid.innerHTML = `<div class="am-empty">No streams or videos found. Try another search or category.</div>`;
    return;
  }

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "vid-card";
    const isTwitch = item.platform === "twitch" || isTwitchInputUrl(item.url);
    const isLive = Boolean(item.is_live);
    const kind = item.content_kind || (isLive ? "live" : "video");
    const dur = isLive ? "" : formatDuration(item.duration);
    const hasCh = Boolean(item.channel_url);
    const safeTitle = escapeHtml(item.title || "Untitled");
    const safeCh = escapeHtml(item.channel || (isTwitch ? "Twitch" : "YouTube"));
    const safeThumb = escapeHtml(item.thumbnail || "");
    const safeGame = escapeHtml(item.game || "");

    let topBadge = "";
    if (isLive) {
      topBadge = `<span class="vid-badge live">LIVE</span>`;
    } else if (isTwitch && kind === "vod") {
      topBadge = `<span class="vid-badge vod">VOD</span>`;
    } else if (isTwitch && kind === "clip") {
      topBadge = `<span class="vid-badge clip">CLIP</span>`;
    } else if (isTwitch && kind === "channel") {
      topBadge = `<span class="vid-badge channel">CHANNEL</span>`;
    }

    card.innerHTML = `
      <div class="vid-thumb-wrap">
        <img src="${safeThumb}" alt="" loading="lazy" />
        ${topBadge}
        ${dur ? `<span class="vid-dur">${escapeHtml(dur)}</span>` : ""}
      </div>
      <div class="vid-body">
        <div class="vid-title" title="${safeTitle}">${safeTitle}</div>
        ${isTwitch && safeGame && kind !== "channel" ? `<div class="vid-game" title="${safeGame}">${safeGame}</div>` : ""}
        <div class="vid-meta">
          <span class="vid-ch ${hasCh ? "clickable" : ""}" title="${hasCh ? (isTwitch ? "Click to open Twitch VODs & Clips" : "Click to open channel uploads") : ""}">${safeCh}</span>
          <span>${escapeHtml(formatViews(item.view_count, isLive))}</span>
        </div>
      </div>
    `;
    bindImgFallback(card.querySelector(".vid-thumb-wrap img"), item.fallback_thumb);
    const chEl = card.querySelector(".vid-ch");
    if (hasCh && chEl) {
      chEl.addEventListener("click", (e) => {
        e.stopPropagation();
        browseChannel(item.channel_url, item.channel, isTwitch ? "vods" : "videos");
      });
    }
    card.addEventListener("click", () => {
      if (kind === "channel") {
        browseChannel(item.channel_url || item.url, item.channel, "vods");
      } else {
        openVideo(item.url);
      }
    });
    grid.appendChild(card);
  }
}

function extractTwitchLoginFromUrl(rawUrl) {
  const s = String(rawUrl || "").trim().toLowerCase();
  if (!s) return "";
  if (s.startsWith("tw:")) {
    return s.slice(3).replace(/^@/, "").split(/[/?#]/)[0] || "";
  }
  const stripped = s.replace(/^https?:\/\//, "").replace(/^(www\.|m\.)/, "");
  if (!stripped.startsWith("twitch.tv/")) return "";
  const seg = stripped.slice("twitch.tv/".length).split(/[/?#]/)[0] || "";
  if (!seg || ["videos", "directory", "clips", "search", "settings"].includes(seg)) return "";
  return /^[a-z0-9_]{2,25}$/.test(seg) ? seg : "";
}

async function refreshTwitchLiveStatus(force = false) {
  const items = state.channels || [];
  const logins = [];
  for (const ch of items) {
    const login = extractTwitchLoginFromUrl(ch.url);
    if (login && !logins.includes(login)) logins.push(login);
  }
  const summaryEl = $("#channels-live-summary");
  const btn = $("#btn-refresh-channels");
  if (!logins.length) {
    state.twitchLiveMap = {};
    if (summaryEl) summaryEl.textContent = "";
    renderChannels();
    return;
  }
  const ageMs = Date.now() - (state.twitchLiveLastCheck || 0);
  if (!force && ageMs < 45_000 && Object.keys(state.twitchLiveMap || {}).length > 0) {
    return;
  }
  if (state.twitchLiveChecking) return;
  state.twitchLiveChecking = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Checking...";
  }
  if (summaryEl && force) summaryEl.textContent = "Checking live status...";
  try {
    const res = await invoke("check_twitch_live_status", { logins });
    if (res && res.statuses && typeof res.statuses === "object") {
      state.twitchLiveMap = res.statuses;
      state.twitchLiveLastCheck = Date.now();
    }
    renderChannels();
  } catch (e) {
    if (force) toast("Live status check failed: " + e.message, true);
  } finally {
    state.twitchLiveChecking = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Check Live";
    }
  }
}

function renderChannels() {
  const list = $("#channels-list");
  const badge = $("#channels-count");
  const summaryEl = $("#channels-live-summary");
  const items = state.channels || [];
  const liveMap = state.twitchLiveMap || {};

  let liveCount = 0;
  let twitchCount = 0;
  const decorated = items.map((ch, idx) => {
    const isTw = isTwitchInputUrl(ch.url);
    const login = isTw ? extractTwitchLoginFromUrl(ch.url) : "";
    const status = login && liveMap[login] ? liveMap[login] : null;
    const isLive = Boolean(status && status.is_live);
    if (isTw) twitchCount += 1;
    if (isLive) liveCount += 1;
    return { ch, idx, isTw, login, status, isLive };
  });

  decorated.sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if (a.isLive && b.isLive) {
      return (b.status?.viewers || 0) - (a.status?.viewers || 0);
    }
    return a.idx - b.idx;
  });

  if (badge) {
    badge.textContent = liveCount > 0 ? `${liveCount} LIVE` : String(items.length);
    badge.classList.toggle("hidden", items.length === 0);
    badge.style.background = liveCount > 0 ? "#e91916" : "";
    badge.style.color = liveCount > 0 ? "#ffffff" : "";
  }
  if (summaryEl) {
    if (twitchCount === 0) {
      summaryEl.textContent = "";
    } else if (liveCount > 0) {
      summaryEl.textContent = `${liveCount} of ${twitchCount} Twitch live now`;
    } else if (state.twitchLiveLastCheck > 0) {
      summaryEl.textContent = `${twitchCount} Twitch followed · none live`;
    } else {
      summaryEl.textContent = "";
    }
  }

  if (!decorated.length) {
    list.innerHTML = `<div class="am-empty">No saved channels yet. Open any YouTube or Twitch channel and click Save Channel.</div>`;
    return;
  }
  list.innerHTML = "";
  for (const entry of decorated) {
    const { ch, isTw, status, isLive } = entry;
    const row = document.createElement("div");
    row.className = "list-row" + (isLive ? " is-live" : "");
    const avatarHtml = status?.avatar
      ? `<img class="list-chan-avatar" src="${escapeHtml(status.avatar)}" alt="" loading="lazy" />`
      : "";
    const liveBadgeHtml = isLive
      ? `<span class="list-live-badge"><span class="list-live-dot"></span>LIVE</span>`
      : isTw && status
        ? `<span class="list-offline-tag">OFFLINE</span>`
        : "";
    const subHtml = isLive
      ? `
        <div class="list-live-meta">
          ${status.game ? `<span class="list-live-game">${escapeHtml(status.game)}</span>` : ""}
          ${status.viewers ? `<span class="list-live-viewers">${escapeHtml(formatViews(status.viewers, true))}</span>` : ""}
          ${status.title ? `<span>${escapeHtml(status.title)}</span>` : ""}
        </div>
      `
      : `<div class="list-sub">${escapeHtml(ch.url)}</div>`;

    row.innerHTML = `
      ${avatarHtml}
      <div class="list-info">
        <h4><span class="list-platform ${isTw ? "tw" : "yt"}">${isTw ? "TWITCH" : "YT"}</span>${escapeHtml(status?.display_name || ch.name)}${liveBadgeHtml}</h4>
        ${subHtml}
      </div>
      ${isLive ? `<button class="am-btn orange sm btn-watch-live">Watch Live</button>` : ""}
      <button class="am-btn blue sm btn-open-ch">${isTw ? "VODs / Clips" : "Browse Uploads"}</button>
      <button class="am-btn silver sm btn-rm-ch">Remove</button>
    `;
    const avatarEl = row.querySelector(".list-chan-avatar");
    if (avatarEl) bindImgFallback(avatarEl, "");
    const watchBtn = row.querySelector(".btn-watch-live");
    if (watchBtn) {
      watchBtn.addEventListener("click", () => openVideo(ch.url));
    }
    row.querySelector(".btn-open-ch").addEventListener("click", () => browseChannel(ch.url, ch.name, isTw ? "vods" : "videos"));
    row.querySelector(".btn-rm-ch").addEventListener("click", async () => {
      try {
        const res = await invoke("toggle_channel", { name: ch.name, url: ch.url });
        state.channels = res.channels || [];
        renderChannels();
        updateSaveChannelBtn();
      } catch (e) {
        toast(e.message, true);
      }
    });
    list.appendChild(row);
  }
}

function renderHistory() {
  const list = $("#history-list");
  const badge = $("#history-count");
  const items = state.history || [];

  badge.textContent = String(items.length);
  badge.classList.toggle("hidden", items.length === 0);

  if (!items.length) {
    list.innerHTML = `<div class="am-empty">Your watch history is empty.</div>`;
    return;
  }
  list.innerHTML = "";
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "list-row";
    row.innerHTML = `
      <img class="list-thumb" src="${escapeHtml(item.thumbnail || "")}" alt="" />
      <div class="list-info">
        <h4>${escapeHtml(item.title)}</h4>
        <div class="list-sub">
          ${escapeHtml(item.channel)}
          ${item.stream_label ? `<span class="list-badge">${escapeHtml(item.stream_label)}</span>` : ""}
        </div>
      </div>
      <button class="am-btn orange sm btn-replay">Watch</button>
    `;
    bindImgFallback(row.querySelector(".list-thumb"), "");
    row.querySelector(".btn-replay").addEventListener("click", () => openVideo(item.url));
    list.appendChild(row);
  }
}

function updateSaveChannelBtn() {
  const v = state.currentVideo;
  const btn = $("#btn-save-channel");
  if (!v || !v.channel_url) {
    btn.disabled = true;
    btn.textContent = "Save Channel";
    return;
  }
  btn.disabled = false;
  const saved = (state.channels || []).some((c) => c.url === v.channel_url);
  btn.textContent = saved ? "Saved ✓" : "Save Channel";
}

function updateAuthUI() {
  $("#btn-signin-browse").classList.toggle("hidden", state.signedIn);
  $("#btn-yt-signin").classList.toggle("hidden", state.signedIn);
  $("#btn-yt-signout").classList.toggle("hidden", !state.signedIn);
  $("#yt-account-status").textContent = state.signedIn
    ? "Signed in to YouTube (Recommended & Subscriptions active)"
    : "Not signed in";
}

async function startYoutubeSignIn(feedAfter = "recommended") {
  state.pendingFeedAfterLogin = feedAfter;
  try {
    await invoke("open_youtube_login");
    setStatus("SIGN IN", "Sign in to YouTube in the popup window...", "loading");
    if (state.loginPollTimer) clearInterval(state.loginPollTimer);
    state.loginPollTimer = setInterval(async () => {
      try {
        const res = await invoke("check_youtube_login");
        if (res.just_signed_in) {
          clearInterval(state.loginPollTimer);
          state.loginPollTimer = null;
          state.signedIn = true;
          updateAuthUI();
          toast("Signed in to YouTube!");
          const nextFeed = state.pendingFeedAfterLogin || "recommended";
          state.pendingFeedAfterLogin = null;
          openPersonalFeed(nextFeed);
        } else if (!res.open) {
          clearInterval(state.loginPollTimer);
          state.loginPollTimer = null;
          if (!state.signedIn) {
            setStatus("READY", "Sign-in window closed.", "");
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1200);
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- Actions ---------- */
async function loadState() {
  try {
    const data = await invoke("get_state");
    state.config = data.config || state.config;
    state.signedIn = Boolean(data.signed_in);
    state.channels = data.channels || [];
    state.history = data.history || [];
    state.engines = data.engines || {};

    $("#diag-ytdlp").textContent = state.engines.ytdlp_version || "Not found";
    $("#diag-mpv").textContent = state.engines.mpv_available
      ? state.engines.mpv_version || "Installed"
      : "Not installed";
    $("#diag-ffmpeg").textContent = state.engines.ffmpeg_version || "Not found";
    $("#diag-mpv-path").textContent = state.engines.mpv_path || "Not found";

    setActiveGroup("#set-player-group", "player", state.config.player_mode);
    setActiveGroup("#set-codec-group", "codec", state.config.codec_pref);
    setActiveGroup("#set-height-group", "height", state.config.max_height);
    $("#set-cookies-select").value = state.config.cookies_browser || "none";
    $("#set-cookies-file").value = state.config.cookies_file || "";
    $("#set-download-dir").value = data.download_dir || state.config.download_dir || "";
    $("#set-auto-mpv-long").checked = Boolean(state.config.auto_mpv_long);

    updateAnimeModeUI();
    updateAuthUI();
    renderChannels();
    renderHistory();
    refreshTwitchLiveStatus(false);

    // Auto-load personalized Recommended feed on startup if signed in or cookies configured
    if (
      state.signedIn ||
      (state.config.cookies_file && state.config.cookies_file.trim()) ||
      (state.config.cookies_browser && state.config.cookies_browser !== "none")
    ) {
      openPersonalFeed("recommended", true);
    }
  } catch (e) {
    toast("Startup check failed: " + e.message, true);
  }
}

function setBrowsePlatform(platform, autoLoad = false) {
  const next = platform === "twitch" ? "twitch" : "youtube";
  state.browsePlatform = next;
  $("#btn-src-youtube")?.classList.toggle("active", next === "youtube");
  $("#btn-src-twitch")?.classList.toggle("active", next === "twitch");
  $("#browse-sec-title").textContent = next === "twitch" ? "SEARCH TWITCH" : "SEARCH YOUTUBE";
  $("#yt-quick-row")?.classList.toggle("hidden", next === "twitch");
  $("#tw-quick-row")?.classList.toggle("hidden", next !== "twitch");
  const input = $("#search-input");
  if (input) {
    input.placeholder = next === "twitch"
      ? "Search Twitch streamers or games, or paste a Twitch stream, VOD, or clip URL..."
      : "Search videos, type @channelhandle, or paste a YouTube / Twitch stream, VOD, or clip URL...";
  }
  if (next === "twitch" && autoLoad) {
    browseTwitch("", "");
  }
}

async function browseTwitch(query = "", category = "") {
  const reqToken = ++state.browseToken;
  switchView("browse");
  setBrowsePlatform("twitch", false);
  const q = String(query || "").trim();
  const cat = String(category || "").trim();

  $$(".twitch-chip").forEach((c) => {
    c.classList.toggle("active", !q && (c.dataset.twCat || "") === cat);
  });

  $("#btn-search").disabled = true;
  $("#btn-search").textContent = "Loading...";
  const label = q ? `TWITCH SEARCH: ${q.toUpperCase()}` : cat ? `TWITCH: ${cat.toUpperCase()}` : "TWITCH: TOP LIVE";
  setStatus("LOADING", q ? `Searching Twitch for "${q}"...` : cat ? `Loading live ${cat} streams...` : "Loading top live Twitch streams...", "loading");

  try {
    const res = await invoke("browse_twitch", {
      query: q || null,
      category: cat || null,
      limit: 20,
    });
    if (reqToken !== state.browseToken) return;
    renderResults(res.items || [], label, null);
    setStatus("READY", `Loaded ${(res.items || []).length} Twitch results`, "");
  } catch (e) {
    if (reqToken !== state.browseToken) return;
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  } finally {
    if (reqToken === state.browseToken) {
      $("#btn-search").disabled = false;
      $("#btn-search").textContent = "Search";
    }
  }
}

async function runSearch(queryText) {
  const q = (queryText ?? $("#search-input").value).trim();
  if (!q) {
    if (state.browsePlatform === "twitch") {
      browseTwitch("", "");
    }
    return;
  }
  $("#search-input").value = q;
  $("#btn-search-clear").classList.remove("hidden");

  if (/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com\/(watch|shorts\/|live\/)|youtu\.be\/)/i.test(q)) {
    openVideo(q);
    return;
  }

  if (isTwitchInputUrl(q)) {
    if (isTwitchDirectMediaUrl(q)) {
      openVideo(q);
      return;
    }
    if (/\/(videos|clips)\/?(\?.*)?$/i.test(q)) {
      const tab = /\/clips\/?/i.test(q) ? "clips" : "vods";
      browseChannel(q, q, tab);
      return;
    }
    // Twitch channel URL or tw:handle -> try live stream, fallback to VODs/Clips if offline
    openVideo(q, { fallbackToTwitchChannel: true });
    return;
  }

  if (q.startsWith("@") || /^https?:\/\/(www\.|m\.)?youtube\.com\/(@|channel\/|c\/|user\/)/i.test(q)) {
    browseChannel(q, q, "videos");
    return;
  }

  if (state.browsePlatform === "twitch") {
    browseTwitch(q, "");
    return;
  }

  const reqToken = ++state.browseToken;
  switchView("browse");
  $("#btn-search").disabled = true;
  $("#btn-search").textContent = "Searching...";
  setStatus("SEARCHING", `Searching YouTube for "${q}"...`, "loading");

  try {
    const res = await invoke("search_youtube", { query: q, limit: 16 });
    if (reqToken !== state.browseToken) return;
    renderResults(res.items || [], `SEARCH: ${q.toUpperCase()}`, null);
    setStatus("READY", `Found ${(res.items || []).length} videos for "${q}"`, "");
  } catch (e) {
    if (reqToken !== state.browseToken) return;
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  } finally {
    if (reqToken === state.browseToken) {
      $("#btn-search").disabled = false;
      $("#btn-search").textContent = "Search";
    }
  }
}

async function openPersonalFeed(feedName, silentOnStart = false) {
  const hasFile = Boolean(state.config.cookies_file && state.config.cookies_file.trim());
  const hasBrowser = Boolean(state.config.cookies_browser && state.config.cookies_browser !== "none");
  if (!state.signedIn && !hasFile && !hasBrowser) {
    startYoutubeSignIn(feedName);
    return;
  }
  const reqToken = ++state.browseToken;
  switchView("browse");
  setStatus("LOADING", `Loading your ${feedName} feed from YouTube...`, "loading");
  $("#results-title").textContent = `LOADING ${feedName.toUpperCase()}...`;
  $("#results-grid").innerHTML = `<div class="am-empty">Fetching your personalized YouTube ${escapeHtml(feedName)} feed...</div>`;
  try {
    const res = await invoke("load_feed", {
      feed: feedName,
      cookiesBrowser: state.config.cookies_browser,
      cookiesFile: state.config.cookies_file,
      limit: 20,
    });
    if (reqToken !== state.browseToken) return;
    renderResults(res.items || [], `MY FEED: ${res.label || feedName.toUpperCase()}`, null);
    setStatus("READY", `Loaded ${(res.items || []).length} videos from ${res.label || feedName}`, "");
  } catch (e) {
    if (reqToken !== state.browseToken) return;
    setStatus("ERROR", e.message, "error");
    $("#results-title").textContent = "FEED ERROR";
    $("#results-grid").innerHTML = `<div class="am-empty" style="color:#ff9aa2;max-width:560px;margin:0 auto;line-height:1.6;">${escapeHtml(e.message)}</div>`;
    if (!silentOnStart) toast(e.message, true);
  }
}

async function browseChannel(channelUrl, name = "CHANNEL", tab = null) {
  if (!channelUrl) {
    toast("Channel URL unavailable.", true);
    return;
  }
  const isTw = isTwitchInputUrl(channelUrl);
  const resolvedTab = tab || (isTw ? "vods" : "videos");
  const reqToken = ++state.browseToken;
  switchView("browse");
  setBrowsePlatform(isTw ? "twitch" : "youtube", false);
  const tabLabel = resolvedTab === "vods" ? "live & VODs" : resolvedTab === "top_clips" ? "top clips" : resolvedTab;
  setStatus("LOADING", `Loading ${tabLabel} from ${name}...`, "loading");
  try {
    const res = await invoke("load_channel", { channelUrl, tab: resolvedTab });
    if (reqToken !== state.browseToken) return;
    const chName = res.channel || name;
    const chUrl = res.channel_url || channelUrl;
    const platform = res.platform || (isTw ? "twitch" : "youtube");
    const prefix = platform === "twitch" ? "TWITCH" : "CHANNEL";
    renderResults(
      res.items || [],
      `${prefix}: ${chName.toUpperCase()}`,
      { name: chName, url: chUrl, tab: res.tab || resolvedTab, platform }
    );
    setStatus("READY", `Loaded ${(res.items || []).length} ${tabLabel} from ${chName}`, "");
  } catch (e) {
    if (reqToken !== state.browseToken) return;
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  }
}

async function openVideo(url, opts = {}) {
  cancelAutoplayCountdown();
  const reqToken = ++state.openVideoToken;
  const isTwHint = isTwitchInputUrl(url);
  setStatus(
    "RESOLVING",
    isTwHint ? "Connecting to Twitch stream / video..." : "Extracting highest-bitrate video and audio streams...",
    "loading",
    ""
  );
  try {
    const res = await invoke("resolve_video", {
      url,
      codecPref: state.config.codec_pref,
      maxHeight: state.config.max_height,
      cookiesBrowser: state.config.cookies_browser,
    });
    if (reqToken !== state.openVideoToken) return;

    const v = res.video;
    const isTwitch = v.platform === "twitch";
    const isLive = Boolean(v.is_live);
    state.currentVideo = v;
    state.selectedVideoStream = v.selected_video;
    state.selectedAudioStream = v.selected_audio;
    state.fallbackTried = new Set();

    $("#watch-empty").classList.add("hidden");
    $("#watch-active").classList.remove("hidden");
    $("#watch-title").textContent = v.title;
    $("#watch-title").title = v.title;
    $("#watch-views").textContent = formatViews(v.view_count, isLive);
    $("#watch-channel-name").textContent = isTwitch ? `${v.channel} (Twitch)` : v.channel;
    $("#btn-browse-channel").textContent = isTwitch ? "VODs & Clips" : "View Uploads";

    const dlBtn = $("#btn-download-video");
    if (dlBtn && !state.downloading) {
      dlBtn.disabled = isLive;
      dlBtn.title = isLive
        ? "Download is available for VODs, clips, and uploaded videos"
        : "Download this video at the selected quality and audio";
    }

    $("#ctrl-live-badge")?.classList.toggle("hidden", !isLive);
    const seekEl = $("#ctrl-seek");
    if (seekEl) {
      seekEl.disabled = isLive;
      seekEl.value = isLive ? "1000" : "0";
    }
    $("#ctrl-time").textContent = isLive ? "LIVE" : `0:00 / ${formatDuration(v.duration) || "0:00"}`;
    updateSaveChannelBtn();

    // Update Up Next / Live Chat right rail and load next recommendations in background
    updateSidePanelUI();
    loadRecommendations(v);

    const vSel = $("#stream-video-select");
    vSel.innerHTML = "";
    for (const s of v.video_streams || []) {
      const opt = document.createElement("option");
      opt.value = s.format_id;
      opt.textContent = s.label;
      vSel.appendChild(opt);
    }
    if (v.selected_video) vSel.value = v.selected_video.format_id;

    const aSel = $("#stream-audio-select");
    aSel.innerHTML = "";
    if (v.selected_video?.has_audio) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Embedded Audio";
      aSel.appendChild(opt);
      aSel.disabled = true;
    } else {
      aSel.disabled = false;
      for (const s of v.audio_streams || []) {
        const opt = document.createElement("option");
        opt.value = s.format_id;
        opt.textContent = s.label;
        aSel.appendChild(opt);
      }
      if (v.selected_audio) aSel.value = v.selected_audio.format_id;
    }

    const streamSummary = [
      v.selected_video?.label,
      v.selected_video?.has_audio ? "" : v.selected_audio?.label,
    ]
      .filter(Boolean)
      .join(" + ");

    const isLongOrLive = isLive || Number(v.duration || 0) >= 1800;
    const isHlsOnly = Boolean(v.selected_video?.is_hls);
    const isHlsBlocked = isHlsOnly && !canPlayHlsInApp();
    const shouldUseMpv =
      state.engines.mpv_available &&
      (state.config.player_mode === "mpv" ||
        isHlsBlocked ||
        (Boolean(state.config.auto_mpv_long) && isLongOrLive));

    switchView("watch");

    if (shouldUseMpv) {
      // Use fast unthrottled HLS streams for mpv when available
      const mpvV = v.selected_mpv_video || v.selected_video;
      const mpvA = v.selected_mpv_audio || v.selected_audio;
      state.selectedVideoStream = mpvV;
      state.selectedAudioStream = mpvA;
      if (mpvV) vSel.value = mpvV.format_id;
      if (mpvA) aSel.value = mpvA.format_id;
      const mpvSummary = [mpvV?.label, mpvV?.has_audio ? "" : mpvA?.label].filter(Boolean).join(" + ");

      stopBuiltInPlayer();
      hideBufferingOverlay();
      await launchMpv(0, mpvV, mpvA);
      const reason = isHlsBlocked
        ? "HLS stream opened in mpv"
        : Boolean(state.config.auto_mpv_long) && isLongOrLive
          ? "Long/live stream opened in mpv"
          : "Playing in mpv";
      setStatus("MPV LIVE", `${reason}: ${v.title}`, "live", mpvSummary);
    } else if (isHlsBlocked) {
      stopBuiltInPlayer();
      showBufferingOverlay("This stream requires HLS playback or mpv.", true);
      setStatus("HLS ONLY", "Install mpv to play this stream.", "error");
    } else {
      loadStreamsIntoPlayer(state.selectedVideoStream, state.selectedAudioStream, 0);
      setStatus(isLive ? "LIVE" : "PLAYING", v.title, "live", streamSummary);
    }

    const st = await invoke("get_state");
    if (reqToken === state.openVideoToken) {
      state.history = st.history || [];
      renderHistory();
    }
  } catch (e) {
    if (reqToken !== state.openVideoToken) return;
    const errMsg = String(e.message || e);
    if (opts.fallbackToTwitchChannel && /offline/i.test(errMsg)) {
      toast("Channel is offline - showing VODs & Clips");
      browseChannel(url, url, "vods");
      return;
    }
    setStatus("ERROR", errMsg, "error");
    toast(errMsg, true);
  }
}

async function launchMpv(explicitStart = null, overrideV = null, overrideA = null) {
  const v = state.currentVideo;
  // Prefer fast HLS streams when launching mpv unless user manually picked a specific stream
  const vs = overrideV || (state.selectedVideoStream?.is_hls ? state.selectedVideoStream : (v?.selected_mpv_video || state.selectedVideoStream));
  const as = overrideA || (vs?.is_hls ? (v?.selected_mpv_audio || state.selectedAudioStream) : state.selectedAudioStream);
  if (!v || !vs) return;
  const startSeconds = explicitStart !== null ? explicitStart : (videoEl.currentTime || 0);
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
    videoEl.pause();
    audioEl.pause();
    hideBufferingOverlay();
    setPlayIcon(false);
    await invoke("play_in_mpv", {
      title: v.title,
      videoUrl: vs.url,
      audioUrl: vs.has_audio ? null : as?.url || null,
      subtitleUrl: v.subtitle_url || null,
      streamLabel: vs.label,
      startSeconds: startSeconds >= 1 ? startSeconds : null,
      animeMode: Boolean(state.config.anime_mode),
    });
    const modeTag = state.config.anime_mode ? " + Anime4K GPU" : "";
    toast(`Opened in mpv (${vs.label}${modeTag})`);
  } catch (e) {
    toast(e.message, true);
  }
}

async function downloadCurrentVideo() {
  const v = state.currentVideo;
  if (!v || !v.url) return;
  if (state.downloading) {
    toast("A download is already in progress.");
    return;
  }

  const vs = state.selectedVideoStream || v.selected_mpv_video || v.selected_video;
  const as = state.selectedAudioStream || v.selected_mpv_audio || v.selected_audio;
  const label = [vs?.label, as?.label].filter(Boolean).join(" + ");

  state.downloading = true;
  const btn = $("#btn-download-video");
  btn.disabled = true;
  btn.textContent = "Starting...";
  setStatus("DOWNLOADING", `Downloading ${v.title}...`, "loading", label);

  try {
    const res = await invoke("download_video", {
      url: v.url,
      videoFormatId: vs?.format_id || null,
      audioFormatId: vs?.has_audio ? null : as?.format_id || null,
      streamLabel: label,
    });
    setStatus("SAVED", `Saved ${res.filename}`, "live", label);
    toast(`Saved: ${res.filename}`);
  } catch (e) {
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  } finally {
    state.downloading = false;
    btn.disabled = false;
    btn.textContent = "Download";
  }
}

function setupDownloadProgressListener() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;
  listen("download-progress", (ev) => {
    if (!state.downloading) return;
    const p = ev.payload || {};
    const btn = $("#btn-download-video");
    if (p.stage === "merging") {
      btn.textContent = "Merging...";
      setStatus("MERGING", "Merging high-bitrate video and audio into MP4...", "loading", null);
    } else if (p.stage === "downloading" && p.percent) {
      btn.textContent = p.percent;
      const details = [p.percent, p.speed, p.eta ? `ETA ${p.eta}` : ""]
        .filter((x) => x && x !== "Unknown" && x !== "N/A")
        .join(" · ");
      setStatus("DOWNLOADING", `Downloading (${details})`, "loading", null);
    }
  }).catch(() => {});
}

/* ---------- Events ---------- */
function bindEvents() {
  const titlebar = $("#titlebar");
  titlebar.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    if (e.detail >= 2) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const onMove = (ev) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4) {
        cleanup();
        invoke("window_start_drag").catch(() => {});
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  });
  titlebar.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    invoke("window_toggle_maximize").catch(() => {});
  });
  $("#btn-win-min").addEventListener("click", () => invoke("window_minimize").catch(() => {}));
  $("#btn-win-max").addEventListener("click", () => invoke("window_toggle_maximize").catch(() => {}));
  $("#btn-win-close").addEventListener("click", () => invoke("window_close").catch(() => {}));

  $$(".am-tab").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));

  const sInput = $("#search-input");
  sInput.addEventListener("input", () => {
    $("#btn-search-clear").classList.toggle("hidden", !sInput.value.trim());
  });
  sInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });
  $("#btn-search").addEventListener("click", () => runSearch());
  $("#btn-search-clear").addEventListener("click", () => {
    sInput.value = "";
    $("#btn-search-clear").classList.add("hidden");
    sInput.focus();
  });

  $("#btn-signin-browse").addEventListener("click", () => startYoutubeSignIn("recommended"));
  $("#btn-yt-signin").addEventListener("click", () => startYoutubeSignIn("recommended"));
  $("#btn-yt-signout").addEventListener("click", async () => {
    try {
      await invoke("sign_out_youtube");
      state.signedIn = false;
      updateAuthUI();
      toast("Signed out of YouTube.");
    } catch (e) {
      toast(e.message, true);
    }
  });

  $("#btn-src-youtube")?.addEventListener("click", () => setBrowsePlatform("youtube", false));
  $("#btn-src-twitch")?.addEventListener("click", () => setBrowsePlatform("twitch", true));

  $$(".am-chip").forEach((chip) => {
    if (chip.dataset.feed) {
      chip.addEventListener("click", () => openPersonalFeed(chip.dataset.feed));
    } else if (chip.dataset.query) {
      chip.addEventListener("click", () => runSearch(chip.dataset.query));
    } else if (chip.dataset.twCat !== undefined) {
      chip.addEventListener("click", () => browseTwitch("", chip.dataset.twCat));
    }
  });

  $("#btn-ch-tab-videos").addEventListener("click", () => {
    const cv = state.currentChannelView;
    if (!cv) return;
    const isTw = cv.platform === "twitch" || isTwitchInputUrl(cv.url);
    browseChannel(cv.url, cv.name, isTw ? "vods" : "videos");
  });
  $("#btn-ch-tab-streams").addEventListener("click", () => {
    const cv = state.currentChannelView;
    if (!cv) return;
    const isTw = cv.platform === "twitch" || isTwitchInputUrl(cv.url);
    browseChannel(cv.url, cv.name, isTw ? "clips" : "streams");
  });
  $("#btn-ch-tab-clips")?.addEventListener("click", () => {
    const cv = state.currentChannelView;
    if (cv) browseChannel(cv.url, cv.name, "top_clips");
  });
  const chkAutoplay = $("#chk-autoplay");
  if (chkAutoplay) {
    chkAutoplay.checked = Boolean(state.autoplayNext);
    chkAutoplay.addEventListener("change", () => {
      state.autoplayNext = Boolean(chkAutoplay.checked);
      localStorage.setItem("amoria_autoplay", state.autoplayNext ? "1" : "0");
      if (!state.autoplayNext) cancelAutoplayCountdown();
    });
  }
  $("#btn-side-tab-upnext")?.addEventListener("click", () => setSidePanelState(true, "upnext"));
  $("#btn-side-tab-chat")?.addEventListener("click", () => setSidePanelState(true, "chat"));
  $("#btn-side-close")?.addEventListener("click", () => setSidePanelState(false));
  $("#btn-toggle-upnext")?.addEventListener("click", () => {
    if (state.sidePanel.open && state.sidePanel.tab === "upnext") {
      setSidePanelState(false);
    } else {
      setSidePanelState(true, "upnext");
    }
  });
  $("#btn-toggle-chat")?.addEventListener("click", () => {
    if (state.sidePanel.open && state.sidePanel.tab === "chat") {
      setSidePanelState(false);
    } else {
      setSidePanelState(true, "chat");
    }
  });
  $("#ctrl-next")?.addEventListener("click", () => playNextRecommendation());
  $("#btn-upnext-playnow")?.addEventListener("click", () => playNextRecommendation());
  $("#btn-upnext-cancel")?.addEventListener("click", () => cancelAutoplayCountdown());
  $("#btn-ch-bar-save").addEventListener("click", async () => {
    const cv = state.currentChannelView;
    if (!cv) return;
    try {
      const res = await invoke("toggle_channel", { name: cv.name, url: cv.url });
      state.channels = res.channels || [];
      renderChannels();
      updateChannelBarUI();
      updateSaveChannelBtn();
      toast(res.saved ? `Saved ${cv.name}` : `Removed ${cv.name}`);
    } catch (e) {
      toast(e.message, true);
    }
  });

  // Player controls & auto-hide on inactivity
  const stage = $("#player-stage");
  const controlsBar = $("#player-controls");

  const onStagePointerMove = (e) => {
    const dx = Math.abs(e.clientX - state.lastMouseX);
    const dy = Math.abs(e.clientY - state.lastMouseY);
    if (state.lastMouseX >= 0 && dx <= 2 && dy <= 2) return;
    state.lastMouseX = e.clientX;
    state.lastMouseY = e.clientY;
    showPlayerControls(true, 2200);
  };
  stage.addEventListener("mousemove", onStagePointerMove);
  stage.addEventListener("pointermove", onStagePointerMove);
  stage.addEventListener("mousedown", () => showPlayerControls(true, 2200));
  stage.addEventListener("touchstart", () => showPlayerControls(true, 2200), { passive: true });
  stage.addEventListener("mouseleave", () => {
    state.controlsHover = false;
    if (!isStageFullscreen() && !videoEl.paused && !state.seeking) {
      scheduleControlsAutoHide(350);
    }
  });

  if (controlsBar) {
    controlsBar.addEventListener("mouseenter", () => {
      state.controlsHover = true;
      showPlayerControls(isStageFullscreen(), 2200);
    });
    controlsBar.addEventListener("mouseleave", () => {
      state.controlsHover = false;
      scheduleControlsAutoHide(2200);
    });
  }

  const onFullscreenChange = () => {
    const inFs = isStageFullscreen();
    $("#ctrl-fs").title = inFs ? "Exit Fullscreen (F)" : "Fullscreen (F)";
    state.lastMouseX = -1;
    state.lastMouseY = -1;
    if (inFs) {
      // Auto-hide controls & cursor shortly after entering fullscreen even if cursor sits on the bar
      showPlayerControls(true, 1800);
    } else {
      showPlayerControls(true, 2200);
    }
  };
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange);

  $("#ctrl-play").addEventListener("click", togglePlayPause);
  videoEl.addEventListener("click", () => {
    if (state.clickToggleTimer) clearTimeout(state.clickToggleTimer);
    state.clickToggleTimer = setTimeout(() => {
      state.clickToggleTimer = null;
      togglePlayPause();
    }, 200);
  });
  videoEl.addEventListener("dblclick", () => {
    if (state.clickToggleTimer) {
      clearTimeout(state.clickToggleTimer);
      state.clickToggleTimer = null;
    }
    $("#ctrl-fs").click();
  });

  const seek = $("#ctrl-seek");
  seek.addEventListener("input", () => {
    if (!Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
    state.seeking = true;
    showPlayerControls(false);
    const preview = (Number(seek.value) / 1000) * videoEl.duration;
    $("#ctrl-time").textContent = `${formatDuration(preview) || "0:00"} / ${formatDuration(videoEl.duration) || "0:00"}`;
  });
  seek.addEventListener("change", () => {
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      const t = (Number(seek.value) / 1000) * videoEl.duration;
      videoEl.currentTime = t;
      if (audioEl.getAttribute("src")) audioEl.currentTime = t;
    }
    state.seeking = false;
    seek.blur();
    scheduleControlsAutoHide(2200);
  });

  applyAudioOutputState();
  $("#ctrl-vol").addEventListener("input", (e) => {
    state.volume = Math.max(0, Math.min(1, Number(e.target.value)));
    if (state.volume > 0 && state.muted) state.muted = false;
    localStorage.setItem("amoria_vol", String(state.volume));
    localStorage.setItem("amoria_muted", state.muted ? "1" : "0");
    applyAudioOutputState();
    showPlayerControls(true, 2200);
  });
  $("#ctrl-mute").addEventListener("click", () => {
    state.muted = !state.muted;
    localStorage.setItem("amoria_muted", state.muted ? "1" : "0");
    applyAudioOutputState();
    showPlayerControls(true, 2200);
  });
  $("#ctrl-speed").addEventListener("change", (e) => {
    const rate = Number(e.target.value);
    videoEl.playbackRate = rate;
    if (audioEl.getAttribute("src")) audioEl.playbackRate = rate;
    e.target.blur();
    scheduleControlsAutoHide(2200);
  });
  $("#ctrl-fs").addEventListener("click", () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    } else {
      (stage.requestFullscreen || stage.webkitRequestFullscreen)?.call(stage)?.catch?.(() => {});
    }
  });

  // Keyboard shortcuts when watching in built-in player
  document.addEventListener("keydown", (e) => {
    const watchActive = $("#view-watch")?.classList.contains("active") && !$("#watch-active")?.classList.contains("hidden");
    if (!watchActive || !hasActiveVideo()) return;
    const tag = (e.target?.tagName || "").toUpperCase();
    const isRange = tag === "INPUT" && e.target.type === "range";
    if (tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !isRange)) return;

    if (e.code === "Space" || e.key === "k" || e.key === "K") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      $("#ctrl-fs").click();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      $("#ctrl-mute").click();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (!Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 5 : -5;
      const next = Math.max(0, Math.min(videoEl.duration, (videoEl.currentTime || 0) + delta));
      videoEl.currentTime = next;
      if (audioEl.getAttribute("src")) audioEl.currentTime = next;
      showPlayerControls(true, 1800);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      state.volume = Math.max(0, Math.min(1, Math.round((state.volume + (e.key === "ArrowUp" ? 0.05 : -0.05)) * 100) / 100));
      if (state.volume > 0 && state.muted) state.muted = false;
      localStorage.setItem("amoria_vol", String(state.volume));
      localStorage.setItem("amoria_muted", state.muted ? "1" : "0");
      applyAudioOutputState();
      showPlayerControls(true, 1800);
    }
  });

  // Stream switcher
  $("#stream-video-select").addEventListener("change", (e) => {
    const v = state.currentVideo;
    if (!v) return;
    const found = (v.video_streams || []).find((s) => s.format_id === e.target.value);
    if (!found) return;
    if (found.is_hls && !canPlayHlsInApp()) {
      if (state.engines.mpv_available) {
        state.selectedVideoStream = found;
        launchMpv(null, found, v.selected_mpv_audio || state.selectedAudioStream);
        return;
      }
      toast("HLS streams require mpv (not installed). Pick a direct stream.", true);
      if (state.selectedVideoStream) e.target.value = state.selectedVideoStream.format_id;
      return;
    }
    state.selectedVideoStream = found;
    state.fallbackTried.delete(found.format_id);
    const curTime = v.is_live ? 0 : (videoEl.currentTime || 0);
    loadStreamsIntoPlayer(state.selectedVideoStream, state.selectedAudioStream, curTime);
    setStatus(
      v.is_live ? "LIVE" : "PLAYING",
      v.title,
      "live",
      [found.label, found.has_audio ? "" : state.selectedAudioStream?.label].filter(Boolean).join(" + ")
    );
  });

  $("#stream-audio-select").addEventListener("change", (e) => {
    const v = state.currentVideo;
    if (!v) return;
    const found = (v.audio_streams || []).find((s) => s.format_id === e.target.value);
    if (!found) return;
    if (found.is_hls) {
      if (state.engines.mpv_available) {
        state.selectedAudioStream = found;
        launchMpv(null, v.selected_mpv_video || state.selectedVideoStream, found);
        return;
      }
      toast("HLS audio requires mpv (not installed). Pick a direct audio track.", true);
      if (state.selectedAudioStream) e.target.value = state.selectedAudioStream.format_id;
      return;
    }
    state.selectedAudioStream = found;
    const curTime = videoEl.currentTime || 0;
    loadStreamsIntoPlayer(state.selectedVideoStream, state.selectedAudioStream, curTime);
    setStatus(
      "PLAYING",
      v.title,
      "live",
      [state.selectedVideoStream?.label, found.label].filter(Boolean).join(" + ")
    );
  });

  $("#btn-anime-mode").addEventListener("click", async () => {
    state.config.anime_mode = !state.config.anime_mode;
    updateAnimeModeUI();
    await persistSettings(false);
    const msg = state.config.anime_mode
      ? "Anime Mode ON (Live line-art sharpening + color boost)"
      : "Anime Mode OFF (Original video)";
    toast(msg);
    if (window.__AMORIA_OSD__) {
      window.__AMORIA_OSD__(state.config.anime_mode ? "Anime Mode: ON" : "Anime Mode: OFF");
    }
  });
  $("#btn-open-mpv").addEventListener("click", () => launchMpv());
  $("#btn-overlay-mpv").addEventListener("click", () => launchMpv());
  $("#btn-overlay-retry").addEventListener("click", () => {
    if (state.currentVideo?.url) openVideo(state.currentVideo.url);
  });
  $("#btn-browse-channel").addEventListener("click", () => {
    if (state.currentVideo) {
      browseChannel(state.currentVideo.channel_url, state.currentVideo.channel);
    }
  });
  $("#btn-download-video").addEventListener("click", () => downloadCurrentVideo());
  $("#btn-open-dl-folder").addEventListener("click", async () => {
    try {
      await invoke("open_download_folder");
    } catch (e) {
      toast(e.message, true);
    }
  });
  $("#btn-browse-dl-dir").addEventListener("click", async () => {
    try {
      const res = await invoke("browse_download_dir");
      if (res.path) {
        $("#set-download-dir").value = res.path;
        state.config.download_dir = res.path;
        toast("Download folder updated.");
      }
    } catch (e) {
      toast(e.message, true);
    }
  });
  $("#btn-open-dl-dir-settings").addEventListener("click", async () => {
    try {
      await invoke("open_download_folder");
    } catch (e) {
      toast(e.message, true);
    }
  });
  $("#btn-save-channel").addEventListener("click", async () => {
    const v = state.currentVideo;
    if (!v || !v.channel_url) return;
    try {
      const res = await invoke("toggle_channel", { name: v.channel, url: v.channel_url });
      state.channels = res.channels || [];
      renderChannels();
      updateSaveChannelBtn();
      toast(res.saved ? `Saved ${v.channel}` : `Removed ${v.channel}`);
      if (res.saved && isTwitchInputUrl(v.channel_url)) {
        refreshTwitchLiveStatus(true);
      }
    } catch (e) {
      toast(e.message, true);
    }
  });

  $("#btn-refresh-channels")?.addEventListener("click", () => refreshTwitchLiveStatus(true));

  $("#btn-clear-history").addEventListener("click", async () => {
    try {
      const res = await invoke("clear_history");
      state.history = res.history || [];
      renderHistory();
      toast("Watch history cleared.");
    } catch (e) {
      toast(e.message, true);
    }
  });

  async function persistSettings(showToast = true) {
    try {
      state.config.cookies_browser = $("#set-cookies-select").value;
      state.config.cookies_file = $("#set-cookies-file").value.trim();
      state.config.auto_mpv_long = $("#set-auto-mpv-long").checked;
      state.config.anime_mode = $("#set-anime-mode").checked;
      await invoke("save_settings", { payload: state.config });
      updateAnimeModeUI();
      if (showToast) toast("Settings saved.");
    } catch (e) {
      toast(e.message, true);
    }
  }

  // Settings controls (auto-save immediately)
  $$("#set-player-group .am-opt").forEach((b) => {
    b.addEventListener("click", () => {
      state.config.player_mode = b.dataset.player;
      setActiveGroup("#set-player-group", "player", state.config.player_mode);
      persistSettings(false);
    });
  });
  $$("#set-codec-group .am-opt").forEach((b) => {
    b.addEventListener("click", () => {
      state.config.codec_pref = b.dataset.codec;
      setActiveGroup("#set-codec-group", "codec", state.config.codec_pref);
      persistSettings(false);
    });
  });
  $$("#set-height-group .am-opt").forEach((b) => {
    b.addEventListener("click", () => {
      state.config.max_height = Number(b.dataset.height);
      setActiveGroup("#set-height-group", "height", state.config.max_height);
      persistSettings(false);
    });
  });
  $("#set-auto-mpv-long").addEventListener("change", () => persistSettings(false));
  $("#set-anime-mode").addEventListener("change", () => persistSettings(false));
  $("#set-cookies-select").addEventListener("change", async () => {
    await persistSettings(false);
    if ($("#set-cookies-select").value !== "none") {
      openPersonalFeed("recommended");
    }
  });
  $("#btn-browse-cookies").addEventListener("click", async () => {
    try {
      const res = await invoke("browse_cookies_file");
      if (res.path) {
        $("#set-cookies-file").value = res.path;
        state.config.cookies_file = res.path;
        toast("cookies.txt loaded.");
        openPersonalFeed("recommended");
      }
    } catch (e) {
      toast(e.message, true);
    }
  });
  $("#btn-clear-cookies").addEventListener("click", async () => {
    $("#set-cookies-file").value = "";
    state.config.cookies_file = "";
    await persistSettings(true);
  });
  $("#btn-save-settings").addEventListener("click", () => persistSettings(true));

  $("#btn-update-ytdlp").addEventListener("click", async () => {
    const btn = $("#btn-update-ytdlp");
    btn.disabled = true;
    btn.textContent = "Updating...";
    try {
      const res = await invoke("update_ytdlp");
      if (res.version) {
        state.engines.ytdlp_version = res.version;
        $("#diag-ytdlp").textContent = res.version;
      }
      toast(res.message || "yt-dlp updated.");
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Update yt-dlp";
    }
  });
}

bindEvents();
setupDownloadProgressListener();
loadState();
