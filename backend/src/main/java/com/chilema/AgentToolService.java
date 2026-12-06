package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AgentToolService {
  private final AgentStore store;
  private final Db db;
  private final Json json;
  private final CatalogService catalog;
  private final ShopService shop;
  private final OrderService orders;
  private final AgentCardService cards;
  private final ModelSettingsService models;
  private final AgentToolContract contract;
  private final TransactionTemplate transactions;

  public AgentToolService(
      AgentStore store,
      Db db,
      Json json,
      CatalogService catalog,
      ShopService shop,
      OrderService orders,
      AgentCardService cards,
      ModelSettingsService models,
      AgentToolContract contract,
      TransactionTemplate transactions) {
    this.store = store;
    this.db = db;
    this.json = json;
    this.catalog = catalog;
    this.shop = shop;
    this.orders = orders;
    this.cards = cards;
    this.models = models;
    this.contract = contract;
    this.transactions = transactions;
  }

  @Transactional(propagation = Propagation.NOT_SUPPORTED)
  public Map<String, Object> execute(String runId, AgentRequests.Tool request) {
    // Reservation is durable independently of the business transaction. Every new attempt counts.
    transactions.execute(
        status -> {
          var run = lockRun(runId, request.leaseVersion());
          var previous = step(runId, request);
          if (previous != null) return previous;
          var model = models.row(n(run, "model_revision"));
          require(n(run, "tool_count") < n(model, "max_tools"), "RUN_LIMIT", "工具调用已达到本次任务上限");
          store
              .jdbc()
              .update(
                  "INSERT INTO"
                      + " agent_tool_calls(run_id,step_id,tool_name,arguments_hash,result,outcome)"
                      + " VALUES(?,?,?,?,?,'PENDING')",
                  runId,
                  request.stepId(),
                  request.name(),
                  fingerprint(request),
                  "{}");
          store.jdbc().update("UPDATE agent_runs SET tool_count=tool_count+1 WHERE id=?", runId);
          return null;
        });
    try {
      return transactions.execute(
          status -> {
            var run = lockRun(runId, request.leaseVersion());
            var previous = step(runId, request);
            if (!"PENDING".equals(s(previous, "outcome"))) return envelope(run, previous);
            var arguments = contract.validate(request.name(), request.arguments());
            Object result = forModel(dispatch(run, request.name(), arguments));
            store.activeRun(runId, request.leaseVersion());
            saveStep(run, request, "SUCCEEDED", result);
            return envelope(store.run(runId), step(runId, request));
          });
    } catch (ApiException error) {
      // A business rejection rolls back its changes, then gets a durable, replayable result.
      if (error.status >= 500
          || Set.of(
                  "RUN_NO_LONGER_ACTIVE",
                  "RUN_SUPERSEDED",
                  "RUN_TIMEOUT",
                  "TOOL_CONFLICT",
                  "RUN_LIMIT")
              .contains(error.code)) throw error;
      return transactions.execute(
          status -> {
            var run = lockRun(runId, request.leaseVersion());
            var previous = step(runId, request);
            if ("PENDING".equals(s(previous, "outcome")))
              saveStep(
                  run,
                  request,
                  "FAILED",
                  map("code", error.code, "message", error.getMessage(), "retryable", false));
            return envelope(store.run(runId), step(runId, request));
          });
    }
  }

  private Map<String, Object> lockRun(String id, long lease) {
    var before = store.run(id);
    db.lockUser(n(before, "user_id"));
    return store.activeRun(id, lease);
  }

  private String fingerprint(AgentRequests.Tool request) {
    return hash(request.name() + ":" + json.canonical(request.arguments()));
  }

  private Map<String, Object> step(String run, AgentRequests.Tool request) {
    var previous =
        store.one(
            "SELECT * FROM agent_tool_calls WHERE run_id=? AND step_id=?", run, request.stepId());
    if (previous != null)
      require(
          fingerprint(request).equals(s(previous, "arguments_hash")),
          "TOOL_CONFLICT",
          "同一步骤不能用于不同工具参数");
    return previous;
  }

  private void saveStep(
      Map<String, Object> run, AgentRequests.Tool request, String outcome, Object result) {
    store
        .jdbc()
        .update(
            "UPDATE agent_tool_calls SET outcome=?,result=? WHERE run_id=? AND step_id=?",
            outcome,
            json.write(result),
            s(run, "id"),
            request.stepId());
    store.event(
        s(run, "conversation_id"),
        s(run, "id"),
        "tool.completed",
        map("name", request.name(), "stepId", request.stepId(), "outcome", outcome));
  }

  private Map<String, Object> envelope(Map<String, Object> run, Map<String, Object> step) {
    return map(
        "stepId",
        s(step, "step_id"),
        "outcome",
        s(step, "outcome"),
        "result",
        json.read(s(step, "result")),
        "toolCount",
        n(run, "tool_count"),
        "cardReady",
        store.one("SELECT id FROM agent_cards WHERE run_id=? LIMIT 1", s(run, "id")) != null);
  }

  private Object dispatch(Map<String, Object> run, String name, Map<String, Object> a) {
    long user = n(run, "user_id");
    return switch (name) {
      case "list_stores" -> map("stores", catalog.stores());
      case "search_menu" ->
          catalog.menu(a.get("storeId") == null ? null : positive(a, "storeId"), s(a, "query"));
      case "get_store_menu" -> catalog.menu(positive(a, "storeId"), "");
      case "list_coupons" -> map("coupons", shop.coupons(user, positive(a, "storeId")));
      case "claim_coupon" -> map("coupons", shop.claim(user, positive(a, "couponId")));
      case "set_constraints" ->
          cards.constraints(run, validated(a, AgentRequests.Constraints.class));
      case "quote_selection" -> {
        var selection = validated(a, AgentRequests.Selection.class);
        var constraints = store.constraints(s(run, "conversation_id"));
        Long budget = constraints.get("budget") == null ? null : n(constraints, "budget");
        yield cards.quote(
            run,
            new AgentRequests.Selection(
                selection.items(), selection.addressId(), selection.couponId(), budget));
      }
      case "present_order_card" -> cards.present(run, validated(a, AgentRequests.Present.class));
      case "read_order" -> {
        String order = s(a, "orderId");
        if (store.one(
                "SELECT id FROM agent_cards WHERE conversation_id=? AND user_id=? AND order_id=?",
                s(run, "conversation_id"),
                user,
                order)
            == null) throw new ApiException(404, "ORDER_NOT_FOUND", "本会话没有该订单");
        yield orders.get(user, order);
      }
      default -> throw new ApiException(400, "INVALID_TOOL", "未知工具");
    };
  }

  private long positive(Map<String, Object> args, String key) {
    return ((Number) args.get(key)).longValue();
  }

  private Object forModel(Object value) {
    if (value instanceof Map<?, ?> object) {
      var safe = new LinkedHashMap<String, Object>();
      object.forEach(
          (key, item) ->
              safe.put(
                  key.toString(),
                  "address".equals(key) && item instanceof Map<?, ?> address
                      ? map("id", address.get("id"))
                      : forModel(item)));
      return safe;
    }
    if (value instanceof List<?> list) return list.stream().map(this::forModel).toList();
    return value;
  }

  private <T> T validated(Object input, Class<T> type) {
    T value;
    try {
      value = json.convert(input, type);
    } catch (RuntimeException e) {
      throw new ApiException(400, "INVALID_REQUEST", "工具参数结构无效");
    }
    return value;
  }
}
