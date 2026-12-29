// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.webkit.ValueCallback;

public final class MainActivity extends Activity {
    private FrameLayout viewport;
    private ValueCallback<Uri[]> picker;
    private BluetoothService session;
    private boolean bound;
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            session = ((BluetoothService.LocalBinder) binder).session();
            session.attach(MainActivity.this, viewport);
        }
        @Override public void onServiceDisconnected(ComponentName name) {
            session = null;
            viewport.removeAllViews();
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        viewport = new FrameLayout(this);
        viewport.setBackgroundColor(getColor(R.color.surface));
        if (Build.VERSION.SDK_INT >= 35) {
            viewport.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return insets;
            });
        }
        setContentView(viewport);
        bound = bindService(new Intent(this, BluetoothService.class), connection, BIND_AUTO_CREATE);
    }

    void pickFile(ValueCallback<Uri[]> cb) {
        if (picker != null) picker.onReceiveValue(null);
        picker = cb;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json");
        try { startActivityForResult(intent, 21); }
        catch (ActivityNotFoundException ex) { picker.onReceiveValue(null); picker = null; }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code,result,data);
        if (code == 21 && picker != null) {
            Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
            picker.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            picker = null;
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == 22 && session != null) session.permissionsResult(this, names, results);
    }

    @Override protected void onDestroy() {
        if (picker != null) picker.onReceiveValue(null);
        if (session != null) session.detach(this);
        if (bound) unbindService(connection);
        super.onDestroy();
    }
}
