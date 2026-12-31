// SPDX-License-Identifier: Apache-2.0
//! Drive the desktop transaction boundary through the CLI and its JSON stdin.
//! Each test owns a temporary studio. No server, device or UI is started.
use lumasync::wire::{hex, Scope};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering},
};

struct Studio(PathBuf);

impl Studio {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
            .join(format!("studio-{}-{id}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self(dir.join("state.json"))
    }

    fn call(&self, args: &[&str], input: Option<&Value>) -> Result<Value, String> {
        let mut child = Command::new(env!("CARGO_BIN_EXE_lumasync"))
            .args(["--json", "--state"])
            .arg(&self.0)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        if let Some(request) = input {
            let mut stdin = child.stdin.take().unwrap();
            stdin.write_all(request.to_string().as_bytes()).unwrap();
        }
        let output = child.wait_with_output().unwrap();
        let reply: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(reply["ok"], output.status.success());
        if output.status.success() {
            Ok(reply["result"].clone())
        } else {
            assert_eq!(output.status.code(), Some(2));
            Err(reply["error"].as_str().unwrap().to_owned())
        }
    }

    fn cli(&self, args: &[&str]) -> Value {
        self.call(args, None).unwrap()
    }

    fn ui(&self, input: Value) -> Result<Value, String> {
        self.call(&["ui"], Some(&input))
    }

    fn status(&self) -> Value {
        self.cli(&["bridge", "status"])
    }

    fn edit_file(&self, edit: impl FnOnce(&mut Value)) {
        let mut state = serde_json::from_slice(&fs::read(&self.0).unwrap()).unwrap();
        edit(&mut state);
        fs::write(&self.0, state.to_string()).unwrap();
    }
}

impl Drop for Studio {
    fn drop(&mut self) {
        fs::remove_dir_all(self.0.parent().unwrap()).unwrap();
    }
}

fn receipt(link: &Value, id: &Value, status: &str, response: Option<&str>) -> Value {
    let mut request = link.clone();
    request["receipt"] = json!({"id":id,"status":status,"response":response});
    request
}

#[test]
fn a_short_query_ack_never_substitutes_for_complete_status() {
    for scope in [Scope::Include, Scope::Exclude] {
        let studio = Studio::new();
        let link = json!({"owner":"ab".repeat(16),"scope":scope});
        studio.ui(link.clone()).unwrap();
        let query = studio.cli(&["--live", "bridge", "query"]);
        let id = &query["id"];
        assert_eq!(studio.ui(link.clone()).unwrap()["delivery"]["id"], *id);
        studio.ui(receipt(&link, id, "written", None)).unwrap();
        let status = hex(&scope.encode(0xb9, &[0; 12]).unwrap());
        let other = if scope == Scope::Include {
            Scope::Exclude
        } else {
            Scope::Include
        };
        for reply in [
            "F0B6".into(),
            "F0B9".into(),
            "F0B90C".into(),
            status[..status.len() - 2].to_string(),
            format!("{status}00"),
            format!("F0B6{status}"),
            hex(&scope.encode(0xb8, &[0; 9]).unwrap()),
            hex(&scope.encode(0xba, &[0; 12]).unwrap()),
            hex(&other.encode(0xb9, &[0; 12]).unwrap()),
        ] {
            assert!(
                studio
                    .ui(receipt(&link, id, "acknowledged", Some(&reply)))
                    .is_err(),
                "{reply}"
            );
            assert_eq!(studio.status()["last"]["status"], "written");
        }
        studio
            .ui(receipt(&link, id, "acknowledged", Some(&status)))
            .unwrap();
        let last = studio.status()["last"].clone();
        assert_eq!(last["status"], "acknowledged");
        assert_eq!(last["response"], status);
    }
}

#[test]
fn duplicates_and_late_receipts_cannot_rewind_or_complete_another_write() {
    let studio = Studio::new();
    let link = json!({"owner":"12".repeat(16),"scope":"include"});
    studio.ui(link.clone()).unwrap();
    let send = ["--live", "frame", "send", "F0B106400A01052E0132"];
    let first = studio.cli(&send);
    let ack = receipt(&link, &first["id"], "acknowledged", Some("F0B1"));
    // A premature receipt cannot acknowledge a write that has not been dispatched.
    let first_poll = studio.ui(ack.clone()).unwrap();
    assert_eq!(first_poll["delivery"]["status"], "dispatched");
    assert!(studio.ui(link.clone()).unwrap()["delivery"].is_null());
    assert!(studio.call(&send, None).is_err());
    for reply in [
        "F0B2",
        "F0B106400A01052E0132",
        "F0B90C0207400001000001000A020345",
    ] {
        assert!(studio
            .ui(receipt(&link, &first["id"], "acknowledged", Some(reply)))
            .is_err());
    }
    studio.ui(ack.clone()).unwrap();
    for late in ["written", "failed"] {
        studio.ui(receipt(&link, &first["id"], late, None)).unwrap();
        assert_eq!(studio.status()["last"]["status"], "acknowledged");
    }
    let second = studio.cli(&send);
    studio.ui(link.clone()).unwrap();
    studio.ui(ack).unwrap();
    let last = studio.status()["last"].clone();
    assert_eq!(last["id"], second["id"]);
    assert_eq!(last["status"], "dispatched");
}

#[test]
fn receipts_cannot_change_the_status_query_of_a_discovered_controller() {
    let studio = Studio::new();
    let link = json!({"owner":"56".repeat(16),"scope":"include","detected":true});
    studio.ui(link.clone()).unwrap();
    let query = ["--live", "bridge", "query"];
    let first = studio.cli(&query);
    assert_eq!(first["tx"], "F0B60100D8");
    studio.ui(link.clone()).unwrap();
    let mut ack = receipt(
        &link,
        &first["id"],
        "acknowledged",
        Some("F0B90C0207400001000001000A020345"),
    );
    ack.as_object_mut().unwrap().remove("detected");
    studio.ui(ack.clone()).unwrap();
    studio.ui(ack).unwrap();
    assert_eq!(studio.cli(&query)["tx"], first["tx"]);
}

#[test]
fn malformed_saved_frames_are_rejected_before_dispatch() {
    let studio = Studio::new();
    let link = json!({"owner":"67".repeat(16),"scope":"include"});
    studio.ui(link.clone()).unwrap();
    for invalid in [
        "F0B1",
        "F0B60100A9",
        "F0B60100D8F0B60100D8",
        "F0B90C0207400001000001000A020345",
        "F0BE080102010A01052E0712",
    ] {
        studio.cli(&["--live", "bridge", "query"]);
        studio.edit_file(|s| s["delivery"]["frame"] = json!(invalid));
        assert!(
            studio.ui(link.clone()).unwrap()["delivery"].is_null(),
            "{invalid}"
        );
        assert_eq!(studio.status()["last"]["status"], "failed");
    }
    let good = studio.cli(&["--live", "bridge", "query"]);
    assert_eq!(studio.ui(link).unwrap()["delivery"]["tx"], good["tx"]);
}

#[test]
fn malformed_direct_deliveries_cannot_pair_or_switch_output_type() {
    let studio = Studio::new();
    let link = json!({"owner":"69".repeat(16),"direct":true});
    studio.ui(link.clone()).unwrap();
    for intent in [
        Value::Null,
        json!({"command":"pair"}),
        json!({"command":"dim","value":101}),
        json!({"command":"temperature","value":6501}),
    ] {
        studio.cli(&["--live", "direct", "dim", "50"]);
        studio.edit_file(|s| s["delivery"]["intent"] = intent);
        assert!(studio.ui(link.clone()).unwrap()["delivery"].is_null());
        assert_eq!(studio.status()["last"]["status"], "failed");
    }
}

#[test]
fn a_direct_receipt_cannot_report_publication_before_sequence_reservation() {
    let studio = Studio::new();
    let link = json!({"owner":"68".repeat(16),"direct":true});
    studio.ui(link.clone()).unwrap();
    let item = studio.cli(&["--live", "direct", "off"]);
    studio.ui(link.clone()).unwrap();
    let sent = receipt(&link, &item["id"], "advertised", None);
    assert!(studio.ui(sent.clone()).is_err());
    assert_eq!(studio.status()["last"]["status"], "dispatched");
    let ticket = json!({"owner":link["owner"], "id":item["id"]});
    studio
        .ui(json!({"reserve":{"ticket":ticket,"seed":255}}))
        .unwrap();
    studio.ui(sent).unwrap();
    assert_eq!(studio.status()["last"]["status"], "advertised");
}

#[test]
fn invalid_saved_intent_cannot_reserve_a_sequence_or_confirm_publication() {
    let studio = Studio::new();
    let link = json!({"owner":"46".repeat(16),"direct":true});
    studio.ui(link.clone()).unwrap();
    let item = studio.cli(&["--live", "direct", "dim", "50"]);
    studio.ui(link.clone()).unwrap();
    let ticket = json!({"owner":link["owner"],"id":item["id"]});
    let reserve = json!({"reserve":{"seed":254,"ticket":ticket}});

    studio.edit_file(|s| s["delivery"]["intent"] = json!({"command":"pair"}));
    assert!(studio.ui(reserve.clone()).is_err());
    studio.edit_file(|s| s["delivery"]["intent"] = item["intent"].clone());
    assert_eq!(studio.ui(reserve).unwrap()["seq"], 254);

    studio.edit_file(|s| s["delivery"]["frame"] = json!("F0B60100D8"));
    let sent = receipt(&link, &item["id"], "advertised", None);
    assert!(studio.ui(sent).is_err());
    assert_eq!(studio.status()["last"]["status"], "dispatched");
    studio
        .ui(receipt(&link, &item["id"], "failed", None))
        .unwrap();
    assert_eq!(studio.status()["last"]["status"], "failed");
}

#[test]
fn a_dispatched_bridge_frame_must_still_be_valid_when_marked_written() {
    let studio = Studio::new();
    let link = json!({"owner":"57".repeat(16),"scope":"include"});
    studio.ui(link.clone()).unwrap();
    let item = studio.cli(&["--live", "bridge", "query"]);
    studio.ui(link.clone()).unwrap();
    let written = receipt(&link, &item["id"], "written", None);
    studio.edit_file(|s| s["delivery"]["frame"] = json!("F0B6"));
    assert!(studio.ui(written.clone()).is_err());
    assert_eq!(studio.status()["last"]["status"], "dispatched");
    studio.edit_file(|s| s["delivery"]["frame"] = item["tx"].clone());
    studio.ui(written).unwrap();
    assert_eq!(studio.status()["last"]["status"], "written");
}

#[test]
fn late_receipts_cannot_reopen_a_released_share() {
    let studio = Studio::new();
    let link = json!({"owner":"34".repeat(16),"direct":true});
    studio.ui(link.clone()).unwrap();
    let item = studio.cli(&["--live", "direct", "off"]);
    studio.ui(link.clone()).unwrap();
    let mut release = link.clone();
    release["release"] = json!(true);
    studio.ui(release).unwrap();
    assert_eq!(studio.status()["last"]["status"], "unknown");

    studio
        .ui(receipt(&link, &item["id"], "advertised", None))
        .unwrap();
    let status = studio.status();
    assert_eq!(status["last"]["status"], "unknown");
    assert_eq!(status["ready"], false);
    assert!(studio.call(&["--live", "direct", "on"], None).is_err());
}

#[test]
fn expired_dispatch_cannot_be_reserved_again_after_a_heartbeat() {
    let studio = Studio::new();
    let link = json!({"owner":"56".repeat(16),"direct":true});
    studio.ui(link.clone()).unwrap();
    let item = studio.cli(&["--live", "direct", "dim", "0"]);
    studio.ui(link.clone()).unwrap();
    let ticket = json!({"owner":link["owner"],"id":item["id"]});
    let request = json!({"reserve":{"ticket":ticket,"seed":255,"local":true}});
    assert_eq!(
        studio.ui(json!({"reserve":{"seed":255}})).unwrap()["seq"],
        255
    );
    // Age only the delivery, independent of scheduling and the heartbeat.
    studio.edit_file(|s| s["delivery"]["created"] = json!(0));
    assert!(studio.ui(link).unwrap()["delivery"].is_null());
    assert_eq!(studio.status()["last"]["status"], "unknown");
    assert!(studio.ui(request).is_err());
    assert_eq!(studio.ui(json!({"reserve":{"seed":33}})).unwrap()["seq"], 0);
}

#[test]
fn invalid_batch_rolls_back_edits_and_earlier_mock_frames() {
    let studio = Studio::new();
    let before = studio.ui(json!({})).unwrap();
    let edit = json!({"path":["light","dim"],"before":0,"after":22});
    let light = "F0B106400A01052E0132";
    for bad in ["F0B1", "F0B60100", "F0B60100D9", "F0B60100D8F0B60100D8"] {
        assert!(studio
            .ui(json!({"changes":[edit],"simulate":[light,bad]}))
            .is_err());
        assert_eq!(studio.ui(json!({})).unwrap(), before);
    }
    let after = studio
        .ui(json!({"changes":[edit],"simulate":[light]}))
        .unwrap();
    assert_eq!(after["state"]["light"]["dim"], 22);
    assert_eq!(after["simulator"]["sequence"], 1);
    assert_eq!(after["revision"], 1);
}

#[test]
fn playing_a_shorter_scene_clears_stale_mock_steps() {
    let studio = Studio::new();
    studio.cli(&["settings", "continuous=on"]);
    studio.cli(&["timeline", "add", "ms=5"]);
    let saved = studio.cli(&["preset", "save", "short"]);
    studio.cli(&["preset", "confirm", saved["token"].as_str().unwrap()]);
    studio.cli(&["timeline", "add", "ms=327675"]);
    let long = studio.cli(&["mock", "status"]);
    assert_eq!(long["count"], 2);
    studio.cli(&["preset", "load", "short"]);
    studio.cli(&["timeline", "play"]);
    let short = studio.cli(&["mock", "status"]);
    assert_eq!(short["count"], 1);
    assert_eq!(short["steps"][0], long["steps"][0]);
    assert!(short["steps"].as_array().unwrap()[1..]
        .iter()
        .all(|s| s == ""));
}

#[test]
fn retry_of_an_applied_edit_reports_the_persisted_revision() {
    let studio = Studio::new();
    let edit = json!({"changes":[{"path":["light","dim"],"before":0,"after":22}]});
    let applied = studio.ui(edit.clone()).unwrap();
    let retry = studio.ui(edit).unwrap();
    assert_eq!(retry["revision"], applied["revision"]);
    studio.cli(&["group", "B", "manual=20"]);
    let poll = studio.ui(json!({"since":retry["revision"]})).unwrap();
    assert_eq!(poll["state"]["groups"]["B"]["manual"], 20);
}

#[test]
fn revision_rollover_is_identical_in_the_reply_and_on_disk() {
    let studio = Studio::new();
    fs::write(&studio.0, json!({"revision":u64::MAX}).to_string()).unwrap();
    let reply = studio.ui(json!({"simulate":["F0B60100D8"]})).unwrap();
    assert_eq!(reply["revision"], 0);
    assert_eq!(studio.ui(json!({})).unwrap(), reply);
}

#[test]
fn only_applicable_main_exposures_survive_interleaved_shots_and_policy_changes() {
    let studio = Studio::new();
    studio.cli(&["shot", "A", "direct=168", "fec=-8"]);
    studio.cli(&["shot", "B", "standard=152"]);
    for phase in ["phase=cancel", "phase=preflash", "phase=invalid"] {
        studio.cli(&["shot", "A", "direct=192", phase]);
    }
    assert_eq!(studio.cli(&["shot", "A"])["path"], "none");
    assert_eq!(studio.cli(&["tcm", "B"])["manual"], 50);
    assert_eq!(studio.cli(&["tcm", "A"])["manual"], 40);
    let change = json!({"path":["settings","standardOnly"],"before":false,"after":true});
    let applied = studio.ui(json!({"changes":[change]})).unwrap();
    assert_eq!(applied["state"]["history"], json!({}));
    assert!(studio.call(&["tcm", "A"], None).is_err());
    studio.cli(&["shot", "A", "standard=184", "direct=128"]);
    assert_eq!(studio.cli(&["tcm", "A"])["manual"], 10);
    studio.cli(&["settings", "standardOnly=off"]);
    assert!(studio.call(&["tcm", "A"], None).is_err());
}

#[test]
fn a_dispatch_can_reserve_only_one_sequence_even_after_cancellation() {
    for local in [true, false] {
        let studio = Studio::new();
        let link = json!({"owner":"78".repeat(16),"direct":true});
        studio.ui(link.clone()).unwrap();
        let item = studio.cli(&["--live", "direct", "on"]);
        studio.ui(link.clone()).unwrap();
        let ticket = json!({"owner":link["owner"],"id":item["id"]});
        let request = json!({"reserve":{"ticket":ticket,"seed":254,"local":local}});
        let slot = studio.ui(request.clone()).unwrap();
        assert_eq!(slot["seq"], 254);
        assert!(studio.ui(request.clone()).is_err());
        if local {
            assert_eq!(
                studio
                    .ui(json!({"cancelPublication":slot["publication"]}))
                    .unwrap(),
                true
            );
            assert!(studio.ui(request).is_err());
        }
        studio
            .ui(receipt(&link, &item["id"], "failed", None))
            .unwrap();
        assert_eq!(
            studio.ui(json!({"reserve":{"seed":42}})).unwrap()["seq"],
            255
        );
    }
}

#[test]
fn incomplete_pending_save_cannot_delete_a_previously_confirmed_scene() {
    let studio = Studio::new();
    let save = ["preset", "save", "Look"];
    let first = studio.cli(&save);
    studio.cli(&["preset", "confirm", first["token"].as_str().unwrap()]);
    let original = studio.cli(&["preset", "list"]);
    let overwrite = studio.cli(&save);
    // A truncated record may still be valid JSON with the optional scene absent.
    studio.edit_file(|s| {
        s["pending"].as_object_mut().unwrap().remove("scene");
    });
    assert!(studio
        .call(
            &["preset", "confirm", overwrite["token"].as_str().unwrap()],
            None
        )
        .is_err());
    assert_eq!(studio.cli(&["preset", "list"]), original);
}

#[test]
fn switching_slots_and_cancel_invalidate_prior_confirmations() {
    let studio = Studio::new();
    let first = studio.cli(&["preset", "save", "A"]);
    let second = studio.cli(&["preset", "save", "B"]);
    let confirm = |pending: &Value| {
        studio.call(
            &["preset", "confirm", pending["token"].as_str().unwrap()],
            None,
        )
    };
    assert!(confirm(&first).is_err());
    assert_eq!(studio.cli(&["preset", "list"]), json!({}));
    confirm(&second).unwrap();
    let saved = studio.cli(&["preset", "list"]);
    assert!(saved.get("B").is_some());
    let delete = studio.cli(&["preset", "delete", "B"]);
    studio.cli(&["preset", "cancel"]);
    assert!(confirm(&delete).is_err());
    assert_eq!(studio.cli(&["preset", "list"]), saved);
}
