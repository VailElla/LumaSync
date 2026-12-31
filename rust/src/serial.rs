// SPDX-License-Identifier: Apache-2.0
use lumasync::{
    wire::{parse, Framer, Incoming, Scope},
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
    read_response(&mut f, scope, cmd)
}

fn read_response(reader: &mut impl Read, scope: Scope, cmd: u8) -> Result<Value> {
    let start = Instant::now();
    let mut bytes = [0u8; 128];
    let mut buffered = 0;
    let mut framer = Framer::default();
    while start.elapsed() < Duration::from_secs(4) {
        let n = match reader.read(&mut bytes[buffered..]) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err("Cannot read controller response".into()),
        };
        let end = buffered + n;
        let (frames, tail) = framer.incoming(scope, &bytes[..end]);
        for frame in frames {
            if let Incoming::Reply(packet, data) = frame {
                if packet.answers(cmd) {
                    return Ok(packet.cli(data));
                }
            }
        }
        buffered = tail.len();
        bytes.copy_within(end - buffered..end, 0);
    }
    Err("No reply, request may have reached the controller".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumasync::wire::hex;

    #[test]
    fn a_failed_crc_cannot_supply_the_sync_for_an_ack() {
        for scope in [Scope::Include, Scope::Exclude] {
            let mut damaged = scope.encode(0xba, &[0; 12]).unwrap();
            assert_ne!(damaged[15], 0xf0);
            damaged[15] = 0xf0;
            let noise = [0xb1];
            let mut split = damaged.as_slice().chain(noise.as_slice());
            assert!(read_response(&mut split, scope, 0xb1).is_err());

            let status = scope.encode(0xb9, &[2; 12]).unwrap();
            let mut recovered = damaged.as_slice().chain(&status[1..]);
            let response = read_response(&mut recovered, scope, 0xb6).unwrap();
            assert_eq!(response["frame"], hex(&status));
        }
    }

    #[test]
    fn query_skips_ack_noise_corruption_and_unrelated_reports() {
        for scope in [Scope::Include, Scope::Exclude] {
            let status = scope.encode(0xb9, &[2; 12]).unwrap();
            let mut damaged = status.clone();
            damaged[8] ^= 1;
            let echo = scope.encode(0xba, &[0; 12]).unwrap();
            let noise = [0xff, 0xf0, 0xb6, 0xf0, 0xb1, 0xf0, 0xb9, 255];
            let data = [&noise[..], &damaged, &echo, &status].concat();
            for split in 0..=data.len() {
                let mut reader = data[..split].chain(&data[split..]);
                let result = read_response(&mut reader, scope, 0xb6).unwrap();
                assert_eq!(result["frame"], hex(&status));
            }
            assert!(read_response(&mut &noise[..], scope, 0xb6).is_err());
            assert!(read_response(&mut &status[..8], scope, 0xb6).is_err());
            let mut ack = [0xf0].as_slice().chain([0xb1].as_slice());
            assert_eq!(read_response(&mut ack, scope, 0xb1).unwrap()["ack"], true);
        }
    }
    #[test]
    fn fragmented_status_after_ack_and_interleaved_telemetry() {
        for scope in [Scope::Include, Scope::Exclude] {
            let status = scope.encode(0xb9, &[0; 12]).unwrap();
            let mut stream = vec![0xf0, 0xb6, 0xf0, 0xb1];
            stream.extend(scope.encode(0xb8, &[0; 9]).unwrap());
            stream.extend(scope.encode(0xba, &[0; 12]).unwrap());
            stream.extend(&status);
            for split in 0..=stream.len() {
                let mut input = stream[..split].chain(&stream[split..]);
                let reply = read_response(&mut input, scope, 0xb6).unwrap();
                assert_eq!(reply["command"], "B9");
                assert_eq!(reply["ack"], false);
            }
            for end in 0..stream.len() {
                assert!(
                    read_response(&mut &stream[..end], scope, 0xb6).is_err(),
                    "{end}"
                );
            }
        }
    }
}
