// SPDX-License-Identifier: Apache-2.0
mod commands;
mod publisher;
mod serial;
mod server;
mod session;
use lumasync::{wire::Scope, Result};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    path::PathBuf,
};

fn response(result: Result<Value>) -> Value {
    match result {
        Ok(v) => json!({"ok":true,"result":v}),
        Err(e) => json!({"ok":false,"error":e}),
    }
}
fn run(args: &[String], json_mode: bool) -> Result<Value> {
    let mut iter = args.iter().map(String::as_str);
    let mut a = vec![];
    let mut path = None;
    let mut scope = None;
    let (mut live, mut send) = (false, false);
    while let Some(arg) = iter.next() {
        match arg {
            "--json" => {}
            "--state" => path = Some(PathBuf::from(iter.next().ok_or("Missing state file")?)),
            "--scope" => scope = Some(Scope::parse(iter.next().ok_or("Missing CRC scope")?)?),
            "--live" => live = true,
            "--send" => send = true,
            _ => a.push(arg),
        }
    }
    let a = a.as_slice();
    if let ["serial", port, frame] = a {
        if !send || live {
            return Err("Use --send and explicit --scope for a direct serial write".into());
        }
        return serial::exchange(port, scope.ok_or("Select CRC scope")?, frame);
    }
    if let ["direct", args @ ..] = a {
        if live {
            let intent = publisher::intent(args)?;
            let path = match path {
                Some(p) => p,
                None => session::default_path()?,
            };
            return session::transact(&path, |s| s.queue_direct(intent));
        }
        return publisher::command(args, send);
    }
    if send && !live {
        return Err("Use --live for the shared bridge or --send for serial".into());
    }
    if !live {
        match a {
            ["help" | "--help" | "-h"] => return Ok(json!(commands::HELP)),
            ["version" | "--version"] => return Ok(json!(env!("CARGO_PKG_VERSION"))),
            [] if json_mode => return Ok(json!(commands::HELP)),
            _ => {}
        }
    }
    let path = if let Some(p) = path {
        p
    } else {
        session::default_path()?
    };
    match a {
        [] | ["gui"] | ["serve"] if !live => server::serve(path, a != ["serve"], json_mode),
        ["ui"] if !live => {
            let mut body = vec![];
            std::io::stdin()
                .take(1_048_577)
                .read_to_end(&mut body)
                .map_err(|e| e.to_string())?;
            if body.len() > 1_048_576 {
                return Err("UI message too large".into());
            }
            let req = serde_json::from_slice(&body).map_err(|_| "Expected a JSON UI request")?;
            session::transact(&path, |s| s.ui(req))
        }
        _ => session::transact(&path, |s| {
            s.run(
                a,
                scope
                    .or_else(|| if live { s.connected_scope() } else { None })
                    .unwrap_or(Scope::Include),
                live,
            )
        }),
    }
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let json_mode = args.iter().any(|s| s == "--json");
    let result = run(&args, json_mode);
    let failed = result.is_err();
    if json_mode {
        println!("{}", response(result));
    } else {
        match result {
            Ok(Value::String(s)) => println!("{s}"),
            Ok(v) => println!("{v:#}"),
            Err(e) => eprintln!("{e}"),
        }
    }
    let _ = std::io::stdout().flush();
    if failed {
        std::process::exit(2)
    }
}
