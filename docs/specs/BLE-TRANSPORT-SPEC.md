# BLE Transport & Bridge Protocol Specification (`LumaSync`)

> **Clean-Room Specification** — Status: Draft v0.1 (2026-12-25)
> Scope: Factual wire-level interoperability parameters, framing, checksums,
> and verification boundaries distilled for independent implementation.
> Contains NO GPL source code, NO decompiled dumps, and NO private device keys.

---

## 1. Security & Privacy Requirements

- Use standard OS Bluetooth APIs (`CoreBluetooth` on Apple platforms).
- Never persist, log, or upload raw BLE MAC addresses, private pairing keys, or external app database contents.
- Communicate only with user-owned hardware in compliance with local radio regulations.
- Adapter names in code and UI must follow the neutral profile IDs defined below (see [../compliance/NAMING-AND-TRADEMARK-GUIDE.md](../compliance/NAMING-AND-TRADEMARK-GUIDE.md)).

---

The [panel link](PANEL-LINK.md) defines a separate input connection. Its panel events must never be inferred from bridge status or broadcast echoes.

### Open interoperability questions for issue #2

* Panel input v1 supplies one group byte (0–15) and a shared sequence counter. No independent capture maps the six labels L1–L6 to those bytes, to B1 addresses or to advertising groups. Test six distinct synthetic groups independently. Keep one explicit input-to-output binding and require captures of each selection before assigning labels or routing to multiple destinations.
* The panel carries power, brightness and white temperature. There is no specified RGB layout or panel color event. B2 and B3 carry a two-byte hue and a raw saturation byte. The physical saturation scale for custom bridges remains open. Preserve raw bytes and reject unsupported color fields in typed requests.
* With an eight-bit counter, a previously unseen late event and a large forward gap can be indistinguishable. A short ACK also has no transaction number. Do not infer delivery from a previous request's partial frame or reuse an ambiguous session after a reply timeout.
* A fixed-size B8, B9 or BA report can contain the bytes `F0 B1` or even a whole panel event in its payload. A damaged length byte does not establish a new packet boundary. No capture distinguishes a truncated report followed by a short ACK from those same bytes inside the damaged report. Treat that region as untrusted for receipts and panel input, even across notifications.
* Starting a query or changing the selected group does not interrupt the byte stream. Finish framing any earlier packet without applying it to the new request or binding. An `F0` in a failed checksum position can begin a subsequent length- and CRC-checked report after byte loss. It cannot establish a short ACK.

## 2. Host ↔ Coprocessor Serial Bridge (`SerialBridgeV1`)

Used when an external BLE bridge or coprocessor interfaces with an embedded lighting controller host over UART.

- **Link**: `115200 bps`, `8N1`.
- **Frame Layout**: `[0xF0] [CMD:1] [LEN:1] [PAYLOAD:LEN] [CRC8:1]`
- **Short acknowledgement**: MCU → host only, `F0 CMD` for B0–B6, with no length or CRC. Receipt alone does not confirm execution. B8, B9 and BA always require the full length-framed message. Buffer a two-byte telemetry prefix in a stream and reject it as a standalone packet. A B6 ACK cannot supply status. Wait for a valid B9 before enabling discovered output.
- **Checksum**: Standard **CRC-8/MAXIM-DOW** (polynomial `0x31`, reflected `0x8C`, init `0x00`, xorout `0x00`). The documented bridge includes `F0`, CMD, LEN and every payload byte, in that order. Never include the checksum itself. A custom link must explicitly select `include` or `exclude` (CMD through payload only). Never infer scope by retrying a failed write.
- **Hard Safety Limit**: For extension commands `0xB0–0xBF`, enforce **`LEN <= 16`** (total frame `<= 20` bytes) to guarantee safe bounds inside fixed 22-byte receiver buffers.
- **Endianness**: Little-endian for all multi-byte integers (`u16le`).
- **Time Unit**: `1 tick = 5 ms`.

### Command Summary

| CMD | Direction | `LEN` | Fields | Purpose |
|---|---|---|---|---|
| `0xB0` | Host → MCU | `2–4` | `enable:1, target_mask:1, [sync_mode:1, [flash_mode:1]]` | Global enable (`bit0` timeline, `bit1` flash-sync, `bit2` UART push, `bit3` LED-only silent mode) and adapter mask |
| `0xB1` | Host → MCU | `6` | `target_mask:1, ch_grp:1, power_on:1, dim:1, cct:1, mode:1` | Real-time continuous-light control |
| `0xB2` | Host → MCU | `6` | `hue:u16le, sat:1, fx_grp:1, fx_sub:1, single_trig:1` | Real-time HSI/FX update or software single-pulse trigger |
| `0xB3` | Host → MCU | `12–14` | `step_idx:1, target_mask:1, gid:1, mode:1, dim:1, cct:1, hue:u16le, sat:1, dur_ticks:u16le, flags:1, [fx_grp:1, [fx_sub:1]]` | Write 16-step timeline entry (`flags`: `bit0` fade, `bit1` wait_trig) |
| `0xB4` | Host → MCU | `1–4` | `op:1, [preset_id:1, [loop_cnt:1, [total_steps:1]]]` | Timeline transport (`0` STOP, `1` PLAY, `2` PAUSE, `3` LOAD_STOP, `4` LOAD_PLAY) |
| `0xB5` | Host → MCU | `7–8` | `pulse_ticks:u16le, peak_dim:1, peak_cct:1, base_dim:1, base_cct:1, flags:1, [sync_gid:1]` | Flash-sync pulse configuration |
| `0xB6` | Host → MCU | `0–1` | `[query_type:1]` | Telemetry query (triggers `0xB9` response) |
| `0xB8` | MCU → Host | `9` | `fire_cmd:1, phase:1, target_mask:1, gid:1, dim:1, cct:1, pulse_ticks:u16le, mode:1` | Async shutter-sync pulse (`phase=1` rising peak, `phase=0` baseline restore) |
| `0xB9` | MCU → Host | `12` | `ver:1, enable:1, target_mask:1, sync_mode:1, tl_state:1, preset_id:1, cur_step:1, total_steps:1, flash_mode:1, focus_grp:1, fire_count:1, tx_seq:1` | Controller status telemetry |
| `0xBA` | MCU → Host | `12` | `step_idx:1, target_mask:1, gid:1, mode:1, dim:1, cct:1, hue:u16le, sat:1, fx_grp:1, fx_sub:1, flags:1` | Timeline step (`0–15`) or live control (`0xFF`) broadcast frame |

### Captured controller frames and B1 units

The [independent controller observations](PANEL-LINK.md#hardware-evidence) used service FEC0, write FEC7 and notify FEC8. These three requests distinguish the two scopes. Only the complete frames in the middle column were observed.

| Request | Captured bytes, including CRC | Calculated CRC if F0 were skipped |
| --- | --- | --- |
| Read status | `F0 B6 01 00 D8` | `A9` |
| On, 5%, 4600 K | `F0 B1 06 40 0A 01 05 2E 01 32` | `92` |
| On, 5%, 6500 K | `F0 B1 06 40 0A 01 05 41 01 70` | `D0` |

Both B1 writes received `F0 B1`. The lamp did not visibly change. The two samples establish only mask 40, group 0A, power 01, dim 05, CCT 2E/41 and mode 01 (hex). The documented controller uses percent and hundreds of kelvin. The [panel input ranges](PANEL-LINK.md#panel-input-v1) do not establish the full B1 output ranges. Other group codes, including the meanings of 50 and FF, need independent confirmation under [issue #2](https://github.com/VailElla/LumaSync/issues/2). Never expand an unknown group to all groups. Preserve all six bytes independently in raw decoding, including unknown power, mask and mode values. Do not derive them from studio radio or exposure settings.

### Synthetic framing fixtures

The following are offline checksum and field-order tests, without evidence of delivery. The last column replaces only the final byte for the alternate scope. B8 carries 20 ticks (100 ms). BA uses the live marker FF and hue 256.

| Full frame with sync covered | CRC excluding sync |
| --- | --- |
| `F0 B0 02 07 40 50` | `F6` |
| `F0 B2 06 00 01 32 01 02 00 7E` | `DE` |
| `F0 B3 0C 00 40 0A 01 05 2E 00 01 32 64 00 03 36` | `6A` |
| `F0 B4 01 00 97` | `E6` |
| `F0 B5 07 14 00 64 41 05 2E 01 1B` | `B4` |
| `F0 B6 00 25` | `A8` |
| `F0 B8 09 02 01 40 0A 64 41 14 00 01 40` | `B6` |
| `F0 B9 0C 02 07 40 00 01 00 00 01 00 0A 02 03 45` | `19` |
| `F0 BA 0C FF 40 0A 01 05 2E 00 01 32 01 02 03 FE` | `A2` |

---

## 3. Pluggable BLE Lighting Profiles

The shared Rust core tests envelopes separately from radio delivery. The Swift reference adapter accepts an injected transport. These are the limits of the offline fixtures for [issue #2](https://github.com/VailElla/LumaSync/issues/2).

| Profile | Offline check | Still requires independent evidence |
| --- | --- | --- |
| A / D | 1828 → 2ADD, D notifications on 2ADE. Pass through only complete caller-supplied authenticated PDUs. | Destination, IV, sequence, key use and application envelopes. Do not generate Mesh test traffic. |
| B | ASCII `123456789` appends `C3 31`. Require a supplied full write UUID under the documented prefix. | Complete characteristic assignments and command bodies for each variant |
| C | Same body with prefix `55 AA` and suffix `37 4B`. Legacy body `01 02 04 08 10` appends XOR `1F`. | Command layouts, choice of C304/C305 per device and both full legacy UUID suffixes |
| E | The white-light reference examples below locate values within the five data bytes. The company ID is separate from the 16 bytes. | Other command bodies, mobile addressing, pairing, carry behavior and optical response. Observations alone are read-only. |

### `ProtocolProfileA` — Encrypted Mesh Proxy & ADV Bearer

- **Transport**: SIG Mesh Proxy GATT service (`0x1828`, write `0x2ADD`) and ADV Bearer (`AD Type 0x2A`).
- **Security / Integrity**: AES-128 CCM/CMAC + `CRC-8/MAXIM-DOW`.
- **Pulse Trigger Strategy**: Single-shot flash trigger command `0xF7` (`0x01` arm / `0x02` fire) or single-packet broadcast `0xF0`.
- **Timeline / Control Opcodes**: Control set `0xFE/F0–F5/F7–FA/FC/FD`; native sequence programming opcodes `0x0E`, `0x0F`, `0x10`.

### `ProtocolProfileB` — Plaintext GATT + CRC-16/XMODEM

- **Transport**: GATT service `0xFEE9` (write/notify characteristics under UUID base `d44bc439-...00/01`).
- **Integrity**: Unencrypted payload + little-endian **CRC-16/XMODEM** computed over body only.
- **Pulse Trigger Strategy**: Pre-stage CCT (`0x1002`) in dark baseline, emit single 19-byte luminance pulse (`0x1001`) on trigger edge.
- **Coverage**: Three profile variants spanning command family `0x1001–0x100B` and `0x0A01–0x0A02`.

### `ProtocolProfileC` — Framed `0x55 0xAA` + CRC-16/MODBUS (and Legacy 6B XOR)

- **Transport**:
  - Primary: GATT service `0xA002` (characteristics `0xC304` / `0xC305`).
  - Legacy: UART-style GATT UUIDs `6E400001` / `6E400002` (6-byte XOR framing).
- **Integrity**: Primary uses little-endian **CRC-16/MODBUS** excluding the `0x55 0xAA` sync header.
- **Pulse Trigger Strategy**: Command `0x01` (5-byte / 13-byte) transient peak pulse followed by baseline restore.
- **Known Edge Case**: Handle `hue = 256` explicitly as big-endian `0x01 0x00` (avoiding 8-bit truncation bugs observed in some client implementations). Supports custom strobe frequencies `1–24 Hz` and heartbeat `0x30`.

### `ProtocolProfileD` — Mesh Proxy with 4-Byte MIC & Unsegmented Luminance Pulse

- **Transport**: SIG Mesh Proxy (`0x1828` / `0x2ADD` / `0x2ADE`) and ADV Bearer (`0x2A`).
- **Security / Integrity**: AES-128 CCM/CMAC, 4-byte MIC Proxy Config, 10-byte Sum8 check, IV Index sync from Mesh Beacon.
- **Pulse Trigger Strategy**: Pre-stage CCT (`0x82`), emit 11-byte unsegmented luminance pulse (`0x8F`) with `0.1%` resolution.
- **Color Range**: CCT `2300–10000 K`, green/magenta tint `-10..+10`, HSI `0–360°`.
- **Key Import**: User must supply authorized NetKey/AppKey manually or through OS-approved secure file import. Never scrape other apps' private databases silently.

### `ProtocolProfileE` — Connectionless BLE Advertising Beacon

Two wire encodings have been observed and MUST be treated as distinct, non-interchangeable codecs:

1. **Manufacturer Data Encoding (`AD Type 0xFF`)**:
   - Company ID `0x004E`, 20-byte AD element containing this 16-byte manufacturer payload: `[7F 6D 3F 65][seq:1][05][uuid:3][grp:1][cmd:1][data:5]`.
   - Commands: pair `0x10`/`0x11` (within power-on pairing window), power `0x41`/`0x42`, dim `0x43` (`0–150%`), CCT `0x46` (step = `(K - 2700) / 38` covering `2700–6500 K`), HSI `0x4A`, FX `0xA0`/`0xB0`, turbo `0xA1`.
   - Pulse strategy: rising edge sends `0x46` + peak `0x43`; falling edge sends `0x43 = 0`.
2. **Mobile 16-bit Service UUID List Encoding (Observed Subset)**:
   - Observed from a paired mobile client as 9 × 16-bit Service UUIDs starting with `004E`, `807F`.
   - **Verified observations (2026-12-18)**: final dim reading `5%` matched repeated decoded frames; CCT endpoints `6500 K` and `4600 K` decoded to `0x46` steps `100` and `50`, matching `2700 + 38 * step`.
   - **Unverified / Open Items**: intermediate sliding values, arithmetic carry-over edge cases, radiometric light-output verification, and direct transmission from embedded trigger modules (unproven; do not assume support).

#### Mobile wire evidence and specification gap (#12, #14)

The independent 2026-12-18 phone observations used the UUIDs in reported order, each represented as a little-endian word. After the first two UUIDs, word 2 is a reference. For the last three words (indices 6, 7 and 8), XOR the high byte with the reference high byte and the low byte with the reference low byte plus 2, 3 and 4 respectively. Only reference low bytes through 251 are covered. The resulting command/value observations were brightness 5 and white-temperature steps 50 and 100. These are readings of the sender's controls.

The observation did **not** recover words 3–5, a pairing exchange, power commands or a rule for choosing the reference. No evidence identifies a writable lamp GATT service, local-name format or 128-bit lamp service. The manufacturer vectors below describe the available command semantics but cannot establish the mobile addressing layout. Keep any proposed extension explicitly experimental and separate from the observations. A round trip on invented addresses can establish internal consistency only.

#### Experimental mobile transmitter contract

This is a proposed interoperability test profile, distinct from the measured subset above. Use the existing validated white-light element as the common command representation, including on the encrypted relay. Only the final radio adapter selects the air format. Never place a manufacturer element in a UUID or name field.

* Words 0–2 are `004E 807F R`. Word 3 carries the sequence and version as `05ss`. Words 4–8 carry the two address words followed by the three command words from bytes 10–19 of the common element, read little-endian. XOR each with `R + i` for i = 0 through 4. This extends the observed tail pattern to the address as a hypothesis. The sequence/version placement and use of the manufacturer pairing and power bodies are also hypotheses.
* Pick the first reference starting at `0x2000` with low byte at most 251 and nine distinct words. Stop before `0x3000`. Reject unrepresentable commands. This local choice avoids both unobserved carries and duplicate service UUIDs. A retry of the same element must produce the same list.
* Publish only a foreground service UUID list. Keep pairing and saved-group confirmation explicit. Never automatically retry via another format or report lamp acknowledgement. Offer the computer route separately for compatibility.

#### White-light packets

The wire observations below are **interoperability fixtures**, not a claim that a specific lamp received them. A standalone reference encoder was exercised with the invented transmitter ID `12 34 56`, lamp group 1 and sequence 7. It returned 16 manufacturer bytes. An AD element prepends `13 FF 4E 00` (length excluding the length byte, type, and little-endian company ID). A platform advertising API that accepts the company ID separately receives `0x004E` and only the 16 bytes, exactly once.

| Intent | Manufacturer bytes |
| --- | --- |
| Pair during the lamp's power-on window | `7F 6D 3F 65 07 05 FF FF FF FE 10 12 34 56 01 00` |
| Switch on | `7F 6D 3F 65 07 05 12 34 56 01 41 00 01 01 00 00` |
| Switch off | `7F 6D 3F 65 07 05 12 34 56 01 42 00 01 01 00 00` |
| Set 5% | `7F 6D 3F 65 07 05 12 34 56 01 43 00 01 00 05 00` |
| Set 4600 K | `7F 6D 3F 65 07 05 12 34 56 01 46 00 01 32 00 00` |
| Set 6500 K | `7F 6D 3F 65 07 05 12 34 56 01 46 00 01 64 00 00` |

The pairing command addresses `FF FF FF FE` and carries the selected three-byte transmitter ID, lamp group and a final zero. It is an explicit user action. Later commands use that transmitter ID and group in bytes 6–9 of the manufacturer payload. This ID belongs to the control app, not a scanned device address. Reuse the local ID when the app restarts. Sequence advances per command modulo 256. Repeated transmissions of the same command keep its sequence.

Use the ordinary 0–100% range. Zero brightness and power-off are distinct commands. For white light, clamp to 2700–6500 K, subtract 2700 and divide by 38, discarding the remainder. For example, 3200 K gives step 13 and 5600 K gives step 76. The incoming panel value uses hundreds of kelvin, not steps. Keep the panel's source group separate from the lamp group. Translate only changed fields. An off event must not replay brightness or implicitly turn the lamp back on.

The lamp receives advertisements without a GATT connection. Starting an advertisement does not confirm pairing or light output. Require user confirmation of a visible response before saving a tested association. Never infer a lamp from a phone's service-UUID list. Require explicit user action to initiate [experimental mobile output](#experimental-mobile-transmitter-contract).


---

## 4. Direct-EV Wireless Group Attribute Contract (Reference)

For interoperable transmitters/receivers implementing the optional linear exposure model alongside standard legacy signaling:

- Attribute keys `0xE0–0xE5` sent over the standard 4-byte property envelope `[0xA9, group, key, value]` (zero conflict with legacy `0xB0–0xDF` range):
  - `0xE0` (group `0x50`): session header (`bits 7..4` version `0x1`, `bit 3` `cam_fec_applied`, `bit 2` 2nd-curtain, `bit 1` mixed-group mode, `bit 0` HSS/FP).
  - `0xE1` (group `0x50`): raw trigger state byte (pre-flash vs main exposure phase).
  - `0xE2` (group `0x0A–0x0E`): pre-flash reference energy (nominal `0xA0`, `8 units/EV`).
  - `0xE3` (group `0x0A–0x0E`): raw metered energy byte (`8 units/EV`).
  - `0xE4` (group `0x0A–0x0E`): signed APEX-8 group FEC (`int8`).
  - `0xE5`: active group mask on pre-flash (`group=0x50`), or 32-bit saturated effective energy byte on main exposure (`group=0x0A–0x0E`).
- All arithmetic and fallback behavior MUST obey Rules D1–D3 in [BUSINESS-RULES-SPEC.md](BUSINESS-RULES-SPEC.md).
