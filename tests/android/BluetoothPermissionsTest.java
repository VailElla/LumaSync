// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

import static android.Manifest.permission.*;
import java.util.Arrays;

public final class BluetoothPermissionsTest {
    public static void main(String[] args) {
        assert BluetoothPermissions.missing(26, "Direct", false, name -> false).length == 0;
        assert Arrays.equals(BluetoothPermissions.missing(30, "Panel", false, name -> false),
            new String[]{ACCESS_FINE_LOCATION});
        assert Arrays.equals(BluetoothPermissions.missing(31, "E", false, name -> false),
            new String[]{BLUETOOTH_CONNECT, BLUETOOTH_SCAN, BLUETOOTH_ADVERTISE});
        assert Arrays.equals(BluetoothPermissions.missing(33, "Direct", false, name -> false),
            new String[]{BLUETOOTH_CONNECT, BLUETOOTH_ADVERTISE, POST_NOTIFICATIONS});
        assert Arrays.equals(BluetoothPermissions.missing(35, "Panel", true, BLUETOOTH_CONNECT::equals),
            new String[]{BLUETOOTH_SCAN});
        String[] requested = {BLUETOOTH_CONNECT, POST_NOTIFICATIONS};
        assert BluetoothPermissions.allowed(requested, new int[]{0, -1});
        assert !BluetoothPermissions.allowed(requested, new int[]{-1, 0});
        assert !BluetoothPermissions.allowed(requested, new int[0]);
        System.out.println("Android 8–15 Bluetooth and optional notification permissions passed");
    }
}
