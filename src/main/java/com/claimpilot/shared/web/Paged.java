package com.claimpilot.shared.web;

import com.claimpilot.shared.domain.Page;
import org.springframework.http.ResponseEntity;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

import java.util.List;

/**
 * Keeps list endpoints returning a plain JSON array (so existing clients keep working) and carries the paging
 * metadata in headers: {@code X-Total-Count}, {@code X-Page}, {@code X-Page-Size}, {@code X-Total-Pages}, and an RFC
 * 8288 {@code Link} header with rel next/prev/first/last.
 */
public final class Paged {

    public static final List<String> HEADERS = List.of("X-Total-Count", "X-Page", "X-Page-Size", "X-Total-Pages", "Link");

    private Paged() {
    }

    public static <T> ResponseEntity<List<T>> of(Page<T> page) {
        var builder = ResponseEntity.ok()
                .header("X-Total-Count", Long.toString(page.total()))
                .header("X-Page", Integer.toString(page.request().page()))
                .header("X-Page-Size", Integer.toString(page.request().size()))
                .header("X-Total-Pages", Integer.toString(page.totalPages()));
        StringBuilder link = new StringBuilder();
        append(link, page.request().page() > 1 ? 1 : 0, "first");
        append(link, page.request().page() > 1 ? page.request().page() - 1 : 0, "prev");
        append(link, page.hasNext() ? page.request().page() + 1 : 0, "next");
        append(link, page.hasNext() ? page.totalPages() : 0, "last");
        if (!link.isEmpty()) {
            builder.header("Link", link.toString());
        }
        return builder.body(page.items());
    }

    private static void append(StringBuilder out, int target, String rel) {
        if (target == 0) {
            return;
        }
        String url = ServletUriComponentsBuilder.fromCurrentRequest().replaceQueryParam("page", target)
                .build().toUriString();
        if (!out.isEmpty()) {
            out.append(", ");
        }
        out.append('<').append(url).append(">; rel=\"").append(rel).append('"');
    }
}
