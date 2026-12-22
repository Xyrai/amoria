const state = {
  config: {
    player_mode: "builtin",
    codec_pref: "auto",
    max_height: 0,
    cookies_browser: "none",
    cookies_file: "",
    auto_mpv_long: true,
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
  history: [],
  currentVideo: null,
  selectedVideoStream: null,
  selectedAudioStream: null,
  currentChannelView: null,
  seeking: false,
  slowBufferTimer: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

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

function formatViews(n) {
  const v = Number(n) || 0;
  if (!v) return "";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M views`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K views`;
  return `${v} views`;
}

function switchView(name) {
  $$(".am-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".am-pane").forEach((p) => p.classList.toggle("active", p.id === `view-${name}`));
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
  updateModeHint();
}

/* ---------- Built-in Synced High-Bitrate Player ---------- */
const videoEl = $("#video-el");
const audioEl = $("#audio-el");

function stopBuiltInPlayer() {
  videoEl.pause();
  audioEl.pause();
  videoEl.removeAttribute("src");
  audioEl.removeAttribute("src");
  videoEl.load();
  audioEl.load();
}

function showBufferingOverlay(msg = "Buffering high-bitrate stream...") {
  const overlay = $("#player-loading");
  $("#player-loading-msg").textContent = msg;
  overlay.classList.remove("hidden");
  if (state.slowBufferTimer) clearTimeout(state.slowBufferTimer);
  if (state.engines.mpv_available) {
    state.slowBufferTimer = setTimeout(() => {
      $("#btn-overlay-mpv").classList.remove("hidden");
    }, 2200);
  }
}

function hideBufferingOverlay() {
  if (state.slowBufferTimer) {
    clearTimeout(state.slowBufferTimer);
    state.slowBufferTimer = null;
  }
  $("#player-loading").classList.add("hidden");
  $("#btn-overlay-mpv").classList.add("hidden");
}

function loadStreamsIntoPlayer(vStream, aStream, resumeTime = 0) {
  showBufferingOverlay("Loading high-bitrate stream...");
  $("#btn-overlay-mpv").classList.add("hidden");

  videoEl.pause();
  audioEl.pause();

  const needsSeparateAudio = !vStream.has_audio && aStream && aStream.url;
  videoEl.preload = "metadata";
  videoEl.src = vStream.url;
  videoEl.muted = false;
  if (needsSeparateAudio) {
    audioEl.preload = "metadata";
    audioEl.src = aStream.url;
    audioEl.volume = Number($("#ctrl-vol").value);
    audioEl.playbackRate = Number($("#ctrl-speed").value);
    audioEl.load();
  } else {
    audioEl.removeAttribute("src");
    audioEl.load();
  }

  videoEl.playbackRate = Number($("#ctrl-speed").value);
  videoEl.volume = needsSeparateAudio ? 0 : Number($("#ctrl-vol").value);
  videoEl.load();

  let started = false;
  const startPlayback = async () => {
    if (started) return;
    started = true;
    if (resumeTime > 0.5) {
      videoEl.currentTime = resumeTime;
      if (needsSeparateAudio) audioEl.currentTime = resumeTime;
    }
    try {
      await videoEl.play();
      if (needsSeparateAudio) {
        audioEl.currentTime = videoEl.currentTime;
        await audioEl.play();
      }
      $("#ctrl-play").textContent = "❚❚";
    } catch {
      $("#ctrl-play").textContent = "▶";
    } finally {
      hideBufferingOverlay();
    }
  };

  videoEl.oncanplay = startPlayback;
  videoEl.onwaiting = () => {
    showBufferingOverlay("Buffering high-bitrate stream...");
    if (audioEl.src) audioEl.pause();
  };
  videoEl.onseeking = () => {
    showBufferingOverlay("Seeking stream...");
    if (audioEl.src) audioEl.pause();
  };
  videoEl.onseeked = () => {
    if (audioEl.src) {
      audioEl.currentTime = videoEl.currentTime;
      if (!videoEl.paused) audioEl.play().catch(() => {});
    }
  };
  videoEl.onplaying = () => {
    hideBufferingOverlay();
    if (audioEl.src) {
      if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
        audioEl.currentTime = videoEl.currentTime;
      }
      audioEl.play().catch(() => {});
    }
  };
  videoEl.ontimeupdate = () => {
    if (!state.seeking && videoEl.duration) {
      $("#ctrl-seek").value = String(Math.round((videoEl.currentTime / videoEl.duration) * 1000));
    }
    $("#ctrl-time").textContent = `${formatDuration(videoEl.currentTime) || "0:00"} / ${formatDuration(videoEl.duration) || "0:00"}`;
    if (audioEl.src && !videoEl.paused && Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.35) {
      audioEl.currentTime = videoEl.currentTime;
    }
  };
  videoEl.onended = () => {
    if (audioEl.src) audioEl.pause();
    $("#ctrl-play").textContent = "▶";
  };
}

function togglePlayPause() {
  if (!videoEl.src) return;
  if (videoEl.paused) {
    videoEl.play().catch(() => {});
    if (audioEl.src) {
      audioEl.currentTime = videoEl.currentTime;
      audioEl.play().catch(() => {});
    }
    $("#ctrl-play").textContent = "❚❚";
  } else {
    videoEl.pause();
    if (audioEl.src) audioEl.pause();
    $("#ctrl-play").textContent = "▶";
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
  $("#btn-ch-tab-videos").classList.toggle("active", cv.tab !== "streams");
  $("#btn-ch-tab-streams").classList.toggle("active", cv.tab === "streams");
  const saved = (state.channels || []).some((c) => c.url === cv.url);
  $("#btn-ch-bar-save").textContent = saved ? "Saved ✓" : "Save Channel";
}

function renderResults(items, heading = "RESULTS", channelContext = null) {
  state.currentChannelView = channelContext;
  updateChannelBarUI();
  $("#results-title").textContent = heading;
  $("#results-count").textContent = `${items.length} videos`;
  const grid = $("#results-grid");
  grid.innerHTML = "";

  if (!items.length) {
    grid.innerHTML = `<div class="am-empty">No videos found. Try another search query.</div>`;
    return;
  }

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "vid-card";
    const dur = formatDuration(item.duration);
    const hasCh = Boolean(item.channel_url);
    card.innerHTML = `
      <div class="vid-thumb-wrap">
        <img src="${item.thumbnail || ""}" alt="" loading="lazy" />
        ${dur ? `<span class="vid-dur">${dur}</span>` : ""}
      </div>
      <div class="vid-body">
        <div class="vid-title" title="${(item.title || "").replace(/"/g, "&quot;")}">${item.title || "Untitled"}</div>
        <div class="vid-meta">
          <span class="vid-ch ${hasCh ? "clickable" : ""}" title="${hasCh ? "Click to open channel uploads" : ""}">${item.channel || "YouTube"}</span>
          <span>${formatViews(item.view_count)}</span>
        </div>
      </div>
    `;
    const chEl = card.querySelector(".vid-ch");
    if (hasCh && chEl) {
      chEl.addEventListener("click", (e) => {
        e.stopPropagation();
        browseChannel(item.channel_url, item.channel, "videos");
      });
    }
    card.addEventListener("click", () => openVideo(item.url));
    grid.appendChild(card);
  }
}

function renderChannels() {
  const list = $("#channels-list");
  const badge = $("#channels-count");
  const items = state.channels || [];

  badge.textContent = String(items.length);
  badge.classList.toggle("hidden", items.length === 0);

  if (!items.length) {
    list.innerHTML = `<div class="am-empty">No saved channels yet. Open any video and click Save Channel.</div>`;
    return;
  }
  list.innerHTML = "";
  for (const ch of items) {
    const row = document.createElement("div");
    row.className = "list-row";
    row.innerHTML = `
      <div class="list-info">
        <h4>${ch.name}</h4>
        <div class="list-sub">${ch.url}</div>
      </div>
      <button class="am-btn blue sm btn-open-ch">Browse Uploads</button>
      <button class="am-btn silver sm btn-rm-ch">Remove</button>
    `;
    row.querySelector(".btn-open-ch").addEventListener("click", () => browseChannel(ch.url, ch.name));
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
      <img class="list-thumb" src="${item.thumbnail || ""}" alt="" />
      <div class="list-info">
        <h4>${item.title}</h4>
        <div class="list-sub">
          ${item.channel}
          ${item.stream_label ? `<span class="list-badge">${item.stream_label}</span>` : ""}
        </div>
      </div>
      <button class="am-btn orange sm btn-replay">Watch</button>
    `;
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
    $("#set-auto-mpv-long").checked = state.config.auto_mpv_long !== false;

    updateAnimeModeUI();
    updateAuthUI();
    renderChannels();
    renderHistory();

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

async function runSearch(queryText) {
  const q = (queryText ?? $("#search-input").value).trim();
  if (!q) return;
  $("#search-input").value = q;
  $("#btn-search-clear").classList.remove("hidden");

  if (/^https?:\/\/(www\.|m\.)?(youtube\.com\/watch|youtu\.be\/|youtube\.com\/shorts\/)/i.test(q)) {
    openVideo(q);
    return;
  }

  if (q.startsWith("@") || /^https?:\/\/(www\.|m\.)?youtube\.com\/(@|channel\/|c\/|user\/)/i.test(q)) {
    browseChannel(q, q, "videos");
    return;
  }

  switchView("browse");
  $("#btn-search").disabled = true;
  $("#btn-search").textContent = "Searching...";
  setStatus("SEARCHING", `Searching YouTube for "${q}"...`, "loading");

  try {
    const res = await invoke("search_youtube", { query: q, limit: 16 });
    renderResults(res.items || [], `SEARCH: ${q.toUpperCase()}`, null);
    setStatus("READY", `Found ${(res.items || []).length} videos for "${q}"`, "");
  } catch (e) {
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  } finally {
    $("#btn-search").disabled = false;
    $("#btn-search").textContent = "Search";
  }
}

async function openPersonalFeed(feedName, silentOnStart = false) {
  const hasFile = Boolean(state.config.cookies_file && state.config.cookies_file.trim());
  const hasBrowser = Boolean(state.config.cookies_browser && state.config.cookies_browser !== "none");
  if (!state.signedIn && !hasFile && !hasBrowser) {
    startYoutubeSignIn(feedName);
    return;
  }
  switchView("browse");
  setStatus("LOADING", `Loading your ${feedName} feed from YouTube...`, "loading");
  $("#results-title").textContent = `LOADING ${feedName.toUpperCase()}...`;
  $("#results-grid").innerHTML = `<div class="am-empty">Fetching your personalized YouTube ${feedName} feed...</div>`;
  try {
    const res = await invoke("load_feed", {
      feed: feedName,
      cookiesBrowser: state.config.cookies_browser,
      cookiesFile: state.config.cookies_file,
      limit: 20,
    });
    renderResults(res.items || [], `MY FEED: ${res.label || feedName.toUpperCase()}`, null);
    setStatus("READY", `Loaded ${(res.items || []).length} videos from ${res.label || feedName}`, "");
  } catch (e) {
    setStatus("ERROR", e.message, "error");
    $("#results-title").textContent = "FEED ERROR";
    $("#results-grid").innerHTML = `<div class="am-empty" style="color:#ff9aa2;max-width:560px;margin:0 auto;line-height:1.6;">${e.message}</div>`;
    if (!silentOnStart) toast(e.message, true);
  }
}

async function browseChannel(channelUrl, name = "CHANNEL", tab = "videos") {
  if (!channelUrl) {
    toast("Channel URL unavailable.", true);
    return;
  }
  switchView("browse");
  setStatus("LOADING", `Loading recent ${tab} from ${name}...`, "loading");
  try {
    const res = await invoke("load_channel", { channelUrl, tab });
    const chName = res.channel || name;
    const chUrl = res.channel_url || channelUrl;
    renderResults(
      res.items || [],
      `CHANNEL: ${chName.toUpperCase()}`,
      { name: chName, url: chUrl, tab: res.tab || tab }
    );
    setStatus("READY", `Loaded ${(res.items || []).length} ${tab} from ${chName}`, "");
  } catch (e) {
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
  }
}

async function openVideo(url) {
  setStatus("RESOLVING", "Extracting highest-bitrate video and audio streams...", "loading", "");
  try {
    const res = await invoke("resolve_video", {
      url,
      codecPref: state.config.codec_pref,
      maxHeight: state.config.max_height,
      cookiesBrowser: state.config.cookies_browser,
    });
    const v = res.video;
    state.currentVideo = v;
    state.selectedVideoStream = v.selected_video;
    state.selectedAudioStream = v.selected_audio;

    $("#watch-empty").classList.add("hidden");
    $("#watch-active").classList.remove("hidden");
    $("#watch-title").textContent = v.title;
    $("#watch-views").textContent = formatViews(v.view_count);
    $("#watch-channel-name").textContent = v.channel;
    updateSaveChannelBtn();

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
    for (const s of v.audio_streams || []) {
      const opt = document.createElement("option");
      opt.value = s.format_id;
      opt.textContent = s.label;
      aSel.appendChild(opt);
    }
    if (v.selected_audio) aSel.value = v.selected_audio.format_id;

    const streamSummary = [
      v.selected_video?.label,
      v.selected_audio?.label,
    ]
      .filter(Boolean)
      .join(" + ");

    const isLongOrLive = Boolean(v.is_live) || Number(v.duration || 0) >= 1800;
    const isHlsOnly = Boolean(v.selected_video?.is_hls);
    const shouldUseMpv =
      state.engines.mpv_available &&
      (state.config.player_mode === "mpv" ||
        state.config.anime_mode ||
        isHlsOnly ||
        (state.config.auto_mpv_long !== false && isLongOrLive));

    switchView("watch");

    if (shouldUseMpv) {
      // Use fast unthrottled HLS streams for mpv when available
      const mpvV = v.selected_mpv_video || v.selected_video;
      const mpvA = v.selected_mpv_audio || v.selected_audio;
      state.selectedVideoStream = mpvV;
      state.selectedAudioStream = mpvA;
      if (mpvV) vSel.value = mpvV.format_id;
      if (mpvA) aSel.value = mpvA.format_id;
      const mpvSummary = [mpvV?.label, mpvA?.label].filter(Boolean).join(" + ");

      stopBuiltInPlayer();
      hideBufferingOverlay();
      await launchMpv(0, mpvV, mpvA);
      const reason = isLongOrLive ? "Fast-start in mpv" : "Playing in mpv";
      setStatus("MPV LIVE", `${reason}: ${v.title}`, "live", mpvSummary);
    } else {
      loadStreamsIntoPlayer(state.selectedVideoStream, state.selectedAudioStream, 0);
      setStatus("PLAYING", v.title, "live", streamSummary);
    }

    const st = await invoke("get_state");
    state.history = st.history || [];
    renderHistory();
  } catch (e) {
    setStatus("ERROR", e.message, "error");
    toast(e.message, true);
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
    videoEl.pause();
    audioEl.pause();
    hideBufferingOverlay();
    $("#ctrl-play").textContent = "▶";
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
  $("#titlebar").addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    invoke("window_start_drag").catch(() => {});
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

  $$(".am-chip").forEach((chip) => {
    if (chip.dataset.feed) {
      chip.addEventListener("click", () => openPersonalFeed(chip.dataset.feed));
    } else if (chip.dataset.query) {
      chip.addEventListener("click", () => runSearch(chip.dataset.query));
    }
  });

  $("#btn-ch-tab-videos").addEventListener("click", () => {
    const cv = state.currentChannelView;
    if (cv) browseChannel(cv.url, cv.name, "videos");
  });
  $("#btn-ch-tab-streams").addEventListener("click", () => {
    const cv = state.currentChannelView;
    if (cv) browseChannel(cv.url, cv.name, "streams");
  });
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

  // Player controls
  $("#ctrl-play").addEventListener("click", togglePlayPause);
  videoEl.addEventListener("click", togglePlayPause);
  videoEl.addEventListener("dblclick", () => $("#ctrl-fs").click());

  const seek = $("#ctrl-seek");
  seek.addEventListener("input", () => {
    state.seeking = true;
  });
  seek.addEventListener("change", () => {
    if (videoEl.duration) {
      const t = (Number(seek.value) / 1000) * videoEl.duration;
      videoEl.currentTime = t;
      if (audioEl.src) audioEl.currentTime = t;
    }
    state.seeking = false;
  });

  $("#ctrl-vol").addEventListener("input", (e) => {
    const vol = Number(e.target.value);
    if (audioEl.src) {
      audioEl.volume = vol;
    } else {
      videoEl.volume = vol;
    }
  });
  $("#ctrl-mute").addEventListener("click", () => {
    const target = audioEl.src ? audioEl : videoEl;
    target.muted = !target.muted;
    $("#ctrl-mute").textContent = target.muted ? "🔇" : "🔊";
  });
  $("#ctrl-speed").addEventListener("change", (e) => {
    const rate = Number(e.target.value);
    videoEl.playbackRate = rate;
    if (audioEl.src) audioEl.playbackRate = rate;
  });
  $("#ctrl-fs").addEventListener("click", () => {
    const stage = $("#player-stage");
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stage.requestFullscreen().catch(() => {});
    }
  });

  // Stream switcher
  $("#stream-video-select").addEventListener("change", (e) => {
    const v = state.currentVideo;
    if (!v) return;
    const found = (v.video_streams || []).find((s) => s.format_id === e.target.value);
    if (!found) return;
    state.selectedVideoStream = found;
    if (found.is_hls && state.engines.mpv_available) {
      launchMpv(null, found, v.selected_mpv_audio || state.selectedAudioStream);
      return;
    }
    const curTime = videoEl.currentTime || 0;
    loadStreamsIntoPlayer(state.selectedVideoStream, state.selectedAudioStream, curTime);
    setStatus(
      "PLAYING",
      v.title,
      "live",
      [found.label, state.selectedAudioStream?.label].filter(Boolean).join(" + ")
    );
  });

  $("#stream-audio-select").addEventListener("change", (e) => {
    const v = state.currentVideo;
    if (!v) return;
    const found = (v.audio_streams || []).find((s) => s.format_id === e.target.value);
    if (!found) return;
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
    toast(state.config.anime_mode ? "Anime Mode ON (mpv + Anime4K GPU shaders)" : "Anime Mode OFF");
  });
  $("#btn-open-mpv").addEventListener("click", () => launchMpv());
  $("#btn-overlay-mpv").addEventListener("click", () => launchMpv());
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
    } catch (e) {
      toast(e.message, true);
    }
  });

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
