# Handheld panel to continuous light

LumaSync targets **continuous lights**. A user turns a dial on a handheld controller, LumaSync receives the changed settings and forwards them to a separately selected light. LumaFlash owns firmware changes, camera exposure, flash groups and shooting synchronization. LumaSync owns discovery, light output, scene editing and optional panel input. The exposure reference code and test fixtures are for development only. Preserve older studio files when upgrading.

The requested workflow starts on the X3 Pro and targets a GC150 continuous light. This is a product requirement. Device compatibility and optical output remain unverified. The first test must establish that events from the panel reach the phone. The second must establish that a lamp changes in response. Passing one does not imply the other.

## Panel input v1

Use an independent Bluetooth connection to the panel. Subscribe to notifications on `FEC8` under service `FEC0`, using the standard Bluetooth base UUID. An optional status read writes `F0 B6 01 00 D8` to `FEC7`. No other writes are needed on the input connection. An earlier device returned status and real-time echoes. Neither response is a panel change.

The firmware-side interface defines a 12-byte event. These fields are distinct from generic SerialBridgeV1 output.

| Bytes | Meaning |
| --- | --- |
| 0–3 | `F0 BE 08 01`, with length 8 and version 1 |
| 4 | Model family 1–5 in C, S, N, F, O order |
| 5 | Sequence, advancing modulo 256 |
| 6 | Input group 0–15, with A–E at 10–14 |
| 7 | Power 0 or 1 |
| 8 | Brightness 0–100 percent |
| 9 | Temperature in hundreds of kelvin, 18–100 |
| 10 | Changed fields. Bits 0, 1 and 2 indicate power, brightness and temperature respectively |
| 11 | CRC-8/MAXIM-DOW over bytes 0–10 including `F0` |

Synthetic contract examples from the firmware interface, without pairing data, are shown below.

```text
F0 BE 08 01 02 01 0A 01 05 2E 07 12
F0 BE 08 01 02 02 0A 01 05 41 04 EB
F0 BE 08 01 02 03 0A 00 05 41 01 6C
```

A separate firmware replay produced `F0 BE 08 01 02 01 0A 01 28 2B 04 8B` for 4300 K and `F0 BE 08 01 02 02 0A 01 34 2A 02 3A` for 52% brightness at the serial output boundary. The replay did not cover the Bluetooth module or optical output. Ignore a two-byte `F0 BE` acknowledgement.

Bind one input group to a separate output. Ignore unbound groups, malformed events, duplicates and status/echo messages (`B9` and `BA`). A disconnect discards the binding, queued changes and partial frames. Reconnecting must not replay a previous change. Never feed the output back to the input.

## Hardware evidence

An independent device observation recorded a query (`F0 B6 01 00 D8`) and two real-time writes (`F0 B1 06 40 0A 01 05 2E 01 32` and `F0 B1 06 40 0A 01 05 41 01 70`). All three checksums include the starting byte. Both writes received `F0 B1` and a matching status echo. The external lamp did not visibly change. This confirms framing on that controller only. It does not establish that other controllers share its units, nor that relaying through that controller operates the lamp.

For the documented controller scale, the light output translates brightness as a percentage and temperature in 100 K steps. The output address and mode belong to the selected target. Only use that scale when the target supports those units. A command acknowledgement means the controller received a message. Visual verification still requires the actual lamp.

[Transport details](BLE-TRANSPORT-SPEC.md) · [Open interoperability questions](https://github.com/VailElla/LumaSync/issues/2)
