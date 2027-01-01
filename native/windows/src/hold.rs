//! Holds one command, and everything it starts, in a job object.
//!
//! The folder is the whole conversation with Tade, as it is with `keeper.ts`:
//!
//! - `pid`: made first, and only by whoever makes it: a second holder of the same folder ends
//!   without starting anything. It stays open so that nobody else may write to it, and that is how
//!   Tade asks whether this is still here. Windows hands out a number again soon after it is free,
//!   so the number alone would one day be somebody else's process.
//! - `out`: what the command prints.
//! - `stop`: made by Tade to end it. Read before the command starts too, so a stop that comes
//!   while this is still starting is not lost.
//! - `exit.json`: how it ended, put there whole by a rename.
//!
//! Windows has no polite request that every program hears, so there is none: a stop ends the job.
//! A process cannot leave the job by letting go of its parent or asking to (`BREAKAWAY` is not
//! allowed), and the job ends with its last handle, which is here: if this is killed, so is
//! everything in it.
//!
//! A command that ends by itself may leave something running, a server it put in the background.
//! That runs on, as it does on a Mac, and this stays to hold it.

use std::ffi::{OsStr, OsString, c_void};
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::mem::{size_of, size_of_val, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::thread::sleep;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Console::{
    GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Threading::*;

use crate::{job_name, wide};

/// How long a job told to end is waited for before its end is written down anyway. Under the five
/// seconds Tade waits for that (`STOP_MS` in `calls.ts`).
const ENDING: Duration = Duration::from_secs(3);
/// How late a stop may be seen where Windows would not say that the folder changed.
const LOOK: Duration = Duration::from_secs(1);

/// How a command ended, as `KeptExit` has it.
#[derive(Default)]
struct Ended {
    code: Option<u32>,
    timed_out: bool,
    stopped: bool,
    error: Option<String>,
}

pub fn hold(
    folder: &Path,
    deadline: &OsStr,
    cwd: &OsStr,
    program: &OsStr,
    words: &[OsString],
) -> i32 {
    let here = match claim(folder) {
        Ok(here) => here,
        Err(err) if err.kind() == ErrorKind::AlreadyExists => return 3,
        Err(err) => {
            eprintln!("{}: {err}", folder.display());
            return 1;
        }
    };
    let Ok(until) = deadline_of(deadline) else {
        return record(folder, &failed("its deadline is not a time".into()));
    };
    // Before the first look for `stop`, so none falls between the look and the wait.
    let changed = Changed::of(folder);
    if asked(folder) {
        return record(
            folder,
            &Ended {
                stopped: true,
                ..Default::default()
            },
        );
    }
    let name = job_name(folder, std::process::id());
    let (job, process) = match make_job(Some(&name)).and_then(|job| {
        // Not `append`: that leaves out the right to write data, and Git Bash's runtime asks for it
        // when it starts. Without it bash takes its output for read-only, and every `echo` fails
        // with no word of why. Both streams are this one open file, so each write follows the last.
        let out = OpenOptions::new()
            .write(true)
            .create(true)
            .open(folder.join("out"))?;
        let none = File::open("NUL")?;
        let out_to = out.as_raw_handle();
        let process = start(
            &job,
            [none.as_raw_handle(), out_to, out_to],
            Some(cwd),
            program,
            words,
        )?;
        Ok((job, process))
    }) {
        Ok(both) => both,
        Err(err) => {
            let (what, at) = (program.to_string_lossy(), cwd.to_string_lossy());
            return record(
                folder,
                &failed(format!("{what} could not be started in {at}: {err}")),
            );
        }
    };

    let mut end = Ended::default();
    loop {
        if let Some(code) = exited(&process) {
            end.code = Some(code);
            break;
        }
        if asked(folder) {
            end.stopped = true;
            break;
        }
        let left = until.map(|at| at.saturating_duration_since(Instant::now()));
        if left == Some(Duration::ZERO) {
            end.timed_out = true;
            break;
        }
        changed.wait(&process, left.unwrap_or(LOOK).min(LOOK));
    }

    let ending = end.stopped || end.timed_out;
    if ending {
        let left = end_all(&job);
        if left > 0 {
            end.error = Some(format!(
                "it was told to end, and {left} of its processes had not after {} s",
                ENDING.as_secs()
            ));
        }
    }
    // Both keep the folder from being removed, and Tade removes it once it has read the end.
    drop(changed);
    let code = record(folder, &end);
    drop(here);
    while active(&job) > 0 {
        if ending || asked(folder) {
            end_all(&job);
        }
        sleep(LOOK);
    }
    code
}

/// Run a program Tade waits for, with this program's own input and output. Ending this one ends
/// the job, which is all there is to a stop. What is left running when the program ends by itself
/// is let go of, as it is on a Mac.
pub fn run(program: &OsStr, words: &[OsString]) -> i32 {
    let io = unsafe {
        [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE].map(|one| GetStdHandle(one))
    };
    let started = make_job(None).and_then(|job| {
        let process = start(&job, io, None, program, words)?;
        Ok((job, process))
    });
    let (job, process) = match started {
        Ok(both) => both,
        Err(err) => {
            eprintln!("{} could not be started: {err}", program.to_string_lossy());
            return 126;
        }
    };
    unsafe {
        // The program's now: whoever reads them hears when it is done with them.
        for handle in distinct(io) {
            CloseHandle(handle);
        }
        WaitForSingleObject(process.as_raw_handle(), INFINITE);
    }
    let code = exited(&process).unwrap_or(1);
    if limit(&job, 0).is_err() {
        return 1;
    }
    code as i32
}

/// Each handle there is, once: Windows refuses a list that names one twice.
fn distinct(io: [HANDLE; 3]) -> Vec<HANDLE> {
    let mut out: Vec<HANDLE> = Vec::new();
    for one in io {
        if !one.is_null() && one != INVALID_HANDLE_VALUE && !out.contains(&one) {
            out.push(one);
        }
    }
    out
}

fn failed(error: String) -> Ended {
    Ended {
        error: Some(error),
        ..Default::default()
    }
}

/// Make the folder's `pid`, or fail where it has one. Others may read or remove it while this
/// is open, and not write to it.
fn claim(folder: &Path) -> io::Result<File> {
    let mut here = OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
        .open(folder.join("pid"))?;
    write!(here, "{}", std::process::id())?;
    Ok(here)
}

/// A clock time in milliseconds as the moment it is, or none for `-`.
fn deadline_of(said: &OsStr) -> Result<Option<Instant>, ()> {
    if said == "-" {
        return Ok(None);
    }
    let at: f64 = said.to_str().and_then(|text| text.parse().ok()).ok_or(())?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ())?
        .as_millis() as f64;
    let left = Duration::try_from_secs_f64(((at - now) / 1000.0).max(0.0)).map_err(|_| ())?;
    Ok(Instant::now().checked_add(left))
}

fn asked(folder: &Path) -> bool {
    folder.join("stop").exists()
}

fn ok(answer: i32) -> io::Result<()> {
    if answer == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// A job that ends with its last handle and that nothing in it may leave.
fn make_job(name: Option<&[u16]>) -> io::Result<OwnedHandle> {
    unsafe {
        SetLastError(0);
        let job = CreateJobObjectW(null(), name.map_or(null(), <[u16]>::as_ptr));
        if job.is_null() {
            return Err(io::Error::last_os_error());
        }
        let was_there = GetLastError() == ERROR_ALREADY_EXISTS;
        let job = OwnedHandle::from_raw_handle(job);
        // Somebody else's: ending it would end what this did not start.
        if was_there {
            return Err(io::Error::other("there is a job of its name already"));
        }
        limit(&job, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)?;
        Ok(job)
    }
}

fn limit(job: &OwnedHandle, flags: u32) -> io::Result<()> {
    unsafe {
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        limits.BasicLimitInformation.LimitFlags = flags;
        ok(SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        ))
    }
}

/// Start the command already in the job: there is no moment at which it is outside.
fn start(
    job: &OwnedHandle,
    io: [HANDLE; 3],
    cwd: Option<&OsStr>,
    program: &OsStr,
    words: &[OsString],
) -> io::Result<OwnedHandle> {
    let path = Path::new(program);
    let ending = path.extension().map(|one| one.to_ascii_lowercase());
    // A bare name would be looked for in the project's own folder first, and a batch file is
    // read by `cmd.exe`, which takes its arguments apart by rules of its own.
    if !path.is_absolute() || !ending.is_some_and(|one| one == "exe" || one == "com") {
        return Err(io::Error::other("it is not the whole path of a program"));
    }
    let inherited = distinct(io);
    let jobs = [job.as_raw_handle()];
    let mut line = command_line(program, words);
    let (program, cwd) = (wide(program), cwd.map(wide));
    unsafe {
        for &handle in &inherited {
            ok(SetHandleInformation(
                handle,
                HANDLE_FLAG_INHERIT,
                HANDLE_FLAG_INHERIT,
            ))?;
        }
        // Node starts this deaf to Ctrl+C, which the command would inherit and never hear its own.
        SetConsoleCtrlHandler(None, 0);

        let mut size = 0;
        InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut size);
        let mut room = vec![0usize; size.div_ceil(size_of::<usize>())];
        let list: LPPROC_THREAD_ATTRIBUTE_LIST = room.as_mut_ptr().cast();
        ok(InitializeProcThreadAttributeList(list, 2, 0, &mut size))?;
        let set = |which: u32, handles: &[HANDLE]| {
            ok(UpdateProcThreadAttribute(
                list,
                0,
                which as usize,
                handles.as_ptr().cast::<c_void>(),
                size_of_val(handles),
                null_mut(),
                null(),
            ))
        };
        let mut process: PROCESS_INFORMATION = zeroed();
        let started = set(PROC_THREAD_ATTRIBUTE_JOB_LIST, &jobs)
            // These and no other handle of this program's: never the job's own.
            .and_then(|()| match inherited.is_empty() {
                true => Ok(()),
                false => set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &inherited),
            })
            .and_then(|()| {
                let mut with: STARTUPINFOEXW = zeroed();
                with.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
                with.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
                with.StartupInfo.hStdInput = io[0];
                with.StartupInfo.hStdOutput = io[1];
                with.StartupInfo.hStdError = io[2];
                with.lpAttributeList = list;
                ok(CreateProcessW(
                    program.as_ptr(),
                    line.as_mut_ptr(),
                    null(),
                    null(),
                    1,
                    // A console of its own with no window: what it starts would open one otherwise.
                    EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW,
                    null(),
                    cwd.as_ref().map_or(null(), |at| at.as_ptr()),
                    &raw const with.StartupInfo,
                    &mut process,
                ))
            });
        DeleteProcThreadAttributeList(list);
        started?;
        CloseHandle(process.hThread);
        Ok(OwnedHandle::from_raw_handle(process.hProcess))
    }
}

/// A program and its arguments as the one line Windows hands over, quoted as Node quotes them.
fn command_line(program: &OsStr, words: &[OsString]) -> Vec<u16> {
    const QUOTE: u16 = b'"' as u16;
    const SLASH: u16 = b'\\' as u16;
    let mut line = Vec::new();
    for word in std::iter::once(program).chain(words.iter().map(OsString::as_os_str)) {
        if !line.is_empty() {
            line.push(b' ' as u16);
        }
        let word: Vec<u16> = word.encode_wide().collect();
        let plain = |one: &u16| ![b' ' as u16, b'\t' as u16, b'\n' as u16, QUOTE].contains(one);
        if !word.is_empty() && word.iter().all(plain) {
            line.extend(word);
            continue;
        }
        line.push(QUOTE);
        let mut slashes = 0;
        for one in word {
            // Backslashes are only themselves until a quote follows: then each is written twice.
            if one == QUOTE {
                line.extend(std::iter::repeat_n(SLASH, slashes + 1));
            }
            slashes = if one == SLASH { slashes + 1 } else { 0 };
            line.push(one);
        }
        line.extend(std::iter::repeat_n(SLASH, slashes));
        line.push(QUOTE);
    }
    line.push(0);
    line
}

fn exited(process: &OwnedHandle) -> Option<u32> {
    unsafe {
        if WaitForSingleObject(process.as_raw_handle(), 0) != WAIT_OBJECT_0 {
            return None;
        }
        let mut code = 0;
        GetExitCodeProcess(process.as_raw_handle(), &mut code);
        Some(code)
    }
}

/// How many processes are in the job.
fn active(job: &OwnedHandle) -> u32 {
    unsafe {
        let mut held: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = zeroed();
        QueryInformationJobObject(
            job.as_raw_handle(),
            JobObjectBasicAccountingInformation,
            (&raw mut held).cast(),
            size_of_val(&held) as u32,
            null_mut(),
        );
        held.ActiveProcesses
    }
}

/// End everything in the job, and say how many had not gone in time. Asked again until nothing is
/// left, in case one was being started as the rest were ended.
fn end_all(job: &OwnedHandle) -> u32 {
    let until = Instant::now() + ENDING;
    loop {
        unsafe { TerminateJobObject(job.as_raw_handle(), 1) };
        let left = active(job);
        if left == 0 || Instant::now() > until {
            return left;
        }
        sleep(Duration::from_millis(20));
    }
}

/// Wakes the wait when a file comes or goes in the folder, where Windows will say so.
struct Changed(HANDLE);

impl Changed {
    fn of(folder: &Path) -> Self {
        let at = wide(folder);
        Self(unsafe { FindFirstChangeNotificationW(at.as_ptr(), 0, FILE_NOTIFY_CHANGE_FILE_NAME) })
    }

    fn says(&self) -> bool {
        self.0 != INVALID_HANDLE_VALUE
    }

    fn wait(&self, process: &OwnedHandle, most: Duration) {
        let handles = [process.as_raw_handle(), self.0];
        let count = if self.says() { 2 } else { 1 };
        // Rounded up: a wait of none until a deadline just ahead would spin.
        let most = most.as_millis() as u32 + 1;
        unsafe {
            match WaitForMultipleObjects(count, handles.as_ptr(), 0, most) {
                WAIT_FAILED => sleep(Duration::from_millis(100)),
                woke if woke == WAIT_OBJECT_0 + 1 && FindNextChangeNotification(self.0) == 0 => {
                    sleep(Duration::from_millis(100));
                }
                _ => {}
            }
        }
    }
}

impl Drop for Changed {
    fn drop(&mut self) {
        if self.says() {
            unsafe { FindCloseChangeNotification(self.0) };
        }
    }
}

/// Write `exit.json`, whole. Tried again for a moment: a virus scanner may hold a file just made.
fn record(folder: &Path, end: &Ended) -> i32 {
    let code = end.code.map_or("null".into(), |code| code.to_string());
    let killed = end.stopped || end.timed_out;
    let signal = if killed { "\"SIGKILL\"" } else { "null" };
    let error = end
        .error
        .as_ref()
        .map_or(String::new(), |text| format!(",\"error\":{}", json(text)));
    let text = format!(
        "{{\"code\":{code},\"signal\":{signal},\"timedOut\":{},\"stopped\":{}{error}}}",
        end.timed_out, end.stopped
    );
    let tmp = folder.join(format!(".exit-{}", std::process::id()));
    for _ in 0..20 {
        let put = fs::write(&tmp, &text).and_then(|()| fs::rename(&tmp, folder.join("exit.json")));
        if put.is_ok() {
            return 0;
        }
        sleep(Duration::from_millis(50));
    }
    1
}

fn json(text: &str) -> String {
    let mut out = String::from("\"");
    for one in text.chars() {
        match one {
            '"' | '\\' => out.extend(['\\', one]),
            one if one < ' ' => out.push_str(&format!("\\u{:04x}", one as u32)),
            one => out.push(one),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::ffi::OsStringExt;

    fn line(words: &[&str]) -> String {
        let rest: Vec<OsString> = words[1..].iter().map(OsString::from).collect();
        let line = command_line(OsStr::new(words[0]), &rest);
        OsString::from_wide(&line[..line.len() - 1])
            .into_string()
            .unwrap()
    }

    #[test]
    fn quotes_what_needs_it() {
        assert_eq!(line(&["a", "b", r"c:\d\"]), r"a b c:\d\");
        assert_eq!(line(&["a b", "", r"c d\"]), r#""a b" "" "c d\\""#);
        assert_eq!(line(&["a", r#"b"c"#, r#"d\"e"#]), r#"a "b\"c" "d\\\"e""#);
    }

    #[test]
    fn writes_text_as_json() {
        assert_eq!(json("a\"b\\c\n"), r#""a\"b\\c\u000a""#);
    }

    #[test]
    fn reads_a_deadline() {
        assert_eq!(deadline_of(OsStr::new("-")), Ok(None));
        assert!(deadline_of(OsStr::new("0")).unwrap().unwrap() <= Instant::now());
        assert_eq!(deadline_of(OsStr::new("soon")), Err(()));
    }
}
