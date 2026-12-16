package com.claimpilot.fraud.domain;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

class UnionFindTest {

    @Test
    void unknownElementsStartAsTheirOwnSet() {
        UnionFind uf = new UnionFind();
        assertThat(uf.contains("a")).isFalse();
        assertThat(uf.find("a")).isEqualTo("a");
        assertThat(uf.contains("a")).isTrue();
        assertThat(uf.find("a")).isNotEqualTo(uf.find("b"));
    }

    @Test
    void unionIsTransitiveSymmetricAndIdempotent() {
        UnionFind uf = new UnionFind();
        uf.union("a", "b");
        uf.union("c", "b");
        assertThat(uf.find("a")).isEqualTo(uf.find("c"));
        String root = uf.find("a");
        assertThat(uf.union("c", "a")).as("re-uniting members of one set changes nothing").isEqualTo(root);
        assertThat(uf.union("a", "a")).isEqualTo(root);
        assertThat(uf.find("d")).isNotEqualTo(root);
    }

    @Test
    void theLargerSetKeepsItsRootSoTreesStayShallow() {
        UnionFind uf = new UnionFind();
        uf.union("a", "b");
        uf.union("a", "c");           // set of three rooted at the root of {a,b,c}
        String big = uf.find("a");
        assertThat(uf.union("x", "a")).as("a singleton joins the larger set, not the other way round").isEqualTo(big);
    }

    @Test
    void aMillionChainedUnionsDoNotOverflowTheStackAndStayFast() {
        // An iterative find: a recursive one would overflow on a chain this deep. Union by size plus path halving
        // keeps the amortised cost per operation near-constant (inverse Ackermann), so this takes well under a second.
        assertTimeoutPreemptively(Duration.ofSeconds(10), () -> {
            UnionFind uf = new UnionFind();
            int n = 1_000_000;
            for (int i = 1; i < n; i++) {
                uf.union("n" + (i - 1), "n" + i);
            }
            assertThat(uf.find("n0")).isEqualTo(uf.find("n" + (n - 1)));
        });
    }

    @Test
    void agreesWithABruteForceLabellingOnRandomOperations() {
        Random rnd = new Random(42);
        int n = 200;
        int[] label = new int[n];
        for (int i = 0; i < n; i++) {
            label[i] = i;
        }
        UnionFind uf = new UnionFind();
        for (int step = 0; step < 2_000; step++) {
            int a = rnd.nextInt(n);
            int b = rnd.nextInt(n);
            uf.union("e" + a, "e" + b);
            int from = label[a];
            int to = label[b];
            for (int i = 0; i < n; i++) {
                if (label[i] == from) {
                    label[i] = to;
                }
            }
            int x = rnd.nextInt(n);
            int y = rnd.nextInt(n);
            assertThat(uf.find("e" + x).equals(uf.find("e" + y))).as("step %d: %d ~ %d", step, x, y)
                    .isEqualTo(label[x] == label[y]);
        }
    }
}
