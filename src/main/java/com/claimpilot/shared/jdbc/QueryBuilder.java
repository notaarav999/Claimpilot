package com.claimpilot.shared.jdbc;

import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Builds a filtered, sorted, paged SELECT without ever putting a user-supplied string into SQL text.
 *
 * <ul>
 *   <li>Filter <i>values</i> are always bound parameters ({@code :p0}, {@code :p1} ...). A filter whose value is
 *       null is simply not added, so the database sees only the predicates that matter and can use the right index
 *       (a catch-all {@code (:x is null or col = :x)} defeats the planner).</li>
 *   <li>The sort <i>column</i> comes from a fixed map from API key to column expression; anything else was already
 *       rejected when the {@link PageRequest} was built.</li>
 *   <li>Ordering always ends with a unique tiebreaker so pages never overlap or skip rows.</li>
 * </ul>
 */
public final class QueryBuilder {

    private final String select;
    private final String from;
    private final List<String> clauses = new ArrayList<>();
    private final Map<String, Object> params = new LinkedHashMap<>();

    /** @param select columns, without {@code select}; @param from the FROM clause, with joins, without {@code from} */
    public QueryBuilder(String select, String from) {
        this.select = select;
        this.from = from;
    }

    /** Adds {@code template} (use {@code {}} where the value goes) if {@code value} is not null. */
    public QueryBuilder where(String template, Object value) {
        if (value != null) {
            String name = "p" + params.size();
            params.put(name, value);
            clauses.add(template.replace("{}", ":" + name));
        }
        return this;
    }

    /** Adds a fixed predicate that has no parameter. */
    public QueryBuilder where(String fixed) {
        clauses.add(fixed);
        return this;
    }

    private String whereSql() {
        return clauses.isEmpty() ? "" : " where " + String.join(" and ", clauses);
    }

    /**
     * Runs the query and returns one page. The total comes from {@code count(*) over()} in the same statement, so a
     * page costs one round trip. The window total is lost when the requested page is past the end (no rows), so only
     * then a separate count runs.
     */
    public <T> Page<T> fetch(JdbcClient db, PageRequest page, Map<String, String> sortColumns, String tiebreaker,
                             RowMapper<T> mapper) {
        String column = sortColumns.get(page.sort());
        if (column == null) {
            throw new IllegalArgumentException("unmapped sort key " + page.sort());
        }
        String sql = "select " + select + ", count(*) over() as total_rows from " + from + whereSql()
                + " order by " + column + (page.descending() ? " desc" : " asc") + " nulls last, " + tiebreaker
                + " limit " + page.size() + " offset " + page.offset();
        var spec = db.sql(sql);
        for (var e : params.entrySet()) {
            spec = spec.param(e.getKey(), e.getValue());
        }
        record Hit<R>(R row, long total) {
        }
        List<Hit<T>> hits = spec.query((rs, i) -> new Hit<>(mapper.mapRow(rs, i), rs.getLong("total_rows"))).list();
        long total = !hits.isEmpty() ? hits.get(0).total() : page.page() > 1 ? count(db) : 0;
        return new Page<>(hits.stream().map(Hit::row).toList(), page, total);
    }

    private long count(JdbcClient db) {
        var spec = db.sql("select count(*) from " + from + whereSql());
        for (var e : params.entrySet()) {
            spec = spec.param(e.getKey(), e.getValue());
        }
        return spec.query(Long.class).single();
    }
}
