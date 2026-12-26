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

The native window, browser interface and CLI share the same local studio by default. Run `lumasync group A manual=40` with the window open to see group A change to 1/16. Edits to different fields merge. A stale edit to the same field refreshes the view and reports a conflict. The UI normally refreshes within about one second. Commands finish independently of the UI. Use `--state FILE` to isolate a test studio across invocations, or `--state :memory:` for one disposable invocation. `LUMASYNC_STATE` overrides the default path for processes started with that environment. The default is `%APPDATA%\LumaSync\studio-v1.json` on Windows and `~/Library/Application Support/LumaSync/studio-v1.json` on macOS.

## Groups and exposure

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

Light and FX fields use raw bridge bytes except for hue (0–360°) and the power switch. A raw CCT value is not a Kelvin reading. Steps inherit the current light fields and can override them. Durations run from 5 to 327675 ms in 5 ms increments. Up to 16 steps use zero-based indices. `timeline write INDEX` writes an existing step. A live `play` controls the program already on the controller. Removing a local step does not erase device memory.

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
lumasync --json profile C 010203
lumasync --json mock status
lumasync --json bridge status
```

`frame encode CMD [PAYLOAD]`, `decode HEX` and `loop HEX` use SerialBridgeV1. Simulation defaults to `--scope include`. Select `exclude` to omit F0 from CRC-8. `profile B` and `profile C` wrap independently supplied bodies. `Legacy` expects five body bytes. `E` expects sequence, three UUID bytes, group, command and five data bytes. `A` and `D` accept already authenticated Proxy PDUs without generating or validating vendor-specific encryption. Never pass keys in command arguments.

To share a physical bridge, connect it in **Devices**, choose its CRC scope and enable **Allow CLI on this connection** for that session. Then run `lumasync --json --live bridge query` and `lumasync --json bridge status`. The GUI owns the connection. The CLI uses the scope already selected there. `--live` also routes `light`, `dim`, `cct`, `hsi`, `fx`, `timeline add|write|play|pause|stop` and `frame send HEX`. A queued response contains a request ID. Match it to `result.last.id`. `queued`, `dispatched` and `written` do not imply hardware acknowledgement. `acknowledged` requires the corresponding ACK or B9 telemetry. `expired` means the command was never dispatched. `unknown` means delivery cannot be confirmed. Do not automatically retry an uncertain pulse. Only one outstanding request is allowed because short ACKs contain no sequence number.

For direct, exclusive serial access with the GUI disconnected from that port, use `lumasync --json serial PORT FRAME_HEX --scope include --send`, replacing the port and CRC scope with verified values. Windows accepts `COMn` and macOS accepts `/dev/cu.*`. The link uses 115200 8N1. The raw frame must be a valid B0–B6 host command. A direct serial timeout can occur after transmission.
