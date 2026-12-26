// SPDX-License-Identifier: Apache-2.0
use lumasync::{
    wire::{parse, Scope},
    Result,
};
use serde_json::Value;
use std::{
    io::{Read, Write},
    time::{Duration, Instant},
};

#[cfg(target_os = "macos")]
fn open(port: &str) -> Result<std::fs::File> {
    use std::{
        fs::OpenOptions,
        os::unix::{fs::OpenOptionsExt, io::AsRawFd},
    };
    let name = port.strip_prefix("/dev/cu.").ok_or("Expected /dev/cu.*")?;
    if name.is_empty()
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
    {
        return Err("Invalid port".into());
    }
    let f = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK | libc::O_NOFOLLOW)
        .open(port)
        .map_err(|e| e.to_string())?;
    let fd = f.as_raw_fd();
    // SAFETY: fd belongs to the open File. tcgetattr initializes the full
    // termios before use and every fallible call is checked.
    unsafe {
        let mut t = std::mem::MaybeUninit::<libc::termios>::uninit();
        if libc::ioctl(fd, libc::TIOCEXCL as libc::c_ulong) < 0
            || libc::tcgetattr(fd, t.as_mut_ptr()) < 0
        {
            return Err("Port busy or unavailable".into());
        }
        let mut t = t.assume_init();
        libc::cfmakeraw(&mut t);
        t.c_cflag = libc::CS8 | libc::CLOCAL | libc::CREAD;
        t.c_cc[libc::VMIN] = 0;
        t.c_cc[libc::VTIME] = 15;
        if libc::cfsetspeed(&mut t, libc::B115200) < 0
            || libc::tcsetattr(fd, libc::TCSANOW, &t) < 0
            || libc::fcntl(fd, libc::F_SETFL, 0) < 0
        {
            return Err("Cannot configure 115200 8N1".into());
        }
    }
    Ok(f)
}

#[cfg(windows)]
fn open(port: &str) -> Result<std::fs::File> {
    use std::{
        fs::OpenOptions,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    };
    use windows_sys::Win32::Devices::Communication::*;
    let port = port.to_ascii_uppercase();
    let n = port.strip_prefix("COM").ok_or("Expected COM port")?;
    if n.is_empty() || n.starts_with('0') || !n.bytes().all(|c| c.is_ascii_digit()) {
        return Err("Invalid COM port".into());
    }
    let f = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(format!(r"\\.\{port}"))
        .map_err(|e| e.to_string())?;
    // SAFETY: handle remains owned by f, and DCB and timeouts contain only
    // integer fields with the documented byte size and binary-mode flag.
    unsafe {
        let dcb = DCB {
            DCBlength: std::mem::size_of::<DCB>() as _,
            BaudRate: 115200,
            _bitfield: 1,
            ByteSize: 8,
            Parity: NOPARITY,
            StopBits: ONESTOPBIT,
            ..Default::default()
        };
        let t = COMMTIMEOUTS {
            ReadIntervalTimeout: 100,
            ReadTotalTimeoutConstant: 1500,
            WriteTotalTimeoutConstant: 1500,
            ..Default::default()
        };
        if SetCommState(f.as_raw_handle(), &dcb) == 0 || SetCommTimeouts(f.as_raw_handle(), &t) == 0
        {
            return Err("Cannot configure 115200 8N1".into());
        }
    }
    Ok(f)
}
#[cfg(not(any(target_os = "macos", windows)))]
fn open(_: &str) -> Result<std::fs::File> {
    Err("Serial is supported on macOS and Windows".into())
}

pub fn exchange(port: &str, scope: Scope, frame: &str) -> Result<Value> {
    let frame = parse(frame)?;
    let (cmd, _) = scope.host(&frame)?;
    let mut f = open(port)?;
    f.write_all(&frame).map_err(|e| e.to_string())?;
    let start = Instant::now();
    let mut bytes = [0u8; 20];
    while start.elapsed() < Duration::from_secs(4) {
        f.read_exact(&mut bytes[..2])
            .map_err(|_| "No reply, request may have reached the controller")?;
        if bytes[0] != 240 {
            return Err("Invalid response sync".into());
        }
        let n = if bytes[1] >= 184 {
            f.read_exact(&mut bytes[2..3])
                .map_err(|_| "Missing frame length")?;
            let n = usize::from(bytes[2]) + 4;
            if n > bytes.len() {
                return Err("Oversized response".into());
            }
            f.read_exact(&mut bytes[3..n])
                .map_err(|_| "Truncated response")?;
            n
        } else {
            2
        };
        let packet = scope.decode(&bytes[..n])?;
        if bytes[1] == cmd || (cmd == 182 && bytes[1] == 185) {
            return Ok(packet.cli(&bytes[..n]));
        }
    }
    Err("Timed out awaiting device response".into())
}
