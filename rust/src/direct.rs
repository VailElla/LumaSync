// SPDX-License-Identifier: Apache-2.0
//! White-light commands and the separate experimental mobile UUID codec.
use crate::{wire::profile, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "command", content = "value", rename_all = "lowercase")]
pub enum Command {
    Pair,
    On,
    Off,
    Dim(u8),
    Temperature(u16),
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Output {
    pub id: [u8; 3],
    pub group: u8,
}

impl Output {
    pub fn packet(self, seq: u8, command: Command) -> Result<Vec<u8>> {
        let [a, b, c] = self.id;
        let group = self.group;
        let mut body = [seq, a, b, c, group, 0, 0, 0, 0, 0, 0];
        let values = match command {
            Command::Pair => {
                body[1..5].copy_from_slice(&[255, 255, 255, 254]);
                [0x10, a, b, c, group, 0]
            }
            Command::On => [0x41, 0, 1, 1, 0, 0],
            Command::Off => [0x42, 0, 1, 1, 0, 0],
            Command::Dim(n @ 0..=100) => [0x43, 0, 1, 0, n, 0],
            Command::Dim(_) => return Err("Brightness must be 0–100%".into()),
            Command::Temperature(k) => {
                let step = (k.clamp(2700, 6500) - 2700) / 38;
                [0x46, 0, 1, step as u8, 0, 0]
            }
        };
        body[5..].copy_from_slice(&values);
        profile("E", &body)
    }
}

/// An opt-in relay only forwards the documented white-light commands.
pub fn manufacturer(packet: &[u8]) -> Result<&[u8]> {
    let valid = match packet {
        [19, 255, 78, 0, 127, 109, 63, 101, _, 5, address @ ..] => matches!(
            address,
            [255, 255, 255, 254, 0x10, _, _, _, _, 0]
                | [_, _, _, _, 0x41 | 0x42, 0, 1, 1, 0, 0]
                | [_, _, _, _, 0x43, 0, 1, 0, 0..=100, 0]
                | [_, _, _, _, 0x46, 0, 1, 0..=100, 0, 0]
        ),
        _ => false,
    };
    if valid {
        Ok(&packet[4..])
    } else {
        Err("Expected a white-light advertisement".into())
    }
}

/// Proposed short-UUID transmitter profile. Only the command tail has been
/// observed. See the mobile wire evidence in BLE-TRANSPORT-SPEC.md.
pub fn mobile(packet: &[u8]) -> Result<[u16; 9]> {
    manufacturer(packet)?;
    let mut words = [
        0x004e,
        0x807f,
        0,
        0x0500 | u16::from(packet[8]),
        0,
        0,
        0,
        0,
        0,
    ];
    for reference in 0x2000..0x3000 {
        if reference & 255 > 251 {
            continue;
        }
        words[2] = reference;
        for (i, bytes) in packet[10..].chunks_exact(2).enumerate() {
            words[4 + i] = u16::from_le_bytes([bytes[0], bytes[1]]) ^ (reference + i as u16);
        }
        if distinct(&words) {
            return Ok(words);
        }
    }
    Err("Cannot represent this command as distinct service UUIDs".into())
}

fn distinct(words: &[u16; 9]) -> bool {
    words
        .iter()
        .enumerate()
        .all(|(i, word)| !words[..i].contains(word))
}

/// Decode only the proposed framing for offline diagnostics. Observing a list
/// is never a pairing event or an instruction to retransmit.
pub fn decode_mobile(words: [u16; 9]) -> Result<Vec<u8>> {
    let reference = words[2];
    if words[..2] != [0x004e, 0x807f]
        || !(0x2000..0x3000).contains(&reference)
        || reference & 255 > 251
        || words[3] >> 8 != 5
        || !distinct(&words)
    {
        return Err("Invalid mobile UUID list".into());
    }
    let mut body = vec![words[3] as u8];
    for (i, word) in words[4..].iter().enumerate() {
        body.extend((word ^ (reference + i as u16)).to_le_bytes());
    }
    let packet = profile("E", &body)?;
    manufacturer(&packet)?;
    Ok(packet)
}

/// A panel event carries a full snapshot, even when only one field changed.
/// Never apply the rest of that snapshot to an independently edited lamp.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    pub model: u8,
    pub seq: u8,
    pub group: u8,
    pub on: bool,
    pub dim: u8,
    pub cct: u8,
    pub changed: u8,
}

impl Panel {
    pub(crate) fn validated(self) -> Result<Self> {
        if !(1..=5).contains(&self.model)
            || self.group > 15
            || self.dim > 100
            || !(18..=100).contains(&self.cct)
            || !(1..=7).contains(&self.changed)
        {
            return Err("Invalid panel event".into());
        }
        Ok(self)
    }

    /// A caller can edit a decoded snapshot. Invalid edits must not drive a lamp.
    pub fn commands(self) -> Vec<Command> {
        self.try_commands().unwrap_or_default()
    }

    pub(crate) fn try_commands(self) -> Result<Vec<Command>> {
        self.validated()?;
        let mut commands = Vec::with_capacity(3);
        if self.changed & 1 != 0 {
            commands.push(if self.on { Command::On } else { Command::Off });
        }
        if !self.on {
            return Ok(commands);
        }
        if self.changed & 4 != 0 {
            commands.push(Command::Temperature(u16::from(self.cct) * 100));
        }
        if self.changed & 2 != 0 {
            commands.push(Command::Dim(self.dim));
        }
        Ok(commands)
    }
}
