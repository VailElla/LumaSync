// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import android.Manifest.permission;
import android.app.Activity;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.view.WindowInsets;
import android.webkit.*;
import java.io.*;
import java.util.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://lumasync.invalid/";
    private WebView web;
    private Radio radio;
    private ValueCallback<Uri[]> picker;
    private JSONObject pending;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(0xff101216);
        if (Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return insets;
            });
        }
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
                boolean issues = "https://github.com/VailElla/LumaSync/issues/new".equals(req.getUrl().toString());
                if (req.hasGesture() && (contact || issues)) {
                    Intent intent = new Intent(contact ? Intent.ACTION_SENDTO : Intent.ACTION_VIEW,req.getUrl());
                    try { startActivity(intent); } catch (android.content.ActivityNotFoundException ignored) {}
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(ORIGIN)) {
                    String file = url.substring(ORIGIN.length());
                    if (file.matches("[a-z]+\\.(html|js|css)")) {
                        String type = file.endsWith(".js") ? "application/javascript" :
                            file.endsWith(".css") ? "text/css" : "text/html";
                        try { return new WebResourceResponse(type,"utf-8",getAssets().open(file)); }
                        catch (IOException ignored) {}
                    }
                }
                return new WebResourceResponse("text/plain","utf-8",null);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = cb;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json");
                try { startActivityForResult(intent, 21); }
                catch (android.content.ActivityNotFoundException ex) { picker.onReceiveValue(null); picker = null; }
                return true;
            }
        });
        radio = new Radio();
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void postMessage(String json) {
                if (json.length() > 2048) return;
                runOnUiThread(() -> {
                    try { dispatch(new JSONObject(json)); }
                    catch (Exception e) { error("Invalid request or Bluetooth unavailable"); }
                });
            }
        }, "AndroidBridge");
        setContentView(web);
        web.loadUrl(ORIGIN+"index.html");
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code,result,data);
        if (code == 21 && picker != null) {
            Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
            picker.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            picker = null;
        }
    }
    @Override protected void onDestroy() {
        radio.close();
        if (picker != null) picker.onReceiveValue(null);
        web.removeJavascriptInterface("AndroidBridge");
        web.destroy();
        web = null;
        super.onDestroy();
    }

    private void emit(String type, Object... items) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("type",type);
            for (int i=0; i<items.length; i+=2) obj.put((String)items[i],items[i+1]);
        } catch (JSONException ignored) { return; }
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript("window.lumaEvent("+obj+")",null);
        });
    }
    private void error(String reason) { emit("error","text",reason); }

    private void dispatch(JSONObject req) throws JSONException {
        switch (req.getString("op")) {
            case "close": pending=null; radio.close(); break;
            case "scan":
                boolean beacon = "E".equals(req.getString("profile"));
                String[] needs = Build.VERSION.SDK_INT < 31 ?
                    new String[]{permission.ACCESS_FINE_LOCATION} : beacon ?
                    new String[]{permission.BLUETOOTH_ADVERTISE,permission.BLUETOOTH_CONNECT,permission.BLUETOOTH_SCAN} :
                    new String[]{permission.BLUETOOTH_SCAN,permission.BLUETOOTH_CONNECT};
                for (String name : needs) {
                    if (checkSelfPermission(name) != PackageManager.PERMISSION_GRANTED) {
                        pending=req; requestPermissions(needs,22); return;
                    }
                }
                radio.start(req,beacon); break;
            case "select": radio.select(req.getInt("id")); break;
            case "write": radio.write(bytes(req.getString("hex"))); break;
            case "advertise": radio.advertise(bytes(req.getString("hex"))); break;
            default: error("Unsupported operation");
        }
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        if (code != 22 || pending == null) return;
        JSONObject req=pending; pending=null;
        if (results.length==0) {error("Permission cancelled");return;}
        for (int r : results) if (r!=PackageManager.PERMISSION_GRANTED) {error("Bluetooth permission denied");return;}
        try { dispatch(req); } catch (Exception e) { error("Bluetooth unavailable"); }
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

    private final class Radio extends BluetoothGattCallback {
        final Handler handler = new Handler(Looper.getMainLooper());
        final ArrayList<BluetoothDevice> devices = new ArrayList<>();
        BluetoothLeScanner scanner;
        BluetoothLeAdvertiser advertiser;
        BluetoothGatt gatt;
        BluetoothGattCharacteristic writer, reader;
        UUID service, writeID, notifyID;
        boolean beacon, writing;
        ScanCallback scan;
        AdvertiseCallback advertising;

        void stopScan() {
            if (scanner!=null && scan!=null) {
                try { scanner.stopScan(scan); } catch (RuntimeException ignored) {}
            }
            scan=null;
        }
        void close() {
            stopScan();
            handler.removeCallbacksAndMessages(null);
            if (gatt!=null) {
                try { gatt.disconnect(); gatt.close(); } catch (RuntimeException ignored) {}
            }
            if (advertiser!=null && advertising!=null) {
                try { advertiser.stopAdvertising(advertising); } catch (RuntimeException ignored) {}
            }
            gatt=null;writer=null;reader=null;advertiser=null;advertising=null;writing=false;
            devices.clear();
        }
        void start(JSONObject request, boolean isBeacon) throws JSONException {
            close();
            BluetoothManager manager=getSystemService(BluetoothManager.class);
            BluetoothAdapter adapter=manager==null ? null : manager.getAdapter();
            if (adapter==null || !adapter.isEnabled()) {error("Bluetooth is off or unavailable");return;}
            beacon=isBeacon;
            if (beacon) {
                advertiser=adapter.getBluetoothLeAdvertiser();
                if (advertiser==null) {error("BLE advertising unavailable");return;}
                emit("ready");
            } else {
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
                         "name", rec==null ? "" : rec.getDeviceName());
                }
            };
            scanner.startScan(scan);
            handler.postDelayed(()->{
                if(scan!=null){stopScan();emit("notice","text","Scan finished");}
            },12000);
        }
        void select(int id) {
            if (gatt!=null || beacon || id<0 || id>=devices.size()) {error("Invalid device selection");return;}
            stopScan();
            gatt=devices.get(id).connectGatt(MainActivity.this,false,this,BluetoothDevice.TRANSPORT_LE);
            if(gatt==null) error("Connection failed");
        }
        private void withGatt(BluetoothGatt g, Runnable fn) {
            handler.post(()->{
                if(gatt!=g) return;
                try { fn.run(); } catch(RuntimeException ex) {error("GATT operation failed");}
            });
        }
        @Override public void onConnectionStateChange(BluetoothGatt g,int status,int state) {
            withGatt(g,()->{
                if (status!=0 || state==BluetoothProfile.STATE_DISCONNECTED) {close();emit("closed");}
                else if (state==BluetoothProfile.STATE_CONNECTED && !g.discoverServices()) error("Service discovery failed");
            });
        }
        @Override public void onServicesDiscovered(BluetoothGatt g,int status) {
            withGatt(g,()->{
                BluetoothGattService svc=g.getService(service);
                if (status!=0 || svc==null) {error("Service not found");return;}
                writer=svc.getCharacteristic(writeID);
                if (writer==null || (writer.getProperties()&12)==0) {error("Writable characteristic not found");return;}
                if (notifyID==null) {emit("ready");return;}
                reader=svc.getCharacteristic(notifyID);
                if (reader==null || !g.setCharacteristicNotification(reader,true)) {error("Notify unavailable");return;}
                BluetoothGattDescriptor cccd=reader.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"));
                if (cccd==null) {error("Notification descriptor missing");return;}
                cccd.setValue((reader.getProperties()&BluetoothGattCharacteristic.PROPERTY_NOTIFY)!=0 ?
                    BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE:BluetoothGattDescriptor.ENABLE_INDICATION_VALUE);
                if (!g.writeDescriptor(cccd)) error("Subscription failed");
            });
        }
        @Override public void onDescriptorWrite(BluetoothGatt g,BluetoothGattDescriptor d,int status) {
            withGatt(g,()->{if(status==0) emit("ready");else error("Subscription rejected");});
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c) {
            byte[] data=c.getValue().clone();
            withGatt(g,()->{if(c==reader)emit("data","hex",hex(data));});
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c,byte[] data) {
            withGatt(g,()->{if(c==reader)emit("data","hex",hex(data));});
        }
        void write(byte[] data) {
            if(gatt==null || writer==null || writing) {error("GATT unavailable or busy");return;}
            writer.setWriteType((writer.getProperties()&BluetoothGattCharacteristic.PROPERTY_WRITE)!=0?
                BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT:BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
            writer.setValue(data);
            writing=gatt.writeCharacteristic(writer);
            if(!writing)error("Write rejected");
        }
        @Override public void onCharacteristicWrite(BluetoothGatt g,BluetoothGattCharacteristic c,int status) {
            withGatt(g,()->{writing=false;if(status!=0)error("Write failed");else emit("notice","text","GATT · written");});
        }
        void advertise(byte[] data) {
            if(!beacon || advertiser==null || data.length!=20 || data[0]!=19 || data[1]!=-1 || data[2]!=78 || data[3]!=0) {
                error("Invalid advertisement");return;
            }
            if(advertising!=null)advertiser.stopAdvertising(advertising);
            advertising=new AdvertiseCallback(){
                @Override public void onStartSuccess(AdvertiseSettings s){emit("notice","text","Advertising · 1 s");}
                @Override public void onStartFailure(int code){error("Advertising failed");}
            };
            AdvertiseData payload=new AdvertiseData.Builder().addManufacturerData(78,Arrays.copyOfRange(data,4,20)).build();
            AdvertiseSettings settings=new AdvertiseSettings.Builder().setConnectable(false).setTimeout(1000)
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).build();
            advertiser.startAdvertising(settings,payload,advertising);
        }
    }
}
