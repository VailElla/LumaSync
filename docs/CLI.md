# Desktop CLI

Use `.\LumaSync.exe` in Windows PowerShell. On macOS, the signed application launcher forwards command-line arguments to its bundled universal helper. For the examples below, substitute the executable's full path or define this shell function.

```sh
lumasync() { /Applications/LumaSync.app/Contents/MacOS/LumaSync "$@"; }
lumasync --json version
lumasync --json devices
lumasync --json status
```

No GUI is required for simulation, direct serial I/O or frame tools. Running the Windows launcher without arguments opens the interface at `http://127.0.0.1:43167/`. The `serve` command starts only the local server. Stop it with Ctrl+C. Launch the installed app normally on macOS to use the native window.

## Agent interface

Place `--json` anywhere. Each completed operation prints one UTF-8 JSON object to stdout, with exit 0 and `{"ok":true,"result":…}` for success or exit 2 and `{"ok":false,"error":"…"}` for invalid input or operation failure. A server prints its startup result and stays running. Commands accept decimal integer fields, `on/off`, `true/false` or `1/0` for booleans, and hexadecimal bytes without `0x` prefixes for frames. Quote a name containing spaces.

The native window, browser interface and CLI share the same local studio by default. Run `lumasync --json settings continuous=on` and `lumasync --json dim 40` with **Adjust** open to edit the local draft. The CLI reports `device: mock` for a local protocol exercise. The CLI requests delivery only with `--live` or with `--send` for a standalone serial write or Windows advertisement. Edits to different fields merge. A stale edit to the same field refreshes the view and reports a conflict. The UI normally refreshes within about one second. Commands finish independently of the UI. Use `--state FILE` to isolate a test studio across invocations, or `--state :memory:` for one disposable invocation. `LUMASYNC_STATE` overrides the default path for processes started with that environment. The default is `%APPDATA%\LumaSync\studio-v1.json` on Windows and `~/Library/Application Support/LumaSync/studio-v1.json` on macOS.

## Pairing and direct white light

In **Devices**, choose **Pair at power-on**. On iOS and macOS this uses experimental foreground Bluetooth advertising. The [mobile address and pairing fields](specs/BLE-TRANSPORT-SPEC.md#mobile-wire-evidence-and-specification-gap-12-14) are unverified. For an optional relay, open **Settings → Start relay** on a Mac or Windows computer with Bluetooth LE peripheral support, then choose **Pair via computer** on the Apple client. Keep the host window open and pair the operating systems if prompted. Mac uses the experimental format, Windows the manufacturer format. Bluetooth link pairing is separate from lamp pairing.

1. Select a lamp group if needed. Leave only the intended lamp powered, switch it off and on, then tap **Pair** immediately.
2. Try 5% brightness, or try 10% if the lamp was already dim. Only save a group after observing a real brightness change. If nothing changes, retry during power-on and check support for [these packets](specs/BLE-TRANSPORT-SPEC.md#white-light-packets).
3. Drag a slider for live changes. Releasing it commits the final value. **Send brightness & temperature** sends both values, for example after loading a saved scene. Power uses separate commands. A dim level of zero does not send a power-off command.
4. To use a dial, open **Link a handheld controller**, connect a compatible handheld, select its **input** group and choose **Start following**. Choose **Stop following** to stop. The lamp group is independent of the handheld group.

The transmitter ID and verified groups stay in local app or browser storage. Use the same device and browser profile again. Erasing site data loses the pairing information. Forgetting a group only clears the local saved association.

### Control a saved group from the desktop CLI

Open the saved group in the app, expand **Desktop controls** and allow local command line control. On either desktop, run one live command at a time. Wait for its ID to appear in `result.last.id` with terminal status `advertised` before sending the next. This is a radio completion report. The lamp does not reply.

```sh
lumasync --json devices
lumasync --json --live direct dim 5
lumasync --json bridge status
lumasync --json --live direct cct 4600
lumasync --json bridge status
```

A shared transmitter appears as `{"id":"live","protocol":"ProfileE"}`. Use `--live direct on` or `--live direct off` to switch power. Pairing always requires a separate explicit action. A conventional SerialBridgeV1 command will not be routed to this transmitter. Changing lamp groups or disconnecting stops sharing. Reopening a group starts a new session. A pending command stays with its original session and expires after eight seconds or four seconds without a heartbeat. `expired` means the app never picked it up. With `unknown` the session ended or timed out after dispatch, so check the lamp before retrying. UI windows and `--live direct` use the same sequence counter.

### Encode a packet or send it from Windows

`direct ID GROUP SEQ ACTION` accepts a three-byte transmitter ID in hexadecimal, a decimal lamp group 0–255 and a starting sequence 0–255. Use a different ID for each independent controller. The ID below is fictitious. The examples are offline by default on both desktops.

```sh
lumasync --json direct 123456 1 7 pair
lumasync --json direct 123456 1 8 dim 5
lumasync --json direct 123456 1 9 cct 4600
lumasync --json direct 123456 1 10 follow A F0BE080102020A01342A023A
lumasync --json direct 123456 1 11 off
```

Actions are `pair`, `on`, `off`, `dim 0..100`, `cct 2700..6500` in kelvin, or `follow INPUT_GROUP EVENT_HEX`. Input groups are decimal 0–15, with letters A–F accepted for 10–15. A complete [panel event](specs/PANEL-LINK.md) on the selected group yields zero to three advertising elements. The offline command is stateless. A caller feeding it a stream must handle fragmentation and duplicates, as the graphical client does.

The result gives `packets` as complete hexadecimal AD elements, `nextSequence` for the next command, and status `encoded` or `ignored`. On Windows, `lumasync --json direct status` checks the local adapter. Add `--send` to a packet command to actually transmit from that adapter. Use the same ID and group as the lamp pairing. An error partway through a batch does not undo signals already sent. Keep the computer close to the lamp and check the actual light. No standalone command starts a relay.

## Connected controllers

`devices` returns an empty list until a desktop window shares its current output. To connect, choose **Devices → Find nearby devices**, select the controller and choose **Read status**. Under **Advanced controller settings**, turn on **Allow desktop command line control** and confirm. A custom bridge can also be opened from **Connect a controller** with its documented settings.

```sh
lumasync --json devices
lumasync --json --live bridge query
lumasync --json bridge status
```

For an automatically detected controller, the live status query includes query type zero, `F0B60100D8`. Manual bridges use a zero-length query. Match the queued request ID with `result.last.id` in bridge status. An acknowledgement confirms receipt by the controller. Actual light output needs a physical check.

## Continuous light, FX and timeline

```sh
lumasync --json settings continuous=on
lumasync --json light mask=1 gid=0 on=on dim=40 cct=50 mode=0
lumasync --json dim 24
lumasync --json cct 62
lumasync --json hsi hue=256 sat=80
lumasync --json fx fx=2 variant=1
lumasync --json timeline add ms=500 fade=on dim=15
lumasync --json timeline add ms=1000 wait=on dim=40
lumasync --json timeline list
lumasync --json timeline play
lumasync --json timeline pause
lumasync --json timeline stop
lumasync --json timeline remove 1
lumasync --json mock query
```

Light and FX fields use raw bridge bytes except for hue (0–360°) and the power switch. Scale depends on the target. With the [documented controller mapping](specs/PANEL-LINK.md), `dim=5` is 5% and `cct=46` means 4600 K. Set `mask`, `gid`, `mode` and `on` for the intended output before using the `dim` and `cct` shortcuts. Steps inherit the current light fields and can override them. Durations run from 5 to 327675 ms in 5 ms increments. Up to 16 steps use zero-based indices. `timeline write INDEX` writes an existing step. A live `play` controls the program already on the controller. Removing a local step does not erase device memory.

## Presets

```sh
lumasync --json preset save "Window key"
lumasync --json preset confirm TOKEN
lumasync --json preset list
lumasync --json preset load "Window key"
lumasync --json preset delete "Window key"
lumasync --json preset cancel
```

Replace `TOKEN` with the `result.token` from the immediately preceding save or delete request. A fresh request replaces the previous token. Switching scenes, editing the studio or cancelling invalidates it. Repeating save never confirms. `mock reset confirm` resets the entire selected studio, including scenes. Use it only on disposable state.

## Protocol and devices

```sh
lumasync --json --scope include frame encode B6
lumasync --json --scope include frame decode F0B60025
lumasync --json --scope include frame loop F0B60025
lumasync --json panel decode F0BE080102010A01282B048B
lumasync --json profile C 010203
lumasync --json mock devices
lumasync --json mock status
lumasync --json bridge status
```

`frame encode CMD [PAYLOAD]`, `decode HEX` and `loop HEX` use SerialBridgeV1. Simulation defaults to `--scope include`. [Captured bridge requests](specs/BLE-TRANSPORT-SPEC.md#captured-controller-frames-and-b1-units) use this scope. For B0–B6 the decoder preserves the original payload and names the fields in `info`. Missing optional fields are `null`, distinct from zero. Durations are raw 5 ms ticks. B1 exposes six numeric bytes (targetMask, chGrp, powerOn, dim, cct, mode). Only B0–B6 allow two-byte ACKs. Select `exclude` to omit F0 from CRC-8. `profile B` and `profile C` wrap independently supplied bodies. `Legacy` expects five body bytes. `E` expects sequence, three UUID bytes, group, command and five data bytes. `A` and `D` accept already authenticated Proxy PDUs without generating or validating vendor-specific encryption. Never pass keys in command arguments.

`panel decode` reads a complete handheld change event offline. This example returns group 10, brightness 40 and temperature 43 (4300 K). It never transmits a frame. `mock devices` explicitly lists the isolated test fixture.

The desktop window owns the shared connection. The CLI uses the scope already selected there. `--live` also routes `light`, `dim`, `cct`, `hsi`, `fx`, `timeline add|write|play|pause|stop` and `frame send HEX`. A queued response contains a request ID. Match it to `result.last.id`. `queued`, `dispatched` and `written` do not imply hardware acknowledgement. `acknowledged` requires the corresponding ACK or B9 telemetry. `expired` means the command was never dispatched. `unknown` means delivery cannot be confirmed. Do not automatically retry an uncertain pulse. Only one outstanding request is allowed because short ACKs contain no sequence number.

For direct, exclusive serial access with the GUI disconnected from that port, use `lumasync --json serial PORT FRAME_HEX --scope include --send`, replacing the port and CRC scope with verified values. Windows accepts `COMn` and macOS accepts `/dev/cu.*`. The link uses 115200 8N1. The raw frame must be a valid B0–B6 host command. A direct serial timeout can occur after transmission.

## Development reference for older studios

The original exposure and group operations remain available to test existing data. These commands never drive a lamp or fire a flash.

```sh
lumasync --json settings active=6 ttl=standard low=off overdrive=off
lumasync --json group A enabled=on mode=M manual=40 lamp=on
lumasync --json group B mode=TTL fec=-4
lumasync --json shot B standard=144 direct=160 phase=main applied=off
lumasync --json tcm B
```

- `settings` accepts `active=1..9`, `ttl=standard|directEV`, `radioID`, `channel`, `language=auto|en|zh`, and the switches `low`, `overdrive`, `modeling`, `continuous`, `third` and `standardOnly`.
- Group labels follow `ABCDEF123`. Manual levels are signed tenths below full power. The simulator supports −10 to 130 with both range extensions enabled. The initial range is 0 to 80. Changing limits clamps manual levels immediately.
- `shot` accepts evaluated `standard` energy and/or raw `direct` metering in 0–255. Optional `fec` is signed APEX-8, defaulting to the group's setting. `applied=on` means the camera already compensated the direct reading. Only `phase=main` updates TCM history. `preflash`, `cancel` and `invalid` leave it intact. These are simulated shot inputs. No hardware flash is fired.
- `group A` reads the current group. `tcm A` fails when no applicable exposure exists. Group targets remain local pending the group-to-device mapping in [issue #2](https://github.com/VailElla/LumaSync/issues/2).
