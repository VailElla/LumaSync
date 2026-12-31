# Business Rules Specification (`LumaSync`)

> **Clean-Room Specification** — Status: Draft v0.1 (2026-12-25)
> Scope: Product behavior, exposure math, persistence, clamping, group/preset
> policies, and control-surface rules. Contains NO implementation code.

---

## Product scope

The [panel and continuous-light workflow](PANEL-LINK.md) supersedes the original mixed product plan. The application starts disconnected, offers real device discovery and never represents an offline edit or test exchange as an operation on a lamp. Only show supported settings for a selected output. Preserve the two-step scene confirmation and stored preferences. The following transmitter, exposure and flash contracts remain for compatibility tests and existing local data. They are outside the end-user light controls.

### Live white-light adjustment

On a confirmed lamp or ready controller, moving a brightness or white temperature slider sends the first change immediately. While dragging, sample the latest target at a bounded rate. Release commits the latest value even if the output is busy. An identical value already sent or waiting need not be sent twice. A newer change replaces unsent values of the same field. Keep explicit actions and CLI receipts ordered. Changing the destination or disconnecting invalidates pending edits. Offline controls and timeline steps remain drafts.

Percentage controls include every integer from 0 through 100. Zero requests zero brightness and leaves the independent power setting alone. Raw controller fields retain their documented byte scale.

## 1. Core Architectural Principles

1. **Shared Rules, Relative Power**: All device classes share one canonical business-rule model and relative power representation (`1/1` down through extended low floors, plus optional overdrive above `1/1`).
2. **Uniform Controls**: Devices in the same class present consistent controls and terminology; cross-category actions (power, mode, group toggle, modeling lamp, presets) follow consistent interaction semantics.
3. **Model-Agnostic Transmitters**: During shooting, a transmitter emits **group targets only**. It must NOT identify, query, or require registering specific receiver lamp models.
4. **Object-Oriented Lighting Controls**: Brightness, color temperature (CCT), HSI, FX, and timeline/program controls are organized by **target lighting object**, not by manufacturer brand or transport protocol.

---

## 2. Persistence & Initial / Factory-Reset Defaults

| Setting | Initial / Factory-Reset Default | Persistence Across Reboot | Upgrade Preservation |
|---|---|---|---|
| Master low-power expansion (`LOW`) | **OFF** | Remember user choice | Preserve explicit choice |
| Master overdrive (`OD`) | **OFF** (single toggle only) | Remember user choice (including ON) | Preserve explicit choice |
| TTL transmit protocol | **Standard legacy** | Remember user choice | Preserve explicit choice |
| Direct-EV linear TTL protocol | Manual opt-in only | Remember user choice | Preserve explicit choice |
| Receiver protocol selection | **Automatic** | Remember Standard-only choice | Preserve independently of transmit protocol |
| Manual conversion step | **0.1 EV** | Remember third-stop choice | Preserve explicit choice |
| Built-in modeling lamp enhancements | **ON** (where hardware supports) | Remember user choice | Preserve explicit choice |
| Standalone continuous-light management | **OFF** (single master toggle; hide if inapplicable) | Remember user choice | Preserve explicit choice |

Additional rules:

- **Single Overdrive Toggle**: The master exposes **one** overdrive switch (never split into multiple remote overdrive tiers). Each receiver executes actual output within its own hardware limits and thermal/electrical protections.
- **No Forced Preset Recovery on Slot Reduction**: When a device profile trims preset slot counts (for small screens or ergonomics), pre-upgrade lighting presets do NOT need to be migrated, archived, or recovered. Valid device settings (radio ID/channel, protocol preference, `LOW`/`OD` toggles) MUST be preserved.

---

## 3. Confirmed Behavioral Decisions (D1–D3)

### D1 — Receiver Auto-Receive TTL Selection

For receivers supporting automatic protocol selection, evaluate **each shot event and each group independently**:

- Only standard TTL command present → apply **Standard**.
- Only Direct-EV linear TTL command present → apply **Direct-EV linear**.
- Both present in the same shot event for that group → prefer **Direct-EV linear**.
- Rules:
  - Select **exactly one** path per shot per group.
  - Never borrow a protocol value from a previous shot event.
  - Standard energy already includes exposure compensation (FEC). Apply FEC only to a Direct-EV meter reading that the camera has not compensated.
  - Retain an explicit **Standard-only** receiver setting for strict compatibility. Preserve this choice independently of the transmit protocol. Older settings without this preference keep automatic reception.
  - Mixed fleet guidance: when sharing a scene with unmodified or standard-only receivers, recommend switching the transmitter to Standard; auto-receive lamps do not need to switch manually.

### D2 — Transmitter-Authoritative Clamping (`LOW` / `OD`)

When toggling range limits on the master or app controller:

- Turning `LOW` **OFF** immediately clamps any manual group level below the standard floor back to that floor (example: `1/1024` → `1/256`).
- Turning `OD` **OFF** immediately clamps any manual group level above `1/1` back to `1/1`.
- UI readout and next emitted control request MUST stay synchronized.
- Other in-range group levels and group enable/disable states remain unchanged.
- Changing range settings MUST NOT pause groups, require re-enabling groups, or trigger a test flash.
- Multi-lamp groups: each receiver clamps independently to its own capability and protection limit — **never** throttle an entire group down to the weakest lamp in the group.

### D3 — TCM (TTL Convert to Manual)

- TCM uses the **most recent valid and applicable TTL main-exposure result** for the **same group**.
- The offline shot simulator defaults to main exposure when the phase is omitted.
- Half-press cancellations, pre-flash-only events and invalid exposures MUST NOT overwrite the stored result.
- TCM does not force a re-shoot and does not require a separate history screen.
- Strictly forbid cross-group leakage or double-counting FEC.
- If no valid TTL exposure record exists for that group, retain the profile's existing fallback behavior (do not fabricate an exposure value).
- Stored exposure records serve TCM only; they never substitute for a fresh TTL command.

---

## 4. Exposure & Scale Invariants (Direct-EV Linear Model)

To prevent historical 8-bit modular wraparound defects (where negative FEC underflows to full blast or positive FEC overflows to minimum output), all linear exposure calculations MUST use **signed integer arithmetic of at least 32 bits** with explicit saturation:

- **Linear TTL Scale**: `8 units / EV` (APEX-8 convention).
  - Nominal references: `0xC0 = 1/1`, `0xA0 = 1/16`, `0x80 = 1/256`, `0x70 = 1/1024`, `0x58 = 1/8192`.
- **Signed FEC Guard**:
  - When the camera body has already baked FEC into the metered energy (`cam_fec_applied == true`), the controller MUST NOT apply FEC again (`delta_fec = 0`).
  - When `cam_fec_applied == false`, apply signed FEC with clamping to `[0, 255]`.
- **Manual Power Scale**: `10 units / EV` (`0.1 EV` step; `0x00 = 1/1`, `0x50 = 1/256`, `0x64 = 1/1024`, `0x82 = 1/8192`).
- **Linear TCM Mapping**:
  - `m_01 = clamp(floor(((192 - eff_b0) * 10 + 4) / 8), 0, M_max)`
  - The profile floor `M_max` must fit in one unsigned byte.
  - When UI step mode is `0.3 EV`, round to the nearest third-stop grid position (`10q + {0, 3, 7}`) before clamping to `M_max`. Resolve equal distances toward lower power.
- **Hardware TTL Limits**: Respect each camera mount and transmitter hardware's genuine TTL channel limits. Do NOT synthesize unsupported 16-channel TTL metering.

---

## 5. Groups, Presets & Safety UX

| Device Tier | Groups | Preset Slots | Notes |
|---|---|---|---|
| Compact touchscreen trigger | `A–F` + `1–3` (9 active groups) | 4 slots (`P1–P4`) | Keep UI focused; legacy addresses outside active set remain non-emitting |
| Standard compact trigger | `A–F` + `1–3` (9 active groups) | Trimmed (TBD per ergonomics) | Uniform group card controls |
| Mid-size / dial trigger | At least `A–F` | Evaluated per screen size | Exact count finalized before UI freeze |
| Smartphone / desktop app (`LumaSync`) | Dynamic active groups per connected profile | Unlimited local scenes (Phase 2: import/export) | Show only supported parameters for each connected device profile |

### Destructive Preset Action Safety

- First-time store, overwrite, and delete actions on compact hardware/touch surfaces require a **two-step explicit confirmation** at a distinct target area.
- Repeated taps on the original button must NOT commit the write.
- Switching preset slots or tapping Cancel discards the pending confirmation.
- Confirmation applies only to the request that was presented. A new request replaces the previous one, even for the same slot. A delayed or repeated confirmation cannot commit or cancel a different request.
- A save commits the scene snapshot captured at request time. Only an explicit deletion may remove a scene. A missing snapshot on a save is an error.

---

## 6. Phased Scope

- **Phase 1**: Core domain model (`StrobeCore`), clamping & persistence rules (D1–D3), linear exposure & TCM math, and single-device BLE control via `StrobeBLE`.
- **Phase 2**: Cross-model preset import/export, multi-profile scene timelines, and synchronized multi-light trigger workflows.
