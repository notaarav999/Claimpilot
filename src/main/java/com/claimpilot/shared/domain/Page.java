package com.claimpilot.shared.domain;

import java.util.List;
import java.util.function.Function;

/** One page of a larger result, with the total so a client can render "page 3 of 12". */
public record Page<T>(List<T> items, PageRequest request, long total) {

    public int totalPages() {
        return (int) ((total + request.size() - 1) / request.size());
    }

    public boolean hasNext() {
        return request.page() < totalPages();
    }

    public <R> Page<R> map(Function<? super T, ? extends R> f) {
        return new Page<>(items.stream().<R>map(f).toList(), request, total);
    }
}
