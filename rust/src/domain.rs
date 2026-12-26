// SPDX-License-Identifier: Apache-2.0
//! UI-independent rules. A group never identifies a physical receiver.
use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const LABELS: &str = "ABCDEF123";
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Protocol {
    Standard,
    DirectEV,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Settings {
    pub low: bool,
    pub overdrive: bool,
    pub ttl: Protocol,
    pub modeling: bool,
    pub continuous: bool,
    pub standard_only: bool,
    pub third: bool,
    #[serde(rename = "radioID")]
    pub radio_id: String,
    pub channel: String,
    pub language: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            low: false,
            overdrive: false,
            ttl: Protocol::Standard,
            modeling: true,
            continuous: false,
            standard_only: false,
            third: false,
            radio_id: String::new(),
            channel: String::new(),
            language: "auto".into(),
        }
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Limits {
    pub ceiling: i32,
    pub standard: i32,
    pub floor: i32,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            ceiling: -10,
            standard: 80,
            floor: 130,
        }
    }
}
impl Limits {
    pub fn bounds(self, s: &Settings) -> Result<[i32; 2]> {
        if self.ceiling > 0 || self.standard < 0 || self.floor < self.standard || self.floor > 255 {
            return Err("Invalid receiver limits".into());
        }
        Ok([
            if s.overdrive { self.ceiling } else { 0 },
            if s.low { self.floor } else { self.standard },
        ])
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Mode {
    M,
    TTL,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub enabled: bool,
    pub mode: Mode,
    pub manual: i32,
    pub fec: i8,
    pub lamp: bool,
}
impl Group {
    pub fn clamp(&mut self, s: &Settings, limits: Limits) -> Result<()> {
        let [lo, hi] = limits.bounds(s)?;
        if self.mode == Mode::M {
            self.manual = self.manual.clamp(lo, hi);
        }
        Ok(())
    }
    pub fn output(&self, s: &Settings, limits: Limits) -> Result<Option<Self>> {
        if !self.enabled {
            return Ok(None);
        }
        let mut g = self.clone();
        g.clamp(s, Limits::default())?;
        g.clamp(s, limits)?;
        Ok(Some(g))
    }
}
pub fn effective(metered: u8, fec: i8, camera_applied: bool) -> u8 {
    let adjusted = i32::from(metered) + if camera_applied { 0 } else { i32::from(fec) };
    adjusted.clamp(0, 255) as u8
}
pub fn manual(energy: u8, max: u8, third: bool) -> u8 {
    let mut m = (((192 - i32::from(energy)) * 10 + 4).div_euclid(8)).max(0);
    if third {
        m = m / 10 * 10
            + match m % 10 {
                0 | 1 => 0,
                2..=4 => 3,
                5..=8 => 7,
                _ => 10,
            };
    }
    m.min(i32::from(max)) as u8
}
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Main,
    Preflash,
    Cancel,
    Invalid,
}
#[derive(Default, Debug, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Shot {
    pub standard: Option<u8>,
    pub direct: Option<u8>,
    pub fec: i8,
    pub camera_applied: bool,
    pub phase: Phase,
}
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Exposure {
    pub path: Protocol,
    pub energy: u8,
}
impl Shot {
    pub fn select(&self, standard_only: bool) -> Option<Exposure> {
        if !standard_only {
            if let Some(value) = self.direct {
                return Some(Exposure {
                    path: Protocol::DirectEV,
                    energy: effective(value, self.fec, self.camera_applied),
                });
            }
        }
        // Standard is an already evaluated energy, not a raw meter byte.
        self.standard.map(|energy| Exposure {
            path: Protocol::Standard,
            energy,
        })
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Light {
    pub mask: u8,
    pub gid: u8,
    pub on: bool,
    pub dim: u8,
    pub cct: u8,
    pub mode: u8,
    pub hue: u16,
    pub sat: u8,
    pub fx: u8,
    pub variant: u8,
}
impl Default for Light {
    fn default() -> Self {
        Self {
            mask: 1,
            gid: 0,
            on: false,
            dim: 0,
            cct: 0,
            mode: 0,
            hue: 0,
            sat: 0,
            fx: 0,
            variant: 0,
        }
    }
}
impl Light {
    pub fn validate(self) -> Result<()> {
        if self.hue > 360 {
            Err("Hue must be 0–360".into())
        } else {
            Ok(())
        }
    }
    pub fn b1(self) -> [u8; 6] {
        [
            self.mask,
            self.gid,
            u8::from(self.on),
            self.dim,
            self.cct,
            self.mode,
        ]
    }
    pub fn b2(self, trigger: bool) -> [u8; 6] {
        let [lo, hi] = self.hue.to_le_bytes();
        [lo, hi, self.sat, self.fx, self.variant, u8::from(trigger)]
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Step {
    #[serde(flatten)]
    pub light: Light,
    pub ms: u32,
    pub fade: bool,
    pub wait: bool,
}
impl Step {
    pub fn b3(self, index: usize) -> Result<[u8; 14]> {
        if index >= 16 || !(5..=327675).contains(&self.ms) || !self.ms.is_multiple_of(5) {
            return Err("Expected index 0–15 and duration 5–327675 ms in 5 ms increments".into());
        }
        let l = self.light;
        l.validate()?;
        let [h0, h1] = l.hue.to_le_bytes();
        let [t0, t1] = ((self.ms / 5) as u16).to_le_bytes();
        Ok([
            index as u8,
            l.mask,
            l.gid,
            l.mode,
            l.dim,
            l.cct,
            h0,
            h1,
            l.sat,
            t0,
            t1,
            u8::from(self.fade) | u8::from(self.wait) << 1,
            l.fx,
            l.variant,
        ])
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Scene {
    pub active: usize,
    pub groups: BTreeMap<String, Group>,
    pub light: Light,
    pub steps: Vec<Step>,
}
impl Default for Scene {
    fn default() -> Self {
        let groups = LABELS
            .chars()
            .enumerate()
            .map(|(i, k)| {
                (
                    k.to_string(),
                    Group {
                        enabled: i < 3,
                        mode: Mode::M,
                        manual: 30 + i as i32 * 5,
                        fec: 0,
                        lamp: false,
                    },
                )
            })
            .collect();
        Self {
            groups,
            active: 6,
            light: Light::default(),
            steps: Vec::new(),
        }
    }
}
impl Scene {
    pub fn has_group(&self, key: &str) -> bool {
        key.len() == 1
            && LABELS
                .get(..self.active)
                .is_some_and(|list| list.contains(key))
    }
    pub fn validate(&self) -> Result<()> {
        if !(1..=9).contains(&self.active)
            || self.groups.len() != 9
            || self
                .groups
                .keys()
                .any(|k| k.len() != 1 || !LABELS.contains(k))
        {
            return Err("Invalid group set".into());
        }
        self.light.validate()?;
        for (i, step) in self.steps.iter().enumerate() {
            step.b3(i)?;
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Preset {
    pub name: String,
    #[serde(flatten)]
    pub scene: Scene,
}
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Studio {
    pub settings: Settings,
    #[serde(flatten)]
    pub scene: Scene,
    pub scenes: Vec<Preset>,
}
impl Studio {
    pub fn normalize(&mut self) -> Result<()> {
        if !matches!(self.settings.language.as_str(), "auto" | "en" | "zh")
            || self.settings.radio_id.len() > 64
            || self.settings.channel.len() > 64
        {
            return Err("Invalid preferences".into());
        }
        self.scene.validate()?;
        let mut names = BTreeSet::new();
        for preset in &self.scenes {
            if preset.name.trim().is_empty()
                || preset.name.chars().count() > 80
                || !names.insert(&preset.name)
            {
                return Err("Invalid or duplicate scene name".into());
            }
            preset.scene.validate()?;
        }
        for group in self.scene.groups.values_mut() {
            group.clamp(&self.settings, Limits::default())?;
        }
        Ok(())
    }
    pub fn store(&mut self, name: &str, value: Option<Scene>) -> Result<()> {
        let mut next = self.clone();
        let name = name.trim();
        let i = next.scenes.iter().position(|p| p.name == name);
        if let Some(scene) = value {
            let p = Preset {
                name: name.into(),
                scene,
            };
            if let Some(i) = i {
                next.scenes[i] = p;
            } else {
                next.scenes.push(p);
            }
        } else if let Some(i) = i {
            next.scenes.remove(i);
        } else {
            return Err("Unknown scene".into());
        }
        next.normalize()?;
        *self = next;
        Ok(())
    }
}
