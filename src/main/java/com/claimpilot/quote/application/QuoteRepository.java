package com.claimpilot.quote.application;

import com.claimpilot.quote.domain.Quote;

import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;

import java.util.Optional;
import java.util.UUID;

public interface QuoteRepository {

    void insert(Quote q);

    Optional<Quote> find(UUID id);

    /** Row-locks the quote for the rest of the transaction. */
    Optional<Quote> lock(UUID id);

    void markBound(UUID id, UUID policyId);

    /** Filtered page; {@code scopeSubject} limits to quotes the subject requested or sold (null = all). */
    Page<Quote> search(QuoteQuery query, String scopeSubject, PageRequest page);
}
