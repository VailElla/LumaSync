// SPDX-License-Identifier: Apache-2.0
use lumasync::{
    direct::{manufacturer, Command::*, Output},
    wire::{hex, maxim, parse, read_panel},
};

const LAMP: Output = Output {
    id: [0x12, 0x34, 0x56],
    group: 1,
};

#[test]
fn white_light_packets_match_independent_examples() {
    for (intent, data) in [
        (Pair, "FFFFFFFE101234560100"),
        (On, "12345601410001010000"),
        (Off, "12345601420001010000"),
        (Dim(0), "12345601430001000000"),
        (Dim(5), "12345601430001000500"),
        (Temperature(4600), "12345601460001320000"),
        (Temperature(6500), "12345601460001640000"),
    ] {
        let packet = LAMP.packet(7, intent).unwrap();
        assert_eq!(hex(&packet), format!("13FF4E007F6D3F650705{data}"));
        assert_eq!(manufacturer(&packet).unwrap(), &packet[4..]);
    }
}

#[test]
fn temperature_steps_are_floored_and_boundaries_saturate() {
    for k in 0..=u16::MAX {
        let packet = LAMP.packet(0, Temperature(k)).unwrap();
        assert_eq!(packet[17], ((k.clamp(2700, 6500) - 2700) / 38) as u8);
        manufacturer(&packet).unwrap();
    }
    for n in 0..=255 {
        let result = LAMP.packet(n, Dim(n));
        if n <= 100 {
            let packet = result.unwrap();
            assert_eq!(packet[8], n);
            assert_eq!(packet[18], n);
            manufacturer(&packet).unwrap();
        } else {
            assert!(result.is_err());
        }
    }
}

#[test]
fn relay_accepts_exactly_one_supported_element() {
    let original = LAMP.packet(7, Dim(5)).unwrap();
    for i in 0..original.len() {
        assert!(manufacturer(&original[..i]).is_err());
    }
    let mut twice = original.clone();
    twice.extend_from_slice(&original);
    assert!(manufacturer(&twice).is_err());
    for offset in [0, 1, 2, 3, 4, 5, 6, 7, 9, 14, 15, 16, 17, 18, 19] {
        let mut modified = original.clone();
        modified[offset] ^= 0x80;
        assert!(manufacturer(&modified).is_err());
    }
    let mut extended = original.clone();
    extended[14] = 0xa1;
    assert!(manufacturer(&extended).is_err());
    let mut pair = LAMP.packet(7, Pair).unwrap();
    pair[13] = 0xff;
    assert!(manufacturer(&pair).is_err());
}

#[test]
fn panel_replay_targets_the_lamp_group_and_only_changed_fields() {
    let examples = [
        (
            "F0BE080102010A01052E0712",
            vec![On, Temperature(4600), Dim(5)],
        ),
        ("F0BE080102020A01054104EB", vec![Temperature(6500)]),
        ("F0BE080102030A000541016C", vec![Off]),
        ("F0BE080102010A01282B048B", vec![Temperature(4300)]),
        ("F0BE080102020A01342A023A", vec![Dim(52)]),
    ];
    for (event, expected) in examples {
        let mut panel = read_panel(&parse(event).unwrap()).unwrap();
        assert_eq!(panel.group, 10);
        assert_eq!(panel.commands(), expected);
        for command in panel.commands() {
            let packet = LAMP.packet(panel.seq, command).unwrap();
            assert_eq!(packet[13], 1);
            assert_eq!(packet[8], panel.seq);
        }
        panel.on = false;
        panel.changed = 7;
        assert_eq!(panel.commands(), vec![Off]);
        panel.changed = 6;
        assert!(panel.commands().is_empty());
    }
}

#[test]
fn panel_preserves_every_percent_including_zero_independently_of_power() {
    for level in 0..=100 {
        let mut event = [0xf0, 0xbe, 8, 1, 2, level, 10, 1, level, 46, 2, 0];
        event[11] = maxim(&event[..11]);
        let panel = read_panel(&event).unwrap();
        assert_eq!(panel.commands(), [Dim(level)]);
        let packet = LAMP.packet(level, panel.commands()[0]).unwrap();
        assert_eq!(
            &manufacturer(&packet).unwrap()[10..],
            &[0x43, 0, 1, 0, level, 0]
        );
    }
}
