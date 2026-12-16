package com.claimpilot.support;

import com.claimpilot.shared.mail.Mailer;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Wraps the real mailer so a test can make sends to one address fail a set number of times. It is how the Kafka
 * tests produce a failure that is real from the consumer's point of view: the notification transaction throws,
 * rolls back, and the error handler has to decide what to do with the record.
 */
public final class FaultInjectingMailer implements Mailer {

    private static final Map<String, AtomicInteger> FAILURES = new ConcurrentHashMap<>();
    private static final Map<String, AtomicInteger> ATTEMPTS = new ConcurrentHashMap<>();

    private final Mailer delegate;

    public FaultInjectingMailer(Mailer delegate) {
        this.delegate = delegate;
    }

    /** The next {@code times} sends to {@code address} throw. */
    public static void failNext(String address, int times) {
        FAILURES.put(address, new AtomicInteger(times));
    }

    /** How many sends to {@code address} were attempted, failed or not. */
    public static int attempts(String address) {
        AtomicInteger n = ATTEMPTS.get(address);
        return n == null ? 0 : n.get();
    }

    @Override
    public void send(List<String> to, String subject, String body, Attachment attachment) {
        for (String address : to) {
            ATTEMPTS.computeIfAbsent(address, a -> new AtomicInteger()).incrementAndGet();
            AtomicInteger left = FAILURES.get(address);
            if (left != null && left.getAndUpdate(n -> n > 0 ? n - 1 : 0) > 0) {
                throw new IllegalStateException("injected SMTP failure for " + address);
            }
        }
        delegate.send(to, subject, body, attachment);
    }
}
