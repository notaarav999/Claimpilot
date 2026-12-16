package com.claimpilot.quote.application;

import com.claimpilot.quote.domain.Quote;

import java.util.Set;

/** Optional quote filters, combined with AND. */
public record QuoteQuery(Quote.QuoteStatus status, String productId, Long minTotalMinor, Long maxTotalMinor,
                         boolean allQuotes) {

    public static final Set<String> SORTS = Set.of("createdAt", "totalMinor", "expiresAt");
}
