package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AgentCardService {
  private final Db db;
  private final Json json;
  private final AgentStore store;
  private final CheckoutService checkout;
  private final OrderService orders;
  private final int ttl;
  private final PreferenceResolutionService preferences;

  public AgentCardService(
      Db db,
      Json json,
      AgentStore store,
      CheckoutService checkout,
      OrderService orders,
      PreferenceResolutionService preferences,
      @Value("${chilema.quote-ttl-seconds}") int ttl) {
    this.db = db;
    this.json = json;
    this.store = store;
    this.checkout = checkout;
    this.orders = orders;
    this.preferences = preferences;
    this.ttl = ttl;
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> quote(Map<String, Object> run, AgentRequests.Selection selection) {
    long user = n(run, "user_id");
    var input = json.read(json.write(selection));
    String draftId = id();
    var constraints = store.constraints(s(run, "conversation_id"));
    store
        .jdbc()
        .update(
            "INSERT INTO"
                + " agent_drafts(id,conversation_id,run_id,user_id,selection,budget,constraints_version)"
                + " VALUES(?,?,?,?,?,?,?)",
            draftId,
            s(run, "conversation_id"),
            s(run, "id"),
            user,
            json.write(input),
            selection.budget(),
            n(constraints, "version"));
    var result = quoteDraft(user, draftId, 1, input, selection.budget());
    // The model needs the address reference, not the recipient's full street address.
    var snapshot = json.read(json.write(result.get("snapshot")));
    snapshot.put("address", map("id", selection.addressId()));
    result.put("snapshot", snapshot);
    return result;
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> snapshot(long user, Map<String, Object> selection) {
    var items = (List<Map<String, Object>>) selection.get("items");
    require(items != null && !items.isEmpty(), "EMPTY_CART", "请先选择餐品");
    long first = n(items.getFirst(), "skuId");
    var sku =
        store.one(
            "SELECT p.store_id FROM skus s JOIN products p ON p.id=s.product_id WHERE s.id=?",
            first);
    require(sku != null, "NOT_AVAILABLE", "餐品已不可售");
    Long coupon = selection.get("couponId") == null ? null : n(selection, "couponId");
    return checkout.snapshot(
        user, n(sku, "store_id"), items, coupon, db.address(user, n(selection, "addressId")), true);
  }

  Map<String, Object> quoteDraft(
      long user, String draftId, long version, Map<String, Object> selection, Long budget) {
    var snapshot = snapshot(user, selection);
    var draft =
        store.one(
            "SELECT conversation_id FROM agent_drafts WHERE id=? AND user_id=?", draftId, user);
    validateConstraints(user, s(draft, "conversation_id"), snapshot);
    @SuppressWarnings("unchecked")
    var fees = (Map<String, Object>) snapshot.get("fees");
    require(
        budget == null || n(fees, "total") <= budget, "OVER_BUDGET", "含包装和配送后的应付金额超过预算，请调整餐品或优惠");
    String quote = id();
    db.quote(
        map(
            "id",
            quote,
            "userId",
            user,
            "storeId",
            n(snapshot, "storeId"),
            "version",
            0,
            "addressId",
            n(selection, "addressId"),
            "couponId",
            selection.get("couponId"),
            "fingerprint",
            hash(json.canonical(snapshot)),
            "snapshot",
            json.write(snapshot),
            "ttl",
            ttl,
            "sourceType",
            "AGENT_DRAFT",
            "sourceId",
            draftId,
            "sourceVersion",
            version));
    store
        .jdbc()
        .update("UPDATE agent_drafts SET quote_id=?,version=? WHERE id=?", quote, version, draftId);
    return map(
        "quoteId",
        quote,
        "draftId",
        draftId,
        "draftVersion",
        version,
        "expiresAt",
        iso(db.lockQuote(user, quote), "expires_at"),
        "snapshot",
        snapshot);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> present(Map<String, Object> run, AgentRequests.Present input) {
    long user = n(run, "user_id");
    var quote = db.lockQuote(user, input.quoteId());
    require(
        quote != null && "AGENT_DRAFT".equals(s(quote, "source_type")), "QUOTE_NOT_FOUND", "报价不存在");
    var draft =
        store.one(
            "SELECT * FROM agent_drafts WHERE id=? AND run_id=? AND user_id=?",
            s(quote, "source_id"),
            s(run, "id"),
            user);
    require(
        draft != null && input.quoteId().equals(s(draft, "quote_id")),
        "QUOTE_NOT_FOUND",
        "请选择本次任务的最新报价");
    require(
        n(draft, "constraints_version")
            == n(store.constraints(s(run, "conversation_id")), "version"),
        "CONSTRAINTS_CHANGED",
        "预算约束已更新，请重新报价");
    require(time(quote, "expires_at").isAfter(db.now()), "QUOTE_EXPIRED", "报价已过期，请重新核价");
    validateConstraints(user, s(run, "conversation_id"), json.read(s(quote, "snapshot")));
    var previous = store.one("SELECT id FROM agent_cards WHERE quote_id=?", input.quoteId());
    if (previous != null) return map("cardId", s(previous, "id"), "message", "该报价卡片已在会话中展示");
    store
        .jdbc()
        .update(
            "UPDATE agent_cards SET state='SUPERSEDED',revision=revision+1 WHERE conversation_id=?"
                + " AND state='QUOTED'",
            s(run, "conversation_id"));
    String cardId = id();
    store
        .jdbc()
        .update(
            "INSERT INTO"
                + " agent_cards(id,conversation_id,run_id,user_id,draft_id,quote_id,reason,profile_revision)"
                + " VALUES(?,?,?,?,?,?,?,?)",
            cardId,
            s(run, "conversation_id"),
            s(run, "id"),
            user,
            s(draft, "id"),
            input.quoteId(),
            input.reason(),
            n(run, "profile_revision"));
    var card = view(user, cardId);
    store.event(s(run, "conversation_id"), s(run, "id"), "card.upsert", map("card", card));
    return map("cardId", cardId, "status", "QUOTED", "message", "选餐卡片已在会话中展示，等待用户确认支付");
  }

  public Map<String, Object> row(long user, String cardId, boolean lock) {
    var card =
        store.one(
            "SELECT c.*,q.snapshot,q.expires_at FROM agent_cards c JOIN quotes q ON q.id=c.quote_id"
                + " WHERE c.id=? AND c.user_id=?"
                + (lock ? " FOR UPDATE" : ""),
            cardId,
            user);
    if (card == null) throw new ApiException(404, "CARD_NOT_FOUND", "卡片不存在");
    return card;
  }

  public Map<String, Object> view(long user, String cardId) {
    var card = row(user, cardId, false);
    Map<String, Object> order =
        card.get("order_id") == null ? null : orders.get(user, s(card, "order_id"));
    String state = s(card, "state");
    if (order != null) state = s(order, "paymentState");
    else if ("QUOTED".equals(state) && !time(card, "expires_at").isAfter(db.now()))
      state = "EXPIRED";
    var draft =
        store.one("SELECT version,budget FROM agent_drafts WHERE id=?", s(card, "draft_id"));
    return map(
        "schemaVersion",
        2,
        "cardId",
        s(card, "id"),
        "conversationId",
        s(card, "conversation_id"),
        "runId",
        s(card, "run_id"),
        "cardRevision",
        n(card, "revision"),
        "draftVersion",
        n(draft, "version"),
        "status",
        state,
        "quoteId",
        s(card, "quote_id"),
        "expiresAt",
        iso(card, "expires_at"),
        "snapshot",
        json.read(s(card, "snapshot")),
        "reason",
        s(card, "reason"),
        "budget",
        draft.get("budget"),
        "orderId",
        s(card, "order_id"),
        "order",
        order,
        "actions",
        order != null
            ? List.of("VIEW_ORDER")
            : "QUOTED".equals(state)
                ? List.of("EDIT_SELECTION", "CHECKOUT")
                : "EXPIRED".equals(state) ? List.of("REFRESH_QUOTE") : List.of());
  }

  public List<Map<String, Object>> list(long user, String conversation) {
    store.conversation(user, conversation);
    return store
        .jdbc()
        .queryForList(
            "SELECT id FROM agent_cards WHERE conversation_id=? ORDER BY created_at", conversation)
        .stream()
        .map(r -> view(user, s(r, "id")))
        .toList();
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> constraints(Map<String, Object> run, AgentRequests.Constraints input) {
    String conversation = s(run, "conversation_id");
    var previous = store.constraints(conversation);
    if (n(previous, "version") > 0
        && Objects.equals(
            previous.get("budget") == null ? null : n(previous, "budget"), input.budget()))
      return previous;
    store
        .jdbc()
        .update(
            "UPDATE agent_conversations SET budget=?,constraints_version=constraints_version+1"
                + " WHERE id=?",
            input.budget(),
            conversation);
    supersede(run);
    return store.constraints(conversation);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> mealConstraints(Map<String, Object> run, Map<String, Object> input) {
    String conversation = s(run, "conversation_id");
    var normalized = preferences.normalize(input);
    var old =
        store.one("SELECT meal_constraints FROM agent_conversations WHERE id=?", conversation);
    if (old.get("meal_constraints") != null
        && json.canonical(json.read(s(old, "meal_constraints"))).equals(json.canonical(normalized)))
      return store.constraints(conversation);
    store
        .jdbc()
        .update(
            "UPDATE agent_conversations SET"
                + " meal_constraints=?,constraints_version=constraints_version+1 WHERE id=?",
            json.write(normalized),
            conversation);
    supersede(run);
    return store.constraints(conversation);
  }

  public void validateConstraints(long user, String conversation, Map<String, Object> snapshot) {
    store.conversation(user, conversation);
    preferences.validate(snapshot, preferences.resolve(user, store.constraints(conversation)));
  }

  private void supersede(Map<String, Object> run) {
    invalidateUnpaid(run);
    var current = store.constraints(s(run, "conversation_id"));
    store.event(s(run, "conversation_id"), s(run, "id"), "constraints.updated", current);
  }

  void invalidateUnpaid(Map<String, Object> run) {
    String conversation = s(run, "conversation_id");
    var outdated =
        store
            .jdbc()
            .queryForList(
                "SELECT id FROM agent_cards WHERE conversation_id=? AND state='QUOTED'",
                conversation);
    store
        .jdbc()
        .update(
            "UPDATE agent_cards SET state='SUPERSEDED',revision=revision+1 WHERE conversation_id=?"
                + " AND state='QUOTED'",
            conversation);
    for (var card : outdated)
      store.event(
          conversation,
          s(run, "id"),
          "card.upsert",
          map("card", view(n(run, "user_id"), s(card, "id"))));
  }

  /** Bounded historical references for follow-up requests, without recipient or street details. */
  List<Map<String, Object>> modelContext(long user, String conversation) {
    return store
        .jdbc()
        .queryForList(
            "SELECT id,profile_revision FROM agent_cards WHERE conversation_id=? AND user_id=?"
                + " ORDER BY created_at DESC LIMIT 5",
            conversation,
            user)
        .stream()
        .map(
            row -> {
              var card = view(user, s(row, "id"));
              var snapshot = json.read(json.write(card.get("snapshot")));
              boolean sameProfile = n(row, "profile_revision") == store.profileRevision(user);
              snapshot.remove("address");
              snapshot.remove("skuVersions");
              snapshot.remove("storeVersion");
              @SuppressWarnings("unchecked")
              var order = (Map<String, Object>) card.get("order");
              return map(
                  "cardId", card.get("cardId"),
                  "status", card.get("status"),
                  "expiresAt", card.get("expiresAt"),
                  "selection", sameProfile ? snapshot : null,
                  "orderId", card.get("orderId"),
                  "paymentState", order == null ? null : order.get("paymentState"),
                  "fulfillmentState", order == null ? null : order.get("fulfillmentState"),
                  "deliverySummary", order == null ? null : order.get("deliverySummary"));
            })
        .toList();
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> refresh(long user, String cardId, long revision) {
    db.lockUser(user);
    var card = row(user, cardId, true);
    require(
        card.get("order_id") == null && "QUOTED".equals(s(card, "state")),
        "CARD_NOT_EDITABLE",
        "当前卡片不能重新报价");
    require(n(card, "revision") == revision, "CARD_CHANGED", "卡片已变化，请重新查看");
    var draft = store.one("SELECT * FROM agent_drafts WHERE id=? FOR UPDATE", s(card, "draft_id"));
    var quote =
        quoteDraft(
            user,
            s(draft, "id"),
            n(draft, "version") + 1,
            json.read(s(draft, "selection")),
            draft.get("budget") == null ? null : n(draft, "budget"));
    store
        .jdbc()
        .update(
            "UPDATE agent_cards SET quote_id=?,revision=revision+1 WHERE id=?",
            s(quote, "quoteId"),
            cardId);
    var updated = view(user, cardId);
    store.event(s(card, "conversation_id"), s(card, "run_id"), "card.upsert", map("card", updated));
    return updated;
  }
}
