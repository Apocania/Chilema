package com.chilema;

import static com.chilema.Data.*;

import jakarta.servlet.http.*;
import jakarta.validation.Valid;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class ApiController {
  private final Db db;
  private final PasswordEncoder encoder;
  private final ShopService shop;
  private final CatalogService catalog;
  private final OrderService orders;
  private final Json json;
  private final boolean secure;
  private final RequestLimiter limiter;
  private final CsrfTokenRepository csrf;
  private final String sessionCookie;

  public ApiController(
      Db db,
      PasswordEncoder encoder,
      ShopService shop,
      CatalogService catalog,
      OrderService orders,
      Json json,
      RequestLimiter limiter,
      CsrfTokenRepository csrf,
      @Value("${chilema.session-cookie}") String sessionCookie,
      @Value("${chilema.secure-cookie}") boolean secure) {
    this.db = db;
    this.encoder = encoder;
    this.shop = shop;
    this.catalog = catalog;
    this.orders = orders;
    this.json = json;
    this.secure = secure;
    this.limiter = limiter;
    this.csrf = csrf;
    this.sessionCookie = sessionCookie;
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

  @GetMapping("/auth/csrf")
  Object csrf(CsrfToken token) {
    return map("token", token.getToken(), "headerName", token.getHeaderName());
  }

  @PostMapping("/auth/sessions")
  @Transactional
  Object login(
      @Valid @RequestBody Requests.Login request,
      HttpServletRequest servletRequest,
      HttpServletResponse response) {
    limiter.login(servletRequest.getRemoteAddr());
    var row = db.userByName(request.username());
    if (row == null || !encoder.matches(request.password(), s(row, "password_hash")))
      throw new ApiException(401, "BAD_CREDENTIALS", "账号或密码不正确");
    byte[] bytes = new byte[32];
    new SecureRandom().nextBytes(bytes);
    String token = HexFormat.of().formatHex(bytes);
    db.session(hash(token), n(row, "id"));
    csrf.saveToken(null, servletRequest, response);
    response.addHeader(
        HttpHeaders.SET_COOKIE,
        ResponseCookie.from(sessionCookie, token)
            .httpOnly(true)
            .secure(secure)
            .sameSite("Lax")
            .path("/")
            .maxAge(Duration.ofDays(7))
            .build()
            .toString());
    return map(
        "id", n(row, "id"), "username", s(row, "username"), "displayName", s(row, "display_name"));
  }

  @GetMapping("/auth/session")
  Object me(@AuthenticationPrincipal SecurityConfig.User user) {
    return user;
  }

  @DeleteMapping("/auth/sessions/current")
  Object logout(HttpServletRequest request, HttpServletResponse response) {
    String token = SecurityConfig.cookie(request, sessionCookie);
    if (token != null) db.deleteSession(hash(token));
    csrf.saveToken(null, request, response);
    response.addHeader(
        HttpHeaders.SET_COOKIE,
        ResponseCookie.from(sessionCookie, "")
            .httpOnly(true)
            .secure(secure)
            .sameSite("Lax")
            .path("/")
            .maxAge(0)
            .build()
            .toString());
    return map("ok", true);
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
    var received = Instant.now();
    for (var e : request.events()) {
      if (e.type() == null
          || Duration.between(e.occurredAt(), received).abs().compareTo(Duration.ofMinutes(10)) > 0)
        throw new ApiException(400, "INVALID_EVENT", "事件类型或时间无效");
      var product = db.product(e.productId());
      if (product == null) throw new ApiException(400, "INVALID_PRODUCT", "事件餐品不存在");
      int hour = e.occurredAt().atZone(ZoneId.of("Asia/Shanghai")).getHour();
      String meal =
          hour < 10 ? "BREAKFAST" : hour < 15 ? "LUNCH" : hour < 21 ? "DINNER" : "LATE_NIGHT";
      db.behavior(
          map(
              "id",
              e.eventId().toString(),
              "userId",
              u.id(),
              "type",
              e.type(),
              "productId",
              e.productId(),
              "actor",
              "HUMAN",
              "origin",
              "REAL_USAGE",
              "context",
              json.write(
                  map(
                      "requestId",
                      e.requestId(),
                      "position",
                      e.position(),
                      "scene",
                      e.scene(),
                      "observedPrice",
                      e.price(),
                      "storeId",
                      n(product, "store_id"),
                      "mealPeriod",
                      meal,
                      "receivedAt",
                      received.toString())),
              "occurredAt",
              LocalDateTime.ofInstant(e.occurredAt(), ZoneOffset.UTC)));
    }
    return map("accepted", request.events().size());
  }
}
