// SPDX-License-Identifier: Apache-2.0
package io.github.vailella.lumasync;

// A deterministic radio clock. No Android runtime, adapter or wall-clock sleeps.
public final class GattRecoveryTest implements GattRecovery.Driver {
    private final GattRecovery recovery = new GattRecovery(this);
    private Runnable task;
    private long delay;
    private int attempts, interruptions, failures;

    @Override public void schedule(Runnable next, long ms) {
        assert task == null;
        task = next;
        delay = ms;
    }
    @Override public void cancel(Runnable previous) {
        assert task == previous;
        task = null;
    }
    @Override public void reconnect() { attempts++; }
    @Override public void interrupted() { interruptions++; }
    @Override public void exhausted() { failures++; }

    private void advance(long expected) {
        assert task != null && delay == expected;
        Runnable current = task;
        task = null;
        current.run();
    }

    public static void main(String[] args) {
        GattRecoveryTest panel = new GattRecoveryTest();
        GattRecoveryTest light = new GattRecoveryTest();
        panel.recovery.lost(); // No retry of a failed initial selection.
        assert panel.task == null && panel.failures == 1;
        panel.recovery.ready();
        light.recovery.ready();
        panel.recovery.lost();
        panel.recovery.lost();
        panel.advance(1000);
        assert panel.attempts == 1 && panel.interruptions == 1;
        assert light.attempts == 0 && light.task == null;
        panel.recovery.lost(); // Service discovery timed out.
        panel.advance(2000);
        panel.recovery.ready(); // CCCD accepted. Reset backoff.
        panel.recovery.lost();
        panel.advance(1000);
        assert panel.interruptions == 2;
        panel.recovery.lost();
        Runnable stale = panel.task;
        panel.recovery.reset(); // User pressed Stop, then opened a new session.
        assert panel.task == null;
        panel.recovery.ready();
        panel.recovery.lost();
        stale.run();
        assert panel.attempts == 3;
        panel.advance(1000);
        panel.recovery.reset();
        for (long delay : new long[]{1000, 2000, 4000, 8000, 16000}) {
            light.recovery.lost();
            light.advance(delay);
        }
        light.recovery.lost();
        assert light.attempts == 5 && light.interruptions == 1;
        assert light.failures == 1 && light.task == null;
        System.out.println("Independent GATT retry, reset, cancellation and exhaustion passed");
    }
}
