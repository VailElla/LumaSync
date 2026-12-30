// SPDX-License-Identifier: Apache-2.0
//! SerialBridgeV1 and the independently specified parts of profiles A–E.
use crate::Result;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub fn hex(src: &[u8]) -> String {
    src.iter().map(|n| format!("{n:02X}")).collect()
}
pub fn parse(text: &str) -> Result<Vec<u8>> {
    let text: Vec<u8> = text.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if !text.len().is_multiple_of(2) || !text.iter().all(u8::is_ascii_hexdigit) {
        return Err("Expected hexadecimal bytes".into());
    }
    Ok(text
        .chunks_exact(2)
        .map(|p| {
            let digit = |v: u8| {
                if v.is_ascii_digit() {
                    v - b'0'
                } else {
                    v.to_ascii_lowercase() - b'a' + 10
                }
            };
            digit(p[0]) * 16 + digit(p[1])
        })
        .collect())
}

pub fn maxim(data: &[u8]) -> u8 {
    let mut crc = 0u8;
    for byte in data {
        crc ^= byte;
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 != 0 { 0x8c } else { 0 };
        }
    }
    crc
}
pub fn xmodem(data: &[u8]) -> u16 {
    let mut crc = 0u16;
    for &byte in data {
        crc ^= u16::from(byte) << 8;
        for _ in 0..8 {
            crc = (crc << 1) ^ if crc & 0x8000 != 0 { 0x1021 } else { 0 };
        }
    }
    crc
}
pub fn modbus(data: &[u8]) -> u16 {
    let mut crc = 0xffffu16;
    for &byte in data {
        crc ^= u16::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 != 0 { 0xa001 } else { 0 };
        }
    }
    crc
}

pub fn lengths(cmd: u8) -> Result<(usize, usize)> {
    Ok(match cmd {
        0xb0 => (2, 4),
        0xb1 | 0xb2 => (6, 6),
        0xb3 => (12, 14),
        0xb4 => (1, 4),
        0xb5 => (7, 8),
        0xb6 => (0, 1),
        0xb8 => (9, 9),
        0xb9 | 0xba => (12, 12),
        _ => return Err("Unknown bridge command".into()),
    })
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Include,
    Exclude,
}
impl Scope {
    pub fn parse(s: &str) -> Result<Self> {
        match s {
            "include" => Ok(Self::Include),
            "exclude" => Ok(Self::Exclude),
            _ => Err("Choose CRC scope: include or exclude".into()),
        }
    }
    pub fn encode(self, cmd: u8, p: &[u8]) -> Result<Vec<u8>> {
        let (lo, hi) = lengths(cmd)?;
        if p.len() > 16 || !(lo..=hi).contains(&p.len()) {
            return Err("Invalid bridge payload length".into());
        }
        let mut data = vec![240, cmd, p.len() as u8];
        data.extend_from_slice(p);
        data.push(maxim(&data[usize::from(self == Self::Exclude)..]));
        Ok(data)
    }
    pub fn decode(self, frame: &[u8]) -> Result<Packet> {
        if frame.len() < 2 || frame[0] != 240 {
            return Err("Invalid bridge header".into());
        }
        let cmd = frame[1];
        lengths(cmd)?;
        if frame.len() == 2 {
            if cmd > 0xb6 {
                return Err("Truncated bridge telemetry".into());
            }
            return Ok(Packet { cmd, payload: None });
        }
        if frame.len() != usize::from(frame[2]) + 4 {
            return Err("Length mismatch".into());
        }
        let payload = &frame[3..frame.len() - 1];
        if self.encode(cmd, payload)? != frame {
            return Err("CRC mismatch".into());
        }
        Ok(Packet {
            cmd,
            payload: Some(payload.to_vec()),
        })
    }
    pub fn host(self, frame: &[u8]) -> Result<(u8, Vec<u8>)> {
        let p = self.decode(frame)?;
        let payload = p.payload.ok_or("ACK is not a request")?;
        if p.cmd > 182 {
            return Err("Expected B0–B6 host command".into());
        }
        if (p.cmd == 179 && payload[0] > 15)
            || (p.cmd == 180 && payload[0] > 4)
            || (p.cmd == 180 && payload.len() == 4 && payload[3] > 16)
        {
            return Err("Invalid timeline operation or index".into());
        }
        Ok((p.cmd, payload))
    }
}
#[derive(Debug, PartialEq, Eq)]
pub struct Packet {
    pub cmd: u8,
    pub payload: Option<Vec<u8>>,
}
impl Packet {
    pub fn web(&self) -> Value {
        let Some(p) = &self.payload else {
            return json!({"cmd":self.cmd,"ack":true});
        };
        let info = match self.cmd {
            0xb0 => json!({
                "enable":p[0], "targetMask":p[1], "syncMode":p.get(2), "flashMode":p.get(3)
            }),
            0xb1 => json!({
                "targetMask":p[0], "chGrp":p[1], "powerOn":p[2],
                "dim":p[3], "cct":p[4], "mode":p[5]
            }),
            0xb2 => json!({
                "hue":u16::from_le_bytes([p[0],p[1]]), "sat":p[2],
                "fxGrp":p[3], "fxSub":p[4], "singleTrig":p[5]
            }),
            0xb3 => json!({
                "step":p[0], "targetMask":p[1], "gid":p[2], "mode":p[3], "dim":p[4], "cct":p[5],
                "hue":u16::from_le_bytes([p[6],p[7]]), "sat":p[8],
                "durationTicks":u16::from_le_bytes([p[9],p[10]]), "flags":p[11],
                "fxGrp":p.get(12), "fxSub":p.get(13)
            }),
            0xb4 => json!({
                "op":p[0], "presetId":p.get(1), "loopCount":p.get(2), "totalSteps":p.get(3)
            }),
            0xb5 => json!({
                "pulseTicks":u16::from_le_bytes([p[0],p[1]]), "peakDim":p[2], "peakCct":p[3],
                "baseDim":p[4], "baseCct":p[5], "flags":p[6], "syncGid":p.get(7)
            }),
            0xb6 => json!({"queryType":p.first()}),
            184 => {
                json!({"fire":p[0],"phase":p[1],"mask":p[2],"gid":p[3],"dim":p[4],"cct":p[5],"pulseMs":u32::from(u16::from_le_bytes([p[6],p[7]]))*5,"mode":p[8]})
            }
            185 => {
                json!({"version":p[0],"enable":p[1],"mask":p[2],"sync":p[3],"timeline":p[4],"preset":p[5],"step":p[6],"count":p[7],"flash":p[8],"focus":p[9],"fires":p[10],"seq":p[11]})
            }
            186 => {
                json!({"step":p[0],"mask":p[1],"gid":p[2],"mode":p[3],"dim":p[4],"cct":p[5],"hue":u16::from_le_bytes([p[6],p[7]]),"sat":p[8],"fx":p[9],"variant":p[10],"flags":p[11]})
            }
            _ => return json!({"cmd":self.cmd,"payload":p}),
        };
        json!({"cmd":self.cmd,"payload":p,"info":info})
    }
    pub fn cli(&self, frame: &[u8]) -> Value {
        let mut value = json!({"command":hex(&[self.cmd]),"frame":hex(frame),"payload":hex(self.payload.as_deref().unwrap_or_default()),"ack":self.payload.is_none()});
        if let Some(info) = self.web().get("info") {
            value["info"] = info.clone();
        }
        value
    }
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Simulator {
    pub enable: u8,
    pub mask: u8,
    pub sequence: u8,
    pub transport: u8,
    pub count: u8,
    pub light: String,
    pub color: String,
    pub pulse: String,
    pub steps: [String; 16],
}
impl Simulator {
    pub fn exchange(&mut self, scope: Scope, frame: &[u8]) -> Result<Vec<u8>> {
        let (cmd, p) = scope.host(frame)?;
        match cmd {
            176 => {
                self.enable = p[0];
                self.mask = p[1];
            }
            177 => self.light = hex(&p),
            178 => self.color = hex(&p),
            179 => {
                self.count = self.count.max(p[0] + 1);
                self.steps[usize::from(p[0])] = hex(&p);
            }
            180 => self.transport = p[0],
            181 => self.pulse = hex(&p),
            _ => {}
        }
        self.sequence = self.sequence.wrapping_add(1);
        if cmd == 182 {
            scope.encode(
                185,
                &[
                    1,
                    self.enable,
                    self.mask,
                    0,
                    self.transport,
                    0,
                    0,
                    self.count,
                    0,
                    0,
                    0,
                    self.sequence,
                ],
            )
        } else {
            Ok(frame[..2].to_vec())
        }
    }
}

pub fn property(group: u8, key: u8, value: i32) -> Result<[u8; 4]> {
    if !(group == 0x50 && matches!(key, 0xe0 | 0xe1 | 0xe5)
        || (10..=14).contains(&group) && (0xe2..=0xe5).contains(&key))
    {
        return Err("Unsupported Direct-EV attribute".into());
    }
    let byte = match key {
        0xe0 if (0..=15).contains(&value) => 16 | value as u8,
        0xe0 => return Err("Invalid session flags".into()),
        0xe4 => i8::try_from(value).map_err(|_| "FEC outside int8")? as u8,
        _ => u8::try_from(value).map_err(|_| "Expected unsigned byte")?,
    };
    Ok([169, group, key, byte])
}

/// The caller supplies an independent body or complete authenticated Proxy PDU.
/// No application-level layouts or unspecified key derivation are inferred.
pub fn profile(id: &str, body: &[u8]) -> Result<Vec<u8>> {
    if body.is_empty() {
        return Err("Missing packet body".into());
    }
    let mut out = Vec::new();
    match id {
        "A" | "D" if (2..=20).contains(&body.len()) => out.extend_from_slice(body),
        "B" => {
            out.extend_from_slice(body);
            out.extend_from_slice(&xmodem(body).to_le_bytes());
        }
        "C" => {
            out.extend_from_slice(&[85, 170]);
            out.extend_from_slice(body);
            out.extend_from_slice(&modbus(body).to_le_bytes());
        }
        "Legacy" if body.len() == 5 => {
            out.extend_from_slice(body);
            out.push(body.iter().fold(0, |sum, b| sum ^ b));
        }
        "E" if body.len() == 11
            && matches!(body[5], 16 | 17 | 65 | 66 | 67 | 70 | 74 | 160 | 176 | 161) =>
        {
            // AD length/type, company ID and 16 manufacturer bytes.
            out.extend_from_slice(&[19, 255, 78, 0, 127, 109, 63, 101, body[0], 5]);
            out.extend_from_slice(&body[1..]);
        }
        _ => return Err("Unsupported profile or invalid payload".into()),
    }
    Ok(out)
}

/// Handheld panel input is separate from bridge output and status echoes.
pub fn panel_event(frame: &[u8]) -> Result<Value> {
    crate::value(read_panel(frame)?)
}
pub fn read_panel(frame: &[u8]) -> Result<crate::direct::Panel> {
    let [0xf0, 0xbe, 8, 1, model @ 1..=5, seq, group @ 0..=15, on @ 0..=1, dim @ 0..=100, cct @ 18..=100, changed @ 1..=7, crc] =
        frame
    else {
        return Err("Invalid panel event".into());
    };
    if maxim(&frame[..11]) != *crc {
        return Err("Panel checksum mismatch".into());
    }
    Ok(crate::direct::Panel {
        model: *model,
        seq: *seq,
        group: *group,
        on: *on == 1,
        dim: *dim,
        cct: *cct,
        changed: *changed,
    })
}
