// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import android.Manifest.permission;
import android.app.*;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.view.ViewGroup;
import android.webkit.*;
import java.io.*;
import java.util.*;
import org.json.*;

public final class BluetoothService extends Service {
    private static final String ORIGIN = "https://lumasync.invalid/";
    private static final String CHANNEL = "bluetooth";
    private static final String STOP = "io.github.vailella.lumasync.STOP";
    private static final int NOTIFICATION = 1;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Radio radio = new Radio("light"), panel = new Radio("panel");
    private MainActivity host;
    private MutableContextWrapper context;
    private WebView web;
    private JSONObject pending;
    private boolean foreground, askedNotifications;

    final class LocalBinder extends Binder {
        BluetoothService session() { return BluetoothService.this; }
    }
    @Override public IBinder onBind(Intent intent) { return new LocalBinder(); }

    // The WebView owns the in-memory Rust/WASM session, including decoder state,
    // binding and output queue. Keep one runtime across Activity recreation.
    void attach(MainActivity activity, ViewGroup viewport) {
        if (host != null) detach(host);
        host = activity;
        if (web == null) createRuntime();
        context.setBaseContext(activity);
        viewport.addView(web);
        refreshAppearance();
    }

    void detach(MainActivity activity) {
        if (host != activity) return;
        if (web.getParent() instanceof ViewGroup) ((ViewGroup)web.getParent()).removeView(web);
        context.setBaseContext(getApplicationContext());
        host = null;
        if (pending != null) {
            choose(pending).error("Permission cancelled");
            pending = null;
        }
    }

    void refreshAppearance() {
        if (web == null) return;
        boolean dark = MainActivity.systemDark(this);
        String mode = MainActivity.appearance(this);
        if (!mode.equals("auto")) dark = mode.equals("dark");
        web.setBackgroundColor(dark ? 0xff0d1320 : 0xfff4f7fb);
        web.evaluateJavascript("window.refreshAppearance?.()", null);
    }

    private void createRuntime() {
        context = new MutableContextWrapper(getApplicationContext());
        web = new WebView(context);
        web.setBackgroundColor(getColor(R.color.surface));
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setSaveFormData(false);
        web.setImportantForAutofill(WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                boolean contact = "mailto".equals(req.getUrl().getScheme());
                String url = req.getUrl().toString();
                boolean github = "https://github.com/VailElla/LumaSync".equals(url)
                        || "https://github.com/VailElla/LumaSync/issues/new".equals(url);
                if (host != null && req.hasGesture() && (contact || github)) {
                    Intent intent = new Intent(contact ? Intent.ACTION_SENDTO : Intent.ACTION_VIEW,req.getUrl());
                    try { host.startActivity(intent); } catch (android.content.ActivityNotFoundException ignored) {}
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(ORIGIN)) {
                    String file = url.substring(ORIGIN.length());
                    boolean artwork = file.equals("lumasync.svg") || file.equals("lumasync-dark.svg")
                            || file.equals("lumasync-mono.svg") || file.equals("fixtures.svg");
                    if (artwork || file.matches("[a-z]+\\.(html|js|css)")) {
                        String type = artwork ? "image/svg+xml" : file.endsWith(".js") ? "application/javascript" :
                            file.endsWith(".css") ? "text/css" : "text/html";
                        try { return new WebResourceResponse(type,"utf-8",getAssets().open(file)); }
                        catch (IOException ignored) {}
                    }
                }
                return new WebResourceResponse("text/plain","utf-8",null);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<android.net.Uri[]> cb, FileChooserParams params) {
                if (host == null) return false;
                host.pickFile(cb);
                return true;
            }
        });
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public String appearance() {
                return MainActivity.appearance(BluetoothService.this);
            }
            @JavascriptInterface public boolean systemDark() {
                return MainActivity.systemDark(BluetoothService.this);
            }
            @JavascriptInterface public void setAppearance(String mode) {
                if (!"light".equals(mode) && !"dark".equals(mode) && !"auto".equals(mode)) return;
                getSharedPreferences("display", MODE_PRIVATE).edit().putString("appearance", mode).apply();
                main.post(() -> {
                    if (host != null) host.applyAppearance();
                    refreshAppearance();
                });
            }
            @JavascriptInterface public void postMessage(String json) {
                if (json.length() > 2048) return;
                main.post(() -> {
                    if (web == null) return;
                    Radio channel = radio;
                    try {
                        JSONObject request = new JSONObject(json);
                        channel = choose(request);
                        dispatch(request);
                    } catch (Exception e) { channel.error("Invalid request or Bluetooth unavailable"); }
                });
            }
        }, "AndroidBridge");
        web.loadUrl(ORIGIN+"index.html");
    }

    private Notification notification() {
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, BluetoothService.class)
            .setAction(STOP), flags);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lumasync)
            .setContentTitle("LumaSync")
            .setContentText(getString(panel.retrying || radio.retrying ?
                R.string.bluetooth_reconnecting : R.string.bluetooth_active))
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(new Notification.Action.Builder(null, getString(R.string.bluetooth_stop), stop).build());
        if (Build.VERSION.SDK_INT >= 31)
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return builder.build();
    }

    // Called from a visible user selection, after Bluetooth permission. A
    // discovery scan alone never promotes the bound service.
    private void activate() {
        if (foreground) return;
        if (host == null) throw new IllegalStateException();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, getString(R.string.bluetooth_channel), NotificationManager.IMPORTANCE_LOW));
        Notification note = notification();
        startForegroundService(new Intent(this, BluetoothService.class));
        try {
            if (Build.VERSION.SDK_INT >= 29)
                startForeground(NOTIFICATION, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            else startForeground(NOTIFICATION, note);
            foreground = true;
        } catch (RuntimeException ex) {
            stopSelf();
            throw ex;
        }
    }

    private void updateService() {
        if (!foreground) return;
        if (radio.active() || panel.active()) {
            if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED)
                getSystemService(NotificationManager.class).notify(NOTIFICATION, notification());
        } else {
            foreground = false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            pending = null;
            panel.close();
            radio.close();
            panel.emit("closed");
            radio.emit("closed");
        }
        if (!foreground) stopSelf(startId);
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        if (host != null) detach(host);
        panel.close();
        radio.close();
        if (web != null) {
            web.removeJavascriptInterface("AndroidBridge");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void emit(String channel, int connection, String type, Object... items) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("type",type);
            obj.put("channel",channel);
            obj.put("connection",connection);
            for (int i=0; i<items.length; i+=2) obj.put((String)items[i],items[i+1]);
        } catch (JSONException ignored) { return; }
        if (web != null) web.evaluateJavascript("window.lumaEvent("+obj+")",null);
    }
    private Radio choose(JSONObject request) {
        return "panel".equals(request.optString("channel")) ? panel : radio;
    }

    private void dispatch(JSONObject req) throws JSONException {
        Radio radio=choose(req);
        String op = req.getString("op");
        if (!"scan".equals(op) && radio.connection != req.optInt("connection")) return;
        if ("write".equals(op) && !radio.recovery.accepts(req.optInt("generation"))) return;
        if (("write".equals(op) || "advertise".equals(op)) && req.has("panelGeneration")
            && !panel.recovery.accepts(req.optInt("panelGeneration"))) {
            // A panel loss can race an already posted change. Release the
            // pending request without taking the independent output offline.
            if ("write".equals(op)) radio.emit("discarded", "generation", req.optInt("generation"));
            else radio.emit("discarded");
            return;
        }
        switch (op) {
            case "close": if(pending!=null && choose(pending)==radio)pending=null; radio.close(); break;
            case "scan":
                radio.connection=req.optInt("connection");
                if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
                    radio.error("Bluetooth LE unsupported");return;
                }
                String profile = req.getString("profile");
                String[] missing = BluetoothPermissions.missing(Build.VERSION.SDK_INT, profile,
                    askedNotifications, name -> checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED);
                if (missing.length > 0) {
                    if (host == null || pending != null) { radio.error("Permission unavailable"); return; }
                    askedNotifications |= Arrays.asList(missing).contains(permission.POST_NOTIFICATIONS);
                    pending = req;
                    host.requestPermissions(missing, 22);
                    return;
                }
                radio.start(req, "Direct".equals(profile) || "E".equals(profile)); break;
            case "select": radio.select(req.getInt("id")); break;
            case "write": radio.write(bytes(req.getString("hex"))); break;
            case "advertise":
                if (System.currentTimeMillis() >= req.optLong("expiresAt", Long.MAX_VALUE)) {
                    radio.error("Delivery expired"); return;
                }
                radio.advertise(bytes(req.getString("hex"))); break;
            default: radio.error("Unsupported operation");
        }
    }

    void permissionsResult(MainActivity activity, String[] names, int[] results) {
        if (host != activity || pending == null) return;
        JSONObject req = pending;
        pending = null;
        Radio channel = choose(req);
        if (results.length == 0) { channel.error("Permission cancelled"); return; }
        if (!BluetoothPermissions.allowed(names, results)) {
            channel.error("Bluetooth permission denied");
            return;
        }
        try { dispatch(req); } catch (Exception e) { channel.error("Bluetooth unavailable"); }
    }

    private static byte[] bytes(String text) {
        String h = text.replace(" ","");
        if (!h.matches("([A-F0-9]{2}){1,20}")) throw new IllegalArgumentException();
        byte[] data=new byte[h.length()/2];
        for(int i=0;i<data.length;i++) data[i]=(byte)Integer.parseInt(h.substring(2*i,2*i+2),16);
        return data;
    }
    private static String hex(byte[] bytes) {
        StringBuilder sb=new StringBuilder();
        for(byte b:bytes) sb.append(String.format(Locale.ROOT,"%02X",b&255));
        return sb.toString();
    }

    private final class Radio extends BluetoothGattCallback implements GattRecovery.Driver {
        final String channel;
        int connection;
        Radio(String channel){ this.channel=channel; }
        void emit(String type,Object... args){ BluetoothService.this.emit(channel,connection,type,args); }
        void error(String reason){ close(); emit("error","text",reason); }
        final Handler handler = new Handler(Looper.getMainLooper());
        final ArrayList<BluetoothDevice> devices = new ArrayList<>();
        BluetoothLeScanner scanner;
        BluetoothLeAdvertiser advertiser;
        BluetoothGatt gatt;
        BluetoothGattCharacteristic writer, reader;
        BluetoothGattDescriptor subscription;
        int generation;
        UUID service, writeID, notifyID;
        boolean beacon, direct, writing, inspecting;
        ScanCallback scan;
        AdvertiseCallback advertising;

        final GattRecovery recovery = new GattRecovery(this);
        final Runnable timeout = this::lost;
        BluetoothDevice selected;
        boolean retrying;
        PowerManager.WakeLock wake;

        boolean active() { return selected != null || advertiser != null; }
        // Cover short callback -> WASM -> radio bursts and bounded recovery.
        // An idle connection needs no continuous CPU lock.
        void awake(long ms) {
            if (wake == null) {
                wake = getSystemService(PowerManager.class).newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK, "LumaSync:" + channel);
                wake.setReferenceCounted(false);
            }
            wake.acquire(ms);
        }

        void stopScan() {
            if (scanner!=null && scan!=null) {
                try { scanner.stopScan(scan); } catch (RuntimeException ignored) {}
            }
            scan=null;
        }
        void releaseGatt() {
            handler.removeCallbacks(timeout);
            if (gatt != null) {
                try { gatt.disconnect(); } catch (RuntimeException ignored) {}
                try { gatt.close(); } catch (RuntimeException ignored) {}
            }
            gatt = null;
            reader = writer = null;
            subscription = null;
            writing = false;
        }
        void close() {
            stopScan();
            recovery.reset();
            handler.removeCallbacksAndMessages(null);
            releaseGatt();
            selected = null;
            retrying = false;
            if (wake != null && wake.isHeld()) wake.release();
            if (advertiser!=null && advertising!=null) {
                try { advertiser.stopAdvertising(advertising); } catch (RuntimeException ignored) {}
            }
            advertiser = null;
            advertising = null;
            devices.clear();
            updateService();
        }
        void start(JSONObject request, boolean isBeacon) throws JSONException {
            close();
            BluetoothManager manager=getSystemService(BluetoothManager.class);
            BluetoothAdapter adapter=manager==null ? null : manager.getAdapter();
            if (adapter==null) {
                error("Bluetooth LE unsupported");return;
            }
            if (!adapter.isEnabled()) {error("Bluetooth is off");return;}
            beacon=isBeacon;
            direct="Direct".equals(request.optString("profile"));
            inspecting="Nearby".equals(request.optString("profile"));
            if (beacon) {
                advertiser=adapter.getBluetoothLeAdvertiser();
                if (advertiser==null) {error("BLE advertising unavailable");return;}
                activate();
                emit("ready");
                if (direct) return;
            } else if (!inspecting) {
                service=UUID.fromString(request.getString("service"));
                writeID=UUID.fromString(request.getString("write"));
                String n=request.optString("notify");
                notifyID=n.isEmpty()?null:UUID.fromString(n);
            }
            scanner=adapter.getBluetoothLeScanner();
            if (scanner==null) {error("Scanner unavailable");return;}
            scan=new ScanCallback(){
                @Override public void onScanFailed(int reason) {
                    if (scan==this) error("Scan failed");
                }
                @Override public void onScanResult(int type,ScanResult result) {
                    if (scan!=this) return;
                    ScanRecord rec=result.getScanRecord();
                    if (beacon) {
                        if (rec==null || rec.getServiceUuids()==null) return;
                        List<ParcelUuid> ids=rec.getServiceUuids();
                        if (ids.size()==9 && ids.get(0).toString().startsWith("0000004e-")
                            && ids.get(1).toString().startsWith("0000807f-"))
                            emit("notice","text","Profile E · mobile UUID list (read only)");
                        return;
                    }
                    BluetoothDevice d=result.getDevice();
                    if (devices.contains(d) || devices.size()>=64) return;
                    devices.add(d);
                    emit("found","id",devices.size()-1,"rssi",result.getRssi(),
                         "name", rec==null ? "" : rec.getDeviceName(), "connectable", result.isConnectable());
                }
            };
            scanner.startScan(scan);
            handler.postDelayed(()->{
                if(scan!=null){stopScan();emit("scanEnd");}
            },12000);
        }
        void select(int id) {
            if (selected!=null || beacon || id<0 || id>=devices.size()) {error("Invalid device selection");return;}
            stopScan();
            Radio other = this == panel ? radio : panel;
            if (devices.get(id).equals(other.selected)) {
                error("Choose a separate device");
                return;
            }
            selected = devices.get(id);
            devices.clear();
            activate();
            reconnect();
        }
        @Override public void schedule(Runnable task, long delayMs) {
            awake(delayMs + 2000);
            handler.postDelayed(task, delayMs);
        }
        @Override public void cancel(Runnable task) { handler.removeCallbacks(task); }
        @Override public void interrupted() {
            retrying = true;
            emit("reconnecting", "generation", generation);
            updateService();
        }
        @Override public void exhausted() { error("Disconnected"); }
        @Override public void reconnect() {
            if (selected == null) return;
            try {
                awake(15000);
                gatt = selected.connectGatt(BluetoothService.this, false, this, BluetoothDevice.TRANSPORT_LE);
                if (gatt == null) lost();
                else handler.postDelayed(timeout, 12000);
            } catch (SecurityException e) { error("Bluetooth permission denied"); }
            catch (RuntimeException e) { lost(); }
        }
        void lost() {
            releaseGatt();
            recovery.lost();
        }
        void ready() {
            handler.removeCallbacks(timeout);
            generation = recovery.ready();
            if (wake != null && wake.isHeld()) wake.release();
            retrying = false;
            emit("ready", "detected", inspecting, "generation", generation, "writeEvents", true);
            updateService();
        }
        private void withGatt(BluetoothGatt g, Runnable fn) {
            handler.post(()->{
                if(gatt!=g) return;
                try { fn.run(); }
                catch (SecurityException ex) { error("Bluetooth permission denied"); }
                catch (RuntimeException ex) { lost(); }
            });
        }
        @Override public void onConnectionStateChange(BluetoothGatt g,int status,int state) {
            withGatt(g,()->{
                if (status!=0 || state==BluetoothProfile.STATE_DISCONNECTED) lost();
                else if (state==BluetoothProfile.STATE_CONNECTED && !g.discoverServices()) lost();
            });
        }
        @Override public void onServicesDiscovered(BluetoothGatt g,int status) {
            withGatt(g,()->{
                if (recovery.subscribed() || subscription != null) return;
                if (status != 0) { lost(); return; }
                if (inspecting) {
                    service=UUID.fromString("0000fec0-0000-1000-8000-00805f9b34fb");
                    writeID=UUID.fromString("0000fec7-0000-1000-8000-00805f9b34fb");
                    notifyID=UUID.fromString("0000fec8-0000-1000-8000-00805f9b34fb");
                }
                if (inspecting && !retrying && g.getService(service)==null) {
                    JSONArray services=new JSONArray();
                    for (String id : new String[]{"1828","fee9","a002"}) {
                        UUID uuid=UUID.fromString("0000"+id+"-0000-1000-8000-00805f9b34fb");
                        if (g.getService(uuid)!=null) services.put(id);
                    }
                    close();
                    emit("inspected","services",services);
                    return;
                }
                BluetoothGattService svc=g.getService(service);
                if (svc==null) {if (retrying) lost(); else error("Service not found");return;}
                if (!"panel".equals(channel)) {
                    writer=svc.getCharacteristic(writeID);
                    if (writer==null || (writer.getProperties()&12)==0) {
                        if (retrying) lost(); else error("Writable characteristic not found");
                        return;
                    }
                }
                if (notifyID==null) {ready();return;}
                reader=svc.getCharacteristic(notifyID);
                int supported = BluetoothGattCharacteristic.PROPERTY_NOTIFY
                    | BluetoothGattCharacteristic.PROPERTY_INDICATE;
                if (reader == null || (reader.getProperties() & supported) == 0
                    || !g.setCharacteristicNotification(reader, true)) { lost(); return; }
                BluetoothGattDescriptor cccd=reader.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"));
                if (cccd==null) {
                    if (retrying) lost(); else error("Notification descriptor missing");
                    return;
                }
                cccd.setValue((reader.getProperties()&BluetoothGattCharacteristic.PROPERTY_NOTIFY)!=0 ?
                    BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE:BluetoothGattDescriptor.ENABLE_INDICATION_VALUE);
                subscription = cccd;
                if (!g.writeDescriptor(cccd)) lost();
            });
        }
        @Override public void onDescriptorWrite(BluetoothGatt g,BluetoothGattDescriptor d,int status) {
            withGatt(g, () -> {
                if (subscription == null || d != subscription) return;
                subscription = null;
                if (status == 0) ready(); else lost();
            });
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c) {
            onCharacteristicChanged(g, c, c.getValue());
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c,byte[] data) {
            if (data == null || data.length == 0) return;
            byte[] notification = data.clone();
            withGatt(g, () -> {
                if (c != reader || !recovery.subscribed()) return;
                awake(10000);
                emit("data", "generation", generation, "hex", hex(notification));
            });
        }
        void write(byte[] data) {
            if(gatt==null || writer==null || writing) {error("GATT unavailable or busy");return;}
            awake(10000);
            writer.setWriteType((writer.getProperties()&BluetoothGattCharacteristic.PROPERTY_WRITE)!=0?
                BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT:BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
            writer.setValue(data);
            writing=gatt.writeCharacteristic(writer);
            if (!writing) lost();
        }
        @Override public void onCharacteristicWrite(BluetoothGatt g,BluetoothGattCharacteristic c,int status) {
            withGatt(g, () -> {
                if (!writing || c != writer || !recovery.subscribed()) return;
                writing = false;
                if (status != 0) lost(); else emit("written", "generation", generation);
            });
        }
        // Match the Windows publisher and relay. The complete AD element
        // includes a four-byte header before the manufacturer payload.
        private int repeatMillis(byte command) {
            switch (command) {
                case 0x10: return 1200;
                case 0x43:
                case 0x46: return 120;
                default: return 350;
            }
        }
        void advertise(byte[] data) {
            if(!beacon || advertiser==null || data.length!=20 || data[0]!=19 || data[1]!=-1 || data[2]!=78 || data[3]!=0) {
                error("Invalid advertisement");return;
            }
            awake(10000);
            if(advertising!=null)advertiser.stopAdvertising(advertising);
            advertising=new AdvertiseCallback(){
                @Override public void onStartSuccess(AdvertiseSettings s) {
                    if (advertising != this) return;
                    if (!direct) {emit("notice","text","Advertising · 1 s");return;}
                    handler.postDelayed(() -> {
                        if (advertising != this) return;
                        try {
                            advertiser.stopAdvertising(this);
                            advertising=null;
                            emit("published");
                        } catch (RuntimeException e) {error("Advertising failed");}
                    }, repeatMillis(data[14]));
                }
                @Override public void onStartFailure(int code){if(advertising==this)error("Advertising failed");}
            };
            AdvertiseData payload=new AdvertiseData.Builder().addManufacturerData(78,Arrays.copyOfRange(data,4,20)).build();
            AdvertiseSettings settings=new AdvertiseSettings.Builder().setConnectable(false).setTimeout(direct ? 3000 : 1000)
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).build();
            advertiser.startAdvertising(settings,payload,advertising);
        }
    }
}
