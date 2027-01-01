//! What Tade needs of Windows that Node cannot ask it for.
//!
//!   tade-windows hold <call folder> <deadline in ms, or -> <cwd> <program> [args…]
//!   tade-windows run <program> [args…]   a program Tade waits for, with this one's input and output
//!   tade-windows members <call folder>    each process a held command is: `pid bytes`
//!   tade-windows ps                       every process: `pid ppid rss-in-KB cpu command line`
//!   tade-windows ports                    who listens on TCP: `p<pid>`, then `n*:<port>`
//!   tade-windows cwd <pid>…               where each is: `p<pid>`, then `n<folder>`
//!
//! `hold` is `keeper.ts` for Windows (`packages/harnesses/durable/src`). It and `run` are all that
//! ends anything, and each ends the one job it made itself: the command it started and what that
//! started. No part of this takes a process to end: not by number, not by name.
//!
//! GitHub builds it (`.github/workflows/windows.yml`), into `bin/`, where Tade looks for it
//! (`packages/core/src/windows-helper.ts`). On a Windows with Rust: `cargo build --release`.
//!
//! The rest only look, in the words `ps` and `lsof` use, so the same readers read both.

mod hold;
mod look;

use std::env;
use std::ffi::{OsStr, OsString};
use std::io::{self, Write};
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::process::exit;

#[cfg(not(target_pointer_width = "64"))]
compile_error!("`cwd` reads another process by its 64-bit layout");

/// Text as Windows takes it.
fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain(Some(0)).collect()
}

/// The job that the holder `pid` keeps a folder's command in. Only `members` opens one by name.
fn job_name(folder: &Path, pid: u32) -> Vec<u16> {
    let mut name = OsString::from(format!("Local\\tade-{pid}-"));
    name.push(folder.file_name().unwrap_or_default());
    wide(name)
}

fn main() {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    let (asked, rest) = match args.split_first() {
        Some((first, rest)) => (first.to_str().unwrap_or(""), rest),
        None => ("", &[][..]),
    };
    let said = match (asked, rest) {
        ("hold", [folder, deadline, cwd, program, words @ ..]) => {
            exit(hold::hold(Path::new(folder), deadline, cwd, program, words))
        }
        ("run", [program, words @ ..]) => exit(hold::run(program, words)),
        ("members", [folder]) => look::members(Path::new(folder)),
        ("ps", []) => look::processes(),
        ("ports", []) => look::ports(),
        ("cwd", pids) if !pids.is_empty() => Ok(look::folders(pids)),
        _ => {
            eprintln!("usage: tade-windows hold|run|members|ps|ports|cwd …");
            exit(2)
        }
    };
    if let Err(err) = said.and_then(|text| io::stdout().write_all(text.as_bytes())) {
        eprintln!("{err}");
        exit(1)
    }
}
