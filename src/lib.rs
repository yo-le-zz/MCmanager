//! MCManager core library.
//!
//! Split out of what used to be a single `main.rs` so the same server
//! management logic (process supervision, downloads, addon handling,
//! backups, crash diagnostics...) can be driven by two different front
//! ends: the `mcmanager` binary (the web UI + REST API most people use)
//! and `mcmanager-server` (a CLI-only binary with no web server at all,
//! meant for running on a remote Ubuntu box with no browser access - see
//! `src/bin/server.rs`).
//!
//! Both binaries share the exact same `AppState`/`ServerEntry` model and
//! the same on-disk format, so a server created from one is fully visible
//! and manageable from the other (just not *at the same time* - see
//! `state::acquire_instance_lock`).

pub mod ai;
pub mod alerts;
pub mod bedrock;
pub mod bedrock_dl;
pub mod bedrock_packs;
pub mod ai_agent;
pub mod ai_fetch;
pub mod ai_stream;
pub mod ai_tools;
pub mod java;
pub mod resume;
pub mod templates;
pub mod tls;
pub mod totp;
pub mod uiconfig;
pub mod curseforge;
pub mod transfer;
pub mod api;
pub mod audit;
pub mod auth;
pub mod backup;
pub mod cli;
pub mod debug;
pub mod discord;
pub mod discord_bridge;
pub mod downloader;
pub mod error;
pub mod files;
pub mod history;
pub mod hub;
pub mod migrate;
pub mod models;
pub mod network;
pub mod perm;
pub mod modrinth;
pub mod ntfy;
pub mod playit;
pub mod presets;
pub mod process;
pub mod remote;
pub mod secrets;
pub mod servericon;
pub mod service;
pub mod sleeper;
pub mod state;
pub mod stats;
pub mod updater;
pub mod web;
pub mod ws;
