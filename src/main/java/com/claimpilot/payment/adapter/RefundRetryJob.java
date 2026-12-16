package com.claimpilot.payment.adapter;

import com.claimpilot.payment.application.RefundService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Sweeps refunds whose retry time has come. Several instances may run it: each refund is leased per attempt. */
@Component
@ConditionalOnProperty(name = "claimpilot.jobs.enabled", havingValue = "true", matchIfMissing = true)
class RefundRetryJob {

    private static final Logger log = LoggerFactory.getLogger(RefundRetryJob.class);

    private final RefundService refunds;

    RefundRetryJob(RefundService refunds) {
        this.refunds = refunds;
    }

    @Scheduled(fixedDelayString = "${claimpilot.refunds.poll-interval:PT30S}")
    void sweep() {
        try {
            int paid = refunds.retryDue(50);
            if (paid > 0) {
                log.info("refund retry paid {} refund(s)", paid);
            }
        } catch (RuntimeException e) {
            log.warn("refund retry sweep failed, will run again: {}", e.toString());
        }
    }
}
