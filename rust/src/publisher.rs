// SPDX-License-Identifier: Apache-2.0
//! The publisher is native to the desktop process. The web client can request
//! only the white-light packets described by Profile E, on the loopback API.
use lumasync::{
    direct::{manufacturer, Command, Output},
    from,
    wire::{hex, parse, read_panel},
    Result,
};
use serde_json::{json, Value};
use std::path::Path;

pub fn intent(args: &[&str]) -> Result<Command> {
    let command = match args {
        ["on"] => Command::On,
        ["off"] => Command::Off,
        ["dim", n] => Command::Dim(n.parse().map_err(|_| "Expected 0–100%")?),
        ["cct", k] => Command::Temperature(k.parse().map_err(|_| "Expected 2700–6500 K")?),
        _ => return Err("Expected on, off, dim PERCENT or cct KELVIN".into()),
    };
    validate_intent(command)?;
    Ok(command)
}

pub fn validate_intent(command: Command) -> Result<()> {
    match command {
        Command::On | Command::Off | Command::Dim(0..=100) | Command::Temperature(2700..=6500) => {
            Ok(())
        }
        Command::Dim(_) => Err("Expected 0–100%".into()),
        Command::Temperature(_) => Err("Expected 2700–6500 K".into()),
        Command::Pair => Err("Pairing requires explicit local action".into()),
    }
}

pub fn command(args: &[&str], send: bool) -> Result<Value> {
    if args == ["status"] {
        let status = request(json!({"op":"status"}), None)?;
        return Ok(json!({"available":status["available"]}));
    }
    let [id, group, seq, action @ ..] = args else {
        return Err("Expected direct ID_HEX GROUP SEQ ACTION".into());
    };
    let output = Output {
        id: parse(id)?
            .try_into()
            .map_err(|_| "Expected a three-byte transmitter ID")?,
        group: group.parse().map_err(|_| "Expected lamp group 0–255")?,
    };
    let mut seq: u8 = seq.parse().map_err(|_| "Expected sequence 0–255")?;
    let commands = match action {
        ["pair"] => vec![Command::Pair],
        ["follow", source, event] => {
            let source: u8 = match source.as_bytes() {
                [letter @ (b'A'..=b'F' | b'a'..=b'f')] => letter.to_ascii_uppercase() - b'A' + 10,
                _ => source
                    .parse()
                    .ok()
                    .filter(|v| *v <= 15)
                    .ok_or("Expected panel group 0–15 or A–F")?,
            };
            let panel = read_panel(&parse(event)?)?;
            if panel.group == source {
                panel.commands()
            } else {
                vec![]
            }
        }
        _ => vec![intent(action)?],
    };
    let mut packets = Vec::new();
    for command in commands {
        let packet = output.packet(seq, command)?;
        if send {
            request(json!({"op":"publish","packet":packet}), None)?;
        }
        packets.push(hex(&packet));
        seq = seq.wrapping_add(1);
    }
    let status = if packets.is_empty() {
        "ignored"
    } else if send {
        "advertised"
    } else {
        "encoded"
    };
    Ok(json!({"status":status,"packets":packets,"nextSequence":seq}))
}

pub fn request(input: Value, path: Option<&Path>) -> Result<Value> {
    let op = input["op"].as_str().ok_or("Missing radio operation")?;
    let bytes: Vec<u8>;
    let packet = if op == "publish" {
        bytes = from(&input["packet"])?;
        manufacturer(&bytes)?
    } else {
        &[]
    };
    let publication = if let (Some(path), "publish") = (path, op) {
        Some((
            path,
            input["publication"]
                .as_str()
                .ok_or("Missing radio reservation")?,
        ))
    } else {
        None
    };
    let deadline = input["expiresAt"].as_u64().unwrap_or(u64::MAX);
    let valid = || {
        // The desktop can revoke this write while it waits behind a relay
        // packet, even if the command came from a dial or the local UI.
        if let Some((file, id)) = publication {
            if !publication_active(file, id, packet[4]) {
                return false;
            }
        }
        crate::session::now() < deadline
    };
    if op == "publish" && !valid() {
        return Err("Delivery expired".into());
    }
    #[cfg(windows)]
    let result = radio::request(op, packet, valid).map_err(|e| e.to_string());
    #[cfg(not(windows))]
    let result = Err("Direct advertising requires a Windows Bluetooth adapter".into());
    if let Some((file, id)) = publication {
        crate::session::transact(file, |s| s.cancel_publication(id))?;
    }
    result
}

fn publication_active(file: &Path, id: &str, seq: u8) -> bool {
    crate::session::transact(file, |s| Ok(json!(s.publication_active(id, seq))))
        .is_ok_and(|active| active == true)
}

// Both the local sender and the encrypted relay hold the radio until the
// repeat window ends. A dial update must leave room for the next sample.
#[cfg(any(windows, test))]
fn repeat_ms(command: u8) -> u64 {
    match command {
        0x10 => 1200,
        0x43 | 0x46 => 120,
        _ => 350,
    }
}

// Local output and the Bluetooth relay share one transmitter. Checking before
// locking alone would let a queued command outlive its sender.
#[cfg(any(windows, test))]
fn radio_slot(
    queue: &std::sync::Mutex<()>,
    valid: impl FnOnce() -> bool,
) -> Option<std::sync::MutexGuard<'_, ()>> {
    let guard = queue.lock().ok()?;
    valid().then_some(guard)
}

#[cfg(windows)]
mod radio {
    use super::*;
    use serde_json::json;
    use std::{
        cell::RefCell,
        sync::{
            atomic::{AtomicBool, Ordering},
            Arc, Mutex,
        },
        thread::sleep,
        time::{Duration, Instant},
    };
    use windows::{
        core::{Error, Result as WinResult, GUID},
        Devices::{
            Bluetooth::{
                Advertisement::{
                    BluetoothLEAdvertisementPublisher as Publisher,
                    BluetoothLEAdvertisementPublisherStatus as TxState,
                    BluetoothLEManufacturerData,
                },
                BluetoothAdapter, BluetoothError,
                GenericAttributeProfile::{
                    GattCharacteristicProperties, GattLocalCharacteristic,
                    GattLocalCharacteristicParameters, GattProtectionLevel, GattServiceProvider,
                    GattServiceProviderAdvertisementStatus as ServiceState,
                    GattServiceProviderAdvertisingParameters, GattSessionStatus,
                    GattWriteRequestedEventArgs,
                },
            },
            Radios::RadioState,
        },
        Foundation::TypedEventHandler,
        Storage::Streams::{DataReader, DataWriter},
        Win32::{
            Foundation::E_FAIL,
            System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        },
    };

    const SERVICE: GUID = GUID::from_u128(0xa0788c80_c6fd_4c57_8d63_482fa2f3b913);
    const WRITE: GUID = GUID::from_u128(0xa0788c81_c6fd_4c57_8d63_482fa2f3b913);
    static TRANSMITTING: Mutex<()> = Mutex::new(());
    fn error(message: &str) -> Error {
        Error::new(E_FAIL, message)
    }

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: paired with the successful RoInitialize on this thread.
            unsafe { RoUninitialize() };
        }
    }
    struct Host {
        relay: Option<Relay>,
        _apartment: Apartment,
    }
    thread_local! {
        static HOST: RefCell<Option<Host>> = const { RefCell::new(None) };
    }

    fn available() -> WinResult<()> {
        let adapter = BluetoothAdapter::GetDefaultAsync()?.join()?;
        if !adapter.IsPeripheralRoleSupported()? {
            return Err(error("Bluetooth advertising unsupported"));
        }
        if adapter.GetRadioAsync()?.join()?.State()? != RadioState::On {
            return Err(error("Bluetooth is off"));
        }
        Ok(())
    }

    fn publish(data: &[u8], valid: impl Fn() -> bool) -> WinResult<()> {
        let publisher = Publisher::new()?;
        let writer = DataWriter::new()?;
        writer.WriteBytes(data)?;
        let payload = BluetoothLEManufacturerData::Create(78, &writer.DetachBuffer()?)?;
        publisher
            .Advertisement()?
            .ManufacturerData()?
            .Append(&payload)?;
        let _slot = radio_slot(&TRANSMITTING, &valid)
            .ok_or_else(|| error("Delivery expired or disconnected"))?;
        publisher.Start()?;
        let result = (|| {
            let start = Instant::now();
            while publisher.Status()? != TxState::Started {
                if !valid() {
                    return Err(error("Delivery expired or disconnected"));
                }
                if publisher.Status()? == TxState::Aborted
                    || start.elapsed() > Duration::from_secs(3)
                {
                    return Err(error("Bluetooth advertising failed to start"));
                }
                sleep(Duration::from_millis(10));
            }
            // Repeats carry the same sequence. A pairing request spans a
            // longer interval so that a lamp booting now can hear it.
            sleep(Duration::from_millis(repeat_ms(data[10])));
            if publisher.Status()? != TxState::Started {
                return Err(error("Bluetooth advertising interrupted"));
            }
            Ok(())
        })();
        publisher.Stop()?;
        result
    }

    struct Relay {
        service: GattServiceProvider,
        writer: GattLocalCharacteristic,
        token: i64,
        active: Arc<AtomicBool>,
    }
    impl Drop for Relay {
        fn drop(&mut self) {
            self.active.store(false, Ordering::Release);
            let _ = self.service.StopAdvertising();
            let _ = self.writer.RemoveWriteRequested(self.token);
        }
    }
    fn receive(args: &GattWriteRequestedEventArgs, active: &AtomicBool) -> WinResult<()> {
        let received = Instant::now();
        let session = args.Session()?;
        let request = args.GetRequestAsync()?.join()?;
        let data = request.Value()?;
        let len = data.Length()?;
        if request.Offset()? != 0 || !matches!(len, 1 | 20) || !active.load(Ordering::Acquire) {
            return request.RespondWithProtocolError(0x0d);
        }
        let mut bytes = vec![0; len as usize];
        DataReader::FromBuffer(&data)?.ReadBytes(&mut bytes)?;
        // The central first proves it can write over the encrypted connection.
        // This one-byte handshake has no radio output.
        if bytes == [0] {
            return request.Respond();
        }
        let Ok(payload) = manufacturer(&bytes) else {
            return request.RespondWithProtocolError(0x80);
        };
        let connected = || {
            active.load(Ordering::Acquire)
                && received.elapsed() < Duration::from_secs(4)
                && session
                    .SessionStatus()
                    .is_ok_and(|state| state == GattSessionStatus::Active)
        };
        if publish(payload, connected).is_err() {
            return request.RespondWithProtocolError(0x81);
        }
        request.Respond()
    }
    impl Relay {
        fn start() -> WinResult<Self> {
            let creation = GattServiceProvider::CreateAsync(SERVICE)?.join()?;
            if creation.Error()? != BluetoothError::Success {
                return Err(error("Bluetooth relay unavailable"));
            }
            let service = creation.ServiceProvider()?;
            let settings = GattLocalCharacteristicParameters::new()?;
            settings.SetCharacteristicProperties(GattCharacteristicProperties::Write)?;
            settings.SetWriteProtectionLevel(GattProtectionLevel::EncryptionRequired)?;
            let result = service
                .Service()?
                .CreateCharacteristicAsync(WRITE, &settings)?
                .join()?;
            if result.Error()? != BluetoothError::Success {
                return Err(error("Cannot expose relay control"));
            }
            let writer = result.Characteristic()?;
            let active = Arc::new(AtomicBool::new(true));
            let enabled = active.clone();
            let token = writer.WriteRequested(&TypedEventHandler::<
                GattLocalCharacteristic,
                GattWriteRequestedEventArgs,
            >::new(move |_, args| {
                let args = args.ok()?;
                let deferral = args.GetDeferral()?;
                let result = receive(args, &enabled);
                deferral.Complete()?;
                result
            }))?;
            let relay = Self {
                service,
                writer,
                token,
                active,
            };
            let options = GattServiceProviderAdvertisingParameters::new()?;
            options.SetIsConnectable(true)?;
            options.SetIsDiscoverable(true)?;
            // Some adapters first emit Aborted/Success while the stack
            // schedules the service, then report Started a moment later.
            relay.service.StartAdvertisingWithParameters(&options)?;
            let start = Instant::now();
            while !relay.running()? {
                if start.elapsed() > Duration::from_secs(4) {
                    return Err(error("Bluetooth relay failed to start"));
                }
                sleep(Duration::from_millis(40));
            }
            Ok(relay)
        }
        fn running(&self) -> WinResult<bool> {
            Ok(self.service.AdvertisementStatus()? == ServiceState::Started)
        }
    }

    pub(super) fn request(op: &str, packet: &[u8], valid: impl Fn() -> bool) -> WinResult<Value> {
        HOST.with(|instance| {
            let mut slot = instance.borrow_mut();
            if slot.is_none() {
                // SAFETY: the CLI and the loopback server run on their own
                // ordinary threads. HOST drops the relay before the apartment.
                unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
                *slot = Some(Host {
                    relay: None,
                    _apartment: Apartment,
                });
            }
            let host = slot.as_mut().unwrap();
            if op == "stop" {
                host.relay = None;
                return Ok(json!({"relay":false}));
            }
            if op == "publish" {
                publish(packet, valid)?;
                return Ok(json!({"status":"advertised"}));
            }
            if op != "status" && op != "start" {
                return Err(error("Unknown radio operation"));
            }
            available()?;
            if let Some(relay) = &host.relay {
                if !relay.running()? {
                    host.relay = None;
                }
            }
            if op == "start" && host.relay.is_none() {
                host.relay = Some(Relay::start()?);
            }
            Ok(json!({"available":true,"relay":host.relay.is_some()}))
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn live_fields_release_the_radio_early_but_power_and_pairing_keep_their_windows() {
        for command in [0x43, 0x46] {
            assert_eq!(super::repeat_ms(command), 120);
        }
        for command in [0x41, 0x42] {
            assert_eq!(super::repeat_ms(command), 350);
        }
        assert_eq!(super::repeat_ms(0x10), 1200);
    }

    use super::radio_slot;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Barrier, Mutex,
    };

    #[test]
    fn local_write_revoked_while_waiting_cannot_claim_the_radio_on_reconnect() {
        use crate::session::{token, transact};
        use serde_json::json;
        // Unit tests lack CARGO_TARGET_TMPDIR. Keep this studio beside the
        // test binary so a read-only system temp directory is harmless.
        let dir = std::env::current_exe()
            .unwrap()
            .with_file_name(format!("lumasync-radio-{}", token()));
        std::fs::create_dir(&dir).unwrap();
        let state = dir.join("studio.json");
        let reserve = || {
            transact(&state, |s| {
                s.ui(json!({"reserve": {"local": true, "seed":255}}))
            })
            .unwrap()
        };
        let first = reserve();
        let id = first["publication"].as_str().unwrap();
        let radio = Mutex::new(());
        let ready = Barrier::new(2);
        let valid = || super::publication_active(&state, id, 255);
        assert!(!super::publication_active(&state, id, 0));
        std::thread::scope(|scope| {
            let adapter = radio.lock().unwrap();
            let waiting = scope.spawn(|| {
                let initially_connected = valid();
                ready.wait();
                assert!(initially_connected);
                radio_slot(&radio, valid).is_some()
            });
            ready.wait();
            transact(&state, |s| s.ui(json!({"cancelPublication":id}))).unwrap();
            let next = reserve();
            assert!(super::publication_active(
                &state,
                next["publication"].as_str().unwrap(),
                0
            ));
            drop(adapter);
            assert!(!waiting.join().unwrap());
        });
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn disconnected_relay_drops_a_waiting_write_even_while_service_is_running() {
        let radio = Mutex::new(());
        let service = AtomicBool::new(true);
        let connected = AtomicBool::new(true);
        let ready = Barrier::new(2);
        let valid = || service.load(Ordering::Acquire) && connected.load(Ordering::Acquire);
        std::thread::scope(|scope| {
            let manual = radio.lock().unwrap();
            let relay = scope.spawn(|| {
                let initially_connected = valid();
                ready.wait();
                assert!(initially_connected);
                radio_slot(&radio, valid).is_some()
            });
            ready.wait();
            connected.store(false, Ordering::Release);
            drop(manual);
            assert!(!relay.join().unwrap());
        });
        connected.store(true, Ordering::Release);
        assert!(radio_slot(&radio, valid).is_some());
        service.store(false, Ordering::Release);
        assert!(radio_slot(&radio, valid).is_none());
    }
}
