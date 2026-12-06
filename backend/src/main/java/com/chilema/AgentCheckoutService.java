package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** A human-authorized checkout; the worker's tool surface cannot invoke this command. */
@Service
public class AgentCheckoutService {
  private final Db db;
  private final Json json;
  private final AgentStore store;
  private final AgentCardService cards;
  private final OrderService orders;

  public AgentCheckoutService(
      Db db, Json json, AgentStore store, AgentCardService cards, OrderService orders) {
    this.db = db;
    this.json = json;
    this.store = store;
    this.cards = cards;
    this.orders = orders;
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> checkout(long user, String cardId, long revision, String key) {
    if (key == null || !key.matches("[A-Za-z0-9_\\-]{8,100}"))
      throw new ApiException(400, "IDEMPOTENCY_KEY_REQUIRED", "请提供有效请求键");
    db.lockUser(user);
    String payload = hash(json.canonical(map("cardId", cardId, "cardRevision", revision)));
    var previous = db.idempotency(user, "AGENT_CHECKOUT", key);
    if (previous != null) {
      require(payload.equals(s(previous, "payload_hash")), "IDEMPOTENCY_CONFLICT", "该请求键已用于不同卡片内容");
      return json.read(s(previous, "result"));
    }
    var card = cards.row(user, cardId, true);
    Map<String, Object> result;
    if (card.get("order_id") != null) {
      result = orders.get(user, s(card, "order_id"));
    } else {
      require("QUOTED".equals(s(card, "state")), "CARD_SUPERSEDED", "该卡片已有新方案，请使用最新卡片");
      require(
          n(card, "profile_revision") == store.profileRevision(user),
          "PROFILE_CHANGED",
          "偏好已变化，请重新准备方案");
      require(n(card, "revision") == revision, "CARD_CHANGED", "卡片已更新，请核对新方案后再次确认");
      var draft =
          store.one(
              "SELECT * FROM agent_drafts WHERE id=? AND user_id=? FOR UPDATE",
              s(card, "draft_id"),
              user);
      var quote = db.lockQuote(user, s(card, "quote_id"));
      require(
          quote != null
              && "AGENT_DRAFT".equals(s(quote, "source_type"))
              && s(draft, "id").equals(s(quote, "source_id"))
              && n(draft, "version") == n(quote, "source_version")
              && s(card, "quote_id").equals(s(draft, "quote_id")),
          "CARD_CHANGED",
          "选餐方案已变化，请重新核对");
      require(time(quote, "expires_at").isAfter(db.now()), "QUOTE_EXPIRED", "报价已过期，请重新核价并确认");
      var snapshot = cards.snapshot(user, json.read(s(draft, "selection")));
      cards.validateConstraints(user, s(card, "conversation_id"), snapshot);
      var order = orders.createQuoted(user, quote, snapshot);
      result = orders.pay(user, s(order, "id"), hash("agent-pay:" + key));
      store
          .jdbc()
          .update(
              "UPDATE agent_cards SET state='PAID',order_id=?,revision=revision+1 WHERE id=?",
              s(result, "id"),
              cardId);
      // Confirming this selection ends its worker lease; late model replies cannot replace it.
      store
          .jdbc()
          .update(
              "UPDATE agent_runs SET state='CARD_READY',lease_until=NULL WHERE id=? AND state"
                  + " IN('QUEUED','RUNNING')",
              s(card, "run_id"));
      store.event(
          s(card, "conversation_id"),
          s(card, "run_id"),
          "run.state",
          map("runId", s(card, "run_id"), "state", "CARD_READY"));
      store.event(
          s(card, "conversation_id"),
          s(card, "run_id"),
          "card.upsert",
          map("card", cards.view(user, cardId)));
    }
    db.idempotencyResult(user, "AGENT_CHECKOUT", key, payload, json.write(result));
    return result;
  }
}
