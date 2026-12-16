package com.claimpilot.product.application;

import com.claimpilot.product.domain.InvalidProductException;
import com.claimpilot.product.domain.ProductVersion;
import com.claimpilot.product.domain.rating.Premium;
import com.claimpilot.product.domain.rating.RatingEngine;
import com.claimpilot.product.domain.rating.RatingInput;
import com.claimpilot.product.domain.RatingException;
import com.claimpilot.shared.cache.TtlCache;
import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.error.ApiException;
import com.claimpilot.shared.security.Caller;
import com.claimpilot.shared.security.Role;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.List;
import java.util.Optional;

/**
 * Products are published, never edited. Publishing a change makes version n+1; quotes use the latest version
 * and policies keep theirs, so a rate change never silently reprices an existing policy mid-term.
 */
@Service
public class ProductCatalog {

    private final ProductRepository products;
    private final RatingEngine rating;
    private final Clock clock;
    private final TtlCache cache;
    private final ObjectMapper json;
    private final ClaimPilotProperties.Redis cfg;

    public ProductCatalog(ProductRepository products, RatingEngine rating, Clock clock, TtlCache cache,
                          ObjectMapper json, ClaimPilotProperties props) {
        this.products = products;
        this.rating = rating;
        this.clock = clock;
        this.cache = cache;
        this.json = json;
        this.cfg = props.redis();
    }

    public ProductVersion publish(Caller caller, ProductVersion draft) {
        caller.require(Role.MANAGER);
        int next = products.latest(draft.productId()).map(p -> p.version() + 1).orElse(1);
        ProductVersion v = draft.withVersion(next, clock.instant());
        if (!products.insert(v, caller.subject())) {
            throw ApiException.conflict("concurrent-publish", "another version of " + draft.productId()
                    + " was published at the same moment; retry");
        }
        // "latest" just moved: drop the cached pointer so quotes price on the new version at once. Published
        // versions themselves never change, so their cache entries stay valid.
        cache.evict(latestKey(draft.productId()));
        return v;
    }

    /** Used by seeding: publish version 1 only if the product doesn't exist at all. */
    public boolean seed(ProductVersion v1) {
        if (products.latest(v1.productId()).isPresent()) {
            return false;
        }
        return products.insert(v1.withVersion(1, clock.instant()), "seed");
    }

    /** Read-through, short TTL: the one cached value that can change, and only by a publish (which evicts it). */
    public ProductVersion latest(String productId) {
        String key = latestKey(productId);
        Optional<ProductVersion> hit = cached(key);
        if (hit.isPresent()) {
            return hit.get();
        }
        ProductVersion v = products.latest(productId)
                .orElseThrow(() -> ApiException.notFound("product " + productId));
        store(key, v, cfg.productLatestTtl());
        return v;
    }

    /** Read-through, long TTL: a published version is immutable (the table forbids updates), so it cannot go stale. */
    public ProductVersion version(String productId, int version) {
        String key = "product:" + productId + ":v" + version;
        Optional<ProductVersion> hit = cached(key);
        if (hit.isPresent()) {
            return hit.get();
        }
        ProductVersion v = products.find(productId, version)
                .orElseThrow(() -> ApiException.notFound("product " + productId + " v" + version));
        store(key, v, cfg.productVersionTtl());
        return v;
    }

    private static String latestKey(String productId) {
        return "product:" + productId + ":latest";
    }

    private Optional<ProductVersion> cached(String key) {
        return cache.get(key).flatMap(text -> {
            try {
                return Optional.of(json.readValue(text, ProductVersion.class));
            } catch (JsonProcessingException e) {
                cache.evict(key); // an unreadable entry (for example after a schema change) is just a miss
                return Optional.empty();
            }
        });
    }

    private void store(String key, ProductVersion v, java.time.Duration ttl) {
        try {
            cache.put(key, json.writeValueAsString(v), ttl);
        } catch (JsonProcessingException e) {
            // not cacheable; the database still answers
        }
    }

    public List<ProductVersion> list() {
        return products.latestOfEach();
    }

    /** Rating failures are the caller's input problem, so they surface as 422 with the reason. */
    public Premium price(ProductVersion product, RatingInput input) {
        try {
            return rating.price(product, input);
        } catch (RatingException | InvalidProductException e) {
            throw ApiException.unprocessable("cannot-rate", e.getMessage());
        }
    }
}
