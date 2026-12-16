package com.claimpilot.shared.domain;

import java.util.Locale;
import java.util.Set;

/**
 * A validated page request. {@code sort} is always one of the keys the endpoint allows; the adapter maps that key
 * to a column, so user input never reaches an ORDER BY clause.
 *
 * <p>Pages are 1-based. Offset paging is O(offset) in the database, so depth is capped at
 * {@value #MAX_OFFSET} rows: callers needing to walk a larger set narrow it with filters instead.
 */
public record PageRequest(int page, int size, String sort, boolean descending) {

    public static final int DEFAULT_SIZE = 200;
    public static final int MAX_SIZE = 200;
    public static final int MAX_OFFSET = 10_000;

    public PageRequest {
        if (page < 1) {
            throw new IllegalArgumentException("page starts at 1");
        }
        if (size < 1 || size > MAX_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_SIZE);
        }
        if ((long) (page - 1) * size > MAX_OFFSET) {
            throw new IllegalArgumentException("paging deeper than " + MAX_OFFSET
                    + " rows is not supported; narrow the result with filters");
        }
    }

    public static PageRequest of(Integer page, Integer size, String sort, String dir, Set<String> allowedSorts,
                                 String defaultSort, boolean defaultDescending) {
        String s = sort == null || sort.isBlank() ? defaultSort : sort.strip();
        if (!allowedSorts.contains(s)) {
            throw new IllegalArgumentException("sort must be one of " + allowedSorts.stream().sorted().toList());
        }
        boolean desc = defaultDescending;
        if (dir != null && !dir.isBlank()) {
            switch (dir.strip().toLowerCase(Locale.ROOT)) {
                case "asc" -> desc = false;
                case "desc" -> desc = true;
                default -> throw new IllegalArgumentException("dir must be asc or desc");
            }
        }
        return new PageRequest(page == null ? 1 : page, size == null ? DEFAULT_SIZE : size, s, desc);
    }

    public int offset() {
        return (page - 1) * size;
    }
}
