<div align="center">

<img src="assets/banner.svg" alt="Amoria Banner" width="100%" />

<br />

[![Latest Release](https://img.shields.io/github/v/release/Xyrai/amoria?style=for-the-badge&color=f0890d&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Xyrai/amoria/total?style=for-the-badge&color=3175a3&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)
[![Built with Rust](https://img.shields.io/badge/Rust-Tauri_v2-78ad0c?style=for-the-badge&logo=rust&logoColor=white&labelColor=1b1f27)](https://tauri.app)
[![Platforms](https://img.shields.io/badge/Platform-Windows_%7C_macOS-464e5e?style=for-the-badge&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)

**Dark-themed native desktop YouTube client built for maximum bitrate playback.**

[Download Latest Release](https://github.com/Xyrai/amoria/releases/latest) · [Quality Comparison](#bitrate-comparison) · [Build from Source](#build-from-source)

</div>

---

<div align="center">
  <img src="assets/preview.png" alt="Amoria Desktop App Preview" width="860" />
</div>

---

## Bitrate Comparison

YouTube's default web player aggressively compresses streams, often serving 1080p at just **1 to 3 Mbps**. Amoria automatically selects the highest-bitrate unthrottled stream available (up to **4x higher bitrate** on 1080p anime trailers and **18 to 50+ Mbps** on 4K uploads), paired with the original audio track instead of AI auto-dubs.

Example captured from the exact same frame (`00:00:44`) of the **Kagurabachi Official Trailer** (`h3oz5l1aq2I`):

| Metric | Standard YouTube 1080p (`399`) | Amoria Max-Bitrate (`270` HLS) |
| :--- | :--- | :--- |
| **Resolution** | `1920 x 1080` | `1920 x 1080` |
| **Video Bitrate** | **1.18 Mbps** | **4.71 Mbps** (**4x bitrate**) |
| **Detail Preservation** | Fine painted water strokes smear flat | Crisp blade grain and watercolor brush texture |

<div align="center">
  <img src="assets/comparison.png" alt="Kagurabachi Official Trailer: Standard 1080p (1.18 Mbps) vs Amoria Max-Bitrate (4.71 Mbps)" width="860" />
</div>

*(On 4K uploads, Amoria automatically pulls unthrottled 2160p VP9/AV1 HLS streams at 18 to 50+ Mbps, starting in ~2 seconds via GPU-accelerated `mpv`.)*

---

## Features

| | Feature | Details |
| :---: | :--- | :--- |
| **⚡** | **Auto Max-Bitrate Engine** | Picks the highest resolution and bitrate stream (`4K`/`1440p`/`1080p` `AV1`, `VP9`, or `H.264`) plus highest-bitrate audio automatically. |
| **🚀** | **Unthrottled HLS + `mpv` GPU** | Uses chunked HLS streams with GPU-accelerated `mpv` and high-quality scaling for instant startup on 4K videos, long VODs, and live streams. |
| **🎧** | **Original Audio Priority** | Automatically selects the creator's original audio track instead of YouTube's AI auto-dubbed tracks. |
| **📺** | **Built-in Player + Stream Switcher** | Watch directly inside Amoria with seek, volume, speed, fullscreen, and a live codec/bitrate dropdown, or jump into `mpv` at the exact timestamp. |
| **🔍** | **Search, Channels & Feeds** | Search videos, click any channel name or type `@handle` to browse recent uploads and live VODs, save favorite channels, and keep local watch history. |
| **🌙** | **Dark Native Chrome** | Frameless dark-themed desktop window built with Rust and Tauri v2 for fast startup and low memory usage on Windows and macOS. |

## Quick Start

1. Install [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and [`mpv`](https://mpv.io) (recommended for GPU-accelerated 4K/HDR playback).
2. Download the latest executable from the [Releases](https://github.com/Xyrai/amoria/releases/latest) page.
3. Search for a video, click any channel, or paste a YouTube URL to watch at maximum bitrate.

## Build from Source

Requires [Rust](https://rustup.rs) (`cargo`), `yt-dlp`, and optionally `mpv`.

```bash
git clone https://github.com/Xyrai/amoria.git
cd amoria
cargo build --release
```

Output binary:
- **Windows:** `target/release/amoria.exe`
- **macOS:** `target/release/amoria`

<details>
<summary><b>Project Structure</b></summary>

```text
amoria/
├── .github/workflows/release.yml   # Automated Windows & macOS release builds
├── assets/                         # README banner, app preview, and bitrate comparison
├── capabilities/default.json       # Tauri v2 window permissions
├── icons/                          # Windows (.ico), macOS (.icns), and PNG icons
├── src/main.rs                     # Rust backend (yt-dlp, mpv launcher, stream selector)
├── ui/                             # Dark-themed HTML, CSS, and vanilla JS frontend
├── build.rs
├── Cargo.toml
└── tauri.conf.json
```

</details>
