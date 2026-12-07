package com.chilema;

import static com.chilema.Data.*;

import jakarta.validation.Valid;
import java.time.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ApiController {
  private final Db db;
  private final ShopService shop;
  private final CatalogService catalog;
  private final OrderService orders;
  private final Json json;
  private final BehaviorEventService behavior;

  public ApiController(
      Db db,
      ShopService shop,
      CatalogService catalog,
      OrderService orders,
      Json json,
      BehaviorEventService behavior) {
    this.db = db;
    this.shop = shop;
    this.catalog = catalog;
    this.orders = orders;
    this.json = json;
    this.behavior = behavior;
  }

  @GetMapping("/meta")
  Object meta() {
    return map(
        "name",
        "吃了吗",
        "version",
        "1.0.0",
        "businessData",
        "SIMULATED",
        "instanceId",
        ProcessHandle.current().pid(),
        "currency",
        "CNY",
        "moneyUnit",
        "fen");
  }

  @GetMapping("/stores")
  Object stores() {
    return catalog.stores();
  }

  @GetMapping("/stores/{id}/menu")
  Object menu(@PathVariable long id) {
    return catalog.menu(id, "");
  }

  @GetMapping("/menu")
  Object search(
      @RequestParam(defaultValue = "") String q, @RequestParam(required = false) Long storeId) {
    if (q.length() > 100) throw new ApiException(400, "QUERY_TOO_LONG", "搜索内容过长");
    return catalog.menu(storeId, q);
  }

  @GetMapping("/addresses")
  Object addresses(@AuthenticationPrincipal SecurityConfig.User u) {
    return db.addresses(u.id());
  }

  @GetMapping("/cart")
  Object cart(@AuthenticationPrincipal SecurityConfig.User u) {
    return shop.cart(u.id());
  }

  @PatchMapping("/cart")
  Object cart(
      @AuthenticationPrincipal SecurityConfig.User u, @Valid @RequestBody Requests.CartChange r) {
    return shop.change(u.id(), r);
  }

  @DeleteMapping("/cart")
  Object clear(@AuthenticationPrincipal SecurityConfig.User u, @RequestParam long version) {
    return shop.clear(u.id(), version);
  }

  @GetMapping("/coupons")
  Object coupons(
      @AuthenticationPrincipal SecurityConfig.User u,
      @RequestParam(required = false) Long storeId) {
    return shop.coupons(u.id(), storeId);
  }

  @PostMapping("/coupons/{id}/claims")
  Object claim(@AuthenticationPrincipal SecurityConfig.User u, @PathVariable long id) {
    return shop.claim(u.id(), id);
  }

  @PostMapping("/quotes")
  Object quote(
      @AuthenticationPrincipal SecurityConfig.User u, @Valid @RequestBody Requests.Quote r) {
    return shop.quote(u.id(), r);
  }

  @PostMapping("/orders")
  Object place(
      @AuthenticationPrincipal SecurityConfig.User u,
      @RequestHeader(value = "Idempotency-Key", required = false) String key,
      @Valid @RequestBody Requests.PlaceOrder r) {
    try {
      return orders.place(u.id(), key, r);
    } catch (ApiException e) {
      if ("PRICE_CHANGED".equals(e.code) || "QUOTE_EXPIRED".equals(e.code)) {
        // The failed order transaction has rolled back before generating a separately committed
        // fresh quote.
        Map<String, Object> fresh;
        try {
          fresh = shop.renewQuote(u.id(), r.quoteId());
        } catch (ApiException unavailable) {
          throw e;
        }
        throw new ApiException(
            e.status, e.code, e.getMessage(), map("quote", fresh, "requiresConfirmation", true));
      }
      throw e;
    }
  }

  @GetMapping("/orders")
  Object list(@AuthenticationPrincipal SecurityConfig.User u) {
    return orders.list(u.id());
  }

  @GetMapping("/orders/{id}")
  Object order(@AuthenticationPrincipal SecurityConfig.User u, @PathVariable String id) {
    return orders.get(u.id(), id);
  }

  @PostMapping("/orders/{id}/payments")
  Object pay(
      @AuthenticationPrincipal SecurityConfig.User u,
      @PathVariable String id,
      @RequestHeader(value = "Idempotency-Key", required = false) String key) {
    return orders.pay(u.id(), id, key);
  }

  @PostMapping("/orders/{id}/cancellations")
  Object cancel(
      @AuthenticationPrincipal SecurityConfig.User u,
      @PathVariable String id,
      @RequestHeader(value = "Idempotency-Key", required = false) String key) {
    return orders.cancel(u.id(), id, key);
  }

  @GetMapping("/operations/{operation}/by-key/{key}")
  Object operation(
      @AuthenticationPrincipal SecurityConfig.User u,
      @PathVariable String operation,
      @PathVariable String key) {
    return orders.operation(u.id(), operation, key);
  }

  @GetMapping("/wallet")
  Object wallet(@AuthenticationPrincipal SecurityConfig.User u) {
    return map("balance", db.balance(u.id()), "currency", "CNY", "simulated", true);
  }

  @GetMapping("/wallet/ledger")
  Object ledger(@AuthenticationPrincipal SecurityConfig.User u) {
    return db.ledger(u.id()).stream()
        .map(
            r ->
                map(
                    "id",
                    n(r, "id"),
                    "type",
                    s(r, "business_type"),
                    "orderId",
                    s(r, "business_id"),
                    "amount",
                    n(r, "amount"),
                    "balanceAfter",
                    n(r, "balance_after"),
                    "createdAt",
                    iso(r, "created_at")))
        .toList();
  }

  @PostMapping("/behavior-events/batch")
  @Transactional
  Object behavior(
      @AuthenticationPrincipal SecurityConfig.User u,
      @Valid @RequestBody Requests.BehaviorBatch request) {
    return map("accepted", behavior.collect(u.id(), request));
  }
}
