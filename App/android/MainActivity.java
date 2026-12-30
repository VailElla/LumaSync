// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import android.app.Activity;
import android.content.*;
import android.content.res.Configuration;
import android.net.Uri;
import android.view.View;
import android.view.WindowInsetsController;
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
        if (Build.VERSION.SDK_INT >= 35) {
            viewport.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return insets;
            });
        }
        setContentView(viewport);
        applyAppearance();
        bound = bindService(new Intent(this, BluetoothService.class), connection, BIND_AUTO_CREATE);
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        applyAppearance();
        if (session != null) session.refreshAppearance();
    }

    static boolean systemDark(Context context) {
        return (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
    }

    static String appearance(Context context) {
        return context.getSharedPreferences("display", MODE_PRIVATE).getString("appearance", "auto");
    }

    void applyAppearance() {
        String mode = appearance(this);
        boolean dark = mode.equals("dark") || (mode.equals("auto") && systemDark(this));
        int color = dark ? 0xff0d1320 : 0xfff4f7fb;
        viewport.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(color);
            getWindow().setNavigationBarColor(color);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : mask, mask);
        } else {
            View decor = getWindow().getDecorView();
            int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility((decor.getSystemUiVisibility() & ~mask) | (dark ? 0 : mask));
        }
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
