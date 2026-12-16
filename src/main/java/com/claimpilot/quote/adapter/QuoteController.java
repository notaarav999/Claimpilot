package com.claimpilot.quote.adapter;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import com.claimpilot.idempotency.adapter.IdempotentResponses;
import com.claimpilot.quote.application.BindService;
import com.claimpilot.quote.application.BindService.BindRequest;
import com.claimpilot.quote.application.BindService.BindResult;
import com.claimpilot.quote.application.QuoteService;
import com.claimpilot.quote.application.QuoteService.QuoteRequest;
import com.claimpilot.quote.domain.Quote;
import com.claimpilot.quote.application.QuoteQuery;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.security.Caller;
import com.claimpilot.shared.web.Paged;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@Tag(name = "Quotes")
class QuoteController {

    private final QuoteService quotes;
    private final BindService binder;

    QuoteController(QuoteService quotes, BindService binder) {
        this.quotes = quotes;
        this.binder = binder;
    }

    @Operation(summary = "Create a premium quote with a step-by-step breakdown")

    @PostMapping("/v1/quotes")
    @ResponseStatus(HttpStatus.CREATED)
    Quote create(Caller caller, @RequestBody QuoteRequest r) {
        return quotes.create(caller, r);
    }

    @Operation(summary = "List my quotes (or all, for staff) with filters and paging")

    @GetMapping("/v1/quotes")
    ResponseEntity<List<Quote>> list(Caller caller, @RequestParam(required = false) Quote.QuoteStatus status,
                                     @RequestParam(required = false) String productId,
                                     @RequestParam(required = false) Long minTotalMinor,
                                     @RequestParam(required = false) Long maxTotalMinor,
                                     @RequestParam(required = false) String scope,
                                     @RequestParam(required = false) Integer page,
                                     @RequestParam(required = false) Integer size,
                                     @RequestParam(required = false) String sort,
                                     @RequestParam(required = false) String dir) {
        if (scope != null && !scope.equals("all") && !scope.equals("mine")) {
            throw new IllegalArgumentException("scope must be mine or all");
        }
        var query = new QuoteQuery(status, productId, minTotalMinor, maxTotalMinor, "all".equals(scope));
        var req = PageRequest.of(page, size, sort, dir, QuoteQuery.SORTS, "createdAt", true);
        return Paged.of(quotes.search(caller, query, req));
    }

    @Operation(summary = "Read a quote")

    @GetMapping("/v1/quotes/{id}")
    Quote get(Caller caller, @PathVariable UUID id) {
        return quotes.get(caller, id);
    }

    @Operation(summary = "Pay and issue the policy; safe to retry with the same Idempotency-Key")

    @PostMapping("/v1/quotes/{id}/bind")
    ResponseEntity<BindResult> bind(Caller caller, @PathVariable UUID id,
                                    @RequestHeader(name = IdempotentResponses.KEY_HEADER, required = false) String key,
                                    @RequestBody BindRequest r) {
        return IdempotentResponses.of(binder.bind(caller, id, key, r), HttpStatus.CREATED);
    }
}
