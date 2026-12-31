// SPDX-License-Identifier: Apache-2.0
//! Serialize CLI and UI transactions across processes. Lock a stable sibling,
//! then replace only the state file so a terminated writer cannot truncate it.
use lumasync::{direct::Command, domain::*, from, value, wire::*, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{hash_map::RandomState, BTreeMap},
    fs::{self, File, OpenOptions},
    hash::BuildHasher,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const SHARE_TTL: u64 = 4_000;
const DELIVERY_TTL: u64 = 8_000;

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn token() -> String {
    format!(
        "{:016x}{:016x}",
        RandomState::new().hash_one(now()),
        RandomState::new().hash_one(std::process::id())
    )
}
#[derive(Debug, Serialize, Deserialize)]
pub struct Pending {
    pub name: String,
    pub action: String,
    pub token: String,
    pub scene: Option<Scene>,
}
#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Session {
    pub revision: u64,
    pub studio: Studio,
    pub history: BTreeMap<String, u8>,
    pub mock: Simulator,
    pub pending: Option<Pending>,
    bridge: Option<Bridge>,
    delivery: Option<Delivery>,
    // The desktop file lock protects sequence allocation across windows.
    // Addresses and confirmed lamp groups stay in local client storage.
    next_sequence: Option<u8>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    publications: BTreeMap<String, Publication>,
}
#[derive(Debug, Serialize, Deserialize)]
struct Bridge {
    owner: String,
    scope: Scope,
    #[serde(default)]
    detected: bool,
    #[serde(default)]
    direct: bool,
    updated: u64,
}
#[derive(Debug, Serialize, Deserialize)]
struct Delivery {
    owner: String,
    id: String,
    created: u64,
    frame: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    intent: Option<Command>,
    #[serde(default)]
    reserved: bool,
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    response: Option<String>,
}
impl Delivery {
    fn report(&self) -> Value {
        if let Some(intent) = self.intent {
            json!({"id":self.id,"status":self.status,"intent":intent})
        } else {
            json!({"id":self.id,"status":self.status,"tx":self.frame,"response":self.response})
        }
    }
    fn active(&self) -> bool {
        matches!(self.status.as_str(), "queued" | "dispatched" | "written")
    }
    fn host_command(&self, scope: Scope) -> Result<u8> {
        if self.intent.is_some() || self.reserved {
            return Err("Expected a bridge delivery".into());
        }
        let (cmd, _) = scope.host(&parse(&self.frame)?)?;
        Ok(cmd)
    }
    fn valid_direct(&self) -> bool {
        self.frame.is_empty()
            && self
                .intent
                .is_some_and(|intent| crate::publisher::validate_intent(intent).is_ok())
    }
    fn dispatchable(&self, direct: bool, scope: Scope) -> bool {
        if direct {
            !self.reserved && self.valid_direct()
        } else {
            self.host_command(scope).is_ok()
        }
    }
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    path: Vec<String>,
    before: Value,
    after: Value,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    id: String,
    status: String,
    response: Option<String>,
}
#[derive(Debug, Serialize, Deserialize)]
struct Ticket {
    owner: String,
    id: String,
}
#[derive(Debug, Deserialize)]
struct Reservation {
    seed: u8,
    ticket: Option<Ticket>,
    #[serde(default)]
    local: bool,
}
#[derive(Debug, Serialize, Deserialize)]
struct Publication {
    seq: u8,
    deadline: u64,
    ticket: Option<Ticket>,
}
#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields, default)]
struct UiRequest {
    reserve: Option<Reservation>,
    #[serde(rename = "cancelPublication")]
    cancel_publication: Option<String>,
    since: Option<u64>,
    changes: Vec<Edit>,
    simulate: Vec<String>,
    owner: Option<String>,
    scope: Option<Scope>,
    detected: bool,
    direct: bool,
    receipt: Option<Receipt>,
    release: bool,
}
impl Session {
    fn expire(&mut self) {
        let time = now();
        self.publications.retain(|_, p| time < p.deadline);
        if self
            .bridge
            .as_ref()
            .is_some_and(|b| time.abs_diff(b.updated) >= SHARE_TTL)
        {
            self.bridge = None;
        }
        if let Some(d) = &mut self.delivery {
            if d.active() && (time.abs_diff(d.created) >= DELIVERY_TTL || self.bridge.is_none()) {
                d.status = if d.status == "queued" {
                    "expired"
                } else {
                    "unknown"
                }
                .into();
            }
        }
    }
    /// A dispatched command stays valid only on the same live sharing
    /// session. A fresh heartbeat cannot revive an expired delivery.
    fn valid_until(&self, ticket: &Ticket) -> Option<u64> {
        let bridge = self.bridge.as_ref()?;
        let delivery = self.delivery.as_ref()?;
        let end = (bridge.updated + SHARE_TTL).min(delivery.created + DELIVERY_TTL);
        (bridge.direct
            && bridge.owner == ticket.owner
            && delivery.owner == ticket.owner
            && delivery.id == ticket.id
            && delivery.valid_direct()
            && delivery.status == "dispatched"
            && now() < end)
            .then_some(end)
    }
    fn reserve(&mut self, request: Reservation) -> Result<Value> {
        let deadline = match &request.ticket {
            Some(ticket) => {
                let end = self.valid_until(ticket).ok_or("Delivery expired")?;
                let delivery = self.delivery.as_mut().ok_or("Delivery expired")?;
                // Cancellation revokes a publication, never the one-use dispatch.
                if delivery.reserved {
                    return Err("Delivery already reserved".into());
                }
                delivery.reserved = true;
                end
            }
            None => now() + DELIVERY_TTL,
        };
        let seq = self.next_sequence.unwrap_or(request.seed);
        self.next_sequence = Some(seq.wrapping_add(1));
        let mut reply = json!({"seq":seq,"expiresAt":deadline});
        if request.local {
            // Every local write, including manual and dial changes, needs
            // its own cancellable reservation while the adapter is busy.
            let id = token();
            self.publications.insert(
                id.clone(),
                Publication {
                    seq,
                    deadline,
                    ticket: request.ticket,
                },
            );
            reply["publication"] = json!(id);
        }
        Ok(reply)
    }
    pub fn publication_active(&self, id: &str, seq: u8) -> bool {
        self.publications.get(id).is_some_and(|p| {
            p.seq == seq
                && now() < p.deadline
                && p.ticket
                    .as_ref()
                    .is_none_or(|ticket| self.valid_until(ticket).is_some())
        })
    }
    pub fn cancel_publication(&mut self, id: &str) -> Result<Value> {
        Ok(json!(self.publications.remove(id).is_some()))
    }
    pub fn direct(&self) -> bool {
        self.bridge.as_ref().is_some_and(|b| b.direct)
    }
    pub fn bridge_status(&self) -> Value {
        json!({"ready":self.bridge.is_some(),"direct":self.direct(),"scope":self.bridge.as_ref().filter(|b| !b.direct).map(|b|b.scope),"last":self.delivery.as_ref().map(Delivery::report)})
    }
    pub fn connected_scope(&self) -> Option<Scope> {
        self.bridge.as_ref().map(|b| b.scope)
    }
    pub fn query_payload(&self) -> &'static [u8] {
        if self.bridge.as_ref().is_some_and(|b| b.detected) {
            &[0]
        } else {
            &[]
        }
    }
    pub fn queue(&mut self, scope: Scope, frame: &[u8]) -> Result<Value> {
        scope.host(frame)?;
        self.enqueue(scope, frame, None)
    }
    pub fn queue_direct(&mut self, intent: Command) -> Result<Value> {
        self.enqueue(Scope::Include, &[], Some(intent))
    }
    fn enqueue(&mut self, scope: Scope, frame: &[u8], intent: Option<Command>) -> Result<Value> {
        let b = self
            .bridge
            .as_ref()
            .ok_or("No active shared bridge. Allow desktop control in Devices first.")?;
        if b.direct != intent.is_some() {
            return Err("Command does not match the shared output".into());
        }
        if b.scope != scope {
            return Err("CRC scope differs from connected bridge".into());
        }
        if self.delivery.as_ref().is_some_and(Delivery::active) {
            return Err("A previous bridge request is still pending".into());
        }
        let d = Delivery {
            owner: b.owner.clone(),
            id: token(),
            created: now(),
            frame: hex(frame),
            intent,
            reserved: false,
            status: "queued".into(),
            response: None,
        };
        let result = d.report();
        self.delivery = Some(d);
        Ok(result)
    }
    fn poll_bridge(&mut self, req: &UiRequest) -> Result<Option<Value>> {
        let Some(owner) = req.owner.as_ref() else {
            return Ok(None);
        };
        if owner.len() != 32 || !owner.bytes().all(|x| x.is_ascii_hexdigit()) {
            return Err("Invalid session ID".into());
        }
        if req.release {
            if self.bridge.as_ref().is_some_and(|b| b.owner == *owner) {
                self.bridge = None;
                self.expire();
            }
            return Ok(None);
        }
        if let Some(b) = &self.bridge {
            if b.owner != *owner {
                return Err("Another window owns the bridge".into());
            }
        }
        let scope = if req.direct {
            Scope::Include
        } else {
            req.scope.ok_or("Missing CRC scope")?
        };
        let same_link = self
            .bridge
            .as_ref()
            .is_some_and(|b| b.direct == req.direct && b.scope == scope);
        if req.receipt.is_some() {
            // Receipts can refresh the original connection but cannot reconfigure it.
            let Some(bridge) = self.bridge.as_mut().filter(|_| same_link) else {
                return Ok(None);
            };
            bridge.updated = now();
        } else {
            if self.bridge.is_some() && !same_link {
                self.bridge = None;
                self.expire();
            }
            self.bridge = Some(Bridge {
                owner: owner.clone(),
                scope,
                detected: req.detected,
                direct: req.direct,
                updated: now(),
            });
        }
        if let Some(d) = &mut self.delivery {
            if &d.owner != owner {
                return Ok(None);
            }
            if let Some(r) = &req.receipt {
                if r.id == d.id && matches!(d.status.as_str(), "dispatched" | "written") {
                    match r.status.as_str() {
                        "failed" => d.status = r.status.clone(),
                        "advertised" if req.direct && d.reserved && d.valid_direct() => {
                            d.status = r.status.clone()
                        }
                        "written" if !req.direct => {
                            d.host_command(scope)?;
                            d.status = r.status.clone();
                        }
                        "acknowledged" if !req.direct => {
                            let bytes = parse(r.response.as_deref().ok_or("Missing reply")?)?;
                            let p = scope.decode(&bytes)?;
                            if !p.answers(d.host_command(scope)?) {
                                return Err("Unexpected device reply".into());
                            }
                            d.status = r.status.clone();
                            d.response = Some(hex(&bytes));
                        }
                        _ => return Err("Invalid bridge receipt".into()),
                    }
                }
            }
            if d.status == "queued" {
                // The queued record has crossed the on-disk JSON boundary.
                if !d.dispatchable(req.direct, scope) {
                    d.status = "failed".into();
                    return Ok(None);
                }
                d.status = "dispatched".into();
                let mut report = d.report();
                report["expiresAt"] = json!(d.created + DELIVERY_TTL);
                return Ok(Some(report));
            }
        }
        Ok(None)
    }
    pub fn snapshot(&self) -> Result<Value> {
        let mut v = value(&self.studio)?;
        v["history"] = json!(self.history);
        Ok(v)
    }
    pub fn ui(&mut self, body: Value) -> Result<Value> {
        let req: UiRequest = from(&body)?;
        if let Some(id) = req.cancel_publication {
            return self.cancel_publication(&id);
        }
        if let Some(reserve) = req.reserve {
            return self.reserve(reserve);
        }
        let mut state = self.snapshot()?;
        // Compare fields independently. A stale slider cannot rewind an unrelated
        // CLI update. Arrays (scenes, steps) are compared as a single unit.
        for edit in &req.changes {
            let path: Vec<_> = edit.path.iter().map(String::as_str).collect();
            let valid = matches!(
                path.as_slice(),
                ["settings", _]
                    | ["light", _]
                    | ["groups", _, _]
                    | ["active"]
                    | ["steps"]
                    | ["scenes"]
                    | ["history"]
            );
            if !valid {
                return Err("Unknown editable path".into());
            }
            let mut target = &mut state;
            for key in &edit.path {
                target = target.get_mut(key).ok_or("Unknown editable property")?;
            }
            if *target != edit.before && *target != edit.after {
                return Err("Conflict: refresh and retry".into());
            }
            *target = edit.after.clone();
        }
        if !req.changes.is_empty() {
            self.history = from(&state["history"])?;
            let standard_only = self.studio.settings.standard_only;
            self.studio = from(&state)?;
            self.studio.normalize()?;
            if self
                .history
                .keys()
                .any(|k| k.len() != 1 || !LABELS.contains(k))
            {
                return Err("Unknown history group".into());
            }
            if standard_only != self.studio.settings.standard_only {
                self.history.clear();
            }
            self.pending = None;
        }
        for frame in &req.simulate {
            self.mock.exchange(Scope::Include, &parse(frame)?)?;
        }
        let delivery = self.poll_bridge(&req)?;
        let changed = !req.changes.is_empty() || !req.simulate.is_empty();
        // transact advances the revision only if the normalized snapshot changed.
        let mut response = json!({"revision":self.revision,"delivery":delivery});
        if changed || req.since != Some(self.revision) {
            response["state"] = self.snapshot()?;
            response["simulator"] = value(&self.mock)?;
        }
        Ok(response)
    }
}
pub fn default_path() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("LUMASYNC_STATE") {
        return Ok(path.into());
    }
    #[cfg(windows)]
    let base = PathBuf::from(std::env::var_os("APPDATA").ok_or("APPDATA unavailable")?);
    #[cfg(target_os = "macos")]
    let base = PathBuf::from(std::env::var_os("HOME").ok_or("HOME unavailable")?)
        .join("Library/Application Support");
    #[cfg(not(any(windows, target_os = "macos")))]
    let base = PathBuf::from(std::env::var_os("HOME").ok_or("HOME unavailable")?).join(".config");
    Ok(base.join("LumaSync/studio-v1.json"))
}
fn local_file(path: &Path, new: bool) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).create_new(new);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
pub fn transact(path: &Path, mutate: impl FnOnce(&mut Session) -> Result<Value>) -> Result<Value> {
    if path == Path::new(":memory:") {
        return mutate(&mut Session::default());
    }
    let dir = path.parent().ok_or("Invalid state path")?;
    let name = path.file_name().ok_or("Missing state filename")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let lock = local_file(
        &dir.join(format!(".{}.lock", name.to_string_lossy())),
        false,
    )
    .map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut state = match fs::read(path) {
        Ok(b) => {
            serde_json::from_slice::<Session>(&b).map_err(|_| "State is corrupt or incompatible")?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Session::default(),
        Err(e) => return Err(e.to_string()),
    };
    state.studio.normalize()?;
    let before = value(&state)?;
    state.expire();
    let mut result = mutate(&mut state)?;
    state.studio.normalize()?;
    let after = value(&state)?;
    if before != after {
        let changed = ["studio", "history", "mock"]
            .iter()
            .any(|k| before[*k] != after[*k]);
        state.revision = before["revision"]
            .as_u64()
            .unwrap_or(0)
            .wrapping_add(u64::from(changed));
        if result.get("delivery").is_some() {
            result["revision"] = json!(state.revision);
        }
        let temporary = dir.join(format!(".lumasync-{}.tmp", token()));
        let mut file = local_file(&temporary, true).map_err(|e| e.to_string())?;
        let write = (|| -> std::io::Result<()> {
            file.write_all(&serde_json::to_vec(&state)?)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temporary, path)
        })();
        if let Err(e) = write {
            let _ = fs::remove_file(&temporary);
            return Err(e.to_string());
        }
    }
    Ok(result)
}
