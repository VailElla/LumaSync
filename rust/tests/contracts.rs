// SPDX-License-Identifier: Apache-2.0
//! Hardware-free contracts from BUSINESS-RULES-SPEC and BLE-TRANSPORT-SPEC.
//! Synthetic bytes only. No radio, persistent state or device credentials.
use lumasync::{
    domain::{effective, manual, Group, Limits, Mode, Phase, Scene, Settings, Shot, Studio},
    evaluate,
    wire::{
        hex, lengths, maxim, modbus, parse, profile, property, xmodem, Packet, Scope, Simulator,
    },
};
use serde_json::{json, Value};

fn request(input: Value) -> Value {
    evaluate(&input).unwrap_or_else(|e| panic!("{input}: {e}"))
}

#[test]
fn signed_fec_saturates_for_every_meter_and_compensation_pair() {
    for meter in u8::MIN..=u8::MAX {
        for fec in i8::MIN..=i8::MAX {
            let expected = meter.saturating_add_signed(fec);
            assert_eq!(effective(meter, fec, false), expected, "{meter}, {fec}");
            assert_eq!(effective(meter, fec, true), meter);
            let shot = Shot {
                direct: Some(meter),
                fec,
                ..Shot::default()
            };
            assert_eq!(shot.select(false).unwrap().energy, expected);
        }
    }
}

#[test]
fn d1_selection_is_per_shot_and_standard_energy_is_already_compensated() {
    for (standard, direct, camera, automatic, strict) in [
        (
            Some(130),
            Some(168),
            false,
            json!({"path":"directEV","energy":160}),
            json!({"path":"standard","energy":130}),
        ),
        (None, None, false, Value::Null, Value::Null),
        (
            None,
            Some(0),
            false,
            json!({"path":"directEV","energy":0}),
            Value::Null,
        ),
        (
            Some(0),
            None,
            false,
            json!({"path":"standard","energy":0}),
            json!({"path":"standard","energy":0}),
        ),
        (
            Some(80),
            Some(168),
            true,
            json!({"path":"directEV","energy":168}),
            json!({"path":"standard","energy":80}),
        ),
    ] {
        for (standard_only, expected) in [(false, automatic), (true, strict)] {
            let result = request(json!({"op":"receive","standardOnly":standard_only,
                "shot":{"standard":standard,"direct":direct,"fec":-8,"cameraApplied":camera}}));
            assert_eq!(result, expected);
        }
    }
}

#[test]
fn d2_normalization_clamps_all_manual_levels_without_changing_other_fields() {
    let mut studio = Studio::default();
    let groups = &mut studio.scene.groups;
    for (id, level) in [("A", -10), ("B", 100), ("C", 45), ("D", 130), ("E", 100)] {
        let group = groups.get_mut(id).unwrap();
        group.manual = level;
        group.lamp = true;
        group.fec = -7;
    }
    groups.get_mut("E").unwrap().mode = Mode::TTL;
    let original = groups.clone();
    for (low, od, min, max) in [
        (true, true, -10, 130),
        (false, true, -10, 80),
        (true, false, 0, 130),
        (false, false, 0, 80),
    ] {
        studio.scene.groups.clone_from(&original);
        studio.settings.low = low;
        studio.settings.overdrive = od;
        studio.normalize().unwrap();
        for (id, group) in &original {
            let mut expected = group.clone();
            if group.mode == Mode::M {
                expected.manual = group.manual.clamp(min, max);
            }
            let actual = &studio.scene.groups[id];
            assert_eq!(actual, &expected);
            let target = actual.output(&studio.settings, Limits::default()).unwrap();
            assert_eq!(target, group.enabled.then_some(expected));
        }
    }
}

#[test]
fn d2_each_receiver_has_its_own_limits() {
    let settings = Settings {
        low: true,
        overdrive: true,
        ..Settings::default()
    };
    let weak = Limits {
        ceiling: -2,
        standard: 60,
        floor: 90,
    };
    for (level, restricted, unrestricted) in [(-9, -2, -9), (110, 90, 110), (35, 35, 35)] {
        let target = Group {
            manual: level,
            enabled: true,
            lamp: false,
            mode: Mode::M,
            fec: 0,
        };
        for (limits, expected) in [(weak, restricted), (Limits::default(), unrestricted)] {
            assert_eq!(
                target.output(&settings, limits).unwrap().unwrap().manual,
                expected
            );
        }
        assert_eq!(target.manual, level);
    }
    for invalid in [
        json!({"ceiling":1}),
        json!({"standard":-1}),
        json!({"floor":79}),
        json!({"floor":256}),
    ] {
        assert!(evaluate(&json!({"op":"bounds","limits":invalid,"settings":{}})).is_err());
    }
}

#[test]
fn d3_manual_mapping_rounds_before_clamping_to_each_floor() {
    for (energy, level) in [(0xc0, 0), (0xa0, 40), (0x80, 80), (0x70, 100), (0x58, 130)] {
        assert_eq!(manual(energy, 130, false), level);
    }
    // Independent oracle: search the grid, resolving equidistant values upwards.
    let grid = (0..=24).flat_map(|stop| [10 * stop, 10 * stop + 3, 10 * stop + 7]);
    for energy in 0..=u8::MAX {
        let tenths = ((192.0 - f64::from(energy)) * 1.25).round() as u8;
        let third = grid
            .clone()
            .rev()
            .min_by_key(|n: &u8| n.abs_diff(tenths))
            .unwrap();
        for max in 0..=u8::MAX {
            assert_eq!(manual(energy, max, false), tenths.min(max));
            assert_eq!(manual(energy, max, true), third.min(max));
        }
    }
}

#[test]
fn d3_phase_and_selected_energy_survive_the_boundary_for_the_history_owner() {
    // The caller owns per-group history. The core exposes the phase and converts
    // a selected main exposure without taking a second FEC argument.
    for (label, phase) in [
        ("main", Phase::Main),
        ("preflash", Phase::Preflash),
        ("cancel", Phase::Cancel),
        ("invalid", Phase::Invalid),
    ] {
        let shot: Shot =
            serde_json::from_value(json!({"phase":label,"direct":168,"fec":-8})).unwrap();
        assert_eq!(shot.phase, phase);
    }
    let selected = request(
        json!({"op":"receive","standardOnly":false,"shot":{"phase":"main","direct":168,"fec":-8}}),
    );
    assert_eq!(
        request(json!({"op":"manual","energy":selected["energy"],"max":130,"third":false})),
        40
    );
    assert!(Shot::default().select(false).is_none());
}

#[test]
fn settings_round_trip_keeps_opt_ins_and_uses_safe_defaults_for_missing_fields() {
    let defaults = request(json!({"op":"defaults"}));
    let settings = &defaults["settings"];
    for key in ["low", "overdrive", "continuous", "standardOnly"] {
        assert_eq!(settings[key], false);
    }
    assert_eq!(settings["ttl"], "standard");
    assert_eq!(settings["modeling"], true);
    let chosen = json!({"low":true,"overdrive":true,"ttl":"directEV","modeling":false,
        "continuous":true,"standardOnly":true,"third":true,"radioID":"test","channel":"3","language":"zh"});
    let normalized = request(json!({"op":"normalize","state":{"settings":chosen}}));
    assert_eq!(normalized["settings"], chosen);
    let persisted: Value = serde_json::from_str(&normalized.to_string()).unwrap();
    assert_eq!(
        request(json!({"op":"normalize","state":persisted})),
        normalized
    );
    assert_eq!(request(json!({"op":"normalize","state":{}})), defaults);
    for bad in [
        json!({"language":"unknown"}),
        json!({"radioID":"a".repeat(65)}),
        json!({"channel":"b".repeat(65)}),
        json!({"ttl":"auto"}),
        json!({"overdrive2":true}),
    ] {
        assert!(evaluate(&json!({"op":"normalize","state":{"settings":bad}})).is_err());
    }
}

#[test]
fn scene_membership_and_validation_are_independent_of_enabled_state() {
    let mut scene = Scene::default();
    for active in 1..=9 {
        scene.active = active;
        scene.validate().unwrap();
        for (i, key) in "ABCDEF123".chars().enumerate() {
            assert_eq!(scene.has_group(&key.to_string()), i < active);
        }
        for key in ["", "AB", "G", "4", "灯"] {
            assert!(!scene.has_group(key));
        }
    }
    for active in [0, 10] {
        scene.active = active;
        assert!(scene.validate().is_err());
    }
    scene.active = 6;
    let group = scene.groups.remove("A").unwrap();
    assert!(scene.validate().is_err());
    scene.groups.insert("Z".into(), group);
    assert!(scene.validate().is_err());
}

#[test]
fn preset_operations_keep_snapshots_separate_from_preferences_and_live_edits() {
    let mut state =
        request(json!({"op":"normalize","state":{"settings":{"low":true,"channel":"3"}}}));
    let original = state.clone();
    for name in ["  夜景  ", "Studio"] {
        state = request(
            json!({"op":"preset","state":state,"name":name,"scene":{"active":3,"light":{"dim":42}}}),
        );
    }
    let first = state["scenes"][0].clone();
    assert_eq!(first["name"], "夜景");
    assert!(first.get("settings").is_none() && first.get("scenes").is_none());
    state =
        request(json!({"op":"preset","state":state,"name":"Studio","scene":{"light":{"dim":99}}}));
    assert_eq!(state["scenes"].as_array().unwrap().len(), 2);
    assert_eq!(state["scenes"][0], first);
    assert_eq!(state["scenes"][1]["light"]["dim"], 99);
    assert_eq!(state["light"], original["light"]);
    assert_eq!(state["settings"], original["settings"]);
    assert!(evaluate(&json!({"op":"normalize","state":{"scenes":[first,first]}})).is_err());
    assert!(evaluate(&json!({"op":"preset","state":state,"name":"Studio"})).is_err());
    for name in ["夜景", "Studio"] {
        state = request(json!({"op":"preset","state":state,"name":name,"scene":null}));
        assert!(evaluate(&json!({"op":"preset","state":state,"name":name,"scene":null})).is_err());
    }
    assert_eq!(state, original);
    for (name, scene) in [
        (" ".to_string(), json!({})),
        ("灯".repeat(81), json!({})),
        ("bad".into(), json!({"light":{"hue":361}})),
        ("bad".into(), json!({"active":0})),
    ] {
        assert!(evaluate(&json!({"op":"preset","state":state,"name":name,"scene":scene})).is_err());
    }
}

// MSB-first polynomial division with reflected input/output. Build test frames
// independently of Scope::encode, including deliberately illegal lengths.
fn frame(scope: Scope, cmd: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![0xf0, cmd, u8::try_from(body.len()).unwrap()];
    bytes.extend_from_slice(body);
    let mut rem = 0u16;
    for b in &bytes[if scope == Scope::Include { 0 } else { 1 }..] {
        rem ^= u16::from(b.reverse_bits());
        for _ in 0..8 {
            rem <<= 1;
            if rem & 0x100 != 0 {
                rem ^= 0x131;
            }
        }
    }
    bytes.push((rem as u8).reverse_bits());
    bytes
}

#[test]
fn standard_checksum_vectors_and_hex_text() {
    assert_eq!(maxim(b"123456789"), 0xa1);
    assert_eq!(modbus(b"123456789"), 0x4b37);
    assert_eq!(xmodem(b"123456789"), 0x31c3);
    assert_eq!((maxim(&[]), modbus(&[]), xmodem(&[])), (0, 0xffff, 0));
    let all: Vec<u8> = (0..=255).collect();
    assert_eq!(parse(&hex(&all)).unwrap(), all);
    assert_eq!(parse("f0 B6\t00\n25").unwrap(), [0xf0, 0xb6, 0, 0x25]);
    for text in ["f", "0x12", "ab:cd", "FFＧＧ", "ab-z"] {
        assert!(parse(text).is_err());
    }
}

const COMMANDS: [(u8, usize, usize); 10] = [
    (0xb0, 2, 4),
    (0xb1, 6, 6),
    (0xb2, 6, 6),
    (0xb3, 12, 14),
    (0xb4, 1, 4),
    (0xb5, 7, 8),
    (0xb6, 0, 1),
    (0xb8, 9, 9),
    (0xb9, 12, 12),
    (0xba, 12, 12),
];

#[test]
fn bridge_all_commands_and_all_len_bytes_under_both_crc_scopes() {
    for scope in [Scope::Include, Scope::Exclude] {
        for cmd in 0..=255 {
            let Some(&(_, min, max)) = COMMANDS.iter().find(|&&(id, _, _)| id == cmd) else {
                assert!(lengths(cmd).is_err());
                assert!(scope.encode(cmd, &[]).is_err());
                assert!(scope.decode(&[0xf0, cmd]).is_err());
                assert!(scope.decode(&frame(scope, cmd, &[])).is_err());
                continue;
            };
            assert_eq!(lengths(cmd).unwrap(), (min, max));
            let ack = [0xf0, cmd];
            if cmd <= 0xb6 {
                assert_eq!(
                    scope.decode(&ack).unwrap().web(),
                    json!({"cmd":cmd,"ack":true})
                );
            } else {
                assert!(scope.decode(&ack).is_err());
            }
            assert!(scope.host(&ack).is_err());
            for n in 0..=255 {
                let body = vec![1; n];
                let bytes = frame(scope, cmd, &body);
                if !(min..=max).contains(&n) {
                    assert!(scope.encode(cmd, &body).is_err(), "{cmd:x} {n}");
                    assert!(scope.decode(&bytes).is_err(), "{cmd:x} {n}");
                    continue;
                }
                assert_eq!(scope.encode(cmd, &body).unwrap(), bytes);
                assert!(bytes.len() <= 20);
                let packet = scope.decode(&bytes).unwrap();
                assert_eq!(packet.cmd, cmd);
                assert_eq!(packet.payload, Some(body.clone()));
                if cmd <= 0xb6 {
                    assert_eq!(scope.host(&bytes).unwrap(), (cmd, body));
                } else {
                    assert!(scope.host(&bytes).is_err());
                }
                let other = if scope == Scope::Include {
                    Scope::Exclude
                } else {
                    Scope::Include
                };
                assert!(other.decode(&bytes).is_err());
                for bit in 0..bytes.len() * 8 {
                    let mut corrupted = bytes.clone();
                    corrupted[bit / 8] ^= 1 << (bit % 8);
                    assert!(scope.decode(&corrupted).is_err(), "{cmd:x} {n} bit {bit}");
                }
                for end in (0..bytes.len()).filter(|&i| i != 2) {
                    assert!(scope.decode(&bytes[..end]).is_err());
                }
                let mut extended = bytes;
                extended.push(0);
                assert!(scope.decode(&extended).is_err());
            }
        }
    }
}

#[test]
fn bridge_requires_explicit_scope_and_distinguishes_empty_query_from_ack() {
    assert_eq!(Scope::parse("include").unwrap(), Scope::Include);
    assert_eq!(Scope::parse("exclude").unwrap(), Scope::Exclude);
    for invalid in ["", "auto", "both"] {
        assert!(Scope::parse(invalid).is_err());
    }
    assert!(evaluate(&json!({"op":"encode","cmd":182,"data":[]})).is_err());
    let query = request(json!({"op":"encode","scope":"include","cmd":182,"data":[]}));
    assert_eq!(query, json!([240, 182, 0, 37]));
    assert_eq!(
        request(json!({"op":"decode","scope":"include","data":query})),
        json!({"cmd":182,"payload":[],"info":{"queryType":null}})
    );
    let ack = Scope::Exclude.decode(&[240, 182]).unwrap();
    assert_eq!(
        ack.cli(&[240, 182]),
        json!({"command":"B6","frame":"F0B6","payload":"","ack":true})
    );
}

#[test]
fn light_frames_preserve_hue_tick_order_and_independent_flags() {
    let light = json!({"mask":5,"gid":6,"on":true,"mode":7,"dim":8,"cct":9,
        "hue":256,"sat":10,"fx":11,"variant":12});
    let expected = |cmd, p: &[u8]| json!(frame(Scope::Exclude, cmd, p));
    assert_eq!(
        request(json!({"op":"light","scope":"exclude","light":light})),
        expected(0xb1, &[5, 6, 1, 8, 9, 7])
    );
    for trigger in [true, false] {
        assert_eq!(
            request(json!({"op":"color","scope":"exclude","light":light,"trigger":trigger})),
            expected(0xb2, &[0, 1, 10, 11, 12, u8::from(trigger)])
        );
    }
    let mut step = light;
    for flags in 0u8..4 {
        step["fade"] = json!(flags & 1 != 0);
        step["wait"] = json!(flags & 2 != 0);
        for (ms, lo, hi) in [(5, 1, 0), (1285, 1, 1), (327675, 255, 255)] {
            step["ms"] = json!(ms);
            for index in 0..16 {
                assert_eq!(
                    request(json!({"op":"step","scope":"exclude","step":step,"index":index})),
                    expected(
                        0xb3,
                        &[index, 5, 6, 7, 8, 9, 0, 1, 10, lo, hi, flags, 11, 12]
                    )
                );
            }
        }
    }
    for (ms, index) in [(0, 0), (4, 0), (6, 0), (327680, 0), (5, 16), (5, -1)] {
        step["ms"] = json!(ms);
        assert!(
            evaluate(&json!({"op":"step","scope":"include","step":step,"index":index})).is_err()
        );
    }
    step["ms"] = json!(5);
    for count in [16, 17] {
        let steps = vec![step.clone(); count];
        assert_eq!(
            evaluate(&json!({"op":"normalize","state":{"steps":steps}})).is_ok(),
            count == 16
        );
    }
    for hue in [360, 361] {
        assert_eq!(
            evaluate(&json!({"op":"color","scope":"include","light":{"hue":hue},"trigger":false}))
                .is_ok(),
            hue == 360
        );
    }
}

#[test]
fn host_fields_match_in_cli_and_web_including_omitted_and_zero_values() {
    for (cmd, body, info) in [
        (
            0xb0,
            vec![7, 64],
            json!({"enable":7,"targetMask":64,"syncMode":null,"flashMode":null}),
        ),
        (
            0xb1,
            vec![64, 10, 1, 5, 46, 1],
            json!({"targetMask":64,"chGrp":10,"powerOn":1,"dim":5,"cct":46,"mode":1}),
        ),
        (
            0xb2,
            vec![0, 1, 50, 1, 2, 0],
            json!({"hue":256,"sat":50,"fxGrp":1,"fxSub":2,"singleTrig":0}),
        ),
        (
            0xb3,
            vec![2, 64, 10, 1, 5, 46, 0, 1, 50, 1, 2, 3, 0],
            json!({"step":2,"targetMask":64,"gid":10,"mode":1,"dim":5,"cct":46,"hue":256,"sat":50,"durationTicks":513,"flags":3,"fxGrp":0,"fxSub":null}),
        ),
        (
            0xb4,
            vec![1, 0, 2, 3],
            json!({"op":1,"presetId":0,"loopCount":2,"totalSteps":3}),
        ),
        (
            0xb5,
            vec![1, 2, 100, 65, 5, 46, 1, 0],
            json!({"pulseTicks":513,"peakDim":100,"peakCct":65,"baseDim":5,"baseCct":46,"flags":1,"syncGid":0}),
        ),
        (0xb6, vec![0], json!({"queryType":0})),
    ] {
        let bytes = frame(Scope::Include, cmd, &body);
        let packet = Scope::Include.decode(&bytes).unwrap();
        assert_eq!(packet.web(), json!({"cmd":cmd,"payload":body,"info":info}));
        assert_eq!(packet.cli(&bytes)["info"], info);
    }
}

#[test]
fn telemetry_fields_match_in_cli_and_web_including_live_step_and_max_pulse() {
    for (cmd, body, info) in [
        (
            0xb8,
            vec![2, 1, 3, 4, 5, 6, 255, 255, 7],
            json!({"fire":2,"phase":1,"mask":3,"gid":4,"dim":5,"cct":6,"pulseMs":327675,"mode":7}),
        ),
        (
            0xb9,
            vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
            json!({"version":1,"enable":2,"mask":3,"sync":4,"timeline":5,"preset":6,"step":7,"count":8,"flash":9,"focus":10,"fires":11,"seq":12}),
        ),
        (
            0xba,
            vec![255, 1, 2, 3, 4, 5, 104, 1, 6, 7, 8, 9],
            json!({"step":255,"mask":1,"gid":2,"mode":3,"dim":4,"cct":5,"hue":360,"sat":6,"fx":7,"variant":8,"flags":9}),
        ),
    ] {
        let bytes = frame(Scope::Include, cmd, &body);
        let packet = Scope::Include.decode(&bytes).unwrap();
        assert_eq!(packet.web(), json!({"cmd":cmd,"payload":body,"info":info}));
        assert_eq!(
            packet.cli(&bytes),
            json!({"command":format!("{cmd:02X}"),"frame":hex(&bytes),"payload":hex(&body),"ack":false,"info":info})
        );
    }
}

#[test]
fn simulator_tracks_host_writes_answers_queries_and_wraps_sequence() {
    for scope in [Scope::Include, Scope::Exclude] {
        let mut sim = Simulator {
            sequence: 248,
            ..Simulator::default()
        };
        for (cmd, body) in [
            (0xb0, vec![7, 5]),
            (0xb1, vec![1, 2, 1, 3, 4, 5]),
            (0xb2, vec![0, 1, 3, 4, 5, 0]),
            (0xb3, vec![15, 2, 3, 4, 5, 6, 7, 0, 8, 1, 0, 3]),
            (0xb3, vec![0, 2, 3, 4, 5, 6, 7, 0, 8, 1, 0, 1]),
            (0xb4, vec![4, 1, 1, 16]),
            (0xb5, vec![1, 0, 2, 3, 4, 5, 6, 7]),
        ] {
            let reply = sim.exchange(scope, &frame(scope, cmd, &body)).unwrap();
            assert_eq!(reply, [0xf0, cmd]);
        }
        assert_eq!(sim.steps[15], "0F0203040506070008010003");
        assert_eq!(sim.steps[0], "000203040506070008010001");
        assert!(sim.steps[1..15].iter().all(String::is_empty));
        assert_eq!(sim.light, "010201030405");
        assert_eq!(sim.color, "000103040500");
        assert_eq!(sim.pulse, "0100020304050607");
        assert_eq!(sim.sequence, 255);
        let query = frame(scope, 0xb6, &[]);
        let result = request(json!({"op":"exchange","scope":scope,"simulator":sim,"data":query}));
        assert_eq!(
            result["reply"],
            json!(frame(scope, 0xb9, &[1, 7, 5, 0, 4, 1, 0, 16, 0, 0, 0, 0]))
        );
        assert_eq!(result["simulator"]["sequence"], 0);
        assert_eq!(result["simulator"]["steps"], json!(sim.steps));
    }
}

#[test]
fn simulator_rejects_invalid_requests_before_any_mutation() {
    let scope = Scope::Include;
    let mut sim = Simulator::default();
    for op in 0..=4 {
        sim.exchange(scope, &frame(scope, 0xb4, &[op])).unwrap();
        assert_eq!(sim.transport, op);
    }
    let before = json!(sim);
    let mut bad_crc = frame(scope, 0xb0, &[7, 4]);
    bad_crc[3] ^= 1;
    for bytes in [
        vec![0xf0, 0xb1],
        bad_crc,
        frame(scope, 0xb3, &[16; 12]),
        frame(scope, 0xb3, &[255; 14]),
        frame(scope, 0xb4, &[5]),
        frame(scope, 0xb4, &[1, 0, 0, 17]),
        frame(scope, 0xb9, &[0; 12]),
        frame(Scope::Exclude, 0xb6, &[]),
    ] {
        assert!(sim.exchange(scope, &bytes).is_err());
        assert_eq!(json!(sim), before);
    }
}

#[test]
fn status_reflects_explicit_optional_fields_across_simulator_snapshots() {
    for scope in [Scope::Include, Scope::Exclude] {
        let mut simulator = json!({});
        let mut exchange = |cmd, body: &[u8]| {
            let result = request(json!({
                "op":"exchange", "scope":scope, "simulator":simulator,
                "data":frame(scope, cmd, body)
            }));
            simulator = result["simulator"].clone();
            result["reply"].clone()
        };
        assert_eq!(exchange(0xb0, &[7, 64, 2, 1]), json!([0xf0, 0xb0]));
        assert_eq!(exchange(0xb4, &[4, 3, 1, 16]), json!([0xf0, 0xb4]));
        assert_eq!(
            exchange(0xb6, &[0]),
            json!(frame(scope, 0xb9, &[1, 7, 64, 2, 4, 3, 0, 16, 1, 0, 0, 3]))
        );
        exchange(0xb0, &[1, 2, 0, 0]);
        exchange(0xb4, &[0, 0, 0, 0]);
        assert_eq!(
            exchange(0xb6, &[]),
            json!(frame(scope, 0xb9, &[1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 6]))
        );
    }
}

#[test]
fn host_timeline_boundaries_apply_to_every_optional_length_before_mutation() {
    for scope in [Scope::Include, Scope::Exclude] {
        let mut sim = Simulator::default();
        for (cmd, min, max, field, limit) in [
            (0xb3, 12, 14, 0, 15),
            (0xb4, 1, 4, 0, 4),
            (0xb4, 4, 4, 3, 16),
        ] {
            for len in min..=max {
                for value in 0..=u8::MAX {
                    let mut body = vec![0; len];
                    body[field] = value;
                    let bytes = frame(scope, cmd, &body);
                    let before = sim.clone();
                    let reply = sim.exchange(scope, &bytes);
                    if value <= limit {
                        assert_eq!(reply.unwrap(), [0xf0, cmd]);
                        assert_eq!(sim.sequence, before.sequence.wrapping_add(1));
                    } else {
                        assert!(reply.is_err(), "{cmd:02X} {len} {field} {value}");
                        assert_eq!(json!(sim), json!(before));
                    }
                }
            }
        }
    }
}

#[test]
fn profiles_a_and_d_only_pass_through_bounded_opaque_bytes() {
    for id in ["A", "D"] {
        for n in 0..=21 {
            let bytes = vec![0x55; n];
            let result = profile(id, &bytes);
            if (2..=20).contains(&n) {
                assert_eq!(result.unwrap(), bytes);
            } else {
                assert!(result.is_err());
            }
        }
    }
    for n in [9, 10, 11] {
        let input = json!({"op":"sum8","data":vec![255;n]});
        if n == 10 {
            assert_eq!(request(input), 246);
        } else {
            assert!(evaluate(&input).is_err());
        }
    }
}

#[test]
fn profiles_b_and_c_cover_only_the_body_and_append_little_endian_checksums() {
    assert_eq!(profile("B", b"123456789").unwrap(), b"123456789\xc3\x31");
    assert_eq!(
        profile("C", b"123456789").unwrap(),
        b"\x55\xaa123456789\x37\x4b"
    );
    // Profile C receives a preformatted BE hue, unlike B2 on the serial bridge.
    assert_eq!(
        &profile("C", &256u16.to_be_bytes()).unwrap()[..4],
        &[0x55, 0xaa, 1, 0]
    );
    assert_eq!(
        profile("Legacy", &[1, 2, 4, 8, 16]).unwrap(),
        [1, 2, 4, 8, 16, 31]
    );
    for n in [0, 4, 6] {
        assert!(profile("Legacy", &vec![0; n]).is_err());
    }
    for id in ["B", "C", "E", "unknown"] {
        assert!(profile(id, &[]).is_err());
    }
    assert!(profile("unknown", &[1, 2]).is_err());
}

#[test]
fn profile_e_enforces_manufacturer_layout_and_command_set() {
    let mut input = [0x35, 1, 2, 3, 4, 0x43, 5, 6, 7, 8, 9];
    for n in 0..=20 {
        let mut body = input.to_vec();
        body.resize(n, 0);
        assert_eq!(profile("E", &body).is_ok(), n == 11);
    }
    for cmd in 0..=255 {
        input[5] = cmd;
        let result = profile("E", &input);
        if [0x10, 0x11, 0x41, 0x42, 0x43, 0x46, 0x4a, 0xa0, 0xb0, 0xa1].contains(&cmd) {
            assert_eq!(
                result.unwrap(),
                [
                    0x13, 0xff, 0x4e, 0, 0x7f, 0x6d, 0x3f, 0x65, 0x35, 5, 1, 2, 3, 4, cmd, 5, 6, 7,
                    8, 9
                ]
            );
        } else {
            assert!(result.is_err(), "{cmd:x}");
        }
    }
    assert!(profile("E", &[0; 18]).is_err()); // observed UUID list is a separate format
}

#[test]
fn direct_ev_group_key_matrix_and_value_boundaries() {
    for group in 0..=255 {
        for key in 0..=255 {
            let allowed = match key {
                0xe0 | 0xe1 => group == 0x50,
                0xe2..=0xe4 => (0x0a..=0x0e).contains(&group),
                0xe5 => group == 0x50 || (0x0a..=0x0e).contains(&group),
                _ => false,
            };
            let attr = property(group, key, 0);
            assert_eq!(attr.is_ok(), allowed, "{group:x} {key:x}");
            if !allowed {
                continue;
            }
            let (lo, hi) = match key {
                0xe0 => (0, 15),
                0xe4 => (-128, 127),
                _ => (0, 255),
            };
            for v in lo..=hi {
                let byte = if key == 0xe0 { 0x10 + v as u8 } else { v as u8 };
                assert_eq!(property(group, key, v).unwrap(), [0xa9, group, key, byte]);
            }
            for bad in [i32::MIN, lo - 1, hi + 1, i32::MAX] {
                assert!(property(group, key, bad).is_err());
            }
        }
    }
}

#[test]
fn json_boundary_rejects_bad_types_ranges_and_unrecognized_operations() {
    for bad in [
        json!(null),
        json!({"op":"unknown"}),
        json!({"op":"maxim","data":[256]}),
        json!({"op":"profile","id":"B","data":[-1]}),
        json!({"op":"property","group":10,"key":228,"value":128}),
        json!({"op":"receive","standardOnly":false,"shot":{"phase":"other"}}),
        json!({"op":"receive","standardOnly":false,"shot":{"direct":256}}),
        json!({"op":"effective","metered":1,"fec":-129,"cameraApplied":false}),
        json!({"op":"effective","metered":255,"fec":0,"cameraApplied":1}),
        json!({"op":"manual","energy":0.5,"max":80,"third":false}),
        json!({"op":"exchange","scope":"include","simulator":{"steps":[]},"data":[240,182,0,37]}),
    ] {
        assert!(evaluate(&bad).is_err(), "{bad}");
    }
}

#[test]
fn direct_ev_json_session_flag_prevents_reapplying_signed_fec() {
    for (flags, expected) in [(0b0111, 120), (0b1111, 128)] {
        let header = request(json!({"op":"property","group":0x50,"key":0xe0,"value":flags}));
        assert_eq!(header, json!([0xa9, 0x50, 0xe0, 0x10 | flags]));
        let camera = header[3].as_u64().unwrap() & 8 != 0;
        let energy =
            request(json!({"op":"effective","metered":128,"fec":-8,"cameraApplied":camera}));
        assert_eq!(energy, expected);
        for (key, value, byte) in [
            (0xe2, 160, 160),
            (0xe3, 128, 128),
            (0xe4, -8, 248),
            (0xe5, expected, expected),
        ] {
            let attr = request(json!({"op":"property","group":10,"key":key,"value":value}));
            assert_eq!(attr, json!([0xa9, 10, key, byte]));
        }
    }
}

#[test]
fn json_operations_share_domain_bounds_and_checksum_vectors() {
    let settings = json!({"low":true,"overdrive":false});
    let limits = json!({"standard":60,"floor":90});
    assert_eq!(
        request(json!({"op":"bounds","settings":settings,"limits":limits})),
        json!([0, 90])
    );
    let mut group = json!({"enabled":true,"mode":"M","manual":123,"fec":0,"lamp":true});
    let target = request(json!({"op":"target","settings":settings,"limits":limits,"group":group}));
    group["manual"] = json!(90);
    assert_eq!(target, group);
    group["enabled"] = json!(false);
    assert_eq!(
        request(json!({"op":"target","settings":settings,"limits":limits,"group":group})),
        Value::Null
    );
    for (op, expected) in [("maxim", 0xa1), ("xmodem", 0x31c3), ("modbus", 0x4b37)] {
        assert_eq!(request(json!({"op":op,"data":b"123456789"})), expected);
    }
    assert_eq!(
        request(json!({"op":"profile","id":"Legacy","data":[1,2,3,4,5]})),
        json!([1, 2, 3, 4, 5, 1])
    );
}

#[test]
fn panel_input_is_independent_of_telemetry_and_output() {
    use lumasync::wire::panel_event;
    for (v, seq, power, cct, changed) in [
        ("f0be080102010a01052e0712", 1, true, 46, 7),
        ("f0be080102020a01054104eb", 2, true, 65, 4),
        ("f0be080102030a000541016c", 3, false, 65, 1),
    ] {
        let bytes = parse(v).unwrap();
        assert_eq!(
            panel_event(&bytes).unwrap(),
            json!({"model":2,"seq":seq,"group":10,"on":power,"dim":5,"cct":cct,"changed":changed})
        );
        assert!(Scope::Include.host(&bytes).is_err());
        for bit in 0..96 {
            let mut damaged = bytes.clone();
            damaged[bit / 8] ^= 1 << (bit % 8);
            assert!(panel_event(&damaged).is_err());
        }
    }
    for (i, value) in [
        (0, 2),
        (1, 0),
        (1, 6),
        (3, 16),
        (4, 2),
        (5, 101),
        (6, 17),
        (6, 101),
        (7, 0),
        (7, 8),
    ] {
        let mut body = [1, 2, 0, 10, 1, 5, 46, 7];
        body[i] = value;
        assert!(panel_event(&frame(Scope::Include, 0xbe, &body)).is_err());
    }
    for code in [0xb9, 0xba] {
        assert!(panel_event(&frame(Scope::Include, code, &[0; 12])).is_err());
    }
    assert_eq!(
        Scope::Include.encode(0xb6, &[0]).unwrap(),
        parse("f0b60100d8").unwrap()
    );
    for sample in ["f0b106400a01052e0132", "f0b106400a0105410170"] {
        let data = parse(sample).unwrap();
        assert_eq!(Scope::Include.host(&data).unwrap().0, 0xb1);
        assert!(Scope::Exclude.host(&data).is_err());
    }
}

#[test]
fn panel_change_requests_obey_the_same_boundaries_as_notifications() {
    let mut panel = json!({
        "model": 1, "seq": 255, "group": 15, "on": true,
        "dim": 0, "cct": 18, "changed": 7
    });
    for (field, bad) in [
        ("model", 0),
        ("model", 6),
        ("seq", 256),
        ("group", -1),
        ("group", 16),
        ("dim", 101),
        ("cct", 17),
        ("cct", 101),
        ("changed", 0),
        ("changed", 8),
        ("rgb", 0),
    ] {
        let mut invalid = panel.clone();
        invalid[field] = json!(bad);
        assert!(evaluate(&json!({"op":"panelChanges","panel":invalid})).is_err());
    }
    for dim in 0..=100 {
        for cct in [18, 27, 65, 100] {
            panel["dim"] = json!(dim);
            panel["cct"] = json!(cct);
            assert_eq!(
                request(json!({"op":"panelChanges","panel":panel})),
                json!([{"command":"on"},{"command":"temperature","value":cct*100},{"command":"dim","value":dim}])
            );
        }
    }
}

#[test]
fn typed_hsi_preserves_raw_saturation_without_wrapping_or_guessing_rgb() {
    for field in [
        json!({"hue": -1}),
        json!({"hue": 361}),
        json!({"hue": 65536}),
        json!({"sat": -1}),
        json!({"sat": 256}),
        json!({"sat": 0.5}),
        json!({"rgb": [0, 0, 0]}),
        json!({"rgb": [0, 256, -1]}),
    ] {
        assert!(
            evaluate(&json!({"op":"color","scope":"include","trigger":false,"light":field}))
                .is_err()
        );
    }
    for hue in [0u16, 255, 256, 360] {
        for sat in [0u8, 100, 255] {
            let expected = [hue as u8, (hue >> 8) as u8, sat, 0, 0, 0];
            let result = request(
                json!({"op":"color","scope":"include","trigger":false,"light":{"hue":hue,"sat":sat}}),
            );
            assert_eq!(result, json!(frame(Scope::Include, 0xb2, &expected)));
        }
    }
}

#[test]
fn invalid_report_lengths_cannot_turn_payloads_into_receipts_or_panel_events() {
    use lumasync::wire::{Framer, Incoming};
    for scope in [Scope::Include, Scope::Exclude] {
        let event = parse("F0BE080102010A01052E0712").unwrap();
        let status = scope.encode(0xb9, &[0; 12]).unwrap();
        for cmd in [0xb8, 0xb9, 0xba] {
            let len = lengths(cmd).unwrap().0;
            let mut payload = vec![0; len];
            payload[1..3].copy_from_slice(&[0xf0, 0xb1]);
            payload[len - 2..].copy_from_slice(&[0xf0, 0xb2]);
            for body in [payload.as_slice(), &event]
                .into_iter()
                .filter(|b| b.len() == len)
            {
                let mut damaged = scope.encode(cmd, body).unwrap();
                for bad in [0, len as u8 - 1, len as u8 + 1, 255] {
                    damaged[2] = bad;
                    let input = [&damaged[..], &[0xf0, 0xb1], &status].concat();
                    for split in 0..=input.len() {
                        let mut framer = Framer::default();
                        let mut tail = Vec::new();
                        let mut replies = Vec::new();
                        for chunk in [&input[..split], &input[split..]] {
                            tail.extend_from_slice(chunk);
                            let (frames, suffix) = framer.incoming(scope, &tail);
                            for frame in frames {
                                match frame {
                                    Incoming::Reply(p, _) => replies.push(p.cmd),
                                    Incoming::Panel(..) => panic!("panel event inside {cmd:X}"),
                                    Incoming::Corrupt(_) => (),
                                }
                            }
                            assert!(suffix.len() < 16);
                            tail = suffix.to_vec();
                        }
                        assert_eq!(replies, [0xb1, 0xb9], "{cmd:X} length {bad}, split {split}");
                        assert!(tail.is_empty());
                    }
                }
            }
        }
    }
}

#[test]
fn stream_retains_at_most_a_partial_frame_and_matches_only_real_replies() {
    use lumasync::wire::{Framer, Incoming};
    for scope in [Scope::Include, Scope::Exclude] {
        let status = scope.encode(0xb9, &[0; 12]).unwrap();
        let event = parse("F0BE080102010A01052E0712").unwrap();
        let mut corrupted_echo = scope.encode(0xba, &event).unwrap();
        corrupted_echo[15] ^= 1;
        let input = [
            &[0xf0, 0xbe, 0xf0, 0xb6][..],
            &corrupted_echo,
            &event,
            &status,
        ]
        .concat();
        for n in 1..=input.len() {
            let mut framer = Framer::default();
            let mut tail = Vec::new();
            let (mut changes, mut answers) = (0, 0);
            for chunk in input.chunks(n) {
                tail.extend_from_slice(chunk);
                let (frames, suffix) = framer.incoming(scope, &tail);
                assert!(suffix.len() < 16);
                for item in frames {
                    match item {
                        Incoming::Panel(_, _) => changes += 1,
                        Incoming::Reply(p, _) if p.answers(0xb6) => answers += 1,
                        _ => (),
                    }
                }
                tail = suffix.to_vec();
            }
            assert_eq!((changes, answers, tail.len()), (1, 1, 0));
        }
        for dropped in 0..status.len() {
            let mut partial = status.clone();
            partial.remove(dropped);
            partial.extend_from_slice(&status);
            let (frames, tail) = Framer::default().incoming(scope, &partial);
            assert!(tail.is_empty());
            assert!(frames
                .iter()
                .any(|item| matches!(item, Incoming::Reply(p, _) if p.answers(0xb6))));
        }
    }
}

#[test]
fn telemetry_rejects_out_of_range_fields_even_with_a_valid_crc() {
    for scope in [Scope::Include, Scope::Exclude] {
        for value in 0..=u8::MAX {
            for (cmd, len, index, valid) in [
                (0xb8, 9, 1, value <= 1),                  // peak or restore
                (0xb9, 12, 7, value <= 16),                // timeline capacity
                (0xba, 12, 0, value < 16 || value == 255), // step or live
            ] {
                let mut body = vec![0; len];
                body[index] = value;
                let bytes = frame(scope, cmd, &body);
                // Offline diagnostics also frame deliberately invalid telemetry.
                assert_eq!(scope.encode(cmd, &body).unwrap(), bytes);
                assert_eq!(scope.decode(&bytes).is_ok(), valid, "{cmd:x} {value}");
                let packet = Packet {
                    cmd,
                    payload: Some(body),
                };
                assert_eq!(packet.answers(0xb6), cmd == 0xb9 && valid);
                assert_eq!(packet.web().get("info").is_some(), valid);
                assert_eq!(packet.cli(&bytes).get("info").is_some(), valid);
            }
        }
    }
}

#[test]
fn malformed_and_coalesced_requests_cannot_advance_the_simulator() {
    for scope in [Scope::Include, Scope::Exclude] {
        let mut sim = Simulator {
            sequence: 254,
            ..Simulator::default()
        };
        // Raw B1 fields may contain sync bytes and unknown group or power values.
        let raw = [0xf0, 0xff, 0xa5, 0, 0xff, 0x80];
        let light = frame(scope, 0xb1, &raw);
        sim.exchange(scope, &light).unwrap();
        assert_eq!(sim.light, hex(&raw));
        let before = json!(sim);
        let query = frame(scope, 0xb6, &[0]);
        for (cmd, _, len) in COMMANDS {
            let bytes = frame(scope, cmd, &vec![0; len]);
            for end in 0..bytes.len() {
                // Even a valid two-byte ACK must never be executed as a request.
                assert!(sim.exchange(scope, &bytes[..end]).is_err(), "{cmd:x} {end}");
            }
            let combined = [bytes.as_slice(), &query].concat();
            assert!(sim.exchange(scope, &combined).is_err());
            assert_eq!(json!(sim), before);
        }
        let reply = sim.exchange(scope, &query).unwrap();
        assert_eq!(scope.decode(&reply).unwrap().web()["info"]["seq"], 0);
    }
}

#[test]
fn panel_snapshots_obey_the_same_ranges_as_wire_events() {
    let event = frame(Scope::Include, 0xbe, &[1, 5, 255, 15, 1, 100, 100, 7]);
    for end in 0..event.len() {
        assert!(evaluate(&json!({"op":"panel","data":&event[..end]})).is_err());
    }
    let two = event.repeat(2);
    assert!(evaluate(&json!({"op":"panel","data":two})).is_err());

    let panel = request(json!({"op":"panel","data":event}));
    assert_eq!(
        request(json!({"op":"panelChanges","panel":panel})),
        json!([
            {"command":"on"}, {"command":"temperature","value":10000}, {"command":"dim","value":100}
        ])
    );
    for (field, invalid) in [
        ("model", 0),
        ("model", 6),
        ("group", 16),
        ("dim", 101),
        ("cct", 17),
        ("cct", 101),
        ("changed", 0),
        ("changed", 9),
    ] {
        let mut bad = panel.clone();
        bad[field] = json!(invalid);
        assert!(
            evaluate(&json!({"op":"panelChanges","panel":bad})).is_err(),
            "{field} {invalid}"
        );
    }
}

#[test]
fn missing_preset_snapshot_cannot_be_interpreted_as_a_delete() {
    let state =
        request(json!({"op":"preset","state":{},"name":"Look","scene":{"light":{"dim":35}}}));
    let mut edit = json!({"op":"preset","state":state,"name":"Look"});
    assert!(evaluate(&edit).is_err());
    edit["scene"] = Value::Null;
    assert_eq!(request(edit)["scenes"], json!([]));
}

#[test]
fn impossible_simulator_state_cannot_emit_an_invalid_status_frame() {
    let query = frame(Scope::Include, 0xb6, &[0]);
    for count in [17, 255] {
        let mut sim = Simulator {
            count,
            sequence: 255,
            ..Simulator::default()
        };
        assert!(sim.exchange(Scope::Include, &query).is_err());
        assert_eq!(sim.sequence, 255);
    }
}

#[test]
fn partial_packet_values_cannot_render_or_answer_as_complete_telemetry() {
    // The fields are public, so callers may supply a packet without Scope::decode.
    for (cmd, min, _) in COMMANDS {
        for len in 0..min {
            let packet = Packet {
                cmd,
                payload: Some(vec![0; len]),
            };
            assert!(packet.web().get("info").is_none());
            assert!(packet.cli(&[]).get("info").is_none());
            assert!(!packet.answers(0xb6));
        }
        if cmd > 0xb6 {
            let prefix = Packet { cmd, payload: None };
            assert_ne!(prefix.web()["ack"], true);
            assert_eq!(prefix.cli(&[0xf0, cmd])["ack"], false);
        }
    }
}

#[test]
fn replies_match_only_their_request_and_never_an_echo() {
    for cmd in 0..=u8::MAX {
        let short = Packet { cmd, payload: None };
        for request in 0..=u8::MAX {
            assert_eq!(
                short.answers(request),
                request == cmd && (0xb0..=0xb5).contains(&cmd),
                "short {cmd:02X}, request {request:02X}"
            );
        }
    }
    for (cmd, min, max) in COMMANDS {
        for len in min..=max {
            let full = Packet {
                cmd,
                payload: Some(vec![0; len]),
            };
            for request in 0..=u8::MAX {
                assert_eq!(
                    full.answers(request),
                    cmd == 0xb9 && request == 0xb6,
                    "full {cmd:02X}, length {len}, request {request:02X}"
                );
            }
        }
    }
}
