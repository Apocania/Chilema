package com.chilema;

import static com.chilema.Data.*;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.ContentCachingRequestWrapper;
import org.springframework.web.util.ContentCachingResponseWrapper;

@Component
@Order(-1000)
@ConditionalOnProperty(name = "chilema.lab.enabled", havingValue = "true")
public class LabJournal extends OncePerRequestFilter {
  private final Deque<Map<String, Object>> rows = new ArrayDeque<>();
  private final Json json;

  public LabJournal(Json json) {
    this.json = json;
  }

  public synchronized List<Map<String, Object>> list(String runId) {
    return rows.stream()
        .filter(r -> runId == null || runId.equals(r.get("runId")))
        .limit(400)
        .toList();
  }

  private Object body(byte[] bytes, boolean auth) {
    if (auth) return "认证内容已隐藏";
    if (bytes.length == 0) return null;
    String value = new String(bytes, StandardCharsets.UTF_8);
    if (value.length() > 6000) return value.substring(0, 6000) + "…";
    try {
      return redact(json.read(value));
    } catch (RuntimeException e) {
      return value;
    }
  }

  private Object redact(Object value) {
    if (value instanceof Map<?, ?> map) {
      var result = new LinkedHashMap<String, Object>();
      map.forEach(
          (k, v) ->
              result.put(
                  k.toString(),
                  k.toString()
                          .toLowerCase()
                          .matches(".*(password|token|cookie|secret|authorization).*")
                      ? "[隐藏]"
                      : redact(v)));
      return result;
    }
    if (value instanceof List<?> list) return list.stream().map(this::redact).toList();
    return value;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    String path = request.getRequestURI();
    // Caching a response body buffers SSE indefinitely and prevents flushes reaching the browser.
    return !path.startsWith("/api/v1/") || path.matches("/api/v1/agent/conversations/[^/]+/stream");
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    var req = new ContentCachingRequestWrapper(request, 8192);
    var res = new ContentCachingResponseWrapper(response);
    String requestId = id();
    request.setAttribute("chilema.requestId", requestId);
    long start = System.nanoTime();
    res.setHeader("X-Request-Id", requestId);
    try {
      chain.doFilter(req, res);
    } finally {
      boolean auth =
          req.getRequestURI().contains("/auth/")
              || req.getRequestURI().equals("/api/v1/me/merchant-onboarding")
              || req.getRequestURI().equals("/api/v1/me/rider-onboarding")
              || req.getRequestURI().startsWith("/api/v1/rider/")
              || req.getRequestURI().contains("/delivery-issues/")
              || req.getRequestURI().matches("/api/v1/merchant/stores/[0-9]+/orders");
      var row =
          map(
              "requestId",
              requestId,
              "runId",
              Objects.toString(req.getHeader("X-Lab-Run"), ""),
              "userId",
              req.getAttribute("chilema.userId"),
              "method",
              req.getMethod(),
              "path",
              req.getRequestURI(),
              "status",
              res.getStatus(),
              "durationMs",
              Math.round((System.nanoTime() - start) / 10000.0) / 100.0,
              "request",
              body(req.getContentAsByteArray(), auth),
              "response",
              body(res.getContentAsByteArray(), auth),
              "at",
              Instant.now().toString());
      synchronized (this) {
        rows.addFirst(row);
        while (rows.size() > 1000) rows.removeLast();
      }
      res.copyBodyToResponse();
    }
  }
}
