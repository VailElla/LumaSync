// SPDX-License-Identifier: Apache-2.0
use crate::session::{token, Pending, Session};
use lumasync::{domain::*, from, value, wire::*, Result};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const HELP: &str = r#"LumaSync 0.1.6  --json  --state FILE  --scope include|exclude
version | status | devices | gui | serve
settings [low=on overdrive=off ttl=standard modeling=on continuous=on third=off standardOnly=off active=6 radioID=1 channel=1]
group A [enabled=on mode=M manual=40 fec=-4 lamp=on]
shot A [standard=160 direct=128 fec=-4 applied=off phase=main] | tcm A
light [mask=1 gid=0 on=on dim=40 cct=50 mode=0] | dim 40 | cct 50
hsi [hue=256 sat=80] | fx [fx=2 variant=1]
timeline add [ms=500 fade=on wait=off dim=20] | list | play | pause | stop | remove INDEX | write INDEX
preset save NAME | delete NAME | confirm TOKEN | load NAME | list | cancel
frame encode CMD [PAYLOAD_HEX] | decode HEX | loop HEX | send HEX
profile A|B|C|D|E|Legacy BODY_HEX
panel decode EVENT_HEX
direct status | direct ID_HEX GROUP SEQ pair|on|off|dim PERCENT|cct KELVIN|follow PANEL_GROUP EVENT_HEX [--send]
--live direct on|off|dim PERCENT|cct KELVIN
mock devices | status | query | reset confirm
bridge status | query
serial PORT FRAME_HEX --scope include|exclude --send
Use --live for a bridge shared by the UI. CRC scope follows the selected connection.
Direct packets are encoded offline unless --send is set (Windows). Other light commands use a test device unless shared with --live."#;

fn flag(v: &str) -> Result<bool> {
    match v {
        "on" | "true" | "1" => Ok(true),
        "off" | "false" | "0" => Ok(false),
        _ => Err("Expected on or off".into()),
    }
}
fn number(v: &str) -> Result<i32> {
    v.parse().map_err(|_| "Expected an integer".into())
}
fn patch(v: &mut Value, params: &[&str], allowed: &[&str]) -> Result<()> {
    let mut seen = BTreeSet::new();
    for arg in params {
        let (k, s) = arg.split_once('=').ok_or("Expected key=value")?;
        if !seen.insert(k) || !allowed.contains(&k) {
            return Err("Unknown or duplicate argument".into());
        }
        v[k] = match k {
            "low" | "overdrive" | "modeling" | "continuous" | "third" | "standardOnly" | "lamp"
            | "enabled" | "on" | "fade" | "wait" | "applied" | "cameraApplied" => json!(flag(s)?),
            "ttl" | "radioID" | "channel" | "language" | "phase" => json!(s),
            "mode" if v["mode"].is_string() => json!(s),
            _ => json!(number(s)?),
        }
    }
    Ok(())
}
const LIGHT: &[&str] = &["mask", "gid", "on", "dim", "cct", "mode"];
const COLOR: &[&str] = &["hue", "sat", "fx", "variant"];
fn index(s: &str, total: usize) -> Result<usize> {
    s.parse::<usize>()
        .ok()
        .filter(|n| *n < total)
        .ok_or("Unknown step index".into())
}

impl Session {
    fn exchange(&mut self, scope: Scope, cmd: u8, p: &[u8], live: bool) -> Result<Value> {
        let tx = scope.encode(cmd, p)?;
        if live {
            return self.queue(scope, &tx);
        }
        let rx = self.mock.exchange(scope, &tx)?;
        Ok(json!({"device":"mock","tx":hex(&tx),"rx":scope.decode(&rx)?.cli(&rx)}))
    }
    fn presets(&mut self, args: &[&str]) -> Result<Value> {
        match args {
            ["list"] => {
                let mut data = json!({});
                for p in &self.studio.scenes {
                    data[&p.name] = value(&p.scene)?;
                }
                Ok(data)
            }
            ["cancel"] => {
                self.pending = None;
                Ok(json!("cancelled"))
            }
            [action @ ("save" | "delete"), name] => {
                let name = name.trim();
                if name.is_empty() || name.chars().count() > 80 {
                    return Err("Expected a scene name of 1–80 characters".into());
                }
                if *action == "delete" && !self.studio.scenes.iter().any(|p| p.name == name) {
                    return Err("Unknown preset".into());
                }
                let token = token();
                self.pending = Some(Pending {
                    name: name.into(),
                    action: action.to_string(),
                    token: token.clone(),
                    scene: (*action == "save").then(|| self.studio.scene.clone()),
                });
                Ok(json!({"name":name,"action":action,"token":token}))
            }
            ["confirm", token] => {
                let p = self
                    .pending
                    .take()
                    .filter(|p| p.token == *token)
                    .ok_or("No matching pending action")?;
                self.studio.store(&p.name, p.scene)?;
                Ok(json!({"name":p.name,"action":p.action}))
            }
            ["load", name] => {
                let p = self
                    .studio
                    .scenes
                    .iter()
                    .find(|p| p.name == *name)
                    .ok_or("Unknown preset")?;
                self.studio.scene = p.scene.clone();
                self.studio.normalize()?;
                self.pending = None;
                value(&self.studio.scene)
            }
            _ => Err("Expected preset action and arguments".into()),
        }
    }
    fn timeline(&mut self, scope: Scope, a: &[&str], live: bool) -> Result<Value> {
        let scene = &mut self.studio.scene;
        if a == ["list"] {
            return value(&scene.steps);
        }
        if !self.studio.settings.continuous {
            return Err("Enable settings continuous=on first".into());
        }
        match a {
            ["add", params @ ..] => {
                let mut v = value(Step {
                    light: scene.light,
                    ms: 500,
                    fade: false,
                    wait: false,
                })?;
                patch(
                    &mut v,
                    params,
                    &[LIGHT, COLOR, &["ms", "fade", "wait"]].concat(),
                )?;
                let step: Step = from(&v)?;
                let payload = step.b3(scene.steps.len())?;
                scene.steps.push(step);
                self.exchange(scope, 179, &payload, live)
            }
            ["write", n] => {
                let i = index(n, scene.steps.len())?;
                let p = scene.steps[i].b3(i)?;
                self.exchange(scope, 179, &p, live)
            }
            ["remove", n] if !live => {
                scene.steps.remove(index(n, scene.steps.len())?);
                self.mock.steps = Default::default();
                self.mock.count = scene.steps.len() as u8;
                for (i, step) in scene.steps.iter().enumerate() {
                    self.mock.steps[i] = hex(&step.b3(i)?);
                }
                value(&scene.steps)
            }
            [op @ ("play" | "pause" | "stop")] => {
                if *op == "play" && scene.steps.is_empty() {
                    return Err("Empty timeline".into());
                }
                let n = match *op {
                    "play" => 1,
                    "pause" => 2,
                    _ => 0,
                };
                if *op == "play" && !live {
                    self.mock.count = scene.steps.len() as u8;
                    for (i, st) in scene.steps.iter().enumerate() {
                        self.mock.steps[i] = hex(&st.b3(i)?);
                    }
                }
                self.exchange(scope, 180, &[n], live)
            }
            _ => Err("Unknown timeline operation".into()),
        }
    }
    pub fn run(&mut self, args: &[&str], scope: Scope, live: bool) -> Result<Value> {
        if live
            && !matches!(
                args,
                ["light" | "hsi" | "fx" | "dim" | "cct", ..]
                    | ["timeline", "add" | "pause" | "play" | "stop" | "write", ..]
                    | ["frame", "send", _]
                    | ["bridge", "query"]
            )
        {
            return Err("Command does not accept --live".into());
        }
        let before = self.snapshot()?;
        let result = self.command(args, scope, live)?;
        if self.snapshot()? != before && !matches!(args, ["preset", ..]) {
            self.pending = None
        }
        Ok(result)
    }
    fn command(&mut self, args: &[&str], scope: Scope, live: bool) -> Result<Value> {
        let studio = &mut self.studio;
        match args {
            ["status"] => {
                let mut result = self.snapshot()?;
                result["mock"] = json!(self.mock);
                result["bridge"] = self.bridge_status();
                result["revision"] = json!(self.revision);
                Ok(result)
            }
            ["devices"] => {
                let mut entries = Vec::new();
                if self.bridge_status()["ready"] == true {
                    let protocol = if self.direct() {
                        "ProfileE"
                    } else {
                        "SerialBridgeV1"
                    };
                    entries.push(json!({"id":"live","protocol":protocol}))
                }
                Ok(json!(entries))
            }
            ["settings", args @ ..] => {
                let mut v = value(&studio.settings)?;
                v["active"] = json!(studio.scene.active);
                patch(
                    &mut v,
                    args,
                    &[
                        "low",
                        "overdrive",
                        "ttl",
                        "modeling",
                        "continuous",
                        "third",
                        "standardOnly",
                        "active",
                        "radioID",
                        "channel",
                        "language",
                    ],
                )?;
                studio.scene.active = from(&v.as_object_mut().unwrap().remove("active").unwrap())?;
                let settings: Settings = from(&v)?;
                if settings.standard_only != studio.settings.standard_only {
                    self.history.clear()
                }
                studio.settings = settings;
                studio.normalize()?;
                Ok(v)
            }
            ["group" | "tcm" | "shot", k, ..] if !studio.scene.has_group(k) => {
                Err("Expected an active group".into())
            }
            ["group", k, params @ ..] => {
                let g = studio.scene.groups.get_mut(*k).ok_or("Unknown group")?;
                let mut v = value(&*g)?;
                patch(
                    &mut v,
                    params,
                    &["enabled", "lamp", "manual", "mode", "fec"],
                )?;
                *g = from(&v)?;
                if !(-10..=130).contains(&g.manual) {
                    return Err("Manual power outside simulator range".into());
                }
                g.clamp(&studio.settings, Limits::default())?;
                value(g)
            }
            ["shot", k, params @ ..] => {
                let mut v = json!({"fec":studio.scene.groups[*k].fec});
                patch(
                    &mut v,
                    params,
                    &["standard", "direct", "phase", "fec", "applied"],
                )?;
                if let Some(applied) = v.as_object_mut().unwrap().remove("applied") {
                    v["cameraApplied"] = applied;
                }
                let shot: Shot = from(&v)?;
                let selected = shot.select(studio.settings.standard_only);
                let mut result = json!({"group":k,"phase":shot.phase,"path":"none"});
                if let Some(e) = selected {
                    if shot.phase == Phase::Main {
                        self.history.insert(k.to_string(), e.energy);
                    }
                    result["energy"] = json!(e.energy);
                    result["path"] = json!(e.path);
                }
                Ok(result)
            }
            ["tcm", k] => {
                let e = *self
                    .history
                    .get(*k)
                    .ok_or("No valid main exposure for group")?;
                let g = studio.scene.groups.get_mut(*k).unwrap();
                g.mode = Mode::M;
                g.manual = i32::from(manual(
                    e,
                    Limits::default().bounds(&studio.settings)?[1] as u8,
                    studio.settings.third,
                ));
                value(g)
            }
            ["dim" | "cct", v] => {
                self.command(&["light", &format!("{}={}", args[0], v)], scope, live)
            }
            [op @ ("light" | "hsi" | "fx"), params @ ..] => {
                if !studio.settings.continuous {
                    return Err("Enable settings continuous=on first".into());
                }
                let mut v = value(studio.scene.light)?;
                let is_light = *op == "light";
                patch(&mut v, params, if is_light { LIGHT } else { COLOR })?;
                let light: Light = from(&v)?;
                light.validate()?;
                studio.scene.light = light;
                if is_light {
                    self.exchange(scope, 177, &light.b1(), live)
                } else {
                    self.exchange(scope, 178, &light.b2(false), live)
                }
            }
            ["timeline", args @ ..] => self.timeline(scope, args, live),
            ["preset", args @ ..] => self.presets(args),
            ["panel", "decode", frame] => panel_event(&parse(frame)?),
            ["mock", "devices"] => Ok(
                json!([{"id":"mock","name":"Test fixture","protocol":"SerialBridgeV1","groups":&LABELS[..studio.scene.active]}]),
            ),
            ["mock", "status"] => value(&self.mock),
            ["mock", "query"] => self.exchange(scope, 182, &[], false),
            ["mock", "reset", "confirm"] => {
                *self = Self::default();
                self.snapshot()
            }
            ["bridge", "status"] => Ok(self.bridge_status()),
            ["bridge", "query"] if live => self.exchange(scope, 182, self.query_payload(), true),
            ["frame", "encode", cmd, rest @ ..] if rest.len() <= 1 => {
                let cmd = parse(cmd)?;
                if cmd.len() != 1 {
                    return Err("Expected one command byte".into());
                }
                let frame =
                    scope.encode(cmd[0], &parse(rest.first().copied().unwrap_or_default())?)?;
                Ok(scope.decode(&frame)?.cli(&frame))
            }
            ["frame", "decode", frame] => {
                let f = parse(frame)?;
                Ok(scope.decode(&f)?.cli(&f))
            }
            ["frame", "loop", frame] => {
                let rx = self.mock.exchange(scope, &parse(frame)?)?;
                Ok(scope.decode(&rx)?.cli(&rx))
            }
            ["frame", "send", frame] if live => self.queue(scope, &parse(frame)?),
            ["profile", id, body] => Ok(json!({"frame":hex(&profile(id,&parse(body)?)?)})),
            _ => Err("Invalid command or arguments. See help.".into()),
        }
    }
}
