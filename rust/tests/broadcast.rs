// SPDX-License-Identifier: Apache-2.0
use lumasync::{
    direct::{decode_mobile, manufacturer, mobile, Command::*, Output},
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
fn experimental_uuid_vectors_are_ordered_and_reversible() {
    // Synthetic fixtures for the proposal, not captured lamp traffic.
    for (command, expected) in [
        (Pair, [0xdfff, 0xdefe, 0x3212, 0x7637, 0x2005]),
        (On, [0x1412, 0x2157, 0x2043, 0x2102, 0x2004]),
        (Off, [0x1412, 0x2157, 0x2040, 0x2102, 0x2004]),
        (Dim(5), [0x1412, 0x2157, 0x2041, 0x2002, 0x2001]),
        (Temperature(4600), [0x1412, 0x2157, 0x2044, 0x1202, 0x2004]),
        (Temperature(6500), [0x1412, 0x2157, 0x2044, 0x4402, 0x2004]),
    ] {
        let packet = LAMP.packet(7, command).unwrap();
        let list = mobile(&packet).unwrap();
        assert_eq!(list[..4], [0x004e, 0x807f, 0x2000, 0x0507]);
        assert_eq!(list[4..], expected);
        assert_eq!(decode_mobile(list).unwrap(), packet);
    }
    for seq in 0..=255 {
        for command in [
            Pair,
            On,
            Off,
            Dim(seq % 101),
            Temperature(2700 + 38 * u16::from(seq % 101)),
        ] {
            let packet = LAMP.packet(seq, command).unwrap();
            assert_eq!(decode_mobile(mobile(&packet).unwrap()).unwrap(), packet);
        }
    }
}

#[test]
fn uuid_transport_rejects_ambiguous_or_unsupported_input() {
    let mut packet = LAMP.packet(0, Dim(4)).unwrap();
    let list = mobile(&packet).unwrap();
    assert_ne!(list[2], 0x2000); // 4 XOR 0x2004 would duplicate the reference

    // Changing the high bits of both reference and payload preserves the
    // decoded command, but moves it outside the experimental profile.
    for mask in [0x1000, 0x3000] {
        let mut invalid = list;
        invalid[2] ^= mask;
        for word in &mut invalid[4..] {
            *word ^= mask;
        }
        assert!(decode_mobile(invalid).is_err());
    }
    for (index, value) in [(0, 0), (1, 0), (2, 0x20fc), (3, 0), (5, list[4]), (6, 0xff)] {
        let mut invalid = list;
        invalid[index] = value;
        assert!(decode_mobile(invalid).is_err());
    }
    assert!(mobile(&packet[..19]).is_err());
    packet[18] = 101;
    assert!(mobile(&packet).is_err());
    packet[14] = 0xa1;
    assert!(mobile(&packet).is_err());
}

#[test]
fn panel_preserves_every_percent_including_zero_independently_of_power() {
    for level in 0..=100 {
        let mut event = [0xf0, 0xbe, 8, 1, 2, level, 10, 1, level, 46, 2, 0];
        event[11] = maxim(&event[..11]);
        let panel = read_panel(&event).unwrap();
        assert_eq!(panel.commands(), [Dim(level)]);
        let packet = LAMP.packet(level, panel.commands()[0]).unwrap();
        assert_eq!(decode_mobile(mobile(&packet).unwrap()).unwrap(), packet);
        assert_eq!(
            &manufacturer(&packet).unwrap()[10..],
            &[0x43, 0, 1, 0, level, 0]
        );
    }
}

#[test]
fn invalid_panel_snapshots_never_generate_lamp_commands() {
    let original = read_panel(&parse("F0BE080102010A01052E0712").unwrap()).unwrap();
    for value in 0..=u8::MAX {
        let mut p = original;
        p.model = value;
        assert_eq!(!p.commands().is_empty(), (1..=5).contains(&value));
        p = original;
        p.group = value;
        assert_eq!(!p.commands().is_empty(), value <= 15);
        p = original;
        p.dim = value;
        assert_eq!(!p.commands().is_empty(), value <= 100);
        p = original;
        p.cct = value;
        assert_eq!(!p.commands().is_empty(), (18..=100).contains(&value));
        p = original;
        p.changed = value;
        assert_eq!(!p.commands().is_empty(), (1..=7).contains(&value));
    }
}

#[test]
fn panel_power_and_change_mask_select_only_the_requested_fields() {
    let mut panel = read_panel(&parse("F0BE080102010A01052E0712").unwrap()).unwrap();
    for (mask, on, off) in [
        (1, vec![On], vec![Off]),
        (2, vec![Dim(5)], vec![]),
        (3, vec![On, Dim(5)], vec![Off]),
        (4, vec![Temperature(4600)], vec![]),
        (5, vec![On, Temperature(4600)], vec![Off]),
        (6, vec![Temperature(4600), Dim(5)], vec![]),
        (7, vec![On, Temperature(4600), Dim(5)], vec![Off]),
    ] {
        panel.changed = mask;
        panel.on = true;
        assert_eq!(panel.commands(), on);
        panel.on = false;
        assert_eq!(panel.commands(), off);
    }
}

#[test]
fn relay_and_mobile_reject_partial_and_joined_elements_for_every_intent() {
    for intent in [Pair, On, Off, Dim(100), Temperature(6500)] {
        let packet = LAMP.packet(255, intent).unwrap();
        for end in 0..packet.len() {
            assert!(manufacturer(&packet[..end]).is_err());
            assert!(mobile(&packet[..end]).is_err());
        }
        for extra in [vec![0], packet.clone()] {
            let joined = [packet.clone(), extra].concat();
            assert!(manufacturer(&joined).is_err());
            assert!(mobile(&joined).is_err());
        }
    }
}

#[test]
fn experimental_uuid_encoding_is_repeatable_and_rejects_unrepresentable_addresses() {
    let packet = LAMP.packet(255, Dim(4)).unwrap();
    let words = mobile(&packet).unwrap();
    assert_eq!(words[2], 0x2004);
    assert_eq!(mobile(&packet).unwrap(), words);
    assert_eq!(decode_mobile(words).unwrap(), packet);

    // The first address word XOR zero always duplicates the reference.
    let output = Output {
        id: [0, 0, 1],
        group: 1,
    };
    let packet = output.packet(0, On).unwrap();
    assert!(manufacturer(&packet).is_ok());
    assert!(mobile(&packet).is_err());
}
