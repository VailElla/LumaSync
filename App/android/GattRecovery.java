// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

// Main-thread policy. Only a previously usable connection may retry.
// The owner discards its GATT handle and characteristic state on every loss.
final class GattRecovery {
    interface Driver {
        void schedule(Runnable task, long delayMs);
        void cancel(Runnable task);
        void reconnect();
        void interrupted();
        void exhausted();
    }

    private final Driver driver;
    private boolean established;
    private int retries;
    private int generation;
    private Runnable pending;

    GattRecovery(Driver driver) { this.driver = driver; }

    int ready() {
        if (subscribed()) return generation;
        reset();
        established = true;
        return ++generation;
    }

    // A selection survives recovery, but a write queued by the WebView
    // belongs only to the GATT subscription that produced it.
    boolean subscribed() { return established && retries == 0; }

    boolean accepts(int id) { return subscribed() && generation == id; }

    void reset() {
        if (pending != null) driver.cancel(pending);
        pending = null;
        retries = 0;
        established = false;
    }

    void lost() {
        if (pending != null) return;
        if (!established || retries >= 5) {
            reset();
            driver.exhausted();
            return;
        }
        if (retries == 0) driver.interrupted();
        pending = new Runnable() {
            @Override public void run() {
                if (pending != this) return;
                pending = null;
                driver.reconnect();
            }
        };
        driver.schedule(pending, 1000L << retries++);
    }
}
