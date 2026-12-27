// SPDX-License-Identifier: Apache-2.0
//! White-light advertisements. The mobile service UUID list is a different,
//! observation-only format. This module does not own a Bluetooth radio.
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

/// A panel event carries a full snapshot, even when only one field changed.
/// Never apply the rest of that snapshot to an independently edited lamp.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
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
    pub fn commands(self) -> Vec<Command> {
        let mut commands = Vec::with_capacity(3);
        if self.changed & 1 != 0 {
            commands.push(if self.on { Command::On } else { Command::Off });
        }
        if !self.on {
            return commands;
        }
        if self.changed & 4 != 0 {
            commands.push(Command::Temperature(u16::from(self.cct) * 100));
        }
        if self.changed & 2 != 0 {
            commands.push(Command::Dim(self.dim));
        }
        commands
    }
}
