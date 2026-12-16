#!/usr/bin/env python3
"""ClaimPilot API client: an end-to-end check and a load test, in plain Python (no bash, jq or curl needed).

    python tools/claimpilot_client.py demo                       # the full business flow, with assertions
    python tools/claimpilot_client.py load --policies 50 --queries 400 --workers 8

Talks to the local compose stack through its published ports (API 8940, token issuer 8941). Standard library only.
It also doubles as executable documentation of the API: every call below is a real request.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

API = "http://127.0.0.1:8940"
IDP = "http://127.0.0.1:8941"


class Failure(AssertionError):
    pass


def token(identity: str) -> str:
    """Demo identity provider: the client_id becomes the subject. Its issuer comes from the Host header, which the API
    validates as the in-network name, hence the explicit header."""
    body = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": identity,
                                   "client_secret": "unused", "scope": "claimpilot"}).encode()
    req = urllib.request.Request(f"{IDP}/claimpilot/token", body, {"Host": "oauth:8080"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)["access_token"]


class Client:
    def __init__(self, identity: str):
        self.identity, self.tok = identity, token(identity)

    def call(self, method: str, path: str, body=None, headers: dict | None = None):
        h = {"Authorization": f"Bearer {self.tok}", "Content-Type": "application/json", **(headers or {})}
        req = urllib.request.Request(API + path, None if body is None else json.dumps(body).encode(), h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
                return r.status, (json.loads(raw) if raw else None), dict(r.headers)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw), dict(e.headers)
            except ValueError:
                return e.code, {"raw": raw[:200].decode(errors="replace")}, dict(e.headers)

    def expect(self, want: int, method: str, path: str, body=None, headers=None):
        status, data, hdrs = self.call(method, path, body, headers)
        if status != want:
            raise Failure(f"{method} {path} -> {status} (wanted {want}): {json.dumps(data)[:300]}")
        return data


def check(label: str, got, want) -> None:
    if got != want:
        raise Failure(f"{label}: got {got!r}, wanted {want!r}")
    print(f"  ok   {label}")


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def buy(c: Client, sum_minor=50_000_000, age=34) -> dict:
    q = c.expect(201, "POST", "/v1/quotes", {
        "productId": "health-shield", "holderName": "Demo Holder", "holderEmail": c.identity,
        "inputs": {"sumInsuredMinor": sum_minor, "numeric": {"age": age, "members": 2},
                   "categorical": {"region": "TIER2"}, "riders": ["MATERNITY"]}})
    return c.expect(201, "POST", f"/v1/quotes/{q['id']}/bind", {"paymentToken": "tok_visa_demo", "autopay": True},
                    {"Idempotency-Key": f"bind-{q['id']}"})


def demo() -> None:
    run = uuid.uuid4().hex[:8]
    cust, other = Client(f"cust-{run}@demo.example.test"), Client(f"other-{run}@demo.example.test")
    mgr = Client("manager@demo.example.test")

    print("== identity and roles")
    check("customer role", cust.expect(200, "GET", "/v1/me")["role"], "CUSTOMER")
    check("bootstrap manager role", mgr.expect(200, "GET", "/v1/me")["role"], "MANAGER")

    print("== quote and bind (idempotent)")
    q = cust.expect(201, "POST", "/v1/quotes", {
        "productId": "health-shield", "holderName": "Demo Holder", "holderEmail": cust.identity,
        "inputs": {"sumInsuredMinor": 50_000_000, "numeric": {"age": 34, "members": 2},
                   "categorical": {"region": "TIER2"}, "riders": ["MATERNITY"]}})
    print(f"  premium {q['premium']['totalMinor']} paise")
    key = {"Idempotency-Key": f"bind-{q['id']}"}
    b1 = cust.expect(201, "POST", f"/v1/quotes/{q['id']}/bind", {"paymentToken": "tok_visa_demo", "autopay": True}, key)
    _, b2, h2 = cust.call("POST", f"/v1/quotes/{q['id']}/bind", {"paymentToken": "tok_visa_demo", "autopay": True}, key)
    check("retry is a replay, not a second charge", h2.get("Idempotent-Replayed"), "true")
    check("same policy returned", b2["policyId"], b1["policyId"])
    policy = b1["policyId"]
    check("a stranger cannot see the policy", other.call("GET", f"/v1/policies/{policy}")[0], 404)
    draft = {k: v for k, v in cust.expect(200, "GET", "/v1/products/health-shield").items() if k not in ("version", "createdAt")}
    draft.update(productId=f"intruder-{run}", name="Not allowed")
    check("customers cannot publish products", cust.call("POST", "/v1/products", draft)[0], 403)

    print("== bitemporal endorsement")
    before = iso(datetime.now(timezone.utc))
    time.sleep(1)
    eff = iso(datetime.now(timezone.utc) + timedelta(days=1))
    later = iso(datetime.now(timezone.utc) + timedelta(days=2))
    e = cust.expect(201, "POST", f"/v1/policies/{policy}/endorsements",
                    {"effectiveFrom": eff, "sumInsuredMinor": 80_000_000, "paymentToken": "tok_visa_demo"},
                    {"Idempotency-Key": f"e-{policy}"})
    print(f"  premium delta {e['premiumDeltaMinor']} paise, receipt {e['receiptNo']}")
    sums = lambda qs: cust.expect(200, "GET", f"/v1/policies/{policy}{qs}")["cover"]["coverage"]["inputs"]["sumInsuredMinor"]
    check("cover after the change", sums(f"?validAt={urllib.parse.quote(later)}"), 80_000_000)
    check("what we believed before recording it", sums(f"?validAt={urllib.parse.quote(later)}&asOf={urllib.parse.quote(before)}"), 50_000_000)
    check("cover today is unchanged", sums(""), 50_000_000)

    print("== paging, filtering and scope")
    for _ in range(3):
        buy(cust)
    r = cust.call("GET", "/v1/policies?size=2&page=1")
    check("page size honoured", len(r[1]), 2)
    check("total count in a header", int(r[2]["X-Total-Count"]) >= 4, True)
    check("customers only see their own", other.expect(200, "GET", "/v1/policies"), [])
    check("customers cannot filter by fraud score", cust.call("GET", "/v1/claims?minFraudScore=0.5")[0], 403)

    print("== quote rate limit is per subject")
    spammer = Client(f"spam-{run}@demo.example.test")
    codes = [spammer.call("POST", "/v1/quotes", {
        "productId": "health-shield", "holderName": "S", "holderEmail": spammer.identity,
        "inputs": {"sumInsuredMinor": 50_000_000, "numeric": {"age": 30, "members": 1}, "categorical": {"region": "TIER2"}, "riders": []}})[0]
        for _ in range(14)]
    check("a burst eventually gets 429", 429 in codes, True)
    check("and others are unaffected", other.call("POST", "/v1/quotes", {
        "productId": "health-shield", "holderName": "O", "holderEmail": other.identity,
        "inputs": {"sumInsuredMinor": 50_000_000, "numeric": {"age": 30, "members": 1}, "categorical": {"region": "TIER2"}, "riders": []}})[0], 201)

    print("== correlation id and OpenAPI")
    _, _, hdrs = cust.call("GET", "/v1/me", headers={"X-Correlation-Id": "demo-trace-1"})
    check("correlation id echoed", hdrs.get("X-Correlation-Id"), "demo-trace-1")
    with urllib.request.urlopen(f"{API}/v3/api-docs", timeout=10) as r:
        check("OpenAPI document served", "/v1/claims" in json.load(r)["paths"], True)
    print("demo passed")


def load(policies: int, queries: int, workers: int) -> None:
    print(f"== setup: {policies} policies")
    c = Client(f"load-{uuid.uuid4().hex[:8]}@demo.example.test")
    ids: list[str] = []
    t0 = time.perf_counter()
    for _ in range(policies):
        while True:  # the quote limiter (burst 10, 30/min by default) is part of the system; respect Retry-After
            status, data, hdrs = c.call("POST", "/v1/quotes", {
                "productId": "health-shield", "holderName": "Load", "holderEmail": c.identity,
                "inputs": {"sumInsuredMinor": 50_000_000, "numeric": {"age": 34, "members": 2}, "categorical": {"region": "TIER2"}, "riders": []}})
            if status == 429:
                time.sleep(int(hdrs.get("Retry-After", "2")))
                continue
            assert status == 201, data
            ids.append(c.expect(201, "POST", f"/v1/quotes/{data['id']}/bind", {"paymentToken": "tok_visa_demo"},
                                {"Idempotency-Key": f"b-{data['id']}"})["policyId"])
            break
    print(f"  created {len(ids)} policies in {time.perf_counter() - t0:.1f}s")

    def one(i: int) -> float:
        start = time.perf_counter()
        s, _, _ = c.call("GET", f"/v1/policies/{ids[i % len(ids)]}")
        if s != 200:
            raise Failure(f"read returned {s}")
        return (time.perf_counter() - start) * 1000

    print(f"== {queries} reads with {workers} workers")
    t1 = time.perf_counter()
    with cf.ThreadPoolExecutor(workers) as ex:
        lat = sorted(ex.map(one, range(queries)))
    wall = time.perf_counter() - t1
    pct = lambda p: lat[min(len(lat) - 1, int(len(lat) * p))]
    print(f"  throughput {queries / wall:.0f} req/s   mean {statistics.mean(lat):.1f} ms   "
          f"p50 {pct(.5):.1f}   p95 {pct(.95):.1f}   p99 {pct(.99):.1f}   max {lat[-1]:.1f} ms")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("demo")
    l = sub.add_parser("load")
    l.add_argument("--policies", type=int, default=30)
    l.add_argument("--queries", type=int, default=300)
    l.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    try:
        demo() if a.cmd == "demo" else load(a.policies, a.queries, a.workers)
    except (Failure, urllib.error.URLError) as e:
        print(f"FAILED: {e}", file=sys.stderr)
        sys.exit(1)
