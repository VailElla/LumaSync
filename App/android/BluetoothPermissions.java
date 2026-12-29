// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import android.Manifest.permission;
import java.util.ArrayList;
import java.util.function.Predicate;

final class BluetoothPermissions {
    static String[] missing(int sdk, String profile, boolean askedNotifications, Predicate<String> granted) {
        ArrayList<String> required = new ArrayList<>();
        boolean direct = "Direct".equals(profile);
        if (sdk < 31) {
            if (!direct) required.add(permission.ACCESS_FINE_LOCATION);
        } else {
            required.add(permission.BLUETOOTH_CONNECT);
            if (!direct) required.add(permission.BLUETOOTH_SCAN);
            if (direct || "E".equals(profile)) required.add(permission.BLUETOOTH_ADVERTISE);
        }
        if (sdk >= 33 && !askedNotifications) required.add(permission.POST_NOTIFICATIONS);
        required.removeIf(granted);
        return required.toArray(new String[0]);
    }

    static boolean allowed(String[] names, int[] results) {
        if (names.length != results.length || results.length == 0) return false;
        for (int i = 0; i < names.length; i++) {
            if (!permission.POST_NOTIFICATIONS.equals(names[i]) &&
                results[i] != android.content.pm.PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }
}
