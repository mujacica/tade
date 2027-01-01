//! Looks at processes and ports. Nothing here changes anything.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fmt::Write;
use std::fs;
use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::null_mut;
use std::slice;
use std::time::{SystemTime, UNIX_EPOCH};

use windows_sys::Wdk::System::Threading::*;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::NetworkManagement::IpHelper::*;
use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
use windows_sys::Win32::System::Diagnostics::Debug::ReadProcessMemory;
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::ProcessStatus::*;
use windows_sys::Win32::System::SystemServices::JOB_OBJECT_QUERY;
use windows_sys::Win32::System::Threading::*;

use crate::job_name;

/// From Windows' first moment, 1601, to 1970's, in its steps of 100 ns.
const TO_1970: u64 = 116_444_736_000_000_000;

fn owned(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() || handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

fn opened(pid: u32, rights: PROCESS_ACCESS_RIGHTS) -> Option<OwnedHandle> {
    owned(unsafe { OpenProcess(rights, 0, pid) }).ok()
}

/// One line of it: what it prints is read a line at a time.
fn flat(text: &str) -> String {
    text.replace(|one: char| one.is_control(), " ")
}

struct Seen {
    pid: u32,
    parent: u32,
    /// When it started, or none for one that may not be asked.
    began: Option<u64>,
    cpu: f64,
    memory: usize,
    command: String,
}

pub fn processes() -> io::Result<String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| (since.as_nanos() / 100) as u64 + TO_1970);
    let mut all = Vec::new();
    unsafe {
        let list = owned(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0))?;
        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(list.as_raw_handle(), &mut entry);
        if more == 0 {
            return Err(io::Error::last_os_error());
        }
        while more != 0 {
            // 0 is no process: it is what the machine does when it does nothing.
            if entry.th32ProcessID != 0 {
                all.push(seen(&entry, now));
            }
            more = Process32NextW(list.as_raw_handle(), &mut entry);
        }
    }
    let began: HashMap<u32, Option<u64>> = all.iter().map(|one| (one.pid, one.began)).collect();
    let mut out = String::new();
    for one in &all {
        // Windows never changes a parent's number when the parent ends, and gives the number to
        // somebody else. A parent that started after its child is not its parent.
        let parent = match began.get(&one.parent) {
            Some(Some(parent)) if one.began.is_some_and(|child| *parent > child) => 0,
            Some(_) => one.parent,
            None => 0,
        };
        let _ = writeln!(
            out,
            "{} {parent} {} {:.1} {}",
            one.pid,
            one.memory / 1024,
            one.cpu,
            one.command
        );
    }
    Ok(out)
}

fn seen(entry: &PROCESSENTRY32W, now: u64) -> Seen {
    let end = entry.szExeFile.iter().position(|one| *one == 0);
    let name = &entry.szExeFile[..end.unwrap_or(entry.szExeFile.len())];
    let mut one = Seen {
        pid: entry.th32ProcessID,
        parent: entry.th32ParentProcessID,
        began: None,
        cpu: 0.0,
        memory: 0,
        command: flat(&String::from_utf16_lossy(name)),
    };
    // Another person's, or Windows' own: its name is all there is.
    let Some(process) = opened(one.pid, PROCESS_QUERY_LIMITED_INFORMATION) else {
        return one;
    };
    unsafe {
        let mut times: [FILETIME; 4] = zeroed();
        let [began, ended, kernel, user] = &mut times;
        if GetProcessTimes(process.as_raw_handle(), began, ended, kernel, user) != 0 {
            let ticks =
                |at: &FILETIME| (u64::from(at.dwHighDateTime) << 32) | u64::from(at.dwLowDateTime);
            one.began = Some(ticks(began));
            let lived = now.saturating_sub(ticks(began)).max(1);
            one.cpu = (ticks(kernel) + ticks(user)) as f64 * 100.0 / lived as f64;
        }
    }
    one.memory = memory(&process).map_or(0, |of| of.WorkingSetSize);
    if let Some(line) = command(&process).filter(|line| !line.trim().is_empty()) {
        one.command = flat(line.trim());
    }
    one
}

fn memory(process: &OwnedHandle) -> Option<PROCESS_MEMORY_COUNTERS_EX> {
    unsafe {
        let mut of: PROCESS_MEMORY_COUNTERS_EX = zeroed();
        let size = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let asked = K32GetProcessMemoryInfo(process.as_raw_handle(), (&raw mut of).cast(), size);
        (asked != 0).then_some(of)
    }
}

/// The line a process was started with.
fn command(process: &OwnedHandle) -> Option<String> {
    // Room for the longest there can be: 32,767 characters and the header.
    let mut room = vec![0u64; 8_256];
    let mut used = 0;
    unsafe {
        let status = NtQueryInformationProcess(
            process.as_raw_handle(),
            ProcessCommandLineInformation,
            room.as_mut_ptr().cast(),
            (room.len() * 8) as u32,
            &mut used,
        );
        if status < 0 {
            return None;
        }
        let text = &*room.as_ptr().cast::<UNICODE_STRING>();
        if text.Buffer.is_null() {
            return None;
        }
        let line = slice::from_raw_parts(text.Buffer, usize::from(text.Length) / 2);
        Some(String::from_utf16_lossy(line))
    }
}

/// Each process in a held command's job, with the memory that is its alone.
pub fn members(folder: &Path) -> io::Result<String> {
    let pid = fs::read_to_string(folder.join("pid"))?;
    let holder = pid.trim().parse().map_err(io::Error::other)?;
    let name = job_name(folder, holder);
    let job = owned(unsafe { OpenJobObjectW(JOB_OBJECT_QUERY, 0, name.as_ptr()) })?;
    let mut room = vec![0usize; 256];
    let pids = loop {
        unsafe {
            let asked = QueryInformationJobObject(
                job.as_raw_handle(),
                JobObjectBasicProcessIdList,
                room.as_mut_ptr().cast(),
                (room.len() * size_of::<usize>()) as u32,
                null_mut(),
            );
            if asked != 0 {
                // Two counts of four bytes, then the numbers, each as wide as a pointer.
                let list = &*room.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>();
                break &room[1..][..list.NumberOfProcessIdsInList as usize];
            }
            let err = io::Error::last_os_error();
            if err.raw_os_error() != Some(ERROR_MORE_DATA as i32) || room.len() > 1 << 20 {
                return Err(err);
            }
        }
        room = vec![0; room.len() * 4];
    };
    let mut out = String::new();
    for pid in pids {
        let process = opened(*pid as u32, PROCESS_QUERY_LIMITED_INFORMATION);
        let bytes = process
            .and_then(|one| memory(&one))
            .map_or(0, |of| of.PrivateUsage);
        let _ = writeln!(out, "{pid} {bytes}");
    }
    Ok(out)
}

pub fn ports() -> io::Result<String> {
    let mut out = String::new();
    let mut say = |pid: u32, port: u32| {
        // The port is its first two bytes, the larger first.
        let port = u16::from_be(port as u16);
        let _ = write!(out, "p{pid}\nn*:{port}\n");
    };
    let four = table(AF_INET)?;
    for row in unsafe { rows::<MIB_TCPROW_OWNER_PID>(&four) } {
        say(row.dwOwningPid, row.dwLocalPort);
    }
    let six = table(AF_INET6)?;
    for row in unsafe { rows::<MIB_TCP6ROW_OWNER_PID>(&six) } {
        say(row.dwOwningPid, row.dwLocalPort);
    }
    Ok(out)
}

/// Windows' table of who listens: a count, then that many rows.
fn table(family: u16) -> io::Result<Vec<u32>> {
    let mut room: Vec<u32> = vec![0; 1024];
    loop {
        let mut size = (room.len() * 4) as u32;
        let status = unsafe {
            GetExtendedTcpTable(
                room.as_mut_ptr().cast(),
                &mut size,
                0,
                u32::from(family),
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            )
        };
        match status {
            0 => return Ok(room),
            // More may open before it is asked again, so with room to spare.
            ERROR_INSUFFICIENT_BUFFER => room = vec![0; size as usize / 4 + 1024],
            _ => return Err(io::Error::from_raw_os_error(status as i32)),
        }
    }
}

/// # Safety
/// `Row` is the row of the table in `room`, which is made of `u32`s and bytes alone.
unsafe fn rows<Row>(room: &[u32]) -> &[Row] {
    let most = (room.len() - 1) * 4 / size_of::<Row>();
    unsafe { slice::from_raw_parts(room[1..].as_ptr().cast(), (room[0] as usize).min(most)) }
}

/// Where each process is. One that has gone or may not be asked is left out, as `lsof` does.
pub fn folders(pids: &[OsString]) -> String {
    let mut out = String::new();
    for pid in pids {
        let pid = pid.to_str().and_then(|text| text.parse().ok());
        if let Some((pid, at)) = pid.and_then(|pid| Some((pid, folder_of(pid)?))) {
            let _ = write!(out, "p{pid}\nn{}\n", flat(&at));
        }
    }
    out
}

/// A process's working folder, which Windows tells nobody: it is read from where the process
/// itself keeps it. The layout is the one every 64-bit Windows has had, x64 and ARM64 alike.
fn folder_of(pid: u32) -> Option<String> {
    #[repr(C)]
    struct Basic {
        status: usize,
        /// The process's own block, which everything else is found from.
        block: usize,
        rest: [usize; 4],
    }
    const PARAMETERS: usize = 0x20;
    const FOLDER: usize = 0x38;
    let process = opened(pid, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ)?;
    unsafe {
        let mut basic: Basic = zeroed();
        let status = NtQueryInformationProcess(
            process.as_raw_handle(),
            ProcessBasicInformation,
            (&raw mut basic).cast(),
            size_of::<Basic>() as u32,
            null_mut(),
        );
        if status < 0 || basic.block == 0 {
            return None;
        }
        let parameters = read::<usize>(&process, basic.block + PARAMETERS, 1)?[0];
        // A length in bytes, then where the text is.
        let [length, text] = read::<usize>(&process, parameters + FOLDER, 2)?[..] else {
            return None;
        };
        let text = read::<u16>(&process, text, (length & 0xffff) / 2)?;
        let at = String::from_utf16_lossy(&text);
        // `C:\work\` is `C:\work`, and `C:\` is itself.
        let bare = at.trim_end_matches('\\');
        Some(if bare.ends_with(':') { at } else { bare.into() })
    }
}

/// # Safety
/// Any bytes at all must be a `T`.
unsafe fn read<T: Copy + Default>(
    process: &OwnedHandle,
    at: usize,
    count: usize,
) -> Option<Vec<T>> {
    let mut out = vec![T::default(); count];
    let asked = unsafe {
        ReadProcessMemory(
            process.as_raw_handle(),
            at as *const _,
            out.as_mut_ptr().cast(),
            count * size_of::<T>(),
            null_mut(),
        )
    };
    (asked != 0).then_some(out)
}
