# Handheld panel to continuous light

LumaSync targets **continuous lights**. A user turns a dial on a handheld controller, LumaSync receives the changed settings and forwards them to a separately selected light. LumaFlash owns firmware changes, camera exposure, flash groups and shooting synchronization. LumaSync owns discovery, light output, scene editing and optional panel input. The exposure reference code and test fixtures are for development only. Preserve older studio files when upgrading.

The requested workflow starts on the X3 Pro and targets a GC150 continuous light. This is a product requirement. Device compatibility and optical output remain unverified. The first test must establish that events from the panel reach the client. The second must establish that a lamp changes in response. Passing one does not imply the other.

## Panel input v1

1. Use the [LumaFlash linked build](https://github.com/VailElla/LumaFlash/blob/8475c6114d33f223d0b2b89dc4cb6706e7819ccf/docs/X3PRO-LUMASYNC.md) for the matching handheld variant. In the desktop firmware screen, choose the LumaSync edition and run a simulated flash first. The standard 2026.12.27.1 update leaves panel events disabled.
2. Pair and test the lamp separately. In LumaSync, open the saved lamp group, choose **Link a handheld controller**, connect the handheld and select its input group.
3. With following stopped, change the modeling-light brightness on the handheld. Check that the displayed input changes. If it does not, check the selected group, firmware edition and Bluetooth connection.
4. Choose **Start following** and adjust brightness again. Verify the lamp itself changes. The input group and lamp group can have different numbers.

Use an independent Bluetooth connection to the panel. Subscribe to notifications on `FEC8` under service `FEC0`, using the standard Bluetooth base UUID. An optional status read writes `F0 B6 01 00 D8` to `FEC7`. No other writes are needed on the input connection. An earlier device returned status and real-time echoes. Neither response is a panel change.

The firmware-side interface defines a 12-byte event. These fields are distinct from generic SerialBridgeV1 output.

| Bytes | Meaning |
| --- | --- |
| 0–3 | `F0 BE 08 01`, with length 8 and version 1 |
| 4 | Model family 1–5 in C, S, N, F, O order |
| 5 | Sequence shared by all input groups, advancing modulo 256 per event |
| 6 | Input group 0–15, with numeric groups at 0–9 and A–F at 10–15 |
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

Bind one input group to a separate output. Valid changes on other groups advance the handheld sequence but never control the chosen lamp. If A sends sequence 2, B sends 3 through 255 then 0 and 1, the next A change at 2 is new. To recognize a full turn, accumulate observed forward steps of 1–127 between valid events. For an exact copy of the last selected event, require 255 steps of independent progress first. Otherwise a delayed copy after 129 steps could appear to complete a turn by bridging a gap of 127. This deliberately drops an identical repeat if the final intermediate notifications were lost. Once the preceding sequence is reached, even an old copy is indistinguishable from a genuine repeat. A whole turn lost in transit cannot be distinguished by sequence alone. Ignore malformed events, duplicates and status/echo messages (`B9` and `BA`). A disconnect discards the binding, queued changes and partial frames. Reconnecting must not replay a previous change. Never feed the output back to the input.

Keep notification history for the lifetime of the input connection. Pausing, changing the selected group or moving to another lamp discards partial frames and unsent changes. It does not open a new input connection. Remember complete events seen during preview and on other groups. A repeated power-on must not undo a later power-off, including across 255 → 0. Apply the same 255-step rule to delayed copies of earlier events. A new connection starts with empty history.

## Android session lifetime

Moving to the background, locking the screen and reopening the UI keep an active session and its binding intact. User stop ends both channels and cancels retries. A radio disconnect is different from hiding the UI. Retry only the previously selected peripheral, rediscover its services and subscribe again before accepting notifications. Treat the new link as a fresh connection. Keep following off until the user explicitly enables it again. Never persist a device address or restart a session after process death.

## Direct lamp route

The handheld is the input. Windows and Android publish the [manufacturer format](BLE-TRANSPORT-SPEC.md#white-light-packets). Apple clients can publish the [experimental short UUID format](BLE-TRANSPORT-SPEC.md#experimental-mobile-transmitter-contract) in the foreground or explicitly select a [Mac or Windows relay](../architecture/CROSS-PLATFORM.md#white-light-output-without-a-controller). Mac uses the same experimental format, Windows the manufacturer format. No `B1` write to the handheld is part of this route. A lamp must first be paired to the sender and its selected group.

For example, bind input A (10) to lamp group 1. The 4300 K touch event produces only command `46`, step 42 (4296 K on the wire). The 52% touch event produces only `43` with value 52. A power-off event produces only `42`. A combined change to on, 4600 K and 5% yields `41`, `46` step 50 and `43` value 5 in that order. Only lamp packets consume the lamp sequence number. The handheld sequence is used independently to suppress duplicate input.

Each new dial change gets its own eight-second delivery window. Coalescing an unsent field replaces that field and its deadline. It cannot extend an older field's lifetime or shorten a fresh power-off request. A change of lamp group also invalidates any pending pairing trial. Only the group that completed a brightness trial and received user confirmation can be saved.

### Temporary relay interruption on iOS

While the input and its binding remain active, the app may reconnect the selected relay to finish unsent changes within their original delivery windows. The new transport must complete the normal handshake. Never substitute a different relay or replay a submitted write after an uncertain result. Ending the session or losing the input discards the binding. Restoring a system-preserved session can recover the binding and duplicate history, never a queue of old commands.

## Hardware evidence

An independent device observation recorded a query (`F0 B6 01 00 D8`) and two real-time writes (`F0 B1 06 40 0A 01 05 2E 01 32` and `F0 B1 06 40 0A 01 05 41 01 70`). All three checksums include the starting byte. Both writes received `F0 B1` and a matching status echo. The external lamp did not visibly change. This confirms framing on that controller only. It does not establish that other controllers share its units, nor that relaying through that controller operates the lamp.

For the documented controller scale, the light output translates brightness as a percentage and temperature in 100 K steps. The output address and mode belong to the selected target. Only use that scale when the target supports those units. A command acknowledgement means the controller received a message. Visual verification still requires the actual lamp.

[Transport details](BLE-TRANSPORT-SPEC.md) · [Open interoperability questions](https://github.com/VailElla/LumaSync/issues/2)
