// SPDX-License-Identifier: Apache-2.0
pub mod direct;
pub mod domain;
pub mod wire;
pub type Result<T> = std::result::Result<T, String>;
use domain::*;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use wire::*;

pub fn from<T: DeserializeOwned>(v: &Value) -> Result<T> {
    serde_json::from_value(v.clone()).map_err(|_| "Invalid request field".into())
}
pub fn value<T: Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(|_| "Invalid output".into())
}

/// Typed values are validated on both sides of the WebAssembly boundary.
/// None of these operations owns a radio or can start an I/O request.
pub fn evaluate(r: &Value) -> Result<Value> {
    let data = || from::<Vec<u8>>(&r["data"]);
    let scope = || from::<Scope>(&r["scope"]);
    let light = || {
        let l: Light = from(&r["light"])?;
        l.validate()?;
        Ok::<_, String>(l)
    };
    match r["op"].as_str().unwrap_or_default() {
        "defaults" => value(Studio::default()),
        "normalize" => {
            let mut s: Studio = from(&r["state"])?;
            s.normalize()?;
            value(s)
        }
        "preset" => {
            let mut studio: Studio = from(&r["state"])?;
            studio.store(
                r["name"].as_str().ok_or("Expected a scene name")?,
                from(r.get("scene").ok_or("Missing scene or explicit deletion")?)?,
            )?;
            value(studio)
        }
        "bounds" => value(from::<Limits>(&r["limits"])?.bounds(&from(&r["settings"])?)?),
        "target" => {
            value(from::<Group>(&r["group"])?.output(&from(&r["settings"])?, from(&r["limits"])?)?)
        }
        "effective" => value(effective(
            from(&r["metered"])?,
            from(&r["fec"])?,
            from(&r["cameraApplied"])?,
        )),
        "manual" => value(manual(
            from(&r["energy"])?,
            from(&r["max"])?,
            from(&r["third"])?,
        )),
        "receive" => value(from::<Shot>(&r["shot"])?.select(from(&r["standardOnly"])?)),
        "property" => value(property(
            from(&r["group"])?,
            from(&r["key"])?,
            from(&r["value"])?,
        )?),
        "maxim" => value(maxim(&data()?)),
        "xmodem" => value(xmodem(&data()?)),
        "modbus" => value(modbus(&data()?)),
        "sum8" => {
            let body: [u8; 10] = from(&r["data"])?;
            value(body.iter().copied().fold(0u8, u8::wrapping_add))
        }
        "profile" => value(profile(
            r["id"].as_str().ok_or("Missing profile")?,
            &data()?,
        )?),
        "panel" => panel_event(&data()?),
        "stream" => Ok(stream(
            scope()?,
            &data()?,
            from(&r["panel"])?,
            from(&r["request"])?,
            from::<Option<Framer>>(&r["cursor"])?.unwrap_or_default(),
        )),
        "advertisement" => value(
            from::<direct::Output>(&r["output"])?.packet(from(&r["seq"])?, from(&r["intent"])?)?,
        ),
        "mobileAdvertisement" => value(direct::mobile(&data()?)?),
        "panelChanges" => value(from::<direct::Panel>(&r["panel"])?.try_commands()?),
        "encode" => value(scope()?.encode(from(&r["cmd"])?, &data()?)?),
        "decode" => Ok(scope()?.decode(&data()?)?.web()),
        "host" => value(scope()?.host(&data()?)?.0),
        "light" => value(scope()?.encode(177, &light()?.b1())?),
        "color" => value(scope()?.encode(178, &light()?.b2(from(&r["trigger"])?))?),
        "step" => value(scope()?.encode(179, &from::<Step>(&r["step"])?.b3(from(&r["index"])?)?)?),
        "exchange" => {
            let mut simulator: Simulator = from(&r["simulator"])?;
            let reply = simulator.exchange(scope()?, &data()?)?;
            Ok(json!({"simulator":simulator,"reply":reply}))
        }
        _ => Err("Unsupported operation".into()),
    }
}
#[cfg(any(target_arch = "wasm32", target_vendor = "apple"))]
mod buffer {
    use super::*;
    use std::cell::RefCell;
    thread_local! {
        static BUFFER:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    }
    // A single reusable buffer is owned by the module. The JS adapter makes
    // strictly synchronous calls and copies the response before the next one.
    #[cfg_attr(target_arch = "wasm32", no_mangle)]
    #[cfg_attr(target_vendor = "apple", export_name = "lumasync_reserve")]
    pub extern "C" fn reserve(size: usize) -> *mut u8 {
        if size > 16 * 1024 * 1024 {
            return std::ptr::null_mut();
        }
        BUFFER.with_borrow_mut(|b| {
            b.resize(size, 0);
            b.as_mut_ptr()
        })
    }
    #[cfg_attr(target_arch = "wasm32", no_mangle)]
    #[cfg_attr(target_vendor = "apple", export_name = "lumasync_run")]
    pub extern "C" fn run() -> usize {
        BUFFER.with_borrow_mut(|b| {
            let result = serde_json::from_slice(b)
                .map_err(|_| "Malformed request".to_string())
                .and_then(|r| evaluate(&r));
            let response = match result {
                Ok(v) => json!({"result":v}),
                Err(message) => json!({"error":message}),
            };
            b.clear();
            if serde_json::to_writer(&mut *b, &response).is_err() {
                return 0;
            }
            b.len()
        })
    }
    #[cfg_attr(target_arch = "wasm32", no_mangle)]
    #[cfg_attr(target_vendor = "apple", export_name = "lumasync_output")]
    pub extern "C" fn output() -> *const u8 {
        BUFFER.with_borrow(|b| b.as_ptr())
    }
}
