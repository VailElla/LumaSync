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
        assert !panel.recovery.subscribed();
        panel.recovery.lost(); // No retry of a failed initial selection.
        assert panel.task == null && panel.failures == 1;
        int original = panel.recovery.ready();
        int output = light.recovery.ready();
        assert panel.recovery.accepts(original);
        panel.recovery.lost();
        assert !panel.recovery.accepts(original) && light.recovery.accepts(output);
        panel.recovery.lost();
        panel.advance(1000);
        assert !panel.recovery.subscribed() && light.recovery.subscribed();
        assert !panel.recovery.accepts(original);
        assert panel.attempts == 1 && panel.interruptions == 1;
        assert light.attempts == 0 && light.task == null;
        panel.recovery.lost(); // Service discovery timed out.
        panel.advance(2000);
        int recovered = panel.recovery.ready(); // CCCD accepted. Reset backoff.
        assert panel.recovery.ready() == recovered; // Duplicate completion is not a new link.
        assert panel.recovery.subscribed();
        assert panel.recovery.accepts(recovered) && !panel.recovery.accepts(original);
        assert light.recovery.accepts(output);
        panel.recovery.lost();
        panel.advance(1000);
        assert panel.interruptions == 2;
        panel.recovery.lost();
        Runnable stale = panel.task;
        panel.recovery.reset(); // User pressed Stop, then opened a new session.
        assert panel.task == null && !panel.recovery.accepts(recovered);
        int reopened = panel.recovery.ready();
        assert panel.recovery.accepts(reopened) && !panel.recovery.accepts(recovered);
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
        assert !light.recovery.accepts(output);
        assert light.failures == 1 && light.task == null;
        System.out.println("Independent GATT retry, reset, cancellation and exhaustion passed");
    }
}
